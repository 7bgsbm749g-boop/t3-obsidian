import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('agent_mcp', ROOT / 'agent/mcp_server.py')
mcp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mcp)


class AgentMcpTests(unittest.TestCase):
    def test_continuation_registration_uses_existing_thread_command_without_a_prompt(self):
        request = '73e8f114-bf46-49e7-9560-482ed8128c5f'
        for start, extra in [('future', {}), ('after', dict(afterMessageId='original-prompt'))]:
            with self.subTest(start=start), patch.object(mcp, 'send_command', return_value=dict(ok=True, subscriptionId=request)) as send:
                result = mcp.call_tool('stream_thread', dict(vault='Lab', clientId='phone', requestId=request,
                    threadId='thread', projectId='project', environmentId='machine', scope='thread',
                    destinations=['Replies.md'], start=start, destinationSection='Updates', **extra), '/test/scratch')
                self.assertFalse(result['isError'])
                self.assertEqual(json.loads(result['content'][0]['text'])['subscriptionId'], request)
                self.assertEqual(send.call_args.args, ('Lab', dict(version=1, id=request, kind='stream-thread',
                    source=dict(threadId='thread', projectId='project', environmentId='machine'), scope='thread',
                    destinations=['Replies.md'], start=start, destinationSection='Updates', **extra)))
                self.assertEqual(send.call_args.kwargs['client_id'], 'phone')

    def test_continuation_tools_refuse_incomplete_or_unexpected_input_before_delivery(self):
        arguments = dict(vault='Lab', threadId='thread', projectId='project', environmentId='machine',
                         scope='thread', destinations=['Replies.md'], start='future')
        with patch.object(mcp, 'send_command') as send:
            for key in ('threadId', 'projectId', 'environmentId', 'destinations', 'scope', 'start'):
                with self.subTest(missing=key), self.assertRaises(ValueError):
                    mcp.call_tool('stream_thread', {name: value for name, value in arguments.items() if name != key}, '/test')
            for overrides in [dict(scope='run'), dict(start='latest'), dict(destinations='Replies.md'), dict(prompt='Do work')]:
                with self.subTest(overrides=overrides), self.assertRaises(ValueError):
                    mcp.call_tool('stream_thread', {**arguments, **overrides}, '/test')
            send.assert_not_called()

    def test_thread_follow_inspection_and_management_keep_exact_registration(self):
        subscription = '73e8f114-bf46-49e7-9560-482ed8128c5f'
        for name in ('thread_streams', 'pause_thread_stream', 'resume_thread_stream', 'cancel_thread_stream', 'remove_stream_destination'):
            fields = {} if name == 'thread_streams' else dict(subscriptionId=subscription)
            if name == 'remove_stream_destination':
                fields['destination'] = 'Replies.md'
            with self.subTest(name=name), patch.object(mcp, 'send_command', return_value=dict(ok=True)) as send:
                mcp.call_tool(name, dict(vault='Lab', requestId=subscription, **fields), '/test')
                self.assertEqual(send.call_args.args[1], dict(version=1, id=subscription, kind=name.replace('_', '-'), **fields))
        self.assertTrue(mcp.BY_NAME['thread_streams']['annotations']['readOnlyHint'])

    def test_tools_send_exact_checked_commands_and_return_pending_uuid(self):
        with patch.object(mcp, 'send_command', return_value={'ok': False, 'pending': True, 'id': 'preserved'}) as send:
            result = mcp.call_tool('submit_note_edit', dict(vault='Lab', requestId='73e8f114-bf46-49e7-9560-482ed8128c5f', editId='edit', originalHash='hash', proposed='synthetic text'), '/test/scratch')
        self.assertTrue(result['isError'])
        self.assertTrue(json.loads(result['content'][0]['text'])['pending'])
        call = send.call_args
        self.assertEqual(call.args[1], dict(version=1, id='73e8f114-bf46-49e7-9560-482ed8128c5f', kind='submit-note-edit', editId='edit', originalHash='hash', proposed='synthetic text'))
        self.assertEqual(call.kwargs['root'], '/test/scratch')
        with self.assertRaises(ValueError):
            mcp.call_tool('create_note', dict(vault='Lab', notePath='A.md', proposed='x', token='exfiltrate'), '/test')

    def test_read_note_is_a_plain_read_and_falls_back_on_an_older_plugin(self):
        request = '73e8f114-bf46-49e7-9560-482ed8128c5f'
        with patch.object(mcp, 'select_client', return_value=None), patch.object(mcp, 'send_command') as send:
            result = json.loads(mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')['content'][0]['text'])
        self.assertEqual((result['ok'], result['id']), (False, request))
        self.assertIn('No matching Obsidian client', result['error'])
        send.assert_not_called()
        live = patch.object(mcp, 'select_client', return_value=(Path('/test'), dict(clientId='phone-id', vaultId='vault-id')))
        live.start()
        self.addCleanup(live.stop)
        self.assertTrue(mcp.BY_NAME['read_note']['annotations']['readOnlyHint'])
        with patch.object(mcp, 'send_command', return_value=dict(id=request, ok=True, notePath='A.md', content='text', hash='h', activeReplyIds=[])) as send:
            result = mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')
        self.assertFalse(result['isError'])
        self.assertEqual(send.call_count, 1)
        self.assertEqual(send.call_args.args[1], dict(version=1, id=request, kind='read-note', notePath='A.md'))
        old = [dict(id=request, ok=False, error=mcp.OLD_KIND), dict(ok=True, notePath='A.md', original='text', originalHash='h', readOnly=True, protectedReplyIds=['reply'])]
        with patch.object(mcp, 'send_command', side_effect=old) as send:
            result = json.loads(mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')['content'][0]['text'])
        fallback = send.call_args_list[1].args[1]
        self.assertEqual(fallback['kind'], 'prepare-note-edit')
        self.assertNotEqual(fallback['id'], request)
        self.assertEqual((result['content'], result['hash'], result['activeReplyIds'], result['id']), ('text', 'h', ['reply'], request))
        for refusal in [dict(id=request, ok=False, error='The note is unavailable on this client. Check the exact path.'), dict(id=request, ok=False, pending=True, error=mcp.OLD_KIND), None]:
            with self.subTest(refusal=refusal), patch.object(mcp, 'send_command', return_value=refusal) as send:
                self.assertTrue(mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')['isError'])
                self.assertEqual(send.call_count, 1)
        stream = [dict(id=request, ok=False, error=mcp.OLD_KIND), dict(id='derived', ok=False, pending=True, error=mcp.OLD_STREAM + ' If this is your reply, finish the turn.')]
        with patch.object(mcp, 'send_command', side_effect=stream):
            result = json.loads(mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')['content'][0]['text'])
        self.assertEqual((result['id'], result['ok']), (request, False))
        self.assertIn('older than 0.0.471', result['error'])
        unconfirmed = [dict(id=request, ok=False, error=mcp.OLD_KIND), dict(id='derived', ok=False, pending=True, error='No command result was confirmed.')]
        with patch.object(mcp, 'send_command', side_effect=unconfirmed):
            result = json.loads(mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')['content'][0]['text'])
        self.assertEqual((result['id'], result['pending']), (request, True))
        with patch.object(mcp, 'send_command', side_effect=old) as send:
            mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')
        self.assertEqual([(call.kwargs['client_id'], call.kwargs['vault_id']) for call in send.call_args_list], [('phone-id', 'vault-id')] * 2)
        with self.assertRaisesRegex(ValueError, 'requestId must be a UUID'):
            mcp.call_tool('read_note', dict(vault='Lab', requestId='read-1', notePath='A.md'), '/test')

    def test_client_listing_never_returns_capability_tokens(self):
        with patch.object(mcp, 'select_client', return_value=[(Path('/test'), dict(vaultName='Lab', clientId='client', token='secret'))]):
            result = mcp.call_tool('connected_clients', dict(vault='Lab'), '/test')
        self.assertNotIn('secret', json.dumps(result))
        self.assertNotIn('token', json.dumps(result))

    def test_source_only_fresh_install_serves_real_stdio_protocol_and_skill(self):
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory)
            shutil.copy(ROOT / 'agent/mcp_server.py', destination)
            shutil.copy(ROOT / 'scripts/connect_commands.py', destination)
            shutil.copy(ROOT / 'skills/obsidian-t3/SKILL.md', destination)
            messages = [dict(jsonrpc='2.0', id=1, method='initialize', params=dict(protocolVersion='2025-11-25', capabilities={}, clientInfo=dict(name='test', version='1'))),
                        dict(jsonrpc='2.0', method='notifications/initialized'), dict(jsonrpc='2.0', id=2, method='tools/list'),
                        dict(jsonrpc='2.0', id=3, method='resources/read', params=dict(uri=mcp.URI)),
                        dict(jsonrpc='2.0', id=4, method='tools/call', params=dict(name='client_status', arguments=dict(vault='Synthetic')))]
            result = subprocess.run([sys.executable, str(destination / 'mcp_server.py'), '--transport-root', str(destination / 'scratch')], input=''.join(json.dumps(message)+'\n' for message in messages), capture_output=True, text=True, timeout=10, check=True)
            self.assertEqual(result.stderr, '')
            replies = [json.loads(line) for line in result.stdout.splitlines()]
            self.assertEqual([reply['id'] for reply in replies], [1, 2, 3, 4])
            self.assertIn('prepare_note_edit', replies[0]['result']['instructions'])
            self.assertIn('submit_note_edit', [item['name'] for item in replies[1]['result']['tools']])
            self.assertIn('stream_thread', [item['name'] for item in replies[1]['result']['tools']])
            self.assertIn('thread_streams', [item['name'] for item in replies[1]['result']['tools']])
            self.assertIn('read_note', [item['name'] for item in replies[1]['result']['tools']])
            self.assertEqual(replies[0]['result']['instructions'], (destination / 'SKILL.md').read_text())
            self.assertEqual(replies[2]['result']['contents'][0]['text'], (destination / 'SKILL.md').read_text())
            self.assertTrue(replies[3]['result']['isError'])
            self.assertTrue((destination / 'last-connected.json').exists())


if __name__ == '__main__':
    unittest.main()
