import assert from 'node:assert/strict';
import test from 'node:test';
import { makeAnnotation, type EditResult } from './helpers';
import {
  buildResolutionContext,
  captureAnchor,
  captureLineAnchor,
  mapAnchorsThroughChanges,
  reanchorToLines,
  resolveDirtyAnchors,
  similarity,
  splitLines,
  validateAnchors,
  type LineChange,
} from '../src/core/anchoring';

function editAndResolve(
  annotations: ReturnType<typeof makeAnnotation>[],
  oldLines: string[],
  newLines: string[],
  changes: LineChange[],
): EditResult {
  const mapped = mapAnchorsThroughChanges(annotations, changes, newLines.length);
  const resolved = resolveDirtyAnchors(mapped.annotations, mapped.dirtyIds, newLines, mapped.previousLines);
  return { ...resolved, mapped };
}

test('captureLineAnchor stores normalized fingerprints and context', () => {
  const lines = splitLines(['a', 'function   foo() {', '  return 1;', '}', 'b']);
  const anchor = captureLineAnchor(lines, 2, 2);
  assert.equal(anchor.line, 2);
  assert.equal(anchor.endLine, 2);
  assert.equal(anchor.lineText, 'function foo() {');
  assert.deepEqual(anchor.contextBefore, ['a']);
  assert.deepEqual(anchor.contextAfter, ['return 1;', '}']);
  assert.equal(anchor.blockText, 'function foo() {');
  assert.equal(anchor.fullLine, true);
  assert.equal(anchor.orphaned, false);
});

test('inserting lines above shifts the anchor immediately without dirtying it', () => {
  const before = splitLines(['l1', 'l2', 'function target() {', '  return 42;', '}']);
  const lines = [...before];
  const annotation = makeAnnotation('a', captureLineAnchor(lines, 3, 3));
  const after = ['inserted 1', 'inserted 2', ...before];
  const result = editAndResolve([annotation], before, after, [{ startLine: 1, endLine: 1, lineDelta: 2 }]);
  assert.equal(result.mapped.dirtyIds.length, 0);
  assert.equal(result.annotations[0]?.anchor.line, 5);
  assert.equal(result.annotations[0]?.anchor.endLine, 5);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('deleting lines above shifts the anchor up', () => {
  const before = splitLines(['l1', 'l2', 'l3', 'function target() {', '}', 'l6']);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 4, 4));
  const after = ['l1', 'l2', 'l3', 'function target() {', '}', 'l6'];
  const result = editAndResolve([annotation], before, after, [{ startLine: 2, endLine: 3, lineDelta: -2 }]);
  assert.equal(result.annotations[0]?.anchor.line, 2);
  assert.equal(result.annotations[0]?.anchor.endLine, 2);
});

test('renaming a function keeps the annotation attached through fuzzy matching', () => {
  const before = splitLines(['class Db {', '  connect() {', '    return pool.acquire();', '  }', '}']);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 3, 3));
  const after = [...before];
  after[2] = '    return pool.acquireConnection();';
  const result = editAndResolve([annotation], before, after, [{ startLine: 3, endLine: 3, lineDelta: 0 }]);
  assert.equal(result.annotations[0]?.anchor.line, 3);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
  assert.equal(result.annotations[0]?.anchor.lineText, 'return pool.acquireConnection();');
});

test('inserting a line inside an annotated block updates the block fingerprint', () => {
  const before = splitLines(['function a() {', '  one();', '  two();', '}', 'tail']);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 1, 4));
  const after = ['function a() {', '  one();', '  oneAndAHalf();', '  two();', '}', 'tail'];
  const result = editAndResolve([annotation], before, after, [{ startLine: 3, endLine: 3, lineDelta: 1 }]);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(anchor?.line, 1);
  assert.equal(anchor?.endLine, 5);
  assert.equal(anchor?.orphaned, false);
  assert.match(anchor?.blockText ?? '', /oneAndAHalf/);
  assert.equal(result.mapped.dirtyIds.length, 1);
});

test('a moved function is found at its new location', () => {
  const block = ['export function getPool() {', '  const pool = createPool();', '  return pool;', '}'];
  const before = splitLines(['// header', 'const x = 1;', ...block, 'const y = 2;', 'const z = 3;', '// footer']);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 3, 6));
  const after = splitLines(['// header', 'const x = 1;', 'const y = 2;', 'const z = 3;', '// footer', '', ...block]);
  const result = editAndResolve([annotation], before, after, [
    { startLine: 3, endLine: 6, lineDelta: -4 },
    { startLine: 9, endLine: 9, lineDelta: 4 },
  ]);
  assert.equal(result.annotations[0]?.anchor.line, 7);
  assert.equal(result.annotations[0]?.anchor.endLine, 10);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('a moved and renamed function is found far away using context and tokens', () => {
  const before = splitLines([
    'import { Pool } from "pg";',
    '// setup',
    'async function loadUserProfile(userId, options) {',
    '  const row = await db.query(userId, options);',
    '  return row;',
    '}',
    '// middle 1',
    '// middle 2',
    '// middle 3',
    '// middle 4',
    '// middle 5',
    '// end',
  ]);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 3, 6));
  const after = splitLines([
    'import { Pool } from "pg";',
    '// setup',
    '// middle 1',
    '// middle 2',
    '// middle 3',
    '// middle 4',
    '// middle 5',
    '// end',
    '// moved below',
    'async function fetchUserProfile(userId, options) {',
    '  const row = await db.query(userId, options);',
    '  return row;',
    '}',
  ]);
  // Rename on line 3 (deletion of old block) and reinsert at the end.
  const result = editAndResolve([annotation], before, after, [
    { startLine: 3, endLine: 6, lineDelta: -4 },
    { startLine: 9, endLine: 9, lineDelta: 4 },
  ]);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(anchor?.line, 10);
  assert.equal(anchor?.orphaned, false);
  assert.ok((anchor?.confidence ?? 0) > 0.55);
});

test('deleting the anchored code marks the annotation orphaned instead of discarding it', () => {
  const before = splitLines(['const keep = 1;', 'function doomed() {', '  return secret();', '}', 'const tail = 2;']);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 2, 4));
  const after = splitLines(['const keep = 1;', 'const tail = 2;']);
  const result = editAndResolve([annotation], before, after, [{ startLine: 2, endLine: 4, lineDelta: -3 }]);
  assert.equal(result.annotations.length, 1);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(anchor?.orphaned, true);
  assert.equal(anchor?.orphanReason, 'unmatched');
  // The original fingerprint is preserved so the annotation can recover.
  assert.equal(anchor?.lineText, 'function doomed() {');
  assert.match(anchor?.blockText ?? '', /secret/);
});

test('an orphaned annotation recovers when the deleted code is restored (undo)', () => {
  const original = splitLines(['const keep = 1;', 'function doomed() {', '  return secret();', '}', 'const tail = 2;']);
  const deleted = splitLines(['const keep = 1;', 'const tail = 2;']);
  const annotation = makeAnnotation('a', captureLineAnchor(original, 2, 4));
  const orphanResult = editAndResolve([annotation], original, deleted, [{ startLine: 2, endLine: 4, lineDelta: -3 }]);
  const orphan = orphanResult.annotations[0];
  assert.equal(orphan?.anchor.orphaned, true);

  const restored = editAndResolve(
    [orphan as NonNullable<typeof orphan>],
    deleted,
    original,
    [{ startLine: 2, endLine: 2, lineDelta: 3 }],
  );
  const recovered = restored.annotations[0];
  assert.equal(recovered?.anchor.orphaned, false);
  assert.equal(recovered?.anchor.line, 2);
  assert.equal(recovered?.anchor.endLine, 4);
  assert.deepEqual(restored.recoveredIds, ['a']);
});

test('duplicate lines are disambiguated using surrounding context', () => {
  const before = splitLines([
    'function first() {',
    '  return 1;',
    '}',
    '',
    'function second() {',
    '  return 1;',
    '}',
    '',
    'function third() {',
    '  return 1;',
    '}',
  ]);
  const annotation = makeAnnotation('second', captureLineAnchor(before, 6, 6));
  const after = ['// new line', ...before];
  const result = editAndResolve([annotation], before, after, [{ startLine: 1, endLine: 1, lineDelta: 1 }]);
  assert.equal(result.annotations[0]?.anchor.line, 7);
  assert.equal(result.annotations[0]?.anchor.lineText, 'return 1;');
  // Context should still point at "function second()" above it.
  assert.deepEqual(result.annotations[0]?.anchor.contextBefore, ['', 'function second() {']);
});

test('blank line anchors resolve through context when lines shift', () => {
  const before = splitLines(['function alpha() {', '  return 1;', '}', '', 'function beta() {', '  return 2;', '}']);
  const annotation = makeAnnotation('blank', captureLineAnchor(before, 4, 4));
  const after = ['// banner', '// more banner', ...before];
  const result = editAndResolve([annotation], before, after, [{ startLine: 1, endLine: 1, lineDelta: 2 }]);
  assert.equal(result.annotations[0]?.anchor.line, 6);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('validateAnchors detects external drift and keeps matching anchors untouched', () => {
  const oldLines = splitLines(['a', 'b', 'function hello() {', '  return "hi";', '}', 'c', 'd']);
  const annotations = [
    makeAnnotation('stable', captureLineAnchor(oldLines, 1, 1)),
    makeAnnotation('moved', captureLineAnchor(oldLines, 3, 3)),
  ];
  const newLines = ['a', 'new line', 'b', 'function hello() {', '  return "hi";', '}', 'c', 'd'];
  const result = validateAnchors(annotations, newLines);
  const stable = result.annotations.find((entry) => entry.id === 'stable');
  const moved = result.annotations.find((entry) => entry.id === 'moved');
  assert.equal(stable?.anchor.line, 1);
  assert.equal(moved?.anchor.line, 4);
  assert.equal(moved?.anchor.orphaned, false);
});

test('multi-line anchors keep covering full lines after a line grows', () => {
  const before = splitLines(['function a() {', '  return 1;', '}']);
  const annotation = makeAnnotation('a', captureLineAnchor(before, 1, 3));
  const after = ['function a() {', '  return 1;', '}', '// appended'];
  const result = editAndResolve([annotation], before, after, [{ startLine: 4, endLine: 4, lineDelta: 1 }]);
  // Change is below the full-line block; the anchor should not move.
  assert.equal(result.annotations[0]?.anchor.line, 1);
  assert.equal(result.annotations[0]?.anchor.endLine, 3);
});

test('partial-line anchors preserve their columns when clamped', () => {
  const before = splitLines(['const total = price * quantity;']);
  const anchor = captureAnchor(before, 1, 6, 1, 11);
  assert.equal(anchor.fullLine, false);
  const annotation = makeAnnotation('token', anchor);
  const after = ['const total = priceSum * quantity;'];
  const result = editAndResolve([annotation], before, after, [{ startLine: 1, endLine: 1, lineDelta: 0 }]);
  const next = result.annotations[0]?.anchor;
  assert.equal(next?.line, 1);
  assert.equal(next?.orphaned, false);
  assert.equal(next?.fullLine, false);
  assert.ok((next?.endColumn ?? 0) <= (after[0]?.length ?? 0));
});

test('reanchorToLines resets fingerprint and clears orphan state', () => {
  const lines = splitLines(['alpha', 'beta', 'gamma']);
  const orphaned = makeAnnotation('a', captureLineAnchor(lines, 1, 1));
  orphaned.anchor = { ...orphaned.anchor, line: 2, orphaned: true, orphanReason: 'unmatched', confidence: 0.2 };
  const fixed = reanchorToLines(orphaned, lines, 3);
  assert.equal(fixed.anchor.line, 3);
  assert.equal(fixed.anchor.lineText, 'gamma');
  assert.equal(fixed.anchor.orphaned, false);
  assert.equal(fixed.anchor.confidence, 1);
});

test('similarity ranks renames above unrelated lines', () => {
  const renamed = similarity('return pool.acquire();', 'return pool.acquireConnection();');
  const unrelated = similarity('return pool.acquire();', 'throw new Error("nope");');
  assert.ok(renamed > 0.6);
  assert.ok(unrelated < 0.35);
  assert.equal(similarity('same', 'same'), 1);
});

test('buildResolutionContext handles empty documents and duplicate lines', () => {
  const context = buildResolutionContext(['', 'x', 'x']);
  assert.equal(context.index.get('x')?.length, 2);
  assert.equal(context.index.has(''), false);
});
