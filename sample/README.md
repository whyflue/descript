# Descript sample workspace

This folder is the workspace used by the **Run Descript Extension** launch
configuration. It contains a small checkout pipeline with a few annotations
already committed under `.descript/` so the canvas has something to show.

## Try it

1. Open this folder in VS Code.
2. Open `src/checkout.ts` in the native editor.
3. Run **Descript: Open Visual Canvas Beside** from the Command Palette
   (`Ctrl/Cmd+Shift+P`), or click the Descript canvas icon in the editor title.
4. Draw, select, move, and resize annotations. Edit the code in the native
   editor and watch the annotations follow the lines.

The seeded file includes one orphaned annotation on purpose. It demonstrates
that annotations are never silently deleted when the code beneath them
disappears. Use the **Re-anchor** action in the warning banner to attach it to
the current cursor line.

## Notes

- `.descript/files/` holds the per-file annotation JSON.
- `.descript/assets/` is created automatically when you paste or import an
  image.
- Delete all annotations for a file and its `.descript` entry is removed; a
  workspace with no annotations does not get a `.descript` directory.
