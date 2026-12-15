# AGENTS.md

VS Code extension (`descript\
` custom editor) that draws annotations over source files. TypeScript, bundled with esbuild, no runtime dependencies.

## Commands

- `npm run compile` — `check-types` + build `dist/extension.js`, `dist/webview.js/.css`, and the dev-only browser demo (`demo/dist/`).
- `npm run watch` — rebuild extension, webview, and demo on change. VS Code F5 uses this task and opens the `sample/` workspace.
- `npm run check-types` — `tsc --noEmit` over `src/**` and `demo/**` (does not typecheck `test/`).
- `npm test` — compile tests with `tsconfig.test.json` into `.test-out/` then `node --test .test-out`.
- Single test: `npm run test:compile && node --test .test-out/test/anchoring.test.js` (add `--test-name-pattern "..."` to filter).
- `npm run package` — production build (minified, no demo); `vsce:package` / `vsce:publish` package with `--no-dependencies`. No lint or formatter is configured.
- `npm run demo` — serves `demo/` at `http://127.0.0.1:4173/` (`node demo/serve.mjs [port]`); query flags `?empty=1`, `?companion=1`, `?scroll=<px>`, `?clean=1` (hides the seeded orphan, used for the README screenshot).

## Architecture

- `src/core/`, `src/storage/`, `src/shared/` are VS Code- and DOM-free so they run in plain Node; `tsconfig.test.json` compiles only `src/shared`, `src/core`, `src/storage`, and `test` (which uses `node:test` / `node:assert/strict`). Keep new unit-tested logic out of `src/host` and `src/webview`; they have no unit tests.
- `src/host/` is VS Code glue: `extension.ts` activates commands/watchers; `descriptEditorProvider.ts` owns the custom editor and `CanvasSession` (document sync, edit/annotation commits, companion read-only mode when the native editor is visible beside the canvas); `annotationService.ts` owns per-workspace-folder stores and serialized writes.
- `src/webview/` is the browser UI bundled as an IIFE: CodeMirror editor (`editor.ts`), overlay rendering/hit-testing (`overlay.ts`), toolbar, app state/history (`app.ts`), and `styles.css`. Host and webview communicate only via messages in `src/shared/protocol.ts`.
- Trust boundary: `parseWebviewMessage()` in `protocol.ts` and validators in `src/shared/validation.ts`. When adding a message type, update the union and parser; the host validates all webview input, and the store re-validates on load.
- Anchors (`src/core/anchoring.ts`) store 1-based lines, 0-based columns, and whitespace-normalized line/context/block fingerprints. Dirty anchors are re-resolved with fuzzy matching; when code cannot be matched the anchor is marked `orphaned` and preserved (never dropped) so undo can recover it or the user can re-anchor. Do not add code paths that silently delete orphaned annotations.
- Annotation persistence is separate from source files: `.descript/` (or `descript.storageDirectory`) holds `files/<encoded relative path>.descript.json`, content-addressed `assets/`, and `manifest.json`. Reading creates nothing; saving zero annotations removes the per-file entry and prunes empty storage. Corrupt/invalid JSON is backed up as `.corrupt-*` and never silently overwritten; writes use atomic temp+rename; asset cleanup refuses to run on corrupt/unexpected data. Preserve these invariants.
- `sample/` is the seeded dev workspace (contains one intentionally orphaned annotation); `sample/README.md` explains the flow. `demo/` mounts the same `DescriptApp` with a mock transport and exposes `window.__descriptDemo` for scripts. `demo/qa.mjs`, `inspect.mjs`, and `responsive.mjs` expect a static server at `http://127.0.0.1:4173/` (`DESCRIPT_DEMO_URL` overrides in all three), import the undeclared `playwright-core` package, hardcode the Windows Edge executable path, and write screenshots to `demo/qa/` (git-ignored).

## Gotchas

- `src/host/html.ts` loads `dist/webview.js` and `dist/webview.css`; rebuild (`compile`/`watch`) after webview or CSS changes. CSS is emitted by esbuild because `main.ts` and `demo/main.ts` import `styles.css`.
- Storage paths percent-encode unsafe/Windows-reserved segments per path component (`storage/paths.ts`) and reject any path escaping the workspace. Asset paths must stay directly under `assets/` (no nested folders), enforced by `sanitizeAssetPath`.
- `npm test` also discovers `.test-out/test/helpers.js` as an empty passing test file; that is expected.
