import copy
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))
import github_release as release


class TaggedPublicationTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.root.joinpath('dist').mkdir()
        self.root.joinpath('dist/main.js').write_bytes(b'checked plugin')
        self.root.joinpath('styles.css').write_bytes(b'checked styles')
        self.root.joinpath('manifest.json').write_text(json.dumps({'version': '0.0.999', 'minAppVersion': '1.13.0'}))
        self.root.joinpath('package.json').write_text(json.dumps({'version': '0.0.999'}))
        self.root.joinpath('package-lock.json').write_text(json.dumps({'version': '0.0.999', 'packages': {'': {'version': '0.0.999'}}}))
        self.root.joinpath('versions.json').write_text(json.dumps({'0.0.999': '1.13.0'}))
        root_patch = patch.object(release, 'ROOT', self.root)
        root_patch.start()
        self.addCleanup(root_patch.stop)

    def draft(self, *, draft=True):
        return {'draft': draft, 'html_url': 'https://example.invalid/release', 'assets': [
            {'name': name, 'digest': 'sha256:' + hashlib.sha256((self.root / path).read_bytes()).hexdigest()}
            for name, path in release.ASSETS.items()]}

    def test_release_rejects_version_files_that_disagree(self):
        self.assertEqual(release.version(), '0.0.999')
        self.root.joinpath('package.json').write_text(json.dumps({'version': '0.0.998'}))
        with self.assertRaisesRegex(ValueError, 'Align'):
            release.version()

    def test_inventory_paginates_and_does_not_hide_read_failures(self):
        with patch.object(release, 'api', side_effect=[[{}] * 100, [{'number': 101}]]) as api:
            self.assertEqual(len(release.pages('repos/owner/repo/pulls?state=open')), 101)
            self.assertTrue(api.call_args.args[0].endswith('&per_page=100&page=2'))
        with patch.object(release, 'api', side_effect=RuntimeError('Forbidden')):
            with self.assertRaisesRegex(RuntimeError, 'Forbidden'):
                release.pages('repos/owner/repo/tags')

    def test_remote_json_uses_immutable_fork_identity_and_rejects_invalid_inputs(self):
        value = {'type': 'file', 'encoding': 'base64', 'size': 24,
                 'content': base64.b64encode(b'{"version":"0.0.1002"}').decode()}
        with patch.object(release, 'api', return_value=value) as api:
            self.assertEqual(release.remote_json('contributor/fork', 'c' * 40, 'manifest.json')['version'], '0.0.1002')
            self.assertEqual(api.call_args.args[0], 'repos/contributor/fork/contents/manifest.json?ref=' + 'c' * 40)
            with self.assertRaisesRegex(ValueError, 'source identity'):
                release.remote_json('owner/repo', 'moving-branch', 'manifest.json')
        for bad in [{**value, 'size': 1_000_001}, {**value, 'type': 'symlink'}, {**value, 'encoding': 'none'}]:
            with patch.object(release, 'api', return_value=bad), self.assertRaisesRegex(ValueError, 'exact source manifest'):
                release.remote_json('owner/repo', 'c' * 40, 'manifest.json')

    def test_preparation_creates_only_the_selected_tag_then_dispatches_its_build(self):
        with patch.object(release, 'tag_commit', return_value=None), patch.object(release, 'api', return_value=None) as api:
            release.prepare('owner/repo', '0.0.999', 'a' * 40)
            self.assertEqual(api.call_args_list[-2].kwargs['payload'], {'ref': 'refs/tags/0.0.999', 'sha': 'a' * 40})
            self.assertEqual(api.call_args.args[0], 'repos/owner/repo/actions/workflows/release-provenance.yml/dispatches')
            self.assertEqual(api.call_args.kwargs['payload'], {'ref': '0.0.999'})

    def test_preparation_skips_an_already_published_snapshot_without_dispatching(self):
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'find_release', return_value=self.draft(draft=False)), patch.object(release, 'api', return_value={'tag_name': '0.0.999'}) as api:
            release.prepare('owner/repo', '0.0.999', 'a' * 40)
            self.assertEqual(api.call_count, 1)
            self.assertNotIn('payload', api.call_args.kwargs)

    def test_preparation_retries_existing_tag_after_failed_dispatch_or_upload(self):
        for existing in [None, self.draft()]:
            with self.subTest(existing=existing), patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'find_release', return_value=existing), patch.object(release, 'api', side_effect=[None, {'workflow_runs': []}, None]) as api:
                release.prepare('owner/repo', '0.0.999', 'a' * 40)
                mutations = [call for call in api.call_args_list if 'payload' in call.kwargs]
                self.assertEqual(len(mutations), 1)
                self.assertTrue(mutations[0].args[0].endswith('/dispatches'))

    def test_active_build_at_exact_tag_and_commit_is_reused(self):
        source = 'a' * 40
        run = {'head_sha': source, 'head_branch': '0.0.999', 'event': 'workflow_dispatch', 'status': 'queued'}
        with patch.object(release, 'tag_commit', return_value=source), patch.object(release, 'find_release', return_value=None), patch.object(release, 'api', side_effect=[None, {'workflow_runs': [run]}]) as api:
            release.prepare('owner/repo', '0.0.999', source)
            self.assertFalse(any('payload' in call.kwargs for call in api.call_args_list))

    def test_preparation_refuses_reused_version_and_version_older_than_latest(self):
        with patch.object(release, 'tag_commit', return_value='b' * 40), patch.object(release, 'api') as api:
            with self.assertRaisesRegex(ValueError, 'another commit'):
                release.prepare('owner/repo', '0.0.999', 'a' * 40)
            api.assert_not_called()
        with patch.object(release, 'tag_commit', return_value=None), patch.object(release, 'api', return_value={'tag_name': '0.0.1000'}) as api:
            with self.assertRaisesRegex(ValueError, 'older than'):
                release.prepare('owner/repo', '0.0.999', 'a' * 40)
            self.assertEqual(api.call_count, 1)

    def test_publish_rejects_main_and_mismatched_tags_without_api_calls(self):
        for ref in ['refs/heads/main', 'refs/tags/0.0.998']:
            with self.subTest(ref=ref), patch.dict(os.environ, {
                'GITHUB_REPOSITORY': 'owner/repo', 'GITHUB_SHA': 'a' * 40, 'GITHUB_REF': ref,
            }), patch.object(sys, 'argv', ['github_release.py', 'publish']), patch.object(release, 'command', return_value='a' * 40), patch.object(release, 'api') as api:
                with self.assertRaisesRegex(ValueError, 'event ref'):
                    release.main()
                api.assert_not_called()

    def test_publish_accepts_only_the_exact_tagged_checkout(self):
        with patch.dict(os.environ, {
            'GITHUB_REPOSITORY': 'owner/repo', 'GITHUB_SHA': 'a' * 40, 'GITHUB_REF': 'refs/tags/0.0.999',
        }), patch.object(sys, 'argv', ['github_release.py', 'publish']), patch.object(release, 'command', return_value='a' * 40), patch.object(release, 'publish') as publish:
            release.main()
            publish.assert_called_once_with('owner/repo', '0.0.999', 'a' * 40)

    def test_release_rejects_invalid_versions_and_missing_compatibility_entries(self):
        self.root.joinpath('manifest.json').write_text(json.dumps({'version': 'unversioned', 'minAppVersion': '1.13.0'}))
        with self.assertRaises(ValueError):
            release.version()
        self.root.joinpath('manifest.json').write_text(json.dumps({'version': '0.0.999', 'minAppVersion': '1.13.0'}))
        self.root.joinpath('versions.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'versions.json'):
            release.version()

    def test_missing_resource_is_distinct_from_denied_access(self):
        with patch.object(release.subprocess, 'run') as run:
            run.return_value = subprocess.CompletedProcess([], 1, '', 'gh: Not Found (HTTP 404)')
            self.assertIsNone(release.api('unused', missing=True))
            run.return_value = subprocess.CompletedProcess([], 1, '', 'gh: Forbidden (HTTP 403)')
            with self.assertRaisesRegex(RuntimeError, 'Forbidden'):
                release.api('unused', missing=True)

    def test_atomic_ref_update_uses_patch_and_never_forces(self):
        with patch.object(release.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, '{}', '')) as run:
            release.api('repos/owner/repo/git/refs/heads/main', method='PATCH', payload={'sha': 'a' * 40, 'force': False})
            args = run.call_args.args[0]
            self.assertEqual(args[args.index('--method') + 1], 'PATCH')
            self.assertEqual(json.loads(run.call_args.kwargs['input']), {'sha': 'a' * 40, 'force': False})

    def test_failed_upload_keeps_the_release_unpublished(self):
        draft = self.draft()
        draft['assets'].pop()
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'api', return_value=draft), patch.object(release, 'command') as command:
            command.side_effect = subprocess.CalledProcessError(1, 'upload')
            with self.assertRaises(subprocess.CalledProcessError):
                release.publish('owner/repo', '0.0.999', 'a' * 40)
            self.assertEqual(command.call_count, 1)
            self.assertEqual(command.call_args.args[:3], ('gh', 'release', 'upload'))
            self.assertNotIn('--clobber', command.call_args.args)

    def test_draft_lookup_falls_back_to_the_authenticated_release_list(self):
        draft = {**self.draft(), 'tag_name': '0.0.999'}
        with patch.object(release, 'api', side_effect=[None, [draft]]) as api:
            self.assertEqual(release.find_release('owner/repo', '0.0.999'), draft)
            self.assertEqual(api.call_args.args[0], 'repos/owner/repo/releases?per_page=100&page=1')

    def test_draft_lookup_does_not_duplicate_or_hide_listing_errors(self):
        with patch.object(release, 'api', side_effect=[None, []]):
            self.assertIsNone(release.find_release('owner/repo', '0.0.999'))
        with patch.object(release, 'api', side_effect=[None, RuntimeError('Forbidden')]):
            with self.assertRaisesRegex(RuntimeError, 'Forbidden'):
                release.find_release('owner/repo', '0.0.999')

    def test_new_release_uploads_a_draft_before_publication(self):
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'find_release', side_effect=[None, self.draft()]), patch.object(release, 'api', side_effect=[[], {'tag_name': '0.0.998'}]), patch.object(release, 'command') as command:
            release.publish('owner/repo', '0.0.999', 'a' * 40)
            create, publish = [call.args for call in command.call_args_list]
            self.assertEqual(create[:4], ('gh', 'release', 'create', '0.0.999'))
            self.assertEqual(create[create.index('--title') + 1], 't3-obsidian 0.0.999')
            self.assertIn('--draft', create)
            self.assertIn('--verify-tag', create)
            self.assertEqual(create[create.index('--target') + 1], 'a' * 40)
            self.assertEqual(create[-3:], tuple(release.ASSETS.values()))
            self.assertIn('--generate-notes', create)
            self.assertNotIn('--notes', create)
            self.assertFalse(any('Source commit:' in arg for arg in create))
            self.assertIn('--draft=false', publish)

    def test_written_draft_becomes_the_release_and_keeps_its_text(self):
        written = {'id': 7, 'tag_name': 'next', 'draft': True, 'author': {'login': 'owner'}, 'body': 'Written notes', 'assets': []}
        adopted = {**written, 'tag_name': '0.0.999'}
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'find_release', side_effect=[None, self.draft()]), patch.object(release, 'api', side_effect=[[written], adopted, {'tag_name': '0.0.998'}]) as api, patch.object(release, 'command') as command:
            release.publish('owner/repo', '0.0.999', 'a' * 40)
        change = api.call_args_list[1]
        self.assertEqual((change.args[0], change.kwargs['method']), ('repos/owner/repo/releases/7', 'PATCH'))
        self.assertEqual(change.kwargs['payload'], {'tag_name': '0.0.999', 'target_commitish': 'a' * 40})
        upload, publish = [call.args for call in command.call_args_list]
        self.assertEqual(upload, ('gh', 'release', 'upload', '0.0.999', '--repo', 'owner/repo', *release.ASSETS.values()))
        self.assertEqual(publish[:4], ('gh', 'release', 'edit', '0.0.999'))
        self.assertEqual(publish[publish.index('--title') + 1], 't3-obsidian 0.0.999')
        self.assertFalse([value for value in publish if 'notes' in value])

    def test_only_a_draft_that_a_person_wrote_replaces_the_generated_notes(self):
        written = {'draft': True, 'author': {'login': 'owner'}, 'body': 'Written notes', 'html_url': 'https://example.invalid/1'}
        others = [{**written, 'draft': False}, {**written, 'body': ' \n'}, {**written, 'body': None},
                  {**written, 'author': {'login': 'github-actions[bot]'}}]
        with patch.object(release, 'api', return_value=others):
            self.assertIsNone(release.written_notes('owner/repo'))
        with patch.object(release, 'api', return_value=[*others, written]):
            self.assertIs(release.written_notes('owner/repo'), written)

    def test_draft_retry_uploads_only_missing_bytes_then_publishes(self):
        complete = self.draft()
        partial = copy.deepcopy(complete)
        partial['assets'].pop()
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'api', side_effect=[partial, complete, {'tag_name': '0.0.998'}]), patch.object(release, 'command') as command:
            release.publish('owner/repo', '0.0.999', 'a' * 40)
            self.assertEqual(command.call_args_list[0].args, ('gh', 'release', 'upload', '0.0.999', '--repo', 'owner/repo', 'styles.css'))
            self.assertIn('--draft=false', command.call_args_list[1].args)
            self.assertIn('--prerelease=false', command.call_args_list[1].args)
            self.assertIn('--latest=true', command.call_args_list[1].args)

    def test_published_retry_verifies_bytes_without_mutation(self):
        existing = self.draft(draft=False)
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'api', return_value=existing), patch.object(release, 'command') as command:
            release.publish('owner/repo', '0.0.999', 'a' * 40)
            command.assert_not_called()
            existing['assets'][0]['digest'] = 'sha256:changed'
            with self.assertRaisesRegex(ValueError, 'bytes differ'):
                release.publish('owner/repo', '0.0.999', 'a' * 40)
            command.assert_not_called()

    def test_moved_tag_and_incomplete_published_release_are_never_modified(self):
        with patch.object(release, 'tag_commit', return_value='b' * 40), patch.object(release, 'api') as api:
            with self.assertRaisesRegex(ValueError, 'no longer matches'):
                release.publish('owner/repo', '0.0.999', 'a' * 40)
            api.assert_not_called()
        existing = self.draft(draft=False)
        existing['assets'].pop()
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'api', return_value=existing), patch.object(release, 'command') as command:
            with self.assertRaisesRegex(ValueError, 'missing assets'):
                release.publish('owner/repo', '0.0.999', 'a' * 40)
            command.assert_not_called()

    def test_older_build_does_not_replace_a_newer_latest_release(self):
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'api', side_effect=[self.draft(), {'tag_name': '0.0.1000'}]), patch.object(release, 'command') as command:
            release.publish('owner/repo', '0.0.999', 'a' * 40)
            self.assertIn('--latest=false', command.call_args.args)

    def test_graduated_0_1_0_is_newer_than_alpha_0_0_477(self):
        self.root.joinpath('manifest.json').write_text(json.dumps({'version': '0.1.0', 'minAppVersion': '1.13.0'}))
        self.root.joinpath('package.json').write_text(json.dumps({'version': '0.1.0'}))
        self.root.joinpath('package-lock.json').write_text(json.dumps({'version': '0.1.0', 'packages': {'': {'version': '0.1.0'}}}))
        self.root.joinpath('versions.json').write_text(json.dumps({'0.0.477': '1.13.0', '0.1.0': '1.13.0'}))
        with patch.object(release, 'tag_commit', return_value='a' * 40), patch.object(release, 'api', side_effect=[self.draft(), {'tag_name': '0.0.477'}]), patch.object(release, 'command') as command:
            release.publish('owner/repo', '0.1.0', 'a' * 40)
            self.assertIn('--latest=true', command.call_args.args)
        with patch.object(release, 'tag_commit', return_value=None), patch.object(release, 'api', return_value={'tag_name': '0.1.0'}):
            with self.assertRaisesRegex(ValueError, 'older than'):
                release.prepare('owner/repo', '0.0.477', 'a' * 40)


class FakeGitHub:
    """A main branch with merged changes after the tagged version 0.1.0."""

    def __init__(self, initial: str = '0.1.0'):
        values = {'manifest.json': {'version': initial, 'minAppVersion': '1.13.0', 'name': 'Synthetic'},
                  'package.json': {'version': initial, 'dependencies': {'keep': '1'}},
                  'package-lock.json': {'version': initial, 'packages': {'': {'version': initial}, 'keep': {'version': '1'}}},
                  'versions.json': {'1.0.0': '1.5.0', '2.45.81': '1.8.7', initial: '1.13.0'}}
        self.files = {}
        self.parents = {}
        self.titles = {}
        self.trees = {}
        self.tagged = self.commit(values, [])
        self.head = self.commit({**values, 'src/first.ts': 'First merge'}, [self.tagged])
        self.head = self.commit({**self.files[self.head], 'src/second.ts': 'Second merge'}, [self.head])
        self.tags = {initial: self.tagged, '0.0.377-alpha': self.tagged, '2.45.81': self.tagged}
        self.dispatched = []
        self.published = {initial}
        self.drafts = []
        self.versions_committed = 0
        self.before_update = self.after_update = lambda: None

    def commit(self, values, parents):
        key = hashlib.sha1(str(len(self.files)).encode()).hexdigest()
        self.files[key], self.parents[key] = copy.deepcopy(values), parents
        return key

    def merge(self, name, title='fix: later'):
        self.head = self.commit({**self.files[self.head], name: 'Later merge'}, [self.head])
        self.titles[self.head] = title

    def api(self, path, *, missing=False, payload=None, method=None):
        path = path.removeprefix('repos/owner/repo/')
        if path == 'git/ref/heads/main':
            return {'object': {'sha': self.head}}
        if path.startswith('contents/'):
            name, source = path.removeprefix('contents/').split('?ref=')
            raw = json.dumps(self.files[source][name]).encode()
            return {'type': 'file', 'encoding': 'base64', 'size': len(raw), 'content': base64.b64encode(raw).decode()}
        if path.startswith('git/ref/tags/'):
            source = self.tags.get(path.removeprefix('git/ref/tags/'))
            return source and {'object': {'type': 'commit', 'sha': source}}
        if path.startswith('tags?'):
            return [{'name': name} for name in self.tags]
        if path.startswith('git/commits/'):
            return {'tree': {'sha': path.removeprefix('git/commits/')}}
        if path == 'git/trees':
            key = 'tree-' + str(len(self.trees))
            self.trees[key] = {**self.files[payload['base_tree']],
                               **{row['path']: json.loads(row['content']) for row in payload['tree']}}
            return {'sha': key}
        if path == 'git/commits':
            return {'sha': self.commit(self.trees[payload['tree']], payload['parents'])}
        if path == 'git/refs/heads/main':
            assert method == 'PATCH' and payload['force'] is False
            self.before_update()
            if self.parents[payload['sha']] != [self.head]:
                raise RuntimeError('Update is not a fast forward (HTTP 422)')
            self.head = payload['sha']
            self.versions_committed += 1
            self.after_update()
            return {}
        if path == 'releases/generate-notes':
            commit, rows = payload['target_commitish'], []
            while commit != self.tags[payload['previous_tag_name']]:
                rows += [f'* {self.titles[commit]} by @owner in https://example.invalid/pull/1'] if commit in self.titles else []
                commit, = self.parents[commit]
            return {'body': '\n'.join(rows)}
        if path == 'releases/latest':
            return {'tag_name': max(self.published, key=release.version_key)}
        if path.startswith('releases/tags/'):
            selected = path.removeprefix('releases/tags/')
            return {'draft': False} if selected in self.published else None
        if path.startswith('releases?'):
            return self.drafts
        if path == 'git/refs':
            self.tags[payload['ref'].removeprefix('refs/tags/')] = payload['sha']
            return {}
        if path.startswith('actions/') and payload is None:
            return {'workflow_runs': []}
        if path.endswith('/dispatches'):
            self.dispatched.append(payload['ref'])
            return None
        raise AssertionError(path)


class StagedReleaseTests(unittest.TestCase):
    def setUp(self):
        self.github = FakeGitHub()
        api = patch.object(release, 'api', side_effect=self.github.api)
        api.start()
        self.addCleanup(api.stop)

    def test_all_changes_since_the_last_release_get_one_version_and_one_build(self):
        merged = self.github.head
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.1.1'])
        self.assertEqual(self.github.tags['0.1.1'], self.github.head)
        self.assertEqual(self.github.parents[self.github.head], [merged])
        values = self.github.files[self.github.head]
        self.assertEqual(release.metadata_version(values), '0.1.1')
        self.assertEqual(values['versions.json'], {'1.0.0': '1.5.0', '2.45.81': '1.8.7', '0.1.0': '1.13.0', '0.1.1': '1.13.0'})
        self.assertEqual(values['package.json']['dependencies'], {'keep': '1'})
        self.assertEqual((values['src/first.ts'], values['src/second.ts']), ('First merge', 'Second merge'))

    def test_alpha_main_graduates_to_0_1_0_ignoring_legacy_versions(self):
        alpha = FakeGitHub('0.0.477')
        with patch.object(release, 'api', side_effect=alpha.api):
            release.start('owner/repo')
        self.assertEqual(alpha.dispatched, ['0.1.0'])
        self.assertEqual(alpha.tags['0.1.0'], alpha.head)
        self.assertEqual(release.metadata_version(alpha.files[alpha.head]), '0.1.0')

    def test_a_merged_feature_raises_the_middle_number_of_one_release(self):
        self.github.merge('src/feature.ts', 'feat(sidebar): start chats about a note')
        self.github.merge('src/fix.ts', 'fix: after the feature')
        with patch('builtins.print') as log:
            release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.2.0'])
        self.assertEqual(release.metadata_version(self.github.files[self.github.head]), '0.2.0')
        log.assert_any_call('New since 0.1.0: feat(sidebar): start chats about a note')
        self.github.published.add('0.2.0')
        self.github.merge('src/next.ts')
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.2.0', '0.2.1'])

    def test_a_feature_that_is_merged_during_the_run_counts(self):
        def race():
            self.github.before_update = lambda: None
            self.github.merge('src/late.ts', 'feat: late')
        self.github.before_update = race
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.2.0'])

    def test_a_chosen_number_overrides_the_rule(self):
        release.start('owner/repo', 'minor')
        self.assertEqual(self.github.dispatched, ['0.2.0'])
        self.github.published.add('0.2.0')
        self.github.merge('src/feature.ts', 'feat: something new')
        release.start('owner/repo', 'patch')
        self.assertEqual(self.github.dispatched, ['0.2.0', '0.2.1'])

    def test_no_version_is_assigned_when_the_merged_changes_cannot_be_read(self):
        with patch.object(release, 'release_part', side_effect=RuntimeError('HTTP 502')), self.assertRaisesRegex(RuntimeError, '502'):
            release.start('owner/repo')
        self.assertEqual((self.github.dispatched, self.github.versions_committed), ([], 0))

    def test_nothing_is_released_when_main_has_no_later_change(self):
        self.github.head = self.github.tagged
        release.start('owner/repo')
        self.assertEqual((self.github.dispatched, self.github.versions_committed), ([], 0))

    def test_repeated_run_retries_the_unpublished_build_without_a_new_version(self):
        release.start('owner/repo')
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.1.1', '0.1.1'])
        self.assertEqual(self.github.versions_committed, 1)
        self.github.published.add('0.1.1')
        release.start('owner/repo')
        self.assertEqual(len(self.github.dispatched), 2)

    def test_merge_during_the_run_is_kept_and_included(self):
        def race():
            self.github.before_update = lambda: None
            self.github.merge('src/late.ts')
        self.github.before_update = race
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.1.1'])
        self.assertEqual(self.github.files[self.github.tags['0.1.1']]['src/late.ts'], 'Later merge')

    def test_repeated_concurrent_merges_stop_without_a_release(self):
        self.github.before_update = lambda: self.github.merge('src/late.ts')
        with self.assertRaisesRegex(RuntimeError, 'not a fast forward'):
            release.start('owner/repo')
        self.assertEqual((self.github.dispatched, self.github.versions_committed), ([], 0))

    def test_version_committed_by_an_interrupted_run_is_released_by_the_next_one(self):
        def lost():
            raise RuntimeError('Response lost after submission')
        self.github.after_update = lost
        with self.assertRaisesRegex(RuntimeError, 'Response lost'):
            release.start('owner/repo')
        self.assertEqual(self.github.dispatched, [])
        self.github.merge('src/late.ts')
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.1.1'])
        self.assertEqual(self.github.versions_committed, 1)
        self.assertEqual(self.github.tags['0.1.1'], self.github.head)

    def test_number_of_a_later_tag_is_never_used_again(self):
        self.github.tags['0.1.4'] = self.github.tagged
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.1.5'])

    def test_several_written_drafts_stop_the_run_before_a_version_is_assigned(self):
        draft = {'draft': True, 'tag_name': 'next', 'author': {'login': 'owner'}, 'body': 'Written notes'}
        self.github.drafts = [{**draft, 'html_url': 'https://example.invalid/1'}, {**draft, 'html_url': 'https://example.invalid/2'}]
        with self.assertRaisesRegex(ValueError, 'invalid/1, https://example.invalid/2'):
            release.start('owner/repo')
        self.assertEqual((self.github.dispatched, self.github.versions_committed), ([], 0))
        self.github.drafts.pop()
        release.start('owner/repo')
        self.assertEqual(self.github.dispatched, ['0.1.1'])

    def test_release_starts_only_from_main(self):
        with patch.dict(os.environ, {'GITHUB_REPOSITORY': 'owner/repo', 'GITHUB_REF': 'refs/heads/feature', 'T3_RELEASE_BUMP': 'minor'}), \
                patch.object(sys, 'argv', ['github_release.py', 'start']), patch.object(release, 'start') as start:
            with self.assertRaisesRegex(ValueError, 'from main'):
                release.main()
            start.assert_not_called()
            os.environ['GITHUB_REF'] = 'refs/heads/main'
            release.main()
            start.assert_called_once_with('owner/repo', 'minor')
            del os.environ['T3_RELEASE_BUMP']
            release.main()
            start.assert_called_with('owner/repo', 'auto')


if __name__ == '__main__':
    unittest.main()
