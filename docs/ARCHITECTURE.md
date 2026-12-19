# Descript - Technical Architecture

This document describes how the v0.3.1 Descript extension is structured, why the
major decisions were made, and which invariants keep source text, Monaco, SVG
geometry, and `.descript/` storage consistent.

## 1. Goals and constraints

**MVP goals**

- Open supported source files in a dedicated **Descript Editor** that edits the
  real VS Code `TextDocument`, with synchronized VS Code editor settings and color
  themes (including custom JSON themes and token customizations), line numbers,
  syntax highlighting, scrolling, resizing, and light/dark/high-contrast themes.
- Draw smooth freehand strokes with the left mouse button over the code. A stroke
  is anchored to the line where the gesture starts and may extend many lines away
  from it. In drawing mode, a right-side palette offers a pen and an eraser that
  deletes every touched visible stroke as a whole.
- Recompute stroke positions from Monaco geometry every render so strokes follow
  scrolling, resizing, font/line-height changes, and edits above the anchor.
- Store drawings separately from source files in
  `.descript/annotations/<encoded path>.json`, autosave after each stroke and each
  completed erase, and preserve anchors through ordinary edits while marking
  unrecoverable anchors `orphaned` instead of silently deleting or reattaching them.
- Use only stable VS Code and Monaco APIs.

**Platform constraints**

- There is no stable API for injecting an interactive SVG/canvas layer into the
  native VS Code text editor. Proposed APIs and native-editor DOM injection are
  not acceptable. A custom text editor with its own code view and an overlay
  sibling is the supported route.
- A webview is sandboxed by CSP and cannot write workspace files directly. File
  persistence and the authoritative `TextDocument` live in the extension host;
  text and annotation payloads cross a `postMessage` boundary that must be
  validated on the host.
- Monaco 0.58 is an ESM package. Bundling and worker loading must work inside a VS
  Code webview whose resource files may be served from a different origin (CDN)
  than the webview document.

**Explicitly out of scope for this MVP**

Arrows, rectangles/ellipses, text and sticky notes, images/screenshots,
selection/move/resize, annotation undo/redo, re-anchoring UI, companion mode beside
the native editor, annotation generation, AI, collaboration, cloud sync, export,
complex toolbars, full settings UI, and VS Code-only editor features that
standalone Monaco cannot run (format-on-save, code actions on save, other
extensions' editor contributions).

## 2. Component map

```text
Extension host (Node, VS Code APIs)                 Webview (browser, IIFE)
-----------------------------------                 ------------------------
src/extension.ts
  activate(), output channel, commands
  registerCustomEditorProvider('descript.editor')
        |
        v
src/editors/DescriptEditorProvider.ts
  CanvasSession per document URI
  - owns real vscode.TextDocument
  - WorkspaceEdit for webview edits
  - onDidChangeTextDocument reconciliation
  - per-session serialized message queue
  - load/resolve/reconcile annotations
  - autosave createFreehand
  - persist/rollback deleteAnnotations
  - settings/theme broadcasts
src/editors/editorSettings.ts  (editor.* -> EditorOptions)
src/editors/editorTheme.ts     (active theme -> EditorTheme)
        |                                            src/webview/main.ts
        |  src/shared/protocol.ts  (postMessage)      - init / toolbar / tool palette
        +<------------------------------------------>  - pending strokes/deletions
        |                                             - commands, notices
        v                                                    |
src/core/anchoring.ts   (pure)                               v
src/core/textDiff.ts    (pure)                     src/webview/sync/documentSync.ts
src/core/geometry.ts    (pure)                     - one in-flight edit request
src/core/languages.ts   (pure)                     - ACK / resync / external updates
src/core/theme.ts       (pure JSONC/theme map)     - rebase unacknowledged input
src/models/Annotation.ts (pure types/constants)            |
src/shared/editorOptions.ts (pure types)                   v
src/shared/validation.ts (pure)                    src/webview/editor/monacoEditor.ts
src/storage/paths.ts     (Node path only)          - Monaco model + standalone editor
src/storage/AnnotationStorage.ts                   - language, theme, settings
  .descript/annotations/*.json                     - geometry/hit-testing queries
                                                           |
                                                           v
                                                   src/webview/drawing/overlay.ts
                                                   - transparent SVG above Monaco
                                                   - rAF render from geometry
                                                   src/webview/drawing/freehand.ts
                                                   - pointer capture, live stroke,
                                                     unit conversion, completion
                                                   src/webview/drawing/eraser.ts
                                                   - pointer capture, hit testing,
                                                     preview, whole-stroke batch
```

Directory responsibilities:

- `src/core/`, `src/models/`, `src/shared/`: VS Code- and DOM-free TypeScript,
  compiled into `.test-out/` and covered by Node tests.
- `src/storage/`: Node filesystem storage and portable path encoding; also tested
  in plain Node.
- `src/editors/`: VS Code extension host glue only.
- `src/webview/`: browser UI bundled as an IIFE. It has no unit tests; pure logic
  used by it lives in `src/core/`.

## 3. Custom editor lifecycle and registration

`package.json` contributes:

```json
{
  "viewType": "descript.editor",
  "displayName": "Descript Editor",
  "selector": [{ "filenamePattern": "*.ts" }],
  "priority": "default"
}
```

The real manifest lists common source, config, style, markup, and docs extensions
(TypeScript/JavaScript and variants, JSON/JSONC/JSON5, CSS/SCSS/Less,
HTML/Vue/Svelte/Astro, Markdown/MDX, Python, Java, Kotlin, Scala, C/C++/C#, F#,
Go, Rust, Swift, Ruby, PHP, Perl, Lua, R, SQL, GraphQL, XML, YAML, TOML, INI,
properties, env files, shells, PowerShell, batch, Proto, TXT, Dockerfile,
Makefile). `priority: "default"` makes Descript the default custom editor for
matching files, while VS Code never forces it when the user picks another editor
through **Reopen Editor With...** or `workbench.editorAssociations`.

Registration in `src/extension.ts`:

```ts
vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
  webviewOptions: { retainContextWhenHidden: false },
  supportsMultipleEditorsPerDocument: false,
});
```

- `supportsMultipleEditorsPerDocument: false`: at most one Descript custom editor
  session per document URI. Annotation updates are pushed to that session.
- `retainContextWhenHidden: false`: when the editor is hidden, VS Code may discard
  the webview context; reopening sends a fresh `init` payload with current text,
  annotations, settings, and theme.
- `capabilities`: untrusted workspaces are supported (the host validates
  everything and webview scripts run with a nonce CSP); virtual workspaces are
  not supported because persistent storage requires local `file` URIs.
- `activationEvents`: `onCustomEditor:descript.editor`. Commands contributed by
  the extension are declared for the active custom editor.

`resolveCustomTextEditor(document, panel)`:

1. Restricts `localResourceRoots` to `<extension>/dist/`, enables scripts, and
   disables command URIs.
2. Requires a local workspace folder with scheme `file`. Otherwise it sets a
   self-contained error HTML page (`buildErrorHtml`) telling the user annotations
   need a local workspace and suggesting **Reopen Editor With...** for the standard
   text editor.
3. Resolves the workspace-relative POSIX path with `normalizeRelativePath`; a path
   outside the workspace gets an error page.
4. Builds the webview HTML with a random nonce, CSP, asset URIs, and the Monaco
   worker bootstrap. The webview immediately posts `ready`.
5. Creates a `CanvasSession` (session id UUID, document, panel, storage, line
   cache, annotation array, load/ready flags, serialized `queue`, disposables) and
   loads `.descript/annotations/<encoded path>.json` from the workspace folder's
   `AnnotationStorage`.
6. Reconciles loaded annotations against the current document text with
   `resolveAnnotations`. If anchors changed (shifted, recovered, newly orphaned),
   the reconciled array is persisted back. If that persistence fails, the
   reconciled annotations stay in memory, a warning is logged, and the document
   still opens. A corrupt load records a startup warning and shows a non-blocking
   notice in the webview.
7. When both `ready` and `loaded` are true, sends a single `init` message
   containing session id, document URI, relative path, language id, current text,
   document version, EOL, annotations, settings, and theme.

A session is retained by URI in `sessionsByUri`; `activeSession` tracks the panel
whose view state is active so commands can target it. Panel disposal disposes the
session and its listeners.

### Host-side commands

| Command | Keybinding (when `activeCustomEditorId == 'descript.editor'`) | Behavior |
| --- | --- | --- |
| `descript.toggleDrawingMode` | `ctrl+alt+d` / `cmd+alt+d` | Posts `{ type: 'command', command: 'toggleDrawingMode' }` to the active initialized Descript session. |
| `descript.save` | `ctrl+s` / `cmd+s` | Calls `session.document.save()`; if no Descript session handles it, falls back to `workbench.action.files.save`. |

The webview also intercepts `Ctrl/Cmd+S` in capture-phase keydown and posts
`{ type: 'save' }` so saving works even when focus is inside Monaco. `Escape`
cancels an active pen/eraser gesture and leaves drawing mode, hiding the tool
palette and resetting the active tool to Pen.

## 4. Webview shell, Monaco, assets, and CSP

`src/webview/html.ts` is a pure string builder tested independently. It emits:

- a toolbar with brand, orphan badge, status text, and Draw toggle;
- `#editor-shell` containing `#monaco-editor`, the sibling `<svg id="drawing-overlay">`,
  the floating `#draw-tools` Pen/Eraser palette (hidden outside drawing mode), the
  `#eraser-cursor` footprint indicator, and a loading indicator;
- a notice area for host warnings/errors;
- an inline nonce script defining `window.__descriptBoot` and
  `self.MonacoEnvironment.getWorker`;
- a nonce `<script src=".../webview.js">` and a linked `webview.css`.

CSP:

```text
default-src 'none';
img-src ${cspSource} data:;
style-src ${cspSource} 'unsafe-inline';
font-src ${cspSource} data:;
script-src 'nonce-${nonce}' ${cspSource};
worker-src ${cspSource} blob:;
```

`${cspSource}` is resolved by VS Code for the webview (in a real VS Code host it
includes the webview origin/self and `https://*.vscode-cdn.net`). `script-src`
allows the nonce and extension resource scripts; `worker-src` allows resource
workers and the blob shim described below. Fonts are emitted as data URLs by
esbuild (`loader: { '.ttf': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' }`),
so Monaco's codicon font loads under `font-src ... data:` and works in the browser
harness as well.

### Monaco integration

`src/webview/editor/monacoEditor.ts`:

- Imports `monaco-editor` and its language contributions through the package's
  ESM entry. TypeScript paths in `tsconfig.json` map `monaco-editor` to
  `node_modules/monaco-editor/esm/vs/editor/editor.api.js` etc.
- Creates a model with the document URI, initial text, resolved Monaco language,
  and EOL (LF or CRLF), then `monaco.editor.create` with the full synchronized
  `EditorOptions` payload (`settings.editor`), `fixedOverflowWidgets`, and
  `automaticLayout`. It also updates model options (`tabSize`, `insertSpaces`,
  `trimAutoWhitespace`, `bracketColorizationOptions`) on init and on live settings
  changes.
- Maps VS Code language ids to Monaco ids (`src/core/languages.ts`), including
  React/JSX aliases, JSONC/JSON5 -> JSON, Vue/Svelte/Astro -> HTML, TOML/env ->
  INI, shell variants -> shell, C -> C++, Markdown/YAML aliases, etc. Unknown ids
  fall back to `plaintext`. TypeScript defaults enable JSX (`JsxEmit.React`) and
  `allowNonTsExtensions`.
- `src/editors/editorSettings.ts` reads comprehensive `editor.*` settings with
  `vscode.workspace.getConfiguration('editor', { uri, languageId })` (flattened
  nested settings and language overrides) plus the two `descript` stroke settings.
  Values are clamped/sanitized and shaped into `EditorOptions`
  (`src/shared/editorOptions.ts`), whose field names match Monaco's option names so
  the webview can pass `settings.editor` directly to `editor.updateOptions`.
  Extension-only settings remain `descript.defaultStrokeColor` and
  `descript.defaultStrokeWidth`; `readThemeKind()` maps VS Code's active color
  theme kind.
- `src/editors/editorTheme.ts` resolves the active `workbench.colorTheme`
  contribution from `vscode.extensions.all` (including NLS labels and copied
  extensions), loads JSON/JSONC theme files and include chains from disk, and
  merges theme `semanticTokenColors`, `workbench.colorCustomizations`,
  `editor.tokenColorCustomizations`, and `editor.semanticTokenColorCustomizations`
  (global and `[Theme Name]` scoped) through pure helpers in `src/core/theme.ts`
  into an `EditorTheme` (`kind`, `name`, Monaco `colors`, and Monaco `rules`), using
  the document's `languageId` for semantic selectors. If no theme file or
  token-color/semantic-color source could be loaded, `includeTokenRules: false`
  keeps Monaco's built-in token rules. `.tmTheme` XML token files are not parsed.
- Defines a `descript` Monaco theme (`inherit: true`) with VS Code theme colors
  mapped from registered Monaco color IDs. `readThemeColors` combines theme-file
  fallback colors with live computed `--vscode-*` CSS variables (CSS variables win
  once injected), and `MonacoEditorHost` refreshes on `themeChanged`, DOM/style
  mutations, animation frames, and short retry timers so delayed webview CSS
  injection settles. Workbench chrome uses VS Code CSS variables directly.
- Keeps `settings` updated via `updateSettings`; theme updates via
  `updateTheme`; model/editor/theme timers/observer are disposed on teardown.

### Worker loading and CSP

Monaco 0.58 offloads TypeScript/JavaScript, JSON, CSS, and HTML language services
to web workers. `esbuild.mjs` bundles five self-contained IIFE worker entry points:

- `src/webview/workers/editor.worker.ts` -> `dist/workers/editor.worker.js`
- `src/webview/workers/ts.worker.ts` -> `dist/workers/ts.worker.js`
- `src/webview/workers/json.worker.ts` -> `dist/workers/json.worker.js`
- `src/webview/workers/css.worker.ts` -> `dist/workers/css.worker.js`
- `src/webview/workers/html.worker.ts` -> `dist/workers/html.worker.js`

Why a custom `getWorker` instead of Monaco's built-in `getWorkerUrl`:

- In Monaco 0.58, returning a URL from `getWorkerUrl` makes Monaco create a
  module worker via a `blob:` wrapper that dynamically imports the worker URL.
  That conflicts with the webview CSP (module blob workers/dynamic imports need
  broader script rules) and fails in practice.
- Instead, `MonacoEnvironment.getWorker(_moduleId, label)` selects the URL from
  `window.__descriptBoot.workers` based on the worker label (`json`,
  `typescript`/`javascript`, `css`/`scss`/`less`, `html`/`handlebars`/`razor`,
  default `editor`).
- It first tries a direct classic `new Worker(url, { name: label })`. This works
  in same-origin harness servers.
- In VS Code webviews, resource files live on the webview resource CDN origin,
  which is cross-origin to the webview document. A direct classic `Worker(url)`
  throws `SecurityError`. The `catch` path creates a same-origin blob worker:
  `new Worker(URL.createObjectURL(new Blob(['importScripts(' + JSON.stringify(url) + ');'])))`.
  The worker bundle is self-contained and classic, so `importScripts` loads it;
  `script-src ${cspSource}` and `worker-src ${cspSource} blob:` allow this.
- The inline bootstrap itself needs the nonce; all extension assets are local.

Production builds set `minify: true` and omit inline sourcemaps for extension,
webview, and workers; development builds use inline sourcemaps for debugging.

### Overlay and geometry queries

`#monaco-editor` and `#drawing-overlay` are absolute-positioned siblings with
identical bounds inside `#editor-shell`. The SVG sits above Monaco and has
`pointer-events: none` unless drawing mode adds `is-drawing` (pseudo-class
`.drawing-overlay.is-drawing { pointer-events: auto; }`); strokes themselves use
`pointer-events="none"`. `#draw-tools` (right-side Pen/Eraser palette) and the
`#eraser-cursor` footprint sit above the SVG without receiving pointer events
except on the palette buttons, so drawing/erasing continues over the whole editor
surface. In eraser mode `.drawing-overlay.is-erasing` hides the native cursor and
the footprint follows pointer moves.

Pure eraser geometry lives in `src/core/geometry.ts`:
`pointToSegmentDistanceSquared` computes point-to-segment distance, and
`eraserTouchesStroke(viewportPoints, strokeWidth, from, to, ERASER_RADIUS)` tests
the pointer gesture segment (including zero-length clicks) against every segment
of a stroke (and its endpoints/single-point dot) using radius
`ERASER_RADIUS = 12` CSS pixels plus half the stroke width, plus segment
intersection against the stroke centerline.

`MonacoEditorHost` exposes the geometry used by drawing:

- `getMetrics()`: `charWidth` from Monaco `fontInfo.typicalHalfwidthCharacterWidth`
  (fallback `spaceWidth`, then `fontSize * 0.6`) and `lineHeight` from
  `fontInfo.lineHeight` (fallback configured line height, then round
  `fontSize * 1.5`).
- `getAnchorOrigin(line)`: viewport-relative top-left of the anchor line's text
  origin: `x = layoutInfo.contentLeft - getScrollLeft()`,
  `y = getTopForLineNumber(line) - getScrollTop()`. Returns `null` for invalid or
  out-of-range lines.
- `locateLineAtClientPoint(clientX, clientY)`: calls
  `editor.getTargetAtClientPoint(clientX, clientY)` and uses the returned
  position when valid; otherwise falls back to a binary search over
  `getTopForLineNumber` against the editor DOM bounds and scroll offsets, so clicks
  in empty space or the margin still resolve to a line (column 0).

## 5. Text synchronization

The authoritative text is `vscode.TextDocument`. The webview's Monaco model is a
synchronized editable copy.

### Protocol messages

`src/shared/protocol.ts` defines the shared unions. Webview -> host messages are
all validated at runtime by `parseWebviewMessage`; malformed messages are ignored
and logged, never applied.

| Direction | Type | Payload / purpose |
| --- | --- | --- |
| webview -> host | `ready` | Webview bootstrapped; host answers with `init` once storage load completes. |
| webview -> host | `edit` | `requestId`, `baseVersion` (document version the model was based on), full `text` (<= 20,000,000 chars). |
| webview -> host | `save` | Ask host to call `document.save()`. |
| webview -> host | `createFreehand` | `strokeId` (`[A-Za-z0-9_-]{1,128}`), 1-based `line`, 0-based `column`, validated `points` (1..6000), validated `style`. |
| webview -> host | `deleteAnnotations` | `deletionId` (`[A-Za-z0-9_-]{1,128}`) and non-empty unique `ids` (<= 2000, each <= 128 chars): one completed eraser gesture. |
| webview -> host | `fatal` | Webview failed to start; host logs and shows an error message. |
| host -> webview | `init` | Full initial state: session/document ids, relative path, language, text, version, EOL, annotations, settings (`EditorSettings`), theme (`EditorTheme`). |
| host -> webview | `documentChanged` | New document `version`, `text`, `eol`, optional `originSessionId`. |
| host -> webview | `editAck` | Ack for `requestId` with new document `version`. |
| host -> webview | `resync` | Request id (optional), authoritative `version`, `text`, `eol`. |
| host -> webview | `annotationsUpdated` | Authoritative annotation array, optional `acknowledgedStrokeId`, optional `acknowledgedDeletionId`. |
| host -> webview | `annotationFailed` | `strokeId` and error message; webview removes pending stroke. |
| host -> webview | `command` | `toggleDrawingMode`. |
| host -> webview | `settingsChanged` | Re-read `EditorSettings` (`editor: EditorOptions` + stroke defaults). |
| host -> webview | `themeChanged` | New resolved `EditorTheme` (kind, name, colors, token rules). |
| host -> webview | `notice` | `info` / `warning` / `error` message for the notice area. |

### Webview -> host edits

`DocumentSync` listens to `model.onDidChangeContent`. While not applying host
text, local edits schedule a microtask flush:

- At most one edit request is in flight. Any local edits made while waiting are
  coalesced; the next flush sends the latest full model text after ACK.
- The request carries `baseVersion = hostVersion` and the latest model text.
- On the host, `handleEdit` runs inside the session's serialized queue:
  - If `document.version !== baseVersion`, the host does not apply the edit; it
    replies `resync` with its current version/text/eol. This prevents overwriting
    a concurrent external change.
  - Otherwise it computes `diffText(currentText, message.text)` (a single minimal
    UTF-16 replacement range, surrogate-pair safe). No diff -> `editAck` without a
    WorkspaceEdit.
  - It applies `WorkspaceEdit.replace(uri, range, diff.text)` tagged with a
    `pendingOrigins` entry (session id + unique token) so the resulting
    `onDidChangeTextDocument` event can be recognized as this session's own echo.
  - Success -> `editAck` with the new document version. Failure or exception ->
    `resync` with current host text.
- `src/core/textDiff.ts` computes the longest common prefix/suffix without
  splitting surrogate pairs and exposes `applyTextDiff` for tests.

### Host -> webview updates and echo suppression

`DescriptEditorProvider.onDocumentChanged` handles every `TextDocument` change:

1. Re-split lines and reconcile annotations against VS Code-provided content
   changes (section 6). If anchors changed, persist annotations asynchronously
   (errors logged, never dropping annotations).
2. Take and clear any `pendingOrigins` entry for the URI. If its session id
   matches this session and the document is initialized, the change is this
   webview's own echo: no `documentChanged` is sent back (avoiding loops).
3. Otherwise send `{ type: 'documentChanged', version, text, eol, originSessionId }`
   to the initialized webview.
4. If anchors changed, also send `annotationsUpdated`.

In the webview:

- `handleDocumentChanged` ignores messages whose `originSessionId` equals its own
  session id. If an edit is in flight, the message is saved as `deferredExternal`
  to wait for the pending ACK/resync; otherwise it calls `reconcileExternal`.
- `handleEditAck` requires a matching `requestId`; it clears `inFlight`, updates
  `hostVersion`, sets `acknowledgedText = sent.text`, then reconciles a newer
  deferred external state if present, and flushes remaining local input.
- `handleResync` clears the matching in-flight request (or any if no request id),
  then calls `reconcileExternal` with authoritative host text.

### Rebasing unacknowledged local input

`reconcileExternal(hostText, version, eol)` computes
`rebaseText(acknowledgedText, localText, hostText)` so unsaved local typing made
after the last ACK is not lost when host text arrives. `applyExternal` applies the
diff to Monaco using `editor.executeEdits('descript-host', ...)` under
`applyingHost = true` (prevents echo), updates EOL via `model.setEOL`, updates
`hostVersion`, and sets `acknowledgedText` to the authoritative host text while
keeping rebased local text in the model. A subsequent `flush()` sends the rebased
local text as the next edit.

`rebaseText(base, local, host)` in `src/core/textDiff.ts` combines two
single-range diffs from the same base:

- If only one side changed, use that side.
- Concurrent insertions at the same offset: host insertion first, then local
  insertion.
- Disjoint local-before-host: apply local diff at unchanged offsets to host text.
- Disjoint host-before-local: shift local offsets by the host replacement length
  and apply.
- Overlapping replacements: replace the union range with host replacement text
  followed by local replacement text, preserving both sides rather than dropping
  either. This is a deliberately small sync merge, not a general merge tool.

## 6. Annotations, geometry, and drawing flow

### Data model

`src/models/Annotation.ts` defines schema version 1 and limits:

- `MAX_ANNOTATIONS_PER_FILE = 2000`, `MAX_POINTS_PER_STROKE = 6000`,
  `MAX_LINE_TEXT_LENGTH = 2000`, `MAX_CONTEXT_LINE_LENGTH = 500`,
  `MAX_ABS_COORDINATE = 100000`, width 0.5..32, default `#F97316` and width 3,
  coordinate rounding to 4 decimal places.
- `LineAnchor`: `line` (1-based resolved), `column` (0-based), normalized
  `lineText`, FNV-1a 8-hex `fingerprint`, up to two normalized `contextBefore` and
  `contextAfter` lines, `originalLine` (first captured line), `orphaned`, optional
  `orphanReason` (`deleted | changed | unmatched`), and `confidence` (0..1).
- `StrokePoint`: `x` in character cells, `y` in line heights, both relative to the
  anchor line's text origin (column 1 text start, top of line).
- `StrokeStyle`: `color` (`#rgb` or `#rrggbb`, normalized) and `strokeWidth` in
  CSS pixels.
- `FreehandAnnotation`: `id`, `type: 'freehand'`, `anchor`, `points`, `style`,
  `createdAt`, `updatedAt`. The union type leaves room for future kinds.
- `AnnotationDocument`: `schemaVersion`, optional `generator`, `document.path`
  (workspace-relative POSIX path), `annotations`, `updatedAt`.

### Capturing a freehand stroke

1. The toolbar **Draw** button, host command, or `Esc` controls drawing mode
   (`setDrawingMode`). Entering drawing mode shows the floating right-side
   `#draw-tools` palette with **Pen** active by default, adds `is-drawing` to the
   SVG overlay (capturing pointer events), and focuses Monaco so keyboard editing
   remains available when drawing is off. Selecting **Pen** or **Eraser** calls
   `applyToolState`: it toggles `FreehandController` / `EraserController`
   enablement, the SVG `is-erasing` cursor class, `data-tool`, `aria-pressed`, and
   the eraser footprint. Leaving drawing mode hides the palette, resets
   `activeTool` to `pen`, and disables both controllers (cancelling any live
   gesture/preview).
2. On `pointerdown`, only primary button 0 is accepted. `FreehandController` maps
   the client point with `host.locateLineAtClientPoint` to the document line and
   column under the pointer. That line is the gesture's **anchor line**. If line
   or anchor origin cannot be resolved, the gesture is ignored.
3. The first point is converted with `viewportPointToUnits`:
   `x = (viewportX - anchorOrigin.x) / charWidth`,
   `y = (viewportY - anchorOrigin.y) / lineHeight`, using SVG-relative viewport
   coordinates. The controller calls `setPointerCapture` (best effort) so dragging
   outside the SVG still delivers events.
4. On `pointermove`/`pointerup`, each new point is converted relative to the same
   anchor line and skipped if it duplicates the previous unit point. Points are
   capped at `MAX_POINTS_PER_STROKE`. Live rendering uses the same overlay path
   builder; releasing finishes and calls `onComplete`.
5. Pointer cancel, lost capture, disabling drawing, or disposing cancels the live
   gesture. `cancelActive` clears `active` before releasing capture to avoid
   synchronous `lostpointercapture` re-entrancy.
6. In `main.ts`, `onStrokeComplete` assigns a temporary `strokeId`, stores a
   `PendingStroke` for optimistic rendering, and posts `createFreehand` with the
   anchor line/column, points, and style. The host chooses the persistent UUID.

### Host commit and autosave

On `createFreehand`:

1. The host checks the requested line still exists in the current document; if
   not, it posts `annotationFailed` with the stroke id.
2. It builds a `FreehandAnnotation` with a host-generated UUID and
   `captureLineAnchor(lines, line, column)` from the current document text.
3. It appends the annotation to `session.annotations` and awaits
   `storage.save(session.relativePath, session.annotations)` (validated, atomic,
   queued per file). Document-change reconciliation may run while that save is in
   flight.
4. On success, it posts `annotationsUpdated` with `acknowledgedStrokeId`; the
   webview removes the pending stroke and renders the authoritative annotation.
5. On failure, it removes the annotation **by id from the current array** (which
   may include reconciled anchors), logs the error, posts `annotationFailed`, and
   posts the corrected `annotationsUpdated`; the webview drops the pending stroke
   and shows an error notice. No unsaved annotation remains drawn.

### Eraser gesture, deletion, and rollback

1. While drawing mode is on with the Eraser tool selected, `EraserController` owns
   SVG pointer capture. Each gesture keeps the pointer id, last screen point, and
   a set of erased annotation ids. Pointer-down accepts primary button 0 and
   immediately hit-tests the initial click point against all visible targets.
2. Visible targets are non-orphaned annotations that are not already pending
   deletion. `hitTest` projects each target's stored points through
   `strokeToViewportPoints` with the current anchor origin and metrics, then calls
   `eraserTouchesStroke` with `ERASER_RADIUS` (12 px) and the stroke width. Any
   touch marks the **entire** stroke. Pointer-move tests the segment from the last
   point to the current point, so fast drags cannot skip strokes between samples.
3. Marked ids are held in `pendingErasePreview`; `visibleAnnotations()` filters them
   from rendering immediately (optimistic removal) and `main.ts` updates
   `data-erasing` and the status (`N stroke(s) marked — release to delete`).
4. On pointer-up, the final segment is hit-tested and `finishActive` calls
   `onComplete(ids)`. Pointer cancel, lost capture, disabling drawing, `Esc`, or
   disposal instead call `cancelActive`, clearing the preview and releasing capture
   without deleting. `active` is cleared before releasing capture to avoid
   synchronous `lostpointercapture` re-entrancy.
5. `eraseAnnotations(ids)` in `main.ts` filters ids against known annotations and
   pending deletions, records the batch in `pendingDeleteIds` /
   `pendingDeletions`, schedules a render, and posts one
   `{ type: 'deleteAnnotations', deletionId, ids }` per completed gesture. Multiple
   strokes touched in one gesture are therefore one prompt delete/ack/rollback unit.
6. The host's `handleDeleteAnnotations` filters the current annotation array by id.
   If no ids match, it immediately posts `annotationsUpdated` with
   `acknowledgedDeletionId`. Otherwise it updates `session.annotations` and awaits
   one atomic `storage.save`. On success it posts `annotationsUpdated` with the
   remaining array and `acknowledgedDeletionId`. On storage failure it restores the
   removed entries into the **current** array (filtering by id so concurrent anchor
   reconciliation is preserved), logs the error, posts the restored
   `annotationsUpdated` with `acknowledgedDeletionId` (so pending state clears), and
   posts an error `notice`. Deletion never touches the source document.
7. In the webview, `annotationsUpdated` with `acknowledgedDeletionId` removes the
   batch from `pendingDeletions` / `pendingDeleteIds` and replaces annotations with
   the authoritative array, so a failed deletion reappears rather than staying
   optimistically hidden. Interleaved anchor updates do not lose pending deletion
   state because pending ids are tracked separately from the annotation array.

### Rendering from geometry

`DrawingOverlay` listens to Monaco scroll, layout, and configuration changes, model
content changes, and a `ResizeObserver` on `#editor-shell`, and coalesces renders
with `requestAnimationFrame`.

For each visible annotation (skipping `orphaned` ones, active `pendingErasePreview`
ids, and `pendingDeleteIds`), pending stroke, and live stroke:

1. Resolve the current anchor origin with `host.getAnchorOrigin(annotation.anchor.line)`.
2. Convert stored points with `unitsToViewportPoint`: `x = origin.x + point.x *
   charWidth`, `y = origin.y + point.y * lineHeight`.
3. Build a smooth SVG path with quadratic midpoint smoothing
   (`buildSmoothPath`): one point becomes a tiny line segment visible via round
   caps; two points become a line; three or more use `M first` then `Q` through
   each intermediate point to the midpoint with the next, ending with `L last`.
4. Emit `<path>` elements with `fill="none"`, theme-independent explicit stroke
   color/width, round caps/joins, `pointer-events="none"`, and
   `data-descript-stroke="annotation:<id>"` (or `pending:<id>`, `live-stroke`).
   The overlay is cleared and rebuilt from a `DocumentFragment`.

Because stored points are in relative units and the anchor origin is queried from
Monaco each frame, scrolling, resizing, wrapping, font or line-height changes, and
editing lines above the anchor all move/rescale the rendered path without mutating
stored points. Orphaned annotations are intentionally not drawn at a guessed
location; the toolbar badge reports how many are preserved but hidden.

The overlay also computes the orphan count and updates the toolbar badge
(`1 orphaned` / `N orphaned`, hidden when zero).

## 7. Anchoring and reconciliation

Anchoring is pure (`src/core/anchoring.ts`) and locks the core product invariant:
recover what can be matched reliably, mark the rest orphaned with the original
fingerprint intact, never silently delete, and never silently attach a deleted
annotation to unrelated code.

### Capturing anchors

`captureLineAnchor(lines, line, column)`:

- clamps line to the document (documents always have at least one line);
- trims the 0-based column to the raw line length;
- normalizes whitespace for `lineText` (`\s+` -> single space, trim) and truncates
  to limits;
- computes the 8-hex FNV-1a `fingerprint` of normalized text;
- captures up to two normalized lines before and after as context;
- sets `originalLine = line`, `orphaned = false`, `confidence = 1`.

`originalLine` remains the first captured line even after later accepted matches
move the anchor; `line` is the current resolved line.

### Applying explicit document changes

`reconcileAfterChanges(annotations, changes, newLines)` receives VS Code change
ranges relative to the pre-change document, sorts them, and maps each anchor's
line:

- Compute the 0-based/1-based start and end lines of each change and
  `lineDelta = insertedLineBreaks - removedLines`.
- A change whose range ends before the first character of the anchor line only
  shifts it. The special boundary case (range ends at character 0 of the anchor
  line) counts as "before", covering pressing Enter at column 0 or deleting all
  lines above an anchor; this avoids falsely flagging a pure shift as a deletion.
- A change that touches any content of the anchor line marks the anchor as
  affected: `deleted` when it is a full-line deletion (`text === ''`, start/end
  columns 0, end line > start line), otherwise `changed` (a deletion reason takes
  precedence).
- Shifted lines are clamped to the new document's line count and used as hints for
  `resolveAnnotations(..., hints, preferredOrphanReasons)`.

### Resolution rules

`resolveAnchor(anchor, context, hintLine, preferredOrphanReason)` scores candidate
lines using:

- `lineScore`: 1 for exact normalized equality; otherwise
  `0.65 * levenshteinSimilarity + 0.35 * tokenJaccard`; for empty anchors only
  empty candidates score 1.
- `contextScore`: weighted similarity (`fastSimilarity`: token Jaccard plus prefix
  match) of up to two context lines above and below, giving closer context lines
  higher weight.
- `proximity = 1 - min(1, |candidate - hint| / 100)`.
- Total score uses `0.68 * lineScore + 0.22 * contextScore + 0.10 * proximity`, or
  for empty-line anchors `0.45 * lineScore + 0.45 * contextScore + 0.10 * proximity`.

Candidate lines include the hint line, exact matches of the stored line text,
clusters from identifier tokens (top 12 token-overlap candidates), lines adjacent
to context matches (which finds moved blocks and disambiguates duplicates/blank
lines), and the +-50 line window around the hint. A best candidate must remain
competitive with the hint target within 0.03 to win at the hint.

Resolution steps:

1. **At the hint line:** accept if the line text is exact and score >= 0.82, or
   lineScore >= 0.55 and score >= 0.66, or (empty anchor) target score >= 0.62,
   and the target is competitive. `refreshAnchor` captures fresh line text/
   context/confidence at the hint line while preserving `originalLine`, clearing
   `orphaned`.
2. **Elsewhere:** accept the best candidate if its lineScore passes the valid-line
   threshold (exact for empty anchors, >= 0.55 otherwise) and total score >= 0.62.
   This handles moved or moderately rewritten lines and orphan recovery.
3. **Otherwise orphan:** keep the **original** stored lineText/fingerprint/context
   (do not overwrite with unrelated candidate text), set `orphaned: true`, record
   `orphanReason`, place `line` at the hint, and set confidence from the
   candidate/hint score. On load-time resolution without explicit edits, the
   reason is heuristic: `changed` if the old normalized line text still exists
   somewhere or was empty, otherwise `deleted`; an already orphaned anchor keeps
   its existing reason.

`resolveAnnotations` returns `{ annotations, changed, changedIds, orphanedIds,
recoveredIds }` where unchanged anchors keep object identity. Because orphaned
anchors retain their original lineText/fingerprint, undoing the deletion or later
restoring that line lets a subsequent reconciliation recover the annotation
(clearing `orphaned`, updating position/confidence, and persisting). Already good
anchors that still match stay in place; duplicate lines are disambiguated by
context.

Load-time reconciliation runs once when the custom editor opens with no explicit
edit ranges (hints = stored lines). Changes made while the document is open run
through `onDidChangeTextDocument` with explicit change ranges.

## 8. Storage and trust boundary

### Layout and path encoding

`AnnotationStorage` stores data under `<workspaceRoot>/.descript/annotations/`.
The storage directory is fixed to `.descript` (`normalizeStorageDirectory` still
supports a relative override for tests/embedding).

`src/storage/paths.ts`:

- `normalizeRelativePath` converts backslashes to `/`, strips leading `./`,
  collapses duplicate `/`, rejects absolute paths, drive letters, empty segments,
  `.`/`..`, and NUL. It returns a POSIX workspace-relative path.
- `encodePathSegment` percent-encodes Windows-illegal characters
  (`<>:"|?*%\` plus control chars), trailing dots/spaces, and the first character
  of Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`..`COM9`,
  `LPT1`..`LPT9`, with optional extension). Encoding `%` itself and the reserved
  initial character keeps the mapping reversible and collision-free (for example
  `con.ts` -> `%63on.ts`, while literal `%63on.ts` encodes `%` -> `%2563on.ts`).
- `annotationFileRelativePath(rel)` produces
  `.descript/annotations/<encoded segments>.json`; full relative path segments
  are preserved so equal basenames in different directories do not collide.
- `decodePathSegment` and `sourcePathFromAnnotationFile` invert the layout.
- `absoluteFromRelative(root, relative)` resolves and verifies the result stays
  inside the workspace root.

### Validation

`src/shared/validation.ts` is the data trust boundary and is used both for webview
messages and storage load/save:

- `validateStrokePoint` requires finite integer-ish/number coordinates within
  limits, rounded to 4 decimals.
- `validateStrokeStyle` normalizes hex colors and clamps width into 0.5..32.
- `validateLineAnchor` validates line/column bounds, normalized line text/context
  lengths, fingerprint format, orphan state/reason, and confidence range.
- `validateAnnotationDocument` checks `schemaVersion === 1` (future/unknown versions
  are rejected, triggering backup on load), `document.path` matches the expected
  workspace-relative path, annotation count and ids uniqueness/types, point count,
  and timestamps. It rebuilds sanitized copies so callers cannot mutate stored
  objects accidentally.
- `parseWebviewMessage` separately validates each host-bound message type and
  reconstructs sanitized payloads; invalid messages return `undefined`.

### Load behavior

`storage.load(relativePath)`:

- Resolves the file path and tries to read UTF-8 JSON.
- `ENOENT` returns `{ data: null, exists: false }`; **no directories or files are
  created by reading**.
- On valid data returns `{ data, exists: true }` after validation.
- On JSON parse error or validation failure, renames the file to
  `<file>.corrupt-<ISO timestamp>` (with a numeric suffix on collision; copy+delete
  fallback if rename fails), logs a warning, and returns `{ data: null, exists:
  true, backupPath, warning }`. The corrupt file is never overwritten or deleted.

### Save behavior and invariants

`storage.save(relativePath, annotations)`:

- **Zero annotations:** enqueued per absolute file path. Inside the queue it
  inspects the existing file (so corruption that appeared after an earlier
  load/save is still backed up), removes the current file if present, prunes empty
  directories up to and including `.descript/` (stopping at the workspace storage
  root; if a backup file lives in the directory, pruning stops naturally), and
  returns `{ filePath: null, removed, annotationCount: 0 }`.
- **Non-zero annotations:** builds an `AnnotationDocument` (`schemaVersion: 1`,
  generator `descript/0.3.0`, normalized `document.path`, annotations,
  `updatedAt`), validates it with `validateAnnotationDocument` (throwing
  `StorageError('INVALID_DATA')` before touching disk if invalid), serializes
  pretty JSON with trailing newline.
- Enqueued per absolute path (`writeQueues` promise chain) so concurrent saves for
  the same file serialize. Before writing, it **always inspects the current file**
  again: a corrupt file is moved to `.corrupt-*` before the fresh write. The
  inspection is deliberately not cached because external corruption can happen
  after any earlier load or save.
- `atomicWrite` writes a random temp file (`<file>.<pid>.<base36 time>.<random>.tmp`)
  and renames it over the destination; on Windows rename-over-existing failures it
  falls back to remove-then-rename while keeping the temp file until the rename
  succeeds. On failure the temp file is removed and a `StorageError('IO')` is
  thrown.
- Callers keep their own annotation array; validation clones into a new document.

Other host invariants:

- If persisting reconciled anchors fails during load, the provider keeps the
  reconciled in-memory annotations and opens the document with a warning rather
  than discarding user annotations.
- If autosaving a new freehand fails, the provider rolls back by annotation id,
  removes the optimistic pending stroke in the webview, and shows an error notice.
- If persisting an eraser deletion batch fails, the provider restores the removed
  annotations into the current array (by id, preserving concurrent anchor
  reconciliation), posts `annotationsUpdated` with `acknowledgedDeletionId` so the
  webview clears pending-deletion state and redraws the strokes, and posts an error
  notice. Each completed eraser gesture is one atomic save and one acknowledgement.
- Session messages are serialized through `session.queue`, so edits, saves,
  freehand commits, annotation deletions, and anchor persistence initiated from
  messages cannot interleave out of order. `createFreehand` and deletion failure
  rollbacks filter the current array by id because anchor reconciliation may have
  updated/replaced entries during an await.
- The annotation JSON is never written into source files. `.descript/` is the
  only storage location this version reads or writes.

## 9. Theme, settings, and UI details

### Editor settings

- `EditorSettings` is `{ editor: EditorOptions, defaultStrokeColor,
  defaultStrokeWidth }`. `EditorOptions` (`src/shared/editorOptions.ts`) is a
  serializable subset of Monaco's standalone editor options using Monaco field
  names; `readEditorSettings(document)` calls
  `workspace.getConfiguration('editor', { uri, languageId })` so flattened nested
  settings (`scrollbar.*`, `minimap.*`, `suggest.*`, `unicodeHighlight.*`, etc.) and
  `[language]` overrides resolve to effective per-document values.
- `src/editors/editorSettings.ts` sanitizes values with helpers (`asNumber`,
  `asBoolean`, `enumValue`, range clamps, `normalizeRulers`,
  `normalizeAllowedCharacters`, `normalizeAllowedLocales`,
  `wordBasedSuggestionsValue`, `quickSuggestionsSetting`, etc.). Defaults mirror
  VS Code where practical; invalid values fall back safely. Examples: font size
  6..100, line height 0..200 (0 means Monaco default), tab size 1..16, word-wrap
  column 20..1000, cursor width 0..20, stroke width 0.5..32. Invalid stroke color
  falls back to `#F97316`. Extension settings remain only
  `descript.defaultStrokeColor` and `descript.defaultStrokeWidth`.
- The webview passes `settings.editor` to `monaco.editor.create` and
  `editor.updateOptions`, and updates model options (`tabSize`, `insertSpaces`,
  `trimAutoWhitespace`, `bracketColorizationOptions`) on init and every live
  `settingsChanged`. Live configuration changes are broadcast to all initialized
  sessions when `event.affectsConfiguration('editor')` or `'descript'` fires.
  VS Code-only settings/features that standalone Monaco cannot execute (for example
  format-on-save or other extensions' editor contributions) are not mirrored.
- `readThemeKind()` maps VS Code's active color theme to
  `light | dark | high-contrast | high-contrast-light`; `eolOf()` maps CRLF/LF.

### Theme resolution and application

- `src/core/theme.ts` is DOM/VS Code-free and unit tested: `parseJsonc` strips
  comments/trailing commas with string awareness; `normalizeThemeFile` reads
  `name`/`include`/`colors`/inline or referenced `tokenColors` and
  `semanticTokenColors`; `mergeResolvedThemes` cascades include chains (child
  colors override, token rules append in order, semantic token colors merge by key);
  `normalizeThemeColor` converts `#rgb/#rgba/#rrggbb/#rrggbbaa`, `rgb()/rgba()`
  (including percentages/alpha) and `transparent` into `#RRGGBB[AA]` for Monaco;
  `resolveColorCustomizations` merges global and `[Active Theme]` scoped
  `workbench.colorCustomizations`; `entriesFromTokenCustomizations` handles named
  categories (`comments`, `strings`, `keywords`, `numbers`, `types`, `functions`,
  `variables`) plus `textMateRules`, including `[Theme Name]` scopes.
- `TOKEN_SCOPE_CANDIDATES` maps hundreds of Monarch token selectors to candidate
  TextMate scopes, and `buildMonacoTokenRules` resolves the most specific matching
  scope rules (with cascade ordering), falling back to the theme's
  `editor.foreground` for mapped tokens without a resolved style. TextMate
  descendant selectors are ignored and some sub-scope distinctions collapse because
  standalone Monaco tokenizers emit simplified tokens. `includeTokenRules: false`
  returns no rules (preserving Monaco base token rules) when a theme/token source
  could not be resolved.
- Semantic token theme resolution: `TOKEN_SEMANTIC_CANDIDATES` maps known Monaco
  token names (`namespace`, `property`, `function`, `predefined.function`,
  `variable.parameter`, `identifier`, `type.identifier`, etc.) to semantic
  selectors. `resolveSemanticTokenCustomizations` merges global and active-theme
  `editor.semanticTokenColorCustomizations.rules`; semantic selectors parse
  modifiers and `:language` qualifiers, match from most to least specific, and their
  resolved style is applied before the TextMate fallback for the same token.
- Python tokenization: pure-core `src/core/pythonTokenizer.ts` lexes/classifies one
  line at a time with a serializable/clonable state (`tripleQuote` for multiline
  triple-quoted strings, `def` parameter-list depth and parameter expectation across
  multiline signatures, imports, loop/assignment targets, and symbol kinds for
  variables/parameters/functions/types/namespaces). It emits Monaco token names such
  as `namespace`, `function`, `predefined.function`, `variable.parameter`,
  `identifier`, `type.identifier`, `property`, `keyword.function`,
  `keyword.control`, `keyword.control.import`, `keyword.operator.*`,
  `constant.language`, `string`, `string.escape`, `number`, and `comment` (unary
  signed number literals fold into number tokens). `src/webview/editor/pythonLanguage.ts`
  registers the provider once with `monaco.languages.setTokensProvider('python', ...)`
  and wraps the core state for Monaco `IState.clone/equals`; `MonacoEditorHost`
  calls it before resolving the model language, replacing Monaco's generic Python
  Monarch grammar while other languages keep their bundled tokenizers.
- `MONACO_THEME_COLOR_BINDINGS` maps VS Code color IDs to Monaco's registered
  color IDs (editor background/foreground/line numbers/cursor/selection/find/match,
  guides, brackets, widgets, suggestions, hovers, ghost text/code lens/inlay hints,
  sticky scroll, overview ruler, errors/warnings/info, lightbulb, minimap,
  scrollbars, input/list/menu colors, etc.). Unregistered VS Code color IDs are
  intentionally omitted.
- `src/editors/editorTheme.ts` collects theme contributions from
  `vscode.extensions.all` (resolving `%nls%` labels from `package.nls*.json` and
  matching setting id/label/raw label with fallbacks for built-in dark/light/high
  contrast themes), loads JSON/JSONC theme files and include chains from disk, and
  marks whether any token-color or semantic-color source was parsed. Token-color
  string references are resolved relative to the theme file; `.tmTheme` XML files
  are detected and treated as unavailable so JSON workbench colors still apply while
  Monaco keeps its base token rules. `readEditorTheme` merges
  `workbench.colorCustomizations`, `editor.tokenColorCustomizations`, and
  `editor.semanticTokenColorCustomizations` and returns
  `EditorTheme { kind, name, colors, rules }` using the document languageId.
- `MonacoEditorHost` merges theme-file fallback colors with computed
  `--vscode-*` CSS variables from `document.body` (CSS variables take precedence
  once VS Code injects the new theme), defines the `descript` Monaco theme with
  `inherit: true` and `base` derived from `theme.kind`, and calls
  `monaco.editor.setTheme('descript')` only when a color/rule signature changes.
  Refresh triggers include `themeChanged`, `onDidChangeActiveColorTheme`, DOM/style
  mutations observed via `MutationObserver`, animation frames, and [60, 200, 500] ms
  timers to handle delayed CSS variable injection. `document.body.dataset.theme`
  exposes the resolved light/dark/high-contrast kind.
- Theme broadcasts are sent to initialized sessions on `editor`/`descript`
  configuration changes, `workbench.colorTheme` / `workbench.colorCustomizations`
  changes, and active color theme changes.

### UI details

- The toolbar and floating palette use VS Code CSS variables
  (`--vscode-button-*`, `--vscode-editorWidget-*`, `--vscode-panel-border`,
  `--vscode-foreground`, warning/error colors, etc.) with fallbacks so they remain
  readable without injected theme variables (unit tests, harness). The webview body
  exposes `data-descript-state` (`loading|ready|error`), `data-drawing`,
  `data-tool` (`none|pen|eraser`), `data-annotation-count`, `data-orphan-count`,
  `data-erasing`, and `data-theme` for styling and diagnostics.
- Notices auto-hide after 4 seconds for info and 8 seconds for warning/error. An
  error during initialization shows an error overlay and posts `fatal`.
- Status text reflects loading, Freehand idle, Drawing mode instructions, Eraser
  instructions, `Anchored to line N — release to save`, `Anchored`, or
  `N stroke(s) marked — release to delete`. Orphaned annotations update the toolbar
  badge (`1 orphaned` / `N orphaned`) and are never eraser targets.

## 10. Validation and test coverage

`npm test` compiles plain-Node sources and tests via `tsconfig.test.json` into
`.test-out/` and runs `node --test .test-out` (82 test cases across nine files
plus the empty `helpers.js` file, reported as 83 passing entries). Coverage by
area:

- `test/anchoring.test.ts` (16): anchor capture/normalization/fingerprint/context,
  deterministic shifts and undo, edits below, small/rewrite/deletion orphans,
  duplicate context disambiguation, fuzzy moves, boundary deletions, load
  reconciliation, confidence/recovery.
- `test/geometry.test.ts` (9): unit conversion round-trips, scaling/font metric
  changes, SVG smoothing for 0/1/2/many points, rounding, segment-distance helpers,
  and eraser whole-stroke hit testing within the footprint.
- `test/languages.test.ts` (2): alias mapping, unknown language fallback.
- `test/textDiff.test.ts` (9): single-range diffs, surrogate pairs, rebase merge
  cases (same-offset insertions, disjoint edits, overlaps, unchanged fast paths).
- `test/theme.test.ts` (13): JSONC comment/trailing-comma/BOM parsing, color
  normalization, theme metadata/tokenColors/semanticTokenColors references, include
  cascade merging, color customization scoping, TextMate-to-Monaco token mapping
  and fallback, keeping Monaco base rules for unresolved themes,
  global/scoped `editor.tokenColorCustomizations`, semantic token style resolution
  (modifiers and language qualifiers), and semantic customizations.
- `test/pythonTokenizer.test.ts` (6): screenshot reference code categories,
  strings/escapes/comments/numbers/Unicode identifiers, triple-quoted string state
  across lines, multiline `def` signatures/annotations, classes/imports/attributes/
  builtins/unary literals, and non-mutating state clone/equals behavior.
- `test/storage.test.ts` (15): path safety/encoding/collision-free reserved names,
  readable round-trips, read creates nothing, zero pruning, corrupt backup, write
  serialization/atomic behavior, write-time corruption detection after load and
  on removal, validation errors before writes, confinement.
- `test/validation.test.ts` (9): anchor/annotation/style/document validation,
  schema version refusal, bounds, freehand and `deleteAnnotations` protocol
  parsing, default stroke sanitization.
- `test/html.test.ts` (3): HTML shell/CSP assertions, nonce/worker bootstrap,
  `getWorker`/blob `importScripts` fallback, and drawing palette markup.

Browser harness and real Extension Development Host checks are described in
[`DEVELOPMENT.md`](DEVELOPMENT.md). The real-host check matters especially for the
worker CSP path and for full theme/settings sync, which a same-origin static
harness cannot fully exercise.

## 11. Tradeoffs and extension points

- **Custom editor instead of native overlay:** a full editor surface must be
  provided inside the webview, so VS Code's native features from other extensions
  are not available there. In exchange, drawing overlay geometry is fully under
  our control with stable APIs and the real document remains synchronized.
- **Relative point units instead of storing screen pixels:** rendered strokes
  scale with font metrics and follow anchor lines without mutating points. Word
  wrap or horizontal scrolling changes the visual relationship between a fixed
  anchor origin and wrapped text segments, but the stroke remains attached to the
  anchor line; the MVP disables no wrapping feature and simply recomputes origin
  and metrics.
- **Single-line anchors:** current product scope anchors to the line where the
  gesture starts, not a multi-line block. The model keeps line/column/context/
  fingerprint extensible; a future version could add a block anchor type without
  changing point storage.
- **Full-text edit payloads:** simple and compatible with undo/redo/external
  changes; diffing to a single range keeps WorkspaceEdit minimal. Very large
  edits are bounded by the 20M-character message cap.
- **Whole-stroke eraser without annotation history:** touching any visible stroke
  deletes it entirely on release, with optimistic preview and atomic batched save;
  there is no annotation undo/redo history, and hidden orphaned strokes are not
  erased. This favors a simple, predictable gesture over partial-stroke editing.
- **Theme mapping approximation:** other languages use standalone Monaco's Monarch
  tokenizers, so TextMate scopes are mapped through `TOKEN_SCOPE_CANDIDATES`;
  descendant selectors and some sub-scope distinctions are lost. Python uses the
  project stateful tokenizer plus semantic token color resolution, which is lexical
  rather than a full Pylance language server and can differ on arbitrary semantic
  cases. `.tmTheme` XML token files are not parsed; JSON workbench
  colors/customizations still apply while Monaco base token rules remain. Full VS
  Code text rendering and unregistered workbench color IDs are out of scope.
- **Adding a message:** update the union and runtime parser in
  `src/shared/protocol.ts`, handle it in `DescriptEditorProvider` (host input must
  be validated) and/or `src/webview/main.ts`, and add protocol/unit tests.
- **Adding an extension setting:** add it to `contributes.configuration` in
  `package.json`, read/sanitize it in `src/editors/editorSettings.ts`, add it to
  `EditorSettings`, apply it in `MonacoEditorHost`/main as needed, and document it.
  For a new standard `editor.*` option, add its serializable Monaco-shaped field to
  `EditorOptions`, read/sanitize it in `readEditorOptions`, and apply it directly or
  via model options in `MonacoEditorHost`.
- **Adding an annotation kind:** extend the discriminated union/validation in
  `src/models/Annotation.ts` and `src/shared/validation.ts`, render it in
  `DrawingOverlay`, and add geometry/validation tests. Keep orphan preservation
  and the `.descript/annotations/*.json` layout.
