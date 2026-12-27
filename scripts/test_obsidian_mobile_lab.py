import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('mobile_lab', Path(__file__).with_name('obsidian-mobile-lab.py'))
LAB = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(LAB)


class MobileLabTests(unittest.TestCase):
    def test_status_does_not_start_an_unmanaged_adb_server(self):
        with patch.object(LAB, 'adb_running', return_value=False), patch.object(LAB, 'run') as run:
            LAB.status()
            run.assert_not_called()

    def test_second_freeze_preserves_the_original_process_receipt(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            receipt = Path(directory) / 'freeze.json'
            receipt.write_text('{"resumed": false, "processes": []}')
            with patch.object(LAB, 'adb') as adb:
                with self.assertRaisesRegex(RuntimeError, 'already frozen'):
                    LAB.freeze(Path(directory))
                adb.assert_not_called()
                self.assertEqual(json.loads(receipt.read_text())['resumed'], False)

    def test_existing_unowned_root_is_preserved(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            user_file = Path(directory) / 'keep.txt'
            user_file.write_text('preserve')
            with self.assertRaisesRegex(RuntimeError, 'ownership marker'):
                LAB.initialize()
            self.assertEqual(user_file.read_text(), 'preserve')

    def test_android_shell_paths_are_quoted(self):
        with patch.object(LAB, 'run') as run:
            LAB.adb('shell', 'mkdir', '-p', '/owned/Test Vault')
            self.assertEqual(run.call_args.args[0][-2:], ['shell', "mkdir -p '/owned/Test Vault'"])

    def test_thaw_never_signals_a_recycled_pid(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            (Path(directory) / 'freeze.json').write_text(json.dumps({'at': 0, 'processes': [{'pid': 42, 'startTicks': 'old'}], 'resumed': False}))
            with patch.object(LAB, 'process_identity', return_value={'pid': 42, 'startTicks': 'new'}), patch.object(LAB, 'adb') as adb:
                result = LAB.thaw(Path(directory))
                self.assertEqual(result['resumedPids'], [])
                self.assertFalse(any('kill' in call.args for call in adb.call_args_list))

    def test_freeze_selects_only_owned_app_and_webview_processes(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            listing = 'PID NAME ARGS\n21 md.obsidian md.obsidian\n22 com.android.webview:sandboxed_process0 renderer\n23 com.android.launcher3 launcher\n'
            def identity(pid):
                return {'pid': pid, 'startTicks': str(pid), 'state': 'T'}
            with patch.object(LAB, 'process_identity', side_effect=identity), patch.object(LAB, 'adb', return_value=types.SimpleNamespace(stdout=listing)) as adb:
                result = LAB.freeze(Path(directory))
                self.assertEqual([item['pid'] for item in result['processes']], [21, 22])
                adb.assert_any_call('shell', 'kill', '-STOP', '21', '22')

    def test_checksum_failure_never_installs_an_artifact(self):
        class Response(io.BytesIO):
            status = 200
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            package = ('test', 'https://dl.google.com/test.zip', 3, 'sha256', '0' * 64, Path(directory))
            with patch.object(LAB, 'PACKAGES', [package]), patch.object(LAB.shutil, 'disk_usage', return_value=types.SimpleNamespace(free=4_000_000_000)), patch.object(LAB.urllib.request, 'urlopen', return_value=Response(b'bad')):
                with self.assertRaisesRegex(RuntimeError, 'checksum'):
                    LAB.setup(Path(directory))
                self.assertFalse((Path(directory) / 'test-installed.json').exists())
                self.assertFalse((Path(directory) / 'test.zip').exists())

    @contextlib.contextmanager
    def installed_lab(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'emulator').write_text('')
            (root / 'device').mkdir()
            (root / 'device/userdata-qemu.img').write_text('')
            with patch.multiple(LAB, ROOT=root, EMULATOR=root / 'emulator', IMAGE=root, SDK=root):
                yield root

    def lab_root(self, directory, started_at=0):
        root = Path(directory)
        (root / 'emulator-session.json').write_text(json.dumps({'id': 'emu', 'unit': 't3session-emu.service', 'startedAt': started_at}))
        (root / 'adb-session.json').write_text(json.dumps({'id': 'adb', 'unit': 't3session-adb.service'}))
        return root

    def fake_run(self, calls, devices='emulator-5580\tdevice\n', states=('inactive',), release_error=None):
        states = list(states)
        def run(args, **kwargs):
            calls.append(('run', [str(a) for a in args]))
            if release_error and 'release' in args:
                raise LAB.subprocess.CalledProcessError(75, args, stderr='Session manager: ' + release_error)
            if 'devices' in args:
                return types.SimpleNamespace(stdout='List of devices attached\n' + devices, stderr='')
            if 'ActiveState' in [str(a) for a in args]:
                return types.SimpleNamespace(stdout=(states.pop(0) if len(states) > 1 else states[0]) + '\n', stderr='')
            return types.SimpleNamespace(stdout='', stderr='')
        return run

    def test_start_passes_the_session_budget_and_records_its_start_time(self):
        with self.installed_lab() as root:
            starts = []
            def run(args, **kwargs):
                starts.append([str(a) for a in args])
                return types.SimpleNamespace(stdout=json.dumps({'id': str(len(starts)), 'unit': 'unit'}), stderr='')
            with patch.object(LAB, 'run', side_effect=run), contextlib.redirect_stdout(io.StringIO()):
                LAB.start(root)
            emulator = next(call for call in starts if '-memory' in call[-1])
            self.assertEqual(emulator[emulator.index('--memory') + 1], LAB.SESSION_MEMORY)
            self.assertIn('startedAt', json.loads((root / 'emulator-session.json').read_text()))

    def test_stop_flushes_and_powers_off_before_release(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            calls = []
            with patch.object(LAB, 'run', side_effect=self.fake_run(calls)), patch.object(LAB, 'adb_running', return_value=True), \
                    patch.object(LAB, 'adb', side_effect=lambda *a, **k: calls.append(('adb', list(a)))), patch.object(LAB, 'session_memory', return_value=None), \
                    patch.object(LAB, 'emulator_present', side_effect=[True, False]), patch.object(LAB.time, 'sleep'):
                result = LAB.stop(root)
            adb_calls = [call[1] for call in calls if call[0] == 'adb']
            self.assertEqual(adb_calls[:2], [['shell', 'sync'], ['shell', 'reboot', '-p']])
            self.assertNotIn(['emu', 'kill'], adb_calls)
            release = next(i for i, call in enumerate(calls) if call[0] == 'run' and 'release' in call[1])
            self.assertLess(calls.index(('adb', ['shell', 'sync'])), release)
            self.assertEqual(result['shutdown'], {'flushed': True, 'method': 'poweroff'})
            self.assertEqual(json.loads((root / 'stop.json').read_text())['shutdown']['method'], 'poweroff')

    def test_stop_kills_only_after_flush_when_poweroff_does_not_finish(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            self.lab_root(directory)
            calls = []
            with patch.object(LAB, 'adb', side_effect=lambda *a, **k: calls.append(list(a))), patch.object(LAB, 'wait_exit', side_effect=[False, True]):
                result = LAB.shutdown(timeout=5)
            self.assertEqual(calls, [['shell', 'sync'], ['shell', 'reboot', '-p'], ['emu', 'kill']])
            self.assertEqual(result, {'flushed': True, 'method': 'emu-kill'})

    def test_offline_device_is_reported_as_unflushed(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            calls = []
            with patch.object(LAB, 'run', side_effect=self.fake_run(calls, devices='emulator-5580\toffline\n')), patch.object(LAB, 'adb_running', return_value=True), \
                    patch.object(LAB, 'adb', side_effect=lambda *a, **k: calls.append(('adb', list(a)))), patch.object(LAB, 'session_memory', return_value=None):
                result = LAB.stop(root)
            self.assertEqual([call[1] for call in calls if call[0] == 'adb'], [['emu', 'kill']])
            self.assertFalse(result['shutdown']['flushed'])

    def test_push_is_flushed_before_its_checksums_are_accepted(self):
        with tempfile.TemporaryDirectory() as directory:
            local = Path(directory) / 'main.js'
            local.write_text('runtime')
            calls = []
            def adb(*args, **kwargs):
                calls.append(list(args))
                return types.SimpleNamespace(stdout=LAB.sha256(local) + '  /remote/main.js\n')
            with patch.object(LAB, 'adb', side_effect=adb):
                self.assertEqual(LAB.push_verified([local], '/remote'), {'main.js': LAB.sha256(local)})
            self.assertLess(calls.index(['shell', 'sync']), calls.index(['shell', 'sha256sum', '/remote/main.js']))
            with patch.object(LAB, 'adb', return_value=types.SimpleNamespace(stdout='0' * 64 + '  /remote/main.js\n')):
                with self.assertRaisesRegex(RuntimeError, 'checksums do not match'):
                    LAB.push_verified([local], '/remote')

    def write_backup(self, directory):
        backup = Path(directory) / 'backup'
        backup.mkdir()
        for name in LAB.RUNTIME:
            (backup / name).write_text('bytes of ' + name)
        (backup / 'backup.json').write_text(json.dumps({'sha256': {name: LAB.sha256(backup / name) for name in LAB.RUNTIME}}))
        return backup

    def test_restore_refuses_an_empty_backup_before_any_push(self):
        with tempfile.TemporaryDirectory() as directory:
            backup = self.write_backup(directory)
            (backup / 'main.js').write_text('')
            with patch.object(LAB, 'adb') as adb:
                with self.assertRaisesRegex(RuntimeError, 'missing or empty: main.js'):
                    LAB.restore_plugin(Path(directory), backup)
                adb.assert_not_called()

    def test_restore_refuses_a_backup_with_a_changed_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            backup = self.write_backup(directory)
            (backup / 'styles.css').write_text('changed')
            with patch.object(LAB, 'adb') as adb:
                with self.assertRaisesRegex(RuntimeError, 'does not match its checksum: styles.css'):
                    LAB.restore_plugin(Path(directory), backup)
                adb.assert_not_called()
            (backup / 'backup.json').unlink()
            with self.assertRaisesRegex(RuntimeError, 'no checksum manifest'):
                LAB.restore_plugin(Path(directory), backup)

    def test_restore_pushes_a_verified_backup(self):
        with tempfile.TemporaryDirectory() as directory:
            backup = self.write_backup(directory)
            with patch.object(LAB, 'push_verified', side_effect=lambda files, remote: {Path(f).name: LAB.sha256(f) for f in files}) as push:
                LAB.restore_plugin(Path(directory), backup)
            self.assertEqual(push.call_args.args[1], LAB.PLUGIN)
            self.assertTrue((Path(directory) / 'plugin-restore.json').exists())

    def test_backup_refuses_an_empty_installed_runtime(self):
        with tempfile.TemporaryDirectory() as directory:
            backup = Path(directory) / 'backup'
            def adb(*args, **kwargs):
                if args[0] == 'pull':
                    Path(args[2]).write_text('')
                return types.SimpleNamespace(stdout='')
            with patch.object(LAB, 'adb', side_effect=adb):
                with self.assertRaisesRegex(RuntimeError, 'runtime file is empty: main.js'):
                    LAB.backup_plugin(Path(directory), backup)
            self.assertFalse((backup / 'backup.json').exists())

    def test_restart_keeps_a_young_session_and_recycles_an_old_one(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory, LAB.time.time() - 60)
            with patch.object(LAB, 'device_online', return_value=True), patch.object(LAB, 'stop') as stop, patch.object(LAB, 'start') as start:
                self.assertFalse(LAB.restart(root, LAB.RESTART_MINUTES)['restarted'])
                stop.assert_not_called()
                start.assert_not_called()
            self.lab_root(directory, LAB.time.time() - (LAB.RESTART_MINUTES + 1) * 60)
            order = []
            with patch.object(LAB, 'adb_running', side_effect=[True, False]), patch.object(LAB, 'stop', side_effect=lambda e: order.append('stop')), \
                    patch.object(LAB, 'start', side_effect=lambda e: order.append('start')), patch.object(LAB, 'wait_boot', side_effect=lambda: order.append('boot')):
                self.assertTrue(LAB.restart(root, LAB.RESTART_MINUTES)['restarted'])
            self.assertEqual(order, ['stop', 'start', 'boot'])

    def test_stop_keeps_an_unflushed_guest_running(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            calls = []
            def adb(*args, **kwargs):
                calls.append(list(args))
                if list(args) == ['shell', 'sync']:
                    raise LAB.subprocess.TimeoutExpired('sync', 120)
            with patch.object(LAB, 'run', side_effect=self.fake_run(calls)), patch.object(LAB, 'adb_running', return_value=True), \
                    patch.object(LAB, 'adb', side_effect=adb), patch.object(LAB, 'session_memory', return_value=None), \
                    patch.object(LAB, 'wait_exit', return_value=False):
                with self.assertRaisesRegex(RuntimeError, 'neither flushed nor powered off'):
                    LAB.stop(root)
            self.assertNotIn(['emu', 'kill'], calls)
            self.assertFalse(any(call[0] == 'run' and 'release' in call[1] for call in calls if isinstance(call, tuple)))
            self.assertTrue((root / 'emulator-session.json').exists())
            self.assertFalse(json.loads((root / 'stop.json').read_text())['released'])

    def test_backup_never_pulls_over_an_older_runtime_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            backup = Path(directory) / 'runtime-backup'
            backup.mkdir()
            (backup / 'main.js').write_text('only good copy')
            with patch.object(LAB, 'adb') as adb:
                with self.assertRaisesRegex(RuntimeError, 'not empty'):
                    LAB.backup_plugin(Path(directory), backup)
                adb.assert_not_called()
            self.assertEqual((backup / 'main.js').read_text(), 'only good copy')

    def test_stop_never_drops_the_receipt_of_a_running_session(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            with patch.object(LAB, 'run', side_effect=self.fake_run([], states=['active'], release_error='This turn does not own the resource')), patch.object(LAB, 'adb_running', return_value=False), \
                    patch.object(LAB, 'session_memory', return_value=None), patch.object(LAB.time, 'sleep'), \
                    patch.object(LAB.time, 'monotonic', side_effect=[0, 0, 100]):
                with self.assertRaises(LAB.subprocess.CalledProcessError):
                    LAB.stop(root)
            self.assertTrue((root / 'emulator-session.json').exists())

    def test_stop_waits_for_a_closing_session_of_an_earlier_turn(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            with patch.object(LAB, 'run', side_effect=self.fake_run([], states=['active', 'deactivating', 'inactive'], release_error='This turn does not own the resource')), patch.object(LAB, 'adb_running', return_value=False), \
                    patch.object(LAB, 'session_memory', return_value=None), patch.object(LAB.time, 'sleep'):
                LAB.stop(root)
            self.assertFalse((root / 'emulator-session.json').exists())
            self.assertFalse((root / 'adb-session.json').exists())
            self.assertIn('not released by this turn', (root / 'stop-session.txt').read_text())

    def test_stop_keeps_the_receipt_when_its_own_release_fails(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            with patch.object(LAB, 'run', side_effect=self.fake_run([], release_error='[Errno 28] No space left on device')), patch.object(LAB, 'adb_running', return_value=False), \
                    patch.object(LAB, 'session_memory', return_value=None):
                with self.assertRaises(LAB.subprocess.CalledProcessError):
                    LAB.stop(root)
            self.assertTrue((root / 'emulator-session.json').exists())

    def test_a_fresh_start_ignores_a_damaged_old_receipt(self):
        with self.installed_lab() as root:
            (root / 'emulator-session.json').write_text('{"id": "old", "un')
            def run(args, **kwargs):
                return types.SimpleNamespace(stdout=json.dumps({'id': 'new', 'unit': 'unit', 'reused': False}), stderr='')
            with patch.object(LAB, 'run', side_effect=run), contextlib.redirect_stdout(io.StringIO()):
                LAB.start(root)
            self.assertEqual(json.loads((root / 'emulator-session.json').read_text())['id'], 'new')

    def test_released_receipts_are_removed(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory)
            calls = []
            with patch.object(LAB, 'run', side_effect=self.fake_run(calls)), patch.object(LAB, 'adb_running', return_value=False), \
                    patch.object(LAB, 'session_memory', return_value=None):
                LAB.stop(root)
            self.assertEqual([call[1][-1] for call in calls if 'release' in call[1]], ['emu', 'adb'])
            self.assertFalse((root / 'emulator-session.json').exists())

    def test_restart_stops_a_dead_emulator_but_never_starts_over_a_running_adb_server(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(LAB, 'ROOT', Path(directory)):
            root = self.lab_root(directory, LAB.time.time() - 60)
            with patch.object(LAB, 'adb_running', return_value=True), patch.object(LAB, 'adb_devices', return_value='List of devices attached\n'), \
                    patch.object(LAB, 'stop') as stop, patch.object(LAB, 'start') as start, patch.object(LAB.time, 'monotonic', side_effect=[0, 100]):
                with self.assertRaisesRegex(RuntimeError, 'ADB server did not close'):
                    LAB.restart(root, LAB.RESTART_MINUTES)
            stop.assert_called_once()
            start.assert_not_called()

    def test_a_reused_start_keeps_the_original_session_age(self):
        with self.installed_lab() as root:
            original = {'id': 'emu', 'unit': 'unit', 'startedAt': 123, 'memory': '2300M'}
            (root / 'emulator-session.json').write_text(json.dumps(original))
            def run(args, **kwargs):
                return types.SimpleNamespace(stdout=json.dumps({'id': 'emu', 'unit': 'unit', 'reused': True}), stderr='')
            with patch.object(LAB, 'run', side_effect=run), contextlib.redirect_stdout(io.StringIO()):
                result = LAB.start(root)
            self.assertEqual(json.loads((root / 'emulator-session.json').read_text()), original)
            self.assertEqual(result['memory'], '2300M')

    def test_evidence_under_the_linked_store_is_accepted(self):
        with tempfile.TemporaryDirectory() as directory:
            store = Path(directory) / 'store'
            store.mkdir()
            link = Path(directory) / 'link'
            link.symlink_to(store)
            real = LAB.Path
            def fake(value, *rest):
                return link if str(value) == '/srv/t3-evidence' else real(value, *rest)
            argv = ['lab', 'status', '--evidence', str(link / 'run')]
            with patch.object(LAB.sys, 'argv', argv), patch.object(LAB, 'Path', side_effect=fake), \
                    patch.object(LAB, 'ROOT', Path(directory) / 'root'), patch.object(LAB, 'status', return_value={}), \
                    contextlib.redirect_stdout(io.StringIO()):
                LAB.main()
            self.assertTrue((store / 'run').is_dir())

if __name__ == '__main__':
    unittest.main()
