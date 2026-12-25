# Editor performance

Normal typing in a long note must not parse or scan the whole note. These parts keep
that true.

## Saved HTML and tool history

A completed, collapsed, generated history keeps its header and its exact saved bytes.
Live Preview receives a small protected reference before the native editor starts.
An open history renders its body, and nested tools load when they open. Source mode
has the complete text. Save, selection, undo, removal of a whole group and conflict
recovery map the references to the saved bytes. A closing view keeps the exact data
for a late save without a new editor, and an unload restores the open editors.

History discovery uses CommonMark flow tokens and no inline syntax tree of escaped
tool output. Its caches hold up to eight million characters. Unusual literal contexts
and response boundaries use the full validation. An edit in an ordinary paragraph maps
the validated ranges; a structural edit validates again. Approval and question
decorations are not built again on a scroll. Without Follow and an active height
guard, a scroll reads no layout.

## Code ranges and markers

`markdownCodeRanges` keeps its results by source text, for up to 128 texts, 8,000,000
characters and 65,536 ranges. Callers get their own copies. A text without markers
skips the code parser.

The container editor extension indexes marker candidates in the CodeMirror text. It
scans changed lines and touched HTML tags again and uses unchanged blocks from a
private incremental Markdown tree. A note without candidates never starts that
parser. The native editor language is not replaced. Examples in fenced, indented,
inline and HTML code stay visible, and container separators stay hidden with atomic
cursor ranges. The parser loads only when an editor needs it, so startup, command
readers and mobile account actions do not load the editor runtime.

## File explorer

Folder badge observers belong to the file explorer containers and move with them.
Typing, scrolling and response rendering do not start folder decoration.
