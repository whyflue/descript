# Descript

**Freehand notes, anchored to your code.**

English · [Русский](README.ru.md) · [GitHub](https://github.com/whyflue/descript)

Descript is a VS Code extension that turns supported source files into an editable
**Descript Editor**: a custom text editor built on a self-contained Monaco Editor
with a transparent SVG drawing layer above it. Draw freehand strokes directly over
your code. Every stroke is anchored to the line where you started drawing, not to
screen pixels, so it follows its code while you scroll, resize the panel, change
font metrics, or edit lines above it.

Code editing still belongs to VS Code: the extension host owns the real
`TextDocument`, and Descript synchronizes Monaco edits through `WorkspaceEdit` and
pushes external document changes back into Monaco. Annotations live separately in
`.descript/annotations/`; source files are never modified with drawing metadata.

![Descript Editor showing a freehand stroke anchored around lines 34-41 of a TypeScript checkout pipeline, with one orphaned annotation preserved in the toolbar](media/screenshot.png)

> **v0.2.0 is an architecture-first MVP.** It intentionally narrows the product to
> code editing plus anchored freehand drawing. The richer v0.1.0 canvas tools were
> removed rather than ported onto the new architecture; see [Limitations](#limitations).

## What works

- **Custom text editor by default.** Descript registers `descript.editor` with
  `priority: "default"` for common source, config, markup, style, and docs files.
  Use **Reopen Editor With...** anytime to switch back to VS Code's standard Text
  Editor.
- **Real code editing in Monaco.** Line numbers, syntax highlighting, folding,
  selection, multiple cursors, undo/redo, find/replace, scrolling, and basic
  language services run in the webview. Edits update the underlying VS Code
  document, dirty indicator, save, and external edits without echo loops or lost
  local input.
- **Freehand drawing.** Toggle drawing mode from the toolbar or with
  `Ctrl+Alt+D` / `Cmd+Alt+D`, then press and drag with the left mouse button. The
  live stroke follows the pointer across lines; releasing finishes it and saves
  immediately.
- **Anchors attached to the starting line.** A stroke can travel many lines below
  or above where it started and still remain attached to its anchor line. Anchor
  data includes the 1-based line and 0-based column, whitespace-normalized line
  text, an FNV-1a fingerprint, two context lines before and after, the original
  line number, orphan state/reason, and resolution confidence.
- **Edit-aware attachment.** Insertions/deletions above an anchor shift it
  immediately. Fuzzy line + context matching follows moved or moderately renamed
  code. When the anchored code is deleted or substantially rewritten, the
  annotation is marked `orphaned`, hidden from the overlay, kept in storage, and
  shown in the toolbar's orphan badge. Undoing the edit can recover it.
- **Drawing geometry stored relative to the anchor.** Points are stored as
  `x` in character cells and `y` in line heights relative to the anchor line's
  text origin. Rendering recomputes pixels from current Monaco geometry and font
  metrics, so scrolling, resizing, word wrap, font size/line-height changes, and
  edits above the anchor never leave strokes at stale screen coordinates.
- **Annotations stored outside source files.** Per-file JSON lives at
  `.descript/annotations/<encoded workspace-relative path>.json`. Autosave runs
  after every stroke, an empty overlay is shown when no annotations exist, and
  saving zero annotations removes the entry and prunes empty directories.
- **Safe persistence.** Reads create nothing. Invalid or corrupt JSON is moved to
  a `.corrupt-<timestamp>` backup before anything is overwritten or removed, both
  on load and when detected before a write. Writes use a temporary file plus
  rename, serialized per annotation file, and loaded/written data is re-validated.
- **Minimal, theme-aware UI.** A single toolbar row contains the brand badge,
  orphan count, status text, and **Draw** toggle. Colors come from live VS Code
  theme CSS variables for light, dark, high-contrast, and high-contrast-light
  themes. Editor settings such as font family, font size, line height, ligatures,
  tab size, word wrap, minimap, and scroll-beyond-last-line are inherited from
  VS Code.
- **Local only.** No runtime dependencies, telemetry, or network requests.

## Quick start

### From the repository (Extension Development Host)

```bash
npm install
npm run compile   # optional: F5 starts the watch task
```

Open this repository in VS Code, press `F5`, and choose **Run Descript Extension**.
The launch configuration opens the `sample/` workspace. Open
`sample/src/checkout.ts`; it opens in the Descript Editor by default with two
seeded annotations: one healthy frame around the reservation/payment block and one
intentionally orphaned annotation.

1. Click **Draw** (or press `Ctrl+Alt+D` / `Cmd+Alt+D`) and drag with the left
   mouse button across several lines. The status changes to `Anchored to line N`
   while drawing; release to save.
2. Scroll, resize the editor, change `editor.fontSize` or `editor.lineHeight`, or
   press `Enter` above line 34. The seeded frame follows line 34.
3. Delete or substantially rewrite line 34. The frame disappears and the toolbar
   shows **1 orphaned** (the second seeded annotation is already orphaned). Undo
   the edit and the frame returns.
4. Check `.descript/annotations/src/checkout.ts.json` to see the saved JSON. The
   source file itself is never touched by annotation storage.

If you want to start the development host from a terminal without F5:

```bash
code --extensionDevelopmentPath="$PWD" \
  --user-data-dir="$TMPDIR/descript-dev" \
  --extensions-dir="$TMPDIR/descript-dev-ext" \
  "$PWD/sample"
```

On Windows PowerShell, use `%TEMP%` paths and `$PWD` equivalents, for example:

```powershell
code --extensionDevelopmentPath="$PWD" `
  --user-data-dir="$env:TEMP\descript-dev" `
  --extensions-dir="$env:TEMP\descript-dev-ext" `
  "$PWD\sample"
```

See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) for debugging, tests, worker/CSP
details, and packaging.

### Controls

| Action | How |
| --- | --- |
| Toggle drawing mode | **Draw** toolbar button, `Ctrl+Alt+D` (`Cmd+Alt+D` on macOS), or **Descript: Toggle Drawing Mode** |
| Draw a freehand stroke | In drawing mode, press and drag with the primary (left) mouse button on the code |
| Finish and save a stroke | Release the mouse button (saved automatically to `.descript/annotations/`) |
| Leave drawing mode | Click **Draw** again, press `Ctrl+Alt+D` again, or press `Esc` while the webview has focus |
| Save the source document | `Ctrl+S` / `Cmd+S` (routed to the real `vscode.TextDocument`) |
| Switch to the standard editor | Command Palette: **Reopen Editor With...** -> **Text Editor** |

## Storage format

Annotation layout:

```text
<workspace>/
  src/checkout.ts
  .descript/
    annotations/
      src/
        checkout.ts.json
```

The workspace-relative source path is preserved as human-readable directories,
with every path segment percent-encoded for characters illegal on Windows or
reserved device names. This is collision-safe: for example, a Windows-reserved
name such as `con.ts` cannot collide with a literal `%63on.ts` entry. Paths that
escape the workspace are rejected.

Each annotation file is schema version 1:

```json
{
  "schemaVersion": 1,
  "generator": "descript/0.2.0",
  "document": { "path": "src/checkout.ts" },
  "updatedAt": "2026-12-16T00:00:00.000Z",
  "annotations": [
    {
      "id": "4d8f2a3c-7e5b-4c1e-9a51-6f0f8b1d2c77",
      "type": "freehand",
      "anchor": {
        "line": 34,
        "column": 4,
        "lineText": "const reservation = await this.inventory.reserve(cart.items);",
        "fingerprint": "119d61f7",
        "contextBefore": ["const total = roundCurrency(subtotal * (1 + TAX_RATE));", ""],
        "contextAfter": ["try {", "const receipt = await this.payments.authorize({"],
        "originalLine": 34,
        "orphaned": false,
        "confidence": 1
      },
      "points": [
        { "x": 3, "y": -0.1 },
        { "x": 8, "y": -0.2 }
      ],
      "style": { "color": "#8B5CF6", "strokeWidth": 2 },
      "createdAt": "2026-12-16T00:00:00.000Z",
      "updatedAt": "2026-12-16T00:00:00.000Z"
    }
  ]
}
```

- `anchor.line` is 1-based and `anchor.column` is 0-based, matching VS Code.
- `anchor.lineText`, context arrays, and `fingerprint` describe what the code
  looked like when captured. They are preserved for an orphaned anchor so undo or
  restoring the line can recover it; a fresh capture replaces them when a match is
  accepted.
- `orphaned: true` carries `orphanReason` (`deleted`, `changed`, or `unmatched`).
- `points[].x` is in character cells from the anchor line's text origin;
  `points[].y` is in line heights from the top of the anchor line. The data does
  not depend on window pixels.
- `style.color` is `#rgb` or `#rrggbb`; `style.strokeWidth` is in CSS pixels
  (0.5 to 32).
- Invalid JSON, an unknown schema version, or malformed fields cause the existing
  file to be backed up as `*.corrupt-<timestamp>` before a fresh file is written.
  Limits are 2,000 annotations per file, 6,000 points per stroke, and 20,000,000
  characters per document.

## Settings

Descript reads the relevant standard `editor.*` settings (including
language-specific overrides) live while the editor is open, and adds two
extension settings:

| Setting | Default | Description |
| --- | --- | --- |
| `descript.defaultStrokeColor` | `#F97316` | Default color for new freehand strokes (`#rgb` or `#rrggbb`). |
| `descript.defaultStrokeWidth` | `3` | Default width in CSS pixels for new strokes (0.5-32). |

Inherited editor settings: `editor.fontFamily`, `editor.fontSize`,
`editor.lineHeight`, `editor.tabSize`, `editor.insertSpaces`,
`editor.fontLigatures`, `editor.wordWrap`, `editor.wordWrapColumn`,
`editor.minimap.enabled`, and `editor.scrollBeyondLastLine`. Changes update the
open editor without reopening the file.

## Architecture at a glance

```text
extension host (Node / VS Code APIs)             webview (browser)
--------------------------------------           -------------------------------
CustomTextEditorProvider (descript.editor)
  owns real vscode.TextDocument   <-- protocol -->  DocumentSync
  WorkspaceEdit / onDidChangeTextDocument             |
  anchor reconciliation                                 v
  AnnotationStorage (.descript)                    Monaco EditorHost (model + view)
  editor settings + theme kind                     DrawingOverlay (SVG, above Monaco)
                                                     FreehandController (pointer input)
```

- **Stable APIs only.** No private VS Code APIs, native-editor DOM injection, or
  decorations for drawing. The supported route is a custom text editor with its
  own code view and an overlay sibling.
- **Monaco owns code display/editing; SVG owns drawing.** The transparent SVG
  overlay covers Monaco, sets `pointer-events: none` when drawing is off, and
  captures pointer events when drawing is on.
- **Bounded, validated protocol.** All host/webview messages are plain objects in
  `src/shared/protocol.ts`; every inbound webview message is parsed with
  `parseWebviewMessage()`, and stored/loaded annotation data is validated with
  `validateAnnotationDocument()`.
- **Smooth sync under concurrency.** At most one edit request is in flight and
  carries the host document version it was based on. External updates and resyncs
  rebase unacknowledged local input onto host text instead of overwriting it.
- **Monaco workers work under webview CSP.** Monaco 0.58 workers are bundled by
  esbuild (`dist/workers/*.js`). A nonce inline bootstrap defines
  `MonacoEnvironment.getWorker`: it tries a direct classic `Worker(url)` and falls
  back in real VS Code webviews to a same-origin blob shim using `importScripts`
  because resource CDN workers are cross-origin. The CSP allows the boot/loader
  script nonce, the webview `cspSource`, and `blob:` workers.

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design, protocol
state machine, anchoring rules, and storage invariants.

## Validation

- `npm test` - 61 passing tests (60 cases across anchoring, geometry, languages,
  text diffing/rebasing, storage, validation, and HTML/CSP/worker bootstrap, plus
  the empty `helpers.js` file discovered by Node's test runner).
- `npm run check-types` - TypeScript check across `src/**`.
- `npm run compile` - extension host bundle, webview JS/CSS, and five Monaco
  worker bundles.
- `npm run package` - production minified bundles.
- Real VS Code Extension Development Host smoke-tested for default custom-editor
  opening, Monaco rendering, worker startup under the real webview CSP, drawing,
  local edit dirty/save, external disk edit sync, and annotation autosave. See
  [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Limitations

This MVP is deliberately narrow:

- **Freehand only.** There are no arrows, shapes, text notes, sticky notes,
  images/screenshots, eraser, selection/move/resize tools, styling panel, or
  annotation undo/redo history. Stroke color and width come from settings
  (`descript.defaultStrokeColor`, `descript.defaultStrokeWidth`).
- **No annotation management UI.** Strokes cannot be selected, moved, re-anchored,
  or deleted in the editor. Orphaned annotations stay hidden in the overlay and
  count in the toolbar badge; remove or edit the JSON file (close/reopen the
  editor to reload) to manage them manually. Recovering a deleted line or undoing
  the edit can restore an orphan automatically.
- **No native-editor companion mode.** Descript is its own custom editor; it does
  not open beside the native editor or mirror its scroll. Use **Reopen Editor
  With...** to switch views. Because custom-editor priority is `default`,
  supported files open in Descript unless another default is configured via
  `workbench.editorAssociations`.
- **Local workspaces only.** Files must be inside a local workspace folder using
  the `file` scheme. Untitled files, files outside any workspace folder, and
  virtual workspaces get an explanatory error page and can be opened with the
  standard Text Editor. Storage is fixed to `.descript/` in the workspace folder;
  there is no configurable storage directory or multi-root-specific UI (each
  workspace folder still uses its own `.descript/`).
- **Standalone language support, not full VS Code.** Monaco uses the document's
  language id mapped to its bundled tokenizers/workers. Syntax highlighting, basic
  editing, and standalone language services work, but workspace-wide project
  context (tsconfig/path aliases/imports from other files, full LSP IntelliSense,
  refactors, diagnostics from other extensions) is not available. Unknown
  languages fall back to plaintext. JSX is enabled for TypeScript workers.
- **Single editor session per document.** `supportsMultipleEditorsPerDocument` is
  `false`. Annotation JSON is read when the custom editor opens; external edits to
  the JSON are not watched live (reopen the editor to reload). Other VS Code
  windows do not receive live annotation updates.
- **MVP sync scope.** Text sync sends full-text edit payloads with a single-range
  diff and a 20-million-character document cap; it favors correctness and
  simplicity over minimal bandwidth for very large files.
- **No migration from v0.1.0 data.** The old `.descript/files/` + `manifest.json`
  + `assets/` format is replaced by `.descript/annotations/*.json`; old v0.1.0
  records are not read or converted. Schema version 1 is the current format.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) - architecture, protocol, sync,
  geometry, anchoring, storage, security, and invariants.
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) - local setup, Extension Development
  Host run/test instructions, tests, debugging, packaging, and troubleshooting.
- [`docs/PUBLISHING.md`](docs/PUBLISHING.md) - Marketplace release plan.
- [`CHANGELOG.md`](CHANGELOG.md) - release history.
- [`sample/README.md`](sample/README.md) - guided tour of the seeded sample
  workspace.

## License

[MIT](LICENSE) © Descript Labs
