# Project files in Obsidian

The Codebase bridge opens project files of the T3 machines in native Obsidian
views. The files stay in the project workspace, outside the vault. T3 is unchanged.
MarkdownView, the image viewer and the PDF viewer work on virtual `TFile` objects.

## Storage boundary

`codebase-core.ts` defines workspace identities, path checks and the save state.
`codebase-transport.ts` lists folders, searches, reads and writes text, and gets
signed preview URLs through authenticated T3 RPCs. Each machine has one shared
connection with bounded waits. `codebase-native.ts` owns the virtual files. It wraps
file lookup, file read and write, resource lookup, link lookup and link opening. These
hooks are internal to Obsidian: after an Obsidian update, check opening, autosave,
images and PDFs in the native views. The physical root, the file map, the adapter
listing and the vault enumeration stay unchanged, and no global create or modify event
is sent. Sync and other plugins see only the physical vault files.

A project or thread read checks the workspace against a catalog that is at most 15
seconds old; a write checks a fresh one. A moved or missing workspace fails and
never opens a different file. A thread workspace wins over the project root for
files in it, also for No project conversations. Folder links organize the view and
narrow basename choices; they are not file permissions.

`data.json` holds only identities, references and choices. Drafts stay in device
storage. Signed URLs exist only in the rendered DOM and in memory. Saved
`vaultAliases` metadata from older releases still resolves links to archived
`T3 Code Attachments` files.

## Editing and saving

Text and code files use the [language views](language-views.md). Images and PDFs use
the native viewers. There is no custom viewer for other formats. A change of a
binary file, a rename and a deletion fail without an effect.

A save compares the loaded base with a fresh remote read, writes once and reads the
file back. An uncertain write is never repeated by itself. T3 has no atomic
compare-and-swap, so an external writer can still win a race between the checks.
Text that is not byte-exact UTF-8, and truncated reads, are refused. That includes
files above T3's text limit.

Failed or conflicting edits stay on the device. **Review unsaved project edit**
compares them, copies them or saves them. A restored draft never overwrites the
remote file by itself. An unchanged editor does not read, write or replace a draft.
The save base includes the full virtual file identity, so a reused tab cannot carry
the base of the previous file.

While a T3 response streams into a project file, the bridge compares the canonical
saved text from `native-document-state.ts`, not the text in the editor. The editor
shows response bodies and compact tool rows that are not saved; they would become
false drafts and block refreshes. A checked final save moves the base of the pane
forward, also without a native autosave.

## Links

Notes keep their original links. In a vault note, a wiki link uses Obsidian's own
resolution, including missing-note creation, and never searches projects. A
project reference resolves absolute workspace paths, `file:` URLs, `sandbox:` paths
and Obsidian's form without the first slash before the vault lookup, so a physical
copy cannot capture an exact project path. A path must be inside an authenticated
workspace at a folder boundary; traversal is refused. An unavailable project file
fails to open and never creates a vault note.

The recorded choice, the linked project and the machine of the source note select the
workspace, then the longest matching root wins. Main workspaces and worktrees have
separate identities. For a basename, the nearest linked project wins. Several
matches open a chooser, and the choice is kept for that note and link name. Relative
links in a project file start at the folder of that file on the same machine.
Headings, PDF pages, lines and columns use the native view state. In Live Preview, a
click opens a rendered link; under the caret and in Source mode, a plain click edits
and the primary modifier opens.

An absolute path outside every project uses its parent folder as the workspace; no
link or registration is needed. A response link uses the machine that sent it. A
disconnected machine never falls back to another one, also after a restart, and a
path without a machine asks when several are connected.

Image paths are decoded from desktop `app://` and mobile native-file URLs in Reading
view and Live Preview. A copied image stays hidden until its remote target is
available or chosen. A late result cannot change a reused image element.

## Codebase view

The left sidebar tab lists each linked project once and reads folders when they are
expanded. Projects with the same title show a short workspace hint. **Insert link**
in the file menu adds a link with the project path to the open note. Folder names,
worktree names and the expansion state are kept on the device, appear before network
work and stay during errors. Clean file text is cached in memory for 15 seconds only.

Open clean files refresh every 15 seconds; expanded folders and project locations
about every 30 seconds. At most four folder requests run at once. Project locations
come from T3's recent threads. The full list, with the worktrees of idle subagents
and older settled threads, is read every five minutes, after a pause of more than 75
seconds and with **Refresh folders**. The worktree of a subagent that started and
stopped between two reads appears with the next full list, and the worktree of an
archived thread can stay until then. File access checks that exact thread.

A project root has **Rename project…** and **Delete project…**. Rename changes the
T3 title and the titles of matching folder links. Delete asks first, names the
workspace, removes the project and its threads from T3 and removes the matching
folder links; the folder and the vault notes stay. Both check a fresh catalog, send
once and confirm with another fresh catalog. Worktrees, nested folders and the
project of the vault itself do not have these actions.
