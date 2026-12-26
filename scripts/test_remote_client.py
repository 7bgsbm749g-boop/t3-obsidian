import subprocess
import base64
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('remote_client', Path(__file__).with_name('remote-client.py'))
remote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(remote)


class RemoteClientTransportTests(unittest.TestCase):
    def test_connected_result_returns_without_opening_ssh(self):
        answer = {'id': 'fixed', 'ok': True}
        with patch.object(remote, 'connected_command', return_value=answer), patch.object(remote.subprocess, 'run') as run:
            self.assertIs(remote.mailbox({'vault': 'synthetic'}, {'id': 'fixed', 'kind': 'client-status'}), answer)
            run.assert_not_called()

    def test_unsupported_fallback_command_is_rejected_before_ssh(self):
        with patch.object(remote, 'connected_command', return_value=None), patch.object(remote.subprocess, 'run') as run:
            with self.assertRaisesRegex(ValueError, 'maintenance commands only'):
                remote.mailbox({'vault': 'synthetic'}, {'id': 'fixed', 'kind': 'edit-note'})
            run.assert_not_called()

    def test_unconfirmed_commands_preserve_id_without_exposing_output(self):
        command = {'id': 'fixed-request', 'kind': 'client-status'}
        for failure in [subprocess.TimeoutExpired(['ssh'], 15, stderr='private-token'), subprocess.CalledProcessError(1, ['ssh'], stderr='private-token')]:
            with self.subTest(failure=failure), patch.object(remote, 'connected_command', return_value=None), patch.object(remote.subprocess, 'run', side_effect=failure):
                result = remote.mailbox({'vault': 'synthetic', 'host': 'laptop'}, command)
            self.assertEqual(result['id'], command['id'])
            self.assertFalse(result['ok'])
            self.assertTrue(result['pending'])
            self.assertIn('Reuse its request ID', result['error'])
            self.assertNotIn('private-token', str(result))

    def test_direct_python_preserves_request_identity(self):
        calls = []
        def run(argv, **kwargs):
            calls.append((argv, kwargs))
            return subprocess.CompletedProcess(argv, 0, stdout='{"ok":true,"client":{"loadedVersion":"0.0.399"}}', stderr='')
        command = {'version': 1, 'id': 'fixed-command-id', 'kind': 'client-status'}
        with patch.object(remote, 'connected_command', return_value=None), patch.object(remote.subprocess, 'run', side_effect=run):
            result = remote.mailbox({'host': 'laptop', 'vault': r'C:\Vault'}, command)
        self.assertTrue(result['ok'])
        self.assertEqual(len(calls), 1)
        self.assertIn('python.exe -c', calls[0][0][-1])
        self.assertIn('fixed-command-id', base64.b64decode(calls[0][1]['input'].split("_p=json.loads(base64.b64decode('")[1].split("'")[0]).decode())
        self.assertEqual(calls[0][1]['timeout'], 15)


if __name__ == '__main__':
    unittest.main()
