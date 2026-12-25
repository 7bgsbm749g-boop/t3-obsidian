# Continuation after a failed response

An attached response that ends in an error follows the immediately next user run
in the same T3 thread. The original anchor, prompt binding and earlier output stay
together, and the new prompt appears in the transcript. Several failed retries can
continue the same response until a run completes.

The chain needs consecutive run ordinals, the exact primary user message, a user
as its author in the web or mobile app, and a request after the failed run ended.
Queued work waits until it starts. Missing inputs, agent messages and delegated
completion messages do not join. Completed, stopped, removed and conflicting
responses never continue in this way, and a successful response does not start to
follow future turns.

Checkpoints keep the proven links, and full history can rebuild them after a
reload. The final save checks the exact final item of the last run. The rule is in
`src/responses/failed-continuation.ts`.
