import esbuild from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const workersDir = path.join(dist, 'workers');

fs.mkdirSync(workersDir, { recursive: true });

/** @type {import('esbuild').BuildOptions} */
const shared = {
  bundle: true,
  minify: production,
  sourcemap: production ? false : 'inline',
  logLevel: 'info',
  target: ['es2022', 'chrome114'],
};

const envDefine = {
  'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development'),
};

const extension = {
  ...shared,
  entryPoints: [path.join(root, 'src/extension.ts')],
  outfile: path.join(dist, 'extension.js'),
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  define: envDefine,
};

const browserShared = {
  ...shared,
  platform: 'browser',
  format: 'iife',
  define: envDefine,
  loader: {
    '.ttf': 'dataurl',
    '.woff': 'dataurl',
    '.woff2': 'dataurl',
  },
};

const webview = {
  ...browserShared,
  entryPoints: [path.join(root, 'src/webview/main.ts')],
  outfile: path.join(dist, 'webview.js'),
};

const workerEntries = [
  ['editor.worker', 'src/webview/workers/editor.worker.ts'],
  ['ts.worker', 'src/webview/workers/ts.worker.ts'],
  ['json.worker', 'src/webview/workers/json.worker.ts'],
  ['css.worker', 'src/webview/workers/css.worker.ts'],
  ['html.worker', 'src/webview/workers/html.worker.ts'],
];

const workers = workerEntries.map(([name, entry]) => ({
  ...browserShared,
  entryPoints: [path.join(root, entry)],
  outfile: path.join(workersDir, `${name}.js`),
}));

if (watch) {
  const contexts = await Promise.all(
    [extension, webview, ...workers].map((options) => esbuild.context(options)),
  );
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[esbuild] watching extension, webview, and Monaco workers');
} else {
  await Promise.all([extension, webview, ...workers].map((options) => esbuild.build(options)));
  console.log('[esbuild] build complete');
}
