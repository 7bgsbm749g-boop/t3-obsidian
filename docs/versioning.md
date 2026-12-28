# Version policy

Published versions use plain **`0.MINOR.PATCH`** numbering starting at **`0.1.0`**
(graduated from the `0.0.BUILD` alpha series `0.0.377`–`0.0.477`) in the Obsidian
manifest, package files, compatibility map, and matching release tag. The GitHub
title is **t3-obsidian VERSION**, without a development-stage label. The Obsidian
display name stays **T3 Code**.

Keep all version files aligned for a release and preserve every published version.
Do not renumber published versions or let older legacy `1.x`/`2.x` entries in
`versions.json` replace the `0.x` sequence. `scripts/release_policy.py` enforces
the version sequence for the release workflow. Graduating to `1.0.0`+ requires
explicit user direction.

The merged PRs since the last version decide which number goes up:

| Merged PRs | Number | Example |
| --- | --- | --- |
| At least one title starts with `feat:` or `feat(…):` | MINOR | `0.1.1` to `0.2.0` |
| No such title | PATCH | `0.1.1` to `0.1.2` |

So use `feat` only for something new that users can do, and `fix`, `perf` or another
type for all other changes. Correct a wrong title before the release starts, also
after the merge. `bump=minor` or `bump=patch` overrides the rule for one release.

Do not change the version on a development branch. A test build can add a feature
label to the current number, but keep the label out of tracked metadata. GitHub
assigns the next number when a release is started, not when a PR is merged. See
[Publish a release](review-and-release.md#publish-a-release).
