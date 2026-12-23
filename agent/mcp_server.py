"""Obsidian note access, checked commands and bundled skill over MCP stdio.

Runs on the T3 machine, with Python 3 and no third-party dependencies.
Saved vault folders on this machine are read-only here. Only the connected
Obsidian plugin edits notes. No incoming port is opened.
"""
from __future__ import annotations
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
import json
from pathlib import Path
import sys
import threading
import time
import uuid
from connect_commands import atomic_text, normalized_path, remove_owned, select_client, send_command
import vault_files

PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']
MAX_MESSAGE = 2_200_000
SKILL = Path(__file__).with_name('SKILL.md')
URI = 't3-obsidian://instructions'


def string(description):
    return dict(type='string', description=description)


TARGET = dict(vault=string('Name or UUID of a vault that is open in Obsidian, from the message footer, list_vaults or connected_clients.'),
              clientId=string('Exact device UUID; required when several open devices match.'),
              requestId=string('Stable UUID. Reuse after an unconfirmed result; never replace it to repeat an operation.'),
              retry=dict(type='boolean', description='Explicit retry after a confirmed failure and inspection. Ambiguous execution never replays.'))
SAVED = string('Vault name, UUID or path, from the message footer, the user, list_vaults or a search result.')
NOTE = string('Exact vault-relative Markdown path, for example from search_notes.')
FOLDER = string('Vault-relative folder; / means the vault root.')
BINDING = string('Exact response binding UUID from note_context, not a thread ID.')
HASH = string('SHA-256 checksum returned by the plugin after reading the current note.')


def tool(name, description, properties=None, required=(), readonly=False):
    return dict(name=name, description=description,
                inputSchema=dict(type='object', properties={**TARGET, **(properties or {})},
                                 required=['vault', *required], additionalProperties=False),
                annotations=dict(readOnlyHint=readonly, destructiveHint=not readonly,
                                 idempotentHint=readonly, openWorldHint=False))


def saved_tool(name, description, properties=None, required=()):
    return dict(name=name, description=description,
                inputSchema=dict(type='object', properties=properties or {}, required=list(required), additionalProperties=False),
                annotations=dict(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False))


TOOLS = [
    dict(name='instructions', description='Read the complete Obsidian skill: finding, reading and editing notes, and reply streaming. Before waiting for an automatic next turn, register its reply stream in the same note.',
         inputSchema=dict(type='object', properties={}, additionalProperties=False), annotations=dict(readOnlyHint=True)),
    saved_tool('list_vaults', 'List the Obsidian vaults you can use. savedFolders: vault folders on this T3 computer, for search and reading, also while Obsidian is closed. openVaults: vaults that are open in Obsidian now, for edits and reply streaming. One vault can be in both lists. Start here when the user asks about their notes and you do not know the vault.'),
    saved_tool('search_notes', 'Search note titles, folders and text in the saved vault folders. Use a few distinctive words; notes with every word come first. Works while Obsidian is closed. To read a result, give read_note its vault and notePath unchanged. Use it when the user mentions a note, or asks what they wrote about something.',
               dict(query=string('A few words from the title or text. Letter case does not matter.'), vault=string('Name, UUID or path of a saved vault folder. Leave it out to search all of them.'), folder=FOLDER), ['query']),
    saved_tool('list_folder', 'List the folders and notes in one folder of a saved vault. Not recursive.',
               dict(vault=string('Name, UUID or path of a saved vault folder.'), folder=FOLDER), ['vault']),
    tool('connected_clients', 'List the devices that have this vault open in Obsidian now and are connected to this T3 machine. When none matches, it lists every open vault. An empty list does not stop search_notes or read_note.', readonly=True),
    tool('read_note', 'Read a note. A folder path reads the file on this T3 computer. A vault name or UUID asks the open Obsidian app first, which has the newest text, and otherwise reads the file on this T3 computer. source and vault in the result say where the text came from. Obsidian does not need to be open for a saved vault folder. If the message has the note as an attached file, read that file instead. An editor stream never blocks a read, and a read saves nothing. A refusal from an earlier turn is not current: call it again.',
         dict(vault=SAVED, notePath=NOTE, source=dict(type='string', enum=['auto', 'live', 'saved'], description='auto is the default. live reads only from an open Obsidian app. saved reads only the file on this T3 computer.')), ['notePath'], True),
    tool('note_context', 'Find the send record (thread, message and reply destinations) for a sent note. It does not read the note; use read_note for that. When several sends match, it returns candidates, newest first: choose one and call again with its exact IDs.',
         dict(notePath=NOTE, threadId=string('Exact T3 thread ID.'), messageId=string('Exact T3 message ID.'), environmentId=string('Exact T3 environment ID.')), readonly=True),
    tool('prepare_note_edit', 'Prepare a checked edit of a note. To only read a note, use read_note. During an editor stream this returns a read-only copy and no edit: give proposed text in your reply and finish the turn. Use Inline agent for a separate edit.',
         dict(notePath=NOTE, bindingId=BINDING), ['notePath'], True),
    tool('submit_note_edit', 'Submit the complete proposed note using editId and originalHash. Active editor streams reserve the destination until their final save.',
         dict(editId=string('Prepared edit UUID.'), originalHash=HASH, proposed=string('Complete proposed Markdown, at most 1 MB. Preserve active response frames byte-for-byte.')), ['editId', 'originalHash', 'proposed']),
    tool('note_edit_status', 'Check whether an edit is submitted or saved; returns the current note checksum for reviewed withdrawal.', dict(editId=string('Prepared edit UUID.')), ['editId'], True),
    tool('cancel_note_edit', 'Withdraw only an unsaved proposal after reviewing its current note checksum. Does not undo saved text.', dict(editId=string('Prepared edit UUID.'), hash=HASH), ['editId', 'hash']),
    tool('create_note', 'Create an explicitly requested ordinary Markdown note through Obsidian. Parent folders must exist; an existing destination is refused.', dict(notePath=NOTE, proposed=string('Complete new Markdown, at most 1 MB; no active response frames.')), ['notePath', 'proposed']),
    tool('rename_note', 'Move or rename through Obsidian with native link updates. Requires its current checksum; refuses an existing destination.', dict(notePath=NOTE, destination=NOTE, originalHash=HASH), ['notePath', 'destination', 'originalHash']),
    tool('response_status', 'Read the status of one exact response binding.', dict(bindingId=BINDING), ['bindingId'], True),
    tool('response_recovery_info', 'Inspect a frozen final reply and current note checksum before a reviewed save retry.', dict(bindingId=BINDING), ['bindingId'], True),
    tool('retry_response_save', 'Retry the checked save of a retained frozen reply after reviewing the current hash. Never sends another prompt or remote Stop.', dict(bindingId=BINDING, hash=HASH), ['bindingId', 'hash']),
    tool('client_status', 'Read the selected running Obsidian client version and connection status.', readonly=True),
    tool('stream_thread', 'Register replies from later turns of this exact thread in the existing destination notes, without sending a prompt. Required before yielding for automatic continuation of Obsidian work. Check thread_streams first and reuse a matching active registration.',
         dict(threadId=string('Exact source thread ID from note_context.'), projectId=string('Exact source project ID from note_context.'), environmentId=string('Exact source environment ID from note_context.'), scope=dict(type='string', enum=['thread']), destinations=dict(type='array', items=NOTE), start=dict(type='string', enum=['future', 'after', 'history'], description='Use future before waiting. Use after with the original prompt ID to catch up a continuation that already started. History imports all prior runs only when requested.'), afterMessageId=string('Original user-message ID; required only for start=after.'), destinationSection=string('Reuse an existing exact destination heading when known; otherwise append to the note.')), ['threadId', 'projectId', 'environmentId', 'scope', 'destinations', 'start']),
    tool('thread_streams', 'Inspect saved thread-follow registrations. Reuse an enabled, uncancelled registration for the exact thread, project, environment and destination notes; inspect errors before claiming continuation is registered.', readonly=True),
    tool('pause_thread_stream', 'Pause an exact reply-follow registration. Existing replies continue; runs started while paused are skipped on resume.', dict(subscriptionId=string('Exact registration UUID from thread_streams.')), ['subscriptionId']),
    tool('resume_thread_stream', 'Resume an exact paused reply-follow registration. Skips runs already started; use stream_thread with an after boundary if catch-up is needed.', dict(subscriptionId=string('Exact registration UUID from thread_streams.')), ['subscriptionId']),
    tool('cancel_thread_stream', 'Cancel an exact reply-follow registration without deleting saved replies. Do not cancel a user-owned follow merely because one task finished.', dict(subscriptionId=string('Exact registration UUID from thread_streams.')), ['subscriptionId']),
    tool('remove_stream_destination', 'Remove one exact destination note from an existing reply-follow registration without deleting its replies.', dict(subscriptionId=string('Exact registration UUID from thread_streams.'), destination=NOTE), ['subscriptionId', 'destination']),
    tool('send_note', 'Only on an explicit user request: send this note to T3, starting agent work. Do not use for answering an existing conversation or saving edits.', dict(notePath=NOTE, destinations=dict(type='array', items=NOTE), streamReply=dict(type='boolean'), destinationSection=string('Optional target heading.')), ['notePath', 'destinations', 'streamReply']),
    tool('attach_response', 'Only on an explicit user request: import an existing exact reply without dispatching another prompt.', dict(notePath=NOTE, threadId=string('Exact T3 thread ID.'), messageId=string('Exact T3 message ID.'), destinations=dict(type='array', items=NOTE), streamReply=dict(type='boolean')), ['notePath', 'threadId', 'messageId', 'destinations', 'streamReply']),
    tool('inspect_folder', 'Inspect the routing of one exact folder; / means the vault root.', dict(folderPath=string('Exact vault-relative folder or /.')), ['folderPath'], True),
    tool('link_folder', 'Link an explicitly selected existing folder to a verified T3 project, changing future note routing.', dict(folderPath=string('Exact vault-relative folder, excluding the root.'), projectId=string('Verified project ID.'), connectionId=string('Verified plugin connection ID.'), environmentId=string('Verified T3 environment ID.'), mode=dict(type='string', enum=['project', 'self']), relink=dict(type='boolean')), ['folderPath', 'projectId', 'connectionId', 'environmentId', 'mode', 'relink']),
    tool('unlink_folder', 'Remove an explicitly selected folder link; does not delete notes or projects.', dict(folderPath=string('Exact vault-relative folder.')), ['folderPath']),
]
BY_NAME = {item['name']: item for item in TOOLS}


def instructions():
    return SKILL.read_text(encoding='utf-8')


def text_result(value, error=False):
    return dict(content=[dict(type='text', text=value if isinstance(value, str) else json.dumps(value, ensure_ascii=False))], isError=error)


# A plugin from before read-note refuses the unknown kind at validation, before
# it runs anything. Its prepare-note-edit reads the same note.
OLD_KIND = 'Invalid Obsidian note command.'


def older_client(result):
    return isinstance(result, dict) and result.get('ok') is False and not result.get('pending') and result.get('error') == OLD_KIND


# 0.0.470 and older refuse even a read while a reply streams into the note.
OLD_STREAM = 'Finish the editor stream before editing this note.'


def read_with_prepare(vault, command, root, client, vault_id, retry, timeout=45):
    # A derived ID keeps a retry of this read_note on the same prepare request.
    request = str(uuid.uuid5(uuid.UUID(command['id']), 'prepare-note-edit'))
    result = send_command(vault, dict(version=1, id=request, kind='prepare-note-edit', notePath=command['notePath']), root=root, client_id=client, vault_id=vault_id, retry=retry, timeout=timeout)
    if not isinstance(result, dict):
        return result
    if not result.get('ok'):
        if str(result.get('error', '')).startswith(OLD_STREAM):
            return dict(id=command['id'], ok=False, error='This Obsidian device runs a plugin older than 0.0.471, which cannot read a note while a reply streams into it. Ask the user to update the plugin on that device and reload it, or wait for the stream to finish, then call read_note again.')
        # Return the read_note ID, so a retry of the same read reaches this prepare request.
        return {**result, 'id': command['id']}
    return dict(id=command['id'], ok=True, notePath=result.get('notePath', command['notePath']), content=result.get('original'),
                hash=result.get('originalHash'), activeReplyIds=result.get('protectedReplyIds', []),
                notice='This Obsidian client is older and has no plain read. Its prepare_note_edit result was used. Update the plugin.')


NO_CLIENT = 'No matching Obsidian client is connected.'


def open_vaults(root):
    """Every vault that is open in Obsidian now, so that the caller can choose one."""
    live = {}
    for _, device in select_client(None, root, all_matches=True):
        key = device['vaultId'], device.get('vaultName'), device.get('vaultPath')
        live.setdefault(key, dict(name=key[1], vaultId=key[0], devicePath=key[2], clientIds=[]))['clientIds'].append(device['clientId'])
    return list(live.values())


def open_devices(vault, root, client=None):
    """Devices by exact name, ID or path, otherwise by name without letter case."""
    exact = select_client(vault, root, client, all_matches=True)
    return exact or [match for match in select_client(None, root, client, all_matches=True)
                     if match[1].get('vaultName') and vault_files.folded(match[1]['vaultName']) == vault_files.folded(vault)]


def not_one_device(request, matches, root, detail=''):
    """Nothing here decides which open vault was meant: the caller chooses."""
    vaults = open_vaults(root)
    if matches:
        choice = 'More than one open device matches. Call again with the clientId of one device.'
    elif vaults:
        choice = NO_CLIENT + ' openVaults lists the vaults that are open now. If one of them is the vault that the user means, call again with its vaultId as vault.'
    else:
        choice = NO_CLIENT + ' No vault is open in Obsidian and connected to this T3 machine now.'
    return dict(id=request, ok=False, error=' '.join(filter(None, [choice, detail, 'No command was sent.'])), openVaults=vaults)


def nothing_saved(vaults):
    if vaults:
        return 'No saved vault folder can be read now, so search_notes cannot work. ' + ' '.join(item['problem'] for item in vaults)
    return 'No saved vault folder is set up on this T3 computer, so search_notes cannot work. The user can add one in ' + vault_files.SETTING + '. If you know where a vault is on this computer, read its files directly.'


def list_vaults(root):
    saved, notices = [], []
    try:
        saved = vault_files.configured(root)
        if not any(item['available'] for item in saved):
            notices.append(nothing_saved(saved))
    except ValueError as error:
        notices.append(str(error))
    try:
        live = open_vaults(root)
    except (ValueError, OSError) as error:
        live = []
        notices.append('The open devices could not be checked: ' + str(error))
    folders = [{key: item[key] for key in ['name', 'vaultId', 'path', 'available', 'problem'] if key in item} for item in saved]
    return dict(ok=True, savedFolders=folders,
                openVaults=live, **(dict(notice=' '.join(notices)) if notices else {}))


def read_live(vault, command, root, device, retry, timeout=45):
    client, vault_id = device['clientId'], device['vaultId']
    result = send_command(vault, command, root=root, client_id=client, vault_id=vault_id, retry=retry, timeout=timeout)
    if older_client(result):
        result = read_with_prepare(vault, command, root, client, vault_id, retry, timeout)
    if result is None:
        result = dict(id=command['id'], ok=False, error=NO_CLIENT + ' It disconnected before the read.')
    return {**result, 'source': 'live', 'vault': device.get('vaultName'), 'vaultId': vault_id} if result.get('ok') else result


def forget(base, request):
    """Remove an unanswered read, so that abandoned reads do not fill the queue."""
    for name in [request, str(uuid.uuid5(uuid.UUID(request), 'prepare-note-edit'))]:
        path = base / 'requests' / (name + '.json')
        # Cleanup only: a file that is in use must not hide the saved note.
        with suppress(OSError):
            path.with_name(path.name + '.ready').unlink(missing_ok=True)
            remove_owned(path)
            remove_owned(base / 'results' / (name + '.json'))


def no_saved_folder(vaults):
    if vaults:
        return ('No saved vault folder on this T3 computer has this name or ID. The folder can have another name: '
                + ', '.join(json.dumps(item['name'], ensure_ascii=False) for item in vaults) + '. See list_vaults.')
    return 'This vault has no saved folder set up on this T3 computer. The user can add its folder in ' + vault_files.SETTING + '. If you know where the vault is on this computer, read the file there directly.'


def with_notice(result, text):
    return {**result, 'notice': (result['notice'] + ' ' if result.get('notice') else '') + text}


def read_note(vault, command, root, client, retry, source):
    """A saved folder's path reads that folder. A name or ID asks the open app
    first, which has unsaved text; the folder with that name or ID answers when
    no app does. Each result says which of the two it is."""
    note, request = command['notePath'], command['id']
    note += '' if note.lower().endswith('.md') else '.md'
    # Never a path from the saved folder: it can belong to another vault.
    command['notePath'] = vault_files.app_path(note)
    if source == 'saved':
        item = vault_files.required(vault_files.configured(root, vault), vault)
        return vault_files.read_note(item, note) or dict(ok=False, error='This note is not in ' + item['path'] + '. Use search_notes to find its path.')
    if client or source == 'live':
        devices = open_devices(vault, root, client)
        return read_live(vault, command, root, devices[0][1], retry) if len(devices) == 1 else not_one_device(request, devices, root)
    item = saved = detail = None
    needs_app = True
    try:
        vaults = vault_files.configured(root, vault)
        needs_app = False
        item = vault_files.find(vaults, vault)
        needs_app = not item or not item['available']
        if not item:
            detail = no_saved_folder(vaults)
        elif not item['available']:
            detail = item['problem']
        else:
            saved = vault_files.read_note(item, note)
            detail = 'The note is not in ' + item['path'] + ' on this T3 computer. Use search_notes to find its path.'
    except (ValueError, OSError) as error:
        detail = str(error)
    if item and normalized_path(item['path']) == normalized_path(vault):
        return saved or dict(id=request, ok=False, error=detail)
    try:
        devices = open_devices(vault, root)
    except (ValueError, OSError) as error:
        # A damaged device registration must not block a saved note.
        if saved:
            return with_notice(saved, 'The open devices could not be checked: ' + str(error))
        raise
    if len(devices) != 1:
        if saved:
            return with_notice(saved, 'Several open devices match this name or ID. For the text in one of them, call again with a clientId from connected_clients.') if devices else saved
        if needs_app and not open_vaults(root):
            detail += ' Or the user can open the vault in Obsidian.'
        return not_one_device(request, devices, root, detail)
    base, device = devices[0]
    # A short wait is enough when the saved file can answer: a sleeping phone
    # keeps its registration for up to 30 seconds.
    try:
        result = read_live(vault, command, root, device, retry, 12 if saved else 45)
    except (ValueError, OSError) as error:
        if not saved:
            raise
        result = dict(ok=False, error=str(error))
    if result.get('ok'):
        return result
    if saved:
        if result.get('pending'):
            forget(base, request)
        error = str(result.get('error', 'no result'))
        return with_notice(saved, 'The open Obsidian app ' + ('did not answer in time.' if error.startswith('No command result was confirmed') else 'refused: ' + error))
    return {**result, 'error': ' '.join(filter(None, [result.get('error'), detail]))}


def call_tool(name, arguments, root):
    if not isinstance(name, str) or name not in BY_NAME or not isinstance(arguments, dict):
        raise ValueError('Unknown tool or invalid arguments.')
    spec = BY_NAME[name]['inputSchema']
    if set(arguments) - set(spec['properties']) or any(key not in arguments for key in spec.get('required', [])):
        raise ValueError('Missing or unexpected tool arguments.')
    for key, value in arguments.items():
        prop = spec['properties'][key]
        kind = prop['type']
        if kind == 'string' and not isinstance(value, str) or kind == 'boolean' and type(value) is not bool or kind == 'array' and (not isinstance(value, list) or any(not isinstance(item, str) for item in value)):
            raise ValueError('Invalid tool argument type: ' + key)
        if 'enum' in prop and value not in prop['enum']:
            raise ValueError('Invalid tool argument value: ' + key)
    if name == 'instructions':
        return text_result(instructions())
    if name == 'list_vaults':
        return text_result(list_vaults(root))
    if name == 'search_notes':
        vaults = vault_files.configured(root, arguments.get('vault'))
        if arguments.get('vault'):
            vaults = [vault_files.required(vaults, arguments['vault'])]
        elif arguments.get('folder', '').strip('/'):
            raise ValueError('Give the vault when you search one folder.')
        ready = [item for item in vaults if item['available']]
        if not ready:
            return text_result(dict(ok=False, error=nothing_saved(vaults)), True)
        result = vault_files.search(ready, arguments['query'], arguments.get('folder', ''))
        for item in vaults:
            if not item['available']:
                result.update(incomplete=True, warning=' '.join(filter(None, [result.get('warning'), 'Not searched. ' + item['problem']])))
        return text_result(result)
    if name == 'list_folder':
        return text_result(vault_files.list_folder(vault_files.required(vault_files.configured(root, arguments['vault']), arguments['vault']), arguments.get('folder', '')))
    if name == 'connected_clients':
        matches = open_devices(arguments['vault'], root, arguments.get('clientId'))
        clients = [{key: item.get(key) for key in ['vaultName', 'vaultId', 'clientId', 'instanceId', 'loadedVersion', 'environmentId', 'expiresAt']} for _, item in matches]
        return text_result(dict(ok=True, clients=clients) if clients else dict(ok=True, clients=[], openVaults=open_vaults(root), notice='No open device matches. openVaults lists the vaults that are open now.'))
    arguments = dict(arguments)
    vault = arguments.pop('vault')
    client = arguments.pop('clientId', None)
    try:
        request = str(uuid.UUID(arguments.pop('requestId', str(uuid.uuid4()))))
    except ValueError:
        raise ValueError('requestId must be a UUID, for example ' + str(uuid.uuid4()) + '. Leave it out to use a new one.') from None
    retry = arguments.pop('retry', False)
    command = dict(version=1, id=request, kind=name.replace('_', '-'), **arguments)
    if name == 'stream_thread':
        command['source'] = {key: command.pop(key) for key in ('threadId', 'projectId', 'environmentId')}
    if name == 'read_note':
        source = command.pop('source', 'auto')
        if source == 'saved' and client:
            raise ValueError('clientId selects an open device. Leave it out to read the saved copy.')
        result = read_note(vault, command, root, client, retry, source)
        return text_result(result, not result.get('ok', False))
    devices = open_devices(vault, root, client)
    hint = 'To only read the note, use read_note.' if name == 'prepare_note_edit' else ''
    if len(devices) != 1:
        return text_result(not_one_device(request, devices, root, hint), True)
    device = devices[0][1]
    result = send_command(vault, command, root=root, client_id=device['clientId'], vault_id=device['vaultId'], retry=retry, timeout=45)
    if result is None:
        result = not_one_device(request, [], root, hint)
    return text_result(result, not result.get('ok', False))


def dispatch(message, root):
    method, params = message.get('method'), message.get('params', {})
    if not isinstance(params, dict):
        raise ValueError('Invalid parameters.')
    if method == 'initialize':
        version = params.get('protocolVersion')
        result = dict(protocolVersion=version if version in PROTOCOLS else PROTOCOLS[-1], capabilities=dict(tools={}, resources={}, prompts={}), serverInfo=dict(name='t3-obsidian', version='1.0.0'), instructions=instructions())
        atomic_text(Path(__file__).with_name('last-connected.json'), json.dumps(dict(at=int(time.time() * 1000), protocolVersion=result['protocolVersion'])))
        return result
    if method == 'ping':
        return {}
    if method == 'tools/list':
        return dict(tools=TOOLS)
    if method == 'tools/call':
        return call_tool(params.get('name'), params.get('arguments', {}), root)
    if method == 'resources/list':
        return dict(resources=[dict(uri=URI, name='Obsidian skill', description='Finding, reading and editing notes, and reply streaming.', mimeType='text/markdown')])
    if method == 'resources/read' and params.get('uri') == URI:
        return dict(contents=[dict(uri=URI, mimeType='text/markdown', text=instructions())])
    if method == 'prompts/list':
        return dict(prompts=[dict(name='obsidian-note-editing', description='Find, read and safely edit Obsidian notes.')])
    if method == 'prompts/get' and params.get('name') == 'obsidian-note-editing':
        return dict(messages=[dict(role='user', content=dict(type='text', text=instructions()))])
    raise LookupError('Method, resource or prompt not found.')


def serve(root):
    output = threading.Lock()
    slots = threading.BoundedSemaphore(4)
    executor = ThreadPoolExecutor(max_workers=4)

    def write(answer):
        with output:
            sys.stdout.buffer.write((json.dumps(answer, ensure_ascii=False) + '\n').encode('utf-8'))
            sys.stdout.buffer.flush()

    def execute(message):
        try:
            write(dict(jsonrpc='2.0', id=message['id'], result=dispatch(message, root)))
        except (ValueError, LookupError, OSError) as error:
            write(dict(jsonrpc='2.0', id=message['id'], error=dict(code=-32602, message=str(error))))
        except Exception:
            write(dict(jsonrpc='2.0', id=message['id'], error=dict(code=-32603, message='Request failed. Preserve the requestId for any unconfirmed command.')))
        finally:
            slots.release()

    while True:
        raw = sys.stdin.buffer.readline(MAX_MESSAGE + 1)
        if not raw:
            executor.shutdown(wait=True)
            return
        message = None
        try:
            if len(raw) > MAX_MESSAGE or not raw.endswith(b'\n'):
                raise ValueError('MCP message exceeds the size limit.')
            message = json.loads(raw)
            if not isinstance(message, dict) or message.get('jsonrpc') != '2.0':
                raise ValueError('Expected one JSON-RPC 2.0 message.')
            if 'id' not in message:
                continue
            if not isinstance(message['id'], (str, int)) or isinstance(message['id'], bool):
                raise ValueError('Invalid JSON-RPC request ID.')
            if message.get('method') == 'tools/call':
                if not slots.acquire(blocking=False):
                    raise ValueError('Four tool calls are already running. Wait for a result before sending another command.')
                executor.submit(execute, message)
                continue
            answer = dict(jsonrpc='2.0', id=message['id'], result=dispatch(message, root))
        except (ValueError, LookupError, OSError) as error:
            if isinstance(message, dict) and 'id' not in message:
                continue
            answer = dict(jsonrpc='2.0', id=message.get('id') if isinstance(message, dict) else None, error=dict(code=-32601 if isinstance(error, LookupError) else -32602, message=str(error)))
        write(answer)
        if len(raw) > MAX_MESSAGE:
            executor.shutdown(wait=True)
            return


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--transport-root', required=True)
    serve(parser.parse_args().transport_root)
