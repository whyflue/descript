import {
  type Anchor,
  type Annotation,
  type AnnotationStyle,
  type DashStyle,
  type DocumentInfo,
  type FileAnnotationData,
  type Manifest,
  type ManifestFileEntry,
  type Point,
  type ShapeKind,
  MAX_ANNOTATIONS_PER_FILE,
  MAX_POINTS,
  MAX_TEXT_LENGTH,
  SCHEMA_VERSION,
  SHAPE_KINDS,
  clamp,
  createDefaultStyle,
  isHexColor,
  isShapeKind,
  nowIso,
} from './model';

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ValidationLimits {
  maxAnnotations: number;
  maxTextLength: number;
  maxPoints: number;
  maxAssetPathLength: number;
}

export const DEFAULT_LIMITS: ValidationLimits = {
  maxAnnotations: MAX_ANNOTATIONS_PER_FILE,
  maxTextLength: MAX_TEXT_LENGTH,
  maxPoints: MAX_POINTS,
  maxAssetPathLength: 512,
};

const ALLOWED_ASSET_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const DASH_STYLES = new Set<DashStyle>(['solid', 'dashed', 'dotted']);
const ARROW_HEADS = new Set(['end', 'both']);

function issue(path: string, message: string): ValidationIssue {
  return { path, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function safeString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function optionalString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

function normalizeContext(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .slice(0, 4)
    .map((entry) => entry.replace(/\s+/g, ' ').trim().slice(0, 300));
}

/**
 * Asset paths are always relative to the Descript storage directory and always
 * live under `assets/`. This prevents path traversal and accidental references
 * to arbitrary workspace files.
 */
export function sanitizeAssetPath(value: unknown, maxLength = 512): string | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim().replace(/\\/g, '/');
  if (!raw || raw.length > maxLength) return undefined;
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return undefined;
  if (raw.includes('..') || raw.includes('\0')) return undefined;
  if (!/^assets\/[A-Za-z0-9._/-]+$/.test(raw)) return undefined;
  const segments = raw.split('/');
  if (segments.length !== 2 || segments[0] !== 'assets' || !segments[1]) return undefined;
  if (segments.some((segment) => segment === '.' || segment === '..' || segment.length === 0)) {
    return undefined;
  }
  return raw;
}

export function sanitizeAnnotationId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return undefined;
  return id;
}

function validateStyle(input: unknown, path: string, errors: ValidationIssue[], warnings: ValidationIssue[]): AnnotationStyle | undefined {
  if (!isRecord(input)) {
    warnings.push(issue(path, 'Missing style; using defaults.'));
    return createDefaultStyle();
  }
  const defaults = createDefaultStyle();
  let stroke = defaults.stroke;
  if (isHexColor(input.stroke)) {
    stroke = input.stroke.trim();
  } else if (input.stroke !== undefined) {
    warnings.push(issue(`${path}.stroke`, 'Invalid stroke color; using default.'));
  }
  let textColor = defaults.textColor;
  if (isHexColor(input.textColor)) {
    textColor = input.textColor.trim();
  } else if (input.textColor !== undefined) {
    warnings.push(issue(`${path}.textColor`, 'Invalid text color; using default.'));
  }
  let fill: string | null = null;
  if (input.fill !== null && input.fill !== undefined) {
    if (isHexColor(input.fill)) {
      fill = input.fill.trim();
    } else {
      warnings.push(issue(`${path}.fill`, 'Invalid fill color; using no fill.'));
    }
  }
  const dash = typeof input.dash === 'string' && DASH_STYLES.has(input.dash as DashStyle) ? (input.dash as DashStyle) : defaults.dash;
  if (dash !== input.dash && input.dash !== undefined) {
    warnings.push(issue(`${path}.dash`, 'Invalid dash style; using solid.'));
  }
  const arrowHead = input.arrowHead === 'both' ? 'both' : 'end';
  if (!ARROW_HEADS.has(arrowHead)) {
    warnings.push(issue(`${path}.arrowHead`, 'Invalid arrow head style; using end.'));
  }
  return {
    stroke,
    strokeWidth: finiteNumber(input.strokeWidth) ? clamp(input.strokeWidth, 0.25, 50) : defaults.strokeWidth,
    opacity: finiteNumber(input.opacity) ? clamp(input.opacity, 0, 1) : defaults.opacity,
    fill,
    fillOpacity: finiteNumber(input.fillOpacity) ? clamp(input.fillOpacity, 0, 1) : defaults.fillOpacity,
    dash,
    fontSize: finiteNumber(input.fontSize) ? clamp(input.fontSize, 5, 160) : defaults.fontSize,
    textColor,
    arrowHead: arrowHead as 'end' | 'both',
    cornerRadius: finiteNumber(input.cornerRadius) ? clamp(input.cornerRadius, 0, 64) : defaults.cornerRadius,
  };
}

function validateAnchor(input: unknown, path: string, errors: ValidationIssue[], warnings: ValidationIssue[]): Anchor | undefined {
  if (!isRecord(input)) {
    errors.push(issue(path, 'Missing anchor.'));
    return undefined;
  }
  if (!finiteNumber(input.line) || !Number.isInteger(input.line) || input.line < 1) {
    errors.push(issue(`${path}.line`, 'Anchor line must be a positive integer.'));
    return undefined;
  }
  const line = input.line;
  const endLineRaw = finiteNumber(input.endLine) && Number.isInteger(input.endLine) ? input.endLine : line;
  const endLine = Math.max(line, endLineRaw);
  if (endLine > line && endLineRaw < line) {
    warnings.push(issue(`${path}.endLine`, 'End line was before start line; clamped.'));
  }
  const column = finiteNumber(input.column) ? Math.max(0, Math.floor(input.column)) : 0;
  const endColumn = finiteNumber(input.endColumn) ? Math.max(0, Math.floor(input.endColumn)) : column;
  const orphaned = input.orphaned === true;
  let orphanReason: Anchor['orphanReason'];
  if (orphaned && (input.orphanReason === 'unmatched' || input.orphanReason === 'invalid' || input.orphanReason === 'deleted')) {
    orphanReason = input.orphanReason;
  } else if (orphaned) {
    orphanReason = 'unmatched';
  }
  return {
    line,
    column,
    endLine,
    endColumn,
    lineText: safeString(input.lineText, 500),
    contextBefore: normalizeContext(input.contextBefore),
    contextAfter: normalizeContext(input.contextAfter),
    blockText: safeString(input.blockText, 2000),
    orphaned,
    orphanReason,
    confidence: finiteNumber(input.confidence) ? clamp(input.confidence, 0, 1) : 1,
    fullLine: typeof input.fullLine === 'boolean' ? input.fullLine : undefined,
    span: finiteNumber(input.span)
      ? Math.max(0, Math.floor(input.span))
      : Math.max(0, endLine - line),
  };
}

function validatePoints(input: unknown, kind: ShapeKind, path: string, errors: ValidationIssue[], limits: ValidationLimits): Point[] | undefined {
  if (kind !== 'pencil' && kind !== 'line' && kind !== 'arrow') return undefined;
  if (!Array.isArray(input)) {
    errors.push(issue(path, 'Shape points are missing.'));
    return undefined;
  }
  if (input.length < 2) {
    errors.push(issue(path, 'Shape needs at least two points.'));
    return undefined;
  }
  if (input.length > limits.maxPoints) {
    errors.push(issue(path, `Shape has too many points (${input.length}); maximum is ${limits.maxPoints}.`));
    return undefined;
  }
  const points: Point[] = [];
  for (const point of input) {
    if (!isRecord(point) || !finiteNumber(point.x) || !finiteNumber(point.y)) {
      errors.push(issue(path, 'Shape contains an invalid point.'));
      return undefined;
    }
    points.push({ x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) });
  }
  if (kind !== 'pencil' && points.length !== 2) {
    return [points[0] as Point, points[points.length - 1] as Point];
  }
  return points;
}

function validateAnnotation(
  input: unknown,
  index: number,
  errors: ValidationIssue[],
  warnings: ValidationIssue[],
  limits: ValidationLimits,
): Annotation | undefined {
  const path = `annotations[${index}]`;
  if (!isRecord(input)) {
    errors.push(issue(path, 'Annotation must be an object.'));
    return undefined;
  }
  const id = sanitizeAnnotationId(input.id);
  if (!id) {
    errors.push(issue(`${path}.id`, 'Annotation id is missing or invalid.'));
    return undefined;
  }
  if (typeof input.kind !== 'string' || !isShapeKind(input.kind) || !(SHAPE_KINDS as readonly string[]).includes(input.kind)) {
    errors.push(issue(`${path}.kind`, 'Unknown annotation kind.'));
    return undefined;
  }
  const kind = input.kind;
  const anchor = validateAnchor(input.anchor, `${path}.anchor`, errors, warnings);
  if (!anchor) return undefined;
  const style = validateStyle(input.style, `${path}.style`, errors, warnings);
  if (!style) return undefined;

  const x = finiteNumber(input.x) ? clamp(input.x, -256, 100_000) : 0;
  const y = finiteNumber(input.y) ? clamp(input.y, -100_000, 100_000) : 0;
  const width = finiteNumber(input.width) ? clamp(input.width, 0.05, 100_000) : 1;
  const height = finiteNumber(input.height) ? clamp(input.height, 0.05, 100_000) : 1;
  const text = typeof input.text === 'string' ? input.text.slice(0, limits.maxTextLength) : undefined;
  const points = validatePoints(input.points, kind, `${path}.points`, errors, limits);
  if ((kind === 'pencil' || kind === 'line' || kind === 'arrow') && !points) return undefined;

  let assetPath: string | undefined;
  let assetMime: string | undefined;
  let assetAspect: number | undefined;
  if (kind === 'image') {
    assetPath = sanitizeAssetPath(input.assetPath, limits.maxAssetPathLength);
    if (!assetPath) {
      errors.push(issue(`${path}.assetPath`, 'Image annotation is missing a valid asset path.'));
      return undefined;
    }
    if (typeof input.assetMime === 'string' && ALLOWED_ASSET_MIMES.has(input.assetMime)) {
      assetMime = input.assetMime;
    }
    if (finiteNumber(input.assetAspect) && input.assetAspect > 0) {
      assetAspect = clamp(input.assetAspect, 0.01, 100);
    }
  }

  const createdAt = typeof input.createdAt === 'string' && input.createdAt.length <= 40 ? input.createdAt : nowIso();
  const updatedAt = typeof input.updatedAt === 'string' && input.updatedAt.length <= 40 ? input.updatedAt : createdAt;

  return {
    id,
    kind,
    anchor,
    x,
    y,
    width,
    height,
    points,
    text,
    assetPath,
    assetMime,
    assetAspect,
    style,
    createdAt,
    updatedAt,
  };
}

export function validateAnnotationPayload(input: unknown, limits: ValidationLimits = DEFAULT_LIMITS): ValidationResult<Annotation[]> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  if (!Array.isArray(input)) {
    return { ok: false, errors: [issue('annotations', 'Expected an array of annotations.')], warnings };
  }
  if (input.length > limits.maxAnnotations) {
    return {
      ok: false,
      errors: [issue('annotations', `Too many annotations (${input.length}); maximum is ${limits.maxAnnotations}.`)],
      warnings,
    };
  }
  const annotations: Annotation[] = [];
  const ids = new Set<string>();
  input.forEach((entry, index) => {
    const annotation = validateAnnotation(entry, index, errors, warnings, limits);
    if (!annotation) return;
    if (ids.has(annotation.id)) {
      errors.push(issue(`annotations[${index}].id`, `Duplicate annotation id "${annotation.id}".`));
      return;
    }
    ids.add(annotation.id);
    annotations.push(annotation);
  });
  return { ok: errors.length === 0, value: annotations, errors, warnings };
}

export function validateFileAnnotationData(
  input: unknown,
  expectedPath?: string,
  limits: ValidationLimits = DEFAULT_LIMITS,
): ValidationResult<FileAnnotationData> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: [issue('$', 'Annotation file must contain a JSON object.')], warnings };
  }
  const version = input.schemaVersion;
  if (!finiteNumber(version)) {
    errors.push(issue('schemaVersion', 'Missing schema version.'));
    return { ok: false, errors, warnings };
  }
  if (version > SCHEMA_VERSION) {
    errors.push(issue('schemaVersion', `This file was created by a newer version of Descript (schema ${version}).`));
    return { ok: false, errors, warnings };
  }
  if (version < 1) {
    errors.push(issue('schemaVersion', `Unsupported schema version ${version}.`));
    return { ok: false, errors, warnings };
  }
  if (!isRecord(input.document)) {
    errors.push(issue('document', 'Missing document information.'));
  }
  const documentRaw = isRecord(input.document) ? input.document : {};
  const docPath = safeString(documentRaw.path, 2000);
  if (!docPath) {
    errors.push(issue('document.path', 'Missing workspace-relative document path.'));
  } else if (expectedPath && docPath.replace(/\\/g, '/') !== expectedPath) {
    warnings.push(issue('document.path', `Stored path "${docPath}" does not match expected "${expectedPath}".`));
  }
  if (typeof documentRaw.languageId !== 'string') {
    warnings.push(issue('document.languageId', 'Missing language id.'));
  }
  const document: DocumentInfo = {
    path: docPath,
    languageId: optionalString(documentRaw.languageId, 80) ?? '',
  };
  const annotationsResult = validateAnnotationPayload(input.annotations, limits);
  errors.push(...annotationsResult.errors);
  warnings.push(...annotationsResult.warnings);
  if (!annotationsResult.value) {
    return { ok: false, errors, warnings };
  }
  const data: FileAnnotationData = {
    schemaVersion: SCHEMA_VERSION,
    generator: optionalString(input.generator, 80),
    document,
    annotations: annotationsResult.value,
    updatedAt: typeof input.updatedAt === 'string' && input.updatedAt.length <= 40 ? input.updatedAt : nowIso(),
  };
  return { ok: errors.length === 0, value: data, errors, warnings };
}

export function validateManifest(input: unknown): ValidationResult<Manifest> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, errors: [issue('$', 'Manifest must be an object.')], warnings };
  }
  if (input.schemaVersion !== 1) {
    errors.push(issue('schemaVersion', 'Unsupported manifest schema version.'));
    return { ok: false, errors, warnings };
  }
  const files: ManifestFileEntry[] = [];
  if (Array.isArray(input.files)) {
    for (const entry of input.files) {
      if (!isRecord(entry)) continue;
      const filePath = safeString(entry.path, 2000);
      if (!filePath) continue;
      files.push({
        path: filePath,
        annotationCount: finiteNumber(entry.annotationCount) ? Math.max(0, Math.floor(entry.annotationCount)) : 0,
        orphanedCount: finiteNumber(entry.orphanedCount) ? Math.max(0, Math.floor(entry.orphanedCount)) : 0,
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt.slice(0, 40) : '',
      });
    }
  }
  return {
    ok: true,
    value: {
      schemaVersion: 1,
      generator: 'descript',
      updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt.slice(0, 40) : nowIso(),
      files,
    },
    errors,
    warnings,
  };
}

export function formatValidationIssues(issues: readonly ValidationIssue[], limit = 4): string {
  if (issues.length === 0) return '';
  const shown = issues.slice(0, limit).map((entry) => `${entry.path}: ${entry.message}`);
  const extra = issues.length > limit ? ` (+${issues.length - limit} more)` : '';
  return `${shown.join('; ')}${extra}`;
}
