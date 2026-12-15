import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { AnnotationStore } from '../src/storage/store';
import { captureLineAnchor, splitLines } from '../src/core/anchoring';
import { makeAnnotation } from './helpers';
import { annotationFileRelativePath, encodePathSegment, normalizeRelativePath, sourcePathFromAnnotationFile } from '../src/storage/paths';

async function tempWorkspace(t: TestContext): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'descript-test-'));
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  return dir;
}

function annotationFor(lines: string[], id: string, line = 1) {
  return makeAnnotation(id, captureLineAnchor(lines, line, line));
}

function png(seed = 1): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([seed, 2, 3, 4])]);
}

test('path helpers encode unsafe characters and round-trip through the annotation layout', () => {
  assert.equal(normalizeRelativePath('src\\main.ts'), 'src/main.ts');
  assert.equal(normalizeRelativePath('../escape.ts'), undefined);
  assert.equal(normalizeRelativePath('/absolute.ts'), undefined);
  assert.equal(encodePathSegment('weird: name?.ts'), 'weird%3A name%3F.ts');
  assert.equal(encodePathSegment('CON'), '_CON');
  assert.equal(encodePathSegment('trailing.'), 'trailing%2E');
  const rel = annotationFileRelativePath('src/weird: name?.ts');
  assert.equal(rel, '.descript/files/src/weird%3A name%3F.ts.descript.json');
  assert.equal(sourcePathFromAnnotationFile(rel as string), 'src/weird: name?.ts');
});

test('loading a project without annotations creates nothing on disk', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const result = await store.load('src/main.ts');
  assert.equal(result.exists, false);
  assert.equal(result.data, null);
  assert.deepEqual(await fs.readdir(root), []);
  assert.deepEqual(await store.listFiles(), []);
  assert.deepEqual(await fs.readdir(root), []);
});

test('saving annotations creates a portable storage layout without touching source', async (t) => {
  const root = await tempWorkspace(t);
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'main.ts'), 'export const answer = 42;\n', 'utf8');
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('export const answer = 42;');
  const annotations = [annotationFor(lines, 'a1')];
  const saved = await store.save('src/main.ts', 'typescript', annotations);
  assert.equal(saved.removed, false);
  const expected = path.join(root, '.descript', 'files', 'src', 'main.ts.descript.json');
  assert.equal(saved.filePath, expected);
  assert.equal(await fs.readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const answer = 42;\n');
  const manifest = JSON.parse(await fs.readFile(path.join(root, '.descript', 'manifest.json'), 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.files.length, 1);
  assert.equal(manifest.files[0].path, 'src/main.ts');
  assert.equal(manifest.files[0].annotationCount, 1);
  assert.equal(await fs.readFile(path.join(root, '.descript', '.gitignore'), 'utf8'), '*.tmp\n*.corrupt-*\n');
  const loaded = await store.load('src/main.ts');
  assert.equal(loaded.data?.annotations.length, 1);
  assert.equal(loaded.data?.document.path, 'src/main.ts');
  assert.equal(loaded.data?.document.languageId, 'typescript');
  assert.equal(loaded.data?.annotations[0]?.anchor.line, 1);
});

test('saving zero annotations removes per-file data and prunes empty storage', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const a = 1;');
  await store.save('a.ts', 'typescript', [annotationFor(lines, 'a')]);
  assert.equal(await fs.stat(path.join(root, '.descript')).then(() => true), true);
  await store.save('a.ts', 'typescript', []);
  await assert.rejects(fs.stat(path.join(root, '.descript')), /ENOENT/);
  const loaded = await store.load('a.ts');
  assert.equal(loaded.exists, false);
});

test('corrupt annotation JSON is backed up and never silently overwritten', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const file = path.join(root, '.descript', 'files', 'broken.ts.descript.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, '{ this is not json', 'utf8');
  const result = await store.load('broken.ts');
  assert.equal(result.data, null);
  assert.ok(result.backupPath);
  assert.equal(await fs.readFile(result.backupPath as string, 'utf8'), '{ this is not json');
  const entries = await fs.readdir(path.dirname(file));
  assert.ok(entries.some((entry) => entry.includes('.corrupt-')));
});

test('partial validation keeps valid annotations and backs up the original', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const a = 1;');
  const valid = annotationFor(lines, 'valid');
  const file = path.join(root, '.descript', 'files', 'partial.ts.descript.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    JSON.stringify({
      schemaVersion: 1,
      document: { path: 'partial.ts', languageId: 'typescript' },
      annotations: [valid, { id: 'bad', kind: 'rectangle' }],
      updatedAt: '2026-01-01T00:00:00.000Z',
    }),
    'utf8',
  );
  const result = await store.load('partial.ts');
  assert.equal(result.data?.annotations.length, 1);
  assert.equal(result.data?.annotations[0]?.id, 'valid');
  assert.ok(result.errors.length > 0);
  assert.ok(result.backupPath);
});

test('image assets are content-addressed, deduplicated and validated', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const first = await store.saveAsset(png(1), 'image/png', 'Screenshot 1.png');
  assert.match(first.assetPath, /^assets\/[a-f0-9]{16}-screenshot-1\.png$/);
  assert.equal(first.mime, 'image/png');
  assert.equal(first.existed, false);
  const second = await store.saveAsset(png(1), 'image/png', 'different-name.png');
  assert.equal(second.assetPath, first.assetPath);
  assert.equal(second.existed, true);
  const third = await store.saveAsset(png(2), 'image/png', 'other.png');
  assert.notEqual(third.assetPath, first.assetPath);
  await assert.rejects(() => store.saveAsset(Buffer.from('not an image'), 'image/png'), /PNG, JPEG, GIF and WebP/);
  const declaredSvg = await store.saveAsset(png(3), 'image/svg+xml', 'sneaky.svg');
  assert.equal(declaredSvg.mime, 'image/png');
  assert.match(declaredSvg.assetPath, /\.png$/);
  const tiny = new AnnotationStore({ workspaceRoot: root, maxAssetBytes: 4 });
  await assert.rejects(() => tiny.saveAsset(png(4), 'image/png'), /too large/);
});

test('asset cleanup removes only unreferenced assets and refuses to run on corrupt data', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const image = 1;');
  const kept = await store.saveAsset(png(10), 'image/png', 'kept.png');
  const unused = await store.saveAsset(png(11), 'image/png', 'unused.png');
  const annotation = { ...annotationFor(lines, 'image'), kind: 'image' as const, assetPath: kept.assetPath, assetMime: 'image/png' };
  await store.save('image.ts', 'typescript', [annotation]);
  const cleanup = await store.cleanupAssets();
  assert.deepEqual(cleanup.removed, [unused.assetPath]);
  assert.equal(cleanup.kept, 1);
  assert.equal(await store.assetExists(kept.assetPath), true);
  assert.equal(await store.assetExists(unused.assetPath), false);

  await fs.writeFile(path.join(root, '.descript', 'files', 'corrupt.ts.descript.json'), '{ nope', 'utf8');
  await assert.rejects(() => store.cleanupAssets(), /Cannot clean assets/);
});

test('renaming a source file moves its annotation data and updates the manifest', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const a = 1;');
  await store.save('src/old.ts', 'typescript', [annotationFor(lines, 'a')]);
  const moved = await store.moveForRename('src/old.ts', 'src/new.ts');
  assert.equal(moved.moved, 1);
  assert.equal((await store.load('src/old.ts')).exists, false);
  const loaded = await store.load('src/new.ts');
  assert.equal(loaded.data?.annotations.length, 1);
  assert.equal(loaded.data?.document.path, 'src/new.ts');
  const files = await store.listFiles();
  assert.deepEqual(files.map((file) => file.path), ['src/new.ts']);
});

test('renaming a folder moves every annotation underneath it', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const a = 1;');
  await store.save('src/a.ts', 'typescript', [annotationFor(lines, 'a')]);
  await store.save('src/nested/b.ts', 'typescript', [annotationFor(lines, 'b')]);
  await store.save('other/c.ts', 'typescript', [annotationFor(lines, 'c')]);
  const moved = await store.moveForRename('src', 'lib');
  assert.equal(moved.moved, 2);
  const files = await store.listFiles();
  assert.deepEqual(files.map((file) => file.path), ['lib/a.ts', 'lib/nested/b.ts', 'other/c.ts']);
  assert.equal((await store.load('lib/nested/b.ts')).data?.annotations[0]?.id, 'b');
});

test('manifest is rebuilt when files are added or removed outside the extension', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const a = 1;');
  await store.save('a.ts', 'typescript', [annotationFor(lines, 'a')]);
  const external = path.join(root, '.descript', 'files', 'b.ts.descript.json');
  await fs.writeFile(
    external,
    JSON.stringify({
      schemaVersion: 1,
      document: { path: 'b.ts', languageId: 'typescript' },
      annotations: [annotationFor(lines, 'b')],
      updatedAt: '2026-01-01T00:00:00.000Z',
    }),
    'utf8',
  );
  const files = await store.listFiles();
  assert.deepEqual(files.map((file) => file.path), ['a.ts', 'b.ts']);
  const manifest = JSON.parse(await fs.readFile(path.join(root, '.descript', 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.length, 2);
});

test('missing source files are listed and can be removed without breaking storage', async (t) => {
  const root = await tempWorkspace(t);
  const store = new AnnotationStore({ workspaceRoot: root });
  const lines = splitLines('const a = 1;');
  await fs.writeFile(path.join(root, 'present.ts'), 'const a = 1;', 'utf8');
  await store.save('present.ts', 'typescript', [annotationFor(lines, 'a')]);
  await store.save('missing.ts', 'typescript', [annotationFor(lines, 'b')]);
  const missing = await store.listMissingSourceFiles();
  assert.deepEqual(missing, ['missing.ts']);
  const removed = await store.removeDataForMissingFiles();
  assert.deepEqual(removed, ['missing.ts']);
  assert.deepEqual((await store.listFiles()).map((file) => file.path), ['present.ts']);
});
