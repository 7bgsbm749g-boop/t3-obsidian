"""Alpha version numbering policy."""
from __future__ import annotations

import re

NUMERIC_VERSION = re.compile(r'0\.0\.(0|[1-9][0-9]*)\Z')
FIRST_BUILD = 377


def require_target(version: str) -> int:
    match = NUMERIC_VERSION.fullmatch(version)
    if not match or int(match[1]) < FIRST_BUILD:
        raise ValueError('Alpha stage requires 0.0.BUILD; only the user can authorize graduation.')
    return int(match[1])


def bump(version: str) -> str:
    return f'0.0.{require_target(version) + 1}'
