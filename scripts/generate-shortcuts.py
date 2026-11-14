#!/usr/bin/env python3
"""Generate credential-free Apple workflow sources; optionally sign them on macOS."""
import argparse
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
        encoded_html = action('urlencode', WFInput=text(page), WFEncodeMode='Encode')
        fields.extend(['&html=', encoded_html])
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', default='https://link-router.link-router-server.workers.dev')
    parser.add_argument('--out', type=Path, default=Path(__file__).resolve().parents[1] / 'apps/shortcuts')
    parser.add_argument('--sign', action='store_true', help='Use Apple shortcuts sign; sources alone are not installable')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for name, tags, html in [('Save to link-router', False, False), ('Save with tags', True, False),
                             ('Save with device preview', False, True)]:
        source = args.out / f'{name}.wflow'
        source.write_bytes(plistlib.dumps(workflow(name, args.server.rstrip('/'), tags, html), sort_keys=False))
        print(f'Generated workflow source: {source}')
        if args.sign:
            destination = source.with_suffix('.shortcut')
            # Apple's tool can fail with "file doesn't exist" when replacing an
            # existing output. Sign to a fresh path, then replace the old build.
            with tempfile.TemporaryDirectory(prefix='.sign-', dir=args.out) as staging:
                signed = Path(staging) / 'signed.shortcut'
                result = subprocess.run(['/usr/bin/shortcuts', 'sign', '--mode', 'anyone', '--input', str(source), '--output', str(signed)])
                if result.returncode:
                    raise SystemExit(f'Apple signing failed (exit {result.returncode}); existing signed builds were retained.')
                signed.replace(destination)
            print(f'Signed shortcut: {destination}')


if __name__ == '__main__':
    main()
