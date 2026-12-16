/**
 * Core Descript data model.
 *
 * This module is intentionally free of VS Code, Node and DOM imports so it can
 * be used by the extension host, the webview and unit tests.
 *
 * Geometry
 * --------
 * Freehand points are stored relative to the text origin of the anchor line,
 * in editor-relative units:
 *
 *   x  horizontal offset in character cells from the start of the anchor line
 *   y  vertical offset in line heights from the top of the anchor line
 *
 * Because of that, a stroke follows its anchor line when the editor scrolls,
 * and it scales with the editor font/line height instead of being frozen at
 * absolute screen pixels.
 */

export const SCHEMA_VERSION = 1;
export const GENERATOR = 'descript/0.2.0';
export const STORAGE_DIRECTORY = '.descript';
export const ANNOTATIONS_DIRECTORY = 'annotations';
export const ANNOTATION_FILE_SUFFIX = '.json';

export const MAX_ANNOTATIONS_PER_FILE = 2000;
export const MAX_POINTS_PER_STROKE = 6000;
export const MAX_LINE_TEXT_LENGTH = 2000;
export const MAX_CONTEXT_LINE_LENGTH = 500;
export const MAX_ABS_COORDINATE = 100_000;
export const MIN_STROKE_WIDTH = 0.5;
export const MAX_STROKE_WIDTH = 32;
export const DEFAULT_STROKE_COLOR = '#F97316';
export const DEFAULT_STROKE_WIDTH = 3;
export const POINT_PRECISION = 4;

export type OrphanReason = 'deleted' | 'changed' | 'unmatched';

/**
 * A single-line anchor. `line` and `column` describe the resolved position
 * (1-based line, 0-based column) while `lineText`, `fingerprint` and the
 * context lines preserve what the document looked like when the anchor was
 * captured. The extra metadata lets later resolvers move the anchor through
 * edits or recover it after an undo without ever matching unrelated code
 * silently.
 */
export interface LineAnchor {
  /** 1-based current/resolved line number. */
  line: number;
  /** 0-based column where the gesture started or the anchor is attached. */
  column: number;
  /** Whitespace-normalized text of the anchor line at capture time. */
  lineText: string;
  /** Stable hash of `lineText` (FNV-1a, hex). */
  fingerprint: string;
  /** Up to two normalized lines before the anchor line. */
  contextBefore: string[];
  /** Up to two normalized lines after the anchor line. */
  contextAfter: string[];
  /** 1-based original line number when the anchor was captured. */
  originalLine: number;
  /** True when the anchored code could not be found reliably. */
  orphaned: boolean;
  orphanReason?: OrphanReason;
  /** 0..1 confidence of the last resolution. */
  confidence: number;
}

/** A freehand point in editor-relative units (see module comment). */
export interface StrokePoint {
  /** Horizontal offset from the anchor line's text origin, in character cells. */
  x: number;
  /** Vertical offset from the anchor line's top, in line heights. */
  y: number;
}

export interface StrokeStyle {
  /** #rgb or #rrggbb. */
  color: string;
  /** Stroke width in CSS pixels. */
  strokeWidth: number;
}

/** Discriminated union so future annotation kinds can be added safely. */
export interface FreehandAnnotation {
  id: string;
  type: 'freehand';
  anchor: LineAnchor;
  points: StrokePoint[];
  style: StrokeStyle;
  createdAt: string;
  updatedAt: string;
}

export type Annotation = FreehandAnnotation;

export interface AnnotationDocumentInfo {
  /** Workspace-relative POSIX path of the source file. */
  path: string;
}

/** On-disk JSON document: `.descript/annotations/<encoded path>.json`. */
export interface AnnotationDocument {
  schemaVersion: number;
  generator?: string;
  document: AnnotationDocumentInfo;
  annotations: Annotation[];
  updatedAt: string;
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

export function normalizeHexColor(value: string, fallback: string): string {
  if (!isHexColor(value)) return fallback;
  const raw = value.trim().replace(/^#/, '').toLowerCase();
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  return `#${raw.toUpperCase()}`;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function roundCoordinate(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** POINT_PRECISION;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function normalizeStrokeStyle(style: StrokeStyle): StrokeStyle {
  return {
    color: normalizeHexColor(style.color, DEFAULT_STROKE_COLOR),
    strokeWidth: Math.round(clamp(style.strokeWidth, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH) * 100) / 100,
  };
}

export function createId(prefix = 'a'): string {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return cryptoObject.randomUUID();
  }
  const random = Math.random().toString(36).slice(2, 12);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}
