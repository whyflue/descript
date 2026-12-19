# Developing Descript

This guide covers local setup, running and testing in the VS Code Extension
Development Host, automated tests, debugging, packaging, and common issues.

## Prerequisites

- **Node.js 18+** and npm for building and testing. **Node 20+ is required for
  packaging and publishing**: `@vscode/vsce` 3.x declares `engines.node >= 20` and
  can crash on Node 18 with `ReferenceError: File is not defined`. Building and
  unit tests work on Node 18; use Node 20 LTS or newer for `vsce package` /
  `vsce publish`.
- **VS Code 1.90 or newer** (`engines.vscode` is `^1.90.0`).
- No global extension generator is needed; everything is in the repository.

## Install and build

```bash
npm install
npm run compile
```

`npm run compile` first runs `tsc --noEmit` (`check-types`), then `node esbuild.mjs`,
which builds:

- `dist/extension.js` - extension host bundle (CJS, `vscode` external)
- `dist/webview.js` and `dist/webview.css` - webview bundle (IIFE)
- `dist/workers/editor.worker.js`, `ts.worker.js`, `json.worker.js`,
  `css.worker.js`, `html.worker.js` - self-contained Monaco workers (IIFE)

Development builds include inline sourcemaps and unminified code, so `dist/` is
large. `npm run package` sets `--production` (minified, no sourcemaps). There is
no browser demo or Playwright QA script checked into v0.3.1; validation is through
unit tests plus the Extension Development Host.

### npm scripts

| Script | What it does |
| --- | --- |
| `npm run compile` | `check-types` + build extension, webview JS/CSS, and Monaco workers. |
| `npm run watch` | Rebuild all of the above in esbuild watch mode. |
| `npm run check-types` | `tsc --noEmit` for `src/**` (tests are typechecked by `npm test`). |
| `npm test` | Run `test:compile`, then `node --test .test-out`. |
| `npm run test:compile` | Emit test build into `.test-out/` using `tsconfig.test.json`. |
| `npm run package` | Production build (`--production`: minified, no sourcemaps). |
| `npm run vsce:package` | `npm run package` then `vsce package --no-dependencies`. |
| `npm run vsce:publish` | `npm run package` then `vsce publish --no-dependencies`. |

## Run and test in the Extension Development Host

### F5 workflow

1. Open the repository root in VS Code.
2. Press `F5` and choose **Run Descript Extension**.
   - Its `preLaunchTask` starts the background `npm: watch` task.
   - It launches an Extension Development Host with `sample/` as the workspace.
3. In the Extension Development Host, open `sample/src/checkout.ts`.
   - Because `descript.editor` has `priority: "default"`, the file opens in the
     **Descript Editor**, not the standard text editor.
   - You should see Monaco with line numbers/syntax highlighting, a purple seeded
     frame anchored to line 34, and a **1 orphaned** badge (the second seeded
     annotation intentionally points at removed code).
4. Press `Ctrl+Alt+D` (`Cmd+Alt+D` on macOS) or click **Draw**. Drag with the left
   mouse button across several lines and release. The status shows `Anchored to
   line N` while drawing; after release the stroke is saved immediately to
   `sample/.descript/annotations/src/checkout.ts.json` (three annotations now).
5. With drawing mode still on, the floating palette appears on the right. Choose
   **Eraser**, touch the new stroke, and release: the whole touched stroke is
   deleted and its JSON entry disappears (back to two seeded annotations). Start
   another eraser touch and press `Esc` to verify that cancelling clears the preview
   without deleting. Choose **Pen** to draw again.
6. Toggle drawing off (button again, `Ctrl+Alt+D`, or `Esc`), then verify the
   behaviors below.

There is also **Run Descript Extension (no sample workspace)** if you want to
open your own local folder.

### Terminal alternative

Use the `code` CLI with a separate user-data/extensions directory so the dev host
does not collide with your normal VS Code profile:

```powershell
code --extensionDevelopmentPath="$PWD" `
  --user-data-dir="$env:TEMP\descript-dev" `
  --extensions-dir="$env:TEMP\descript-dev-ext" `
  "$PWD\sample"
```

```bash
code --extensionDevelopmentPath="$PWD" \
  --user-data-dir="$TMPDIR/descript-dev" \
  --extensions-dir="$TMPDIR/descript-dev-ext" \
  "$PWD/sample"
```

Run `npm run compile` once before launching this way so `dist/` is current.

### Smoke checklist for the MVP

1. **Default custom editor and reopen:** `src/checkout.ts` opens in Descript by
   default. Use **Reopen Editor With...** -> **Text Editor** and back to verify
   switching. Open a file outside any workspace folder to verify the explanatory
   error page.
2. **Monaco rendering and workers:** line numbers and TypeScript highlighting are
   visible; typing produces no Monaco "falling back to main thread" warning in
   webview devtools. Worker requests for `dist/workers/*.js` succeed.
3. **Drawing, eraser, and autosave:** draw a stroke starting on one line and
   ending several lines lower. The live stroke follows the pointer, remains
   visible after release, and a new entry appears in
   `.descript/annotations/src/checkout.ts.json` with normalized anchor
   text/fingerprint/context and relative `x`/`y` points. Press `Esc` mid-gesture
   or disable drawing to cancel an active live stroke. Then draw two short strokes,
   switch the floating right-side palette to **Eraser**, and touch both in one
   drag: both preview as removed, disappear on release, and are removed from JSON
   in one save. Verify a fast drag across a stroke cannot skip it and that hidden
   orphaned annotations are not affected. Pressing `Esc` during an eraser preview
   leaves the strokes intact; leaving drawing mode hides the palette and resets the
   tool to Pen.
4. **Geometry and editor settings follow code:** scroll the editor, resize the
   panel, change `editor.fontSize` / `editor.lineHeight` (settings apply live),
   toggle word wrap if desired, and insert/delete lines above line 34. The seeded
   frame must move with line 34, not stay at fixed viewport coordinates. Stored JSON
   points must not change when scrolling/resizing/font changes, only anchor
   positions after edits.
5. **Edit synchronization:** with drawing off, type in Monaco. The tab gets a dirty
   dot; press `Ctrl+S` (handled in the webview and via the `descript.save`
   keybinding) and verify the file on disk changes. Edit the same file on disk or
   in another editor/tab: the change flows into Monaco. Try `Ctrl+Z`/`Ctrl+Shift+Z`
   in Monaco and confirm VS Code's document/undo behavior stays consistent.
6. **Anchor reconciliation:** make a small in-place edit on line 34 (for example
   change a variable name slightly) - the frame should remain. Delete all of line
   34 or substantially rewrite it - the frame disappears and the badge shows
   `2 orphaned`; the annotation stays in the JSON with `orphaned: true` and keeps
   its original `lineText`/`fingerprint`. Undo the edit or restore the line - the
   frame should return and the JSON anchor should recover (`orphaned: false`).
   The intentionally orphaned second annotation must remain in storage.
7. **Corruption safety:** close the Descript tab, overwrite the JSON file with
   invalid JSON or an invalid field, and reopen. The invalid file must be moved to
   `checkout.ts.json.corrupt-<timestamp>`, a warning notice should appear, and the
   editor should open with an empty overlay. A backup must also be created if the
   file is corrupted externally while the editor is open and then a stroke is
   drawn (the old corrupt file is preserved before the new valid write).
8. **Full theme synchronization:** switch VS Code between built-in Light Modern,
   Dark Modern, high-contrast themes, and a custom JSON theme that uses `include`
   chains. Without reopening the tab, verify editor background/foreground, line
   numbers, active-line colors, widgets, toolbar/palette colors, and syntax token
   colors (keywords, strings, numbers, comments, including italic/bold styles)
   follow the standard text editor. Add `workbench.colorCustomizations` (for
   example `editor.background`) and `editor.tokenColorCustomizations` (named
   categories and/or `textMateRules`, global and `[Theme Name]` scoped) and verify
   they apply live. `.tmTheme` XML token files are not parsed; JSON theme/workbench
   colors still apply while Monaco base tokens remain.
9. **Full editor settings synchronization:** change `editor.fontSize`,
   `editor.fontFamily`, `editor.fontLigatures`, `editor.lineHeight`, `editor.tabSize`,
   `editor.insertSpaces`, `editor.wordWrap`/`editor.wordWrapColumn`,
   `editor.minimap.enabled`, `editor.cursorBlinking` (e.g. `expand` -> `solid`),
   `editor.renderWhitespace`, `editor.guides.bracketPairs`,
   `editor.bracketPairColorization.enabled`, `editor.scrollbar.*`,
   `editor.suggest.*`, and a language override such as
   `"[typescript]": { "editor.fontSize": 22 }`. Open editors update live without
   reload; text layout, cursor behavior, minimap, wrapping, and model tab/space
   settings match the values. Change `descript.defaultStrokeColor` and
   `descript.defaultStrokeWidth` (sample sets `#8B5CF6` and `2`); new strokes use
   the new values while existing strokes keep their stored style.
10. **Empty state:** close the tab, remove or empty
   `.descript/annotations/src/checkout.ts.json` (`"annotations": []` is also valid),
   and reopen. The overlay is empty with no orphan badge. Saving zero annotations
   removes the per-file entry and prunes empty `.descript/` directories.
11. **Output channel:** open the **Descript** output channel for host logs,
    warnings, and errors. Check **Developer: Open Webview Developer Tools** (from
    the Extension Development Host command palette) for webview/worker console
    errors.

Restore the sample after experimenting (in a clean checkout where `sample/` is
tracked):

```bash
git restore sample
```

### Where to debug

- **Extension host:** breakpoints work in `src/editors/**`, `src/core/**`,
  `src/storage/**`, and `src/shared/**`; development builds include inline
  sourcemaps. Host logs go to the **Descript** output channel.
- **Webview:** in the Extension Development Host run **Developer: Open Webview
  Developer Tools** (or right-click inside the webview -> Inspect). Webview source
  is bundled as an IIFE with inline sourcemaps in development builds. Worker
  errors and network requests for `dist/workers/*.js` are visible there. Host
  notices/errors and webview `fatal` messages are also forwarded to the output
  channel.

## Automated tests

```bash
npm test
```

Expected: **83 passing entries** (82 unit test cases across the nine `*.test.ts`
files plus the empty `test/helpers.js` file, which Node's test runner discovers as
an empty passing test file; that is normal). Tests run with Node's built-in test
runner against plain Node builds of `src/models`, `src/shared`, `src/core`,
`src/storage`, and `test` emitted to `.test-out/` by `tsconfig.test.json`.

Run a single file or filter by name:

```bash
npm run test:compile
node --test .test-out/test/anchoring.test.js
node --test --test-name-pattern "corruption" .test-out/test/storage.test.js
```

| Test file | Cases | Focus |
| --- | --- | --- |
| `test/anchoring.test.ts` | 16 | Anchor capture/normalization/fingerprint/context, deterministic shifts, edits below, small edits/rewrites/line deletions -> orphans with reasons, duplicate-line disambiguation, fuzzy moves, pure shifts at line boundaries, load-time reconciliation and recovery. |
| `test/geometry.test.ts` | 9 | Unit conversion, scaling with font metrics, SVG path smoothing for 0/1/2/many points, coordinate rounding, point/segment distance helpers, and eraser whole-stroke hit testing within the footprint. |
| `test/languages.test.ts` | 2 | VS Code -> Monaco language mapping/aliases and plaintext fallback. |
| `test/textDiff.test.ts` | 9 | Single-range UTF-16 diffs, surrogate pair safety, `rebaseText` for same-position insertions, disjoint before/after edits, overlapping replacements, insertion inside replacement, and unchanged fast paths. |
| `test/theme.test.ts` | 13 | JSONC parsing (comments/trailing commas/BOM/string awareness), color normalization, theme metadata and tokenColors references, include cascade merging, scoped color customizations, TextMate-to-Monaco token mapping and fallback, preserving Monaco base rules for unresolved themes, global/scoped token customizations, theme semantic `semanticTokenColors` merging, semantic selector language/modifier matching, and `editor.semanticTokenColorCustomizations`. |
| `test/pythonTokenizer.test.ts` | 6 | Reference screenshot Python categories, strings/escapes/comments/numbers/Unicode identifiers, triple-quoted string state across lines, multiline `def` signatures/annotations, classes/imports/attributes/builtins/unary literals, and non-mutating state clone/equals. |
| `test/storage.test.ts` | 15 | Path safety/encoding/collision-free reserved names, readable route round-trips, reads create nothing, zero-annotation pruning, corrupt backups, serialized/atomic writes, write-time corruption after load/save including removal, invalid data rejected before touching files, workspace escape rejection. |
| `test/validation.test.ts` | 9 | Anchor/annotation/payload validation, style clamping, schema version and path checks, `parseWebviewMessage` trust-boundary validation including freehand and `deleteAnnotations`, default stroke setting sanitization. |
| `test/html.test.ts` | 3 | HTML shell escaping, CSP nonce/`cspSource`/`blob:` worker directives, Monaco worker bootstrap and `importScripts` fallback, drawing toolbar/palette markup. |

`npm run check-types` typechecks `src/**`; `npm run test:compile` (part of
`npm test`) typechecks `test/**` too.

### Browser harness vs. real VS Code

A same-origin Playwright harness is useful for fast UI iteration (it mounts
`buildEditorHtml` with a mocked `acquireVsCodeApi`, `dist/webview.js`, and local
worker URLs), but it does **not** reproduce VS Code's cross-origin resource CDN
webview environment. Always verify worker loading and CSP changes in a real
Extension Development Host or installed VSIX. Common failure modes:

- A direct cross-origin `new Worker(url)` throws `SecurityError` in real VS Code
  webviews; `src/webview/html.ts` catches this and falls back to a same-origin
  blob worker containing `importScripts(url)`. The CSP includes
  `script-src 'nonce-${nonce}' ${cspSource}` and
  `worker-src ${cspSource} blob:` for this path.
- Do not switch back to `getWorkerUrl`: Monaco 0.58 wraps its result in a blob
  module worker with dynamic `import()`, which is incompatible with this CSP.
- If workers fail to load, TypeScript/JSON/CSS/HTML language features may fall
  back or log errors; check `dist/workers/*.js` exist and appear in the webview
  devtools Network tab.

## Coding guidelines and invariants

- **Keep pure logic pure.** `src/core`, `src/models`, `src/shared`, and
  `src/storage` must not import `vscode` or touch the DOM. Put testable logic
  there, not in `src/editors` or `src/webview` (which have no unit tests).
- **Never silently drop or reattach orphaned annotations.** Orphaned anchors keep
  their original line text/context/fingerprint and stay in storage; only explicit
  removal of annotation data removes them. Resolution must prefer marking orphaned
  over attaching unrelated code.
- **Protocol changes require both sides and the parser.** Add new message shapes
  to the unions in `src/shared/protocol.ts`, extend `parseWebviewMessage()` and its
  bounds for inbound webview messages, handle them in
  `DescriptEditorProvider`/`src/webview/main.ts`, and add validation tests. The
  host validates every annotation document again through
  `validateAnnotationDocument()`.
- **Whole-stroke eraser invariants:** hit testing projects visible strokes into
  viewport CSS pixels and tests pointer segments/click points with
  `ERASER_RADIUS` (12 px) plus half stroke width; touching any part removes the
  whole stroke. Hidden orphaned annotations and already pending deletions are not
  targets. Completed gestures send one batched `deleteAnnotations`; optimistic
  preview/pending state must stay separate from authoritative annotations; cancel
  (pointer cancel, lost capture, `Esc`, disabling drawing, disposal) clears the
  preview without deleting. Host deletion persists atomically and restores
  removed entries into the *current* array on storage failure, then acknowledges
  and notifies the webview so strokes reappear.
- **Storage invariants:** reading creates nothing; saving zero annotations removes
  the per-file entry and prunes empty dirs; corrupt/invalid JSON is always moved
  to `*.corrupt-*` before overwrite/removal, including corruption discovered
  before a queued write (inspection is intentionally not cached); writes are
  serialized per file and use temp+rename (with Windows remove-then-rename
  fallback); paths never escape the workspace and path encoding stays collision
  free.
- **Real document is authoritative.** Never mutate source files for annotations.
  Keep sync invariants: one in-flight edit with `baseVersion`; host ACK advances
  the version; stale edits/resyncs rebase unacknowledged local input rather than
  overwriting it; host echoes are suppressed by origin token/session id and
  `applyingHost`; rebase merge rules stay covered by `textDiff.test.ts`.
- **Geometry invariants:** store points in character cells/line heights relative
  to the anchor line; render with `getTopForLineNumber`/layout/font metrics and
  locate gestures with `getTargetAtClientPoint` (or vertical geometry fallback).
  Do not bake screen pixel coordinates into stored annotations. Eraser radius is
  a viewport-space check over projected points and never writes geometry.
- **Settings and theme sync invariants:** read standard `editor.*` options per
  document/language via `workspace.getConfiguration('editor', { uri, languageId })`
  (including flattened nested settings and `[language]` overrides); keep
  `EditorOptions` serializable with Monaco option names and update model options
  (`tabSize`, `insertSpaces`, `trimAutoWhitespace`, `bracketColorizationOptions`)
  live. Extension settings remain only `descript.defaultStrokeColor` and
  `descript.defaultStrokeWidth`. Resolve active color theme JSON/JSONC files,
  include chains, theme `semanticTokenColors`,
  `workbench.colorCustomizations`, `editor.tokenColorCustomizations`, and
  `editor.semanticTokenColorCustomizations` in `editorTheme.ts` / `core/theme.ts`;
  keep `MONACO_THEME_COLOR_BINDINGS` limited to registered Monaco color ids. CSS
  variables win once injected, with retries/mutation observation for late
  injection. For unresolved themes or `.tmTheme` XML token files, pass
  `includeTokenRules: false` so Monaco base token rules remain; Monarch token
  mapping is an approximation. For Python, keep lexical/classification logic in
  pure-core `src/core/pythonTokenizer.ts` (state clone/equals) and only the Monaco
  provider adapter in `src/webview/editor/pythonLanguage.ts`; theme semantic tokens
  resolve before TextMate fallbacks. Verify meaningful theme/settings changes in a
  real Extension Development Host, not only a browser harness.
- **CSP/worker bootstrap changes** must update `src/webview/html.ts`,
  `src/webview/workers/*`, `esbuild.mjs`, and `test/html.test.ts`, then be
  re-verified in a real Extension Development Host.
- **Rebuild after webview/CSS/HTML changes.** `src/editors/DescriptEditorProvider.ts`
  loads `dist/webview.js` and `dist/webview.css`; `npm run watch` handles this on
  F5, otherwise run `npm run compile`.
- **No runtime dependencies.** Everything is bundled into `dist/`, including all
  five worker bundles. Keep new runtime code bundled rather than adding
  `dependencies`.
- **Storage schema versioning.** Bump `SCHEMA_VERSION` and handle old data
  explicitly when changing the format; unknown/future versions are rejected and
  backed up, not converted silently.

### Adding an annotation kind or message

1. Extend the discriminated union, constructors/limits, and validation in
   `src/models/Annotation.ts` and `src/shared/validation.ts`; update
   `validateAnnotationDocument` schema rules if needed.
2. Add pure geometry/rendering helpers in `src/core/geometry.ts` or a new pure
   module and unit tests.
3. Render in `src/webview/drawing/overlay.ts`; capture interaction in
   `src/webview/drawing/` and send through a new validated protocol message handled
   by `DescriptEditorProvider`.
4. Keep autosave-after-create semantics and rollback on storage failure, and
   preserve annotation storage invariants. Update or add tests.

### Adding a setting

For an **extension setting**:

1. Add the property to `contributes.configuration` in `package.json` with type,
   default, and bounds.
2. Read and clamp/sanitize it in `src/editors/editorSettings.ts`.
3. Add it to `EditorSettings` in `src/shared/protocol.ts`, apply it in
   `src/webview/editor/monacoEditor.ts` (or `main.ts`/drawing), and handle live
   `settingsChanged` updates.
4. Document it in the READMEs; add tests if the sanitization is non-trivial.

For a standard **`editor.*` option** mirrored to Monaco:

1. Add a serializable field using Monaco's option name to `EditorOptions` in
   `src/shared/editorOptions.ts`.
2. Read/sanitize the effective value in `readEditorOptions` in
   `src/editors/editorSettings.ts` (nested keys and language overrides are
   resolved by `getConfiguration('editor', { uri, languageId })`).
3. Apply it directly through `settings.editor` in `MonacoEditorHost`, or update
   the Monaco model when the option is model-scoped; verify live `settingsChanged`.
4. Extend the smoke checklist/unit tests where behavior is non-trivial; verify in
   the real Extension Development Host.

## Packaging

Use Node 20+ for `vsce`:

```bash
npm run package                           # production dist/
npx vsce package --no-dependencies        # creates descript-0.3.1.vsix
npx vsce ls --no-dependencies             # inspect packaged file list
```

`--no-dependencies` is used because `package.json` has no runtime `dependencies`
(everything is bundled). `.vscodeignore` excludes `src/`, `docs/`, `sample/`,
`test/`, `node_modules/`, `.vscode/`, build configs, `AGENTS.md`, `README.ru.md`,
`.test-out/`, `media/screenshot.png`, maps, logs, and `.vsix` files. The VSIX
should contain only runtime `dist/` files (including all `dist/workers/*.js`),
`package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, and package icons/media.

Smoke-test the packaged VSIX in a fresh VS Code window (preferably with isolated
`--user-data-dir`/`--extensions-dir`):

```bash
code --install-extension descript-0.3.1.vsix
code --uninstall-extension descript-labs.descript
```

See [`PUBLISHING.md`](PUBLISHING.md) for the Marketplace release checklist.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Descript editor shows a blank/boot screen or "could not start" | Rebuild `dist/` (`npm run compile` or ensure watch task is running). Check the **Descript** output channel and webview devtools. Verify all five `dist/workers/*.js` files exist. |
| Language worker errors / Monaco falls back to main thread | Confirm CSP in `src/webview/html.ts` still allows `'nonce-...' ${cspSource}` for scripts and `${cspSource} blob:` for workers, and that `MonacoEnvironment.getWorker` is intact. Re-test in a real Extension Development Host, not only a same-origin browser page. |
| "Descript needs a workspace folder" page | The file is outside a workspace folder, untitled, or uses a non-`file` scheme. Open a local folder and a file inside it, or use **Reopen Editor With...** -> **Text Editor**. |
| Supported file opens in normal VS Code editor | Use **Reopen Editor With...** -> **Descript Editor**, or check `workbench.editorAssociations` in settings. |
| Drawing does nothing | Ensure drawing mode is on (**Draw** active / `aria-pressed="true"`). Use primary (left) mouse button. `Esc` or toggling off cancels an active gesture. Check that pointer events reach the SVG overlay. |
| Eraser doesn't remove a stroke / tool is Pen | Ensure drawing mode is on, choose **Eraser** in the floating right-side palette (leaving and re-entering drawing mode resets to Pen), and touch the stroke within the footprint (12 px radius + half stroke width). Orphaned strokes are hidden and intentionally not erasable. Releasing after a preview deletes every marked stroke; `Esc`, pointer cancel, or toggling drawing off cancels without deleting. |
| Erased strokes reappear after release | Deletion persistence failed and was rolled back. Check the **Descript** output channel for the storage error and error notice; make sure the workspace `.descript/annotations/` is writable. |
| Syntax colors stay default/monochrome on a custom theme | `.tmTheme` XML token files are not parsed; JSON workbench colors still apply and Monaco base token rules remain. Use a JSON theme with `tokenColors`/include chain or `editor.tokenColorCustomizations`. Otherwise verify the active `workbench.colorTheme` resolves to a contribution, and check the **Descript** output channel. |
| Theme colors do not match the standard editor | Theme-file colors are the immediate fallback and live `--vscode-*` CSS variables win once VS Code injects them; wait for the refresh timers/`MutationObserver` or reopen the tab. Ensure host and webview were rebuilt (`npm run compile`) after theme code changes; only registered Monaco color IDs are mapped. Token colors are approximate because standalone Monaco uses Monarch tokenizers (except the project Python tokenizer). |
| Python colors differ from VS Code | Check that `dist/webview.js` was rebuilt and the document language id resolves to Monaco `python`; Python uses `src/core/pythonTokenizer.ts` and theme semantic colors (`semanticTokenColors` plus `editor.semanticTokenColorCustomizations`) before TextMate fallbacks. The classifier is lexical/stateful, not Pylance, so arbitrary semantic cases may still differ; inspect the **Descript** output channel for theme-resolution warnings. |
| Editor `fontSize`/wrap/minimap/etc. don't update | These come from standard `editor.*` settings (including language overrides such as `[typescript]`), not `descript.*`. Verify the setting applies to the document language, keep the value within VS Code/Monaco bounds, rebuild after settings changes, and check `settingsChanged` in webview devtools. VS Code-only features (format-on-save, other extensions' contributions) are not available in standalone Monaco. |
| Typed characters lost during external edit/resync? | This is a correctness bug: local edits should be rebased by `rebaseText`. Reproduce with `test/textDiff.test.ts` and the `DocumentSync` flow; ensure `baseVersion`/resync handling was not bypassed. |
| Stroke doesn't follow scrolling/edit | Stored points must stay in relative units; overlay listens to scroll/layout/configuration/model changes and renders from `getAnchorOrigin`. Check that annotation `anchor.line` is being reconciled and `annotationsUpdated` is sent. |
| Stroke hidden and badge says orphaned | Intentional when the anchor line was deleted or substantially rewritten. Undo the edit or restore the line to recover; otherwise inspect JSON and manage manually. |
| Annotation file not written | Ensure the workspace folder is writable and the file is inside it. Check the **Descript** output channel for storage errors; failures show an error notice and drop optimistic strokes. |
| `vsce` crashes with `ReferenceError: File is not defined` | `@vscode/vsce` 3.x needs Node 20+. Switch to Node 20 LTS or newer for packaging/publishing; builds/tests work on Node 18. |
| Extension Development Host does not open a window | Let any pending VS Code update finish/restart VS Code, or launch with a separate `--user-data-dir` and `--extensions-dir` as shown above. Do not modify your main VS Code installation. |
| Sample was modified while testing | Restore tracked sample files with `git restore sample` or reset the JSON/source manually. |
