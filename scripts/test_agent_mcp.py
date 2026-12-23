import importlib.util
import itertools
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
import uuid
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / 'scripts'), str(ROOT / 'agent')]
spec = importlib.util.spec_from_file_location('agent_mcp', ROOT / 'agent/mcp_server.py')
mcp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mcp)


class AgentMcpTests(unittest.TestCase):
    def one_device(self):
        device = patch.object(mcp, 'select_client', return_value=[(Path('/test'), dict(clientId='phone', vaultId='vault-id', vaultName='Lab'))])
        device.start()
        self.addCleanup(device.stop)

    def test_continuation_registration_uses_existing_thread_command_without_a_prompt(self):
        self.one_device()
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
        self.one_device()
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
        self.one_device()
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
        self.one_device()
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
        self.assertEqual([(call.kwargs['client_id'], call.kwargs['vault_id']) for call in send.call_args_list], [('phone', 'vault-id')] * 2)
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

    def device(self, vault_id=VAULT, name='Notes', path=None):
        client = str(uuid.uuid4())
        base = f'.t3-obsidian/clients/{vault_id}/{client}'
        (self.root / base).mkdir(parents=True)
        (self.root / base / 'ready.json').write_text(json.dumps(dict(version=1, vaultId=vault_id, vaultName=name, vaultPath=path, clientId=client, instanceId=str(uuid.uuid4()),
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
                self.assertIn(f'the file in {self.notes} on this T3 computer', note['notice'])
        self.assertEqual(self.call('list_vaults'), dict(ok=True, savedFolders=[dict(name='Notes', vaultId=self.VAULT, path=str(self.notes), available=True)], openVaults=[]))
        self.note(self.notes, 'Tasks.md', '\u2705 milk')
        self.assertEqual([item['notePath'] for item in self.call('search_notes', query='\u2705 + milk')['results']], ['Tasks.md'])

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

    def test_a_name_or_id_asks_the_open_app_first_and_a_folder_path_reads_the_folder(self):
        path, live = str(self.notes), dict(ok=True, notePath='Gym.md', content='unsaved text', hash='h', activeReplyIds=[])
        client = self.device(path=path)
        with patch.object(mcp, 'send_command', side_effect=lambda *args, **kwargs: dict(live)) as send:
            for vault in ['Notes', 'notes', self.VAULT]:
                note = self.call('read_note', vault=vault, notePath='Gym.md')
                self.assertEqual((note['source'], note['content'], note['vault'], note['vaultId']), ('live', 'unsaved text', 'Notes', self.VAULT))
                self.assertEqual(send.call_args.kwargs['client_id'], client)
                self.assertLess(send.call_args.kwargs['timeout'], 20)
            send.reset_mock()
            self.assertEqual(self.call('read_note', vault='Notes', notePath='Gym.md', source='saved')['source'], 'saved')
            self.assertEqual(self.call('read_note', vault=path, notePath='Gym.md')['source'], 'saved')
            self.assertIn('not in ' + path, self.call('read_note', vault=path, notePath='Missing.md')['error'])
            send.assert_not_called()
            self.assertEqual(self.call('read_note', vault=path, notePath='Gym.md', source='live')['source'], 'live')
            self.setup_folders()
            self.assertEqual(self.call('read_note', vault=path, notePath='Gym.md')['source'], 'live', 'Without this saved folder, the app that reports the path answers')
            self.setup_folders(self.notes)
        for answer, reason in [(dict(id='x', ok=False, pending=True, error='No command result was confirmed.'), 'did not answer in time'),
                               (dict(id='x', ok=False, error='The note is unavailable.'), 'refused: The note is unavailable.'),
                               (dict(id='x', ok=False, pending=True, error='The current note is unavailable.'), 'refused: The current note is unavailable.')]:
            with patch.object(mcp, 'send_command', return_value=answer):
                for vault in ['Notes', self.VAULT]:
                    note = self.call('read_note', vault=vault, notePath='Gym.md')
                    self.assertEqual((note['source'], note['content'], note['vault']), ('saved', 'Private lessons on Monday.', path))
                    self.assertIn(reason, note['notice'])
                for exact in [dict(clientId=client), dict(source='live')]:
                    self.assertNotIn('content', self.call('read_note', vault='Notes', notePath='Gym.md', **exact), 'An exact device never falls back')
        self.device()
        with patch.object(mcp, 'send_command') as send:
            self.assertIn('Several open devices', self.call('read_note', vault='Notes', notePath='Gym.md')['notice'])
            refused = self.call('read_note', vault='Notes', notePath='Gym.md', source='live')
            self.assertIn('clientId of one device', refused['error'])
            self.assertIn(client, [item for vault in refused['openVaults'] for item in vault['clientIds']])
            send.assert_not_called()

    def test_a_vault_name_in_another_letter_case_still_asks_the_open_app(self):
        for name, folders in itertools.product(['Notes', 'NOTES', 'notes'], [[self.notes], []]):
            shutil.rmtree(self.root / '.t3-obsidian/clients', ignore_errors=True)
            client = self.device(name=name)
            self.setup_folders(*folders)
            for vault in ['Notes', 'NOTES', 'notes']:
                with self.subTest(name=name, folders=folders, vault=vault), patch.object(mcp, 'send_command', return_value=dict(ok=True, content='unsaved text')) as send:
                    note = self.call('read_note', vault=vault, notePath='Gym.md')
                    self.assertEqual((note['source'], note['vault'], send.call_args.kwargs['client_id']), ('live', name, client))
                    for exact in [dict(clientId=client), dict(source='live')]:
                        self.assertEqual(self.call('read_note', vault=vault, notePath='Gym.md', **exact)['source'], 'live')
                    self.assertEqual([item['clientId'] for item in self.call('connected_clients', vault=vault)['clients']], [client])
                    self.call('create_note', vault=vault, notePath='New.md', proposed='x')
                    self.assertEqual(send.call_args.kwargs['client_id'], client)
        self.device(vault_id='16d3b4a9-a556-45d2-b3a7-ea2c4d304613', name='NOTES')
        with patch.object(mcp, 'send_command', return_value=dict(ok=True)) as send:
            self.call('create_note', vault='notes', notePath='New.md', proposed='x')
            self.assertEqual(send.call_args.kwargs['client_id'], client, 'The exact name comes first')
            send.reset_mock()
            refused = self.call('create_note', vault='Notes', notePath='New.md', proposed='x')
            self.assertEqual((send.called, len(refused['openVaults'])), (False, 2))
            self.assertIn('More than one open device', refused['error'])
        self.device(vault_id='16d3b4a9-a556-45d2-b3a7-ea2c4d304613', name=None)
        self.assertFalse(self.call('read_note', vault='', notePath='Gym.md')['ok'])

    def test_note_paths_have_the_form_that_obsidian_uses(self):
        self.note(self.notes, 'Team\u00a0plans/Cafe\u0301\u202fmenu.md', 'espresso')
        shown = 'Team plans/Caf\u00e9 menu.md'
        self.assertEqual(self.call('search_notes', query='espresso')['results'][0]['notePath'], shown)
        self.assertIn('Team plans', self.call('list_folder', vault='Notes')['folders'])
        listed = self.call('list_folder', vault='Notes', folder='Team plans')
        self.assertEqual((listed['folder'], listed['notes']), ('Team plans', [shown]))
        for path in [shown, shown[:-3], 'Team\u00a0plans/Cafe\u0301\u202fmenu']:
            note = self.call('read_note', vault='Notes', notePath=path)
            self.assertEqual((note['source'], note['notePath'], note['content']), ('saved', shown, 'espresso'))
        self.device()
        for folders in [[self.notes], []]:
            self.setup_folders(*folders)
            for path in [shown, shown[:-3], 'Team\u00a0plans/Cafe\u0301\u202fmenu']:
                for exact in [dict(), dict(source='live')]:
                    with self.subTest(folders=folders, path=path, exact=exact), patch.object(mcp, 'send_command', return_value=dict(ok=True, content='live')) as send:
                        self.assertEqual(self.call('read_note', vault='Notes', notePath=path, **exact)['source'], 'live')
                        self.assertEqual(send.call_args.args[1]['notePath'], shown)
        self.setup_folders(self.notes)
        self.note(self.notes, '.Boat.md.icloud', 'placeholder')
        with patch.object(mcp, 'send_command', return_value=dict(ok=True, content='live')) as send:
            self.call('read_note', vault='Notes', notePath='Boat')
            self.call('read_note', vault='Notes', notePath='gym.md')
            self.assertEqual([call.args[1]['notePath'] for call in send.call_args_list], ['Boat.md', 'gym.md'], 'The app never gets a path from the saved folder')

    def test_a_file_error_affects_one_note_or_one_folder_only(self):
        other = self.vault('Work', '16d3b4a9-a556-45d2-b3a7-ea2c4d304613')
        self.note(other, 'Gym.md', 'work gym')
        self.setup_folders(self.notes, other)
        real_link, real_path = Path.is_symlink, Path.resolve
        def broken(real, error, target):
            return lambda path, *args: (_ for _ in ()).throw(error) if path == target else real(path, *args)
        with patch.object(Path, 'is_symlink', autospec=True, side_effect=broken(real_link, PermissionError(13, 'denied'), self.notes / 'Gym.md')):
            found = self.call('search_notes', query='gym')
        self.assertEqual([item['vault'] for item in found['results']], [str(other)])
        self.assertIn('1 notes or folders could not be read, so this search can miss them', found['warning'])
        with patch.object(Path, 'resolve', autospec=True, side_effect=broken(real_path, OSError(362, 'cloud'), self.notes)):
            found, listed = self.call('search_notes', query='gym'), self.call('list_vaults')
        self.assertEqual([item['vault'] for item in found['results']], [str(other)])
        self.assertIn('Not searched. This vault folder is not available on this T3 computer now: ' + str(self.notes), found['warning'])
        self.assertEqual([item['available'] for item in listed['savedFolders']], [False, True])
        self.assertIn('This note is not in', self.call('read_note', vault=str(self.notes), notePath='x' * 251, source='saved')['error'])
        start = mcp.vault_files.start_folder
        with patch.object(mcp.vault_files, 'start_folder', side_effect=lambda item, folder: (_ for _ in ()).throw(ValueError('gone')) if item['path'] == str(other) else start(item, folder)):
            found = self.call('search_notes', query='gym')
            self.assertEqual(([item['vault'] for item in found['results']], found['incomplete']), ([str(self.notes)], True))
            with self.assertRaisesRegex(ValueError, 'gone'):
                self.call('search_notes', query='gym', vault='Work')

    def test_an_exact_folder_name_comes_first_and_line_numbers_match_the_file(self):
        other = self.base / 'more/NOTES'
        other.mkdir(parents=True)
        self.note(other, 'Lines.md', 'one\u2028two\r\nboat\n\x0cboat')
        self.setup_folders(self.notes, other)
        found = self.call('search_notes', query='boat', vault='NOTES')
        self.assertEqual([item['line'] for item in found['results'][0]['matches']], [2, 3])
        with self.assertRaisesRegex(ValueError, 'More than one vault folder'):
            self.call('search_notes', query='boat', vault='notes')

    def test_a_missing_vault_can_be_opened_only_when_nothing_else_helps(self):
        advice = 'the user can open the vault in Obsidian'
        self.assertIn(advice, self.call('read_note', vault='Phone', notePath='Gym.md')['error'])
        self.assertNotIn(advice, self.call('read_note', vault='Notes', notePath='Wrong.md')['error'])
        self.setup_folders(self.notes, self.base / 'copy/Notes', self.base / 'gone/Work')
        (self.base / 'copy/Notes').mkdir(parents=True)
        self.assertNotIn(advice, self.call('read_note', vault='Notes', notePath='Gym.md')['error'], 'The full path works')
        self.assertIn(advice, self.call('read_note', vault='Work', notePath='Gym.md')['error'])
        self.device(vault_id='16d3b4a9-a556-45d2-b3a7-ea2c4d304613', name='Work')
        self.assertNotIn(advice, self.call('read_note', vault='Phone', notePath='Gym.md')['error'])

    def test_a_folder_path_sends_an_edit_only_to_the_one_device_that_reports_it(self):
        other, path = '16d3b4a9-a556-45d2-b3a7-ea2c4d304613', str(self.notes)
        identity = self.notes / '.obsidian/t3-code/vault-identity.json'
        for saved_id, name, same_path, second in itertools.product([self.VAULT, other, None], ['Notes', 'Phone'], [True, False], [None, True, False]):
            with self.subTest(saved_id=saved_id, name=name, same_path=same_path, second=second):
                shutil.rmtree(self.root / '.t3-obsidian/clients', ignore_errors=True)
                identity.write_text(json.dumps(dict(version=1, vaultId=saved_id)))
                reported = [same_path] + ([] if second is None else [second])
                clients = [self.device(name=name, path=path if item else '/phone/' + name) for item in reported]
                with patch.object(mcp, 'send_command', return_value=dict(ok=True)) as send:
                    result = self.call('create_note', vault=path, notePath='New.md', proposed='x')
                    if sum(reported) == 1:
                        self.assertEqual((send.call_args.kwargs['client_id'], send.call_args.kwargs['vault_id']), (clients[reported.index(True)], self.VAULT))
                        continue
                    send.assert_not_called()
                    self.assertIn('No command was sent', result['error'])
                    listed = result['openVaults']
                    self.assertEqual(({item['name'] for item in listed}, {item['vaultId'] for item in listed}, {client for item in listed for client in item['clientIds']}), ({name}, {self.VAULT}, set(clients)))
                    note = self.call('read_note', vault=path, notePath='Gym.md')
                    self.assertEqual((note['source'], note['vault']), ('saved', path))
                    if not any(reported):
                        self.assertEqual(self.call('connected_clients', vault=path), dict(ok=True, clients=[], openVaults=listed, notice='No open device matches. openVaults lists the vaults that are open now.'))

    def test_answers_name_the_vault_that_they_come_from_and_never_match_it_to_another(self):
        phone = self.device('16d3b4a9-a556-45d2-b3a7-ea2c4d304613', 'Phone')
        listed = self.call('list_vaults')
        self.assertEqual([item['name'] for item in listed['savedFolders']], ['Notes'])
        self.assertEqual(listed['openVaults'], [dict(name='Phone', vaultId='16d3b4a9-a556-45d2-b3a7-ea2c4d304613', devicePath=None, clientIds=[phone])])
        for vault in ['Notes', self.VAULT]:
            refused = self.call('prepare_note_edit', vault=vault, notePath='Gym.md')
            self.assertEqual(refused['openVaults'], listed['openVaults'])
            self.assertIn('use read_note', refused['error'])
        with patch.object(mcp, 'send_command', return_value=dict(id='x', ok=False, pending=True, error='No command result was confirmed.')) as send:
            note = self.call('read_note', vault='Phone', notePath='Gym.md')
            self.assertEqual((note['pending'], send.call_args.kwargs['timeout']), (True, 45))
            self.assertIn('another name: "Notes"', note['error'])
        self.setup_folders()
        with patch.object(mcp, 'send_command', return_value=dict(id='x', ok=False, error='Check the exact path.')) as send:
            note = self.call('read_note', vault='Phone', notePath='Wrong.md')
            self.assertIn('no saved folder set up', note['error'])
            self.assertNotIn('open the vault', note['error'])
            send.reset_mock()
            for vault in ['', '/']:
                self.assertFalse(self.call('create_note', vault=vault, notePath='New.md', proposed='x')['ok'], 'A phone reports no path')
            send.assert_not_called()
        self.setup_folders(self.notes)
        shutil.rmtree(self.root / '.t3-obsidian/clients')
        self.assertIn('No vault is open', self.call('prepare_note_edit', vault='Notes', notePath='Gym.md')['error'])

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
        self.assertIn(str(self.base / 'gone/Work'), self.call('list_vaults')['savedFolders'][2]['problem'])
        with self.assertRaisesRegex(ValueError, 'not available'):
            self.call('search_notes', query='gym', vault='Work')
        with patch.object(mcp.vault_files, 'vault_id', return_value=None) as checked:
            self.assertEqual(self.call('read_note', vault=str(other), notePath='Gym.md')['content'], 'other')
            self.assertEqual(checked.call_count, 1, 'A folder path does not wait for the other folders')
        with self.assertRaisesRegex(ValueError, 'Available: "Notes"'):
            self.call('list_folder', vault='Diary')
        self.assertIn('"Notes"', self.call('read_note', vault='Phone vault', notePath='Gym.md')['error'])
        self.setup_folders(self.base / 'gone/Work')
        for text in [self.call('search_notes', query='gym')['error'], self.call('list_vaults')['notice']]:
            self.assertIn('not available on this T3 computer now: ' + str(self.base / 'gone/Work'), text)
            self.assertNotIn('can add one', text)
        self.setup_folders()
        self.assertIn('Vault folders', self.call('search_notes', query='gym')['error'])
        self.assertIn('read the file there directly', self.call('read_note', vault='Notes', notePath='Gym.md')['error'])
        (self.root / mcp.vault_files.CONFIG).write_text('{')
        client = self.device(path=str(self.notes))
        listed = self.call('list_vaults')
        self.assertIn('damaged', listed['notice'])
        self.assertEqual((listed['savedFolders'], listed['openVaults'][0]['clientIds']), ([], [client]))
        with patch.object(mcp, 'send_command', return_value=dict(ok=True)) as send:
            self.call('create_note', vault=str(self.notes), notePath='New.md', proposed='x')
            self.assertEqual(send.call_args.kwargs['client_id'], client, 'An edit does not need the folder list')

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

    def test_the_time_limit_also_stops_a_search_between_folders_and_files_that_are_not_notes(self):
        now, calls = [0], []
        def slow(real):
            def run(path, *args, **options):
                if Path(path).parent.name == 'Many':
                    now[0] += 1
                    calls.append(path)
                return real(path, *args, **options)
            return run
        def seconds():
            now[0] = 0
            calls.clear()
            with patch.object(mcp.vault_files, 'time', SimpleNamespace(monotonic=lambda: now[0])), \
                    patch.object(os.path, 'islink', slow(os.path.islink)), patch.object(Path, 'resolve', slow(Path.resolve)):
                found = self.call('search_notes', query='private')
            self.assertIn('stopped at its limit', found['warning'])
            return len(calls)
        for number in range(60):
            self.note(self.notes, f'Many/{number}.pdf', '')
        self.assertLessEqual(seconds(), 21)
        shutil.rmtree(self.notes / 'Many')
        for number in range(60):
            (self.notes / f'Many/{number}').mkdir(parents=True)
        self.assertLessEqual(seconds(), 21)

    def test_search_covers_nested_folders_once_and_says_what_it_leaves_out(self):
        self.setup_folders(self.notes, self.notes / 'PROJECT IDEAS')
        found = self.call('search_notes', query='registrar')
        self.assertEqual([(item['vault'], item['notePath']) for item in found['results']], [(str(self.notes), 'PROJECT IDEAS/BUY DOMAINS ANONYMOUSLY.md')])
        self.setup_folders(self.notes)
        for number in range(25):
            self.note(self.notes, f'Trips/{number}.md', 'train')
        os.utime(self.notes / 'Trips/3.md', (-400 * 86400, -400 * 86400))
        found = self.call('search_notes', query='train')
        self.assertEqual((len(found['results']), found['total']), (20, 25))
        self.assertIn('first 20 of 25', found['notice'])
        self.assertIn('Use more distinctive words', found['notice'])
        self.assertTrue(self.call('read_note', vault='Notes', notePath='Trips/3.md')['modified'].startswith('1968'))
        self.note(self.notes, '.Boat.md.icloud', 'placeholder')
        self.assertIn('1 notes or folders could not be read', self.call('search_notes', query='boat')['warning'])
        listed = self.call('list_folder', vault='Notes')
        self.assertTrue(listed['incomplete'])
        self.assertIn('1 entries could not be read', listed['warning'])
        self.assertIn('online only in iCloud', self.call('read_note', vault='Notes', notePath='Boat')['error'])
        real = Path.resolve
        with patch.object(Path, 'resolve', autospec=True, side_effect=lambda path, *args: (_ for _ in ()).throw(OSError(362, 'cloud')) if path.name == 'Trips' else real(path, *args)):
            found = self.call('search_notes', query='registrar')
        self.assertEqual(found['total'], 1)
        self.assertIn('2 notes or folders could not be read', found['warning'])

    @unittest.skipUnless(sys.platform == 'linux', 'needs file names that are not UTF-8')
    def test_a_file_name_that_is_not_text_does_not_hide_other_notes(self):
        with open(os.fsencode(self.notes) + b'/\xff gym.md', 'w') as file:
            file.write('gym')
        found, listed = self.call('search_notes', query='gym'), self.call('list_folder', vault='Notes')
        json.dumps([found, listed], ensure_ascii=False).encode('utf-8')
        self.assertEqual(([item['notePath'] for item in found['results']], listed['notes']), (['Gym.md'], ['Gym.md']))
        self.assertIn('could not be read', found['warning'])
        self.assertIn('could not be read', listed['warning'])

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
        self.assertFalse(self.call('list_vaults')['savedFolders'][0]['available'])
        self.assertIn('refused access', self.call('read_note', vault='Notes', notePath='Gym.md')['error'])

    def test_links_that_leave_the_vault_are_reported_and_accents_match_in_both_forms(self):
        self.note(self.base, 'work/Linked.md', 'private')
        (self.notes / 'work').symlink_to(self.base / 'work')
        (self.notes / 'Again').symlink_to(self.notes / 'PROJECT IDEAS')
        self.assertIn('1 links to places outside', self.call('search_notes', query='private')['warning'])
        (self.notes / 'Unmounted').symlink_to(self.base / 'nas')
        self.assertIn('2 links', self.call('search_notes', query='zebra')['warning'], 'A link to a missing folder is reported')
        (self.notes / 'Unmounted').unlink()
        (self.notes / 'PROJECT IDEAS/Shortcut.md').symlink_to(self.notes / 'Gym.md')
        for folders in itertools.permutations([self.notes, self.notes / 'PROJECT IDEAS']):
            self.setup_folders(*folders)
            self.assertEqual(self.call('search_notes', query='shortcut')['total'], 1, 'The order of nested folders does not matter')
        (self.notes / 'PROJECT IDEAS/Shortcut.md').unlink()
        self.setup_folders(self.notes)
        (self.notes / 'PROJECT IDEAS/Top').symlink_to(self.notes / 'Diary')
        self.note(self.notes, 'Diary/Zebra.md', 'zebra')
        self.assertIn('1 links', self.call('search_notes', query='zebra', vault='Notes', folder='PROJECT IDEAS')['warning'])
        self.assertIn('skippedLinks', self.call('list_folder', vault='Notes'))
        self.setup_folders(self.notes, self.notes / 'work')
        self.assertEqual(self.call('read_note', vault=str(self.notes / 'work'), notePath='Linked.md')['content'], 'private')
        (self.base / 'alias').symlink_to(self.notes)
        self.setup_folders(self.notes, self.base / 'alias')
        self.assertEqual((self.call('search_notes', query='private')['total'], len(self.call('list_vaults')['savedFolders'])), (1, 2))
        self.assertEqual(self.call('read_note', vault=self.VAULT, notePath='Gym.md')['vault'], str(self.notes))
        self.assertEqual(self.call('read_note', vault=str(self.base / 'alias'), notePath='Gym.md')['source'], 'saved')
        self.setup_folders(self.notes, self.base / 'work')
        found = self.call('search_notes', query='private')
        self.assertEqual(({item['notePath'] for item in found['results']}, found.get('warning')), ({'Gym.md', 'Linked.md'}, None), 'The linked folder is searched as its own vault')
        self.setup_folders(self.notes)
        self.assertEqual(self.call('search_notes', query='anonymously')['total'], 1)
        self.note(self.notes, 'Cafe\u0301/Menu\u0301.md', 'ß' * 600 + ' coffee')
        self.assertIn('coffee', self.call('search_notes', query='coffee')['results'][0]['matches'][0]['text'])
        self.assertIn('coffee', self.call('read_note', vault='Notes', notePath='Caf\u00e9/Men\u00fa.md')['content'])
        self.device()
        with patch.object(mcp, 'send_command', return_value=dict(ok=True, content='live')) as send:
            self.call('read_note', vault='Notes', notePath='Caf\u00e9/Men\u00fa')
            self.assertEqual(send.call_args.args[1]['notePath'], 'Caf\u00e9/Men\u00fa.md', 'The app gets the path as it was given')

    def test_a_renamed_settings_folder_still_identifies_the_vault(self):
        (self.notes / '.obsidian').rename(self.notes / '.settings')
        self.assertEqual(self.call('list_vaults')['savedFolders'][0]['vaultId'], self.VAULT)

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
        with patch.object(mcp, 'send_command', return_value=dict(ok=False, pending=True)), patch.object(mcp, 'remove_owned', side_effect=PermissionError('in use')):
            self.assertEqual(self.call('read_note', vault='Notes', notePath='Gym')['source'], 'saved')
        with patch.object(mcp, 'select_client', side_effect=ValueError('Too many')):
            listed = self.call('list_vaults')
            self.assertTrue(listed['savedFolders'][0]['available'])
            self.assertIn('Too many', listed['notice'])
            self.assertNotIn('could not be checked', self.call('read_note', vault=str(self.notes), notePath='Gym.md')['notice'])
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
