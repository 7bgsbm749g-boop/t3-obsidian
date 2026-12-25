#!/usr/bin/env python3
"""Private SSH transport for Obsidian client diagnostics."""
from __future__ import annotations
import base64
import json
from pathlib import Path
import subprocess
try:
    from connect_commands import send_command as connected_command
except ModuleNotFoundError:
    from scripts.connect_commands import send_command as connected_command


def unconfirmed(command: dict, error: Exception) -> dict:
    """Preserve request identity without exposing remote output or credentials."""
    return {'id': command['id'], 'ok': False, 'pending': True,
            'error': 'The remote client did not confirm this command. Reuse its request ID. ' + type(error).__name__}


def mailbox(config: dict, command: dict, *, retry: bool = False) -> dict | None:
    """Use the connected client first, then the same helper on the client's own machine."""
    connected = connected_command(config['vault'], command, timeout=5, retry=retry)
    if connected is not None:
        return connected
    if command.get('kind') not in ['client-status', 'send-failure-log']:
        raise ValueError('The remote transport accepts maintenance commands only.')
    # Pipe the program directly to Python; a PowerShell stdin bootstrap can hang.
    payload = base64.b64encode(json.dumps({'vault': config['vault'], 'command': command, 'retry': retry}).encode()).decode()
    helper = Path(__file__).with_name('connect_commands.py').read_text() + "\n_p=json.loads(base64.b64decode('" + payload + "').decode())\ntry:\n _r=send_command(_p['vault'],_p['command'],timeout=5,retry=_p['retry'])\nexcept (ValueError,OSError) as _e:\n _r=dict(id=_p['command']['id'],ok=False,error=str(_e))\nprint(json.dumps(_r))\n"
    try:
        result = subprocess.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', config['host'], 'python.exe -c "import sys;exec(sys.stdin.read())"'],
                                input=helper, capture_output=True, text=True, check=True, timeout=15)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        return unconfirmed(command, error)
    return json.loads(result.stdout.lstrip('\ufeff'))
