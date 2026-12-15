# Developing Descript

This guide covers local setup, debugging inside VS Code, the browser demo, automated tests, and packaging.

## Prerequisites

- **Node.js 18+** and npm for building and testing. **Node 20+ is required for packaging and publishing**: `@vscode/vsce` 3.x declares `engines.node >= 20` and crashes on Node 18.17 with `ReferenceError: File is not defined`. Use Node 20 LTS (or newer) when running `vsce package` / `vsce publish`.
- **VS Code 1.90 or newer** for running the extension (`engines.vscode` is `^1.90.0`).
- Optional for browser QA scripts: Microsoft Edge (Chromium) and `playwright-core` (not a declared dependency; see [Browser demo and QA](#browser-demo-and-qa)).

No global VS Code extension generator is needed; everything is checked in.

## Install and build

```bash
npm install
npm run compile
```

`npm run compile` runs `tsc --noEmit` and then `node esbuild.mjs`, producing:

- `dist/extension.js` — extension host bundle (CJS, `vscode` external)
- `dist/webview.js` and `dist/webview.css` — webview bundle (IIFE)
- `demo/dist/demo.js` and `demo/dist/demo.css` — dev-only browser demo

`npm run watch` rebuilds the extension, webview, and demo on change. VS Code's default build task starts it for you.

### npm scripts

| Script | What it does |
| --- | --- |
| `npm run compile` | Typecheck all of `src/**` and `demo/**`, then build extension, webview, and demo. |
| `npm run watch` | Same builds in watch mode (esbuild contexts). |
| `npm run check-types` | `tsc --noEmit` only. Does not typecheck `test/`. |
| `npm test` | Compile tests with `tsconfig.test.json` into `.test-out/` and run `node --test .test-out`. |
| `npm run test:compile` | Compile tests only. |
| `npm run demo` | Serve `demo/` at `http://127.0.0.1:4173/` (see below). |
| `npm run package` | Production build (`--production`: minified, no demo, no sourcemaps). |
| `npm run vsce:package` | Production build, then `vsce package --no-dependencies`. |
| `npm run vsce:publish` | Production build, then `vsce publish --no-dependencies`. |

## Debugging in VS Code (F5)

The repository contains launch configurations in `.vscode/launch.json` and tasks in `.vscode/tasks.json`.

1. Open the repository root (`E:\Descript` or your checkout) in VS Code.
2. Press `F5` and choose **Run Descript Extension**.
   - It starts the `npm: watch` background task.
   - It launches an Extension Development Host with `${workspaceFolder}/sample` as the workspace, because `sample/` is seeded with annotations.
3. In the Extension Development Host, open `sample/src/checkout.ts`.
4. Press `Ctrl+Alt+D` (Cmd+Alt+D on macOS) or run **Descript: Open Visual Canvas Beside** from the Command Palette. The canvas opens beside the native editor and should switch to **Companion** mode.
5. To edit code inside the canvas instead, close the native editor tab for that file (the canvas returns to Canvas mode), or run **Descript: Open Visual Canvas** without a native editor open.

There is also **Run Descript Extension (no sample workspace)** if you want to pick your own folder.

### What to try in the sample workspace

`sample/src/checkout.ts` has seven annotations:

- a dashed rectangle around `CheckoutPipeline` (with a text callout),
- a sticky note near the authorization guard,
- an arrow and a hand-drawn circle,
- an attached screenshot image,
- one intentionally **orphaned** annotation.

Exercise these paths:

1. **Companion mode:** With the canvas beside the native editor, the toolbar pill reads **Companion**. Typing in the canvas should be blocked (CodeMirror is read-only, and the host rejects edits). Edit in the native editor instead; annotations should shift when you insert lines above them and the canvas should follow the native editor's scroll.
2. **Anchor editing:** Delete the `prepare(...)` method or the whole class in the native editor. Its annotations should become orphaned (warning styling + banner) but remain visible and stored. Press `Ctrl+Z` in the native editor; the annotation should recover to its original lines if the fingerprint matches. Alternatively select the orphan and click **Re-anchor** in the banner (it attaches to the cursor line; in companion mode put the cursor on the target line in the native editor first, or move the cursor in the canvas).
3. **Canvas mode:** Close the native editor tab for `checkout.ts`. The canvas becomes editable. Type in the canvas and confirm the native editor (reopened beside it, or the Explorer's dirty dot) reflects the change and VS Code's save (`Ctrl+S`) persists it.
4. **Drawing:** Draw rectangles, ellipses, arrows, freehand strokes, text, and sticky notes. Select, move, resize, nudge with arrow keys, change style in the Style panel, erase with the eraser, undo/redo with `Ctrl+Z` / `Ctrl+Shift+Z`.
5. **Images:** Paste a screenshot from the clipboard, drag-drop an image file, or click **Add image**. Check that a content-addressed file appears in `sample/.descript/assets/`.
6. **Orphan recovery by undo:** Delete an annotated line, watch the annotation orphan, then undo in the source editor and watch it snap back.
7. **File rename:** Rename `src/checkout.ts` to `src/checkout-pipeline.ts` in the Explorer. The file under `.descript/files/src/` and its `document.path` should be updated, and the annotation total should remain 7.
8. **Explorer and status bar:** Open the Descript activity-bar view to navigate annotations; check the status bar shows the count and the orphan warning.
9. **Cleanup:** Delete the image annotation and run **Descript: Clean Up Unused Assets**; the unreferenced asset should be removed. Delete all annotations for a file and confirm its `.descript` record disappears (and `.descript/` itself disappears when nothing remains).
10. **Themes and sizing:** Switch between dark, light, and high-contrast themes; resize the canvas narrow and wide; change `editor.fontSize` and `descript.annotationFontScale`.

Reset the sample if you change it while testing:

```bash
git checkout -- sample   # if the repository is under git
```

or re-create `sample/src/checkout.ts` edits manually (the seeded annotation JSON lives in `sample/.descript/`).

### Where to set breakpoints

- Extension host code runs from `dist/extension.js` (inline sourcemaps in development builds) and `src/host/**`, `src/core/**`, `src/storage/**`.
- Webview code runs in the webview context. Open the webview developer tools from the Command Palette in the Extension Development Host with **Developer: Open Webview Developer Tools**; console output and `debugger` statements work there. Webview `console.log` is also visible there; uncaught errors are forwarded to the `Descript` output channel when reported via the protocol.
- Use the `Descript` output channel to inspect host logs, validation warnings, and repair/backup events.

## Tests

```bash
npm test
```

This compiles `src/shared`, `src/core`, `src/storage`, and `test/` with `tsconfig.test.json` into `.test-out/` and runs Node's test runner. Expected: **37 passing tests** (plus the empty `helpers.js` file discovered as an empty passing test, which is normal).

Run a single test file:

```bash
npm run test:compile
node --test .test-out/test/anchoring.test.js
```

Filter by test name:

```bash
node --test --test-name-pattern "orphan" .test-out/test/anchoring.test.js
```

`npm run check-types` covers `src/**` and `demo/**` only; `test:compile` uses `tsconfig.test.json` to typecheck and emit the tests, so type errors in `test/` still fail `npm test`.

### What is covered by unit tests

- `test/anchoring.test.ts` (17 tests): capture/normalization, line insertion/deletion, rename/move fuzzy resolution, far-away moved + renamed blocks, orphan creation and undo recovery, duplicate disambiguation, blank lines, load-time validation, multi-line and partial-line spans, re-anchor, similarity ranking, context building.
- `test/storage.test.ts` (13 tests): path encoding round-trips, no-op reads, portable layout, zero-annotation pruning, corrupt JSON backup, partial repair backup, asset dedupe/validation, cleanup safety, file/folder renames, manifest rebuild, missing files, asset path confinement.
- `test/validation.test.ts` (6 tests): valid/invalid payloads, pencil points, unsafe style repair, image asset paths, future schema refusal, webview message protocol parsing.

## Browser demo and QA

The browser demo mounts the **real** `DescriptApp` webview code with a mock transport and a realistic TypeScript sample (`demo/main.ts`). It is built by `npm run compile` (or `watch`) and is not shipped in the VSIX.

```bash
npm run compile
npm run demo        # http://127.0.0.1:4173/
```

`demo/serve.mjs` is a tiny static file server for `demo/` (default port 4173; pass a port as the first argument or set `PORT`). Open the URL in a browser to interact with the canvas without VS Code.

Demo query parameters:

| URL | Shows |
| --- | --- |
| `/` | Full demo with eight seeded annotations, including an orphan. |
| `/?empty=1` | Empty state with the welcome card. |
| `/?companion=1` | Read-only companion mode (as if the native editor were visible). |
| `/?scroll=600` | Initial scroll offset in pixels. |
| `/?clean=1` | Hides the seeded orphan (used for the README hero screenshot). |

`window.__descriptDemo` exposes the app instance for scripting.

### Playwright QA scripts

`demo/qa.mjs`, `demo/inspect.mjs`, and `demo/responsive.mjs` use `playwright-core` (not declared in `package.json` to keep installs lean) and headless Edge. On this machine the Edge path is `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`; adjust the `executablePath` in the scripts if yours differs.

```bash
npm install --no-save playwright-core
npm run demo          # in another terminal
node demo/qa.mjs
node demo/responsive.mjs
node demo/inspect.mjs
```

- `qa.mjs` drives the full interaction suite (35 checks: selection/move/resize, drawing, undo/redo, text and note creation, style swatches, eraser, image add, clear-all confirmation + undo, orphan re-anchor, layer toggle, help, scroll persistence, code edit sync, paste image, companion read-only enforcement, console/page errors). It writes screenshots to `demo/qa/` (git-ignored).
- `responsive.mjs` captures narrow/medium/wide viewport screenshots into `demo/qa/`.
- `inspect.mjs` is a small diagnostic script that draws a rectangle and text, then prints selection/geometry state and saves `demo/qa/inspect.png` for manual inspection.
- `DESCRIPT_DEMO_URL` overrides the default URL in all three scripts (for example when serving on another port).

The QA scripts are internal development tools; they are excluded from packaging (`.vscodeignore` ignores `demo/**`).

## Coding guidelines and invariants

- **Keep pure logic pure.** `src/shared`, `src/core`, and `src/storage` must not import `vscode` or touch the DOM. Add new testable logic there, not in `src/host` or `src/webview`.
- **Never silently drop orphaned annotations.** Anchoring, validation repair, cleanup, and UI code must preserve orphaned annotations; only explicit user actions (delete, clear all, remove data for missing files) remove them.
- **Protocol changes require both sides.** Add the message to the host→webview or webview→host unions in `src/shared/protocol.ts`, extend `parseWebviewMessage()` and its length/shape bounds for inbound messages, and handle it in `CanvasSession` / `DescriptApp`. The host validates every annotation payload with `validateAnnotationPayload()`.
- **Storage invariants:** reading creates nothing; saving zero annotations prunes storage; corrupt/invalid JSON is backed up to `.corrupt-*` and never silently overwritten; writes are atomic; asset cleanup refuses to run when any annotation file is corrupt or unexpected; asset paths stay directly under `assets/`.
- **Rebuild after webview/CSS changes.** `src/host/html.ts` loads `dist/webview.js` and `dist/webview.css`. `npm run watch` handles this; a one-off `npm run compile` is needed otherwise.
- **No runtime dependencies.** Everything is bundled by esbuild into `dist/`; the packaged extension has no `dependencies` to install.
- **No extra state in source files.** Annotations never modify source files; keep all new metadata in `.descript/` with schema versioning (`SCHEMA_VERSION` in `src/shared/model.ts`) when changing the format.

### Adding a new shape tool

1. Add the kind to `ShapeKind`, `SHAPE_KINDS`, `shapeLabel()` in `src/shared/model.ts` (and validation rules if it carries extra fields such as `points`).
2. Add rendering and hit testing in `src/webview/overlay.ts`.
3. Add drawing interaction/geometry in `src/webview/app.ts` (draft building, constraints) and the toolbar entry/icon in `src/webview/toolbar.ts` / `icons.ts`.
4. Update `TOOL_SHORTCUTS` in `app.ts`, the help popover, and the README tool table.
5. Add tests for validation and any anchoring implications.

### Adding a setting

1. Add the property to `contributes.configuration` in `package.json` with type, default, and bounds.
2. Read and clamp it in `src/host/util.ts` (`webviewConfigFor` or the relevant helper) and add it to `WebviewConfig` in `src/shared/protocol.ts`.
3. Apply it in `DescriptApp.applyConfig()` / `CanvasEditor.setConfig()` or the host code that needs it, and document it in the README settings table.

## Packaging

```bash
npm run package                          # production bundles
npx vsce package --no-dependencies       # creates descript-0.1.0.vsix
```

`.vscodeignore` excludes `src/`, `docs/`, `demo/`, `sample/`, `test/`, `scripts/`, `node_modules/`, config/build files, source maps, and the README screenshot so the VSIX contains only the runtime bundles, manifest essentials, icons, README, CHANGELOG, and LICENSE. Inspect the file list with:

```bash
npx vsce ls --no-dependencies
```

See [`PUBLISHING.md`](PUBLISHING.md) for the release checklist.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Canvas opens blank or shows the boot screen forever | Rebuild the webview (`npm run compile` or ensure the watch task is running); check the `Descript` output channel and **Developer: Open Webview Developer Tools**. |
| Canvas shows "Descript needs a workspace folder" | The file is outside a workspace folder, is untitled, or uses a non-`file` scheme (virtual workspace). Open a local folder and use a file inside it. |
| Code typing in the canvas is blocked | A native editor for the same file is visible — the canvas is in **Companion** mode by design. Edit in the native editor, or close it to return to Canvas mode. |
| Edits conflict / "document changed elsewhere" toast | Another editor changed the document while a canvas edit was in flight. The canvas resets to the authoritative text; reapply the edit. |
| `vsce` crashes with `ReferenceError: File is not defined` or refuses to run | `@vscode/vsce` 3.x requires Node 20+. Switch to Node 20 LTS (or newer) and rerun packaging/publishing. Building and unit tests still work on Node 18. |
| QA scripts fail to launch a browser | Install Edge, verify the hardcoded `executablePath` in the script matches your machine, and run `npm install --no-save playwright-core`. |
| Demo page 404s or shows a blank page | Run `npm run compile` first (demo assets live in `demo/dist/`), then `npm run demo`. |
| Port 4173 is in use | Stop the other process, or run `node demo/serve.mjs 4180` and set `DESCRIPT_DEMO_URL=http://127.0.0.1:4180/` for the QA scripts. |
| Annotations missing after external git operation | Reopen the canvas or run **Descript: Refresh Annotations**. On load, anchors are re-validated against the current file; unrecoverable ones are shown as orphaned rather than deleted. |
