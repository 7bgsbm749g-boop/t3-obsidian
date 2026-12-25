# Alpha version policy

The project remains in **alpha**, with plain **`0.0.BUILD`** versions in the
Obsidian manifest, package files, compatibility map, and matching release tag.
The GitHub title is **t3-obsidian VERSION**, without a development-stage label.
Alpha is the development stage; do not add it to new titles, versions, or tags.
The Obsidian display name stays **T3 Code**.

Only an explicit user instruction can end alpha. A breaking change, large
feature, or high build number does not authorize graduation. Keep all version
files aligned for a release and preserve every published version. Do not renumber
published versions or let older `2.x` numbering replace the alpha sequence.
[release-policy.json](../release-policy.json) and `scripts/release_policy.py` hold
these rules for the release workflow.

Do not change the version on a development branch. A test build can add a feature
label to the current number, but keep the label out of tracked metadata. GitHub
assigns the next number after each merge. See
[automatic version assignment](review-and-release.md#automatic-post-merge-version-assignment).
