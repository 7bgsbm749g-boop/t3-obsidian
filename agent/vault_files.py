"""Read-only access to saved vault folders on this T3 machine.

Only folders listed in the setup file are read. Nothing here writes to a vault:
edits go through the running Obsidian plugin, which protects open editors,
streaming replies and concurrent changes.
"""
from __future__ import annotations
from datetime import datetime, timedelta, timezone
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
LINK_HELP = 'If list_vaults does not show the linked folder, the user can add it in ' + SETTING + '.'
PUNCTUATION = '"\'`.,;:!?()[]{}<>“”‘’«»…'


def app_path(path):
    # Obsidian keeps note paths in this form, whatever the name on the disk is.
    return unicodedata.normalize('NFC', path.replace('\u00a0', ' ').replace('\u202f', ' '))


def folded(text):
    # Phones type curly apostrophes; a search word can have the straight form.
    return unicodedata.normalize('NFC', text).casefold().replace('\u2019', "'")


def vault_id(folder):
    # The plugin keeps a small identity record in the Obsidian settings folder,
    # which the user can rename. Older versions have only the plugin settings
    # file; no other value from it is used or returned.
    hidden = sorted((entry.name for entry in os.scandir(folder) if entry.name.startswith('.')), key=lambda name: (name != '.obsidian', name))
    for name, limit in [('t3-code/vault-identity.json', 16_000), ('plugins/t-three-code/data.json', MAX_SETTINGS)]:
        for settings in hidden:
            try:
                path = folder / settings / name
                if path.stat().st_size > limit:
                    continue
                value = json.loads(path.read_text(encoding='utf-8'))
                if isinstance(value, dict) and isinstance(value.get('vaultId'), str) and 0 < len(value['vaultId']) <= 512:
                    return value['vaultId']
            except (OSError, ValueError):
                continue
    return None


def configured(root, vault=None):
    """The saved vault folders. The path of one of them checks only that one, so
    that an unreachable network folder does not delay it."""
    try:
        value = json.loads(read_text(Path(root).expanduser() / CONFIG))
    except FileNotFoundError:
        return []
    except (OSError, ValueError):
        raise ValueError('The vault folder list on this T3 computer is damaged. Save it again in ' + SETTING + '.') from None
    folders = value.get('folders') if isinstance(value, dict) and value.get('version') == 1 else None
    if not isinstance(folders, list) or len(folders) > MAX_VAULTS or any(not isinstance(item, str) for item in folders):
        raise ValueError('The vault folder list on this T3 computer is invalid. Save it again in ' + SETTING + '.')
    named = [item for item in folders if vault and normalized_path(item) == normalized_path(vault)]
    vaults, seen = [], set()
    for item in named or folders:
        path = Path(item)
        # A network share can itself be the vault; a local disk root cannot.
        if not path.is_absolute() or path == Path(path.anchor) and not path.drive.startswith('\\\\'):
            continue
        if normalized_path(path) in seen:
            continue
        seen.add(normalized_path(path))
        entry = dict(name=path.name or str(path), path=str(path), real=path, available=True, vaultId=None)
        try:
            entry['real'] = path.resolve()
            entry['vaultId'] = vault_id(entry['real'])
        except (OSError, RuntimeError) as error:
            entry.update(available=False, problem=('The T3 computer refused access to this vault folder: ' if isinstance(error, PermissionError)
                                                   else 'This vault folder is not available on this T3 computer now: ') + entry['path'] + '.')
        vaults.append(entry)
    return vaults


def find(vaults, vault):
    """Match one vault by exact path or ID, then by folder name."""
    exact = [item for item in vaults if item['vaultId'] == vault or normalized_path(item['path']) == normalized_path(vault)]
    matches = exact or [item for item in vaults if item['name'] == vault] or [item for item in vaults if folded(item['name']) == folded(vault)]
    if len({item['real'] for item in matches}) > 1:
        raise ValueError('More than one vault folder matches. Use the full path from list_vaults.')
    return matches[0] if matches else None


def required(vaults, vault):
    item = find(vaults, vault)
    if not item:
        names = ', '.join(json.dumps(entry['name'], ensure_ascii=False) for entry in vaults)
        raise ValueError(('No vault folder with this name is set up on this T3 computer. Available: ' + names + '.') if names
                         else 'No vault folders are set up on this T3 computer. The user can add them in ' + SETTING + '. If you know where the vault is on this computer, read its files directly.')
    if not item['available']:
        raise ValueError(item['problem'])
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


def stored_path(item, relative):
    """Find a name on the disk from the form that Obsidian uses."""
    path = inside(item, relative)
    if path.exists():
        return path
    path = item['real']
    for part in Path(relative).parts:
        if not (path / part).exists():
            names = [entry.name for entry in os.scandir(path) if app_path(entry.name) == app_path(part)]
            if len(names) != 1:
                return inside(item, relative)
            part = names[0]
        path = path / part
    return inside(item, path.relative_to(item['real']).as_posix())


def modified(status):
    # Windows refuses to convert times before 1970 with fromtimestamp.
    try:
        moment = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=status.st_mtime)
    except OverflowError:
        return None
    return moment.isoformat(timespec='seconds').replace('+00:00', 'Z')


def cloud_only(status):
    # Opening a file that a cloud drive has not downloaded would download it.
    return bool(getattr(status, 'st_file_attributes', 0) & 0x401000 or getattr(status, 'st_flags', 0) & 0x40000000)


def placeholder(name):
    # Before macOS 14, iCloud Drive keeps '.NAME.md.icloud' for a note that is online only.
    return name.startswith('.') and name.lower().endswith('.md.icloud')


def note_text(path):
    status = path.stat()
    if not S_ISREG(status.st_mode):
        raise ValueError('This note is not a regular file.')
    if status.st_size > MAX_NOTE:
        raise ValueError('This note is larger than 2 MB.')
    return path.read_bytes().decode('utf-8')


def read_note(item, note):
    """Return the saved note, or None when this folder does not have it."""
    try:
        path = stored_path(item, note)
        if path.suffix.lower() != '.md':
            return None
        content = note_text(path)
    except (FileNotFoundError, NotADirectoryError):
        path = item['real'] / note
        if os.path.exists(path.with_name('.' + path.name + '.icloud')):
            raise ValueError('This note is online only in iCloud Drive and is not on this T3 computer now.') from None
        return None
    except UnicodeDecodeError:
        raise ValueError('This note is not valid UTF-8 text.') from None
    except OSError as error:
        raise ValueError('The T3 computer could not open this note: ' + (error.strerror or 'read error') + '.') from None
    return dict(ok=True, source='saved', vault=item['path'], notePath=app_path(path.relative_to(item['real']).as_posix()),
                content=content, modified=modified(path.stat()), notice='This is the file in ' + item['path'] + ' on this T3 computer. It can differ from the note in an open app or on another device.')


def list_folder(item, folder):
    path = start_folder(item, folder)
    folders, notes, links, unread = [], [], 0, 0
    with os.scandir(path) as entries:
        for entry in entries:
            if entry.name.startswith('.'):
                unread += placeholder(entry.name)
                continue
            relative = app_path((path / entry.name).relative_to(item['real']).as_posix())
            try:
                # Attachments need no slower check. A junction counts as a folder here.
                if not (entry.name.lower().endswith('.md') or entry.is_dir(follow_symlinks=False) or entry.is_symlink()):
                    continue
                relative.encode('utf-8')
                if linked_out(item, path / entry.name):
                    links += 1
                    continue
                if entry.is_dir():
                    folders.append(relative)
                elif markdown(path / entry.name):
                    notes.append(relative)
            except (OSError, ValueError):
                unread += 1
    entries = [('folder', name) for name in sorted(folders, key=folded)] + [('note', name) for name in sorted(notes, key=folded)]
    shown = entries[:MAX_ENTRIES]
    result = dict(ok=True, vault=item['path'], folder='/' if path == item['real'] else app_path(path.relative_to(item['real']).as_posix()),
                  folders=[name for kind, name in shown if kind == 'folder'], notes=[name for kind, name in shown if kind == 'note'])
    if links:
        result['skippedLinks'] = f'{links} links that leave the vault are not shown. ' + LINK_HELP
    if unread:
        result.update(incomplete=True, warning=f'{unread} entries could not be read and are not shown.')
    if len(entries) > len(shown):
        result.update(incomplete=True, notice=f'Only the first {MAX_ENTRIES} of {len(entries)} entries are shown. Use search_notes to find a note.')
    return result


def start_folder(item, folder):
    try:
        path = stored_path(item, folder.strip('/'))
        with os.scandir(path):
            return path
    except (FileNotFoundError, NotADirectoryError):
        raise ValueError('This folder is not in the vault. Use list_folder with / to see the top folders.') from None
    except OSError as error:
        raise ValueError('The T3 computer could not open this folder: ' + (error.strerror or 'read error') + '.') from None


def markdown(path):
    # A link with this name can point to another kind of file.
    return path.name.lower().endswith('.md') and (not path.is_symlink() or path.resolve().suffix.lower() == '.md')


def linked_out(item, path):
    # Resolving also covers Windows junctions, which are not reported as links.
    try:
        inside(item, path.relative_to(item['real']).as_posix())
        return False
    except ValueError:
        return True


class Search:
    """Limits and gaps of one search, so that a partial answer says so."""
    def __init__(self, starts):
        self.starts, self.seen = starts, set()
        self.deadline = time.monotonic() + SEARCH_SECONDS
        self.checked = self.unread = self.online = self.links = 0
        self.stopped = False

    def full(self):
        self.stopped = self.stopped or self.checked >= MAX_NOTES or time.monotonic() > self.deadline
        return self.stopped

    def covers(self, path):
        """True when this search reads the target of a link at its real place."""
        try:
            target = path.resolve()
        except (OSError, RuntimeError):
            return False
        return any(target.is_relative_to(start) and not any(part.startswith('.') for part in target.relative_to(start).parts) for start in self.starts)

    def failed(self, error):
        self.unread += 1

    def walk(self, item, start):
        for directory, folders, files in os.walk(start, onerror=self.failed):
            if self.full():
                return
            kept = []
            for name in sorted(folders):
                if self.full():
                    return
                path = Path(directory) / name
                if name.startswith('.'):
                    continue
                try:
                    name.encode('utf-8')
                    linked = path.resolve() != path
                except (OSError, RuntimeError, ValueError):
                    self.unread += 1
                    continue
                if linked:
                    self.links += not self.covers(path)
                    continue
                kept.append(name)
            folders[:] = kept
            for name in sorted(files):
                if self.full():
                    return
                self.unread += placeholder(name)
                path = Path(directory) / name
                if name.startswith('.'):
                    continue
                if not name.lower().endswith('.md'):
                    # os.walk gives a link to a missing folder as a file.
                    self.links += os.path.islink(path) and not os.path.exists(path) and not self.covers(path)
                    continue
                # One saved folder can be inside another one, or a link to it.
                if path in self.seen:
                    continue
                try:
                    name.encode('utf-8')
                    if path.is_symlink() and linked_out(item, path):
                        self.links += not self.covers(path)
                        continue
                    if not markdown(path):
                        continue
                except (OSError, RuntimeError, ValueError):
                    self.unread += 1
                    continue
                self.seen.add(path)
                self.checked += 1
                yield path


def snippets(path, words):
    lines = []
    try:
        for number, line in enumerate(note_text(path).replace('\r\n', '\n').replace('\r', '\n').split('\n'), 1):
            text, shown = folded(line), unicodedata.normalize('NFC', line)
            found = [text.find(word) for word in words if word in text]
            if found:
                # Folding can change the length; then only folded text has the position.
                shown, start = shown if len(shown) == len(text) else text, max(0, min(found) - 80)
                lines.append((len(found), number, shown[start:start + 240].strip()))
    except (OSError, ValueError):
        return []
    best = sorted(lines, key=lambda line: (-line[0], line[1]))[:3]
    return [dict(line=number, text=text) for _, number, text in sorted(best, key=lambda line: line[1])]


def search(vaults, query, folder=''):
    """Search titles, folders and text. Notes with every word come first."""
    words = [word.strip(PUNCTUATION) or word for word in folded(query).split()]
    # Emoji can mark a note, for example a finished task; other symbols are noise.
    words = [word for word in words if any(char.isalnum() or unicodedata.category(char) == 'So' for char in word)] or words
    phrase = ' '.join(words)
    words = list(dict.fromkeys(words))
    if not words:
        raise ValueError('Give at least one search word.')
    starts = []
    for item in vaults:
        try:
            starts.append((item, start_folder(item, folder)))
        except ValueError:
            if len(vaults) == 1:
                raise
    scan, found = Search([start for _, start in starts]), []
    scan.unread = len(vaults) - len(starts)
    for item, start in starts:
        for path in scan.walk(item, start):
            relative = app_path(path.relative_to(item['real']).as_posix())
            try:
                status = path.stat()
            except OSError:
                scan.unread += 1
                continue
            try:
                text = '' if cloud_only(status) else folded(note_text(path))
                scan.online += cloud_only(status)
            except (OSError, ValueError):
                # The title of an unreadable or oversized note can still match.
                scan.unread += 1
                text = ''
            title, place = folded(path.stem), folded(relative)
            matched = sum(word in place or word in text for word in words)
            if matched:
                rank = (matched, phrase in title, sum(word in title for word in words), phrase in text, status.st_mtime)
                found.append((rank, item, path, relative, status))
    complete = [entry for entry in found if entry[0][0] == len(words)]
    chosen = sorted(complete or found, key=lambda entry: entry[0], reverse=True)
    results = [dict(vault=item['path'], notePath=relative, modified=modified(status),
                    matches=[] if cloud_only(status) else snippets(path, words))
               for _, item, path, relative, status in chosen[:MAX_RESULTS]]
    answer = dict(ok=True, results=results, total=len(chosen), notesSearched=scan.checked)
    notices = []
    if found and not complete:
        notices.append('No note has every word. These notes have some of them.')
    if len(chosen) > len(results):
        notices.append(f'Only the first {len(results)} of {len(chosen)} matches are shown. Use more distinctive words, or search one folder.')
    if notices:
        answer['notice'] = ' '.join(notices)
    gaps = []
    if scan.stopped:
        gaps.append('The search stopped at its limit before it read every note. Search one vault or folder.')
    if scan.unread:
        gaps.append(f'{scan.unread} notes or folders could not be read, so this search can miss them.')
    if scan.online:
        gaps.append(f'{scan.online} notes are online only in a cloud drive, so only their titles were searched. read_note downloads one.')
    if scan.links:
        gaps.append(f'{scan.links} links to places outside the searched folder were not searched. If the target is in the vault, search the whole vault. ' + LINK_HELP)
    if gaps:
        answer.update(incomplete=True, warning=' '.join(gaps))
    return answer
