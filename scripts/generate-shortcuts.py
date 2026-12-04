#!/usr/bin/env python3
"""Generate credential-free Apple workflow sources; optionally sign them on macOS."""
from __future__ import annotations

import argparse
import hashlib
import json
import plistlib
import subprocess
import tempfile
import uuid
from pathlib import Path


def text(*parts):
    value, attachments = '', {}
    for part in parts:
        if isinstance(part, dict):
            offset = len(value.encode('utf-16-le')) // 2
            attachments[f'{{{offset}, 1}}'] = part['Value']
            value += '\ufffc'
        else:
            value += part
    return {'WFSerializationType': 'WFTextTokenString',
            'Value': {'string': value, 'attachmentsByRange': attachments}}


def dictionary(values):
    return {'WFSerializationType': 'WFDictionaryFieldValue', 'Value': {
        'WFDictionaryFieldValueItems': [
            {'WFItemType': 0, 'WFKey': text(key),
             'WFValue': value if isinstance(value, dict) and value.get('WFSerializationType') == 'WFTextTokenString' else text(value)}
            for key, value in values.items()
        ]}}


def workflow(name, server, with_tags, with_html=False):
    actions = []

    def action(identifier, **params):
        uid = str(uuid.uuid5(uuid.NAMESPACE_URL, f'link-router/{name}/{len(actions)}')).upper()
        actions.append({'WFWorkflowActionIdentifier': 'is.workflow.actions.' + identifier,
                        'WFWorkflowActionParameters': {'UUID': uid, **params}})
        return {'WFSerializationType': 'WFTextTokenAttachment', 'Value': {
            'Type': 'ActionOutput', 'OutputUUID': uid, 'OutputName': params.get('CustomOutputName', 'Output')}}

    server_ref = action('gettext', WFTextActionText=server, CustomOutputName='Server')
    key_ref = action('gettext', WFTextActionText='', CustomOutputName='Device API key')
    input_ref = {'WFSerializationType': 'WFTextTokenAttachment', 'Value': {'Type': 'ExtensionInput'}}
    urls = action('detect.link', WFInput=text(input_ref), CustomOutputName='Shared URLs')
    link = action('getitemfromlist', WFInput=urls, WFItemSpecifier='First Item', CustomOutputName='Link')
    encoded_link = action('urlencode', WFInput=text(link), WFEncodeMode='Encode', CustomOutputName='Encoded link')
    headers = {'Authorization': text('Bearer ', key_ref)}
    fields = ['url=', encoded_link, '&source=shortcut']
    if with_html:
        page = action('downloadurl', WFURL=text(link), WFHTTPMethod='GET',
                      CustomOutputName='Device page contents')
        # Send the complete response; all metadata parsing belongs to the server.
        # Base64 reads the raw response bytes. Using the page as text would make Shortcuts
        # render it to plain text, dropping the <head> and every meta tag.
        page_base64 = action('base64encode', WFInput=page, WFEncodeMode='Encode',
                             WFBase64LineBreakMode='None', CustomOutputName='Device page base64')
        encoded_html = action('urlencode', WFInput=text(page_base64), WFEncodeMode='Encode')
        fields.extend(['&htmlBase64=', encoded_html])
    if with_tags:
        tags_response = action('downloadurl', WFURL=text(server_ref, '/api/v1/tags?format=text'),
                               WFHTTPMethod='GET', ShowHeaders=True, WFHTTPHeaders=dictionary(headers))
        tags = action('text.split', text=tags_response, WFTextSeparator='New Lines')
        selected = action('choosefromlist', WFInput=tags, WFChooseFromListActionSelectMultiple=True,
                          WFChooseFromListActionSelectAll=False, WFChooseFromListActionPrompt='Tags')
        combined = action('text.combine', text=selected, WFTextSeparator='Custom', WFTextCustomSeparator=',')
        encoded_tags = action('urlencode', WFInput=text(combined), WFEncodeMode='Encode')
        note = action('ask', WFInputType='Text', WFAskActionPrompt='Note (optional)', WFAskActionDefaultAnswer='')
        encoded_note = action('urlencode', WFInput=text(note), WFEncodeMode='Encode')
        fields.extend(['&tags=', encoded_tags, '&note=', encoded_note])
    body = action('gettext', WFTextActionText=text(*fields), CustomOutputName='Request body')
    response = action('downloadurl', WFURL=text(server_ref, '/api/v1/captures'), WFHTTPMethod='POST',
                      ShowHeaders=True, WFHTTPHeaders=dictionary({**headers, 'Content-Type': 'application/x-www-form-urlencoded'}),
                      WFHTTPBodyType='File', WFRequestVariable=body, CustomOutputName='Save result')
    # Missing dictionary keys are fatal in Shortcuts. Check the top-level keys
    # before reading either the success title or the nested error message.
    keys = action('getvalueforkey', WFInput=response, WFGetDictionaryValueType='All Keys')
    key_text = action('text.combine', text=keys, WFTextSeparator='New Lines')
    padded_keys = action('gettext', WFTextActionText=text('\n', key_text, '\n'))
    group = str(uuid.uuid5(uuid.NAMESPACE_URL, f'link-router/{name}/response')).upper()
    action('conditional', GroupingIdentifier=group, WFControlFlowMode=0,
           WFInput={'Type': 'Variable', 'Variable': padded_keys},
           WFCondition=99, WFConditionalActionString='\nerror\n')
    error = action('getvalueforkey', WFInput=response, WFGetDictionaryValueType='Value', WFDictionaryKey='error.message')
    action('notification', WFNotificationActionTitle='link-router — could not save', WFNotificationActionBody=text(error),
           WFNotificationActionSound=False)
    action('conditional', GroupingIdentifier=group, WFControlFlowMode=1)
    title = action('getvalueforkey', WFInput=response, WFGetDictionaryValueType='Value', WFDictionaryKey='title')
    action('notification', WFNotificationActionTitle='link-router', WFNotificationActionBody=text('In Notion: ', title),
           WFNotificationActionSound=False)
    action('conditional', GroupingIdentifier=group, WFControlFlowMode=2)
    return {
        'WFWorkflowName': name,
        'WFWorkflowClientVersion': '2300',
        'WFWorkflowMinimumClientVersion': 900,
        'WFWorkflowMinimumClientVersionString': '900',
        'WFWorkflowIcon': {'WFWorkflowIconStartColor': 463140863, 'WFWorkflowIconGlyphNumber': 59511},
        'WFWorkflowTypes': ['ActionExtension', 'QuickActions'],
        'WFWorkflowInputContentItemClasses': ['WFURLContentItem', 'WFStringContentItem'],
        'WFWorkflowHasShortcutInputVariables': True,
        'WFWorkflowImportQuestions': [
            {'ActionIndex': index, 'Category': 'Parameter', 'ParameterKey': 'WFTextActionText',
             'Text': question, 'DefaultValue': default}
            for index, question, default in [
                (0, 'Server URL (no trailing slash)', server),
                (1, 'Device API key from link-router (not your Notion token)', ''),
            ]
        ],
        'WFWorkflowActions': actions,
    }


def generate_sources(directory: Path, server: str) -> list[Path]:
    sources = []
    for name, tags, html in [('Save to link-router', False, False), ('Save with tags', True, False),
                             ('Save with device preview', False, True)]:
        source = directory / f'{name}.wflow'
        source.write_bytes(plistlib.dumps(workflow(name, server.rstrip('/'), tags, html), sort_keys=False))
        sources.append(source)
    return sources


def source_hashes(sources: list[Path]) -> dict[str, str]:
    return {source.with_suffix('.shortcut').name: hashlib.sha256(source.read_bytes()).hexdigest()
            for source in sources}


MANIFEST = 'signed-sources.json'


def check_sources(directory: Path, sources: list[Path]) -> None:
    remedy = 'Re-sign on the authorized Mac and commit the sources, installers and signed-sources.json together.'
    for suffix in ('.wflow', '.shortcut'):
        expected = {source.with_suffix(suffix).name for source in sources}
        actual = {file.name for file in directory.glob(f'*{suffix}') if file.is_file() and file.stat().st_size}
        if expected != actual:
            raise SystemExit(f'Unexpected, empty or missing {suffix} files: {sorted(expected ^ actual)}. {remedy}')
    for source in sources:
        if source.read_bytes() != (directory / source.name).read_bytes():
            raise SystemExit(f'Generated {source.name} differs from the committed source. {remedy}')
    try:
        recorded = json.loads((directory / MANIFEST).read_text(encoding='utf-8'))
    except (OSError, ValueError) as error:
        raise SystemExit(f'Cannot read {MANIFEST}: {error}. {remedy}') from error
    if recorded != source_hashes(sources):
        raise SystemExit(f'{MANIFEST} differs from the generated source hashes. {remedy}')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', default='https://link-router.link-router-server.workers.dev')
    parser.add_argument('--out', type=Path, default=Path(__file__).resolve().parents[1] / 'apps/shortcuts')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--sign', action='store_true', help='Sign installers on the authorized Mac')
    mode.add_argument('--check', action='store_true', help='Check committed sources and signing manifest')
    args = parser.parse_args(argv)
    if args.check:
        with tempfile.TemporaryDirectory() as staging:
            check_sources(args.out, generate_sources(Path(staging), args.server))
        print('Shortcut sources and signing manifest are current.')
        return

    args.out.mkdir(parents=True, exist_ok=True)
    if not args.sign:
        for source in generate_sources(args.out, args.server):
            print(f'Generated workflow source: {source}')
        return

    # Apple requires fresh output paths. Finish signing every installer before
    # replacing any tracked file, so a failed signing attempt preserves the set.
    with tempfile.TemporaryDirectory(prefix='.sign-', dir=args.out) as staging:
        directory = Path(staging)
        sources = generate_sources(directory, args.server)
        for source in sources:
            signed = source.with_suffix('.shortcut')
            result = subprocess.run(['/usr/bin/shortcuts', 'sign', '--mode', 'anyone',
                                     '--input', str(source), '--output', str(signed)])
            if result.returncode or not signed.is_file() or not signed.stat().st_size:
                raise SystemExit(f'Apple signing failed for {source.name} (exit {result.returncode}).')
        manifest = directory / MANIFEST
        manifest.write_text(json.dumps(source_hashes(sources), indent=2, sort_keys=True) + '\n', encoding='utf-8')
        for source in sources:
            source.replace(args.out / source.name)
            signed = source.with_suffix('.shortcut')
            signed.replace(args.out / signed.name)
            print(f'Signed shortcut: {args.out / signed.name}')
        manifest.replace(args.out / MANIFEST)


if __name__ == '__main__':
    main()
