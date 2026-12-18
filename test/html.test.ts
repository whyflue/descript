import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildEditorHtml, buildErrorHtml, type WebviewAssetUris } from '../src/webview/html';

const assets: WebviewAssetUris = {
  script: 'https://example.test/dist/webview.js',
  style: 'https://example.test/dist/webview.css',
  workers: {
    editor: 'https://example.test/dist/workers/editor.worker.js',
    typescript: 'https://example.test/dist/workers/ts.worker.js',
    json: 'https://example.test/dist/workers/json.worker.js',
    css: 'https://example.test/dist/workers/css.worker.js',
    html: 'https://example.test/dist/workers/html.worker.js',
  },
};

test('editor HTML includes CSP, assets, toolbar, overlay and worker bootstrap', () => {
  const html = buildEditorHtml({
    cspSource: 'https://example.test',
    assets,
    title: '<My & "File">',
    nonce: 'nonce-123',
  });

  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("script-src 'nonce-nonce-123' https://example.test"));
  assert.ok(html.includes("worker-src https://example.test blob:"));
  assert.ok(html.includes("style-src https://example.test 'unsafe-inline'"));
  assert.ok(html.includes("font-src https://example.test data:"));
  assert.ok(html.includes('<title>&lt;My &amp; &quot;File&quot;&gt;</title>'));
  assert.ok(html.includes('src="https://example.test/dist/webview.js"'));
  assert.ok(html.includes('href="https://example.test/dist/webview.css"'));
  assert.ok(html.includes('id="drawing-overlay"'));
  assert.ok(html.includes('id="draw-toggle"'));
  assert.ok(html.includes('id="draw-tools"'));
  assert.ok(html.includes('id="tool-pen"'));
  assert.ok(html.includes('id="tool-eraser"'));
  assert.ok(html.includes('id="eraser-cursor"'));
  assert.ok(html.includes('window.__descriptBoot = '));
  assert.ok(html.includes('getWorker: function'));
  assert.ok(html.includes('new Worker(url'));
  assert.ok(html.includes('importScripts('));
  assert.ok(html.includes('URL.createObjectURL'));
  assert.ok(html.includes('workers.typescript'));
  assert.ok(html.includes('workers.editor'));
  assert.ok(html.includes('<script nonce="nonce-123" src="https://example.test/dist/webview.js"></script>'));
});

test('editor HTML embeds worker configuration safely', () => {
  const html = buildEditorHtml({
    cspSource: 'https://example.test',
    assets: {
      ...assets,
      script: 'https://example.test/dist/webview.js?x=<script>&y="z"',
    },
    title: 'safe',
    nonce: 'abc',
  });
  assert.ok(html.includes('getWorker: function'));
  assert.ok(html.includes("case 'typescript':"));
  assert.ok(html.includes('workers.editor'));
  assert.ok(html.includes('data-descript-state="loading"'));
});

test('error HTML escapes content and does not load scripts', () => {
  const html = buildErrorHtml(
    'https://example.test',
    'Unsafe <title>',
    'Message with <script>alert(1)</script> & more',
    'detail <b>',
  );
  assert.ok(html.includes('Unsafe &lt;title&gt;'));
  assert.ok(html.includes('Message with &lt;script&gt;alert(1)&lt;/script&gt; &amp; more'));
  assert.ok(html.includes('detail &lt;b&gt;'));
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes("default-src 'none'"));
});
