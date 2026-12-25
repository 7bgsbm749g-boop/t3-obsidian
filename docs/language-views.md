# Isolated native language views

The Codebase view supports the following 26 languages and formats. TSX and JSX use their own syntax grammars within the TypeScript and JavaScript views.

| Language / format | Extensions |
| --- | --- |
| TypeScript / TSX | `.ts`, `.mts`, `.cts`, `.tsx` |
| JavaScript / JSX | `.js`, `.mjs`, `.cjs`, `.jsx` |
| JSON | `.json` |
| CSS | `.css` |
| Python | `.py`, `.pyw`, `.pyi` |
| C | `.c`, `.h` |
| C++ | `.cpp`, `.cc`, `.cxx`, `.c++`, `.hpp`, `.hh`, `.hxx`, `.h++` |
| Java | `.java` |
| C# | `.cs`, `.csx` |
| Visual Basic | `.vb`, `.bas`, `.cls`, `.frm` |
| SQL | `.sql` |
| R | `.r`, `.R`, `.rscript` |
| Rust | `.rs` |
| Go | `.go` |
| PHP | `.php`, `.phtml` |
| Ruby | `.rb`, `.rake`, `.gemspec` |
| Kotlin | `.kt`, `.kts` |
| Swift | `.swift` |
| Dart | `.dart` |
| Bash | `.sh`, `.bash` |
| PowerShell | `.ps1`, `.psm1`, `.psd1` |
| Lua | `.lua` |
| HTML | `.html`, `.htm` |
| YAML | `.yaml`, `.yml` |
| TOML | `.toml` |
| XML | `.xml`, `.xsd`, `.xsl`, `.xslt` |

Extension matching is case-insensitive. Shared `.h` headers continue to default to C. Other text files use `plaintext`. Markdown and native media retain their usual views. No vault-wide extension mapping is changed. An existing extension handler remains under its current owner's control. These are syntax highlighting and native editing/viewing features, not compilers or language servers. SQL uses the generic SQL grammar; dialect-specific validation is outside this feature.

Java, SQL, Rust, Go, PHP, HTML, YAML, and XML use their pinned CodeMirror language packages. The other languages use the official `@codemirror/legacy-modes` stream grammars. C++ uses its stream grammar because the LR parser reports a false preprocessor error when the byte-preserving editor retains CRLF carriage returns. YAML's source grammar colors plain scalars as strings without resolving a schema. Source and Reading use separate syntax engines and can assign different token colors.

The language views inherit Obsidian's native editor and save lifecycle. They retain native search, undo, autosave, tabs, Reading controls, and saved workspace state. CodebaseBridge includes these named views in its checked save, clean refresh, peer update, and local draft recovery paths. Project bytes remain outside the physical vault.

## Markdown isolation

`language-views.ts` registers factories before saved Codebase references are adopted. The native adapter loads once at startup, and only on a supported Obsidian version. Bundled grammar modules initialize on their first matching file, then share a cached promise. TypeScript/TSX and JavaScript/JSX have separate cached supports. A failed initialization can retry on a later file open.

`language-native.ts` changes only the code editor instance's local extension and option methods. It does not register a global language editor extension, patch MarkdownView's prototype, change vault settings, or add a language check to ordinary Markdown edits. Highlight styles are CodeMirror-scoped. Markdown's language facet, local extension identity, and global extension array stay unchanged.

## Code behavior and limits

Code views remove Markdown frontmatter, properties, list continuation, and clipboard conversion. Code copy emits plain text. Paste and drop accept `text/plain`; image-only or HTML-only input is consumed without erasing a selection or importing attachments. Enter and Tab use code indentation. Source mode is local to the code view. An explicit LF document separator retains carriage-return bytes during loading and paste.

Existing indentation is not rewritten. Source and Reading use the device's monospace font and validated native tab width (default four columns). Their font and tab rules apply only inside a named code view. Native incremental code updates use a raw UTF-16 diff; they preserve spaces, tabs, CRLF, mixed line endings, and a missing final newline through Reading/Source switches and same-view reuse.

Documents above 300,000 UTF-16 code units use a constant-time plain-text language instead of the syntax grammar. Normal code editing and checked saves continue. Shrinking the document restores its grammar. Smaller documents use CodeMirror's normal incremental, viewport-based parser; the product adapter never forces a whole-file syntax tree. Native Obsidian and other plugins can still do their own editor work.

Reading renders a generated code fence. The delimiter is longer than every backtick run in the raw code. Preview `get`, native `data`, `lastSavedData`, editor content, and project writes retain raw text, including a missing final newline. Reading fold metadata is disabled. Reading scroll, line, and search positions map over the one presentation-only opening line. Large-file Reading requests no syntax highlighter.

## Compatibility and ownership

The adapter supports Obsidian 1.13.7 and later 1.13 versions and the 1.14 versions (`nativeLanguageVersion` in `code-language.ts`), with runtime checks of the native methods. Other versions show an unavailable view that retains its saved state. Another plugin's view factory is never replaced; a collision blocks that code route with an error. Existing local drafts remain in CodebaseBridge's device-local recovery store.

Pending grammar results check the live view, file identity, and load generation before application. Closing or switching a tab invalidates an older result. A code view rejects Markdown and mismatched language file types.

`tests/fixtures/languages.ts` has a grammar fixture for each format, and for TSX and
JSX. A new format needs a fixture, an entry in `CODE_LANGUAGES` and a grammar in
`language-grammars.ts`.
