import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  captureLineAnchor,
  fingerprintLine,
  normalizeLine,
  reconcileAfterChanges,
  resolveAnnotations,
  splitLines,
  type TextChange,
} from '../src/core/anchoring';
import type { Annotation } from '../src/models/Annotation';
import { makeAnnotation } from './helpers';

function replaceLineChange(lines: string[], lineIndex: number, newText: string): TextChange {
  const oldText = lines[lineIndex] ?? '';
  return {
    range: {
      start: { line: lineIndex, character: 0 },
      end: { line: lineIndex, character: oldText.length },
    },
    text: newText,
  };
}

test('captureLineAnchor records normalized text, fingerprint, context and resolved position', () => {
  const lines = ['const x = 1;', '  return   x;  ', ''];
  const anchor = captureLineAnchor(lines, 2, 4);
  assert.equal(anchor.line, 2);
  assert.equal(anchor.originalLine, 2);
  assert.equal(anchor.column, 4);
  assert.equal(anchor.lineText, 'return x;');
  assert.equal(anchor.fingerprint, fingerprintLine('return x;'));
  assert.deepEqual(anchor.contextBefore, ['const x = 1;']);
  assert.deepEqual(anchor.contextAfter, ['']);
  assert.equal(anchor.orphaned, false);
  assert.equal(anchor.orphanReason, undefined);
  assert.equal(anchor.confidence, 1);

  assert.equal(normalizeLine('  a\t b  '), 'a b');
  assert.equal(fingerprintLine('  a   b '), fingerprintLine('a b'));

  const clamped = captureLineAnchor(lines, 999, 9999);
  assert.equal(clamped.line, 3);
  assert.equal(clamped.column, 0);
});

test('inserting lines above shifts an anchor deterministically and deleting them shifts it back', () => {
  const base = [
    '// header',
    'import a from "a";',
    'import b from "b";',
    '',
    'const target = compute();',
    'const tail = 1;',
    '',
  ];
  const annotation = makeAnnotation(base.join('\n'), 5, { id: 'a1' });
  const insertChange: TextChange = {
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    text: '// one\n// two\n',
  };
  const insertedLines = ['// one', '// two', ...base];
  const afterInsert = reconcileAfterChanges([annotation], [insertChange], insertedLines);
  assert.deepEqual(afterInsert.changedIds, ['a1']);
  assert.equal(afterInsert.annotations[0]?.anchor.line, 7);
  assert.equal(afterInsert.annotations[0]?.anchor.originalLine, 5);
  assert.equal(afterInsert.annotations[0]?.anchor.orphaned, false);
  assert.equal(afterInsert.annotations[0]?.anchor.confidence, 1);
  assert.equal(afterInsert.annotations[0]?.anchor.lineText, 'const target = compute();');

  const deleteChange: TextChange = {
    range: { start: { line: 1, character: 0 }, end: { line: 3, character: 0 } },
    text: '',
  };
  const back = reconcileAfterChanges(afterInsert.annotations, [deleteChange], base);
  assert.equal(back.annotations[0]?.anchor.line, 5);
  assert.equal(back.annotations[0]?.anchor.originalLine, 5);
  assert.equal(back.annotations[0]?.anchor.orphaned, false);
});

test('edits below the anchor do not move it', () => {
  const lines = ['const a = 1;', 'const target = compute();', 'const tail = 1;', ''];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'a1' });
  const nextLines = [...lines];
  nextLines[2] = 'const tail = 2;';
  const result = reconcileAfterChanges(
    [annotation],
    [replaceLineChange(lines, 2, 'const tail = 2;')],
    nextLines,
  );
  assert.equal(result.annotations[0]?.anchor.line, 2);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
  assert.equal(result.annotations[0]?.anchor.lineText, 'const target = compute();');
});

test('a small edit on the anchor line keeps the annotation and refreshes its fingerprint', () => {
  const lines = ['function demo() {', '  const total = computeSubtotal(cart);', '  return total;', '}'];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'a1' });
  const oldFingerprint = annotation.anchor.fingerprint;
  const newLine = '  const total = computeSubtotal(cart, tax);';
  const nextLines = [...lines];
  nextLines[1] = newLine;
  const result = reconcileAfterChanges([annotation], [replaceLineChange(lines, 1, newLine)], nextLines);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(result.annotations[0]?.id, 'a1');
  assert.equal(anchor?.line, 2);
  assert.equal(anchor?.orphaned, false);
  assert.equal(anchor?.lineText, 'const total = computeSubtotal(cart, tax);');
  assert.notEqual(anchor?.fingerprint, oldFingerprint);
  assert.equal(anchor?.fingerprint, fingerprintLine(anchor?.lineText ?? ''));
  assert.equal(anchor?.originalLine, 2);
  assert.ok((anchor?.confidence ?? 0) >= 0.66);
  assert.deepEqual(result.changedIds, ['a1']);
});

test('substantially rewriting the anchored line marks it orphaned and preserves the original anchor data', () => {
  const lines = ['function demo() {', '  const total = computeSubtotal(cart);', '  return total;', '}'];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'a1' });
  const newLine = '  if (ready) { launchMissiles(); }';
  const nextLines = [...lines];
  nextLines[1] = newLine;
  const result = reconcileAfterChanges([annotation], [replaceLineChange(lines, 1, newLine)], nextLines);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(result.annotations[0]?.id, 'a1');
  assert.equal(anchor?.orphaned, true);
  assert.equal(anchor?.orphanReason, 'changed');
  assert.equal(anchor?.line, 2);
  assert.equal(anchor?.lineText, annotation.anchor.lineText);
  assert.equal(anchor?.fingerprint, annotation.anchor.fingerprint);
  assert.deepEqual(anchor?.contextBefore, annotation.anchor.contextBefore);
  assert.deepEqual(anchor?.contextAfter, annotation.anchor.contextAfter);
  assert.ok((anchor?.confidence ?? 1) < 0.62);
  assert.deepEqual(result.orphanedIds, ['a1']);
});

test('deleting the anchored line marks the annotation orphaned instead of attaching elsewhere', () => {
  const lines = ['alpha();', 'targetLine();', 'omega();'];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'a1' });
  const change: TextChange = {
    range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } },
    text: '',
  };
  const nextLines = ['alpha();', 'omega();'];
  const result = reconcileAfterChanges([annotation], [change], nextLines);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(result.annotations[0]?.id, 'a1');
  assert.equal(anchor?.orphaned, true);
  assert.equal(anchor?.orphanReason, 'deleted');
  assert.equal(anchor?.fingerprint, annotation.anchor.fingerprint);
  assert.equal(anchor?.lineText, 'targetLine();');
  assert.equal(result.annotations.length, 1);
});

test('duplicate lines are disambiguated by surrounding context', () => {
  const lines = [
    'function first() {',
    '  setup();',
    '  return 1;',
    '}',
    'function second() {',
    '  setup();',
    '  return 2;',
    '}',
  ];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'dup' });
  // Force a misleading hint pointing at the second `setup();` line.
  const result = resolveAnnotations([annotation], lines, new Map([['dup', 7]]));
  assert.equal(result.annotations[0]?.anchor.line, 2);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('a fuzzy line match finds a moved anchor far from its stored line', () => {
  const original = [
    'function movedTarget() {',
    '  const special = uniqueOperation(alpha, beta);',
    '  return special;',
    '}',
  ];
  const annotation = makeAnnotation(original.join('\n'), 2, { id: 'moved' });
  const filler = Array.from({ length: 120 }, (_, index) => `const filler${index} = ${index};`);
  const current = [...filler, ...original];
  const result = reconcileAfterChanges([annotation], [], current);
  const anchor = result.annotations[0]?.anchor;
  assert.equal(anchor?.line, 122);
  assert.equal(anchor?.orphaned, false);
  assert.equal(anchor?.originalLine, 2);
  assert.ok((anchor?.confidence ?? 0) >= 0.62);
});

test('changing text above without changing line count keeps the anchor on its line', () => {
  const lines = ['const header = 1;', 'function demo() {', '  const target = compute();', '}'];
  const annotation = makeAnnotation(lines.join('\n'), 3, { id: 'a1' });
  const nextLines = [...lines];
  nextLines[0] = 'const header = 999;';
  const result = reconcileAfterChanges([annotation], [replaceLineChange(lines, 0, nextLines[0] ?? '')], nextLines);
  assert.equal(result.annotations[0]?.anchor.line, 3);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('an orphaned annotation recovers when the original line is restored by undo', () => {
  const original = ['function keep() {', '  const total = computeSubtotal(cart);', '  return total;', '}'];
  const annotation = makeAnnotation(original.join('\n'), 2, { id: 'recover' });
  const brokenLine = '  const removed = true;';
  const broken = [...original];
  broken[1] = brokenLine;
  const orphaned = reconcileAfterChanges([annotation], [replaceLineChange(original, 1, brokenLine)], broken);
  assert.equal(orphaned.annotations[0]?.anchor.orphaned, true);

  const restored = reconcileAfterChanges(
    orphaned.annotations,
    [replaceLineChange(broken, 1, original[1] ?? '')],
    original,
  );
  const anchor = restored.annotations[0]?.anchor;
  assert.equal(restored.annotations[0]?.id, 'recover');
  assert.equal(anchor?.orphaned, false);
  assert.equal(anchor?.orphanReason, undefined);
  assert.equal(anchor?.line, 2);
  assert.equal(anchor?.lineText, annotation.anchor.lineText);
  assert.equal(anchor?.fingerprint, annotation.anchor.fingerprint);
  assert.deepEqual(restored.recoveredIds, ['recover']);
});

test('orphaned annotations are preserved across unrelated edits that shift their stored hint', () => {
  const original = ['alpha();', 'targetLine();', 'omega();'];
  const annotation = makeAnnotation(original.join('\n'), 2, { id: 'orphan' });
  const deleted = reconcileAfterChanges(
    [annotation],
    [{ range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } }, text: '' }],
    ['alpha();', 'omega();'],
  );
  assert.equal(deleted.annotations[0]?.anchor.orphaned, true);
  const withHeader = ['// header', 'alpha();', 'omega();'];
  const shifted = reconcileAfterChanges(
    deleted.annotations,
    [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: '// header\n' }],
    withHeader,
  );
  assert.equal(shifted.annotations.length, 1);
  assert.equal(shifted.annotations[0]?.id, 'orphan');
  assert.equal(shifted.annotations[0]?.anchor.orphaned, true);
  assert.equal(shifted.annotations[0]?.anchor.fingerprint, annotation.anchor.fingerprint);
  assert.equal(shifted.annotations[0]?.anchor.originalLine, 2);
});

test('an insertion at the start of the anchor line moves the anchor with the code', () => {
  const lines = ['alpha', 'target', 'omega'];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'enter' });
  const change: TextChange = {
    range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } },
    text: '\n',
  };
  const nextLines = ['alpha', '', 'target', 'omega'];
  const result = reconcileAfterChanges([annotation], [change], nextLines);
  assert.equal(result.annotations[0]?.anchor.line, 3);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('deleting all lines above an anchor whose range ends at its line start shifts it up', () => {
  const base = ['// one', '// two', '// three', '// four', 'const target = compute();', '// tail'];
  const annotation = makeAnnotation(base.join('\n'), 5, { id: 'boundary' });
  const change: TextChange = {
    range: { start: { line: 0, character: 0 }, end: { line: 4, character: 0 } },
    text: '',
  };
  const nextLines = ['const target = compute();', '// tail'];
  const result = reconcileAfterChanges([annotation], [change], nextLines);
  assert.equal(result.annotations[0]?.anchor.line, 1);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
  assert.equal(result.annotations[0]?.anchor.originalLine, 5);
});

test('multiple content changes in one event combine their line shifts', () => {
  const base = [
    '// header',
    '// remove me',
    '// keep',
    '// context before',
    'const target = compute();',
    '// tail',
    '// end',
  ];
  const annotation = makeAnnotation(base.join('\n'), 5, { id: 'multi' });
  const nextLines = ['// A', '// B', '// header', '// keep', '// context before', 'const target = compute();', '// tail', '// end'];
  const changes: TextChange[] = [
    { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: '// A\n// B\n' },
    { range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } }, text: '' },
  ];
  const result = reconcileAfterChanges([annotation], changes, nextLines);
  assert.equal(result.annotations[0]?.anchor.line, 6);
  assert.equal(result.annotations[0]?.anchor.orphaned, false);
});

test('blank-line anchors resolve through shifts and become orphaned when replaced', () => {
  const lines = ['alpha', '', 'omega', 'beta'];
  const annotation = makeAnnotation(lines.join('\n'), 2, { id: 'blank' });
  assert.equal(annotation.anchor.lineText, '');

  const inserted = ['', 'alpha', '', 'omega', 'beta'];
  const shifted = reconcileAfterChanges(
    [annotation],
    [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: '\n' }],
    inserted,
  );
  assert.equal(shifted.annotations[0]?.anchor.line, 3);
  assert.equal(shifted.annotations[0]?.anchor.orphaned, false);

  const filled = [...inserted];
  filled[2] = 'changed();';
  const orphaned = reconcileAfterChanges(
    shifted.annotations,
    [replaceLineChange(inserted, 2, 'changed();')],
    filled,
  );
  assert.equal(orphaned.annotations[0]?.anchor.orphaned, true);
});

test('reconciliation never drops annotations', () => {
  const lines = ['const a = 1;', 'const b = 2;'];
  const annotations: Annotation[] = [
    makeAnnotation(lines.join('\n'), 1, { id: 'one' }),
    makeAnnotation(lines.join('\n'), 2, { id: 'two' }),
  ];
  const result = reconcileAfterChanges(annotations, [], ['completely different']);
  assert.equal(result.annotations.length, 2);
  assert.deepEqual(result.annotations.map((item) => item.id), ['one', 'two']);
  assert.ok(result.annotations.every((item) => item.anchor.orphaned));
  assert.deepEqual(splitLines('a\r\nb\rc'), ['a', 'b', 'c']);
});
