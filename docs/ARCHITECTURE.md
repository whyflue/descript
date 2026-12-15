# Descript — Technical Architecture

This document describes how Descript is designed, why the major decisions were made, and the invariants that keep annotations, source files, and storage consistent.

## 1. Goals and constraints

**Product goals**

- Draw freehand marks, lines, arrows, rectangles, ellipses, text, sticky notes, and images over source code.
- Anchor every annotation to code, not to viewport pixels, so it follows scrolling and edits (insertions, deletions, moves, renames).
- Never silently delete an annotation. If its code disappears, keep it and mark it **orphaned**.
- Keep the native VS Code editor as the primary code-editing environment.
- Store annotations separately from source files in a format that is local, portable, Git-friendly, and creates no files for unannotated projects.

**Platform constraints (VS Code stable API)**

- There is no stable API for mounting an interactive webview/SVG layer over the native text editor. Decorations (`TextEditorDecorationType`) are not interactive canvases; proposed APIs are not acceptable for a publishable extension.
- A webview cannot directly access the filesystem; it must communicate with the extension host over `postMessage`.
- Webviews are sandboxed by content security policy; all resources must be local to the extension or explicitly allowed.

## 2. Key architectural decision: canvas custom editor + companion mode

Descript is implemented as a **custom text editor** (`CustomTextEditorProvider`, view type `descript.canvas`, display name **Descript Canvas**). The canvas hosts:

1. **CodeMirror 6** for an editable view of the same `TextDocument`.
2. An **SVG overlay** for annotations, sitting above the code.

The real VS Code `TextDocument` remains the single source of truth. Code typed in the canvas is sent to the host as offset-based changes and applied through `vscode.WorkspaceEdit`; changes made anywhere else (native editor, other extensions, undo, file reload) are broadcast back to the canvas.

To honor the requirement that the native editor stays primary, Descript implements **companion mode**: when a native `TextEditor` for the same document is visible (for example, after **Open Visual Canvas Beside**), the canvas automatically becomes read-only for code and follows the native editor's scroll. Annotation tools remain live. When the native editor closes, the canvas returns to normal editable Canvas mode.

**Alternatives considered**

| Alternative | Why not chosen |
| --- | --- |
| Webview panel beside the native editor | Can show annotations next to code but not over it; no shared layout/scroll geometry; weaker "draw on the code" experience. |
| Text editor decorations + commands | Cannot render arbitrary shapes, images, freehand strokes, or interactive handles. |
| Proposed APIs / monkey-patching VS Code internals | Not stable, not publishable, breaks on updates. |
| Monaco editor in the webview | Heavier bundle; CodeMirror 6 has simpler modular bundling, theming via CSS variables, and enough layout control for the overlay. |

## 3. System overview

```text
┌──────────────────────────────── VS Code extension host (Node) ────────────────────────────────┐
│                                                                                              │
│  extension.ts                                                                                │
│    activate(): registers provider, commands, tree view, status bar, file watchers           │
│                                                                                              │
│  DescriptEditorProvider (host/descriptEditorProvider.ts)                                    │
│    sessions: Map<documentUri, Set<CanvasSession>>                                            │
│    global listeners: visible editors, visible ranges, active editor, config changes           │
│    broadcasting annotations/document edits across sessions for the same document              │
│                                                                                              │
│  CanvasSession (one per open canvas tab)                                                     │
│    owns: TextDocument, WebviewPanel, annotations[], revision, nativeVisible, edit queue      │
│    document change → map/resolve anchors → broadcast → schedule save                         │
│    messages: applyEdit, annotationsCommit, saveAsset, reanchor, selection, cursor, logging   │
│                                                                                              │
│  AnnotationService (host/annotationService.ts)                                               │
│    one AnnotationStore per (workspace folder, storageDirectory, maxAssetSize)                 │
│    serialized per-file write queues, count cache, change event for UI                       │
│                                                                                              │
│  AnnotationStore (storage/store.ts)          core/anchoring.ts                               │
│    .descript/ files, assets, manifest        pure line-based anchor capture/mapping/resolve   │
│    atomic writes, validation, backups        no VS Code or DOM imports                        │
│                                                                                              │
│  DescriptTreeProvider (explorer) · DescriptStatusBar (status) · DescriptLogger (output)      │
└───────────────────────────────────────────▲──────────────────────────────────────────────────┘
                                            │
                    postMessage: WebviewToHostMessage / HostToWebviewMessage
                    runtime-validated by parseWebviewMessage() + validateAnnotationPayload()
                                            │
┌───────────────────────────────────────────▼──────────────────────────────────────────────────┐
│                                   Webview (browser, IIFE)                                    │
│                                                                                              │
│  DescriptApp (webview/app.ts)                                                                │
│    state: annotations, selection, tool, style, revision, readOnly, history, inline editor    │
│    interactions: draw / move / resize / eraser / text editing, paste + drop images          │
│    annotation undo/redo history (webview/history.ts)                                         │
│                                                                                              │
│  CanvasEditor (webview/editor.ts)        AnnotationOverlay (webview/overlay.ts)              │
│    CodeMirror 6 + language packs         SVG shapes, selection handles, orphan badges        │
│    theme + editor config sync            hit testing, geometry in columns/line-heights       │
│    lineMetrics(): offscreen-safe         sticky-note contrast, dashed/dotted strokes         │
│    charWidth, lineHeight, lineAtClientY                                                      │
│                                                                                              │
│  Toolbar (webview/toolbar.ts) + styles.css + icons.ts + transport.ts                         │
│    tool buttons, style panel, help popover, responsive layout, message transport             │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Module responsibilities

| Path | Responsibility | VS Code / DOM imports |
| --- | --- | --- |
| `src/shared/model.ts` | `Annotation`, `Anchor`, `AnnotationStyle`, `Manifest`, limits, colors, helpers | None |
| `src/shared/validation.ts` | Runtime validators that normalize/repair or reject annotation payloads, files, manifests, asset paths | None |
| `src/shared/protocol.ts` | Message unions and `parseWebviewMessage()` trust-boundary parser | None |
| `src/core/anchoring.ts` | Capture, map through line changes, fuzzy resolve, validate, re-anchor, similarity helpers | None |
| `src/storage/paths.ts` | Workspace-relative path normalization, per-segment encoding, storage path mapping | None (Node `path`) |
| `src/storage/store.ts` | Filesystem store: load/save/remove, manifest, assets, cleanup, rename, missing files, backups | Node `fs` |
| `src/host/*` | VS Code integration: provider/session, service, HTML shell, explorer, status bar, logger, config/util | `vscode` |
| `src/webview/*` | Browser UI: editor, overlay, toolbar, app controller, history, transport, styles | DOM |
| `src/extension.ts` | Activation, command wiring, watchers, deactivation | `vscode` |

Everything that can be unit-tested without VS Code or a browser lives in `src/shared`, `src/core`, and `src/storage`. `tsconfig.test.json` compiles only those folders plus `test/`.

## 4. Runtime flows

### 4.1 Opening a canvas

1. `resolveCustomTextEditor(document, panel, token)` runs in `DescriptEditorProvider`.
2. The document must be on the `file` scheme inside a workspace folder; otherwise an error page is shown and scripting stays disabled.
3. `panel.webview.options` enables scripts and restricts `localResourceRoots` to the extension's `dist/`, `media/`, and the workspace's storage directory (needed for local asset URLs).
4. `canvasHtml()` emits the webview shell with a per-load nonce-based CSP; `webview.js` and `webview.css` are loaded via `webview.asWebviewUri`.
5. A `CanvasSession` is created and registered in the provider's session map. Multiple canvas tabs for the same document are supported (`supportsMultipleEditorsPerDocument: true`); broadcasts keep them in sync.
6. When the webview posts `ready`, the session calls `initialize()`:
   - loads annotations through `AnnotationService.load()` (which reads the file, validates on load, and runs `validateAnchors()` against the current document text to repair external drift);
   - computes the initial mode (`nativeVisible ? 'companion' : 'canvas'`);
   - posts an `init` message containing the document snapshot, annotations, asset URIs (webview-specific `asWebviewUri` URLs), revision, config, read-only flags, and optional selection.

### 4.2 Code edits: canvas → host → document → canvas

```text
CodeMirror transaction
  → CanvasEditor change callback
  → DescriptApp queues { from, to, insert } changes (offset-based)
  → applyEdit { editId, baseVersion, changes }
  → CanvasSession.enqueueEdit() (serialized queue)
      • rejects with reason 'readonly' if native editor is visible
      • rejects with reason 'conflict' if baseVersion !== document.version
      • bounds-checks and sorts ranges
      • applies vscode.WorkspaceEdit
  → editAck / editRejected { version, text? }
  → VS Code fires onDidChangeTextDocument for the same document
      • CanvasSession.onDocumentChanged() re-resolves anchors
      • broadcastDocumentChanged(..., except sender) sends offset changes to other sessions
  → next queued edit flushes after ack
```

- Only one edit is in flight per session; later keystrokes queue behind it.
- On rejection the webview resets the CodeMirror document to the host's authoritative text and shows a toast.
- External changes (for example from the native editor or another canvas tab) arrive as `documentChanged` offset changes and are applied inside a `suppressEditorChanges` guard so they are not echoed back. If local edits are in flight, the webview requests a full resync instead.
- Because changes are applied to the real `TextDocument`, VS Code's dirty indicator, save behavior, file watchers, and external tooling all work normally.

### 4.3 Code edits: host anchor maintenance

`CanvasSession.onDocumentChanged()` runs on every `TextDocumentChangeEvent`:

1. Translate VS Code content changes into `LineChange` records (`src/host/util.ts`): 1-based old line range plus `lineDelta`. A selection ending at column 0 of the following line is treated as not touching that line, so anchors there shift rather than become dirty.
2. `mapAnchorsThroughChanges()` shifts all annotations and marks those intersecting the edited ranges as dirty.
3. `resolveDirtyAnchors()` re-matches dirty anchors against the new document (section 5).
4. If any anchor changed, the session bumps its annotation revision, remembers counts, broadcasts `annotationsUpdated` to all sessions for the document, and schedules a debounced save.
5. The document change is broadcast to other sessions.

### 4.4 Annotation edits: webview → host → disk

1. Every mutating annotation action in the webview (draw, style, delete, text edit, re-anchor, undo/redo, import) updates `app.annotations` and calls `markAnnotationsDirty(reason)`.
2. The webview sends `annotationsCommit { annotations, baseRevision, reason }` with at most one commit in flight.
3. `CanvasSession.handleAnnotationsCommit()`:
   - rejects with `reason: 'conflict'` if `baseRevision !== revision` (the webview then adopts the host snapshot);
   - validates the full payload with `validateAnnotationPayload()`; invalid payloads are rejected (`reason: 'invalid'`) and never written;
   - stores the normalized annotations, increments `revision`, sends `annotationsAck`, broadcasts to other sessions, and schedules a debounced save (`descript.autoSaveDelay`, clamped 50–5000 ms).
4. On `annotationsAck` the webview flushes any pending commit; on rejection it rolls back to the host's annotations.
5. `flushSave()` calls `AnnotationService.save()`, which serializes per-file writes and delegates to `AnnotationStore.save()`. Save failures surface as an error toast and keep `savePending` so the next flush retries. Flushes also happen before reload and on dispose.

Because annotation commits carry `baseRevision`, concurrent tabs or host-side anchor updates cannot silently overwrite newer state.

### 4.5 Image assets

1. Sources: toolbar / command palette (**Add image** opens a VS Code file dialog in the host), clipboard paste, or drag-and-drop (both base64-encoded in the webview and sent as `saveAsset`).
2. `AnnotationStore.saveAsset()` checks size against `descript.maxAssetSizeMB`, sniffs magic bytes (PNG, JPEG, GIF, WebP), rejects anything else, computes a SHA-256 prefix, and deduplicates against existing files in `assets/`.
3. The host replies with `assetSaved { assetPath, assetUri, mime, bytes }`; the webview inserts an image annotation referencing `assetPath`. `assetUri` is always derived on the host via `webview.asWebviewUri`, never trusted from the webview.
4. Missing or failed assets produce `assetFailed` and an error toast; no annotation is created.

## 5. Anchoring engine

`src/core/anchoring.ts` is pure and dependency-free. It operates on arrays of lines, so it is deterministic and unit-tested.

### 5.1 Coordinate system

Annotation geometry lives in **editor cells**, not pixels:

- `x`: columns from the anchor line's text origin.
- `y`: line-heights from the top of the anchor line (may be negative).
- `width`: columns.
- `height`: line-heights.

At render time the webview multiplies by `editor.charWidth` / `editor.lineHeight`. This makes annotations scale with editor font size/zoom and move rigidly with code when lines are inserted above or when the view scrolls. It is the reason there are no absolute pixel coordinates in storage.

### 5.2 Anchor data

Each annotation stores an `Anchor`:

| Field | Purpose |
| --- | --- |
| `line`, `endLine` | 1-based inclusive line range; the primary position. |
| `column`, `endColumn`, `fullLine` | 0-based column range; UI-created anchors cover full lines. |
| `lineText` | Whitespace-normalized text of the first anchored line at capture time. |
| `contextBefore`, `contextAfter` | Up to two normalized lines before/after the range (nearest weighted highest). |
| `blockText` | Whitespace-normalized text of the whole anchored range, capped at 800 characters. |
| `span` | Number of additional lines covered at capture time. Kept separately from `endLine` so an orphaned anchor can recover its original range if deleted code returns. |
| `orphaned`, `orphanReason` | Whether the anchor currently has no reliable match, and why (`unmatched`, `invalid`, `deleted`). |
| `confidence` | 0–1 score from the last resolution (rounded to two decimals). |

Normalization collapses all whitespace runs to single spaces and trims, so re-indentation and line-ending changes do not break exact matches.

### 5.3 Mapping through edits

`mapAnchorsThroughChanges(annotations, changes, newLineCount)`:

- Lines before a change are unaffected; lines after it shift by the accumulated `lineDelta`.
- Lines inside a change are estimated with the accumulated delta and marked **dirty**.
- Any annotation whose range intersects a change is dirty even if its endpoints were not inside the edit (for example, an edit in the middle of an annotated class).
- `line`/`endLine` are clamped to the new document. Dirty multi-line anchors that collapse to one line keep their original `span` so they can recover later.
- Unchanged, non-intersecting annotations keep their identity and are not re-resolved in that batch.

This makes common edits O(n) and immediate: every annotation after the edit moves without fuzzy matching.

### 5.4 Resolving dirty anchors

`buildResolutionContext(lines)` builds:

- `index`: normalized line text → line numbers (exact lookup);
- `tokenIndex`: identifier/number token (length ≥ 3, excluding language stop-words such as `const`, `return`, `class`) → line numbers;
- `fuzzyWindow = 60` for local fuzzy candidates.

`resolveAnchor(anchor, context, targetLine)` gathers candidates from:

1. all exact matches of `anchor.lineText`;
2. lines offset ±1/±2 from exact matches of context lines;
3. the mapped `targetLine`;
4. every line within ±60 lines of `targetLine`;
5. up to 12 lines with the strongest token overlap anywhere in the document (capped buckets), which finds moved and renamed blocks far away.

Each candidate is scored:

```text
lineScore    = 1 if normalized candidate == lineText, else 0.65 * LevenshteinSimilarity + 0.35 * tokenJaccard
contextScore = weighted fastSimilarity of the up to four context lines (nearest weighted 1.0, next 1.5)
blockScore   = fastSimilarity(blockText, candidate window of span lines)
proximity    = 1 - min(1, |candidate - targetLine| / 200)

score = 0.62*lineScore + 0.20*contextScore + 0.10*blockScore + 0.08*proximity
```

Blank-line anchors use a variant (`0.45 line + 0.35 context + 0.15 block + 0.05 proximity`) since there is no line text to compare.

Decision rules:

- If the current mapped line still scores ≥ 0.82 and is within 0.03 of the best candidate, keep it in place (avoids jumping between duplicate lines when the code did not really change).
- Otherwise accept the best candidate if its score is ≥ **0.55** (`ORPHAN_THRESHOLD`). The anchor's position and fingerprint are refreshed from the new text, and `confidence` is updated.
- Otherwise mark the anchor **orphaned**, keeping its old fingerprint (`lineText`, context, `blockText`, `span`) and storing the best-effort position and confidence. **Orphaned annotations are never removed by the anchoring engine.**

`validateAnchors()` runs the same resolver over every annotation on load, which repairs positions after edits made outside VS Code (git checkout, another editor, etc.). Exact matches with adequate scores stay untouched.

### 5.5 Orphan recovery and re-anchoring

- **Recovery by undo:** because the original fingerprint and span are preserved, an orphaned anchor that becomes dirty again (for example, when the deleted lines are restored, or `Ctrl+Z` in the native editor) can match its old code and clear `orphaned`.
- **Manual re-anchor:** selecting an orphan and choosing **Re-anchor** creates a fresh full-line anchor at the current canvas cursor line (or the native editor's cursor line) with `confidence = 1`, clearing the orphan state.
- **UI treatment:** orphaned annotations render with a warning treatment and the canvas shows a banner with the orphan count and a **Re-anchor** action; the explorer and status bar also flag orphans. The underlying annotation is always retained in storage.

### 5.6 Complexity and limits

- Mapping is O(annotations × changes).
- Resolution is done only for dirty anchors, with candidates bounded by exact matches, a ±60-line window, context offsets, and a token-overlap top-12 cut. Scoring uses a fast similarity (token Jaccard + prefix ratio) for context and blocks, and full Levenshtein + Jaccard only for the anchor line itself.
- Limits in `model.ts`: 5000 annotations per file, 20,000 characters of text per annotation, 4000 normalized points per stroke, 50 MB hard asset ceiling (the user-facing default limit is `descript.maxAssetSizeMB = 15`).

## 6. Webview rendering and interaction

### 6.1 Editor

`CanvasEditor` (`src/webview/editor.ts`) wraps CodeMirror 6 with language support for common languages (TypeScript/JavaScript/JSX, JSON, CSS, HTML, Markdown, Python, Java, C/C++, Rust, Go, PHP, SQL, XML, YAML, shell, Ruby, C#, Vue, Svelte and more via legacy modes) and a custom highlight style driven by VS Code theme CSS variables (`--vscode-editor-*`, `--vscode-symbolIcon-*`). It mirrors the editor font family/size/line height, tab size, ligatures, and optional word wrap from VS Code config. Code mirror history handles code-edit undo/redo inside the canvas.

Geometry helpers exposed to the app and overlay:

- `charWidth`, `lineHeight` (from measured DOM metrics, updated on font/config changes);
- `lineAtClientY(y)` — which text line is under a viewport y coordinate, accounting for scroll and documents (used to anchor new shapes);
- `lineMetrics(line)` — `left`, `top`, `height` for any line, **including lines currently outside the viewport**, using CodeMirror's `lineBlockAt` + `documentTop`. This is what keeps tall annotations attached to offscreen anchors visible and correctly positioned while scrolling.

### 6.2 Overlay

`AnnotationOverlay` (`src/webview/overlay.ts`) renders one SVG layer sized to the scrollable document content and positioned with the editor's scroll offset. For each annotation it resolves the anchor line's metrics, converts column/line-height geometry to pixels, and renders the shape:

- rectangles, ellipses, lines, arrows, pencil paths (normalized `points` scaled into the annotation box);
- text and sticky notes with inline text wrapping; sticky notes use a near-opaque paper fill (minimum 90% opacity) and compute readable text color from background luminance;
- images with aspect-ratio preservation and rounded corners;
- dashed/dotted strokes, fill opacity, arrow heads;
- orphaned state styling and badge.

Hit testing uses the same geometry (`rectFor`), with enlarged invisible hit targets for thin strokes and a transform-aware selection frame with eight resize handles. When the annotation layer is hidden, hit testing is disabled. Anchor indicators can mark lines that carry annotations (`descript.showAnchorIndicators`).

Rendering is scheduled with `requestAnimationFrame` and coalesced; scroll and resize mark the overlay dirty. Because geometry is derived from line metrics on each render, scrolling only repositions the SVG layer while annotations stay attached to code.

### 6.3 Application state and history

`DescriptApp` (`src/webview/app.ts`) owns:

- annotation array, selection, active tool, current/default style, layer visibility, read-only/mode state;
- pointer interactions (draw, move, resize, eraser) with `Shift` constraints and keyboard nudging;
- inline text/note editor positioned over the annotation, with commit on blur/Enter and cancel on Escape;
- paste/drop image handling with type and size checks;
- annotation history (`webview/history.ts`): snapshot stack with labels and coalescing window (for example, consecutive style or nudge changes merge), capped depth. Annotation undo/redo is separate from CodeMirror's code history.

Keyboard shortcuts are handled at the window level except while the inline editor or another typing target has focus. Tool shortcuts are ignored when Ctrl/Cmd/Alt is held so browser/VS Code shortcuts still work.

### 6.4 Toolbar, styling, and theming

`Toolbar` renders the floating compact toolbar (brand, tools, style trigger, undo/redo, add image, layer toggle, help, mode pill), the style panel, and the help popover. All colors use VS Code theme variables with fallbacks so light, dark, and high-contrast themes work. The toolbar wraps to two rows at narrow widths and hides secondary chrome below 760 px so every tool remains reachable.

## 7. Companion mode

Companion mode prevents two writers from editing the same document simultaneously and keeps the native editor primary.

- `CanvasSession.computeNativeVisible()` is true when `vscode.window.visibleTextEditors` contains a text editor for the same document URI.
- `onDidChangeVisibleTextEditors` triggers `syncNativeState()` for every session, which sends `setReadOnly`, `nativeEditorState`, and `configChanged` messages, and shows an informational toast.
- **Read-only is enforced on the host**, not just in the UI: `handleApplyEdit()` rejects code edits with `reason: 'readonly'` whenever `nativeVisible` is true. The webview also marks CodeMirror read-only and shows the **Companion** pill.
- Annotation editing remains enabled in companion mode, so you can draw and adjust annotations while editing code in the native editor.
- When `descript.syncNativeEditorScroll` is enabled, `onDidChangeTextEditorVisibleRanges` forwards the native editor's first visible line as `revealLine { at: 'top' }`; the canvas scrolls to that line.
- Opening the native editor from the canvas (`openNativeEditor`, `revealInNativeEditor`) opens the file beside in the appropriate column and reveals the requested line.

## 8. Storage

### 8.1 Layout

```text
<workspace>/<storageDirectory>/          default: .descript/
├── .gitignore                           *.tmp, *.corrupt-*
├── manifest.json                        schemaVersion, generator, updatedAt, files[]
├── files/<encoded workspace path>.descript.json
└── assets/<sha256-prefix>-<base>.<ext>
```

- `files/` mirrors the workspace-relative path with `.descript.json` appended to the source file name (`src/checkout.ts` → `files/src/checkout.ts.descript.json`), so records stay human-readable and one record maps to one source file. Because only the leaf file name gets the suffix, a directory and a sibling file with the same base name remain distinct entries.
- Every path segment is encoded with `encodePathSegment()`: characters unsafe on Windows (`<>:"|?*%\`) and control characters are percent-encoded; trailing dots/spaces are percent-encoded; Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`…`LPT9`) are prefixed with `_`. `normalizeRelativePath()` rejects absolute paths, drive letters, empty segments, `.`/`..`, and NULs, so paths cannot escape the workspace.
- `descript.storageDirectory` is normalized with `normalizeStorageDirectory()`; invalid/escaping values fall back to `.descript`.

### 8.2 File record and manifest

- Per-file JSON: `{ schemaVersion, generator?, document: { path, languageId }, annotations, updatedAt }`, pretty-printed with 2-space indentation and a trailing newline for clean diffs. `schemaVersion` is currently `1`.
- `manifest.json`: `{ schemaVersion, generator, updatedAt, files: [{ path, annotationCount, orphanedCount, updatedAt }] }`. It is a convenience index for the explorer/status bar; it is rebuilt from scanning `files/` when its file set disagrees with disk, so externally added or removed annotation files are tolerated.
- On save: annotations are re-validated; zero annotations removes the per-file record; manifest is updated under a serialized queue (`manifestQueue`).
- On load: nothing is created. Missing files return `{ exists: false }`. Oversized files, invalid JSON, or invalid schema trigger `backupFile()` to `<file>.corrupt-<timestamp>` before any repair; a file with a future `schemaVersion` is refused (and backed up) rather than misinterpreted. Validation errors for individual annotations can be repaired by keeping valid entries and dropping invalid ones — the original is always backed up first and the caller is told (`loaded.errors`, `backupPath`).

### 8.3 Atomic writes and pruning

- `atomicWrite()` writes to a unique `.tmp` sibling and renames it over the target. On Windows, where rename-over-existing can fail, it retries with remove-then-rename and cleans up the temp file on failure.
- `remove()` deletes the record, updates the manifest, and calls `pruneStorageIfEmpty()`, which removes empty directories under `files/` and `assets/`, and deletes the storage root (`.gitignore`, `manifest.json`, directories) only when no annotation files and no valid assets remain and no unexpected entries exist. A project with no annotations therefore has no `.descript/` directory.
- `ensureStorageMarkers()` creates the storage root and `.gitignore` only on first write.

### 8.4 Assets

- Sniffed by content (PNG/JPEG/GIF/WebP signatures), not by declared MIME. Unsupported or empty data is rejected.
- Size limit from `descript.maxAssetSizeMB` (1–100 MB, default 15 MB); absolute model limit 50 MB for stored payloads.
- Content-addressed name: first 16 hex characters of SHA-256 + sanitized lowercase base name (max 32 chars) + extension sniffed from content (`.png`, `.jpg`, `.gif`, `.webp`). If an existing file in `assets/` starts with the same hash prefix, it is reused (dedupe).
- Asset paths are validated by `sanitizeAssetPath()`: must match `assets/<file>` with no nested directories, no `..`, no unsafe characters, and a supported image extension. The webview only ever receives `asWebviewUri` URLs; it never chooses filesystem paths.
- `cleanupAssets()` first parses **every** annotation file; if any is unreadable or has an unexpected shape, it throws `CLEANUP_UNSAFE` and deletes nothing. Otherwise it removes only files under `assets/` not referenced by any image annotation, then prunes empty storage.

### 8.5 File lifecycle

- **Rename/move** (`onDidRenameFiles`): `AnnotationService.moveForRename()` moves matching records for the file or every file under a renamed folder, rewrites the `document.path` inside each record, and rebuilds the manifest. Asset references are content-addressed and path-independent, so they stay valid.
- **Delete source file**: annotation data is intentionally kept for recovery; missing-source records are reported in the explorer/cleanup command. **Remove Data for Missing Source Files** asks for confirmation and deletes them explicitly.
- **Multi-root workspaces**: `AnnotationService` keys stores by workspace folder, so each folder keeps its own storage directory and counts. The tree view groups by folder.

## 9. Protocol and trust boundary

All host ↔ webview communication goes through `src/shared/protocol.ts`:

- **Webview → host** messages are parsed by `parseWebviewMessage()`, which checks shapes, types, integer bounds, array length limits, and string length limits, returning `undefined` for anything malformed. The host ignores unknown/invalid messages.
- **Annotation payloads** are additionally validated with `validateAnnotationPayload()` before persistence: kinds, hex colors, numeric ranges, normalized points (0..1, bounded count), text length, asset path safety, style ranges, and schema limits. Invalid annotations are rejected with a readable error and never written to disk.
- **Files loaded from disk** are re-validated with `validateFileAnnotationData()`; the store never trusts its own files blindly. Manifests are validated too.
- **Host → webview** URLs are generated by the host (`asWebviewUri`) and the webview HTML uses a nonce-based Content-Security-Policy (`default-src 'none'`, scripts only with nonce, styles from the webview CSP source plus inline styles, images from CSP source/data/https).
- **Workspace trust**: Descript declares support for untrusted workspaces (it only reads/writes its own data directory and source document through VS Code APIs, and never executes workspace code). Virtual workspaces are not supported because `AnnotationStore` uses Node's `fs/promises` for atomic writes and backups.

## 10. Extension integration

`src/extension.ts` wires everything together:

- Registers `DescriptEditorProvider` for `descript.canvas` with `retainContextWhenHidden: false` and multiple editors per document.
- Commands (see README) are thin wrappers around provider/service methods or `postCommand()` messages to the active session.
- Activity-bar **Annotations** tree (`DescriptTreeProvider`): workspace folders → annotated files (counts + orphaned count) → annotations (label, kind, line/range, orphan flag); clicking opens the canvas at the annotation's line and selects it.
- Status bar (`DescriptStatusBar`): shows annotation/orphan counts for the active canvas, or for the active native editor if its file has annotations; warns with a background color for orphans; clicking opens/focuses the canvas.
- Watchers: `onDidRenameFiles` moves annotation data; create/delete events and a `FileSystemWatcher` on `**/.descript/**/*.descript.json` refresh the tree/manifest when data changes externally. Configuration changes push new webview config to all sessions and clear cached stores when storage directory or asset limit changes.
- Output channel `Descript` (`DescriptLogger`) captures activation, host events, and webview-forwarded logs/errors.

## 11. Testing strategy

- **Unit tests** (`npm test`, 37 tests): `test/anchoring.test.ts` covers fingerprint capture, shifting, renames, moves, fuzzy recovery, orphan preservation/recovery, duplicates, blank lines, multi-line/partial anchors, load validation, and similarity; `test/storage.test.ts` covers path encoding, no-op loading, layout, pruning, corrupt backups, partial validation, content-addressed assets, cleanup safety, renames, manifest rebuilds, missing files; `test/validation.test.ts` covers payload/style/path/schema/protocol validation.
- **Demo harness** (`demo/`): mounts the real `DescriptApp` with a mock transport and realistic TypeScript sample, so UI behavior can be exercised in a normal browser without VS Code. Query flags: `?empty=1` (welcome state), `?companion=1` (read-only companion mode), `?scroll=<px>` (initial scroll), `?clean=1` (hide the seeded orphan, used for the README screenshot).
- **Browser QA scripts** (`demo/qa.mjs`, `inspect.mjs`, `responsive.mjs`): Playwright-driven checks against the demo (selection/move/resize, drawing, style, text/note, eraser, images, orphan re-anchor, layers, help, scrolling, code sync, paste, companion mode, responsive layouts, console/page errors). These are development tools and require a locally installed `playwright-core` and Edge (path hardcoded for Windows).
- **Manual Extension Host** verification with the seeded `sample/` workspace covers VS Code-specific behavior (custom editor lifecycle, `WorkspaceEdit` sync, native editor companion mode, asset URIs, file rename watchers).

## 12. Known limitations and future work

- **No native-editor overlay.** Drawing happens on the Descript Canvas custom editor; companion mode keeps the native editor primary for code. A future VS Code API for interactive editor overlays could remove this split.
- **Local `file` scheme only.** Untitled buffers, virtual workspaces, and remote-only files are not annotatable. Moving the store to `workspace.fs` could enable virtual workspaces at the cost of losing direct atomic rename semantics.
- **Per-file anchors.** Moving code between files orphans its annotations; there is no cross-file re-anchoring index.
- **Heuristic matching.** The threshold (0.55) favors avoiding wrong guesses over aggressive re-attachment. Tuning or machine-learned ranking could improve ambiguous duplicates.
- **No cross-file search or export.** Annotations are navigable per file via the canvas and explorer, but there is no workspace-wide search, export to PNG/SVG, or comment thread integration yet.
- **Single-process file locking.** Multiple VS Code windows on the same workspace are not coordinated beyond atomic writes and revision checks within one extension host; last writer wins between windows, with corrupt-file backups guarding against partial writes.
- **Image editing.** Images can be moved, resized, and replaced by deleting and re-adding, but there is no crop/rotate tool.
