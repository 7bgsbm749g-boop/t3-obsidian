# HTML results

Completed T3 `html_render` dynamic-tool items become `response.html` activities.
Their small attachment references survive bounded snapshots and binding recovery.
They are not ordinary tool history, so folding or removing intermediate output
cannot discard a page. The final note keeps a `t3-html` fenced reference. HTML
bytes, credentials and signed URLs never enter that reference or plugin settings.

## Verification and storage

`HtmlResultStore` first checks its device-local cache. A cache fill reads the
canonical item by exact thread, run, item and revision, requires a successful
`html_render` result with the same attachment, then calls `assets.createUrl`.
Only a current signed `/api/assets/` URL on that verified environment is accepted.
Downloads require HTML MIME, valid UTF-8, nonempty bytes and the 25 MiB page limit.
Every retained cache entry carries its source identity and a SHA-256 checksum.

Cache bytes live in the existing IndexedDB devices store, scoped to the vault.
The persistent index retains up to 64 pages and 100 MiB. Old payloads are released
when that budget is exceeded. Warm text has a separate sixteen-page/32-million-
character limit, and concurrent requests for one result share a fill. Unload
closes frames and object URLs and prevents late downloads from publishing bytes.
Attachment downloads do not delay final reply saves.
Cache read/write and connection-cleanup failures are nonfatal after a verified
download. The current viewer and its warm cache still receive the unchanged page;
a later offline reopen requires a successful persistent save.

Offline playback means a cached, self-contained page remains interactive without
T3. It does not include uncached remote libraries, fonts, images or live APIs.
Each device must fetch a page before offline use; Obsidian Sync carries the small
note reference, not this cache. Eviction, missing bytes or unavailable connections
produce a compact Retry placeholder. Loading and failed cards use content height
instead of reserving the page's estimated height. The message distinguishes a
required sign-in, connection failure, HTTP failure, source verification failure,
and invalid attachment content. No vault attachment directory is created.

### Errors and recovery

Rejections are `HtmlResultError` with fixed public messages, `code`, `stage` and an
optional numeric `status`. HTTP 401 counts as sign-in-required. Diagnostics use only
those three fields, including nonfatal `cache-read`, `cache-write` and `close` events.
Raw server text, causes, credentials and signed URLs are never copied into errors,
diagnostics or viewer text. Only a sign-in-required card has a **Sign in** button,
which opens the account settings.

`HtmlResultViews.recover(environmentId)` runs once per successful connection or
sign-in transition and when the device comes online; without an ID it covers all
machines. Each call makes one attempt for failed connection, sign-in and HTTP cards.
Concurrent calls and duplicate mounts share pending work. If a viewer request is
still pending, recovery waits for it and retries once if it fails recoverably. It
never starts a retry loop. Loaded frames, disposed views and failed identity or
content verification do not retry. Manual **Retry** is available for all failures.

## Native presentation

Reading mode and Live Preview use Obsidian's registered Markdown code-block
processor. The source fence stays visible in Source mode. Native Markdown owns
block context, viewport mounting, widget positions and editor navigation, so the
plugin adds no HTML decoration layer of its own. Each viewer uses its own owner document, including popouts. Prepared render
documents have a separate sixteen-entry/eight-million-character cache. Each
mount still owns and revokes its own blob URL, iframe and event handlers.

The viewer loads the prepared T3 document from a local blob URL in an iframe with
`sandbox="allow-scripts allow-forms"`. It never allows same-origin access.
The parent recognizes only size, theme, bounded Escape, and HTTP(S) link messages.
Link and Escape requests must come from that exact focused frame while the host
has user activation. No plugin or Node API is exposed. A local content policy
excludes file and Obsidian protocols. The original HTML remains cached unchanged;
the render copy adds this policy and Escape handling from a fixed, source-visible
HTML bootstrap. Both documents are parsed while inert, then serialized together
into the sandboxed blob. The host creates no script element in a running document
and fetches no bridge code. The fixed bridge also reports readiness after fonts
load and two animation frames; authored page scripts remain inside the sandbox.

T3's existing bootstrap receives the Obsidian theme before first paint through
the `t3-theme` fragment, then follows CSS changes through its normal host-context
messages. T3 role variables map to native Obsidian colors and fonts from the
mounted host. The background follows the
first nontransparent background on that host or its ancestors, with the local
theme's `--background-primary` as a fallback. Each inline result follows its
own note surface in Live Preview and Reading mode. Expanded results follow the
modal surface. Local ancestor class/style changes and workspace CSS changes
update the existing frame; observers are removed when the result is disposed.
Width and reported content height let the inline frame fit the complete page, with an
80-pixel minimum and no maximum height. Saved heights and width measurements
are initial estimates, including older references with T3 scroll caps; a live
content-height report replaces them without retaining those caps. The note
owns vertical scrolling for ordinary page content. Panels made scrollable by
the HTML itself retain their own scrolling.
The Expand action opens an Obsidian modal with zoom. Inline controls appear on
hover, focus and touch. Authored HTML, scripts, SVG, canvas and page controls stay
inside the isolated document; general assistant HTML remains escaped.

## Upstream contracts

The reference, message and sandbox formats follow these files of
<https://github.com/pingdotgg/t3code>:

- `packages/shared/src/htmlRender.ts`: reference, sizing, theme and message protocol.
- `packages/shared/src/toolOutput.ts`: bounded provider-envelope recognition.
- `apps/server/src/htmlRender/HtmlRender.ts`: prepared, stored HTML attachments.
- `apps/web/src/components/chat/HtmlRenderFrame.tsx`: inline iframe and expansion.
- `apps/web/src/components/files/BrowserDocumentFrame.tsx`: sandbox and source checks.
