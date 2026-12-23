import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import uuid
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'scripts'), str(ROOT / 'agent')]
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
        with patch.object(mcp, 'select_client', return_value=[]), patch.object(mcp, 'send_command') as send:
            result = json.loads(mcp.call_tool('read_note', dict(vault='Lab', requestId=request, notePath='A.md'), '/test')['content'][0]['text'])
        self.assertEqual((result['ok'], result['id']), (False, request))
        self.assertIn('No matching Obsidian client', result['error'])
        send.assert_not_called()
        live = patch.object(mcp, 'select_client', return_value=[(Path('/test'), dict(clientId='phone-id', vaultId='vault-id'))])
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
            shutil.copy(ROOT / 'agent/vault_files.py', destination)
            shutil.copy(ROOT / 'scripts/connect_commands.py', destination)
            shutil.copy(ROOT / 'skills/obsidian-t3/SKILL.md', destination)
            messages = [dict(jsonrpc='2.0', id=1, method='initialize', params=dict(protocolVersion='2025-11-25', capabilities={}, clientInfo=dict(name='test', version='1'))),
                        dict(jsonrpc='2.0', method='notifications/initialized'), dict(jsonrpc='2.0', id=2, method='tools/list'),
                        dict(jsonrpc='2.0', id=3, method='resources/read', params=dict(uri=mcp.URI)),
                        dict(jsonrpc='2.0', id=4, method='tools/call', params=dict(name='client_status', arguments=dict(vault='Synthetic'))),
                        dict(jsonrpc='2.0', id=5, method='tools/call', params=dict(name='list_vaults', arguments={}))]
            result = subprocess.run([sys.executable, str(destination / 'mcp_server.py'), '--transport-root', str(destination / 'scratch')], input=''.join(json.dumps(message)+'\n' for message in messages), capture_output=True, text=True, timeout=10, check=True)
            self.assertEqual(result.stderr, '')
            replies = sorted((json.loads(line) for line in result.stdout.splitlines()), key=lambda reply: reply['id'])
            self.assertEqual([reply['id'] for reply in replies], [1, 2, 3, 4, 5])
            self.assertIn('prepare_note_edit', replies[0]['result']['instructions'])
            self.assertIn('submit_note_edit', [item['name'] for item in replies[1]['result']['tools']])
            self.assertIn('stream_thread', [item['name'] for item in replies[1]['result']['tools']])
            self.assertIn('thread_streams', [item['name'] for item in replies[1]['result']['tools']])
            self.assertIn('read_note', [item['name'] for item in replies[1]['result']['tools']])
            self.assertEqual(replies[0]['result']['instructions'], (destination / 'SKILL.md').read_text())
            self.assertEqual(replies[2]['result']['contents'][0]['text'], (destination / 'SKILL.md').read_text())
            self.assertTrue(replies[3]['result']['isError'])
            self.assertFalse(replies[4]['result']['isError'])
            self.assertTrue((destination / 'last-connected.json').exists())


class SavedVaultTests(unittest.TestCase):
    VAULT = '2a910840-b243-4475-91ba-1698a95bde48'

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name).resolve()
        self.root = self.base / 'scratch'
        self.root.mkdir()
        self.notes = self.vault('Notes', self.VAULT)
        self.note(self.notes, 'PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md', 'Use a registrar with free privacy.\nPay by card.')
        self.note(self.notes, 'Gym.md', 'Private lessons on Monday.')
        self.note(self.notes, '.obsidian/secret.md', 'private domains token')
        self.note(self.notes, '.trash/Old.md', 'private domains')
        self.setup_folders(self.notes)

    def vault(self, name, vault_id):
        folder = self.base / 'vaults' / name
        (folder / '.obsidian/t3-code').mkdir(parents=True)
        (folder / '.obsidian/t3-code/vault-identity.json').write_text(json.dumps(dict(version=1, vaultId=vault_id)))
        return folder

    def note(self, vault, path, text):
        (vault / path).parent.mkdir(parents=True, exist_ok=True)
        (vault / path).write_text(text, encoding='utf-8', newline='')

    def setup_folders(self, *folders):
        path = self.root / mcp.vault_files.CONFIG
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(dict(version=1, folders=[str(folder) for folder in folders])))

    def device(self, vault_id=VAULT, name='Notes'):
        client = str(uuid.uuid4())
        base = f'.t3-obsidian/clients/{vault_id}/{client}'
        (self.root / base).mkdir(parents=True)
        (self.root / base / 'ready.json').write_text(json.dumps(dict(version=1, vaultId=vault_id, vaultName=name, clientId=client, instanceId=str(uuid.uuid4()),
            token='a' * 64, expiresAt=time.time() * 1000 + 25_000, workspaceRoot=str(self.root), base=base)))
        return client

    def call(self, name, **arguments):
        result = mcp.call_tool(name, arguments, str(self.root))
        value = json.loads(result['content'][0]['text'])
        self.assertEqual(result['isError'], not value.get('ok', False))
        return value

    def test_finds_and_reads_a_saved_note_with_no_device_open(self):
        found = self.call('search_notes', query='Domains private')
        self.assertEqual(found['notice'], 'No note has every word. These notes have some of them.')
        self.assertEqual({item['notePath'] for item in found['results']}, {'PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md', 'Gym.md'})
        found = self.call('search_notes', query='domains privacy', vault='notes')
        self.assertEqual([item['notePath'] for item in found['results']], ['PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md'])
        self.assertEqual(found['results'][0]['matches'], [dict(line=1, text='Use a registrar with free privacy.')])
        self.assertEqual(found['results'][0]['vault'], str(self.notes))
        self.note(self.notes, 'Milk.md', 'Don\u2019t forget milk')
        for query in ['“Free privacy”?', "don't - forget milk ?"]:
            found = self.call('search_notes', query=query)
            self.assertEqual((found['total'], found.get('notice')), (1, None))
        for vault in ['Notes', self.VAULT, str(self.notes)]:
            with self.subTest(vault=vault):
                note = self.call('read_note', vault=vault, notePath='PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md')
                self.assertEqual((note['source'], note['content']), ('saved', 'Use a registrar with free privacy.\nPay by card.'))
                self.assertIn('can be behind', note['notice'])
        self.assertEqual(self.call('list_vaults')['vaults'], [dict(name='Notes', vaultId=self.VAULT, path=str(self.notes), saved=True, openDevices=0)])

    def test_reads_only_notes_inside_the_configured_folders(self):
        self.note(self.base, 'outside.md', 'private')
        (self.notes / 'Link.md').symlink_to(self.base / 'outside.md')
        (self.notes / 'Loop.md').symlink_to(self.notes / 'Loop.md')
        (self.notes / 'Settings.md').symlink_to(self.notes / '.obsidian/secret.md')
        (self.notes / 'data.json').write_text('{"token":"secret"}')
        (self.notes / 'Data.md').symlink_to(self.notes / 'data.json')
        for path in ['../../outside.md', str(self.base / 'outside.md'), 'Link.md', 'Settings.md', 'Data.md', '.obsidian/secret.md', '.trash/Old.md', 'PROJECT IDEAS/../.trash/Old.md', 'data.json', 'A\0.md']:
            for source in ['saved', 'auto']:
                with self.subTest(path=path, source=source):
                    try:
                        self.assertNotIn('content', self.call('read_note', vault='Notes', notePath=path, source=source))
                    except ValueError:
                        pass
        found = self.call('search_notes', query='private')
        self.assertEqual([item['notePath'] for item in found['results']], ['Gym.md'])
        self.assertEqual(self.call('search_notes', query='token')['total'], 0)
        for folder in ['..', '.obsidian', '../../scratch']:
            with self.subTest(folder=folder), self.assertRaises(ValueError):
                self.call('list_folder', vault='Notes', folder=folder)
        top = self.call('list_folder', vault='Notes')
        self.assertEqual((top['folder'], top['folders']), ('/', ['PROJECT IDEAS']))
        self.assertEqual(top['notes'], ['Gym.md'])
        self.assertEqual(self.call('list_folder', vault='Notes', folder='/PROJECT IDEAS/')['notes'], ['PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md'])

    def test_an_open_app_answers_first_and_the_saved_copy_covers_a_sleeping_device(self):
        client = self.device()
        with patch.object(mcp, 'send_command', return_value=dict(ok=True, notePath='Gym.md', content='unsaved text', hash='h', activeReplyIds=[])) as send:
            self.assertEqual((note := self.call('read_note', vault='Notes', notePath='Gym.md'))['content'], 'unsaved text')
            self.assertEqual(note['source'], 'live')
            self.assertEqual(send.call_args.kwargs['client_id'], client)
            self.assertLess(send.call_args.kwargs['timeout'], 20)
            self.assertEqual(self.call('read_note', vault=str(self.notes), notePath='Gym.md')['source'], 'live')
            send.reset_mock()
            self.assertEqual(self.call('read_note', vault='Notes', notePath='Gym.md', source='saved')['source'], 'saved')
            send.assert_not_called()
        asleep = dict(id='x', ok=False, pending=True, error='No command result was confirmed.')
        with patch.object(mcp, 'send_command', return_value=asleep):
            note = self.call('read_note', vault='Notes', notePath='Gym.md')
            self.assertEqual((note['source'], note['content']), ('saved', 'Private lessons on Monday.'))
            self.assertIn('did not answer in time', note['notice'])
            self.assertFalse(self.call('read_note', vault='Notes', notePath='Gym.md', clientId=client)['ok'], 'An exact device never falls back')
            self.assertFalse(self.call('read_note', vault='Notes', notePath='Gym.md', source='live')['ok'])
        self.device()
        with patch.object(mcp, 'send_command') as send:
            self.assertIn('Several devices', self.call('read_note', vault='Notes', notePath='Gym.md')['notice'])
            send.assert_not_called()

    def test_a_different_vault_with_the_same_name_never_answers_for_an_open_one(self):
        self.device('16d3b4a9-a556-45d2-b3a7-ea2c4d304613')
        with patch.object(mcp, 'send_command', return_value=dict(id='x', ok=False, error='The note is unavailable on this client.')):
            note = self.call('read_note', vault='Notes', notePath='Gym.md')
        self.assertNotIn('content', note)
        self.assertIn('different vault', note['error'])
        with patch.object(mcp, 'send_command', side_effect=lambda *args, **kwargs: dict(id='x', ok=True, content='other vault')) as send:
            result = self.call('search_notes', query='monday')['results'][0]
            self.assertEqual(self.call('read_note', vault=result['vault'], notePath=result['notePath'])['content'], 'Private lessons on Monday.')
            send.assert_not_called()
            self.assertIn('not confirmed as the same vault', self.call('read_note', vault='Notes', notePath='Gym.md')['notice'])
            self.assertIn('not confirmed as the same vault', self.call('read_note', vault='Notes', notePath='Only in the app.md')['notice'])
        self.assertEqual([(item['saved'], item['openDevices']) for item in self.call('list_vaults')['vaults']], [(True, 0), (False, 1)])

    def test_ambiguous_missing_and_damaged_setups_say_what_to_do(self):
        other = self.base / 'copy/Notes'
        other.mkdir(parents=True)
        self.note(other, 'Gym.md', 'other')
        self.setup_folders(self.notes, other, self.base / 'gone/Work', '/', 'relative')
        with self.assertRaisesRegex(ValueError, 'More than one vault folder'):
            self.call('search_notes', query='gym', vault='Notes')
        self.assertIn('More than one vault folder', self.call('read_note', vault='Notes', notePath='Gym.md')['error'])
        self.assertEqual(self.call('read_note', vault=str(other), notePath='Gym.md')['content'], 'other')
        found = self.call('search_notes', query='gym')
        self.assertEqual((found['total'], found['incomplete']), (2, True))
        self.assertIn(str(self.base / 'gone/Work'), found['warning'])
        with self.assertRaisesRegex(ValueError, 'not available'):
            self.call('search_notes', query='gym', vault='Work')
        with self.assertRaisesRegex(ValueError, 'Available: "Notes"'):
            self.call('list_folder', vault='Diary')
        self.assertIn('"Notes"', self.call('read_note', vault='Phone vault', notePath='Gym.md')['error'])
        self.setup_folders()
        self.assertIn('Vault folders', self.call('search_notes', query='gym')['error'])
        self.assertIn('read the file there directly', self.call('read_note', vault='Notes', notePath='Gym.md')['error'])
        (self.root / mcp.vault_files.CONFIG).write_text('{')
        with self.assertRaisesRegex(ValueError, 'damaged'):
            self.call('list_vaults')

    def test_search_reports_when_it_stops_at_a_limit(self):
        with patch.object(mcp.vault_files, 'MAX_NOTES', 1):
            self.assertTrue(self.call('search_notes', query='private')['incomplete'])
        (self.notes / 'Large private.md').write_bytes(b'x' * 100)
        (self.notes / 'Broken private.md').write_bytes(b'\xff\xfe')
        with patch.object(mcp.vault_files, 'MAX_NOTE', 50):
            found = self.call('search_notes', query='private')
        self.assertEqual({item['notePath'] for item in found['results']}, {'Gym.md', 'Large private.md', 'Broken private.md'})
        self.assertIn('2 notes or folders could not be read', found['warning'])
        with patch.object(mcp.vault_files, 'SEARCH_SECONDS', -1):
            self.assertEqual((self.call('search_notes', query='private')['notesSearched'], found['ok']), (0, True))
        with patch.object(mcp.vault_files, 'cloud_only', return_value=True):
            found = self.call('search_notes', query='private')
            self.assertEqual({item['notePath'] for item in found['results']}, {'Large private.md', 'Broken private.md'})
            self.assertIn('online only', found['warning'])

    @unittest.skipIf(not hasattr(os, 'geteuid') or os.geteuid() == 0, 'needs file permissions')
    def test_a_folder_that_cannot_be_opened_is_never_an_empty_answer(self):
        blocked = self.notes / 'PROJECT IDEAS'
        for folder in (blocked, self.notes):
            self.addCleanup(folder.chmod, 0o700)
        blocked.chmod(0)
        found = self.call('search_notes', query='domains')
        self.assertTrue(found['incomplete'])
        self.assertIn('1 notes or folders could not be read', found['warning'])
        self.assertIn('could not open', self.call('read_note', vault='Notes', notePath='PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md')['error'])
        self.notes.chmod(0)
        self.assertFalse(self.call('search_notes', query='domains')['ok'])
        self.assertFalse(self.call('list_vaults')['vaults'][0]['saved'])
        self.assertIn('refused access', self.call('read_note', vault='Notes', notePath='Gym.md')['error'])

    def test_links_that_leave_the_vault_are_reported_and_accents_match_in_both_forms(self):
        self.note(self.base, 'work/Linked.md', 'private')
        (self.notes / 'work').symlink_to(self.base / 'work')
        (self.notes / 'Again').symlink_to(self.notes / 'PROJECT IDEAS')
        self.assertIn('1 links to places outside', self.call('search_notes', query='private')['warning'])
        (self.notes / 'PROJECT IDEAS/Top').symlink_to(self.notes / 'Diary')
        self.note(self.notes, 'Diary/Zebra.md', 'zebra')
        self.assertIn('1 links', self.call('search_notes', query='zebra', vault='Notes', folder='PROJECT IDEAS')['warning'])
        self.assertIn('skippedLinks', self.call('list_folder', vault='Notes'))
        self.assertEqual(self.call('search_notes', query='anonymously')['total'], 1)
        self.note(self.notes, 'Cafe\u0301/Menu\u0301.md', 'ß' * 600 + ' coffee')
        self.assertIn('coffee', self.call('search_notes', query='coffee')['results'][0]['matches'][0]['text'])
        self.assertIn('coffee', self.call('read_note', vault='Notes', notePath='Caf\u00e9/Men\u00fa.md')['content'])

    def test_a_saved_folder_without_an_id_never_guesses_the_open_vault_for_an_edit(self):
        (self.notes / '.obsidian/t3-code/vault-identity.json').unlink()
        client = self.device()
        path = self.call('search_notes', query='monday')['results'][0]['vault']
        with patch.object(mcp, 'send_command', return_value=dict(id='x', ok=True, content='live')) as send:
            with self.assertRaisesRegex(ValueError, f'"Notes" .ID {self.VAULT}.*call again with its ID'):
                self.call('prepare_note_edit', vault=path, notePath='Gym.md')
            note = self.call('read_note', vault=path, notePath='Gym.md')
            self.assertEqual(note['source'], 'saved')
            self.assertIn(self.VAULT, note['notice'])
            send.assert_not_called()
            listed = self.call('connected_clients', vault=path)
            self.assertEqual([item['clientId'] for item in listed['clients']], [client])
            self.assertIn('not confirmed', listed['notice'])
            self.call('prepare_note_edit', vault=self.VAULT, notePath='Gym.md')
            self.assertEqual(send.call_args.args[0], self.VAULT)
        with patch.object(mcp, 'send_command', return_value=dict(id=str(uuid.uuid4()), ok=False, pending=True)):
            self.assertIn('not confirmed', self.call('read_note', vault='Notes', notePath='Gym.md')['notice'])

    def test_a_copied_settings_folder_does_not_send_a_folder_path_to_the_other_vault(self):
        self.device(name='Home')
        with patch.object(mcp, 'send_command', return_value=dict(id='x', ok=True, content='text of Home')) as send:
            for vault in [str(self.notes), 'Notes']:
                note = self.call('read_note', vault=vault, notePath='Gym.md')
                self.assertEqual((note['source'], note['content']), ('saved', 'Private lessons on Monday.'))
                self.assertIn('"Home"', note['notice'])
            for arguments in [dict(name='create_note', proposed='x'), dict(name='read_note', source='live')]:
                with self.assertRaisesRegex(ValueError, '"Home"'):
                    self.call(vault=str(self.notes), notePath='New.md', **arguments)
            send.assert_not_called()
        self.assertEqual([(item['name'], item['openDevices']) for item in self.call('list_vaults')['vaults']], [('Notes', 0), ('Home', 1)])

    def test_the_path_of_a_search_result_reaches_one_exact_device(self):
        client = self.device()
        with patch.object(mcp, 'send_command', side_effect=lambda *args, **kwargs: dict(id='x', ok=True, content='live')) as send:
            self.assertEqual(self.call('read_note', vault=str(self.notes), notePath='Gym.md', source='live')['source'], 'live')
            self.device()
            self.assertIn('clientId', self.call('read_note', vault=str(self.notes), notePath='Gym.md')['notice'])
            self.assertEqual(self.call('read_note', vault=str(self.notes), notePath='Gym.md', clientId=client)['source'], 'live')
            self.assertEqual(send.call_args.kwargs['client_id'], client)
        with self.assertRaisesRegex(ValueError, 'needs the vault open'):
            self.call('create_note', vault=str(self.notes), notePath='New.md', proposed='x', clientId=str(uuid.uuid4()))

    def test_a_renamed_settings_folder_still_identifies_the_vault(self):
        (self.notes / '.obsidian').rename(self.notes / '.settings')
        self.assertEqual(self.call('list_vaults')['vaults'][0]['vaultId'], self.VAULT)

    def test_an_unanswered_read_leaves_no_request_and_a_broken_transport_keeps_saved_reads(self):
        client = self.device()
        requests = self.root / f'.t3-obsidian/clients/{self.VAULT}/{client}/requests'
        real = mcp.send_command
        with patch.object(mcp, 'send_command', side_effect=lambda *args, **kwargs: real(*args, **{**kwargs, 'timeout': 0.2})):
            self.assertEqual(self.call('read_note', vault='Notes', notePath='Gym')['source'], 'saved')
        self.assertEqual(list(requests.iterdir()), [])
        with patch.object(mcp, 'send_command', return_value=dict(ok=True, content='x')) as send:
            self.call('read_note', vault='Notes', notePath='Gym')
            self.assertEqual(send.call_args.args[1]['notePath'], 'Gym.md')
            self.call('create_note', vault=str(self.notes), notePath='New.md', proposed='x')
            self.assertEqual(send.call_args.args[0], self.VAULT, 'A folder path from a search selects the open app of the same vault')
        with patch.object(mcp, 'send_command', return_value=dict(ok=False, pending=True)), patch.object(mcp, 'remove_owned', side_effect=PermissionError('in use')):
            self.assertEqual(self.call('read_note', vault='Notes', notePath='Gym')['source'], 'saved')
        with patch.object(mcp, 'select_client', side_effect=ValueError('Too many')):
            listed = self.call('list_vaults')
            self.assertTrue(listed['vaults'][0]['saved'])
            self.assertIn('Too many', listed['notice'])
        for name in ['send_command', 'select_client']:
            with self.subTest(name=name), patch.object(mcp, name, side_effect=OSError('broken')):
                self.assertEqual(self.call('read_note', vault='Notes', notePath='Gym.md')['source'], 'saved')

    def test_the_start_of_the_skill_has_the_rules_that_agents_need_when_it_is_cut_off(self):
        # Claude Code shows only the first part of the server instructions.
        start = (ROOT / 'skills/obsidian-t3/SKILL.md').read_text(encoding='utf-8')[:3000]
        for text in ['search_notes', 'read_note', 'note_context', 'thread_streams', 'stream_thread', 'paused or cancelled', 'Never write to vault files directly', 'call the `instructions` tool']:
            self.assertIn(text, start)


if __name__ == '__main__':
    unittest.main()
