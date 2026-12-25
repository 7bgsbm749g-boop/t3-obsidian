# T3 orchestration protocol

The plugin uses orchestration protocol 2. Every destination must run it; an
incompatible descriptor fails before a send.

`orchestration-v2.ts` adapts T3's wire records to the plugin's response model. Its
`turnId` field contains an **app run ID**. A provider turn or a child node cannot
complete the parent response. `t3-api.ts` is the shared transport boundary. Older
command names stay in saved plugin receipts and are converted there.

| Plugin operation | Wire operation |
| --- | --- |
| Authenticated HTTP reads | `x-t3-orchestration-protocol: 2` |
| Authenticated websocket | `orchestrationProtocol=2` |
| Thread creation | `orchestration.dispatchCommand` with `thread.create`, or `orchestration.launchThread` |
| Send or continue | `message.dispatch`, stable message and command IDs, `deliveryIntent: auto` |
| Stop | `run.interrupt`, app run ID, `holdQueue: true` |
| Answer or approve | `runtime-request.respond`, exact runtime request ID |
| Project create, update, delete | `POST /api/projects/mutate` |
| Recent thread read | `/threads/:id/bounded` |
| Full recovery | `/threads/:id/history?cursor=...` pages with opaque cursors |
| Embedded images | `assets.persistChatAttachments`, then stored asset metadata |

The server chooses between steering and queueing. A message does not override the
permissions or mode of an existing thread. Saved commands stay the same across
upload and dispatch retries.

Event sequence numbers are outside the domain event. `message.updated` contains
the full text, so it replaces text. Unknown events still advance the cursor.
Questions and approvals join turn items to runtime request capabilities; an
unavailable or closed capability shows no active control.

Full tool output is read with `orchestration.getTurnItem` by exact item revision,
for up to 40 recent items plus handoff results, with a cache of 256 entries. A
failed detail read shows the output as unavailable and never blocks the response.
Full recovery keeps the watermark of the first snapshot, so live events during
paging are not skipped.

## Permissions

Sessions need `orchestration:read`, `orchestration:operate`, `filesystem:read` and
`filesystem:write`. A token exchange must return all four before the session is
saved. Relay tokens ask only for `environment:connect`. An account session without
the complete grant is renewed before remote access; concurrent calls share one
renewal, and nothing is sent again. A manual pairing cannot renew; a refused file
request shows a reconnect message.

## Vault identity

The plugin writes `CONFIG_DIR/t3-code/vault-identity.json`, with a version and the
vault ID, at startup and when synced settings bring another ID. Remote checks read
this file instead of the growing `data.json`. Without it, they read the complete
settings; a wrong, malformed or truncated file fails the check.

## Uncertain sends from protocol 1

T3 kept message IDs but not the command receipts of protocol 1. A saved send of
that time with an uncertain result is searched in the thread, including its history
pages, before it can be sent again. A match is confirmed locally. An ID with
different text fails.
