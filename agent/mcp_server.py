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


TARGET = dict(vault=string('Vault name, UUID or path, from the message footer, the user, list_vaults or a search result.'),
              clientId=string('Exact device UUID; required when several clients match.'),
              requestId=string('Stable UUID. Reuse after an unconfirmed result; never replace it to repeat an operation.'),
              retry=dict(type='boolean', description='Explicit retry after a confirmed failure and inspection. Ambiguous execution never replays.'))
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
    saved_tool('list_vaults', 'List the Obsidian vaults you can use and how: saved folders on this T3 computer (search and read, also while Obsidian is closed) and devices with Obsidian open now (needed only for edits and reply streaming). Start here when the user asks about their notes and you do not know the vault.'),
    saved_tool('search_notes', 'Search note titles, folders and text in the saved vault folders. Use a few distinctive words; notes with every word come first. Works while Obsidian is closed. To read a result, give read_note its vault and notePath unchanged. Use it when the user mentions a note, or asks what they wrote about something.',
               dict(query=string('A few words from the title or text. Letter case does not matter.'), vault=string('Vault name, UUID or path. Leave it out to search every vault.'), folder=FOLDER), ['query']),
    saved_tool('list_folder', 'List the folders and notes in one folder of a saved vault. Not recursive.',
               dict(vault=string('Vault name, UUID or path.'), folder=FOLDER), ['vault']),
    tool('connected_clients', 'List the devices that have this vault open in Obsidian now and are connected to this T3 machine. An empty list does not stop search_notes or read_note.', readonly=True),
    tool('read_note', 'Read a note. It uses the open Obsidian app when exactly one device has the vault open, and otherwise the saved copy on this T3 computer; source in the result says which. Obsidian does not need to be open for a saved copy. If the message has the note as an attached file, read that file instead. An editor stream never blocks a read, and a read saves nothing. A refusal from an earlier turn is not current: call it again.',
         dict(notePath=NOTE, source=dict(type='string', enum=['auto', 'live', 'saved'], description='auto is the default. live needs an open Obsidian app. saved reads only the copy on this T3 computer.')), ['notePath'], True),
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


def match(item, device):
    """Compare a saved folder with an open vault: same, unknown or different.
    A synced copy can lack the vault ID, and a copied settings folder gives two
    vaults one ID, so a name or an ID alone never proves that they are the same."""
    known, name = item['vaultId'], vault_files.folded(item['name']) == vault_files.folded(device.get('vaultName') or '')
    if known and known != device['vaultId']:
        return 'different'
    if known and name or normalized_path(item['path']) == normalized_path(device.get('vaultPath') or ''):
        return 'same'
    return 'unknown' if known or name else 'different'


def possible(item, devices):
    names = ', '.join(sorted({f"{json.dumps(device.get('vaultName'), ensure_ascii=False)} (ID {device['vaultId']})" for _, device in devices}))
    return f"An open vault can be the same as the saved folder {item['path']}, but this is not confirmed: {names}."


def folder_devices(vault, root, client=None):
    """The saved folder that a full path names, and the devices that can have it open."""
    item = vault_files.find(vault_files.configured(root), vault) if Path(vault).is_absolute() else None
    devices = select_client(None, root, client, all_matches=True) if item else []
    return item, [entry for entry in devices if match(item, entry[1]) == 'same'], [entry for entry in devices if match(item, entry[1]) == 'unknown']


def open_vault(vault, root, client=None):
    """Devices know a vault by its ID. Never guess it for a folder path."""
    item, same, unknown = folder_devices(vault, root, client)
    if same:
        return same[0][1]['vaultId']
    if unknown:
        raise ValueError(possible(item, unknown) + ' If this is the vault that the user means, call again with its ID as vault. No command was sent.')
    if item:
        raise ValueError(NO_CLIENT + ' This operation needs the vault open in Obsidian and connected to this T3 machine. No command was sent.')
    return vault


def list_vaults(root):
    problem, vaults = None, []
    try:
        devices = [device for _, device in select_client(None, root, all_matches=True)]
    except (ValueError, OSError) as error:
        devices, problem = [], str(error)
    for item in vault_files.configured(root):
        same = [device for device in devices if match(item, device) == 'same']
        devices = [device for device in devices if device not in same]
        vaults.append(dict(name=item['name'], vaultId=item['vaultId'], path=item['path'], saved=item['available'], openDevices=len(same)))
    live = {}
    for device in devices:
        live.setdefault((device['vaultId'], device.get('vaultName')), []).append(device)
    vaults += [dict(name=name, vaultId=key, saved=False, openDevices=len(group)) for (key, name), group in live.items()]
    result, notices = dict(ok=True, vaults=vaults), []
    if not any(item['saved'] for item in vaults):
        notices.append('No saved vault folder is available on this T3 computer, so search_notes cannot work. The user can add one in ' + vault_files.SETTING + '. If you know where a vault is on this computer, read its files directly.')
    if problem:
        notices.append('The open devices could not be checked: ' + problem)
    if notices:
        result['notice'] = ' '.join(notices)
    return result


def read_live(vault, command, root, client, vault_id, retry, timeout=45):
    result = send_command(vault, command, root=root, client_id=client, vault_id=vault_id, retry=retry, timeout=timeout)
    if older_client(result):
        result = read_with_prepare(vault, command, root, client, vault_id, retry, timeout)
    if result is None:
        result = dict(id=command['id'], ok=False, error=NO_CLIENT + ' It disconnected before the read.')
    return {**result, 'source': 'live'} if result.get('ok') else result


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
        return ('No saved vault folder on this T3 computer matches this name. The folder can have another name: '
                + ', '.join(json.dumps(item['name'], ensure_ascii=False) for item in vaults) + '. See list_vaults.')
    return 'This vault has no saved folder set up on this T3 computer. The user can open the vault in Obsidian, or add its folder in ' + vault_files.SETTING + '. If you know where the vault is on this computer, read the file there directly.'


def with_notice(result, text):
    return {**result, 'notice': (result['notice'] + ' ' if result.get('notice') else '') + text}


def read_exact(vault, command, root, client, retry):
    """Read from the open app only: one given device, or source "live"."""
    devices = select_client(open_vault(vault, root, client), root, client, all_matches=True)
    if not devices:
        return dict(id=command['id'], ok=False, error=NO_CLIENT + ' Open the intended vault and connect this T3 machine. No command was sent.')
    if len(devices) > 1:
        raise ValueError('More than one connected client matches. Use connected_clients and give a clientId; no command was sent.')
    return read_live(vault, command, root, devices[0][1]['clientId'], devices[0][1]['vaultId'], retry)


def read_note(vault, command, root, client, retry, source):
    """Prefer the open app, which has unsaved text. The saved copy answers when
    no app does, unless the open vault is known to be a different one."""
    note = command['notePath']
    if source == 'saved':
        item = vault_files.required(vault_files.configured(root), vault)
        return vault_files.read_note(item, note) or dict(ok=False, error='This note is not in the saved copy of ' + item['name'] + '. Use search_notes to find its path.')
    if client or source == 'live':
        return read_exact(vault, command, root, client, retry)
    item = saved = detail = None
    try:
        vaults = vault_files.configured(root)
        item = vault_files.find(vaults, vault)
        if not item:
            detail = no_saved_folder(vaults)
        elif not item['available']:
            detail = item['problem'] + item['path']
        else:
            saved = vault_files.read_note(item, note)
            detail = 'The note is not in the saved copy on this T3 computer. Use search_notes to find its path.'
    except (ValueError, OSError) as error:
        detail = str(error)
    if saved:
        command['notePath'] = saved['notePath']
    try:
        _, same, unknown = folder_devices(item['path'], root) if item else (None, [], [])
        # A full path names this folder exactly; a name or ID can also mean an open vault.
        devices = same if item and Path(vault).is_absolute() else select_client(vault, root, all_matches=True) or same
    except (ValueError, OSError) as error:
        # A damaged device registration must not block a saved note.
        if saved:
            return with_notice(saved, 'The open devices could not be checked: ' + str(error))
        raise
    if not devices:
        hint = possible(item, unknown) + ' For its unsaved text, call again with its ID as vault.' if unknown else ''
        if saved:
            return with_notice(saved, hint) if hint else saved
        return dict(id=command['id'], ok=False, error=' '.join(filter(None, [NO_CLIENT, detail, hint])))
    matches = {match(item, device) for _, device in devices} if item else set()
    fallback = saved if 'different' not in matches else None
    if len(devices) > 1:
        if fallback:
            return with_notice(fallback, 'Several devices have this vault open; for unsaved text, call again with a clientId from connected_clients.')
        raise ValueError('More than one connected client matches. Use connected_clients and give a clientId' + (', or use source "saved"' if saved else '') + '; no command was sent.')
    base, device = devices[0]
    # A short wait is enough when the saved copy can answer: a sleeping phone
    # keeps its registration for up to 30 seconds.
    try:
        result = read_live(vault, command, root, device['clientId'], device['vaultId'], retry, 12 if fallback else 45)
    except (ValueError, OSError) as error:
        if not fallback:
            raise
        result = dict(ok=False, error=str(error))
    unconfirmed = item and matches != {'same'}
    if result.get('ok'):
        return with_notice(result, 'This text is from the open app. The saved vault folder ' + item['path'] + ' is not confirmed as the same vault. To read that folder, use its path as vault.') if unconfirmed else result
    if fallback:
        if result.get('pending'):
            forget(base, command['id'])
        reason = 'did not answer in time.' if result.get('pending') else 'refused: ' + str(result.get('error', 'no result'))
        return with_notice(fallback, 'The open Obsidian app ' + reason + (' That vault is not confirmed as the same as this folder.' if unconfirmed else ''))
    if saved:
        result = {**result, 'error': str(result.get('error', '')) + ' A folder with this vault name is on this T3 computer, but it is a different vault. To read it, use its path as vault: ' + item['path']}
    return result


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
        vaults = vault_files.configured(root)
        if arguments.get('vault'):
            vaults = [vault_files.required(vaults, arguments['vault'])]
        elif arguments.get('folder', '').strip('/'):
            raise ValueError('Give the vault when you search one folder.')
        ready = [item for item in vaults if item['available']]
        if not ready:
            return text_result(dict(ok=False, error=list_vaults(root).get('notice', 'No saved vault folder is available.')), True)
        result = vault_files.search(ready, arguments['query'], arguments.get('folder', ''))
        for item in vaults:
            if not item['available']:
                result.update(incomplete=True, warning=' '.join(filter(None, [result.get('warning'), 'Not searched. ' + item['problem'] + item['path'] + '.'])))
        return text_result(result)
    if name == 'list_folder':
        return text_result(vault_files.list_folder(vault_files.required(vault_files.configured(root), arguments['vault']), arguments.get('folder', '')))
    if name == 'connected_clients':
        item, same, unknown = folder_devices(arguments['vault'], root, arguments.get('clientId'))
        matches = same + unknown if item else select_client(arguments['vault'], root, arguments.get('clientId'), all_matches=True)
        return text_result(dict(ok=True, **(dict(notice=possible(item, unknown)) if unknown else {}), clients=[{key: item.get(key) for key in ['vaultName', 'vaultId', 'clientId', 'instanceId', 'loadedVersion', 'environmentId', 'expiresAt']} for _, item in matches]))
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
    result = send_command(open_vault(vault, root, client), command, root=root, client_id=client, retry=retry, timeout=45)
    if result is None:
        result = dict(id=request, ok=False, error=NO_CLIENT + ' This operation needs the vault open in Obsidian and connected to this T3 machine. No command was sent.' + (' To only read the note, use read_note.' if name == 'prepare_note_edit' else ''))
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
