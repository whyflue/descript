# Changelog

All notable changes to Descript are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.1] — 2026-12-19

Patch release focused on Python highlighting fidelity in the standalone Monaco
editor, with no storage-format, annotation, drawing, or extension-setting changes.

### Fixed

- Python syntax and type coloring now matches the active VS Code Python theme
  more closely in standalone Monaco. Added a pure, stateful Python tokenizer
  (`src/core/pythonTokenizer.ts`) with a Monaco adapter
  (`src/webview/editor/pythonLanguage.ts`) that classifies imports/modules as
  `namespace`, function declarations/calls/methods as `function`, builtins
  (`len`, `print`, `input`, etc.) as `predefined.function`, parameters as
  `variable.parameter`, variables as `identifier`, builtin types (`range`, `int`,
  `str`, etc.) as `type.identifier`, non-call attributes as `property`, unary
  signed number literals as numbers, constants (`True`/`False`/`None`) as
  `constant.language`, operators by category, and strings/escapes/comments with
  multiline `def` signatures and triple-quoted strings tracked across lines.

### Added

- Theme resolution now reads JSON theme `semanticTokenColors` (including
  language-qualified selectors and modifiers) and merges
  `editor.semanticTokenColorCustomizations` (global and `[Theme Name]` scoped).
  Semantic token styles apply before TextMate scope fallbacks for known Python
  categories, with new token mappings for `namespace`, `property`,
  `keyword.class`, `predefined.function`, and type/parameter/variable semantic
  selectors.
- Unit coverage for Python tokenization/classification and semantic theme color
  resolution (suite now has 82 test cases across nine files, reported as 83
  passing entries including the empty `helpers.js`).

### Validation

- `npm test`, `npm run check-types`, `npm run compile`, and the browser harness
  rendering of the reference Python example against the active Bearded Monokai
  Black theme verified the expected token colors (`namespace`, `function`,
  `variable.parameter`, operators, strings, numbers, builtin types, and
  properties).

## [0.3.0] — 2026-12-18

Whole-stroke eraser and full VS Code color-theme/editor-settings synchronization
on top of the v0.2.0 Monaco architecture. Storage schema version 1 is unchanged,
so existing v0.2.0 annotation files remain readable without migration.

### Added

- Floating right-side Pen/Eraser tool palette while drawing mode is active. Leaving
  drawing mode hides the palette and resets the tool to Pen.
- Whole-stroke eraser: touching any segment or endpoint of a visible stroke within
  the 12 px footprint plus half its stroke width marks the stroke, previews its
  removal, and deletes the entire stroke on release. All strokes touched during one
  gesture are deleted as a single validated `deleteAnnotations` batch, persisted
  atomically with optimistic UI, acknowledged via `acknowledgedDeletionId`, and
  rolled back with a restored `annotationsUpdated` plus an error notice if storage
  fails. Hidden orphaned annotations are not eraser targets; pointer cancellation,
  lost capture, `Esc`, disabling drawing, and disposal clear the preview without
  deleting.
- Full VS Code color-theme synchronization: discovers the active
  `workbench.colorTheme` contribution (including NLS labels and copied
  extensions), reads JSON/JSONC theme files and `include` chains, merges
  `workbench.colorCustomizations` and `editor.tokenColorCustomizations` (global and
  `[Theme Name]` scoped), maps common TextMate scopes to Monaco token rules, and
  sends a resolved `EditorTheme` (`kind`, `name`, Monaco `colors`, `rules`). The
  webview merges theme-file colors with live `--vscode-*` CSS variables (CSS wins
  once injected) and refreshes on delayed injection, style mutations, and theme
  switches. Light, Dark, High Contrast, High Contrast Light, and custom JSON themes
  are supported.
- `test/theme.test.ts` with 9 unit tests for JSONC parsing, color normalization,
  theme-file metadata/references, include cascading, color/token customizations,
  TextMate-to-Monaco mapping, fallback foregrounds, and preserving Monaco base
  token rules for unresolved themes.

### Changed

- Editor settings synchronization now mirrors the comprehensive set of standard
  `editor.*` options supported by standalone Monaco through a serializable
  `EditorOptions` payload (using Monaco option names), read per document and
  language via `workspace.getConfiguration('editor', { uri, languageId })`
  including flattened nested settings and `[language]` overrides. Changes apply
  live; model options (`tabSize`, `insertSpaces`, `trimAutoWhitespace`,
  `bracketColorizationOptions`) and editor options update without reopening the
  tab. Extension settings remain only `descript.defaultStrokeColor` and
  `descript.defaultStrokeWidth`.
- `EditorSettings` now nests editor options under `editor: EditorOptions`;
  `themeChanged` / `init.theme` carry resolved `EditorTheme` instead of a theme
  kind string. Protocol accepts validated batched `deleteAnnotations`
  (`deletionId`, unique non-empty `ids`), and `annotationsUpdated` carries
  optional `acknowledgedDeletionId`.
- Expanded geometry, validation, and HTML tests for eraser hit testing, deletion
  protocol parsing, and tool-palette markup; suite now has 72 unit test cases
  across eight files (73 passing entries including the empty `helpers.js`).
- New annotation documents record `"generator": "descript/0.3.0"` (previously
  `descript/0.2.0`); schema version 1 is unchanged and older files remain valid.

### Validation

- 73 passing test entries (72 unit tests across eight files plus the empty
  `helpers.js`), `npm run check-types`, `npm run compile`, and production
  `npm run package`.
- Real VS Code Extension Development Host smoke check: built-in Light/Dark Modern
  and custom JSON theme sync, live color/token customizations, live nested and
  language-specific `editor.*` settings, whole-stroke eraser persistence with
  untouched seeded annotations and unchanged source files.
- Browser harness: local/external text sync, save shortcut, conflict resync,
  drawing, scroll/resize/font-follow, anchor edit-follow and orphan handling,
  whole-stroke eraser, and delayed CSS-variable theme switching.

### Known limitations

- `.tmTheme` XML token-color files are not parsed; JSON workbench colors still
  apply and Monaco's base token rules remain (`includeTokenRules: false`).
- Standalone Monaco uses Monarch tokenizers, so TextMate-to-Monaco token coloring
  is an approximation: descendant selectors are ignored and some sub-scope
  distinctions collapse. VS Code-only editor features (format-on-save, code
  actions on save, other extensions' editor contributions) are not mirrored.

## [0.2.0] — 2026-12-16

Architecture-first MVP rebuild focused on a real VS Code custom text editor and
freehand drawing anchored to code lines. This is a breaking replacement of the
v0.1.0 canvas implementation; old `.descript/files/` data is not migrated.

### Changed

- Replaced the CodeMirror-based `descript.canvas` companion with the
  **Descript Editor** custom text editor (`descript.editor`, priority `default`)
  hosting a self-contained **Monaco Editor** (`monaco-editor` 0.58) and a separate
  transparent SVG drawing overlay.
- Real `vscode.TextDocument` synchronization in both directions via
  `WorkspaceEdit`, external document events, versioned edit requests, ACKs,
  resyncs, echo suppression, and a `rebaseText` merge so unacknowledged local
  input survives external updates/resyncs.
- Narrowed product scope to **freehand strokes** anchored to the line where the
  pointer gesture starts. Points are stored relative to that line's text origin
  (`x` in character cells, `y` in line heights), and rendering recomputes pixels
  from Monaco line geometry/font metrics for scrolling, resizing, font changes,
  and edits above the anchor.
- New single-line anchor schema with line/column, normalized line text, FNV-1a
  fingerprint, two lines of context before/after, original line, orphan state and
  reason, and confidence. Edits above shift anchors deterministically; moved or
  moderately rewritten lines are re-matched by line/context similarity; deleted
  or substantially changed anchors become `orphaned` while preserving original
  anchor metadata for recovery.
- New storage layout: `.descript/annotations/<encoded workspace-relative path>.json`
  with schema version 1. Collision-safe per-segment path encoding (including
  Windows reserved names), atomic temp+rename writes serialized per file,
  autosave after every stroke, zero-annotation pruning, and corrupt/invalid JSON
  backups on both load and write-time inspection (never cached).
- New webview shell with minimal toolbar (brand, orphan badge, status, Draw
  button), strict CSP with nonce/`cspSource`/`blob:` workers, isolated Monaco
  worker bundles (`editor`, `ts`, `json`, `css`, `html`), and a `getWorker` loader
  with a same-origin blob `importScripts` fallback for cross-origin VS Code
  webview resources.
- VS Code theme integration via CSS variables for light, dark, high-contrast, and
  high-contrast-light themes; live inheritance of `editor.*` font/wrap/minimap/
  scroll settings.
- Commands/keybindings: `descript.toggleDrawingMode` (`Ctrl+Alt+D` /
  `Cmd+Alt+D`) and `descript.save` (`Ctrl+S` / `Cmd+S`), active when
  `activeCustomEditorId == 'descript.editor'`.
- Settings narrowed to `descript.defaultStrokeColor` and
  `descript.defaultStrokeWidth`.

### Removed

- Old annotation tools (lines, arrows, rectangles, ellipses, text, sticky notes,
  eraser, images/screenshots), selection/move/resize, style panel, annotation
  undo/redo history, and toolbar menus.
- Companion read-only mode beside the native editor and native-editor scroll
  sync; Descript is now its own custom editor.
- Activity-bar **Annotations** explorer, status bar integration, file/folder
  rename tracking, manifest, content-addressed assets, asset cleanup, and
  re-anchoring UI.
- Browser demo and Playwright QA scripts in `demo/`.

### Validation

- 61 passing tests (60 unit cases covering anchoring, geometry, language mapping,
  text diff/rebase, storage, validation, HTML/CSP/worker bootstrap, plus the empty
  helpers file).
- `npm run compile`, `npm run check-types`, and production `npm run package`.
- Real VS Code Extension Development Host smoke check: default custom editor
  opening, Monaco rendering and worker startup through the CSP-safe blob shim,
  drawing and autosave, local edit dirty/save, and external disk edit sync.

## [0.1.0] — 2026-12-15

First release. **Visualize your code.**

### Added

- **Descript Canvas** custom text editor (`descript.canvas`) hosting CodeMirror 6 with an SVG annotation layer over the real `TextDocument`.
- Annotation tools: freehand pencil, line, arrow, rectangle, ellipse, text, sticky note, eraser, and image — with select/move/resize handles, Shift constraints, arrow-key nudging, and inline text/note editing.
- Style panel: stroke color palette and custom color, stroke width, opacity, solid/dashed/dotted line styles, fill color and opacity, font size, and arrow heads (end or both).
- **Code anchoring engine**: line/column anchors with whitespace-normalized line, context, and block fingerprints; immediate shifting for edits above; fuzzy re-matching for renames and moved blocks; orphan preservation with recovery on undo and manual re-anchoring.
- **Companion mode**: when the native editor for the same file is visible, the canvas becomes read-only for code (enforced on the host), keeps annotations editable, and follows the native editor's scroll position. Canvas returns to editable mode when the native editor closes.
- Annotation undo/redo history (toolbar, `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`) separate from code undo/redo in CodeMirror.
- Images via file dialog, clipboard paste (`Ctrl/Cmd+V`), and drag-and-drop; content-addressed, deduplicated PNG/JPEG/GIF/WebP assets with magic-byte validation and configurable size limit.
- Local workspace storage under `.descript/` (configurable): per-file JSON records, manifest, content-addressed `assets/`, atomic writes, corrupt-file backups, zero-annotation pruning, and a storage `.gitignore`. Source files are never modified.
- Rename/move tracking for files and folders; missing source files keep their data for recovery; **Clean Up Unused Assets** with corruption-safe refusal.
- **Annotations** activity-bar explorer with per-file counts, orphan warnings, and click-to-open navigation; status bar item with counts and orphan state; `Descript` output channel.
- Commands, editor-title/explorer actions, and keybindings (`Ctrl+Alt+D` / `Cmd+Alt+D` to open beside or toggle drawing mode).
- Settings: `storageDirectory`, `defaultColor`, `defaultStrokeWidth`, `maxAssetSizeMB`, `autoSaveDelay`, `showAnchorIndicators`, `syncNativeEditorScroll`, `wordWrap`, `annotationFontScale`.
- VS Code theme integration, responsive toolbar (two-row wrap and compact chrome on narrow panels), shortcut help popover, and an in-canvas welcome state for empty files.
- Validation and safety: runtime message parser and payload validators at the host boundary, path-encoding and confinement rules, nonce-based webview CSP, and defensive re-validation of stored data.
- Browser demo harness with mock transport, seeded sample workspace, 37 unit tests, and Playwright-based demo QA scripts.

[Unreleased]: https://github.com/whyflue/descript/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/whyflue/descript/releases/tag/v0.3.1
[0.3.0]: https://github.com/whyflue/descript/releases/tag/v0.3.0
[0.2.0]: https://github.com/whyflue/descript/releases/tag/v0.2.0
[0.1.0]: https://github.com/whyflue/descript/releases/tag/v0.1.0
