# Version policy

Published versions use plain **`0.MINOR.PATCH`** numbering starting at **`0.1.0`**
(graduated from the `0.0.BUILD` alpha series `0.0.377`–`0.0.477`) in the Obsidian
manifest, package files, compatibility map, and matching release tag. The GitHub
title is **t3-obsidian VERSION**, without a development-stage label. The Obsidian
display name stays **T3 Code**.

Keep all version files aligned for a release and preserve every published version.
Do not renumber published versions or let older legacy `1.x`/`2.x` entries in
`versions.json` replace the `0.x` sequence. `scripts/release_policy.py` enforces
the version sequence for the release workflow: default releases increment the patch
number (`0.1.0`, `0.1.1`, …), and choosing `bump=minor` starts the next minor
series (`0.2.0`, …). Graduating to `1.0.0`+ requires explicit user direction.

Do not change the version on a development branch. A test build can add a feature
label to the current number, but keep the label out of tracked metadata. GitHub
assigns the next number when a release is started, not when a PR is merged. See
[Publish a release](review-and-release.md#publish-a-release).
