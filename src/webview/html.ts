/**
 * Builds the HTML shell for the Descript custom editor webview.
 * Pure string generation so it can be used by the host and inspected in tests.
 */

export interface WebviewAssetUris {
  script: string;
  style: string;
  workers: {
    editor: string;
    typescript: string;
    json: string;
    css: string;
    html: string;
  };
}

export interface EditorHtmlOptions {
  cspSource: string;
  assets: WebviewAssetUris;
  title: string;
  nonce: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

export function buildEditorHtml(options: EditorHtmlOptions): string {
  const { cspSource, assets, title, nonce } = options;
  const workerConfig = safeInlineJson({ workers: assets.workers });
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} data:; style-src ${cspSource} 'unsafe-inline'; font-src ${cspSource} data:; script-src 'nonce-${nonce}' ${cspSource}; worker-src ${cspSource} blob:;" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="${assets.style}" />
</head>
<body data-descript-state="loading">
  <div id="app" class="app">
    <header class="toolbar" aria-label="Descript toolbar">
      <div class="toolbar-brand">
        <svg class="brand-mark" viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
          <path d="M3.5 14.5c3-1.2 3.2-7.4 6.3-8.2 2.3-.6 3.1 1.7 1.8 3.2-1.9 2.2-5.7 1.3-7.3-1.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
          <path d="M11.5 14.5h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
        <span class="brand-name">Descript</span>
      </div>
      <div class="toolbar-spacer"></div>
      <span id="orphan-badge" class="orphan-badge" hidden></span>
      <span id="status-text" class="status-text" role="status" aria-live="polite">Loading…</span>
      <button id="draw-toggle" class="draw-toggle" type="button" aria-pressed="false" title="Toggle drawing mode (Ctrl+Alt+D)" disabled>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true">
          <path d="M2.5 11.5c2.2-.7 2.2-4.8 4.5-5.5 1.6-.5 2.2 1 1.3 2.2-1.3 1.7-4 1.1-5.1-.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          <path d="M9.2 12.8l4.3-4.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        <span id="draw-toggle-label">Draw</span>
      </button>
    </header>
    <div id="editor-shell" class="editor-shell">
      <div id="monaco-editor" class="monaco-host" role="region" aria-label="Code editor"></div>
      <svg id="drawing-overlay" class="drawing-overlay" aria-hidden="true"></svg>
      <div id="draw-tools" class="draw-tools" role="toolbar" aria-label="Drawing tools" hidden>
        <button id="tool-pen" class="tool-button" type="button" aria-pressed="true" title="Pen — draw freehand strokes" aria-label="Pen">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
            <path d="M2.5 11.5c2.2-.7 2.2-4.8 4.5-5.5 1.6-.5 2.2 1 1.3 2.2-1.3 1.7-4 1.1-5.1-.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M9.2 12.8l4.3-4.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
        </button>
        <button id="tool-eraser" class="tool-button" type="button" aria-pressed="false" title="Eraser — touch a stroke to delete the whole stroke" aria-label="Eraser">
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
            <path d="M6.2 13.2 2.4 9.4a1.3 1.3 0 0 1 0-1.8l5.3-5.3a1.3 1.3 0 0 1 1.8 0l3 3a1.3 1.3 0 0 1 0 1.8l-4.8 4.8-1.5 1.3z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
            <path d="M5.6 5.2l5.2 5.2M7.4 13.2h6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
          </svg>
        </button>
      </div>
      <div id="eraser-cursor" class="eraser-cursor" aria-hidden="true" hidden></div>
      <div id="loading" class="loading" role="status">Loading editor…</div>
    </div>
    <div id="notice" class="notice" role="alert" hidden></div>
  </div>
  <script nonce="${nonce}">
    window.__descriptBoot = ${workerConfig};
    self.MonacoEnvironment = {
      // Monaco 0.58 wraps getWorkerUrl results in a blob module worker that
      // dynamically imports the worker script. Constructing the classic Worker
      // ourselves avoids that extra dynamic import. In VS Code webviews the
      // worker files live on the resource CDN origin, so a direct classic
      // Worker is rejected as cross-origin; fall back to a same-origin blob
      // shim that loads the self-contained bundle with importScripts (allowed
      // by the CSP script-src and worker-src directives).
      getWorker: function (_moduleId, label) {
        var workers = window.__descriptBoot && window.__descriptBoot.workers;
        if (!workers) throw new Error('Descript worker assets are unavailable.');
        var url;
        switch (label) {
          case 'json': url = workers.json; break;
          case 'typescript':
          case 'javascript': url = workers.typescript; break;
          case 'css':
          case 'scss':
          case 'less': url = workers.css; break;
          case 'html':
          case 'handlebars':
          case 'razor': url = workers.html; break;
          default: url = workers.editor; break;
        }
        try {
          return new Worker(url, { name: label });
        } catch (_directError) {
          var shimUrl = URL.createObjectURL(
            new Blob(['importScripts(' + JSON.stringify(url) + ');'], { type: 'text/javascript' })
          );
          return new Worker(shimUrl, { name: label });
        }
      }
    };
  </script>
  <script nonce="${nonce}" src="${assets.script}"></script>
</body>
</html>`;
}

export function buildErrorHtml(cspSource: string, title: string, message: string, detail?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'unsafe-inline';" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; }
    html, body { height: 100%; }
    body {
      margin: 0; display: grid; place-items: center;
      font-family: var(--vscode-font-family, sans-serif);
      color: var(--vscode-foreground, #ccc);
      background: var(--vscode-editor-background, #1e1e1e);
    }
    main { max-width: 560px; padding: 32px; line-height: 1.55; }
    h1 { margin: 0 0 10px; font-size: 18px; font-weight: 600; }
    p { margin: 0; color: var(--vscode-descriptionForeground, #aaa); }
    code { font-family: var(--vscode-editor-font-family, monospace); }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}${detail ? ` <code>${escapeHtml(detail)}</code>` : ''}</p>
  </main>
</body>
</html>`;
}
