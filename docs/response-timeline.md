# Timeline of a response

Note streams and thread views use the same rows. Items sort by their time and
then by their canonical ordinal. Display rows never complete a run and never
replace the verified final answer.

## Thoughts and tools

Public reasoning summaries and tool calls share one activity batch, closed by
default. Its summary reads, for example, `Ran 2 commands · Thought (×3)`. An
open batch shows each thought and tool call at the same depth, in time order.
Tool calls are flat rows. Assistant commentary, user input, plans, notices,
compaction, HTML results and run changes end a batch. The earliest canonical
identity keeps the batch stable while summaries stream or concurrent tool
results arrive.

A thought row has a brain icon, a local time and its public summary as the
label. A short summary has no expansion control. A longer one shows its heading
or first sentence and expands to the full formatted text. Hidden reasoning is
never requested. micromark escapes literal HTML and unsafe URLs.

Each pane keeps its own choices for the batch and the nested rows. A summary
stores the exact canonical batch behind it, so expansion, offset mapping and
save protection are the same for thoughts and tools. Old saved Thought callouts
stay readable.

## Plans and tasks

A public plan-mode proposal is a Plan card with its full Markdown. A long plan
shows a preview and an expansion control. A task list is a separate **Tasks**
panel, closed by default, at its recorded position in the timeline. An update
of the same item replaces it. Its marks for pending, in progress and completed
items are read-only. They use no task-list classes or attributes, because
checkbox plugins would change them.

## Notices, errors and compaction

A provider error is a compact row with a red icon, a local time and the plain
message. If the session repeats the same error, it appears once at its original
position. A session error without an item uses the same row. Neither completes a
running turn. A context compaction is one row that changes from running to its
result, with the token counts when T3 gives them.

## History modes

- **Collapse** puts the input, the work and the commentary in one fold. Its
  first row is the quoted input. Inputs from Obsidian, T3 and agents, delegated
  results and recoveries stay in this same fold with its identity and total
  timer. Completion closes the fold and leaves the final answer outside.
- **Keep** leaves all activity in the note.
- **Remove** deletes completed activity. Proposed plans stay.

An agent input without a sender thread has the label **Agent**; a known sender
title is its label. Saved completed responses are never written again for a
change of these rules.
