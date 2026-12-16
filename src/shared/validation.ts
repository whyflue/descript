import {
  MAX_ABS_COORDINATE,
  MAX_ANNOTATIONS_PER_FILE,
  MAX_CONTEXT_LINE_LENGTH,
  MAX_LINE_TEXT_LENGTH,
  MAX_POINTS_PER_STROKE,
  MAX_STROKE_WIDTH,
  MIN_STROKE_WIDTH,
  SCHEMA_VERSION,
  isHexColor,
  normalizeHexColor,
  normalizeStrokeStyle,
  roundCoordinate,
  type Annotation,
  type AnnotationDocument,
  type FreehandAnnotation,
  type LineAnchor,
  type OrphanReason,
  type StrokePoint,
  type StrokeStyle,
} from '../models/Annotation';

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: ValidationIssue[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value);
}

function isNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

const ORPHAN_REASONS: readonly OrphanReason[] = ['deleted', 'changed', 'unmatched'];

export function validateLineAnchor(
  raw: unknown,
  path = 'anchor',
  issues: ValidationIssue[] = [],
): LineAnchor | undefined {
  if (!isRecord(raw)) {
    issues.push({ path, message: 'Expected an anchor object.' });
    return undefined;
  }
  const startIssueCount = issues.length;

  const line = raw.line;
  const column = raw.column;
  const lineText = raw.lineText;
  const fingerprint = raw.fingerprint;
  const contextBefore = raw.contextBefore;
  const contextAfter = raw.contextAfter;
  const originalLine = raw.originalLine;
  const orphaned = raw.orphaned;
  const orphanReason = raw.orphanReason;
  const confidence = raw.confidence;

  if (!isInteger(line) || line < 1) issues.push({ path: `${path}.line`, message: 'Expected a 1-based integer line.' });
  if (!isInteger(column) || column < 0) issues.push({ path: `${path}.column`, message: 'Expected a non-negative integer column.' });
  if (typeof lineText !== 'string' || lineText.length > MAX_LINE_TEXT_LENGTH) {
    issues.push({ path: `${path}.lineText`, message: 'Expected normalized line text.' });
  }
  if (!isNonEmptyString(fingerprint, 128)) issues.push({ path: `${path}.fingerprint`, message: 'Expected a fingerprint string.' });
  if (!Array.isArray(contextBefore) || contextBefore.length > 8) {
    issues.push({ path: `${path}.contextBefore`, message: 'Expected an array of context lines.' });
  } else {
    contextBefore.forEach((entry, index) => {
      if (typeof entry !== 'string' || entry.length > MAX_CONTEXT_LINE_LENGTH) {
        issues.push({ path: `${path}.contextBefore[${index}]`, message: 'Expected a short context string.' });
      }
    });
  }
  if (!Array.isArray(contextAfter) || contextAfter.length > 8) {
    issues.push({ path: `${path}.contextAfter`, message: 'Expected an array of context lines.' });
  } else {
    contextAfter.forEach((entry, index) => {
      if (typeof entry !== 'string' || entry.length > MAX_CONTEXT_LINE_LENGTH) {
        issues.push({ path: `${path}.contextAfter[${index}]`, message: 'Expected a short context string.' });
      }
    });
  }
  if (!isInteger(originalLine) || originalLine < 1) {
    issues.push({ path: `${path}.originalLine`, message: 'Expected a positive original line.' });
  }
  if (typeof orphaned !== 'boolean') issues.push({ path: `${path}.orphaned`, message: 'Expected a boolean.' });
  if (orphanReason !== undefined && !(ORPHAN_REASONS as readonly unknown[]).includes(orphanReason)) {
    issues.push({ path: `${path}.orphanReason`, message: 'Unknown orphan reason.' });
  }
  if (!isFiniteNumber(confidence) || confidence < 0 || confidence > 1) {
    issues.push({ path: `${path}.confidence`, message: 'Expected a confidence between 0 and 1.' });
  }

  if (issues.length > startIssueCount) return undefined;
  const anchor: LineAnchor = {
    line: line as number,
    column: column as number,
    lineText: lineText as string,
    fingerprint: fingerprint as string,
    contextBefore: [...(contextBefore as string[])],
    contextAfter: [...(contextAfter as string[])],
    originalLine: originalLine as number,
    orphaned: orphaned as boolean,
    confidence: confidence as number,
  };
  if (orphanReason !== undefined) anchor.orphanReason = orphanReason as OrphanReason;
  return anchor;
}

export function validateStrokePoint(
  raw: unknown,
  path = 'point',
  issues: ValidationIssue[] = [],
): StrokePoint | undefined {
  if (!isRecord(raw)) {
    issues.push({ path, message: 'Expected a point object.' });
    return undefined;
  }
  const startIssueCount = issues.length;
  const x = raw.x;
  const y = raw.y;
  if (!isFiniteNumber(x) || Math.abs(x) > MAX_ABS_COORDINATE) {
    issues.push({ path: `${path}.x`, message: 'Expected a finite x coordinate.' });
  }
  if (!isFiniteNumber(y) || Math.abs(y) > MAX_ABS_COORDINATE) {
    issues.push({ path: `${path}.y`, message: 'Expected a finite y coordinate.' });
  }
  if (issues.length > startIssueCount) return undefined;
  return { x: roundCoordinate(x as number), y: roundCoordinate(y as number) };
}

export function validateStrokeStyle(
  raw: unknown,
  path = 'style',
  issues: ValidationIssue[] = [],
): StrokeStyle | undefined {
  if (!isRecord(raw)) {
    issues.push({ path, message: 'Expected a style object.' });
    return undefined;
  }
  const startIssueCount = issues.length;
  const color = raw.color;
  const strokeWidth = raw.strokeWidth;
  if (!isHexColor(color)) {
    issues.push({ path: `${path}.color`, message: 'Expected a #rgb or #rrggbb color.' });
  }
  if (!isFiniteNumber(strokeWidth) || strokeWidth < MIN_STROKE_WIDTH || strokeWidth > MAX_STROKE_WIDTH) {
    issues.push({ path: `${path}.strokeWidth`, message: 'Stroke width is outside the allowed range.' });
  }
  if (issues.length > startIssueCount) return undefined;
  return normalizeStrokeStyle({ color: normalizeHexColor(color as string, '#000000'), strokeWidth: strokeWidth as number });
}

export function validateAnnotation(raw: unknown, path = 'annotation', issues: ValidationIssue[] = []): Annotation | undefined {
  if (!isRecord(raw)) {
    issues.push({ path, message: 'Expected an annotation object.' });
    return undefined;
  }
  const startIssueCount = issues.length;
  if (raw.type !== 'freehand') issues.push({ path: `${path}.type`, message: 'Expected type "freehand".' });
  if (!isNonEmptyString(raw.id, 128)) issues.push({ path: `${path}.id`, message: 'Expected a non-empty id.' });

  const anchor = validateLineAnchor(raw.anchor, `${path}.anchor`, issues);

  const points: StrokePoint[] = [];
  if (!Array.isArray(raw.points)) {
    issues.push({ path: `${path}.points`, message: 'Expected an array of points.' });
  } else if (raw.points.length === 0 || raw.points.length > MAX_POINTS_PER_STROKE) {
    issues.push({
      path: `${path}.points`,
      message: `Expected between 1 and ${MAX_POINTS_PER_STROKE} points.`,
    });
  } else {
    raw.points.forEach((point, index) => {
      const validated = validateStrokePoint(point, `${path}.points[${index}]`, issues);
      if (validated) points.push(validated);
    });
  }

  const style = validateStrokeStyle(raw.style, `${path}.style`, issues);

  if (!isNonEmptyString(raw.createdAt, 64) || Number.isNaN(Date.parse(raw.createdAt))) {
    issues.push({ path: `${path}.createdAt`, message: 'Expected an ISO timestamp.' });
  }
  if (!isNonEmptyString(raw.updatedAt, 64) || Number.isNaN(Date.parse(raw.updatedAt))) {
    issues.push({ path: `${path}.updatedAt`, message: 'Expected an ISO timestamp.' });
  }

  if (issues.length > startIssueCount || !anchor || !style) return undefined;
  return {
    id: raw.id as string,
    type: 'freehand',
    anchor,
    points,
    style,
    createdAt: raw.createdAt as string,
    updatedAt: raw.updatedAt as string,
  };
}

export function validateDocumentPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return false;
  if (value.includes('\\') || value.includes('\0') || value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false;
  const segments = value.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}

export function validateAnnotationDocument(
  raw: unknown,
  options: { expectedPath?: string } = {},
): ValidationResult<AnnotationDocument> {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    return { ok: false, issues: [{ path: 'root', message: 'Expected a JSON object.' }] };
  }

  if (raw.schemaVersion !== SCHEMA_VERSION) {
    issues.push({
      path: 'schemaVersion',
      message: `Unsupported schema version (expected ${SCHEMA_VERSION}).`,
    });
  }
  if (raw.generator !== undefined && (typeof raw.generator !== 'string' || raw.generator.length > 128)) {
    issues.push({ path: 'generator', message: 'Expected a generator string.' });
  }

  const document = raw.document;
  if (!isRecord(document) || !validateDocumentPath(document.path)) {
    issues.push({ path: 'document.path', message: 'Expected a workspace-relative POSIX path.' });
  } else if (options.expectedPath !== undefined && document.path !== options.expectedPath) {
    issues.push({
      path: 'document.path',
      message: `Annotation file belongs to "${document.path}", expected "${options.expectedPath}".`,
    });
  }

  const annotations: Annotation[] = [];
  if (!Array.isArray(raw.annotations)) {
    issues.push({ path: 'annotations', message: 'Expected an array.' });
  } else if (raw.annotations.length > MAX_ANNOTATIONS_PER_FILE) {
    issues.push({ path: 'annotations', message: `Too many annotations (max ${MAX_ANNOTATIONS_PER_FILE}).` });
  } else {
    const seenIds = new Set<string>();
    raw.annotations.forEach((entry, index) => {
      const annotation = validateAnnotation(entry, `annotations[${index}]`, issues);
      if (!annotation) return;
      if (seenIds.has(annotation.id)) {
        issues.push({ path: `annotations[${index}].id`, message: 'Duplicate annotation id.' });
        return;
      }
      seenIds.add(annotation.id);
      annotations.push(annotation);
    });
  }

  if (!isNonEmptyString(raw.updatedAt, 64) || Number.isNaN(Date.parse(raw.updatedAt))) {
    issues.push({ path: 'updatedAt', message: 'Expected an ISO timestamp.' });
  }

  if (issues.length > 0) return { ok: false, issues };

  const doc: AnnotationDocument = {
    schemaVersion: SCHEMA_VERSION,
    document: { path: (document as Record<string, unknown>).path as string },
    annotations,
    updatedAt: raw.updatedAt as string,
  };
  if (typeof raw.generator === 'string') doc.generator = raw.generator;
  return { ok: true, value: doc };
}

export function formatValidationIssues(issues: readonly ValidationIssue[]): string {
  return issues
    .slice(0, 5)
    .map((issue) => `${issue.path}: ${issue.message}`)
    .join('; ');
}

export type { FreehandAnnotation };
