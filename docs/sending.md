# Sending from a note

**Send to agent** sends the note or selection at once, to the note's previous thread
or, without one, to a new thread in its linked project or No project. Control, or
**choose destination**, opens a small panel with the project and thread. **Ask
agent…** and the speech bubble open the composer.

On iPhone with Obsidian 1.16 or later and the native interface on, T3 Code
adds **Ask agent…** to the navigation bar once. With the default layout, it
appears after Search. Tap it to open or close the composer in a note. To move,
remove, or restore the button, use **Settings → Interface → Navigation**.
On narrow screens, check **…** for buttons that do not fit. The keyboard
replaces this bar while editing. You can also add **Ask agent…** to the
**Editor toolbar**. Where the navigation setting is unavailable, T3 Code
keeps the floating button.

The **T3 Code** row of the command palette and the **Send or ask…** hotkey open the
composer with the note or selection as context. With [Smart Send](smart-send.md) on,
they send at once instead, like **Send to agent**. Text typed in the palette is a
question and is sent at once in both cases.

The reply streams into the note: below a sent selection, otherwise at the captured
cursor position or after its paragraph. Only the composer offers another mode.

## Composer

The composer captures the note or selection as context. For a whole note in Editor
stream mode, click the note chip at the top of the composer to insert the note
contents as editable prompt text instead of attaching the file, and click **Send note
as attachment** to switch back while keeping your draft. If you edited the inserted
note text, switching back to attachment mode keeps your edited text in the composer
with a notice. While note contents are inserted, a leading `/command` is sent as
text (and edited leading-slash text keeps its `Note contents:` label when leaving
inline mode); click **Send note as attachment**, and remove the `Note contents:`
label if it appears, to run a command.

- Type a message to send it with the note or selection. Without a message, Send stays
  disabled; insert the note contents with the note chip, or use **Send to agent**.
- The thread button starts at the previous thread of the note, or at New thread. A
  selected thread changes the destination; it does not send. In 1:1 mode, the linked
  thread is fixed.
- For a new thread in a Git repository, the workspace button chooses where the thread
  works: **Current checkout** is the project folder, **New worktree** is a new copy of
  the repository with its own branch. It starts at the default of T3: the setting of the
  project or the machine, then the `t3.json` of the repository. The composer reads
  this default when it opens a tab. A thread that exists keeps its workspace. There is no
  button for a folder that is not a Git repository itself, for **No project** and **New
  project**, and with an older T3 server. These threads use the default of T3, and so do
  the small panel of **choose destination**, the command palette and a new sidebar chat.
- The switch chooses between **Editor stream**, which adds a reply block, and
  **Inline agent**, which types Markdown at the caret or replaces the selection.
  Inline agent stays open and shows the activity. It stops when the editor text
  changes in another way.
- The model button shows the models and options of the selected machine. A choice
  applies to this send. **Use destination default** resets it. The permissions of the
  destination do not change.

Enter sends and Shift+Enter adds a line. The text stays after a failed send and when
the composer or a picker closes. A change of the project clears the thread, the model, the
workspace and the file and skill references. With multiple machines, the project row lists **No
project** and **New project** per machine without a separate popup chooser; a new
project is created when you send.

Type `@` for files of the workspace, `$` for enabled skills, and `/` for provider
commands and skills. `/model` opens the model picker; `/plan` and `/default` switch
modes when the provider supports them. Provider commands work at the start of a
message. Enter or Tab selects a suggestion and never sends it; Escape closes the
list. File and skill references travel as structured context, also on a retry. A new
project has no file search.

Codex `/feedback` needs an existing thread and uploads feedback after an explicit
send. It refuses file and skill references.

## Several threads

The plus button of the composer adds a tab. Each tab sends its own message to its own
thread. A new tab copies the open one with **New thread**; its project, workspace,
model and thread buttons change only that tab. So one send can start several threads
with other models or projects, each in its own worktree if you choose that, and can
include existing threads. Each tab has a cross; on a
phone or tablet, only the open one. With one thread left, there are no tabs. 1:1 mode has no plus button.

Each note has its own composer. Its tabs, texts and lock stay when it closes, after a
send and after a restart, on this device. It opens with all tabs in view. It moves with
a renamed note and ends with a deleted one. When another device renamed the note, it
moves only if that device did not also change the note. A composer without tabs keeps
its text and opens with the usual thread, unless you chose another project, thread,
workspace or model for a message that you did not send yet. The command palette has a text of its own.

- **Lock.** With the lock closed, all tabs have the same text. With the lock open, each
  tab has its own. Closing it gives all tabs the text of the open tab; opening it
  again returns the other texts until the shared text changes. A send from the only
  tab does not remove such a text.
- **Collapse.** The chevron folds the tabs. With the lock closed, the composer then
  writes to all threads and hides the buttons that belong to one tab. With the lock
  open, the open tab stays visible and the others become a number.
- **Names.** A tab with a new thread has the name of its model, also after the first
  send; its thread title is in the tooltip. A tab for an existing thread has the title.
  The project is added when it is not the one of the first tab. Several new threads of
  one note get the tab name in their title, unless T3 names all new threads.
- **Send.** Enter sends all tabs that have a text; the number on the button counts them.
  A tab with the thread of an earlier tab stops the send and is marked. The note or
  selection is the same for all tabs. A file or skill reference goes only to tabs of the
  project, and for a skill the provider, in which it was selected. A provider command
  runs in the tabs that have it; the others get it as text.
- **After the send.** Each tab is empty and continues its thread with the next message.
- Inline agent has one place in the note, so several threads always use Editor stream.
  Each tab shows the open [question](questions.md) of its own thread.

The sends run one after the other in tab order, as normal sends with their own request
and reply block. Stop, steering and recovery work for each reply.

- A message that carries the note has its text from before the first send, so a reply
  never enters the message of a later thread. As in a normal send, a selection sends
  only the selected text, and a thread that is running gets no note file. Selected text
  stays in the note.
- The reply blocks have the order of the tabs. A saved reply has no markers, so the
  next block goes below the newest reply while that has its block, or else above the
  text that was below the replies. If that text changed, it goes below an earlier reply
  that still has its block, or to the end of the note. If there was no text below the
  replies, it goes to the end of the note. A tab that continues a running reply keeps the
  place of that reply.
- Keep the note open in its tab until all sends end. The remaining sends fail if
  another note replaces it.
- A failed send does not stop the others. The composer opens again; each tab that
  failed has its text, a red dot and the reason. The replies of the next send go below
  the first ones. The same text has the same note again. A changed text, or a send that
  no thread got, has the current note. A thread without a delivery receipt is named in a
  notice and its tab does not keep the text, because the message can be there.
- With the lock closed, the tabs that failed share their text until it is sent. Then all
  tabs have the same text again.
- The next normal send continues the thread of the first tab that sent.
- Where only one thread is possible, as in 1:1 mode, the composer has the text of the
  open tab, but no tabs and no plus. The tabs come back with the next composer that can
  use several threads. A text that changed there replaces the text in all tabs that
  share it.
- **Ask T3 in this response** always has one thread, so the message goes only to that
  response. It has no tabs and no plus. Use **Ask agent…** for more threads. If an
  earlier message comes back while this panel is empty, the panel closes, so nothing goes
  to another thread. The next composer shows that message. This panel shows it too when
  it opens again, and Enter then sends that text to the response. In 1:1 mode, an empty
  composer for a running reply closes in the same way.

## Send feedback

A **Preparing send…** notice shows from the submission until the preparation ends,
fails or is cancelled. The pending reply box appears when the destination is known,
before the content is prepared. For a previous or running thread, it appears before
the thread check. Without the editor stream there is no box.

The box uses the normal response renderer. It lives in a CodeMirror decoration or a
temporary Reading view element, so it never enters the editor text, the saved note,
the undo history, Sync or the prompt. The real response block replaces it. A failure,
a cancellation, an empty input and an unload remove it.

## Locking the phone during a send

iOS suspends Obsidian about a second after the screen locks. On iPhone and iPad, a
send therefore plays an inaudible sound from the tap until T3 confirms the message.
WebKit asks iOS for time to finish while a page plays audio, so a send that has
started gets about 10 more seconds. The sound mixes with other audio, does not
change a recording, and stops with the send or after at most 30 seconds.

This does not let Obsidian receive the reply while the phone is locked: the reply
continues when Obsidian opens again. If iOS refuses the sound, the send works
without the extra time.

Android does not suspend Obsidian at once, but it closes its network connection
about four seconds after Obsidian leaves the screen. The sound does not change that.

## Sending again when Obsidian opens

A slow connection can need more time than the phone gives. On phones and tablets, a
send that lost its connection while Obsidian was in the background waits, and
continues when Obsidian opens again. The reply box stays in its place. After the
return, the send tries up to three more times within about seven seconds. A read or a
command that was open during the absence and still gets no data two seconds after the
return ends, and its step starts again: the phone itself could repeat it only a minute
later.

iOS can also cancel a local save that is in progress when the phone locks. The plugin
then saves the same values once more. Full storage is still reported at once.

T3 can have a message although its answer was lost. The plugin finds this out itself, so
the user does not have to check the thread. It repeats the saved commands with the same
command IDs. T3 stores a command once and answers a repeated one with its first result.
The message is therefore in the thread once, whether the first command arrived or not.

If T3 still gives no answer, the message stays saved and waits without a notice. The
plugin tries again after 1, 3, 10 and 30 seconds and then each minute while Obsidian is
open, when Obsidian opens, and when the device gets a network. This also works after the
phone closed Obsidian. A new message goes after the waiting ones, so the order stays the
same. If the composer still shows the text of a waiting message, that text is not sent
twice to the same destination.

A message waits for at most 12 hours and five starts of Obsidian. A message into a
running response that did not leave the device is not sent at a later start, because that
turn has probably ended. A message that ends in one of these ways gets the usual failed
state in its note, without a notice. The only notice is for a message that T3 refused. In
each case, the text of the message goes back into its tab, or into the composer of its
note, but never over a newer text. An inline edit does not wait, because it can only change the note while
that note stays open.

If T3 answers a send with an error, nothing is repeated, and the send fails as usual. T3
looks for a stored command first, so an error for a repeated command proves that T3 does
not have the message.
Desktops keep their connection in the background, so they do not repeat a send.

## Position of the reply

By default, a new streaming reply block is inserted at the end of the note,
regardless of the cursor position. This applies to whole-note sends, questions
asked without a selection, run imports, agent commands and other destination notes.

A reply to a selection goes below the selection. When a selection overlaps a
response, the reply goes after the complete response so existing blocks stay whole.
An explicit destination section places the reply at the end of that section. An
active streaming block can be dragged to another position between Markdown blocks.

## Sending into a running response

Before a new stream is added, every send compares the machine, project, thread and
active turn with the responses in the destination note. A match is steered in place
and keeps its streaming choice. Mirrored notes use their own matching
streams. A completed response and an explicit new thread get a new block. After a
reload, an attached response without proof of its turn must reconnect before another
send. Several matching streams ask for a choice.

When the **You** row appears, the sent text moves out of the note body in the same
editor update. Only unchanged, newly sent text is removed. A failed or unconfirmed
send, changed text, earlier context and generated replies stay. A typed question has
no text in the note to remove.
