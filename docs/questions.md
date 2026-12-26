# Questions

## Panels and controls

Question answers and Ask/Send use `NoteTabPanel`: Obsidian controls in an overlay
on the note view that opened it, without a global backdrop. It closes on Escape
inside the panel and on a note or tab change. It restores focus, without a
scroll, only while the original view is still active. Its height fits a small
window or a virtual keyboard. Without a note view, the native modal opens.

A question refresh uses `controlOnly=true` and reads no transcript. One read per
environment and thread serves all targets, including targets added during the
read. Live response feeds pass question activities to the same controller, so
background checks do not repeat a recent live state. Stale sequences are
ignored, and all reads stop when the controller closes.

Drafts are saved on the device after 250 ms without typing, and before
submission or exit. An answer or dismissal is saved before it is sent. After an
uncertain result, a retry sends the same IDs and bytes. Only an explicit
resolution closes the panel. A question that is missing from a bounded read is
not proof of resolution. Closing the form leaves the question open; **Dismiss**
resolves an async question without an answer. A blocking question cannot be
dismissed.

Dismissed questions are hidden in the note without a parse of the Markdown,
unless the note has a question start marker. Ordinary typing only maps the
hidden ranges.

## Waiting responses

The end of a turn does not retire a response while an async question is open. Its
final text stays visible, and the header shows **Waiting for answer** without an
animation. The note anchor and the local recovery copy stay, also when the note
is closed or the app reloads. Only a verified final update without open questions
can replace the anchor with completed Markdown. A question or answer that arrives
at the write boundary rejects that save.

## Answers that continue a response

T3 sends an async answer as a user message with the ID `async-answer:<requestId>`.
It can steer the running turn or start a new one. The response follows only that
exact message:

1. The ordinary turn binding of the message is used first.
2. Without it, the answer belongs to the question's source turn if its time is
   between the request and the completion of that turn. For an old turn without a
   request time, finished prose of that turn must be before and after the answer.
3. Without this evidence, the response waits. Another latest turn is never
   sufficient.

The proven binding is saved with the question record. An accepted answer that has
no turn yet also waits. The answer intent is saved before dispatch and stays
until its response shows the exact answer turn, so a lost confirmation or a
restart neither loses the stream nor sends the answer again. The answer continues
the original response; it does not add a second stream.

If the older response is already saved as Markdown, one original binding must own
the question, and its stored body must match exactly one region of the note
outside code. That region is replaced by the original anchor. Edited, copied or
missing text is left alone, and a notice explains why the stream could not resume.

## Submitted answers

A resolved question is a closed **User input submitted** row with a short preview
and its UTC time. It opens to each original question with the full answer. It
stays in time order between the text before and after it, in all history modes.
In Collapse it is inside the fold. The question text is stored with the response
when the request arrives, because later history can be shortened. An old record
without question text shows the saved answer. Expansion needs no network request.
