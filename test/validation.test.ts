import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultStyle } from '../src/shared/model';
import {
  parseWebviewMessage,
} from '../src/shared/protocol';
import {
  sanitizeAssetPath,
  validateAnnotationPayload,
  validateFileAnnotationData,
} from '../src/shared/validation';

function validAnnotation(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'abc-123',
    kind: 'rectangle',
    anchor: {
      line: 3,
      column: 0,
      endLine: 3,
      endColumn: 10,
      lineText: 'const x = 1;',
      contextBefore: [],
      contextAfter: [],
      blockText: 'const x = 1;',
      orphaned: false,
      confidence: 1,
    },
    x: 1,
    y: 0,
    width: 10,
    height: 3,
    style: createDefaultStyle(),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('asset paths are confined to the assets directory', () => {
  assert.equal(sanitizeAssetPath('assets/abc-shot.png'), 'assets/abc-shot.png');
  assert.equal(sanitizeAssetPath('assets/../../secret.png'), undefined);
  assert.equal(sanitizeAssetPath('/etc/passwd'), undefined);
  assert.equal(sanitizeAssetPath('C:/Windows/win.ini'), undefined);
  assert.equal(sanitizeAssetPath('assets/nested/file.png'), undefined);
  assert.equal(sanitizeAssetPath('files/other.json'), undefined);
  assert.equal(sanitizeAssetPath('assets/'), undefined);
});

test('valid annotation payloads pass and invalid ones produce readable errors', () => {
  const ok = validateAnnotationPayload([validAnnotation()]);
  assert.equal(ok.ok, true);
  assert.equal(ok.value?.length, 1);
  const duplicate = validateAnnotationPayload([validAnnotation(), validAnnotation()]);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.errors[0]?.message ?? '', /Duplicate/);
  const badAnchor = validateAnnotationPayload([validAnnotation({ anchor: { line: 0 } })]);
  assert.equal(badAnchor.ok, false);
  const badKind = validateAnnotationPayload([validAnnotation({ kind: 'spaceship' })]);
  assert.equal(badKind.ok, false);
});

test('pencil annotations require valid normalized points', () => {
  const noPoints = validateAnnotationPayload([validAnnotation({ kind: 'pencil' })]);
  assert.equal(noPoints.ok, false);
  const points = validateAnnotationPayload([
    validAnnotation({ kind: 'pencil', points: [{ x: 0, y: 0 }, { x: 1.5, y: 0.5 }, { x: 0.2, y: 1 }] }),
  ]);
  assert.equal(points.ok, true);
  assert.deepEqual(points.value?.[0]?.points, [{ x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0.2, y: 1 }]);
  const tooMany = validateAnnotationPayload(
    [validAnnotation({ kind: 'pencil', points: Array.from({ length: 10 }, () => ({ x: 0.5, y: 0.5 })) })],
    { maxAnnotations: 10, maxTextLength: 100, maxPoints: 5, maxAssetPathLength: 100 },
  );
  assert.equal(tooMany.ok, false);
});

test('unsafe styles are rejected or repaired', () => {
  const repaired = validateAnnotationPayload([
    validAnnotation({ style: { ...createDefaultStyle(), stroke: 'url(javascript:alert(1))', opacity: 9, strokeWidth: -5 } }),
  ]);
  assert.equal(repaired.ok, true);
  assert.equal(repaired.value?.[0]?.style.stroke, '#3B82F6');
  assert.equal(repaired.value?.[0]?.style.opacity, 1);
  assert.equal(repaired.value?.[0]?.style.strokeWidth, 0.25);
});

test('image annotations must reference a safe asset path', () => {
  const missing = validateAnnotationPayload([validAnnotation({ kind: 'image' })]);
  assert.equal(missing.ok, false);
  const traversal = validateAnnotationPayload([validAnnotation({ kind: 'image', assetPath: 'assets/../x.png' })]);
  assert.equal(traversal.ok, false);
  const ok = validateAnnotationPayload([validAnnotation({ kind: 'image', assetPath: 'assets/abc-shot.png', assetMime: 'image/png', assetAspect: 1.5 })]);
  assert.equal(ok.ok, true);
  assert.equal(ok.value?.[0]?.assetPath, 'assets/abc-shot.png');
});

test('future schema versions are refused instead of being misread', () => {
  const result = validateFileAnnotationData({
    schemaVersion: 99,
    document: { path: 'a.ts', languageId: 'typescript' },
    annotations: [validAnnotation()],
  });
  assert.equal(result.ok, false);
  assert.match(result.errors[0]?.message ?? '', /newer version/);
});

test('webview messages are validated at the trust boundary', () => {
  assert.deepEqual(parseWebviewMessage({ type: 'ready' }), { type: 'ready' });
  assert.equal(parseWebviewMessage(null), undefined);
  assert.equal(parseWebviewMessage({ type: 'applyEdit', editId: 'e', baseVersion: 1, changes: [{ from: -1, to: 0, insert: '' }] }), undefined);
  const edit = parseWebviewMessage({ type: 'applyEdit', editId: 'e', baseVersion: 1, changes: [{ from: 0, to: 3, insert: 'abc' }] });
  assert.equal(edit?.type, 'applyEdit');
  assert.equal(parseWebviewMessage({ type: 'unknown' }), undefined);
  assert.equal(parseWebviewMessage({ type: 'reanchorAnnotation', annotationId: 'a', line: 0 }), undefined);
  const commit = parseWebviewMessage({ type: 'annotationsCommit', annotations: [], baseRevision: 1, reason: 'draw' });
  assert.equal(commit?.type, 'annotationsCommit');
});
