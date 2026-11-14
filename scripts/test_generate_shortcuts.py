"""Exercise emitted response branches with strict missing-key lookup semantics."""
import importlib.util
import unittest
from pathlib import Path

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
        encoder = next(p for p in params if p.get('WFInput', {}).get('Value', {}).get('attachmentsByRange', {}).get('{0, 1}', {}).get('OutputUUID') == page['UUID'])
        body = next(p for p in params if p.get('CustomOutputName') == 'Request body')
        self.assertIn('&html=', body['WFTextActionText']['Value']['string'])
        self.assertIn(encoder['UUID'], [v.get('OutputUUID') for v in body['WFTextActionText']['Value']['attachmentsByRange'].values()])


if __name__ == '__main__':
    unittest.main()
