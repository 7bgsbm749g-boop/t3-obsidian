# Response feeds and connections

## Recovery from a stalled feed

Device-local responses share one source per environment, project and thread.
Returning to the foreground requests one current canonical snapshot per active
source. The existing response tick also checks sources with no transcript data
for ten seconds, including protocol v2 streams. Socket pings do not postpone this
check. A successful quiet snapshot starts a fresh ten-second window.

Recovery reads are shared across attached views. Each tick queues all eligible
sources before assigning its two read slots, so the visible note can precede
background notes regardless of source insertion order. Each source has at most
one in-flight read. A read that hangs for thirty seconds is expired by the
existing tick; late results are fenced even when its transport ignores
cancellation. Failures back off from five to thirty seconds. Completed-only
history retains its bounded one-shot retry. Stopping the last reader or disposing
the plugin cancels pending recovery.

A higher global snapshot cursor alone does not prove a missed thread update.
Recovery compares the canonical thread content with the already bounded cached
snapshot and live events, ignoring cursor changes and object key order. It does
not retain a second transcript. A snapshot that proves the live feed missed
newer thread state refreshes the ordinary response projection, then reopens the
subscription at the readers' current cursors. A current quiet stream keeps its
socket. Exact-message bindings, sequence checks, canonical final-item verification
and checked native note IO continue to decide completion; recovery does not grant
write authority or reload the app.

If the replay text exceeds its size or event bound, recovery retains only a
64-character content digest. Cursor-only changes still keep the socket, while
changed canonical content can restore a stalled large-thread subscription.
Live events received after eviction invalidate that digest; the next canonical
read establishes a new baseline before judging subsequent missed changes.

## Connections

A healthy subscription has no lifetime timer. T3 ends a socket when its session
expires or is revoked, and the plugin then connects again with a fresh ticket and
a growing delay. The client answers a `Ping` from T3 but sends none. A request has
no deadline of its own, because a slow T3 action can still succeed; its caller
cancels it or the connection closes.

Short requests share one socket for each credential, with at most eight at once.
It must open within 15 seconds and closes after five seconds without use. Streams
and the agent command channel never use it. A change whose result was lost stays
uncertain, and the connection never sends it again.

Each open thread also has a title feed. It uses the first snapshot of its
connection and the title events, and never polls the history.
