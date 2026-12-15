# Descript

**Visualize your code.**

English · [Русский](README.ru.md) · [GitHub](https://github.com/whyflue/descript)

Descript is a VS Code extension that lets you draw, annotate, and attach screenshots directly over your source code. Annotations are anchored to the code beneath them — not to the viewport — so they move with scrolling, follow inserted and deleted lines, and survive refactors. When the code underneath disappears, Descript keeps the annotation and marks it **orphaned** instead of silently deleting it.

![Descript canvas showing a checkout pipeline with a dashed rectangle around a class, a text callout, a sticky note, an arrow, a hand-drawn circle, and an attached screenshot](media/screenshot.png)

## Why Descript

- **Think in pictures, right next to the code.** Sketch a control flow, circle a bug, arrow from a check to the branch it guards, or pin a screenshot to the line that renders it.
- **Anchored, not painted on.** Every annotation stores line/column positions plus a whitespace-normalized fingerprint of the line, its neighborhood, and the anchored block. Edits shift annotations immediately; renamed or moved blocks are re-matched with fuzzy scoring; unrecoverable anchors become orphaned and can be re-anchored or recovered by undo.
- **The source file is never modified.** Annotations live in a separate `.descript/` directory, shaped for clean Git diffs.
- **The native editor stays primary.** Run the Descript canvas beside the real VS Code editor. When both are visible, the canvas becomes a live, read-only **companion** that follows the native editor's scroll while you edit code in VS Code.
- **No runtime dependencies, no telemetry, no network calls.** Everything is local to your workspace.

## Features

### Annotation tools

| Tool | Shortcut | What it does |
| --- | --- | --- |
| Select | `V` | Select, move, and resize annotations. Drag inside a selected shape to move it; drag a handle to resize. |
| Freehand | `P` | Draw a smooth freehand stroke. |
| Line | `L` | Draw a straight line. |
| Arrow | `A` | Draw an arrow with an end head or heads on both ends. |
| Rectangle | `R` | Draw a rectangle, optionally filled and dashed/dotted. |
| Ellipse | `O` | Draw an ellipse, optionally filled and dashed/dotted. |
| Text | `T` | Click to place a text annotation and type inline. |
| Sticky note | `N` | Place a paper-style sticky note with automatically contrasting text. |
| Eraser | `E` | Click an annotation to remove it. |
| Image | toolbar / paste / drop | Add a PNG, JPEG, GIF, or WebP screenshot. |

Hold `Shift` while dragging to constrain shapes (squares, circles, 45° lines, or straight freehand strokes). With an annotation selected, use the arrow keys to nudge it (`Shift` moves 5 steps) and `Enter` to edit text or note content.

### Styling

Open the **Style** panel from the floating toolbar to control:

- stroke color (10-color palette plus a custom color picker)
- stroke width (0.5–20 px) and opacity (5–100%)
- line style: solid, dashed, or dotted
- fill on/off, fill color, and fill opacity
- font size for text and notes (8–48 px)
- arrow heads: end only or both ends

Style changes apply to the current selection or become the default for the next annotation. **Clear all** removes every annotation from the current file.

### Images and screenshots

- Paste an image from the clipboard with `Ctrl/Cmd+V`.
- Drag and drop an image file onto the canvas.
- Use **Add image** in the toolbar, or run **Descript: Add Image or Screenshot** from the Command Palette.

Images are validated by magic bytes (not just the declared MIME type), stored content-addressed and deduplicated under `.descript/assets/`, and referenced by annotation. The default per-image limit is 15 MB and can be changed with `descript.maxAssetSizeMB`.

### Selection, history, and layers

- Move and resize with handles; annotations use column and line-height units, so they scale with editor font changes and zoom.
- Undo/redo for annotation changes: `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` (or `Ctrl+Y`), or the toolbar buttons.
- Code editing in the canvas has its own CodeMirror history; the two histories are intentionally separate.
- Toggle the annotation layer on/off with the eye button, or run **Descript: Toggle Annotation Layer**.
- Press `?` to open the in-canvas shortcut reference.
- **Re-anchor** an orphaned annotation: select it, then use the **Re-anchor** action in its warning banner (or **Descript: Re-anchor Selected Annotation to Cursor**). It attaches to the selected line or the native editor's cursor line.

### Companion mode

Open the canvas with **Descript: Open Visual Canvas Beside** (`Ctrl+Alt+D` / `Cmd+Alt+D` while in the native editor) and keep the source editor next to it:

- The canvas automatically switches to **Companion** mode (shown in the toolbar pill) and becomes read-only for *code edits* — the native editor is the single source of truth.
- Annotation tools remain fully usable while the native editor has focus for code.
- If `descript.syncNativeEditorScroll` is enabled, the canvas follows the native editor's visible range.
- Scroll back to the native editor with one click from the canvas, or run **Descript: Open Source Editor**.

When the native editor for that file is closed, the canvas automatically returns to editable Canvas mode.

### Workspace integration

- **Annotations view** in the activity bar: files with annotations grouped by workspace folder, with annotation counts, orphan warnings, and per-annotation navigation. Clicking an annotation opens the canvas and selects it.
- **Status bar item**: annotation and orphan counts for the focused canvas or native editor; click to open or focus the canvas.
- **Renaming/moving files and folders** moves the matching annotation files and updates the manifest. Deleting a source file keeps its annotation data so it can be recovered; use **Descript: Remove Data for Missing Source Files** to clean up deliberately.
- **Descript: Clean Up Unused Assets** removes images no longer referenced by any annotation, and refuses to run if any annotation file is corrupt or has an unexpected shape.
- **Output channel** (`Descript`) logs diagnostics; **Descript: Show Output Log** opens it.

## Getting started

### Run from source (development)

Requirements: Node.js 18+ and VS Code 1.90 or newer.

```bash
npm install
npm run compile
```

Then open this repository in VS Code and press `F5` (the **Run Descript Extension** launch configuration opens the seeded `sample/` workspace and starts `npm run watch` first).

In the Extension Development Host:

1. Open `src/checkout.ts` in the native editor.
2. Press `Ctrl+Alt+D` (or run **Descript: Open Visual Canvas Beside** from the Command Palette).
3. Explore the seeded annotations. The sample intentionally includes one orphaned annotation; select it and use **Re-anchor** in the banner to attach it to the current line.
4. Edit code in the native editor and watch annotations move. Delete an annotated line to see it become orphaned, then undo (`Ctrl+Z`) to watch it recover.

See [`sample/README.md`](sample/README.md) for the guided walkthrough and [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) for the full development workflow, browser demo, and QA scripts.

### Install a packaged VSIX

Packaging uses `@vscode/vsce`, which requires Node 20+ (building and tests work on Node 18+).

```bash
npm run package
npx vsce package --no-dependencies
code --install-extension descript-0.1.0.vsix
```

## Using Descript

1. **Open a file in the native editor**, then run **Descript: Open Visual Canvas Beside** (or click the Descript icon in the editor title bar). You can also open the canvas directly from the Explorer context menu or **Descript: Open Visual Canvas**; the file opens as a **Descript Canvas** custom editor tab.
2. **Annotate.** Pick a tool or press its shortcut, then drag or click over the code. Text and notes open an inline editor; press `Esc` to cancel or `Enter`/click elsewhere to commit.
3. **Edit code.** In Canvas mode, type in the canvas — edits are sent to the real `TextDocument` through `WorkspaceEdit`, so VS Code's dirty state, save, undo, and other editors stay in sync. In Companion mode, edit in the native editor.
4. **Reload or share.** Annotations autosave to `.descript/` after a short debounce (default 350 ms). Commit `.descript/` with your code so teammates get the same visuals.

### Commands

| Command | Description |
| --- | --- |
| **Descript: Open Visual Canvas** | Open the active file in the Descript Canvas editor. |
| **Descript: Open Visual Canvas Beside** | Open the canvas in a split beside the source file (`Ctrl+Alt+D` / `Cmd+Alt+D` in the native editor). |
| **Descript: Open Source Editor** | Open the native text editor beside the canvas. |
| **Descript: Toggle Drawing Mode** | Toggle between the Select tool and the Freehand pencil (`Ctrl+Alt+D` / `Cmd+Alt+D` while the canvas is active). |
| **Descript: Toggle Annotation Layer** | Show or hide the annotation layer. |
| **Descript: Undo / Redo Annotation Change** | Step through annotation history. |
| **Descript: Add Image or Screenshot** | Pick an image file to add to the canvas. |
| **Descript: Re-anchor Selected Annotation to Cursor** | Attach the selected annotation to the cursor line. |
| **Descript: Clean Up Unused Assets** | Delete images that no annotation references. |
| **Descript: Remove Data for Missing Source Files** | Remove annotation data for deleted files (with confirmation). |
| **Descript: Refresh Annotations** | Refresh the Annotations view. |
| **Descript: Show Output Log** | Open the Descript output channel. |

### Settings

| Setting | Default | Description |
| --- | --- | --- |
| `descript.storageDirectory` | `.descript` | Workspace-relative directory for annotation data and assets. Must stay inside the workspace. |
| `descript.defaultColor` | `#3B82F6` | Default stroke color for new annotations (`#rgb` or `#rrggbb`). |
| `descript.defaultStrokeWidth` | `2` | Default stroke width (0.5–24). |
| `descript.maxAssetSizeMB` | `15` | Maximum size of a single image (1–100 MB). |
| `descript.autoSaveDelay` | `350` | Debounce before annotation changes are written to disk (50–5000 ms). |
| `descript.showAnchorIndicators` | `true` | Show a subtle marker on lines that carry annotations. |
| `descript.syncNativeEditorScroll` | `true` | In companion mode, follow the native editor's visible range. |
| `descript.wordWrap` | `false` | Wrap long lines in the canvas. Wrapped lines take more vertical space; anchors remain correct. |
| `descript.annotationFontScale` | `1` | Scale annotation text and stroke sizes relative to editor line height (0.5–2). |

Descript also inherits `editor.fontFamily`, `editor.fontSize`, `editor.lineHeight`, `editor.tabSize`, `editor.insertSpaces`, and `editor.fontLigatures` from your VS Code settings for the canvas editor.

## Annotation storage

Descript stores everything in a sibling directory inside the workspace. Source files are never edited to add annotation metadata.

```text
.descript/
├── .gitignore                      # ignores *.tmp and *.corrupt-*
├── manifest.json                   # per-file counts and orphan counts
├── files/
│   └── src/
│       └── checkout.ts.descript.json
└── assets/
    └── 3f9c2a71b4d8e6f0-checkout-flow.png
```

A per-file record looks like this (abridged):

```json
{
  "schemaVersion": 1,
  "generator": "descript/0.1.0",
  "document": { "path": "src/checkout.ts", "languageId": "typescript" },
  "annotations": [
    {
      "id": "6f1c8f8e-2d0a-4e2d-9d0a-5a1f2e9b7c11",
      "kind": "rectangle",
      "anchor": {
        "line": 16,
        "column": 0,
        "endLine": 27,
        "endColumn": 0,
        "lineText": "export class CheckoutPipeline {",
        "contextBefore": ["*/", "* payment is authorized. Every failure path releases the reservation."],
        "contextAfter": ["  constructor("],
        "blockText": "export class CheckoutPipeline { constructor( ... }",
        "orphaned": false,
        "confidence": 1,
        "fullLine": true,
        "span": 11
      },
      "x": 1.2,
      "y": -0.15,
      "width": 75,
      "height": 11.6,
      "style": {
        "stroke": "#8B5CF6",
        "strokeWidth": 1.8,
        "opacity": 1,
        "fill": "#8B5CF6",
        "fillOpacity": 0.07,
        "dash": "dashed",
        "fontSize": 14,
        "textColor": "#E6EDF3",
        "arrowHead": "end",
        "cornerRadius": 5
      },
      "createdAt": "2026-12-15T09:00:00.000Z",
      "updatedAt": "2026-12-15T09:00:00.000Z"
    }
  ],
  "updatedAt": "2026-12-15T09:00:00.000Z"
}
```

Key storage guarantees:

- **Reading creates nothing.** Opening a file with no annotations leaves the workspace untouched.
- **Deleting the last annotation deletes the per-file record**, and empty storage directories are pruned so a project with no annotations has no `.descript/` directory at all.
- **Atomic writes** use temp-file + rename (with a Windows-safe fallback).
- **Corrupt or invalid data is never silently overwritten.** Unreadable or invalid files are backed up as `*.corrupt-<timestamp>` before any repair is saved; future schema versions are refused.
- **Paths are portable and confined.** Each path component is percent-encoded for Windows/macOS/Linux safety and anything that could escape the workspace is rejected. Custom storage directories outside the workspace fall back to `.descript`.
- **Assets are content-addressed** (SHA-256 prefix + sanitized base name), deduplicated by content, and restricted to PNG, JPEG, GIF, or WebP images directly under `assets/`.

## Architecture at a glance

Stable VS Code APIs do not allow drawing an interactive layer directly over the native text editor. Descript therefore ships a **custom text editor** (`CustomTextEditorProvider`, view type `descript.canvas`) that hosts **CodeMirror 6** for code and an **SVG layer** for annotations, while keeping the underlying `TextDocument` as the single source of truth. When the native editor is visible beside it, the canvas switches to companion mode so the native editor remains the primary editing surface.

```text
┌──────────────────────────── VS Code extension host ────────────────────────────┐
│  extension.ts ── commands, views, watchers                                     │
│  DescriptEditorProvider / CanvasSession ── document sync, companion mode       │
│  AnnotationService ── per-folder stores, serialized writes                     │
│  AnnotationStore ── .descript/ files, assets, manifest, atomic writes          │
│  core/anchoring.ts ── capture, map through changes, fuzzy resolve, orphan     │
└───────────────────────────────▲────────────────────────────────────────────────┘
                                │ typed messages (protocol.ts)
                                │ validated at both ends
┌───────────────────────────────▼────────────────────────────────────────────────┐
│  Webview: DescriptApp                                                          │
│  CodeMirror 6 editor ── code + history ── line metrics / scroll                │
│  SVG overlay ── shapes, selection handles, orphan badges, hit testing          │
│  Toolbar / style panel / help / inline text editor / annotation history        │
└────────────────────────────────────────────────────────────────────────────────┘
```

- **Host**: `src/extension.ts`, `src/host/` — VS Code glue, commands, custom editor sessions, companion mode, explorer tree, status bar, logging.
- **Webview**: `src/webview/` — CodeMirror editor, SVG overlay rendering and hit testing, toolbar/style panel, app state, annotation history, responsive styles.
- **Pure core**: `src/core/anchoring.ts` — no VS Code or DOM imports; fully unit-tested.
- **Storage**: `src/storage/` — path encoding and the filesystem store; no VS Code imports; fully unit-tested.
- **Shared**: `src/shared/` — annotation model, protocol unions/parser, validators, limits.

For the full design — anchoring algorithm, coordinate system, message flow, companion mode, storage invariants, threat model, and limitations — see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Testing

```bash
npm test            # 37 unit tests: anchoring, validation, storage, protocol
npm run check-types # tsc --noEmit
npm run compile     # typecheck + build extension, webview, and demo
```

The repository also includes a browser demo that mounts the real webview UI with a mock transport (`npm run demo`), plus Playwright-based QA scripts under `demo/`. See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Limitations and design notes

- **Canvas is a custom editor, not an overlay on the native editor.** This is a deliberate consequence of stable VS Code APIs. Companion mode bridges the two: annotate in the canvas while editing in the native editor beside it.
- **Local workspaces only.** Files must live in a workspace folder on the `file` scheme; virtual workspaces and untitled files are not supported (declared in `package.json` capabilities).
- **Companion mode pauses code editing in the canvas** to avoid dual-writer conflicts. Annotations remain editable.
- **Annotations are per file.** Moving annotated code between files marks the affected anchors orphaned; re-anchor them in the destination file.
- **Anchor recovery is heuristic.** Fuzzy matching handles insertions, deletions, renames, and moves up to a confidence threshold; code that changed too much is preserved as orphaned rather than guessed wrongly.
- **Node `fs` storage.** Because the store uses Node's filesystem API (for atomic writes and encoding), the extension runs as a workspace extension, not a browser/web extension.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — technical architecture and design decisions
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) — setup, debugging, tests, browser demo, QA
- [`docs/PUBLISHING.md`](docs/PUBLISHING.md) — Marketplace publishing plan and release checklist
- [`CHANGELOG.md`](CHANGELOG.md) — release history
- [`sample/README.md`](sample/README.md) — guided tour of the seeded sample workspace

## License

[MIT](LICENSE) © Descript Labs
