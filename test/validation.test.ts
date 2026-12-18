import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureLineAnchor, splitLines } from '../src/core/anchoring';
import {
  DEFAULT_STROKE_COLOR,
  MAX_ABS_COORDINATE,
  MAX_ANNOTATIONS_PER_FILE,
  MAX_POINTS_PER_STROKE,
  type AnnotationDocument,
  type LineAnchor,
} from '../src/models/Annotation';
import { parseWebviewMessage } from '../src/shared/protocol';
import {
  validateAnnotation,
  validateAnnotationDocument,
  validateDocumentPath,
  validateLineAnchor,
  validateStrokePoint,
  validateStrokeStyle,
  type ValidationIssue,
} from '../src/shared/validation';
import { makeAnnotation } from './helpers';

test('validateStrokePoint rounds precision and rejects non-finite or out-of-range values', () => {
  assert.deepEqual(validateStrokePoint({ x: 1.23456, y: -2.34567 }), { x: 1.2346, y: -2.3457 });
  assert.deepEqual(validateStrokePoint({ x: 0, y: 0 }), { x: 0, y: 0 });

  const issues: ValidationIssue[] = [];
  assert.equal(validateStrokePoint({ x: Number.NaN, y: 1 }, 'p', issues), undefined);
  assert.equal(validateStrokePoint({ x: 1, y: Infinity }, 'p', issues), undefined);
  assert.equal(validateStrokePoint({ x: MAX_ABS_COORDINATE + 1, y: 0 }, 'p', issues), undefined);
  assert.equal(validateStrokePoint('nope', 'p', issues), undefined);
  assert.equal(issues.length, 4);
  assert.deepEqual(
    issues.map((issue) => issue.path),
    ['p.x', 'p.y', 'p.x', 'p'],
  );
});

test('validateStrokeStyle normalizes valid colors and widths and rejects invalid ones', () => {
  assert.deepEqual(validateStrokeStyle({ color: '#abc', strokeWidth: 2.555 }), {
    color: '#AABBCC',
    strokeWidth: 2.56,
  });
  assert.deepEqual(validateStrokeStyle({ color: '#123456', strokeWidth: 3 }), {
    color: '#123456',
    strokeWidth: 3,
  });

  for (const raw of [
    { color: 'red', strokeWidth: 3 },
    { color: '#12345', strokeWidth: 3 },
    { color: '#fff', strokeWidth: 0.1 },
    { color: '#fff', strokeWidth: 33 },
    { color: '#fff', strokeWidth: Number.NaN },
    null,
  ]) {
    const issues: ValidationIssue[] = [];
    assert.equal(validateStrokeStyle(raw, 'style', issues), undefined, JSON.stringify(raw));
    assert.ok(issues.length > 0);
  }
});

test('validateLineAnchor accepts captured anchors and reports malformed fields', () => {
  const anchor = captureLineAnchor(['const a = 1;', 'const b = 2;'], 2, 3);
  const validated = validateLineAnchor(anchor);
  assert.deepEqual(validated, anchor);
  assert.notEqual(validated?.contextBefore, anchor.contextBefore);

  const raw = { ...anchor, line: 0, column: -1, confidence: 1.5, orphanReason: 'unknown' };
  const issues: ValidationIssue[] = [];
  assert.equal(validateLineAnchor(raw, 'anchor', issues), undefined);
  assert.deepEqual(
    issues.map((issue) => issue.path).sort(),
    ['anchor.column', 'anchor.confidence', 'anchor.line', 'anchor.orphanReason'],
  );

  const orphan: LineAnchor = { ...anchor, orphaned: true, orphanReason: 'deleted', confidence: 0.25 };
  assert.deepEqual(validateLineAnchor(orphan), orphan);

  const issues2: ValidationIssue[] = [];
  assert.equal(
    validateLineAnchor({ ...anchor, contextBefore: ['ok', 3], fingerprint: '' }, 'a', issues2),
    undefined,
  );
  assert.deepEqual(
    issues2.map((issue) => issue.path).sort(),
    ['a.contextBefore[1]', 'a.fingerprint'],
  );
});

test('validateAnnotation checks kind, points, style, timestamps and anchor', () => {
  const source = 'const x = 1;\n';
  const annotation = makeAnnotation(source, 1);
  assert.deepEqual(validateAnnotation(annotation), annotation);

  const issues: ValidationIssue[] = [];
  assert.equal(validateAnnotation({ ...annotation, type: 'text' }, 'a', issues), undefined);
  assert.equal(validateAnnotation({ ...annotation, id: '' }, 'a', issues), undefined);
  const emptyPointsIssues: ValidationIssue[] = [];
  assert.equal(validateAnnotation({ ...annotation, points: [] }, 'a', emptyPointsIssues), undefined);
  assert.ok(emptyPointsIssues.some((issue) => issue.path === 'a.points'));

  const badTimestamp: ValidationIssue[] = [];
  assert.equal(validateAnnotation({ ...annotation, createdAt: 'not-a-date' }, 'a', badTimestamp), undefined);
  assert.ok(badTimestamp.some((issue) => issue.path === 'a.createdAt'));

  const tooManyPoints = Array.from({ length: MAX_POINTS_PER_STROKE + 1 }, () => ({ x: 0, y: 0 }));
  const tooManyIssues: ValidationIssue[] = [];
  assert.equal(validateAnnotation({ ...annotation, points: tooManyPoints }, 'a', tooManyIssues), undefined);
  assert.ok(tooManyIssues.some((issue) => issue.path === 'a.points'));
});

test('validateAnnotationDocument checks schema, path ownership, ids and generator', () => {
  const annotation = makeAnnotation('const x = 1;\n', 1);
  const doc: AnnotationDocument = {
    schemaVersion: 1,
    generator: 'descript/0.2.0',
    document: { path: 'src/example.ts' },
    annotations: [annotation],
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const valid = validateAnnotationDocument(doc, { expectedPath: 'src/example.ts' });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.value, doc);
    assert.notEqual(valid.value.annotations[0], annotation);
  }

  const wrongSchema = validateAnnotationDocument({ ...doc, schemaVersion: 2 });
  assert.equal(wrongSchema.ok, false);
  if (!wrongSchema.ok) assert.equal(wrongSchema.issues[0]?.path, 'schemaVersion');

  const wrongOwner = validateAnnotationDocument(doc, { expectedPath: 'src/other.ts' });
  assert.equal(wrongOwner.ok, false);
  if (!wrongOwner.ok) assert.equal(wrongOwner.issues[0]?.path, 'document.path');

  const duplicate = validateAnnotationDocument({ ...doc, annotations: [annotation, annotation] });
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) assert.ok(duplicate.issues.some((issue) => issue.path === 'annotations[1].id'));

  const tooMany = validateAnnotationDocument({
    ...doc,
    annotations: Array.from({ length: MAX_ANNOTATIONS_PER_FILE + 1 }, (_, index) => ({
      ...annotation,
      id: `id-${index}`,
    })),
  });
  assert.equal(tooMany.ok, false);

  assert.equal(validateAnnotationDocument(null).ok, false);
  assert.equal(validateAnnotationDocument({}).ok, false);
  assert.equal(validateDocumentPath('src/example.ts'), true);
  assert.equal(validateDocumentPath('a/b/c.json'), true);
  assert.equal(validateDocumentPath('../escape.ts'), false);
  assert.equal(validateDocumentPath('C:/abs.ts'), false);
  assert.equal(validateDocumentPath('a\\b.ts'), false);
  assert.equal(validateDocumentPath(''), false);
});

test('parseWebviewMessage accepts only validated, sanitized messages', () => {
  assert.deepEqual(parseWebviewMessage({ type: 'ready' }), { type: 'ready' });
  assert.deepEqual(parseWebviewMessage({ type: 'save' }), { type: 'save' });
  assert.deepEqual(parseWebviewMessage({ type: 'fatal', message: '  boom  ' }), { type: 'fatal', message: 'boom' });
  assert.equal(parseWebviewMessage({ type: 'fatal', message: '   ' }), undefined);
  assert.equal(parseWebviewMessage({ type: 'fatal', message: 42 }), undefined);
  assert.equal(parseWebviewMessage({ type: 'unknown' }), undefined);
  assert.equal(parseWebviewMessage(null), undefined);
  assert.equal(parseWebviewMessage('ready'), undefined);

  assert.deepEqual(parseWebviewMessage({ type: 'edit', requestId: 1, baseVersion: 0, text: 'let x = 1;' }), {
    type: 'edit',
    requestId: 1,
    baseVersion: 0,
    text: 'let x = 1;',
  });
  for (const bad of [
    { type: 'edit', requestId: -1, baseVersion: 0, text: '' },
    { type: 'edit', requestId: 1.5, baseVersion: 0, text: '' },
    { type: 'edit', requestId: 1, baseVersion: -1, text: '' },
    { type: 'edit', requestId: 1, baseVersion: 0, text: 5 },
    { type: 'edit', requestId: 1, baseVersion: 0, text: '', extra: true, unexpected: 'ignored?' },
  ]) {
    const parsed = parseWebviewMessage(bad);
    if ('extra' in bad) {
      assert.deepEqual(parsed, { type: 'edit', requestId: 1, baseVersion: 0, text: '' });
    } else {
      assert.equal(parsed, undefined, JSON.stringify(bad));
    }
  }
});

test('parseWebviewMessage validates and sanitizes freehand annotations from the webview', () => {
  const raw = {
    type: 'createFreehand',
    strokeId: 's-123_abc',
    line: 4,
    column: 2,
    points: [{ x: 1.23456, y: 0 }, { x: 2, y: 1.5 }],
    style: { color: '#f80', strokeWidth: 2.555 },
  };
  const parsed = parseWebviewMessage(raw);
  assert.deepEqual(parsed, {
    type: 'createFreehand',
    strokeId: 's-123_abc',
    line: 4,
    column: 2,
    points: [
      { x: 1.2346, y: 0 },
      { x: 2, y: 1.5 },
    ],
    style: { color: '#FF8800', strokeWidth: 2.56 },
  });

  const invalid: unknown[] = [
    { ...raw, strokeId: 'bad id' },
    { ...raw, strokeId: '' },
    { ...raw, strokeId: 'x'.repeat(129) },
    { ...raw, line: 0 },
    { ...raw, line: 1.5 },
    { ...raw, column: -1 },
    { ...raw, points: [] },
    { ...raw, points: 'nope' },
    { ...raw, points: [{ x: 1, y: 0 }, { x: Number.NaN, y: 0 }] },
    { ...raw, style: { color: 'orange', strokeWidth: 3 } },
    { ...raw, style: { color: '#fff', strokeWidth: 0 } },
    { ...raw, style: null },
  ];
  for (const candidate of invalid) {
    assert.equal(parseWebviewMessage(candidate), undefined, JSON.stringify(candidate));
  }

  const tooManyPoints = Array.from({ length: MAX_POINTS_PER_STROKE + 1 }, () => ({ x: 0, y: 0 }));
  assert.equal(parseWebviewMessage({ ...raw, points: tooManyPoints }), undefined);
});

test('parseWebviewMessage validates deleteAnnotations requests', () => {
  assert.deepEqual(parseWebviewMessage({ type: 'deleteAnnotations', deletionId: 'd-abc_1', ids: ['a-1', 'a-2', 'a-1'] }), {
    type: 'deleteAnnotations',
    deletionId: 'd-abc_1',
    ids: ['a-1', 'a-2'],
  });

  const invalid: unknown[] = [
    { type: 'deleteAnnotations', ids: ['a-1'] },
    { type: 'deleteAnnotations', deletionId: 'bad id', ids: ['a-1'] },
    { type: 'deleteAnnotations', deletionId: '', ids: ['a-1'] },
    { type: 'deleteAnnotations', deletionId: 'd-1', ids: [] },
    { type: 'deleteAnnotations', deletionId: 'd-1', ids: 'a-1' },
    { type: 'deleteAnnotations', deletionId: 'd-1', ids: [''] },
    { type: 'deleteAnnotations', deletionId: 'd-1', ids: [42] },
    { type: 'deleteAnnotations', deletionId: 'd-1', ids: ['x'.repeat(129)] },
    { type: 'deleteAnnotations', deletionId: 'd-1', ids: [null] },
  ];
  for (const candidate of invalid) {
    assert.equal(parseWebviewMessage(candidate), undefined, JSON.stringify(candidate));
  }

  const tooMany = Array.from({ length: MAX_ANNOTATIONS_PER_FILE + 1 }, (_, index) => `id-${index}`);
  assert.equal(parseWebviewMessage({ type: 'deleteAnnotations', deletionId: 'd-1', ids: tooMany }), undefined);
});

test('default stroke settings are normalized by validation helpers', () => {
  assert.equal(DEFAULT_STROKE_COLOR, '#F97316');
  const lines = splitLines('const x = 1;\n');
  const annotation = validateAnnotation(makeAnnotation(lines.join('\n'), 1));
  assert.equal(annotation?.style.color, DEFAULT_STROKE_COLOR);
});
