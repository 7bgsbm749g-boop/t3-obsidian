# Smart Send

**Settings → T3 Code → Replies → Beta → Smart Send** sends only the new content of a
note to the same thread. It is off by default: an explicit note send then sends the
full note, and the T3 Code command opens the composer instead of sending.
[Sending from a note](sending.md) describes the send itself.

## What a send contains

- An explicit selection sends its complete text every time, with or without a
  question. It does not attach the rest of the note.
- With Smart Send, a note send contains only additions, in note order. Removed text
  sends nothing. Replacement text counts as added text.
- A typed question is always sent. Without a selection, the new note text goes with
  it. A selected generated reply is quoted context.
- A send without new content and question shows **Nothing new to send.**

Other note sends attach the whole note as a T3 file (see
[Checked note edits](checked-note-edits.md#sent-note-attachment)); the agent opens it
only when it needs more than the message. Clicking the note chip in the composer
instead inserts the note contents inline as editable prompt text and sends them
without attaching the file. Selections, Inline agent edits, messages to
a running thread and provider commands do not attach it. Private tracking comments
and the marker lines of a running reply are never sent; the same text inside code is
ordinary text. A full note leaves out the running replies of the thread that receives
it, because T3 shows the sent text inside the reply that it steers.

## Coverage

Coverage is separate for each note, machine, project and thread. A new thread starts
without coverage. The request captures its text before it is sent, and only T3's
confirmation records that capture, also when the confirmation is recovered later.
Text typed during delivery is not covered.

Unchanged lines map the coverage to the current note, with common starts and ends of
changed lines. Repeated lines keep their count. Emphasis, strikethrough, quote
prefixes and callout markers are ignored in the comparison. Custom callout titles,
code, link destinations, numbers and task states are content; a changed task state
sends its complete checkbox.

Generated text is not new content. The rendered output of each completed or stopped
response is recorded before its final save, once per SHA-256, with gzip when that is
smaller. A full match excludes a saved response. For an edited one, unique parts of
the stored text or its surroundings give the range, and text that the user added
stays content. An ambiguous copy is content, because a wrong match would hide user
text. Checked agent edits and text that Inline agent types record their inserted
ranges in the same way; direct file writes have no record. An Inline agent message is
not a Smart Send: it carries the instruction and the text around the caret, and
records no coverage. Replies without a record can be recovered from T3 for known
note and thread links; only unique, complete-line matches count.

An imported run becomes the previous thread of the note. Its response and input echo
are excluded, and earlier coverage of that thread stays.

## Stored history

`data.json.smartSend` holds note identities, compressed text snapshots, confirmed
heads, retired head IDs and response records. A new snapshot retires only the heads
that it saw. A merge keeps independent confirmed heads and joins their coverage at the
next send. Retired IDs stop older settings from restoring old heads, and a
device-local copy repairs an older settings file.

A note identity follows renames, moves and deletions with a move revision, so a later
deletion of the old Sync path cannot undo a rename. If a device missed a move, one
uniquely located response record can reconnect the history. A copy whose original
still exists, and an ambiguous location, do not inherit it. A `t3-note-id` comment in
an older note is still read; new identities are only in the registry.

There is no lock across devices. Two devices can send the same text before either
receives the record of the other.

New response and edit records are kept in the device-local IndexedDB copy before the
final write and published with the completion in one settings save. After a refused
write, a later settings save publishes them.

A cache keeps up to four computed note projections within 2,000,000 characters.
Cache eviction never removes stored history.
