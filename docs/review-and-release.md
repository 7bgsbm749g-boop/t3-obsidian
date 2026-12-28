# Review and release checks

`npm run lint` runs the full recommended official Obsidian rules, including
TypeScript checks, SDK compatibility guards, and manifest validation. Both
errors and warnings fail the command. The upstream rule source, immutable
commit, build script, license and checksum are retained in `scripts/vendor/`.

The same command checks each source file for static Node imports and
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

## Publish a release

A merge into `main` publishes nothing. Merge all PRs that belong together, then
start [Publish release](../.github/workflows/publish-release.yml) once: choose
**Run workflow** on its page under Actions, or run

```sh
gh workflow run publish-release.yml --ref main
```

The release contains everything that was merged since the last one. To see what is
waiting, compare the last release tag with `main`:
`git log --first-parent LAST_TAG..origin/main`.

The run reads the version files, the existing tags and the titles of the merged PRs.
A PR with a `feat` title raises the middle number, otherwise the last number goes up;
see the [version policy](versioning.md). The log of the run names the PRs that decided
it. `-f bump=minor` or `-f bump=patch` overrides the rule. The run writes the next unused
number to `manifest.json`, `package.json`, `package-lock.json` and `versions.json` in
one commit. It advances `main` without force, so a merge that arrives during the run
is not overwritten: the run reads `main` again and includes it. Then it tags that
commit and starts the build of the tag.

A second run does not use another number. It does nothing when no change was merged
after the published release, and it continues an interrupted release with the version
that is already on `main`. Do not change versions by hand, and do not move a tag.

The [release build](../.github/workflows/release-provenance.yml) installs
dependencies, lints, builds, attests `main.js`, `manifest.json` and `styles.css`,
then publishes a regular release titled `t3-obsidian VERSION`. Its notes are your
own text if you [wrote it](#write-the-release-notes), else a list of the merged PRs.
The tag must match the source version. Releases are published one at a time, and
existing tags and assets cannot be overwritten. A tag created with `GITHUB_TOKEN`
does not start a workflow, so the first run starts the build itself.

To retry a tagged release, dispatch the workflow at that same numeric tag, for
example `gh workflow run release-provenance.yml --ref 0.1.0` with the actual
version substituted. A dispatch at a branch fails the numeric-tag check. See the
[version policy](versioning.md).

### Write the release notes

The notes are a generated list of the merged PRs. To use your own text for the next
release, save it as a draft release before you start the run:

1. Open the [prepared form](https://github.com/7bgsbm749g-boop/t3-obsidian/releases/new?tag=next&title=Next+release&prerelease=1).
2. Write the notes. **Generate release notes** inserts the generated list as a start.
3. Choose **Save draft**, not **Publish release**: only the run adds the plugin files.

From a file, the same draft is
`gh release create next --draft --prerelease --title 'Next release' --notes-file FILE`.

The next release takes over this draft with its text unchanged, and replaces its tag
and title with the version. You can edit the draft until the build publishes it. The
run prints which notes it uses. It ignores a draft without text, and it stops before
it assigns a version if several drafts have text. If a run fails, the draft stays for
the next one.

You can also edit the notes of a published release on GitHub; no run overwrites them.
The update banner in Obsidian reads the notes when it appears, so a banner that is
already open keeps the old text.
