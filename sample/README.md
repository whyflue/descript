# Descript sample workspace

This folder is the workspace used by the **Run Descript Extension** launch
configuration. It contains a small checkout pipeline with two seeded freehand
annotations stored under `.descript/annotations/`.

## Try it

1. Open this folder in VS Code (or press `F5` in the repository root and choose
   **Run Descript Extension**).
2. Open `src/checkout.ts`. Supported source files open in the **Descript
   Editor** by default; you can also use **Reopen Editor With...** to switch
   between Descript and the standard Text Editor.
3. Click **Draw** in the toolbar (or press `Ctrl+Alt+D` / `Cmd+Alt+D`) and drag
   with the left mouse button over the code. The stroke is anchored to the line
   where you pressed the mouse button, even if the stroke extends many lines
   below it. Release to finish; the annotation is saved immediately and the
   floating Pen/Eraser palette appears on the right.
4. Choose **Eraser** in that palette and touch a stroke (for example the one you
   just drew) or drag across several strokes. Touched visible strokes preview as
   removed and are deleted as a whole on release. Press `Esc` during an eraser
   gesture to cancel the preview without deleting; leaving drawing mode hides the
   palette and resets the tool to Pen.
5. Scroll the editor, resize the tab, switch the VS Code color theme, or change any
   supported `editor.*` setting (including `editor.fontSize` / `editor.lineHeight`
   / language-specific overrides) or press `Enter` above the anchor line — theme
   colors/tokens apply live and the stroke follows its anchor line instead of
   staying at fixed screen pixels.
6. Edit code above the boxed reservation block and watch the seeded stroke move
   with line 34. Delete or substantially rewrite that line to see the anchor
   become orphaned: the stroke is hidden and the toolbar shows an **orphaned**
   badge, while the annotation stays preserved in storage. Undo the edit to
   recover it.

The second seeded annotation points at a line that no longer exists
(`const legacyRetry = retryPayment(cart);`). It is intentionally orphaned to
demonstrate that annotations are preserved rather than silently deleted or
re-attached to unrelated code.

## Notes

- `.descript/annotations/src/checkout.ts.json` holds the per-file annotation
  JSON. Source files are never modified to store annotation metadata.
- Delete the annotation JSON (or empty it to `"annotations": []`) to clear the
  overlay. Saving zero annotations removes the entry and prunes empty
  `.descript/` directories.
- The editor mirrors VS Code color themes (JSON theme files/include chains, color
  and token customizations) and standard `editor.*` settings; extension settings
  only control default stroke color/width. `.tmTheme` XML token colors are not
  parsed and Monaco token coloring is approximate.
- The seeded data is disposable; edit or delete it while experimenting.
