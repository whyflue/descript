# AGENTS.md

VS Code extension (`descript.editor` custom text editor) that opens source files
in a Monaco Editor webview with a transparent SVG freehand drawing overlay
(pen and whole-stroke eraser) anchored to code lines, and mirrors VS Code editor
settings and color themes. TypeScript, bundled with esbuild, no runtime dependencies.

## Commands

- `npm run compile` - `check-types` + build `dist/extension.js`,
  `dist/webview.js/.css`, and the five Monaco worker bundles in `dist/workers/`.
- `npm run watch` - rebuild extension, webview, and workers on change. VS Code F5
  uses this background task and opens the `sample/` workspace.
- `npm run check-types` - `tsc --noEmit` over `src/**` (does not typecheck `test/`).
- `npm test` - compile tests with `tsconfig.test.json` into `.test-out/` then
  `node --test .test-out` (83 passing entries: 82 tests across 9 files + empty `helpers.js`).
- Single test: `npm run test:compile && node --test .test-out/test/anchoring.test.js`
  (add `--test-name-pattern "..."` to filter).
- `npm run package` - production build (minified, no sourcemaps).
- `npm run vsce:package` / `vsce:publish` - package with `--no-dependencies`
  (requires Node 20+ for `vsce`; Node 18 can build/test). No lint/formatter.

## Architecture

- `src/core/`, `src/models/`, `src/shared/`, `src/storage/` are VS Code- and
  DOM-free so they run in plain Node; `tsconfig.test.json` compiles only these plus
  `test/` (which uses `node:test` / `node:assert/strict`). Keep new unit-tested
  logic there, not in `src/editors` or `src/webview` (no unit tests).
- `src/editors/DescriptEditorProvider.ts` owns custom editor sessions for
  `descript.editor`: real `vscode.TextDocument`, `WorkspaceEdit` sync, external
  change echo suppression, anchor reconciliation/persistence, freehand autosave,
  batched annotation deletion with rollback, live editor settings/theme broadcasts,
  and `src/editors/editorSettings.ts` / `src/editors/editorTheme.ts`.
  `src/extension.ts` registers the provider and `descript.toggleDrawingMode` /
  `descript.save` commands.
- `src/webview/` is the browser UI bundled as an IIFE: `main.ts` wiring/toolbar/
  tool palette/pending strokes and deletions, `editor/monacoEditor.ts` Monaco
  model/view/theme/geometry, `drawing/freehand.ts` pointer capture and unit
  conversion, `drawing/eraser.ts` whole-stroke hit testing and preview/commit,
  `drawing/overlay.ts` SVG rendering, `editor/pythonLanguage.ts` Monaco Python
  token-provider adapter, `sync/documentSync.ts` text sync state machine,
  `html.ts` pure HTML/CSP/worker bootstrap builder, `workers/*.ts` Monaco
  workers. Python lexical/classification logic lives in pure-core
  `src/core/pythonTokenizer.ts` (stateful across lines: triple-quoted strings,
  multiline `def` parameters, imports, symbols; emits specific Monaco token names
  such as `namespace`, `function`, `predefined.function`, `variable.parameter`,
  `type.identifier`, `property`, `keyword.*`, `constant.language`, and
  `string.escape`). `monacoEditor.ts` registers it with
  `monaco.languages.setTokensProvider('python', ...)`.
- Trust boundary: `parseWebviewMessage()` in `src/shared/protocol.ts` and
  validators in `src/shared/validation.ts`. When adding a message type, update the
  union and parser; the host validates all webview input, and `AnnotationStorage`
  re-validates on load and save.
- Anchors (`src/core/anchoring.ts`) are single-line anchors with 1-based line,
  0-based column, whitespace-normalized `lineText`, FNV-1a fingerprint, up to two
  context lines before/after, `originalLine`, `orphaned`/`orphanReason`, and
  confidence. Edits above shift deterministically; fuzzy line/context matching
  handles moves/rewrites; unrecoverable anchors become `orphaned` and keep original
  fingerprint metadata so undo can recover them. Never silently delete/re-attach
  orphaned annotations.
- Geometry (`src/core/geometry.ts`, `src/webview/editor/monacoEditor.ts`): points
  are stored relative to the anchor line's text origin (`x` in character cells, `y`
  in line heights). Rendering queries `getTopForLineNumber`, layout info,
  `getScrollTop/Left`, and font metrics; pointer down uses
  `getTargetAtClientPoint` (fallback vertical geometry). Never bake screen pixels
  into stored points.
- Eraser: the floating right-side palette (`#draw-tools`) switches between Pen and
  Eraser while drawing mode is on; leaving drawing mode hides it and resets the
  tool to Pen. Eraser hit-testing (`ERASER_RADIUS = 12` CSS px plus half stroke
  width) tests pointer segments/click points against projected visible strokes;
  touching any part previews removal of the whole stroke, and pointer-up sends one
  batched `deleteAnnotations`. Hidden orphaned annotations and already pending
  deletions are not targets. Pointer cancel, lost capture, disabling drawing,
  `Esc`, and disposal clear the preview without deleting.
- Text sync (`src/core/textDiff.ts`, `src/webview/sync/documentSync.ts`): at most
  one in-flight edit with `baseVersion`; host ACK advances version; stale edits get
  `resync`; host echoes are suppressed by pending origin token/session id and
  `applyingHost`; external updates/resyncs preserve unacknowledged local input via
  `rebaseText(acknowledgedText, localModelText, hostText)` and then flush it.
- Settings: `EditorSettings = { editor: EditorOptions, defaultStrokeColor,
  defaultStrokeWidth }`; `EditorOptions` in `src/shared/editorOptions.ts` follows
  Monaco option names. `editorSettings.ts` reads comprehensive `editor.*` options
  (including nested settings and `[language]` overrides) through
  `workspace.getConfiguration('editor', { uri, languageId })`. The webview passes
  `settings.editor` directly to Monaco and updates model options (`tabSize`,
  `insertSpaces`, `trimAutoWhitespace`, `bracketColorizationOptions`) live.
- Live refresh: `DescriptEditorProvider` listens to
  `workspace.onDidChangeConfiguration` and `window.onDidChangeActiveColorTheme`.
  Changes to `editor.*` / `descript.*` broadcast `settingsChanged` and re-resolve
  the theme (`editor.tokenColorCustomizations` and
  `editor.semanticTokenColorCustomizations` are also read there); changes to
  `workbench.colorTheme` / `workbench.colorCustomizations` or the active theme
  kind broadcast `themeChanged`. Each session re-reads against its own document
  URI and language id, so per-language overrides apply without reopening the tab.
- Themes: `src/core/theme.ts` is pure JSONC/theme parsing, color normalization,
  customization merging, semantic-token style resolution, TextMate-to-Monaco token
  mapping, and color bindings. `src/editors/editorTheme.ts` discovers active theme
  contributions from `vscode.extensions.all` (including NLS labels), loads JSON
  theme include chains, merges `workbench.colorCustomizations`,
  `editor.tokenColorCustomizations`, and `editor.semanticTokenColorCustomizations`,
  and sends `EditorTheme`; `buildEditorTheme` also receives the document
  `languageId` and the theme file's `semanticTokenColors`. Semantic token styles
  (selectors, modifiers, language qualifiers) are applied before TextMate
  fallbacks for known token categories (`namespace`, `property`, `function`,
  `predefined.function`, `parameter`, `variable`, etc.). The webview merges
  theme-file colors with `--vscode-*` CSS variables (CSS wins once injected),
  retries on delayed injection, and observes style mutations. `.tmTheme` XML token
  colors are not parsed; JSON workbench colors still apply and
  `includeTokenRules: false` keeps Monaco's base tokens. Monarch token mappings
  approximate TextMate (descendant selectors ignored, some sub-scope distinctions
  collapse); Python uses the project tokenizer above instead of Monaco's generic
  Python Monarch grammar.
- Annotation persistence is separate from source files:
  `.descript/annotations/<encoded workspace-relative path>.json` (schema version
  1, no manifest/assets). New writes use `GENERATOR = 'descript/0.3.0'`; files
  written by v0.2.0 remain readable because validation accepts any generator
  string and the schema is unchanged. Reserved-name-safe, collision-free
  per-segment path encoding in `src/storage/paths.ts`. Reading creates nothing;
  saving zero annotations removes the per-file entry and prunes empty storage.
  Corrupt/invalid JSON is backed up as `.corrupt-*` and never silently
  overwritten; existing files are inspected inside the per-file write queue on
  every save (inspection is not cached, so external corruption after load/save is
  still backed up). Writes are serialized per file and use temp+rename (Windows
  remove-then-rename fallback).
  If freehand autosave fails, remove the annotation by id from the current array
  and notify the webview (`annotationFailed`) to drop the optimistic stroke. If
  deletion persistence fails, restore the removed annotations into the current
  array, acknowledge the deletion so pending ids clear, send corrected
  `annotationsUpdated`, and post an error notice; otherwise acknowledge with
  `acknowledgedDeletionId`.
- Monaco 0.58 worker loading: `esbuild.mjs` bundles editor/ts/json/css/html workers
  as self-contained IIFEs; `html.ts` defines `MonacoEnvironment.getWorker` (not
  `getWorkerUrl`) trying classic `new Worker(url)` then falling back to a
  same-origin blob with `importScripts(url)` for cross-origin VS Code resource CDN
  workers. CSP is `script-src 'nonce-${nonce}' ${cspSource}; worker-src
  ${cspSource} blob:` plus style/font/img sources. This must be tested in a real
  Extension Development Host; same-origin browser harnesses do not reproduce the
  cross-origin failure.
- `sample/` is the seeded dev workspace (`src/checkout.ts` with one healthy frame
  anchor line 34 and one intentionally orphaned annotation). `sample/README.md`
  explains the flow. There is no checked-in demo/QA harness in v0.3.0.

## Gotchas

- `src/webview/html.ts` (in `src/webview`, not `src/host`) builds the HTML shell;
  `DescriptEditorProvider` loads `dist/webview.js`, `dist/webview.css`, and the
  worker bundles. Rebuild (`npm run compile`/watch) after webview/CSS/HTML changes.
- Webview `Ctrl/Cmd+S` is intercepted in capture-phase keydown and posted as
  `save`; VS Code command keybinding `descript.save` covers focus outside the
  webview. `Esc` leaves drawing mode and cancels active pen/eraser gestures (an
  eraser gesture cancelled mid-preview does not delete strokes).
- `supportsMultipleEditorsPerDocument` is `false`; annotation JSON is read on open
  and not watched live; one active session receives commands via `activeSession`.
- Provider preserves reconciled in-memory annotations if persisting updated anchors
  fails during load, opens the document anyway, and sends a startup warning notice.
  Corrupt loads show a warning and backup path logging in the `Descript` output
  channel.
- `npm test` also discovers `.test-out/test/helpers.js` as an empty passing test
  file; that is expected.
- Existing code editing/theme settings are inherited from `editor.*` live, and
  VS Code color themes/token customizations are resolved into `EditorTheme`.
  Extension settings remain only `descript.defaultStrokeColor` and
  `descript.defaultStrokeWidth`.
- Theme CSS variables can arrive after an editor starts or after a theme switch;
  `MonacoEditorHost` retries refreshes and observes style mutations. Keep
  `MONACO_THEME_COLOR_BINDINGS` limited to color ids registered for Monaco; CSS
  variables win over theme-file fallback colors once injected.
- Other languages use standalone Monaco's Monarch tokenizers, not TextMate
  grammars, so their token colors are mapped approximations. Python (and Python
  syntax/type color categories) uses the project tokenizer plus semantic-token
  theme resolution; it is lexical/stateful rather than a full Pylance language
  server, so arbitrary Python semantic cases can still differ. `.tmTheme` XML
  token files are not parsed; keep `includeTokenRules: false` in that case so
  Monaco's base token rules remain. Verify meaningful theme/settings changes in
  the real Extension Development Host, not only the browser harness. The
  real-host Playwright/CDP full-sync smoke harness used during development lives
  outside the repo and is not checked in.
- VS Code-only editor capabilities that standalone Monaco cannot execute (for
  example format-on-save, code actions on save, and other extensions' editor
  contributions) are not mirrored. Do not describe the sync as full VS Code
  feature parity; the supported surface is the resolved color/token theme plus
  the serialized `editor.*` options in `EditorOptions`.
- Real-host, browser, and manual tests can leave residue in the seeded fixtures or
  the isolated VS Code profile (anchor lines shifted by reconciliation, extra
  strokes, test settings, or generated `.descript` backups). Restore
  `sample/src/checkout.ts` and
  `sample/.descript/annotations/src/checkout.ts.json` from git before committing;
  do not include test residue in feature commits.
- Current release is `0.3.1` (tag `v0.3.1`, 2026-12-19), a Python coloration
  patch on top of `0.3.0` (tag `v0.3.0`, 2026-12-18), which added the
  whole-stroke eraser and full theme/settings synchronization. Start subsequent
  changes under `[Unreleased]` in `CHANGELOG.md`; bump the version only when a
  release is explicitly requested.
