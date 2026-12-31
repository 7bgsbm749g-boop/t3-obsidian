# T3 Code

The **t3-obsidian** plugin brings [T3 Code](https://github.com/pingdotgg/t3code) into your Obsidian notes. Send a note or selection to an agent, ask questions in the editor, and read replies as they arrive.

The plugin appears as **T3 Code** in Obsidian. This is an independent community plugin, with support for desktop and mobile.

The plugin connects to an existing T3 Code environment on this computer or another computer through **T3 Connect (recommended)**, direct HTTPS (including Tailscale HTTPS), or an SSH tunnel set up outside Obsidian. Obsidian is a client; the plugin does not include or start a T3 server.

![An agent response inside an Obsidian note](docs/images/inline-response.png)

## Get started

You need Obsidian **1.13.0 or later** and a running T3 Code installation with Orchestrator v2.

1. Install **T3 Code** from **Settings → Community plugins → Browse**, then enable it. Manual installs are available from [GitHub releases](https://github.com/7bgsbm749g-boop/t3-obsidian/releases).
2. In T3 Code, sign in and enable **T3 Connect** on the computer you want to use.
3. Open **Settings → T3 Code → Connection** in Obsidian. Enter your T3 account email, choose **Send sign-in code**, then enter the code and choose **Verify and connect**. Your computers and projects appear automatically. Sign in on each device you use.

For a local, HTTPS/Tailscale, or existing SSH tunnel connection, choose that method under **Settings → T3 Code → Connection** and use a fresh T3 pairing link or code.

## Work from your notes

- **Send a note or selection.** Right-click a note in the file list, or a selection in the editor, and choose **Send to agent**. Choose a new conversation or continue an existing thread.
- **Open the composer.** Click the floating message icon in the editor, or run **T3 Code** from the command palette. Choose a project and thread, then enter a message. A selection supplies context. Click the note chip to insert the note contents inline as editable prompt text instead of attaching the file, and click **Send note as attachment** to switch back.
- **Ask several threads at once.** Click the plus button of the composer to add a tab. Each tab has its own project, model and thread, and all tabs send the same text; open the lock to write a different text in each tab. Each thread adds its own reply block to the note. If some sends fail, only those tabs stay, with the reason. This is not available in 1:1 mode.
- **Check thread details.** Use the square menu icon in a linked note or sidebar chat. A note shows its last used thread. Expand **Changes** for changes by file, or select a related thread to open it in the sidebar. Right-click the card to refresh it or choose which rows to show. Drag a handle or focus it and use the arrow keys to reorder rows.
- **Choose where the reply goes.** Editor stream adds a reply block to the note. Inline agent types Markdown at the caret or replaces the selection. Activity stays in the composer, where you can steer the run.
- **Send note content separately.** Enable **Settings / T3 Code / Replies / Beta / Smart Send** to send only new content to the same thread. The **T3 Code** command then sends at once. With Smart Send off, the command opens the composer, and **Send to agent** sends the full note.

![Ask an agent without leaving your note](docs/images/ask-agent.png)

## Connect notes and projects

- **Link a folder.** Right-click it, choose **Link to T3 Code**, then choose a project. Notes below it use that project when you send them.
- **Import a response.** Use **Import T3 run into this note…** from the editor menu or command palette. Choose an existing response without sending a new message. Search or cancel while earlier runs load. Hover on a run or use the arrow keys to preview its response, including HTML. Unavailable runs are hidden. Imports use standard T3 Code connections and preserve the complete saved response.
- **Catch up on responses.** After a response has streamed into a note, use **Catch up on responses** from the editor menu or command palette to import later responses from T3 Code. One thread needs one click. If several threads have streamed into the note, select which ones to catch up on. Existing responses and future stream settings stay the same.
- **Browse project files.** Run **Open Codebase view** from the command palette to work with code, Markdown, images, and supported documents.

Use **Settings → T3 Code → Replies** to adjust reply behaviour, and **Projects** to manage folder links. **Advanced** includes troubleshooting.

**Hide Obsidian threads in T3**, under **Replies**, is off by default. It tags new threads created here with `t3-obsidian` and hides them across connected T3 environments and clients. It also enables T3’s existing hidden-tag filter, including other tags already listed there. Turning it off removes only `t3-obsidian` from that filter; thread tags and other entries remain. Existing threads created outside the plugin are not tagged. New threads can appear briefly before tagging. Unavailable machines and pending tags are checked again when Obsidian reconnects or returns to the foreground.

## Note inbox

The note inbox is a standalone sidebar tab with the **T3 icon**. Drag the tab
anywhere in Obsidian's sidebars to reorder or move it independently from
**Files** and **Codebase view**, or run **Open T3 inbox** from the command
palette to open or reveal it.
The inbox includes only existing Markdown notes with a current or past T3 stream. Several streams in a note share one row;
sending a note without attaching a stream does not add it. Following a thread
alone does not add or link a note; its first attached reply does.

Notes keep their normal labels, decorations, native drag behavior (including
Alt-click and Shift-click multi-selection), and file context menus (including
Open, Rename, Make a copy, Delete, and Sync or plugin actions). Pinned notes
come first, followed by regular notes. The small **Working**, **Snoozed**, and
**Settled** shelf headers follow T3 Code's sidebar, with a trailing count and
collapse chevron.

Drag a note (or a multi-selected group) onto **Pinned** at the top or
**Settled** at the bottom of the inbox. These drop targets appear only while
dragging. Drop onto a regular note to unpin or reopen work, or drag notes out
to editors, folders, tabs, or canvases as normal Obsidian file drags. The note
context menu offers the same inbox actions, plus snooze and wake. On desktop,
hovering a note row also shows quick buttons to settle, snooze, wake, or reopen
it; on touch devices, use the long-press menu.
Running responses and notes that need input must finish before you can settle
or snooze them. New sends return settled work to the inbox; snoozed notes return
when their wake time passes. Completing a response does not settle its note by
default; when **Settle completed threads** is enabled under **Replies**, T3's
settlement of the completed thread also moves the linked idle note to
**Settled** once all of its live linked threads are settled.

Inbox choices follow stream bindings through note moves and use the existing
plugin settings sync. Settlement syncs in both directions with T3: settling a
note in Obsidian settles each attached T3 thread on its original machine, and
reopening the note reopens those threads. The row moves immediately; the saved
inbox state updates only after T3 accepts all required commands, and an
unavailable or busy thread or failed command moves the row back with a notice.
When all live linked threads of an idle note are settled in T3, the note moves
to **Settled** in Obsidian; when any live linked thread is unsettled in T3, a
settled note reopens. Threads that T3 omits from its recent list are usually
rechecked about every five minutes in bounded batches, which can take longer
when many omitted threads are due at once. Note files and their contents stay in
place. Section collapse choices stay on the current device.

## Right sidebar conversations

Use **New T3 chat in right sidebar** from a note’s file or editor menu, or
**New chat** in the sidebar, to open an independent draft. The draft shows the
**Source note** path and includes an `@` reference with its vault-relative path.
If the note has a connected T3 project, the draft starts in that project.
Otherwise, choose a connected project. If none are available, connect to T3
first. The first message carries the note's text as a file, so the agent can read
it in every project. An empty note, a note larger than 1 MB and a failed upload send
only the path, and a notice says so. If you rename or move the note before that, the
draft follows it. Remove the reference before sending to leave the note out.
Sidebar replies stay in T3 and do not create note response bindings or stream
into the note.

On desktop, select text in a note's editor (not in Reading view) or in a sidebar
reply to get T3's two actions. **Cite** puts the text into the message box of the
open sidebar chat, with the note's vault, path and line. For text in a table, the line is
the first line of the table. **Ask in side chat** opens a new side chat with the text in
its message box, and the draft of the open chat stays as it is. Nothing is sent
until you send it. The actions appear while a chat is visible in the right
sidebar; **Ask in side chat** needs a chat that has its first message, and a T3
version with side chats.

Use **T3 Code: Open thread in right sidebar…** to select a connected project
and reopen an existing thread. Choose **New thread (no note stream)** there to
start an independent chat without note context.

Use **T3 Code: Choose model** to open or close the model picker in whichever T3
composer is active (the note composer when focused, or the active sidebar chat).
To do this with a key, assign one in Obsidian's **Hotkeys** settings, for example
**Cmd+M** (**Ctrl+M** on Windows and Linux) as in T3 Code. The key acts only while
a T3 composer is active, so it keeps its usual effect while editing notes.

In the picker, **Cmd+1** to **Cmd+9** (**Ctrl+1** to **Ctrl+9** on Windows and
Linux) choose a model, **Option+1** to **Option+9** (**Alt+1** to **Alt+9** on
Windows and Linux) choose an effort and close the picker, and **Cmd+Option+1**
to **Cmd+Option+9** (**Ctrl+Alt** on Windows and Linux) switch providers
(**Cmd+Option+0** / **Ctrl+Alt+0** for favorites). Selecting a model with effort
options keeps the picker open so you can choose an effort; selecting the same
model a second time (or selecting a model with no effort options) closes it.

Use **Branch this thread** for a related question that needs a separate chat
based on the current conversation. The branch starts from the latest stable
point. **Original chat · title** identifies and opens the conversation it came
from, even after the active Obsidian note changes. **Use reply** adds the
finished reply as context for your next message in that chat. Its tooltip
explains that nothing is sent until you send a message. Both chats must be idle.
The trash control deletes the branch after confirmation.

Use **View subagent in right sidebar…**, or a child button in a sidebar thread,
to inspect a subagent that exposes a local child thread. This view is read-only;
continue or stop the work from its parent. Tasks without a child thread and
remote child tasks do not offer a local thread page.

All three pages use native Obsidian workspace tabs and theme variables. Close
the tab to stop its live reader. Closing the tab does not delete the T3
conversation, except for a side chat without any message. Turn on **Close settled
chats** under **Replies** to close a chat's tab when you settle its thread in T3. The
tabs of its side chats close too; subagent tabs follow only their own thread. Pinned tabs, running chats and chats with an unsent
message stay open, and so does a thread that was already settled when you opened it. Unloaded tabs are checked only while the setting is on and the tab is unpinned — usually within a minute on current T3 servers or about five minutes on older ones (longer with many unloaded tabs) — and already-settled unloaded tabs are not checked again until you open them, except a side chat whose original chat is still open; keeping unloaded tabs open for a held queued message requires T3 v0.1.17 or later. Saved layouts retain open targets and unsent drafts. The sidebar
shows the most recent 200 messages. Approval and question requests still use the
existing T3 controls.

Prompts appear as right-aligned bubbles;
completed work folds above the answer. The composer provides image attachments,
provider/model and reasoning options, permissions, plan mode when supported,
and file/skill/command suggestions. Enter sends, Shift+Enter inserts a new line,
and an empty composer shows Stop while a reply runs. On desktop, voice input
records until you click the microphone again, for up to 25 minutes. It then
transcribes on the connected T3 machine with its installed speech model, or else
its first configured cloud speech key (OpenAI, xAI or ElevenLabs), after asking
once before audio goes to that company. Another click stops the transcription.
Only the cross beside the microphone, or closing the chat, discards a recording.
After a failed or stopped transcription, or when the microphone disconnects, the
recording is kept: click the round arrow to transcribe it. A model that knows
several languages but cannot detect the spoken one uses the language that
Obsidian is set to, or English when it does not support that language. On mobile,
voice input is available only where the browser provides speech recognition.

## Let agents edit notes

Connecting a T3 computer in **Settings → T3 Code → Connection** also sets up its enabled, installed Codex, Claude Code, Cursor and OpenCode agents, skipping existing setups. **Verify and connect**, **Refresh connections** and **Pair and discover projects** each do this. The **Agent note editing** status on the same page names any computer or agent that still needs attention, and **Set up agent tools** retries, for example after an offline computer returns. **Advanced agent setup → Remove agent tools** removes this plugin’s setup without stopping current sessions or disconnecting T3.

A sent note also goes to T3 as a file attached to the message, so agents can read it on that computer even when your phone is offline. Without the attachment, agents read a note with `read_note`, even while a reply streams into it.

Agents can also find and read your notes while Obsidian is closed, for example when you ask “what did I write about domains?” This works when a T3 computer keeps a copy of your vault, for example with Obsidian Sync. Add the full path of that folder under **Agent note editing → Vault folders**. Agents get read-only search and note reading there; hidden folders such as `.obsidian` stay closed to these tools. All agents on that computer can use the folders, in any conversation. A saved copy can be behind recent edits on another device.

Python 3.10 or later must be available on each T3 computer. Start a new agent session after setup. The tools and editing skill are included; no repository checkout or Python packages are needed. For another MCP client or a custom configuration, open **Advanced agent setup → Manual setup** in the same section.

Agents change notes only through checked edits in the running plugin. Compatible changes merge, and conflicts are kept for review. Keep Obsidian open and connected while editing.

---

Your chosen note content and attachments go to the connected T3 computer and its configured model provider. If you add vault folders, notes that agents find or read there also go to those agents’ model providers. Optional thread hiding changes thread tags and visibility settings through T3’s authenticated API across your connected environments; it needs settings-write access. Optional agent setup writes the bundled MCP tools and changes the selected agent’s launch settings on that computer through the authenticated T3 connection, outside the vault. Obsidian does not run the helper or open an incoming command port. T3 and provider accounts or usage charges are separate from this free plugin. [Report an issue](https://github.com/7bgsbm749g-boop/t3-obsidian/issues) · [MIT license](LICENSE)

### Plugin updates

T3 Code opens a public release notification stream at `https://kiri.wtf/t3-obsidian/releases`.
It receives the current version when it connects and new versions as GitHub publishes them.
The relay and its hosting network can see the connecting IP address and connection time.
The relay application does not log connections or receive an account ID or vault information.
If the stream is unavailable, a failed connection can trigger a direct GitHub check at
most once every six hours. T3 Code checks GitHub for the
release details before showing an update. A banner at the top says **Update available for t3-obsidian (vVERSION)**,
shows the GitHub release description and change list, and offers **Update** and
**Dismiss**. Dismiss hides that release on this device; a newer release can show another banner.
Use **T3 Code: Check for plugin updates** to check immediately or show a dismissed
update again. Offline checks stay quiet.

**Update** checks the release manifest, saves open notes and response recovery
data, then calls Obsidian’s native plugin installer to download and install
T3 Code. Settings are preserved, and active streams do not need to finish. The
installed and running versions are checked after installation. Errors stay in the
banner so you can retry; if the old plugin has unloaded, a notice shows the error.
If this Obsidian version does not expose its internal installer, update through
Community plugins. Releases that need a newer Obsidian version show an instruction
to update Obsidian first.
