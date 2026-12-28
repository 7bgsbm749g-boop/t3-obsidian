# Checked agent note edits

## Agent setup

The optional agent setup is in Settings → T3 Code → Connection, below the connected
computers. **Verify and connect**, **Refresh connections** and **Pair and discover
projects** set up the agent tools after the connection succeeds. **Set up agent
tools** in the status tries again. Setup uploads the Python MCP server, its
transport and the skill through T3's file APIs. It needs Python 3.10 or later on
each connected T3 machine, and no repository clone, package download or incoming
port. The plugin runs no program.

Setup checks each connected machine and each enabled, installed agent, with two
machines at a time. It skips current setups and configures missing or outdated
ones. One failure does not block the others. Codex uses a per-instance MCP
override, Claude Code an extra MCP config, Cursor a plugin directory, and OpenCode
an additional `OPENCODE_CONFIG` layer. All use the same stdio server and skill. T3
receives a change of the provider instance only; other instances, existing options
and redacted credentials stay.

Setup needs `settings:write` and `providers:manage` in addition to the normal
permissions. Account sessions renew them; a restricted manual pairing must be
renewed by the user. Background checks and automatic reconnects never change
settings. The status names each computer and agent that needs attention, and lists
an offline computer without an error for the others.

A conflicting custom MCP option or a changed setup receipt stops the setup, so
user configuration is not overwritten. The uploaded files are checked and kept
under content hashes in `.t3-obsidian/agent-tools/`. Each file is stored whole,
because Python runs it as it is, and the check compares the stored file itself.
Setup replaces a file that versions 0.0.475 to 0.1.1 stored in parts. A receipt
lets an interrupted setup continue. **Remove agent tools** restores the recorded
launch arguments while they still match; it keeps the files, because a
running agent can use them.

The agent starts the stdio server in a new session. The server supplies the skill
in its initialize instructions, a resource, a prompt and the `instructions` tool,
so no separate skill installation is needed. Written configuration is reported
separately from a verified MCP handshake. **Advanced agent setup → Manual setup**
gives a standard server definition for each machine and other agents.

## Transport

Agents exchange data with the running plugin through T3's file APIs. The plugin
makes outbound authenticated connections, opens no port and runs no local program.
There is no fallback through the Obsidian CLI or through a local edit plus Sync.
Saved vault folders are read-only.

Each connected client registers under `.t3-obsidian/clients/VAULT_UUID/CLIENT_UUID/`
in T3's No project workspace, outside the vault. The registration names the
environment, workspace, vault, device, instance and loaded version, and holds a
private capability token. It is refreshed every ten seconds and expires after
thirty. Up to 16 environments have their own command channel; at most four new
channels open at once. Offline machines do not block the others. The agent helper
selects one exact client and never broadcasts a change.

A request carries a stable UUID, the exact client and instance, the token and an
expiry. A checksum marker, uploaded last, binds the complete bytes. Payloads over
24 KB use immutable chunks named by checksum, up to 2 MB. The plugin rejects
truncated or changed input, wrong identities and stale tokens. It saves a private
receipt before it executes, and the result before it marks the request as consumed.
An interrupted execution is reported as ambiguous and never runs again by itself;
an explicit retry can repeat a confirmed failure only. Completed receipts stay for
24 hours. Never reuse a request ID for new work.

`scripts/obsidian-command.py` is the agent-side helper. It uses only this transport
workspace and removes its request and result files after the consumed marker.
Unconfirmed files stay for inspection. T3's API has no `projects.deleteEntry`; the
plugin does not use one. The private indexes have count and byte limits. Pending
edits and ambiguous commands are never removed to make room for new work.

## Sent note attachment

A sent note also travels with its message as a T3 file attachment with the name of
the note (`src/connection/note-attachment.ts`). The upload starts when a whole-note
composer opens, to its default destination, and the send reuses it while the text
is unchanged. If the send goes to another machine, has changed text or goes without
the note, the early copy is deleted from T3 at once (`attachments.delete`). If the
upload is refused or takes more than 20 seconds, the message is sent without it. A
message to a running thread does not carry the file, because some providers restart
a running turn for files. Clicking the note chip in the composer switches a whole-note
send from a file attachment to editable inline prompt text and lets you switch back
while keeping your draft; any pre-uploaded copy is discarded when the inline message
is sent. Agents read the attached
file on the T3 computer and use `read_note` only as a fallback.

## Saved vault folders

`agent/vault_files.py` gives agents read-only access to vault folders that are
stored on the T3 machine. The user lists them in Agent note editing → Vault
folders. The plugin checks that a new folder exists (`filesystem.browse`) and
writes `.t3-obsidian/agent-tools/vaults.json`:

```json
{"version":1,"folders":["/home/you/vaults/Notes"]}
```

The list belongs to the machine and applies to all its agents, vaults and
devices. The server reads it for each call, so running sessions see changes. A
save applies only the lines that the user added or removed, so a change from
another device stays. Two saves in the same moment can still replace each other.
Removing the agent tools keeps the list. There is no index, background scan or
automatic folder discovery.

`list_vaults`, `search_notes`, `list_folder` and `read_note` use these folders.
They return Markdown files only, refuse paths and links that leave the vault, and
refuse hidden folders. A search stops at about 20,000 notes or 20 seconds. While it
looks for notes, a search checks this limit before each file and folder. It then reads
the shown notes again for their matching lines. It cannot stop a file call that has
already started, or the listing of one folder and its subfolders. It says
when it stopped, when it could not read a vault, folder or note, and when it skipped
a link to a place outside the searched folder. It does not download notes that a cloud drive keeps
online only; their titles still match. Before macOS 14, iCloud Drive replaces such a note with a
hidden placeholder. Searches and lists then count the note as not read and do not show its title.
An entry that gives a file error is counted as not read, and the search continues. The answer
is then marked as incomplete. The number is not exact: with one saved folder inside another
one, an entry can be counted twice.
This limits what these tools return. It is not a sandbox: an agent that has shell
access on the machine can read other files with it.

`read_note` with the path of a saved folder reads the file there and asks no device.
With a vault name or ID it asks the open app first, because the app has unsaved text.
It reads the saved folder with that name or ID when no app is connected, when several
devices match, or when the app refuses or does not answer within 12 seconds. `source`
is `live` or `saved`. A live result has the name and ID of the open vault, and a saved
result has the folder path. An exact `clientId` or `source: "live"` never falls back.
There are no filesystem writes: edits, renames and reply streaming need the running
plugin.

These tools give note paths in the form that Obsidian uses: composed accents, and normal
spaces in place of no-break spaces. They find the file on the disk from that form. The app
gets the path that the caller gave, in the same form, and never a path from the saved
folder. The app accepts only the exact letter case. If it refuses the path, the saved file
can answer, with the refusal in `notice`. `notePath` is then the path that the file system
reports, which corrects the letter case on Windows only.

### Known limit: a saved folder and an open vault

The tools never say that a saved folder and an open vault are the same vault, or that
they are different. The available data cannot show it:

- Each plugin installation makes its own vault ID unless the plugin settings are
  synced, and Obsidian Sync does not copy them by default. One vault can thus have two
  IDs, or a saved folder without an ID.
- A settings folder that was copied to another vault gives two vaults one ID.
- Two vaults can have the same name, and one vault can have another name on a phone.
- The path that a device reports is a path on that device.

So the two have separate addresses. A saved folder is found by its path, ID or folder
name. An open vault is found by the name, ID or path that its device reports. If no
device has the exact name, letter case is ignored, also for edits. An
operation that needs the app goes to exactly one matching device. Otherwise nothing is
sent, and the answer lists the open vaults so that the caller can choose. This has
these costs:

- An edit with the folder path of a search result can need one more call.
- A read by folder path can miss text that is not saved or synced yet.
- When two vaults share a name or an ID, that name or ID reaches the one that is open.
- A read by name or ID can return the file of another vault with that name or ID. The
  result shows its folder path.

## Live reads and edits

`read-note` (the `read_note` tool) returns the current note text, its checksum
and the IDs of any active replies in it. It saves nothing, so an editor stream
never blocks it. An older plugin refuses the unknown kind at validation; the MCP
server then reads through `prepare-note-edit` and says that the plugin is old.
`note-context` returns the send record, not the note. When several sends of one
note match, it returns `ok: false` with up to ten `candidates`, newest first.

`prepare-note-edit` captures the current note through Obsidian and returns an edit
ID, the original content and its checksum. A running editor stream reserves the note
for writes only: `prepare_note_edit` then returns the note as a read-only result
(`readOnly: true`, no edit ID), and a submit is refused until the stream ends.
Proposals that older clients attached keep their checked save and cancellation.

An ordinary note is written at once with a compare-and-set. `create-note` uses
`Vault.create` and refuses an existing path. `rename-note` checks the current
checksum, refuses an existing destination and uses `FileManager.renameFile`, which
keeps links up to date. Parent folders must exist. Prepare content edits after a
planned rename. These operations do no raw file writes and no search of the vault.

`cancel-note-edit --edit-id EDIT_ID --hash CURRENT_HASH` withdraws a conflicting
proposal; read `note-edit-status` first for the checksum. It does not undo saved
text. To save a kept frozen reply, use `response-recovery-info --binding-id ID` and
then `retry-response-save --binding-id ID --hash CURRENT_HASH`. This runs the same
checked writer again, without input and without another Stop. Conflicting text needs
a review; no command forces an overwrite.

If another device saved the reply while a local checked write was refused, the
plugin can confirm that save without a change of the note. It needs the exact
completion receipt and its checksum-verified output, present once in the same note
without a reply anchor. A missing anchor alone is not sufficient. Pending note
proposals are excluded, because an output receipt does not prove their edits.
