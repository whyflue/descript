import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

function nonce(): string {
  return randomBytes(18).toString('base64');
}

export function canvasHtml(webview: vscode.Webview, extensionUri: vscode.Uri, title: string): string {
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js'));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.css'));
  const token = nonce();
  const safeTitle = escapeHtml(title);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: https:; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource}; script-src 'nonce-${token}';" />
  <title>${safeTitle}</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body data-descript="loading">
  <div id="app" aria-busy="true">
    <div id="boot" role="status" aria-live="polite">
      <div class="boot-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="34" height="34" fill="none">
          <rect x="2.5" y="2.5" width="27" height="27" rx="8" stroke="currentColor" stroke-width="2.4"/>
          <path d="M9 22.5c4.2-1 4.1-9.5 8.2-10.4 3.2-.7 4.1 2.4 2.4 4.4-2.4 2.9-7.5 1.6-9.6-1.6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="boot-text">
        <strong>Descript</strong>
        <span>Preparing your canvas…</span>
      </div>
    </div>
  </div>
  <script nonce="${token}" src="${scriptUri}"></script>
</body>
</html>`;
}

export function errorHtml(webview: vscode.Webview, message: string, detail?: string): string {
  const token = nonce();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Descript</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      font-family: var(--vscode-font-family); color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
    }
    .panel { max-width: 520px; padding: 32px; text-align: center; }
    .mark { width: 52px; height: 52px; margin: 0 auto 18px; border-radius: 14px;
      display: grid; place-items: center; background: color-mix(in srgb, var(--vscode-button-background) 18%, transparent);
      color: var(--vscode-textLink-foreground); font-size: 26px; }
    h1 { font-size: 19px; margin: 0 0 10px; font-weight: 600; }
    p { margin: 0; line-height: 1.6; color: var(--vscode-descriptionForeground); }
    code { font-family: var(--vscode-editor-font-family); font-size: 0.92em; }
  </style>
</head>
<body>
  <main class="panel">
    <div class="mark">✎</div>
    <h1>Descript needs a workspace folder</h1>
    <p>${escapeHtml(message)}${detail ? `<br /><code>${escapeHtml(detail)}</code>` : ''}</p>
  </main>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
