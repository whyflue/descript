import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import {
  STORAGE_DIRECTORY,
  type AnnotationDocument,
} from '../src/models/Annotation';
import {
  AnnotationStorage,
  StorageError,
  type StorageLogLevel,
  type StorageLogger,
} from '../src/storage/AnnotationStorage';
import {
  annotationFileRelativePath,
  normalizeRelativePath,
  normalizeStorageDirectory,
  sourcePathFromAnnotationFile,
} from '../src/storage/paths';
import { validateAnnotationDocument } from '../src/shared/validation';
import { makeAnnotation, makeTempWorkspace } from './helpers';

function annotationFilePath(root: string, relativeSource: string): string {
  return path.join(root, '.descript', 'annotations', ...relativeSource.split('/')) + '.json';
}

test('path normalization rejects workspace escapes and unusual traversal', () => {
  assert.equal(normalizeRelativePath('src/example.ts'), 'src/example.ts');
  assert.equal(normalizeRelativePath('src\\example.ts'), 'src/example.ts');
  assert.equal(normalizeRelativePath('./src//example.ts'), 'src/example.ts');
  assert.equal(normalizeRelativePath(''), undefined);
  assert.equal(normalizeRelativePath('../outside.ts'), undefined);
  assert.equal(normalizeRelativePath('src/../../outside.ts'), undefined);
  assert.equal(normalizeRelativePath('/etc/passwd'), undefined);
  assert.equal(normalizeRelativePath('C:\\temp\\file.ts'), undefined);
  assert.equal(normalizeRelativePath('src/./file.ts'), undefined);
  assert.equal(normalizeRelativePath('src/\0file.ts'), undefined);
  assert.equal(normalizeStorageDirectory('.descript'), '.descript');
  assert.equal(normalizeStorageDirectory(' ../escape '), STORAGE_DIRECTORY);
  assert.equal(normalizeStorageDirectory('  .notes  '), '.notes');
});

test('annotation paths are collision-safe, readable and round-trip through decoding', () => {
  const names = [
    'src/app.ts',
    'src/App.ts',
    'src2/app.ts',
    'src/a?b.ts',
    'src/a*b.ts',
    'src/100%.ts',
    'src/con.ts',
    'src/_con.ts',
    'src/trailing. ',
    'src/trailing%20',
  ];
  const relative = names.map((name) => annotationFileRelativePath(name));
  for (const value of relative) assert.ok(value);
  assert.equal(new Set(relative).size, names.length);
  assert.equal(annotationFileRelativePath('src/example.ts'), '.descript/annotations/src/example.ts.json');
  assert.equal(annotationFileRelativePath('src/example.ts', '.notes'), '.notes/annotations/src/example.ts.json');

  for (const value of relative) {
    const source = sourcePathFromAnnotationFile(value ?? '');
    assert.ok(source);
    assert.ok(names.includes(source), `${source} should decode to one of the original names`);
  }
  assert.equal(sourcePathFromAnnotationFile('.descript/manifest.json'), undefined);
  assert.equal(annotationFileRelativePath('../escape.ts'), undefined);
});

test('load on a file with no annotations creates nothing', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const result = await storage.load('src/example.ts');
  assert.deepEqual(result, { data: null, exists: false });
  assert.equal(fs.existsSync(path.join(root, '.descript')), false);
  assert.equal(fs.readdirSync(root).length, 0);
});

test('save stores per-source JSON under .descript/annotations and never touches the source file', async (t) => {
  const root = makeTempWorkspace(t);
  const sourcePath = path.join(root, 'src', 'example.ts');
  await fsp.mkdir(path.dirname(sourcePath), { recursive: true });
  const sourceText = 'export const value = 42;\n';
  await fsp.writeFile(sourcePath, sourceText, 'utf8');

  const storage = new AnnotationStorage({ workspaceRoot: root });
  const annotation = makeAnnotation(sourceText, 1, { id: 'a-1' });
  const expectedPath = annotationFilePath(root, 'src/example.ts');
  assert.equal(storage.annotationFileAbsPath('src/example.ts'), expectedPath);

  const saved = await storage.save('src/example.ts', [annotation]);
  assert.deepEqual(saved, { filePath: expectedPath, removed: false, annotationCount: 1 });
  assert.equal(fs.existsSync(expectedPath), true);
  assert.equal(fs.existsSync(path.join(root, '.descript', 'manifest.json')), false);
  assert.equal(await fsp.readFile(sourcePath, 'utf8'), sourceText);

  const raw = JSON.parse(await fsp.readFile(expectedPath, 'utf8')) as AnnotationDocument;
  assert.equal(raw.schemaVersion, 1);
  assert.equal(raw.document.path, 'src/example.ts');
  assert.equal(raw.annotations.length, 1);
  assert.equal(raw.annotations[0]?.id, 'a-1');
  assert.ok(!Number.isNaN(Date.parse(raw.updatedAt)));

  const loaded = await storage.load('src/example.ts');
  assert.equal(loaded.exists, true);
  assert.equal(loaded.warning, undefined);
  assert.deepEqual(loaded.data?.annotations, [annotation]);
  assert.deepEqual(loaded.data?.document, { path: 'src/example.ts' });
});

test('equivalent files in different folders get distinct annotation files', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const sourceText = 'const same = true;\n';
  const first = makeAnnotation(sourceText, 1, { id: 'first' });
  const second = makeAnnotation(sourceText, 1, { id: 'second' });
  await storage.save('src/a/index.ts', [first]);
  await storage.save('src/b/index.ts', [second]);

  const firstPath = storage.annotationFileAbsPath('src/a/index.ts');
  const secondPath = storage.annotationFileAbsPath('src/b/index.ts');
  assert.notEqual(firstPath, secondPath);
  assert.equal((await storage.load('src/a/index.ts')).data?.annotations[0]?.id, 'first');
  assert.equal((await storage.load('src/b/index.ts')).data?.annotations[0]?.id, 'second');
});

test('saving zero annotations removes the entry and prunes empty .descript directories', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const sourceText = 'const value = 1;\n';
  const annotation = makeAnnotation(sourceText, 1);
  const result = await storage.save('deep/nested/example.ts', [annotation]);
  assert.ok(result.filePath);
  assert.equal(fs.existsSync(result.filePath), true);

  const removed = await storage.save('deep/nested/example.ts', []);
  assert.deepEqual(removed, { filePath: null, removed: true, annotationCount: 0 });
  assert.equal(fs.existsSync(result.filePath), false);
  assert.equal(fs.existsSync(path.join(root, '.descript')), false);

  const noop = await storage.save('deep/nested/example.ts', []);
  assert.deepEqual(noop, { filePath: null, removed: false, annotationCount: 0 });
});

test('corrupt or mismatched annotation files are backed up and never silently overwritten', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const filePath = annotationFilePath(root, 'src/broken.ts');
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const corruptText = '{ definitely not json';
  await fsp.writeFile(filePath, corruptText, 'utf8');

  const loaded = await storage.load('src/broken.ts');
  assert.equal(loaded.exists, true);
  assert.equal(loaded.data, null);
  assert.ok(loaded.backupPath);
  assert.match(loaded.warning ?? '', /invalid/i);
  assert.equal(fs.existsSync(filePath), false);
  assert.equal(fs.existsSync(loaded.backupPath ?? ''), true);
  assert.equal(await fsp.readFile(loaded.backupPath ?? '', 'utf8'), corruptText);

  const warnings: string[] = [];
  const logger: StorageLogger = {
    log: (level: StorageLogLevel, message: string) => {
      if (level === 'warn') warnings.push(message);
    },
  };
  const second = new AnnotationStorage({ workspaceRoot: root, logger });
  const sourceText = 'const ok = true;\n';
  const annotation = makeAnnotation(sourceText, 1, { id: 'fresh' });
  await second.save('src/broken.ts', [annotation]);
  assert.equal((await second.load('src/broken.ts')).data?.annotations[0]?.id, 'fresh');
});

test('a mismatched document.path is treated as invalid and moved aside', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const filePath = annotationFilePath(root, 'src/example.ts');
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const wrongDocument: AnnotationDocument = {
    schemaVersion: 1,
    document: { path: 'src/other.ts' },
    annotations: [makeAnnotation('const x = 1;', 1)],
    updatedAt: new Date().toISOString(),
  };
  await fsp.writeFile(filePath, JSON.stringify(wrongDocument), 'utf8');
  const loaded = await storage.load('src/example.ts');
  assert.equal(loaded.data, null);
  assert.ok(loaded.backupPath);
  assert.equal(fs.existsSync(loaded.backupPath ?? ''), true);
});

test('saving over an unread corrupt file backs it up first, after the write-time inspection', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const filePath = annotationFilePath(root, 'src/unseen.ts');
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, '{"schemaVersion": 99}', 'utf8');

  const annotation = makeAnnotation('const x = 1;', 1, { id: 'replacement' });
  await storage.save('src/unseen.ts', [annotation]);
  const files = await fsp.readdir(path.dirname(filePath));
  assert.ok(files.some((name) => name.includes('.corrupt-')));
  assert.equal((await storage.load('src/unseen.ts')).data?.annotations[0]?.id, 'replacement');
});

test('corruption appearing after load is backed up before a later save', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const sourceText = 'const later = true;\n';
  const first = makeAnnotation(sourceText, 1, { id: 'first' });
  await storage.save('src/later.ts', [first]);
  const filePath = storage.annotationFileAbsPath('src/later.ts');
  const loaded = await storage.load('src/later.ts');
  assert.equal(loaded.data?.annotations[0]?.id, 'first');

  const corruptText = '{ broken after load';
  await fsp.writeFile(filePath, corruptText, 'utf8');
  const replacement = makeAnnotation(sourceText, 1, { id: 'replacement' });
  await storage.save('src/later.ts', [replacement]);

  const files = await fsp.readdir(path.dirname(filePath));
  const backups = files.filter((name) => name.includes('.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(await fsp.readFile(path.join(path.dirname(filePath), backups[0] ?? ''), 'utf8'), corruptText);
  assert.equal((await storage.load('src/later.ts')).data?.annotations[0]?.id, 'replacement');
});

test('removing all annotations backs up corruption that appeared after load', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const sourceText = 'const removeLater = true;\n';
  await storage.save('deep/remove-later.ts', [makeAnnotation(sourceText, 1, { id: 'seed' })]);
  const filePath = storage.annotationFileAbsPath('deep/remove-later.ts');
  await storage.load('deep/remove-later.ts');

  const corruptText = '{"schemaVersion": 1, "annotations": "broken"}';
  await fsp.writeFile(filePath, corruptText, 'utf8');
  const removed = await storage.save('deep/remove-later.ts', []);

  assert.equal(removed.removed, true);
  assert.equal(fs.existsSync(filePath), false);
  const files = await fsp.readdir(path.dirname(filePath));
  const backups = files.filter((name) => name.includes('.corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(await fsp.readFile(path.join(path.dirname(filePath), backups[0] ?? ''), 'utf8'), corruptText);
});

test('invalid annotation data is rejected before touching existing files', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const sourceText = 'const valid = true;\n';
  const valid = makeAnnotation(sourceText, 1, { id: 'valid' });
  await storage.save('src/example.ts', [valid]);
  const filePath = storage.annotationFileAbsPath('src/example.ts');
  const before = await fsp.readFile(filePath, 'utf8');

  const invalid = makeAnnotation(sourceText, 1, { id: 'invalid', points: [] });
  await assert.rejects(
    () => storage.save('src/example.ts', [invalid]),
    (error: unknown) => error instanceof StorageError && error.code === 'INVALID_DATA',
  );
  assert.equal(await fsp.readFile(filePath, 'utf8'), before);
});

test('workspace-escaping source paths are rejected by storage', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  assert.throws(() => storage.annotationFileAbsPath('../outside.ts'), (error: unknown) => {
    return error instanceof StorageError && error.code === 'INVALID_PATH';
  });
  await assert.rejects(
    () => storage.load('../outside.ts'),
    (error: unknown) => error instanceof StorageError && error.code === 'INVALID_PATH',
  );
  await assert.rejects(
    () => storage.save('../outside.ts', [makeAnnotation('x', 1)]),
    (error: unknown) => error instanceof StorageError && error.code === 'INVALID_PATH',
  );
});

test('concurrent saves for the same file are serialized and the last call wins', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root });
  const sourceText = 'const concurrent = true;\n';
  const saves = Array.from({ length: 6 }, (_, index) =>
    storage.save('src/example.ts', [makeAnnotation(sourceText, 1, { id: `annotation-${index}` })]),
  );
  await Promise.all(saves);
  const loaded = await storage.load('src/example.ts');
  assert.equal(loaded.data?.annotations[0]?.id, 'annotation-5');

  const directory = path.dirname(storage.annotationFileAbsPath('src/example.ts'));
  const leftovers = (await fsp.readdir(directory)).filter((name) => name.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
});

test('custom storage directory and load-time validation diagnostics', async (t) => {
  const root = makeTempWorkspace(t);
  const storage = new AnnotationStorage({ workspaceRoot: root, storageDirectory: '.notes', generator: 'test/1.0' });
  const sourceText = 'const custom = 1;\n';
  const annotation = makeAnnotation(sourceText, 1, { id: 'custom' });
  const saved = await storage.save('src/custom.ts', [annotation]);
  assert.equal(saved.filePath, path.join(root, '.notes', 'annotations', 'src', 'custom.ts.json'));
  const raw = JSON.parse(await fsp.readFile(saved.filePath ?? '', 'utf8')) as AnnotationDocument;
  assert.equal(raw.generator, 'test/1.0');
  assert.equal(validateAnnotationDocument(raw, { expectedPath: 'src/custom.ts' }).ok, true);
});
