# Smart Send

Smart Send replaces the former full-note/selection split. Every manual note,
selection and typed Ask uses the same confirmed source record for its note,
destination machine, project and thread. The command bar remains a direct Ask
surface. Note and editor menus also provide the bottom Ask composer.

The first Send or Ask from a note opens the destination selector. Automatic
sending is available only after T3 confirms a send from that stable note identity.
Preparation, cancellation, folder links, and imported runs do not establish that
confirmation. An imported thread can still be chosen explicitly in the selector.
Later sends use the previous thread, unless Control or Choose destination requests
the selector, or there is no new source for the previous thread. With **Always
show composer** enabled in **Replies** settings, Send and Ask open the composer
before dispatch and preselect the previous thread when one is available. Notes with no
retained confirmed-send record use the first-send selector. The native fixture
`node scripts/build-native-response-lab.mjs evidence/TASK/native --first-send`
checks cancellation, explicit thread choice, confirmed continuation, selection
Ask, and import-only history in a separate vault. It uses synthetic acceptance
and creates no external T3 threads; QLO2 delivery has separate client/Sync checks.

The `--selection-resend` native fixture sends one long selection twice, then
resends it with a question, through three real T3 deliveries in a dedicated
temporary project. It checks exact canonical messages and completed provider
responses, and deletes the temporary thread and notes. Streaming is disabled
for that fixture; regression tests cover running-response steering separately.

Automatic note context sends only additions, in current note order. Explicit
selections send their complete captured text every time, with or without a
question, even when the same thread has already received that text. Removals produce no message;
replacement text is added text with no correction/deletion labels. Preparing a
request does not confirm coverage. The immutable request captures its source
and covered character intervals before dispatch; confirmed T3 acceptance
records that exact capture, including acceptance recovered after a local error.
Typing during delivery is not included in that capture.

Unchanged lines map coverage to the current note, with common prefixes and
suffixes inside changed intervals. Repeated lines retain occurrence counts.
Comparison ignores parsed emphasis, strikethrough, quote prefixes, and callout
type/folding markers for both sent source and saved replies. New text retains
its Markdown wrappers. Custom callout titles, code, escapes, link destinations,
numbers, and task states remain meaningful; changing a task state sends its
complete checkbox marker. Existing receipts keep their original source offsets.
Editor and palette selections send all text in their requested intervals;
they bypass sent-text filtering and do not attach the rest of the note. Other note sends attach the whole note as a T3 file (see
[Checked note edits](checked-note-edits.md)); the agent opens it only when it
needs more than the message. Selections, Inline agent edits, messages to a
running thread and provider commands do not attach it. Private
tracking comments remain excluded; literal examples inside code remain text. A typed Ask without a selection uses
eligible unsent note text plus the question. The Files sidebar Send considers
the whole note regardless of editor selection. This source scope is separate
from the per-thread filter for already delivered text. New destinations
start with no coverage. Typed questions always send independently of source
coverage. An Ask about already delivered selected source includes that full selection,
without a length-limited reference. An explicitly selected generated reply remains
available as quoted Ask context, including when choosing another thread.
With no explicit selection or question, no new source for the default
destination opens the selector and hides its previous/continue action; an explicit empty submission shows the
short no-content notice.

Attaching an imported run sets that source as the note's previous thread, even
when following future runs is off. The normal Smart Send projection excludes
the imported response and input echo. Import and reimport preserve confirmed
coverage for that destination; unsent user text is still eligible. Failed
history reads or attachment registration do not change the previous thread.

Before allocating an editor stream, every Send and Ask checks the selected
machine, project, thread, and active provider turn against the responses still
attached to the destination note. A matching response is steered in place and
keeps its original streaming and formatting choices, including when the new
draft has streaming switched off. The steering transcript uses the same
prepared source text and question as the delivered message. Explicit selections
remain complete in both; cleanup ranges still include only newly delivered
ordinary source, so a repeated selection cannot remove previously sent text. Mirrored notes
reuse their own matching streams; only new destinations receive new blocks.
Completed responses and explicit new threads receive independent blocks.
Confirmed steering moves its newly sent source out of the editor as soon as
the corresponding **You** row appears in the stream box, while the response
is still running. This applies to selections and whole-note additions. Exact
source ranges use saved-note coordinates, independent of growing live output
and compact tool summaries. Previously sent context, generated replies, and
formatting-only changes are not removal candidates. Typed composer questions
have no editor source to remove.

The same native editor update displays the confirmed input and removes its
unchanged source, then requests a normal Obsidian save. Failed or unconfirmed
sends preserve their source. Changed or ambiguous anchors preserve current
text. Source receipts belong to the originating response, so mirror order
cannot move text from another destination. Receipts survive settings recovery;
repeated events and delayed saved-source restoration safely recheck the exact
anchor. Final-save cleanup remains a fallback.
After a reload, an attached response with no recovered turn proof must reconnect
before another send. Several matching streams require an explicit response
choice. This prevents an uncertain match from creating another copy.

`data.json.smartSend` holds stable note identities, compressed current source
snapshots, confirmed heads, retirement IDs, and response records. A snapshot
successor retires only the heads it observed. Merge retains independent
confirmed branches and unions their coverage on the next send. Retirement IDs
prevent stale settings from restoring superseded heads. A local replica repairs
stale whole-settings replacements. Note identities follow rename and deletion.
Thread history now uses the same stable note identity. Send and Ask recover the
identity before selecting their default conversation, including in 1:1 mode.
Once a note is linked, the plugin retains a small hidden `t3-note-id` comment at
the end of its Markdown. This identity travels with file and folder renames,
moves and offline edits, even when there is no streamed reply. It is excluded
from prompts and Smart Send coverage. Literal code examples are not identities.
Known locations need no vault scan. A missed move requires a bounded uniqueness
check; copies with an existing original get an independent identity, and several
possible moved copies block sending until their identities are separated. A
missing synced identity record also blocks automatic creation of a new thread.
Older notes can recover their existing conversation from uniquely located live
response bindings, imported-run receipts or completed progress records when the
original path is absent. Recovery preserves historical links and last-use order.
Rename records retain a separate move revision, so a receiving client's later
deletion of the old Sync path cannot overwrite the rename. If a client missed
the move, a uniquely located response binding can reconnect its confirmed
source history when the old note no longer exists. Accepted source receipts
retain these binding IDs across later sends. Older receipts can use their
deterministic source binding ID. Copies with an existing original and ambiguous
response locations do not inherit the original's coverage. Independently
discovered identities at the verified new path share coverage and saved reply
exclusions; new threads still start with no coverage.
This is not a cross-device delivery lock: simultaneous unsynced sends can both
be accepted before either device receives the other's receipt.

Completed and frozen response bodies are recorded before their checked native
write. Rendered output, including progress and input echoes, is stored once by
SHA-256; gzip is used when its base64 form is smaller than the original text.
Current source snapshots use the same encoding. Response text records add no
response markers or boundaries to Markdown. Full body matches exclude saved responses;
unique spans of the stored reply locate edited responses and retain user
additions. Substantive surrounding text can recover a changed reply edge;
blank-line separators do not establish a response boundary. Ambiguous copies
remain source rather than suppressing text without a proven location.
Active response containers and recognized generated progress callouts are also
excluded. Ordinary quotes and literal marker examples remain source.

Checked staged note edits also record their inserted and replacement ranges
before the final write. Smart Send excludes unchanged agent-written text from
those ranges for every destination, including after settings Sync, reload, and
rename. Later user additions within or outside the edited text remain source.
Deletions add no exclusion. Direct filesystem writes outside the staging
protocol have no agent provenance and remain ordinary source.

Older note replies can be recovered from canonical T3 snapshots for their known
note/thread bindings. Only complete-line, unique rendered matches are recorded;
recovery does not rewrite the note. Arbitrary unmarked or independently edited
historical prose without a verifiable source cannot be classified perfectly.

Verification covers additions and removals, selections, repeated lines, source
edits during sending, question-only sends, response edits, compression, device
branch merging, stale settings, note lifecycle, selector behavior, composer
drafts, and the actual bundled Send/Ask preparation. Release smoke evidence is
recorded through the supported QLO2 release receipt. VPS desktop results do not
establish native iPhone or Android keyboard and selection behavior.

Rename regression evidence (2026-10-20) is retained under
`/home/ubuntu/backups/send-to-t3-code/smart-send-rename-20261020`.
The desktop check sent a real bounded prompt, renamed its note locally, and
verified the next T3 message contained only its addition. A second desktop
renamed the note through official Headless Sync; the next real delivery again
contained only the addition. Configuration Sync carried the synthetic source
records separately from the note. This covers desktop file propagation and
actual plugin delivery, not desktop core Sync or native mobile behavior.

The reusable fixture is `scripts/prepare-smart-send-rename-lab.mjs EVIDENCE_DIR
SYNTHETIC_PROJECT_ID`, with the two lab desktop clients closed during setup.
It backs up their existing plugin files and enablement, installs only in those
synthetic vaults, and gives its observer a private command directory outside
Sync. Use `--restore` with the same evidence directory after deleting all
fixture notes through Obsidian, checking Sync deletion, closing the lab clients,
and deleting the bounded T3 test thread. Restore the lab's original Sync
configuration after any configuration-Sync check. Never use this fixture in
QLO2.

## Bounded preparation and publication

History remains in `data.json.smartSend` using the existing version-1 format.
No new Sync folder, file type, setting or cross-device migration is required.
A note-indexed history lookup and a bounded cache retain the exact computed
source projection for unchanged text and relevant receipts. Changes to the
current note, its response/edit records, aliases or missing-body availability
invalidate that result. The cache keeps at most four projections within a
2,000,000-character budget; large notes still use the original checked path.
Packed text has a separate bounded cache, so repeated captures need not gzip
the same source again. Full historical bodies remain available for edited
response matching; cache eviction never removes durable history or coverage.

Before final native note IO, new response and agent-edit provenance is retained
in the existing device-local IndexedDB replica. A successful completion publishes
it with the shared completion metadata in one settings save. If a final write is
refused, the existing settings check publishes retained provenance later. A
revision recorded during shared IO remains pending for a subsequent save.
Restart restores private records through the existing union merge. Relation
stores bypass the generic preference merge because their own merge protocols
already determine their result. Immutable receipt snapshots avoid serializing
large compressed strings solely to copy them.
