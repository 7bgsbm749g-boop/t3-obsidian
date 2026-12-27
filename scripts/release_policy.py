"""Version numbering policy for 0.MINOR.PATCH releases."""
from __future__ import annotations

import re

NUMERIC_VERSION = re.compile(r'0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z')
FIRST_ALPHA_BUILD = 377
GRADUATED_VERSION = (0, 1, 0)


def version_key(version: str) -> tuple[int, int, int]:
    match = NUMERIC_VERSION.fullmatch(version)
    if not match:
        raise ValueError('Releases use plain numeric 0.MINOR.PATCH versions (starting at 0.1.0; historical 0.0.377+ retained).')
    minor, patch = int(match[1]), int(match[2])
    if minor == 0 and patch < FIRST_ALPHA_BUILD:
        raise ValueError('Releases use plain numeric 0.MINOR.PATCH versions (starting at 0.1.0; historical 0.0.377+ retained).')
    return (0, minor, patch)


def require_target(version: str) -> tuple[int, int, int]:
    return version_key(version)


def bump(version: str, part: str = 'patch') -> str:
    major, minor, patch = require_target(version)
    if part not in ('patch', 'minor'):
        raise ValueError('Release bump must be "patch" or "minor".')
    if (major, minor, patch) < GRADUATED_VERSION:
        return '0.1.0'
    if part == 'minor':
        return f'{major}.{minor + 1}.0'
    return f'{major}.{minor}.{patch + 1}'
