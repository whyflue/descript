import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { captureLineAnchor, splitLines } from '../src/core/anchoring';
import {
  DEFAULT_STROKE_COLOR,
  DEFAULT_STROKE_WIDTH,
  type FreehandAnnotation,
  type StrokePoint,
} from '../src/models/Annotation';

export function makeTempWorkspace(t: TestContext): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'descript-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

export function defaultPoints(): StrokePoint[] {
  return [
    { x: 1, y: 0.5 },
    { x: 2.5, y: 1.75 },
  ];
}

export function makeAnnotation(
  sourceText: string,
  line: number,
  overrides: Partial<FreehandAnnotation> = {},
): FreehandAnnotation {
  const lines = splitLines(sourceText);
  const column = overrides.anchor?.column ?? 0;
  const now = '2026-01-01T00:00:00.000Z';
  const base: FreehandAnnotation = {
    id: overrides.id ?? 'annotation-1',
    type: 'freehand',
    anchor: overrides.anchor ?? captureLineAnchor(lines, line, column),
    points: overrides.points ?? defaultPoints(),
    style: overrides.style ?? { color: DEFAULT_STROKE_COLOR, strokeWidth: DEFAULT_STROKE_WIDTH },
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
  return base;
}
