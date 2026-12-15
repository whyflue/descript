# Changelog

All notable changes to Descript are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/whyflue/descript/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/whyflue/descript/releases/tag/v0.1.0
