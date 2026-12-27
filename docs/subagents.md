# Subagents

## A response waits for its delegated tasks

T3 can complete a parent run while its delegated tasks still work, and each
result can start another parent run. The response follows only the IDs that T3
gives: the parent run of an automatic message, the delivery message and the run
that observed a result. The newest run of a thread and an independent user prompt
never join by themselves.

A completed parent waits while app-owned children that wake it are active, while
a result is not yet delivered, acknowledged, disposed or suppressed, or while a
delivery has no started run. An open delegation record alone is not unfinished
work: T3 keeps it after all children ended. A closed record ends the delegation.
Status updates can omit the record; this never clears what was seen before.

Between parent runs, the block shows **Waiting for subagents** or the number
still running. Its anchor and subscription stay. Only the last parent result can
become the final answer.

## Rows

Subagent work and its completion notices use one compact row in notes and thread
views: provider icon, status, title, progress or result preview, time, and an
arrow when a child thread exists. Checkpoints keep only bounded display data and
at most 1,200 characters of preview, never a full prompt or report. Automatic
delivery inputs are hidden only when their task IDs have rows. The rows open no
connection of their own.

A click checks the parent, the task and its run on the original T3 environment,
then opens the child read-only in the sidebar. A child on another machine opens
there. It sends no prompt and does not acknowledge a result. A row without a
child thread has no link.
