# Development

## Repository layout

- `src/app/`: plugin entry point, commands, diagnostics, updates, and lifecycle.
- `src/agents/`: setup of the bundled agent skill and MCP server on T3 machines.
- `src/connection/`: T3 connections, authentication, network, and protocol adapters.
- `src/conversations/`: chat, threads, imports, and inline conversation state.
- `src/interaction/`: agent questions and approvals.
- `src/notes/`: note commands, checked note edits, note inbox, images, and Smart Send.
- `src/projects/`: folder links, project files, language views, and worktrees.
- `src/responses/`: streaming, presentation, delivery, recovery, and result views.
- `src/shared/`: small helpers without feature state.
- `src/storage/`: private storage and device/synced state.
- `src/ui/`: shared activity effects.
- `agent/` and `skills/`: the MCP server and the agent skill that the plugin bundles.
- `tests/`: automated regression checks and fixtures.
- `scripts/`: build, validation, and release tools.
- `docs/`: design notes, reference material, and product screenshots.

`manifest.json`, `versions.json`, and `styles.css` stay at the repository root.
The build bundles `src/app/main.ts` into `dist/main.js`; source folders are not
copied into an installed plugin.

## Commands

Install the locked dependencies with `npm ci`. Use `npm run test:plan` to inspect
the affected checks, then `npm test` to build and run them. `npm run build`
creates the standalone plugin bundle. Generated files and local evidence are
excluded from Git.

The installed plugin needs `main.js`, `manifest.json`, and `styles.css` in the
`t-three-code` plugin folder. Its manifest display name is **T3 Code**. GitHub
releases use **t3-obsidian VERSION**; the release title does not set the
Obsidian display name.

[AGENTS.md](../AGENTS.md) holds the working rules for a change.
[Review and release checks](review-and-release.md) describes the checks, the pull
request and the release.

## Design notes

Read the note of a subject before you change it.

- Connections: [orchestration protocol](orchestrator-v2.md), [sign-in recovery](sign-in-recovery.md),
  [threads without a project](no-project-routing.md)
- Sending: [send and composer](sending.md), [Smart Send](smart-send.md),
  [worktrees](worktrees.md)
- Running responses: [timeline](response-timeline.md), [controls](response-controls.md),
  [questions](questions.md), [subagents](subagents.md),
  [continuation after an error](automatic-error-continuation.md),
  [feeds and connections](stream-freshness-recovery.md)
- Results: [records and final saves](response-saves.md), [HTML](html-results.md),
  [images](streaming-images.md), [unread glow](completion-glow.md)
- Editor: [performance](editor-performance.md), [activity shine](activity-shine.md)
- Project files: [Codebase bridge](codebase-bridge.md), [language views](language-views.md)
- Agents: [setup, vault folders and checked edits](checked-note-edits.md),
  [bundled skill](../skills/obsidian-t3/SKILL.md)
- Diagnostics: [log files](stream-memory-diagnostics.md), [Android test device](android-lab.md)
- Maintenance: [local setup](maintainer-setup.md), [versions](versioning.md),
  [bundled dependency licenses](../THIRD_PARTY_NOTICES.md)
