# Checked agent note edits

Community-library installations include the optional agent setup under
Settings → T3 Code → Connection, below the connected computers. Connecting a
computer and agent setup are one flow: **Verify and connect**, **Refresh
connections** and **Pair and discover projects** set up agent tools after the
connection succeeds. **Set up agent tools** in the status retries. Setup uploads the reviewed stdlib-only Python
MCP server, checked transport and skill through T3's existing file APIs. It
requires Python 3.10 or later on each connected T3 machine. No repository clone, package
download, incoming endpoint, or plugin-side program execution is involved.

Setup checks every connected machine and enabled, installed agent. It
skips current setups and configures missing or outdated ones, with at most two
machines active at once. One failure does not block the other machines.
Codex uses a per-instance MCP override; Claude Code uses an extra MCP config;
Cursor loads a plugin directory; OpenCode uses an additional OPENCODE_CONFIG
layer. All share the same stdio server and skill. T3 receives a narrow
provider-instance mutation, without replacing the provider map. Explicit setup
requests settings:write and providers:manage in addition to the normal scopes.
Managed account sessions renew those permissions when needed; a restricted
manual pairing must be renewed. Background detection and automatic reconnects never change settings; only a user's connection or setup action does. The status names each computer and agent that needs attention. A computer that cannot be checked, such as an offline one, is listed without marking working setups on other computers as broken. Existing options, other instances and
credential-redaction markers are preserved. Conflicting custom MCP launch
options and changed setup receipts stop installation rather than overwrite user
configuration. Source files are checked after upload and kept under immutable
content hashes in `.t3-obsidian/agent-tools/`. A prepared receipt supports an
interrupted setup; removal restores the recorded launch arguments only while
they still match. It does not delete files a running agent may use.

The agent runtime starts the stdio server in a new session. The server supplies
the maintained skill in its initialize instructions, resource, prompt and
`instructions` tool, so no separate skill installation is needed. Setup reports
configuration separately from a verified MCP initialize handshake. Existing
agent sessions need a new session to load the tools. There is no claim of a
working runtime merely because configuration was written. Other harnesses remain visible in the status details. The collapsed
Advanced agent setup → Manual setup section provides a standard server definition for each
machine, prepared by agent setup. Remove agent tools removes only owned integration
settings; it keeps immutable tool files for existing sessions and does not
disconnect T3 accounts. Neither action uses ACP.

Agents exchange data with the running Obsidian plugin through the existing T3
Connect file APIs. The plugin makes outbound authenticated connections; it
opens no incoming command port and executes no local program. No T3 server
change, Obsidian CLI, or local-edit-plus-Sync fallback is used. Saved vault
folders are read-only.

Each connected client registers under
`.t3-obsidian/clients/VAULT_UUID/CLIENT_UUID/` in T3's No project workspace,
outside the vault. The registration identifies the environment, workspace,
vault, device, current instance and loaded version. Its capability token is
private. Registrations refresh every ten seconds and expire after thirty. Up to sixteen
configured environments have independent command channels; at most four new
channels open at once. Offline peers do not block polling of ready clients.
The agent helper selects one exact client and never broadcasts a mutation.

Requests carry a stable UUID, exact client and instance, token and expiry. A
checksum marker uploaded last binds the complete request bytes. Payloads over
24 KB use immutable checksum-addressed chunks, up to 2 MB. The host rejects
truncation, wrong identities, stale tokens and changed input. It writes a private
execution receipt before dispatch and a result before acknowledging reload.
Interrupted execution remains ambiguous; it cannot automatically dispatch again.
Explicit retries can repeat a confirmed failure only. Completed receipts remain
for 24 hours. Never reuse request IDs for new work.

The agent-side `scripts/obsidian-command.py` helper reads and writes only this
transport workspace. It removes its exact request/result files after the host's
consumption marker. Unconfirmed files remain for inspection with the same ID.
T3's current API does not provide `projects.deleteEntry`; the plugin does not
rely on that unsupported operation. Private receipt and edit indexes have
transactional count/byte limits. Pending edits and ambiguous commands survive
normal expiry and are never evicted to make room for new work.

A sent note also travels with its message as a T3 file attachment named after
the note (`src/connection/note-attachment.ts`). The upload starts when a
whole-note composer opens, to the composer's default destination, and the send
reuses it while the text is unchanged. If the send goes to another machine,
carries changed text or goes without the note, the plugin deletes the early
copy from T3 at once (`attachments.delete`). If T3 or the network refuses the
upload, or it takes more than 20 seconds, the message is sent without it. A message to a running thread does
not carry the file, because some providers restart a running turn for files. Agents read the
attached file on the T3 computer and use `read_note` only as a fallback.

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

`prepare-note-edit` captures the current canonical note through Obsidian and
returns an edit ID, original content and checksum. Active editor streams reserve the destination note for writes only. During a stream, `prepare_note_edit` returns the current note as a read-only result (`readOnly: true`, no edit ID), so an agent can read its source note while its reply streams there. Submit operations refuse the note until the stream finishes. Proposals already attached by older clients retain their checked final-save and cancellation paths.

Ordinary notes use the existing native compare-and-set write immediately.
`create-note` uses `Vault.create` and refuses an existing path. `rename-note`
checks the current checksum, refuses an existing destination and uses
`FileManager.renameFile`, preserving native link updates. Parent folders must
exist. Prepare content proposals after a planned rename. No raw vault writes
or vault-wide searches are part of these plugin operations.

Reply following, imports, response reservations, native streaming, questions,
Codebase, safe final saves and normal note Sync remain. Existing reply-following
registrations are read through T3 APIs from their prior private storage when
available, then retained in device storage. Old event notification/subscription
fields are discarded. Note/property/folder/job emissions, old attachment cleanup,
copy controls, custom link suggestions and vault-wide recovery scans are removed.
Known paths, observed renames and explicit recovery still protect active replies.
Native indexed settings require Obsidian 1.13.0; the legacy renderer is removed.

Release checks use the same connected transport for status, reload and exact
loaded-client proof. The external maintainer helper retains the old maintenance
endpoint solely to reload an older installed client during upgrade. It cannot
send notes or apply edits through that old endpoint. The laptop helper tries its
connected registration on the release machine, then its existing private remote
helper route; note Sync is not used as a command queue.

A conflicting proposal can be withdrawn with `cancel-note-edit --edit-id EDIT_ID
--hash CURRENT_HASH`. Read `note-edit-status` first to obtain the current note
checksum. This removes only the pending proposal; it does not undo saved text.
To save a retained frozen reply, use `response-recovery-info --binding-id ID`,
then `retry-response-save --binding-id ID --hash CURRENT_HASH`. The same checked
writer runs again without sending input or another remote Stop. Conflicting
text must be reviewed; these commands never force an overwrite.

If another device saved the reply while a local checked write was refused, the
local lifecycle can confirm the existing save without replacing note text. It
requires the exact binding completion receipt and its checksum-verified retained
output, present once in the same destination with no reply anchor. A missing
anchor or a completion hint alone is insufficient. Pending checked note
proposals are excluded because an output receipt does not prove their edits
were saved. Compatible surrounding user edits and durable frozen replies remain
available. Reviewed recovery uses the current note checksum and the same proof.
