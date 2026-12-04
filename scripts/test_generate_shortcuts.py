"""Exercise Shortcut generation, signing freshness and strict response-key lookups."""
import contextlib
import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('generator', Path(__file__).with_name('generate-shortcuts.py'))
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


def response_notifications(workflow, response):
    actions = workflow['WFWorkflowActions']
    save_index = next(i for i, a in enumerate(actions)
                      if a['WFWorkflowActionParameters'].get('CustomOutputName') == 'Save result')
    values = {actions[save_index]['WFWorkflowActionParameters']['UUID']: response}

    def resolve(value):
        if isinstance(value, str):
            return value
        data = value['Value']
        if value['WFSerializationType'] == 'WFTextTokenAttachment':
            return values[data['OutputUUID']]
        rendered = data['string']
        for location, token in sorted(data['attachmentsByRange'].items(), reverse=True):
            offset = int(location[1:].split(',')[0])
            resolved = values[token['OutputUUID']]
            rendered = rendered[:offset] + str(resolved) + rendered[offset + 1:]
        return rendered

    active = True
    condition = False
    notifications = []
    for action in actions[save_index + 1:]:
        name = action['WFWorkflowActionIdentifier'].split('is.workflow.actions.')[1]
        params = action['WFWorkflowActionParameters']
        if name == 'conditional':
            mode = params['WFControlFlowMode']
            if mode == 0:
                assert params['WFInput']['Type'] == 'Variable'
                assert params['WFCondition'] == 99
                condition = params['WFConditionalActionString'] in resolve(params['WFInput']['Variable'])
                active = condition
            elif mode == 1:
                active = not condition
            else:
                active = True
            continue
        if not active:
            continue
        if name == 'getvalueforkey':
            value = resolve(params['WFInput'])
            if params['WFGetDictionaryValueType'] == 'All Keys':
                value = list(value)
            else:
                for key in params['WFDictionaryKey'].split('.'):
                    value = value[key]  # No .get(): Shortcuts throws on absent keys.
        elif name == 'text.combine':
            value = '\n'.join(resolve(params['text']))
        elif name == 'gettext':
            value = resolve(params['WFTextActionText'])
        elif name == 'notification':
            value = resolve(params['WFNotificationActionBody'])
            notifications.append((params['WFNotificationActionTitle'], value))
        else:
            raise AssertionError(f'Unexpected response action: {name}')
        values[params['UUID']] = value
    return notifications


class ResponseHandlingTests(unittest.TestCase):
    def test_success_duplicate_and_error_have_no_unguarded_optional_lookups(self):
        cases = [
            ({'title': 'A saved page', 'status': 'delivered', 'duplicate': False}, 'In Notion: A saved page'),
            ({'title': 'Already there', 'status': 'delivered', 'duplicate': True}, 'In Notion: Already there'),
            ({'error': {'code': 'unauthorized', 'message': 'Invalid key'}}, 'Invalid key'),
            ({'error': {'code': 'upstream_error', 'message': 'Notion unavailable'}, 'captureId': 'cap_1'}, 'Notion unavailable'),
        ]
        for with_tags, with_html in ((False, False), (True, False), (False, True)):
            workflow = generator.workflow('Test capture', 'https://example.com', with_tags, with_html)
            for response, expected in cases:
                with self.subTest(tags=with_tags, response=response):
                    notifications = response_notifications(workflow, response)
                    self.assertEqual(len(notifications), 1)
                    self.assertEqual(notifications[0][1], expected)
                    self.assertEqual('could not save' in notifications[0][0], 'error' in response)

    def test_device_preview_sends_the_full_response_without_matching_or_trimming(self):
        workflow = generator.workflow('Device test', 'https://example.com', False, True)
        actions = workflow['WFWorkflowActions']
        params = [a['WFWorkflowActionParameters'] for a in actions]
        self.assertFalse(any(a['WFWorkflowActionIdentifier'] in {
            'is.workflow.actions.text.match', 'is.workflow.actions.text.replace',
            'is.workflow.actions.ask',
        } for a in actions))
        page = next(p for p in params if p.get('CustomOutputName') == 'Device page contents')
        self.assertEqual(page['WFHTTPMethod'], 'GET')
        # The page must reach Base64 Encode as a variable, never as text (rendered, tag-free).
        base64 = next(a for a in actions if a['WFWorkflowActionIdentifier'] == 'is.workflow.actions.base64encode')
        base64 = base64['WFWorkflowActionParameters']
        self.assertEqual(base64['WFInput']['WFSerializationType'], 'WFTextTokenAttachment')
        self.assertEqual(base64['WFInput']['Value']['OutputUUID'], page['UUID'])
        self.assertEqual((base64['WFEncodeMode'], base64['WFBase64LineBreakMode']), ('Encode', 'None'))
        self.assertFalse(any(p.get('WFInput', {}).get('Value', {}).get('attachmentsByRange', {}).get('{0, 1}', {}).get('OutputUUID') == page['UUID'] for p in params))
        encoder = next(p for p in params if p.get('WFInput', {}).get('Value', {}).get('attachmentsByRange', {}).get('{0, 1}', {}).get('OutputUUID') == base64['UUID'])
        body = next(p for p in params if p.get('CustomOutputName') == 'Request body')
        self.assertIn('&htmlBase64=', body['WFTextActionText']['Value']['string'])
        self.assertNotIn('&html=', body['WFTextActionText']['Value']['string'])
        self.assertIn(encoder['UUID'], [v.get('OutputUUID') for v in body['WFTextActionText']['Value']['attachmentsByRange'].values()])


class SigningTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name)

    def run_generator(self, *args):
        with contextlib.redirect_stdout(io.StringIO()):
            generator.main(['--out', str(self.out), *args])

    @staticmethod
    def fake_sign(command):
        source = Path(command[command.index('--input') + 1])
        output = Path(command[command.index('--output') + 1])
        output.write_bytes(b'test installer for ' + source.read_bytes())
        return subprocess.CompletedProcess(command, 0)

    def sign(self):
        with patch.object(subprocess, 'run', side_effect=self.fake_sign) as signer:
            self.run_generator('--sign')
            self.assertEqual(signer.call_count, 3)

    def snapshot(self):
        return {file.name: file.read_bytes() for file in self.out.iterdir()}

    def test_check_accepts_signed_set_without_signing_or_writing(self):
        self.sign()
        before = self.snapshot()
        with patch.object(subprocess, 'run', side_effect=AssertionError('unexpected signer')):
            self.run_generator('--check')
        self.assertEqual(before, self.snapshot())

    def test_check_rejects_stale_source_missing_installer_and_invalid_manifests(self):
        self.sign()
        originals = self.snapshot()
        manifest = generator.MANIFEST
        hashes = json.loads(originals[manifest])
        hashes['Save with tags.shortcut'] = '0' * 64
        for name, value in [('Save with tags.wflow', b'stale'), ('Save with tags.shortcut', None),
                            (manifest, None), (manifest, b'{'), (manifest, json.dumps(hashes).encode())]:
            with self.subTest(file=name, value=value):
                file = self.out / name
                if value is None:
                    file.unlink()
                else:
                    file.write_bytes(value)
                with self.assertRaisesRegex(SystemExit, 'Re-sign on the authorized Mac'):
                    self.run_generator('--check')
                file.write_bytes(originals[name])

    def test_unsigned_regeneration_cannot_refresh_the_signing_manifest(self):
        self.sign()
        before = (self.out / generator.MANIFEST).read_bytes()
        new_default = ['--server', 'https://other.example']
        self.run_generator(*new_default)
        self.assertEqual(before, (self.out / generator.MANIFEST).read_bytes())
        with self.assertRaisesRegex(SystemExit, 'Re-sign on the authorized Mac'):
            self.run_generator('--check', *new_default)

    def test_failed_second_signature_preserves_entire_previous_set(self):
        self.sign()
        original = self.snapshot()

        def fail_second(command):
            if Path(command[-1]).name == 'Save with tags.shortcut':
                return subprocess.CompletedProcess(command, 1)
            return self.fake_sign(command)

        with patch.object(subprocess, 'run', side_effect=fail_second), self.assertRaises(SystemExit):
            self.run_generator('--sign', '--server', 'https://other.example')
        self.assertEqual(original, self.snapshot())


if __name__ == '__main__':
    unittest.main()
