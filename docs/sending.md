# Sending from a note

**Send to agent** sends the note or selection at once, to the note's previous thread
or, without one, to a new thread in its linked project or No project. Control, or
**choose destination**, opens a small panel with the project and thread. **Ask
agent…** and the floating icon open the composer.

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

- Leave the question empty to send the note or selection. Type a question to ask
  about it.
- The thread button starts at the previous thread of the note, or at New thread. A
  selected thread changes the destination; it does not send. In 1:1 mode, the linked
  thread is fixed.
- The switch chooses between **Editor stream**, which adds a reply block, and
  **Inline agent**, which types Markdown at the caret or replaces the selection.
  Inline agent stays open and shows the activity. It stops when the editor text
  changes in another way.
- The model button shows the models and options of the selected machine. A choice
  applies to this send. **Use destination default** resets it. The permissions of the
  destination do not change.

Enter sends and Shift+Enter adds a line. The draft stays after a failed send and
when a picker closes. A change of the project clears the thread, the model and the
file and skill references. With multiple machines, the project row lists **No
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

**Several threads…** in the menu of the thread button sends one prompt to more than
one thread. The list has the threads of all projects and machines, with the previous
threads of the note first, and **New thread** for the project of the composer. A
click or Enter selects a thread and keeps the list open; Ctrl/Cmd+Enter or **Use N
threads** closes it. 1:1 mode does not offer the list.

- The sends run one after the other in list order, as normal sends with their own
  request and reply block. Stop, steering and recovery work for each reply.
- A message that carries the note has its text from before the first send, so a reply
  never enters the message of a later thread. As in a normal send, a selection sends
  only the selected text, and a thread that is running gets no note file. Selected text
  stays in the note.
- The reply blocks have the order of the list. A saved reply has no markers, so the
  next block goes below the newest reply while that has its block, or else above the
  text that was below the replies. If that text changed, it goes below an earlier reply
  that still has its block, or to the end of the note. If there was no text below the
  replies, it goes to the end of the note.
- Each thread keeps its model, permissions and mode; a new thread uses the defaults
  of its project. The model button, Inline agent, and the `@`, `$` and `/`
  suggestions are off, because they belong to one thread. A `/` command and a reference
  that are already in the prompt are sent as ordinary text.
- Keep the note open in its tab until all sends end. The remaining sends fail if
  another note replaces it.
- A failed send does not stop the others. The composer opens again with the prompt
  and only the failed threads. The replies of the next send go below the first ones. The
  same prompt has the same note text again. A changed prompt, or one that no thread got,
  has the current note. A thread without a delivery receipt is named in the notice but
  not selected again, because the message can be there.
- The selection is for one send. The next normal send continues the first thread that
  received the prompt.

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
continues when Obsidian opens again. A send that needs more time, or that starts
without a network connection, can still fail. If iOS refuses the sound, the send
works without the extra time.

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
