# Worktrees

## A handoff keeps its response

A move of a T3 thread to a worktree interrupts the run and queues a continuation
in the same thread. T3 gives no parent-run field for this. The response therefore
joins the runs only when all records agree:

- The handoff tool item names the source run and the exact continuation prompt.
- One agent message has the server-reserved continuation ID, the MCP attribution
  and the same prompt SHA-256, inside the time of the tool call.

If the move ends the tool before its result is saved, the source must also be
interrupted with a known end, and the continuation must be the immediately next
run, requested between the start of the handoff and that end. A later handoff
excludes an earlier match. A failed or cancelled tool, two matches, another
message and an unrelated latest run never join.

Checkpoints keep IDs and the digest, not the prompt. A shortened read cannot
downgrade a known result, and full history can rebuild the chain after a reload.
Before an interruption is saved, fresh history is read, because the interrupt
event can arrive before the handoff result. The block shows **Moving to worktree**
while the replacement is pending. A failed handoff shows an error and keeps the
output.

Stop acts on the current linked run. It cancels a queued continuation with
`queued-run.cancel`, checks again for a concurrent start and interrupts that exact
run. An unresolved continuation is reported as an unconfirmed stop.

## Setup panel

Workspace preparation has its own panel with T3's stages, times, checkout
percentage and the last lines of the setup script. **Details** holds the branch,
base, path and command. The panel is transient: success or the start of the agent
removes it from the stream and the saved history. A failed or cancelled setup
stays.

The preparation is recognized by its reserved `workspace-preparation` item ID and
exact input; a normal command with the same label stays a tool. Only then does
`thread-stream.ts` subscribe to `subscribeWorktreeSetup` on the same socket. That
snapshot has its own sequence, must name the exact thread, and is used only for a
preparation at the same time. A failure of this optional channel leaves the
transcript connected. Stage clocks change only in the DOM.
