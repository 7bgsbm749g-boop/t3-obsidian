# Local validation setup

Contributors can build and test without access to a production vault. Development
work ends in a commit and a PR; release work stays on GitHub after review.

Machine settings are in `t3-obsidian/maintainer.json` inside the Git common
directory, shared by linked worktrees and never committed. Find it with
`git rev-parse --path-format=absolute --git-common-dir`.
`T3_OBSIDIAN_MAINTAINER_CONFIG` can select a different local JSON file.

`scripts/maintainer_config.py` reads these values:

- `evidenceRoot`: an absolute directory outside all source checkouts and synced
  vaults for check logs, behavior results and cleanup proof. When unset, it is
  `~/.local/state/t3-obsidian/evidence`. `npm test` keeps its receipts there.
- `canonicalRoot`: the main source checkout. When unset, Git supplies it.
- `developmentPlugins` and `productionPlugins`: optional plugin folders of real
  vaults. An `evidenceRoot` inside one of these vaults is refused.

`python3 scripts/maintainer_config.py --evidence-root` prints the checked directory.

Keep private operating instructions in `t3-obsidian/AGENTS.md` beside the JSON.
Read them with `python3 scripts/maintainer_config.py --instructions`. Keep
credentials out of both files, and keep private evidence and historical release
records outside GitHub.

See [Review and release checks](review-and-release.md) for validation and the
commit-and-PR flow.
