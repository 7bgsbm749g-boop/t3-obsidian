"""Validate source versions and prepare and publish tagged GitHub releases."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from release_policy import bump, features, require_target, version_key

ROOT = Path(__file__).resolve().parent.parent
ASSETS = {'main.js': 'dist/main.js', 'manifest.json': 'manifest.json', 'styles.css': 'styles.css'}
VERSION_FILES = ('manifest.json', 'package.json', 'package-lock.json', 'versions.json')


def command(*args: str) -> str:
    return subprocess.check_output(args, cwd=ROOT, text=True, timeout=120).strip()


def api(path: str, *, missing: bool = False, payload: dict | None = None, method: str | None = None):
    args = ['gh', 'api', path]
    if payload is not None:
        args += ['--method', method or 'POST', '--input', '-']
    result = subprocess.run(args, cwd=ROOT, input=json.dumps(payload) if payload is not None else None,
                            capture_output=True, text=True, timeout=60)
    if result.returncode:
        if missing and '(HTTP 404)' in result.stderr:
            return None
        raise RuntimeError(result.stderr.strip())
    return json.loads(result.stdout) if result.stdout.strip() else None


def version() -> str:
    return metadata_version({name: json.loads((ROOT / name).read_text()) for name in VERSION_FILES})


def metadata_version(values: dict) -> str:
    manifest, package, lock, history = (values[name] for name in VERSION_FILES)
    selected = manifest['version']
    require_target(selected)
    if not selected == package['version'] == lock['version'] == lock['packages']['']['version']:
        raise ValueError('Align manifest.json, package.json and package-lock.json before releasing.')
    if history.get(selected) != manifest['minAppVersion']:
        raise ValueError('versions.json must include the exact release and minimum Obsidian version.')
    return selected


def set_version(values: dict, selected: str) -> None:
    manifest, package, lock, history = (values[name] for name in VERSION_FILES)
    manifest['version'] = package['version'] = lock['version'] = lock['packages']['']['version'] = selected
    history[selected] = manifest['minAppVersion']


def pages(path: str) -> list:
    result = []
    for page in range(1, 51):
        rows = api(f'{path}{"&" if "?" in path else "?"}per_page=100&page={page}')
        if not isinstance(rows, list):
            raise ValueError('GitHub returned an invalid version inventory.')
        result.extend(rows)
        if len(rows) < 100:
            return result
    raise ValueError('Version inventory exceeded 5,000 entries. No version was assigned.')


def remote_json(repo: str, source: str, name: str) -> dict:
    if not re.fullmatch(r'[\w.-]+/[\w.-]+', repo) or not re.fullmatch(r'[a-f0-9]{40}', source):
        raise ValueError('Invalid version source identity.')
    if name not in VERSION_FILES:
        raise ValueError('Unexpected version metadata path.')
    value = api(f'repos/{repo}/contents/{name}?ref={source}')
    if (not isinstance(value, dict) or value.get('type') != 'file' or value.get('encoding') != 'base64'
            or not isinstance(value.get('size'), int) or value['size'] > 1_000_000
            or not isinstance(value.get('content'), str) or len(value['content']) > 1_400_000):
        raise ValueError('Cannot read the exact source manifest. No version was assigned.')
    result = json.loads(base64.b64decode(''.join(value['content'].split()), validate=True))
    if not isinstance(result, dict):
        raise ValueError('Version metadata must be a JSON object.')
    return result


def tag_commit(repo: str, selected: str) -> str | None:
    ref = api(f'repos/{repo}/git/ref/tags/{selected}', missing=True)
    if ref is None:
        return None
    obj = ref['object']
    if obj['type'] == 'tag':
        obj = api(f'repos/{repo}/git/tags/{obj["sha"]}')['object']
    if obj['type'] != 'commit':
        raise ValueError('Release tag does not identify a commit.')
    return obj['sha']


def find_release(repo: str, selected: str):
    published = api(f'repos/{repo}/releases/tags/{selected}', missing=True)
    if published is not None:
        return published
    # The tag endpoint returns published releases only. Drafts must be found
    # through the authenticated release list, including after a partial upload.
    for page in range(1, 51):
        releases = api(f'repos/{repo}/releases?per_page=100&page={page}')
        for candidate in releases:
            if candidate['tag_name'] == selected:
                return candidate
        if len(releases) < 100:
            return None
    raise ValueError('Release lookup exceeded 5,000 entries; refusing to create a duplicate draft.')


def written_notes(repo: str) -> dict | None:
    """Find the draft release whose text replaces the generated notes."""
    # The build creates its own drafts with generated notes. After a failed
    # upload one can remain, and its text belongs to that version only.
    drafts = [row for row in pages(f'repos/{repo}/releases')
              if row['draft'] and row['author']['login'] != 'github-actions[bot]' and (row['body'] or '').strip()]
    if len(drafts) > 1:
        raise ValueError('Several draft releases have notes. Keep one and delete the others: '
                         + ', '.join(row['html_url'] for row in drafts))
    return drafts[0] if drafts else None


def parsed_version(value: str) -> tuple[int, int, int] | None:
    try:
        return version_key(value)
    except ValueError:
        return None


def release_part(repo: str, previous: str, source: str) -> str:
    """A PR that adds something new since `previous` raises the middle number. Otherwise the last number goes up."""
    notes = api(f'repos/{repo}/releases/generate-notes',
                payload={'tag_name': 'next', 'target_commitish': source, 'previous_tag_name': previous})
    new = features(notes['body'])
    print(f'New since {previous}: ' + ('; '.join(new) if new else 'no feature, only fixes and other changes'))
    return 'minor' if new else 'patch'


def next_version(repo: str, values: dict, part: str) -> str:
    used = [metadata_version(values), *values['versions.json'], *(row['name'] for row in pages(f'repos/{repo}/tags'))]
    candidates = [(key, value) for value in used if (key := parsed_version(value)) is not None]
    return bump(max(candidates)[1], part)


def commit_version(repo: str, source: str, values: dict, selected: str) -> str:
    parent = api(f'repos/{repo}/git/commits/{source}')
    entries = [{'path': name, 'mode': '100644', 'type': 'blob', 'content': json.dumps(values[name], indent=2) + '\n'}
               for name in VERSION_FILES]
    tree = api(f'repos/{repo}/git/trees', payload={'base_tree': parent['tree']['sha'], 'tree': entries})
    created = api(f'repos/{repo}/git/commits', payload={
        'message': f'chore(release): {selected}', 'tree': tree['sha'], 'parents': [source]})
    # Without force this is a compare-and-swap: a merge that arrives now is
    # never overwritten, and all version files become visible at once.
    api(f'repos/{repo}/git/refs/heads/main', method='PATCH', payload={'sha': created['sha'], 'force': False})
    return created['sha']


def start(repo: str, part: str = 'auto') -> None:
    """Release everything on main under one new version. With `auto`, the merged PRs decide which number goes up."""
    notes = written_notes(repo)
    print('Release notes: ' + (notes['html_url'] if notes else 'generated list of the merged PRs'))
    for attempt in range(5):
        source = api(f'repos/{repo}/git/ref/heads/main')['object']['sha']
        values = {name: remote_json(repo, source, name) for name in VERSION_FILES}
        selected = metadata_version(values)
        # An untagged version comes from an interrupted run, and a version tagged
        # at this commit has no later changes. Both continue without a new number.
        if tag_commit(repo, selected) not in (None, source):
            selected = next_version(repo, values, release_part(repo, selected, source) if part == 'auto' else part)
            set_version(values, selected)
            try:
                source = commit_version(repo, source, values, selected)
            except RuntimeError as error:
                # Only a confirmed concurrent merge is safe to repeat. After a
                # lost response, the next run finds the version already on main.
                if attempt == 4 or 'HTTP 422' not in str(error) or not re.search(r'not a fast[- ]forward', str(error), re.I):
                    raise
                continue
        prepare(repo, selected, source)
        return


def prepare(repo: str, selected: str, source: str) -> None:
    """Tag the version commit and start its build."""
    existing = tag_commit(repo, selected)
    if existing is not None and existing != source:
        raise ValueError('This version already belongs to another commit. Never move a release tag.')
    latest = api(f'repos/{repo}/releases/latest', missing=True)
    latest_key = parsed_version(latest['tag_name']) if latest is not None else None
    if latest_key is not None and version_key(selected) < latest_key:
        raise ValueError('The version on main is older than the latest release. Update main before releasing.')
    if existing is not None:
        release = find_release(repo, selected)
        if release is not None and not release['draft']:
            print(f'Already released {selected} at {source}; nothing to publish.')
            return
        runs = api(f'repos/{repo}/actions/workflows/release-provenance.yml/runs'
                   f'?branch={selected}&head_sha={source}&per_page=100')
        if any(run['head_branch'] == selected and run['head_sha'] == source
               and run['event'] in ('push', 'workflow_dispatch') and run['status'] != 'completed'
               for run in runs['workflow_runs']):
            print(f'Release build already active for {selected} at {source}.')
            return
    else:
        api(f'repos/{repo}/git/refs', payload={'ref': 'refs/tags/' + selected, 'sha': source})
    # GITHUB_TOKEN-created tags do not trigger push workflows. Dispatch at the
    # immutable tag explicitly, including after an interrupted preparation run.
    api(f'repos/{repo}/actions/workflows/release-provenance.yml/dispatches', payload={'ref': selected})
    print(f'Dispatched release {selected} at {source}.')


def publish(repo: str, selected: str, source: str) -> None:
    if tag_commit(repo, selected) != source:
        raise ValueError('The remote release tag no longer matches this build.')
    release = find_release(repo, selected)
    if release is None and (notes := written_notes(repo)) is not None:
        release = api(f'repos/{repo}/releases/{notes["id"]}', method='PATCH',
                      payload={'tag_name': selected, 'target_commitish': source})
    if release is None:
        command('gh', 'release', 'create', selected, '--repo', repo, '--verify-tag', '--target', source,
                '--title', 't3-obsidian ' + selected, '--generate-notes', '--draft', *ASSETS.values())
        release = find_release(repo, selected)
    else:
        present = {asset['name'] for asset in release['assets']}
        absent = [path for name, path in ASSETS.items() if name not in present]
        if absent:
            if not release['draft']:
                raise ValueError('An existing published release has missing assets; refusing to replace it.')
            command('gh', 'release', 'upload', selected, '--repo', repo, *absent)
            release = find_release(repo, selected)
    if release is None:
        raise ValueError('The uploaded release draft is not visible; retry without replacing its assets.')
    assets = {asset['name']: asset for asset in release['assets']}
    if set(assets) != set(ASSETS):
        raise ValueError('The release must contain exactly the three attested plugin assets.')
    for name, path in ASSETS.items():
        expected = 'sha256:' + hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
        if assets[name].get('digest') != expected:
            raise ValueError('Existing release bytes differ from the attested build: ' + name)
    if release['draft']:
        # An older slow build must not replace a newer release as Latest.
        latest = api(f'repos/{repo}/releases/latest', missing=True)
        latest_key = parsed_version(latest['tag_name']) if latest is not None else None
        newer = latest_key is None or version_key(selected) > latest_key
        command('gh', 'release', 'edit', selected, '--repo', repo, '--title', 't3-obsidian ' + selected,
                '--draft=false', '--prerelease=false', '--latest=' + str(newer).lower())
    print('Published and verified: ' + release['html_url'])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['validate', 'start', 'publish'])
    parser.add_argument('--bump', choices=['auto', 'patch', 'minor'], default=os.environ.get('T3_RELEASE_BUMP') or 'auto')
    args = parser.parse_args()
    selected = version()
    if args.action == 'validate':
        print(selected)
        return
    repo = os.environ['GITHUB_REPOSITORY']
    if args.action == 'start':
        if os.environ['GITHUB_REF'] != 'refs/heads/main':
            raise ValueError('Start a release from main.')
        start(repo, args.bump)
        return
    source = os.environ['GITHUB_SHA']
    if not re.fullmatch(r'[\w.-]+/[\w.-]+', repo) or not re.fullmatch(r'[a-f0-9]{40}', source):
        raise ValueError('Invalid GitHub source identity.')
    if command('git', 'rev-parse', 'HEAD') != source:
        raise ValueError('Checkout does not match the event source commit.')
    if os.environ['GITHUB_REF'] != 'refs/tags/' + selected:
        raise ValueError('Release action does not match the event ref.')
    publish(repo, selected, source)


if __name__ == '__main__':
    main()
