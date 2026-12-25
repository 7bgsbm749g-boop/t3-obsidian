# Review and release checks

`npm run lint` runs the full recommended official Obsidian rules, including
TypeScript checks, SDK compatibility guards, and manifest validation. Both
errors and warnings fail the command. The upstream rule source, immutable
commit, build script, license and checksum are retained in `scripts/vendor/`.

The same command checks the static entry graph for eager Node imports and
checks CSS for `:has()` selectors, partially supported layout features and
priority overrides. The production plugin does not import filesystem, process,
or HTTP-server modules, enumerate vault notes, or access the clipboard. Only
desktop hashing and timers use guarded Node imports. Agent commands and edit
proposals use T3 Connect file RPCs; private receipts and snapshots use IndexedDB.
Native indexed settings require Obsidian 1.13.0.

`npm test` runs and caches these gates before the affected tests. Cache keys
include installed dependency bytes, runtime, source and configuration. Passing
bounded test batches retain their own logs; failed batches have no success
receipt. GitHub runs release-tool regression checks on PRs and main pushes.

## Necessary capabilities and overrides

The plugin uses authenticated network requests and WebSockets for T3 and
Obsidian's APIs for requested note changes and safe final saves. It does not
start a command service on a local port. Clerk account requests use Obsidian
`requestUrl`. The T3 browser transport keeps abort, redirect rejection and
incremental body limits, which `requestUrl` does not expose. It uses the main
window's fetch explicitly. UI listeners and timers belong to their workspace
document, including popouts.

The temporary response height guard uses an invisible, noninteractive sibling
inside the native editor scroller. It extends scrollable overflow while native
widgets re-render, then removes only its own element. It does not change the
editable content's inline sizing or text layout. Verify this guard in the real
native editor after changes, including scroll position, selection, fold
rendering, resize and cleanup.

The review linter and Obsidian SDK are development dependencies. Their
transitive moderate audit notices concern the development toolchain; none of
those packages are included in the plugin bundle. Linter glob patterns come
from reviewed repository configuration, not notes or network data. Do not force
incompatible toolchain majors or change runtime dependencies to silence a
transitive notice. Reassess exposure when updating the pinned upstream checker.

## Validate before the PR

The developing agent completes the checks for its changes before opening a
ready PR. Fetch the PR target, run `npm run test:plan`, then `npm test` for the
affected checks. Both commands default to the merge-base with `origin/main`
(or local `main`); use `--base COMMIT` for another target. Run `npm run build`
for product changes and keep lint free of errors and warnings.

Complete required native behavior, integration, and Sync checks during the same
agent run. Use an isolated synthetic vault, never a real one. Test Sync changes on
two real clients of a test vault. Observe the machine's GUI rules. Retain source
hashes, behavior results and fixture cleanup proof in the external project evidence
store. A desktop result does not prove native mobile behavior; see the
[Android test device](android-lab.md). If required validation is blocked or
incomplete, report it in a draft PR.

Documentation changes need a diff and link review without local installation.
Tooling changes need their affected checks.

## Commit, push and open a PR

Review the final diff and commit all intended files. Push the task branch with
an explicit refspec and implicit tag following disabled:

```sh
git -c push.followTags=false push origin COMMIT:refs/heads/BRANCH
```

Replace `COMMIT` and `BRANCH` with the reviewed commit and task branch. Read the
shared private instructions before pushing. Open a PR against `main` (or the
specified target) and describe the problem, resulting behavior, checks and
limits. Do not merge without a user request. Do not push historical private
refs or use `--tags`, `--follow-tags`, or `--mirror`.

Personal-vault delivery runs only when the user explicitly asks to try changes.
It is not a prerequisite or side effect of a PR, merge, GitHub release or agent
test. Obsidian directory submission or review also needs separate instructions.

## Automatic post-merge version assignment

Each push to `main` and each merged PR starts
[Assign merged PR versions](../.github/workflows/pr-versions.yml). It uses standard
runners and the repository's `GITHUB_TOKEN`, and always runs the code of `main`. It
reads the numeric tags and the version claims of open PRs, and assigns an unused
number. It writes `manifest.json`, `package.json`, `package-lock.json`,
`versions.json` and the PR's receipt in `pr-versions.json` in one Git commit. It
advances main without force, so a concurrent source change cannot be overwritten. A
confirmed non-fast-forward rejection causes a fresh read and a bounded retry; an
unknown write outcome stops the run.

`pr-versions.json` is generated history. Preserve its receipts and its cutover time;
PRs that were merged before the cutover keep their versions. Each run handles all
merged PRs without a receipt in merge order, so delayed runs and missed events lose
nothing, and a rerun does not consume another number.

Before the next version, the workflow dispatches the release of the previous
completed assignment at its tag. If a tag build is already active at that commit, it
is used again. If an assignment fails, inspect the run and run `pr-versions.yml` on
`main` again. Do not bump PR branches by hand, force an uncertain write, or bypass
repository rules that block the metadata update.

## GitHub owns releases

The [release workflow](../.github/workflows/release-provenance.yml) installs
dependencies, lints, builds, attests `main.js`, `manifest.json` and `styles.css`,
then publishes a regular release titled `t3-obsidian VERSION`. The tag must match
the source version. Releases are published one at a time, and existing tags and
assets cannot be overwritten. A tag created with `GITHUB_TOKEN` does not start a push
workflow, so the assignment workflow dispatches each build itself.

To retry a tagged release, dispatch the workflow at that same numeric tag, for
example `gh workflow run release-provenance.yml --ref 0.0.BUILD` with the actual
version substituted. A dispatch at a branch fails the numeric-tag check. See the
[alpha version policy](versioning.md).
