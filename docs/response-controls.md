# Controls of a running response

These controls belong to one response in one note pane. They never write to the
note, except a move of the response anchor and the removal of saved history.

## Follow response

The expanded running response block shows a double-down-arrow button at its
bottom right in Live Preview and Reading view. It shares the last activity line,
where horizontal space is reserved for it. Source mode has no button.

Follow starts off for each note in a pane. Only a trusted click, Enter or Space
on the button starts it, for that exact active fold. Text clicks, synthetic
clicks, the cursor position and stream updates never start it.

- When the bottom of the block is visible, the viewport stays in place until the
  block grows past the visible lower edge. Follow then scrolls down only enough
  to keep the bottom visible, with an 8 px inset. Smaller output or a larger
  viewport never moves the reader up.
- When the bottom is below the visible edge at the start, a 420 ms trip brings
  it into view. The target is measured again in each frame.
- The target is the rendered callout in the pane's own scroller. A status bar
  that overlaps the block is excluded. A missing native widget never supplies a
  target from its estimated source height; Follow waits for the rendered box.
- Reduced-motion clients make the correction at once, without the animation.
- While the height guard is active during a stream redraw, Follow records its
  current scroll position as a floor and restores it if a transient redraw or
  browser scroll event pulls the viewport upward. Manual scroll input still
  stops Follow immediately, and releasing or clearing the guard clears that
  anchor.

Vertical wheel input, touch scrolling, pane scroll keys and the vertical
scrollbar stop Follow. A plain scroll event does not: native anchoring, content
growth and mobile viewport changes also produce it. A second press of the
button, a collapse, a mode change, completion and removal also stop Follow. A
click elsewhere, typing and text selection keep it.

A note switch, a lost connection and a sign-in requirement pause the viewport
work and keep the choice for the same response, fold and pane. The state stays
in memory and does not survive a restart.

## Height guard

Native parsing can briefly replace a large callout by a shorter height estimate.
The editor would then reach a false bottom and stay there. `ResponseHeightGuard`
holds a minimum content height through that change with a transparent sibling of
the content. It never writes a scroll position, a selection or note data. If the
native viewport becomes empty, a source reveal asks CodeMirror to render it
again, and a scoped scroll handler consumes the scroll part of that request.
That request has no expiry, because a slow render must not turn it into a real
scroll.

The guard ends when the native block and the parser are stable and any
asynchronous content inside the active fold—open tool groups, loading or
decoding images, and loading HTML embeds—has settled, holding for at most
2.5 seconds for async hydration so a stalled child cannot keep the spacer
indefinitely. While active, it disables CSS scroll anchoring on the guarded
editor scroller and content. Completion, a note or mode change, a viewport
resize, user input, folding and disposal also end it. Its checks stop after
five seconds; a later DOM change starts them again.

## Stop

A click or tap on plain content of the active response, or keyboard focus on it,
shows a square Stop button at the top right. The title, the Follow button, links,
form fields and other controls do not show it. Only the selected response in its
pane shows Stop. A click, tap or focus outside it hides the button. There is no
timeout and no saved state.

A press checks the current response identity again and uses the normal stop path
for that exact run. The visible transcript stays. Completed, stopped, saved and
ambiguous responses have no Stop button.

## Move

In Live Preview, the grip at the left of the active heading drags the whole
reply to another position in the same note. A drop inside a paragraph goes after
it, and the normal Markdown block rules apply to code, lists and other
containers. Near an editor edge, the note scrolls.

The grip exists only while the response is active. Completion, Stop, an error, a
conflict or a final save during the drag cancels the drop. Escape, loss of focus,
a note change and a drop outside the editor also cancel it.

A move changes the position of the existing response anchor. It creates no other
response and no provider request. Undo and Redo move the anchor and keep the
current response content. An old history step cannot restore a completed or
detached reply.

## Remove saved history

After the final save, the history and the answer are ordinary Markdown. The
close button replaces the native edit action only on generated `t3-progress`
callouts. It needs one unique completed or interrupted fold in the saved
document, outside the tracking markers. An interrupted history keeps its
`:active` fold identity; its generated **Interrupted** heading marks it as ended.

The button deletes only that Markdown range through a normal editor change.
Autosave, Sync, Undo and Redo work as usual. The final answer, other responses
and unsaved edits stay. Live Preview shows compact tool summaries and keeps the
full output in the view, so Undo restores it. An edit of a part of a compact
summary is rejected, because it would save a reference without its output.

## Caret protection

Live Preview exposes a native callout as editable source when the caret is in it.
One selection guard in `NativeResponseView` keeps carets out of running responses
and saved history, collapsed or expanded. A caret that moves in from one side
leaves on the other side. Each caret is checked separately, in the same editor
transaction. Browser text selection and selections of the whole note still work
for copying. The final answer and all other text stay editable, and Source mode
keeps its normal behavior.

The guard also checks the first caret after a note opens, restored carets and
editor focus. If a note holds only a saved history box, native text focus stays
outside the editor. Stream redraws bypass transaction filters to keep the undo
history, so they check their mapped selection themselves.
