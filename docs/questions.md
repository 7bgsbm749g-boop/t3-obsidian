# Questions

Questions are asked and answered only in a composer. A note never has the text of an
open question: the header of its reply shows that the thread waits, with an **Answer**
button that opens the composer at the question.

## Panels and controls

Pending questions attach as a collapsible drawer docked directly above the
active composer — both the note composer (`NoteTabPanel` / `SendComposer`) and
the sidebar thread composer (`ChatComposer`). The note composer opens as an
overlay on the note view without a global backdrop, closes on Escape inside the
panel and on a note or tab change, restores focus without scrolling while the
original view is still active, and stays bounded to small panes and virtual
keyboards (falling back to Obsidian's native modal without a note view).

While a question drawer is attached, the composer's shared textarea serves as
the custom-answer input (saving any unsent composer draft until the question
finishes, and clearing the saved prompt rather than the custom answer if an
in-flight send completes). Footer actions provide an arrow to the
previous question, **Next** / **Submit**, **Dismiss** for message-mode questions, and **Stop** when a sidebar
run is active.

- **Keyboard shortcuts:** Outside editable inputs, bare digits `1`–`9` select the
  corresponding option in the visible active drawer. While the answer textarea
  is focused, `⌥1`–`⌥9` (or `⌃1`–`⌃9`) on macOS and `Alt+1`–`Alt+9` elsewhere
  select options without interfering with typing digits. `Enter` advances to the
  next question or submits when all questions are answered; `Shift+Enter`
  inserts a newline. Document shortcuts are ignored for hidden, collapsed, or
  inactive tabs and rebind automatically when a view migrates to a popout
  window.
- **Single-select auto-advance:** Picking a single-select option starts a 200 ms
  timer that advances to the next question or submits on the last/only question
  once all questions are answered. Typing a custom answer, navigating back, or
  collapsing the drawer cancels the pending timer.
- **Typing guard:** Newly arrived non-explicit questions wait before attaching
  while the composer textarea is focused and the user typed within the last
  1500 ms. They attach as soon as the input blurs, a send completes, or typing
  is idle for 1500 ms. Explicit **Answer** clicks always attach immediately.
  Enter also attaches one that waits, and the message stays in its tab.

## Questions in the note composer

The note composer shows the oldest open question of its thread. It gets them from the
live response feed and from its own read of the thread, so the note needs no reply of
that thread. T3 takes no other message for a thread that waits, so a composer that was
opened for a selection shows the question too. The plus button stays, for a message to
another thread.

With tabs, each tab has the question of its own thread:

- The tab strip stays in view. The question is inside the card of the open tab, and a tab
  with an open question has a question mark, also when the tabs are folded.
- Each question keeps its answer as a draft, and each tab keeps its message.
- **Send** goes past the tabs that wait. Their text stays, and the composer opens again at
  the first of them.
- After an answer, the next question of the same thread follows, and then the next tab
  with one. A thread that waited when the composer read it is read again before its next
  message.
- **Dismiss** is in the footer, because the close button of the composer is in the corner.

**Answer** opens the tab of the thread that asks. Without such a tab, it adds one; a
composer that was not used changes to that thread. The composer closes after the last
open question when it was opened with **Answer**. In 1:1 mode, during an Inline agent
run and for a thread that the note does not know, the composer has only that question.

A question refresh uses `controlOnly=true` and reads no transcript. One read per
environment and thread serves all targets, including targets added during the
read. Live response feeds pass question activities to the same controller, so
background checks do not repeat a recent live state. Stale sequences are
ignored, and all reads stop when the controller closes.

Drafts are saved on the device after 250 ms without typing, and before
submission or exit. An answer or dismissal is saved before it is sent. After an
uncertain result, a retry sends the same IDs and bytes. Only an explicit
resolution closes the panel. A question that is missing from a bounded read is
not proof of resolution. Closing the composer leaves the question open;
**Dismiss** resolves an async question without an answer. A blocking question
cannot be dismissed.

Versions up to 0.1.2 wrote the question into the note. Such a block is not shown. It is
removed when its question ends, without a parse of the Markdown unless the note has a
question start marker.

## Waiting responses

The header shows **Waiting for answer** without an animation when the run stops at a
question, and when a turn has ended with an async question open. An async question
during a run only adds the button. The end of a turn does not retire a response while
an async question is open. Its final text stays visible. The note anchor and the local recovery copy stay, also when the note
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
