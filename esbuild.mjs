import esbuild from 'esbuild';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');

if (!fs.existsSync(dist)) {
  fs.mkdirSync(dist, { recursive: true });
}

/** @type {import('esbuild').BuildOptions} */
const shared = {
  bundle: true,
  minify: production,
  sourcemap: production ? false : 'inline',
  logLevel: 'info',
  target: ['es2022', 'chrome114'],
};

const extension = {
  ...shared,
  entryPoints: [path.join(root, 'src/extension.ts')],
  outfile: path.join(dist, 'extension.js'),
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
};

const webview = {
  ...shared,
  entryPoints: [path.join(root, 'src/webview/main.ts')],
  outfile: path.join(dist, 'webview.js'),
  platform: 'browser',
  format: 'iife',
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl' },
};

const demo = {
  ...shared,
  entryPoints: [path.join(root, 'demo/main.ts')],
  outfile: path.join(root, 'demo/dist/demo.js'),
  platform: 'browser',
  format: 'iife',
  sourcemap: true,
  minify: false,
};

if (watch) {
  const contexts = await Promise.all([
    esbuild.context(extension),
    esbuild.context(webview),
    esbuild.context(demo),
  ]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[esbuild] watching extension, webview, and demo');
} else {
  const tasks = [esbuild.build(extension), esbuild.build(webview)];
  if (!production) tasks.push(esbuild.build(demo));
  await Promise.all(tasks);
  console.log('[esbuild] build complete');
}
