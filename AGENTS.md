# AGENTS.md

VS Code extension (`descript.editor` custom text editor) that opens source files
in a Monaco Editor webview with a transparent SVG freehand drawing overlay
anchored to code lines. TypeScript, bundled with esbuild, no runtime dependencies.

## Commands

- `npm run compile` - `check-types` + build `dist/extension.js`,
  `dist/webview.js/.css`, and the five Monaco worker bundles in `dist/workers/`.
- `npm run watch` - rebuild extension, webview, and workers on change. VS Code F5
  uses this background task and opens the `sample/` workspace.
- `npm run check-types` - `tsc --noEmit` over `src/**` (does not typecheck `test/`).
- `npm test` - compile tests with `tsconfig.test.json` into `.test-out/` then
  `node --test .test-out` (61 passing cases: 60 tests + empty `helpers.js`).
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
  live editor settings/theme broadcasts, and `src/editors/editorSettings.ts`.
  `src/extension.ts` registers the provider and `descript.toggleDrawingMode` /
  `descript.save` commands.
- `src/webview/` is the browser UI bundled as an IIFE: `main.ts` wiring/toolbar/
  pending strokes, `editor/monacoEditor.ts` Monaco model/view/theme/geometry,
  `drawing/freehand.ts` pointer capture and unit conversion, `drawing/overlay.ts`
  SVG rendering, `sync/documentSync.ts` text sync state machine,
  `html.ts` pure HTML/CSP/worker bootstrap builder, `workers/*.ts` Monaco workers.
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
- Text sync (`src/core/textDiff.ts`, `src/webview/sync/documentSync.ts`): at most
  one in-flight edit with `baseVersion`; host ACK advances version; stale edits get
  `resync`; host echoes are suppressed by pending origin token/session id and
  `applyingHost`; external updates/resyncs preserve unacknowledged local input via
  `rebaseText(acknowledgedText, localModelText, hostText)` and then flush it.
- Annotation persistence is separate from source files:
  `.descript/annotations/<encoded workspace-relative path>.json` (schema version
  1, no manifest/assets). Reserved-name-safe, collision-free per-segment path
  encoding in `src/storage/paths.ts`. Reading creates nothing; saving zero
  annotations removes the per-file entry and prunes empty storage. Corrupt/invalid
  JSON is backed up as `.corrupt-*` and never silently overwritten; existing files
  are inspected inside the per-file write queue on every save (inspection is not
  cached, so external corruption after load/save is still backed up). Writes are
  serialized per file and use temp+rename (Windows remove-then-rename fallback).
  If autosave fails, remove the annotation by id from the current array and notify
  the webview (`annotationFailed`) to drop the optimistic stroke.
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
  explains the flow. There is no checked-in demo/QA harness in v0.2.0.

## Gotchas

- `src/webview/html.ts` (in `src/webview`, not `src/host`) builds the HTML shell;
  `DescriptEditorProvider` loads `dist/webview.js`, `dist/webview.css`, and the
  worker bundles. Rebuild (`npm run compile`/watch) after webview/CSS/HTML changes.
- Webview `Ctrl/Cmd+S` is intercepted in capture-phase keydown and posted as
  `save`; VS Code command keybinding `descript.save` covers focus outside the
  webview. `Esc` leaves drawing mode and cancels active gestures.
- `supportsMultipleEditorsPerDocument` is `false`; annotation JSON is read on open
  and not watched live; one active session receives commands via `activeSession`.
- Provider preserves reconciled in-memory annotations if persisting updated anchors
  fails during load, opens the document anyway, and sends a startup warning notice.
  Corrupt loads show a warning and backup path logging in the `Descript` output
  channel.
- `npm test` also discovers `.test-out/test/helpers.js` as an empty passing test
  file; that is expected.
- Existing code editing/theme settings are inherited from `editor.*` live;
  extension settings are only `descript.defaultStrokeColor` and
  `descript.defaultStrokeWidth`.
