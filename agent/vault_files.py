"""Read-only access to saved vault folders on this T3 machine.

Only folders listed in the setup file are read. Nothing here writes to a vault:
edits go through the running Obsidian plugin, which protects open editors,
streaming replies and concurrent changes.
"""
from __future__ import annotations
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from stat import S_ISREG
import time
import unicodedata
from connect_commands import normalized_path, read_text

CONFIG = '.t3-obsidian/agent-tools/vaults.json'
SETTING = 'Settings → T3 Code → Connection → Agent note editing → Vault folders'
MAX_VAULTS = 32
MAX_NOTE = 2_000_000
MAX_SETTINGS = 16_000_000
MAX_NOTES = 20_000
MAX_RESULTS = 20
MAX_ENTRIES = 500
SEARCH_SECONDS = 20
SAVED_NOTICE = 'Saved copy on this T3 computer. It can be behind recent edits on another device.'


def folded(text):
    return unicodedata.normalize('NFC', text).casefold()


def vault_id(folder):
    # The plugin keeps a small identity record. Older versions have only the
    # settings file; no other value from it is used or returned.
    for name, limit in [('t3-code/vault-identity.json', 16_000), ('plugins/t-three-code/data.json', MAX_SETTINGS)]:
        try:
            path = folder / '.obsidian' / name
            if path.stat().st_size > limit:
                continue
            value = json.loads(path.read_text(encoding='utf-8'))
            if isinstance(value, dict) and isinstance(value.get('vaultId'), str) and value['vaultId']:
                return value['vaultId']
        except (OSError, ValueError):
            continue
    return None


def configured(root):
    try:
        value = json.loads(read_text(Path(root).expanduser() / CONFIG))
    except FileNotFoundError:
        return []
    except (OSError, ValueError):
        raise ValueError('The vault folder list on this T3 computer is damaged. Save it again in ' + SETTING + '.') from None
    folders = value.get('folders') if isinstance(value, dict) and value.get('version') == 1 else None
    if not isinstance(folders, list) or len(folders) > MAX_VAULTS or any(not isinstance(item, str) for item in folders):
        raise ValueError('The vault folder list on this T3 computer is invalid. Save it again in ' + SETTING + '.')
    vaults, seen = [], set()
    for item in folders:
        path = Path(item)
        if not path.is_absolute() or path == Path(path.anchor):
            continue
        try:
            real = path.resolve()
        except (OSError, RuntimeError):
            real = path
        if real in seen:
            continue
        seen.add(real)
        available = real.is_dir()
        vaults.append(dict(name=path.name, path=str(path), real=real, available=available, vaultId=vault_id(real) if available else None))
    return vaults


def find(vaults, vault):
    """Match one vault by exact path or ID, then by folder name."""
    exact = [item for item in vaults if item['vaultId'] == vault or normalized_path(item['path']) == normalized_path(vault)]
    matches = exact or [item for item in vaults if folded(item['name']) == folded(vault)]
    if len(matches) > 1:
        raise ValueError('More than one vault folder matches. Use the full path from list_vaults.')
    return matches[0] if matches else None


def required(vaults, vault):
    item = find(vaults, vault)
    if not item:
        names = ', '.join(json.dumps(entry['name'], ensure_ascii=False) for entry in vaults)
        raise ValueError(('No vault folder with this name is set up on this T3 computer. Available: ' + names + '.') if names
                         else 'No vault folders are set up on this T3 computer. The user can add them in ' + SETTING + '. If you know where the vault is on this computer, read its files directly.')
    if not item['available']:
        raise ValueError('The folder of this vault is not available on this T3 computer now: ' + item['path'])
    return item


def inside(item, relative):
    """Resolve a vault-relative path. Hidden folders hold settings, not notes."""
    if '\0' in relative or Path(relative).is_absolute():
        raise ValueError('Use a path relative to the vault.')
    try:
        path = (item['real'] / relative).resolve()
        parts = path.relative_to(item['real']).parts
    except (OSError, RuntimeError, ValueError):
        raise ValueError('This path is outside the vault.') from None
    if any(part.startswith('.') for part in parts):
        raise ValueError('Hidden vault folders are not available.')
    return path


def modified(status):
    return datetime.fromtimestamp(status.st_mtime, timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')


def note_text(path):
    status = path.stat()
    if not S_ISREG(status.st_mode):
        raise ValueError('This note is not a regular file.')
    if status.st_size > MAX_NOTE:
        raise ValueError('This note is larger than 2 MB.')
    return path.read_bytes().decode('utf-8')


def read_note(item, note):
    """Return the saved note, or None when this folder does not have it."""
    path = inside(item, note)
    if path.suffix.lower() != '.md':
        path = inside(item, note + '.md')
    if not path.is_file():
        return None
    try:
        content = note_text(path)
    except UnicodeDecodeError:
        raise ValueError('This note is not valid UTF-8 text.') from None
    return dict(ok=True, source='saved', vault=item['name'], vaultId=item['vaultId'], notePath=path.relative_to(item['real']).as_posix(),
                content=content, modified=modified(path.stat()), notice=SAVED_NOTICE)


def list_folder(item, folder):
    path = inside(item, folder.strip('/'))
    if not path.is_dir():
        raise ValueError('This folder is not in the vault. Use list_folder with / to see the top folders.')
    folders, notes = [], []
    with os.scandir(path) as entries:
        for entry in entries:
            if entry.name.startswith('.'):
                continue
            relative = (path / entry.name).relative_to(item['real']).as_posix()
            try:
                if entry.is_symlink():
                    inside(item, relative)
                if entry.is_dir():
                    folders.append(relative)
                elif entry.name.lower().endswith('.md'):
                    notes.append(relative)
            except (OSError, ValueError):
                continue
    entries = [('folder', name) for name in sorted(folders, key=folded)] + [('note', name) for name in sorted(notes, key=folded)]
    shown = entries[:MAX_ENTRIES]
    result = dict(ok=True, vault=item['name'], folder='/' if path == item['real'] else path.relative_to(item['real']).as_posix(),
                  folders=[name for kind, name in shown if kind == 'folder'], notes=[name for kind, name in shown if kind == 'note'])
    if len(entries) > len(shown):
        result.update(incomplete=True, notice=f'Only the first {MAX_ENTRIES} of {len(entries)} entries are shown. Use search_notes to find a note.')
    return result


def walk(item, start):
    for directory, folders, files in os.walk(start):
        folders[:] = sorted(name for name in folders if not name.startswith('.'))
        for name in sorted(files):
            if name.startswith('.') or not name.lower().endswith('.md'):
                continue
            path = Path(directory) / name
            try:
                if path.is_symlink():
                    inside(item, path.relative_to(item['real']).as_posix())
                yield path
            except ValueError:
                continue


def snippets(path, words):
    lines = []
    try:
        for number, line in enumerate(note_text(path).splitlines(), 1):
            text = folded(line)
            found = [text.find(word) for word in words if word in text]
            if found:
                start = max(0, min(found) - 80)
                lines.append((len(found), number, line[start:start + 240].strip()))
    except (OSError, ValueError):
        return []
    best = sorted(lines, key=lambda line: (-line[0], line[1]))[:3]
    return [dict(line=number, text=text) for _, number, text in sorted(best, key=lambda line: line[1])]


def search(vaults, query, folder=''):
    """Search titles, folders and text. Notes with every word come first."""
    phrase = ' '.join(folded(query).split())
    words = list(dict.fromkeys(phrase.split()))
    if not words:
        raise ValueError('Give at least one search word.')
    deadline = time.monotonic() + SEARCH_SECONDS
    found, checked, incomplete = [], 0, False
    for item in vaults:
        start = inside(item, folder.strip('/'))
        if not start.is_dir():
            raise ValueError('This folder is not in the vault. Use list_folder to see its folders.')
        for path in walk(item, start):
            if checked >= MAX_NOTES or time.monotonic() > deadline:
                incomplete = True
                break
            checked += 1
            relative = path.relative_to(item['real']).as_posix()
            try:
                status = path.stat()
                text = folded(note_text(path))
            except (OSError, ValueError):
                # An unreadable or oversized note can still match by its title.
                try:
                    status, text = path.stat(), ''
                except OSError:
                    continue
            title, place = folded(path.stem), folded(relative)
            matched = sum(word in place or word in text for word in words)
            if matched:
                rank = (matched, phrase in title, sum(word in title for word in words), phrase in text, status.st_mtime)
                found.append((rank, item, path, relative, status))
        if incomplete:
            break
    complete = [entry for entry in found if entry[0][0] == len(words)]
    chosen = sorted(complete or found, key=lambda entry: entry[0], reverse=True)
    results = [dict(vault=item['name'], notePath=relative, modified=modified(status), matches=snippets(path, words))
               for _, item, path, relative, status in chosen[:MAX_RESULTS]]
    answer = dict(ok=True, results=results, total=len(chosen), notesSearched=checked)
    if found and not complete:
        answer['notice'] = 'No note has every word. These notes have some of them.'
    if incomplete:
        answer.update(incomplete=True, warning='The search stopped at its limit before it read every note. Search one vault or folder.')
    return answer
