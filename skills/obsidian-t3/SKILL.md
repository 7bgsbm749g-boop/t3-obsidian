---
name: obsidian-t3
description: "Use for requested Obsidian note edits and for keeping Obsidian replies attached across automatic continuation turns. Register future streaming before an event-driven pause. A source footer alone does not request a note edit; the current conversation reply streams automatically."
---

# Checked Obsidian note edits

Use the `t3-obsidian` MCP tools for a requested note change. `Sent from Obsidian.`,
`Vault:` and `Note:` identify the source. A source footer alone grants no editing
permission. For an ordinary answer, reply in the current conversation: the plugin
streams and saves the registered reply. Do not append another copy to the note.
Do not assume that this registration covers a later turn.

The MCP server runs on the T3 machine. The running Obsidian plugin receives its
requests through authenticated T3 Connect and uses native editing APIs. Keep
Obsidian open and connected to the machine running these tools. Mobile delivery
while the app is in the background is not guaranteed.

## Choose the exact client and note

Use the exact `vault` name or UUID from the source context. If several clients
match, call `connected_clients` and select the intended `clientId`. Never send
the same edit to multiple devices, guess another vault after a failed lookup,
or use direct filesystem edits to bypass a refusal.

## Read a note

A note sent from Obsidian usually comes with the message as an attached file
named after the note, for example
`[Attached file "Auto rotate.md" is saved at: /path/on/this/computer]`. That
file is the whole note when it was sent, already on this T3 computer. The
message itself may hold only new or selected text. When you need the note,
read that file. Do not call `read_note` for it.

Call `read_note` with the exact `notePath` only when the message has no such
attachment, when you need text that changed after the send, or before you edit
the note. Do it at the start of the turn: a phone can go offline soon after
Obsidian leaves the foreground. An editor stream never blocks a read, including
your own reply streaming into the note. A read saves nothing. A refusal or
"stream" message from an earlier turn or thread is not current: call
`read_note` again. If it says the device's plugin is too old, tell the user to
update it. The note itself is on the user's device: apart from the attached
file, never search this computer's disk for it. If the client is offline, say
so and ask the user to open Obsidian.

For a request about a sent note or its reply, call `note_context` with `notePath`
or exact `threadId`, `messageId` and `environmentId`. It returns the send record
and reply destinations, not the note text. If several sends match a note, it
returns `candidates`, newest first; choose the send of this conversation and
call again with its exact IDs. The source note and reply destination can differ.
Use the returned destination path and binding UUID; a thread ID is not a
response binding.

## Required streaming across continuation turns

When work sent from Obsidian will resume in a later turn, you MUST ensure that
the later replies stream into the same destination note(s) before yielding.
This includes waiting for desktop control, a webhook or notification, checks,
review, or another event that will resume work automatically. Setting the event
notification alone does not register the reply stream. This is part of the
existing work; do not ask the user to send the note again.

1. Call `note_context` for the exact original send. Use `context.send.threadId`,
   `projectId` and `environmentId`, and `context.destinations[].notePath`.
   The source note can differ from the reply destination. Do not guess a path.
2. Call `thread_streams` on the selected client. Reuse enabled, uncancelled
   registrations for the exact source IDs that cover these destination paths
   without removed destinations or unresolved errors. Do not create duplicates
   or replace a registration that the user deliberately paused or cancelled.
   Honor that choice and report it instead of enabling another follow.
3. For destination paths not already covered, call `stream_thread` with those
   IDs, `scope: "thread"`, the uncovered paths, `start: "future"`, and a stable
   `requestId`. Confirm success and retain its `subscriptionId` with the
   continuation context before ending the turn. It follows later replies
   without sending another prompt or importing the old conversation.
4. On the resumed turn, check that the registration still covers the intended
   note(s). If it was never created and the continuation has already started,
   use `start: "after"` with `afterMessageId: context.send.messageId` to catch
   up after the original prompt. Existing response bindings are deduplicated.
   Do not use `resume_thread_stream` for catch-up: it skips already started runs.

Use the existing `destinationSection` heading when known. Otherwise, append to
the same note through the normal stream insertion; exact placement directly
below the previous reply is not required. Do not move saved replies or edit
response boundaries to achieve adjacency.

Keep the registration across waits and client restarts; do not add an expiry.
If registration fails or the intended client is offline, retain the request ID,
report that future streaming is unconfirmed, and recheck on continuation. Never
claim the next reply is registered without a successful result. Do not change
another thread's or device's registrations. Preserve user-owned follows; use
`pause_thread_stream`, `cancel_thread_stream` or `remove_stream_destination`
only for the intended registration when that change is authorized.

## Prepare and submit

When the composer requests an Inline agent edit, put the requested Markdown inside the edit delimiters specified in the message. Obsidian applies the text at the captured caret or selection as it arrives. Keep commentary outside the delimiters.

For ordinary checked edits, call `prepare_note_edit` with the exact note path, edit the returned original, and submit the complete proposal and original checksum with `submit_note_edit`. Active editor streams reserve their destination note for writes only; `read_note` still works. If you are writing that reply, give the proposed text in your answer and finish the turn. The user can switch to Inline agent for a separate edit. Already submitted proposals from older clients can finish their checked save or be withdrawn.

Unconfirmed commands return their request UUID. Reuse the exact `requestId` and
input; do not issue the same mutation under a new UUID. Set `retry` only after a
confirmed failure and inspection. Ambiguous execution cannot automatically replay.
Keep IDs unique across different operations; completed receipts are retained
for 24 hours.

## Create, move or rename

`create_note` takes an exact new `notePath` and complete `proposed` Markdown.
The parent folders must exist. Existing destinations and response frames are
refused. `rename_note` takes the source `notePath`, new `destination`, and its
current `originalHash` from preparation. Obsidian performs the rename and native
link updates. Rename before preparing a content proposal for the new path.

For a request to settle a note, use the project's existing Settled folder and
prepend the version actually delivered to its existing title. Preserve content
and response anchors. A move does not require an unrelated content change.

## Conflicts and retained replies

`note_edit_status` returns the current note checksum. After inspecting the note,
`cancel_note_edit` with `editId` and `hash` withdraws only the pending proposal;
it does not undo saved text. `response_recovery_info` returns the current hash
for a frozen reply. After reviewing conflicts, `retry_response_save` with the
exact `bindingId` and `hash` retries its checked save without another prompt or
remote Stop. None of these commands force an overwrite.

## Other requested operations

`send_note` starts T3 work and requires an explicit request to send a note.
`attach_response` imports an existing exact thread/message without a new prompt.
Do not use either to save a normal conversation answer. Read-only `client_status`
and `response_status` check the selected client or response. `inspect_folder`,
`link_folder`, and `unlink_folder` manage an explicitly selected folder's project
routing. Linking requires verified project, connection and environment IDs.

If these MCP tools are unavailable, the plugin's Settings → Connection → Agent
tools can configure Codex or Claude Code on the selected T3 machine. A new agent
session loads the setup. Do not silently substitute the old local server,
Obsidian CLI, vault scans, or Sync as a command queue.
