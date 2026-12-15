/**
 * Shared annotation model.
 *
 * Important: this file must stay free of `vscode` and Node imports so it can
 * run inside the extension host, the webview, and unit tests.
 *
 * Coordinate system
 * -----------------
 * An annotation is anchored to a document line. Its geometry is expressed in
 * editor cells, not pixels:
 *
 *   x      horizontal offset in character columns from the line's text origin
 *   y      vertical offset in line-heights from the top of the anchor line
 *   width  width in character columns
 *   height height in line-heights
 *
 * This means annotations scale with the editor font (and zoom) and, crucially,
 * move with the code when the document scrolls or lines are inserted.
 */

export const SCHEMA_VERSION = 1;
export const MANIFEST_SCHEMA_VERSION = 1;
export const STORAGE_DIRECTORY = '.descript';
export const ASSETS_DIRECTORY = 'assets';
export const FILES_DIRECTORY = 'files';
export const FILE_SUFFIX = '.descript.json';
export const MAX_ANNOTATIONS_PER_FILE = 5000;
export const MAX_TEXT_LENGTH = 20_000;
export const MAX_POINTS = 4000;
export const MAX_ASSET_BYTES = 50 * 1024 * 1024;

export type ShapeKind =
  | 'pencil'
  | 'line'
  | 'arrow'
  | 'rectangle'
  | 'ellipse'
  | 'text'
  | 'note'
  | 'image';

export type DashStyle = 'solid' | 'dashed' | 'dotted';
export type ArrowHead = 'end' | 'both';
export type ToolId = 'select' | ShapeKind | 'eraser';

export interface Point {
  /** 0..1 within the annotation's bounding box. */
  x: number;
  /** 0..1 within the annotation's bounding box. */
  y: number;
}

export interface Anchor {
  /** 1-based line number. */
  line: number;
  /** 0-based column. */
  column: number;
  /** 1-based end line number, inclusive. */
  endLine: number;
  /** 0-based end column. */
  endColumn: number;
  /** Whitespace-normalized text of the anchor line at capture time. */
  lineText: string;
  /** Up to two normalized lines before the range. */
  contextBefore: string[];
  /** Up to two normalized lines after the range. */
  contextAfter: string[];
  /** Whitespace-normalized text of the whole anchored range, capped. */
  blockText: string;
  /** True when the code under the annotation could not be found reliably. */
  orphaned: boolean;
  /** Why the anchor was orphaned. */
  orphanReason?: 'unmatched' | 'invalid' | 'deleted';
  /** 0..1 confidence from the last resolution. */
  confidence: number;
  /** True when the anchor covers whole lines (column 0 through end of line). */
  fullLine?: boolean;
  /**
   * The number of additional lines covered by the anchor at capture time.
   * Kept separately from endLine so an orphaned anchor can recover its full
   * range if deleted code is restored (for example, by undo).
   */
  span?: number;
}

export interface AnnotationStyle {
  /** #rgb or #rrggbb */
  stroke: string;
  /** Design pixels (scaled with the editor font). */
  strokeWidth: number;
  opacity: number;
  /** #rgb, #rrggbb, or null for no fill. */
  fill: string | null;
  fillOpacity: number;
  dash: DashStyle;
  /** Design pixels (scaled with the editor font). */
  fontSize: number;
  textColor: string;
  arrowHead: ArrowHead;
  cornerRadius: number;
}

export interface Annotation {
  id: string;
  kind: ShapeKind;
  anchor: Anchor;
  /** Horizontal offset in columns from the anchor line's text origin. */
  x: number;
  /** Vertical offset in line-heights from the anchor line's top. */
  y: number;
  /** Bounding box width in columns. */
  width: number;
  /** Bounding box height in line-heights. */
  height: number;
  /** Normalized points (pencil / line / arrow). */
  points?: Point[];
  text?: string;
  /** Path relative to the storage directory, e.g. `assets/ab12-shot.png`. */
  assetPath?: string;
  assetMime?: string;
  /** Natural image aspect ratio (width / height), used before the image loads. */
  assetAspect?: number;
  style: AnnotationStyle;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentInfo {
  /** Workspace-relative POSIX path. */
  path: string;
  languageId: string;
}

export interface FileAnnotationData {
  schemaVersion: number;
  generator?: string;
  document: DocumentInfo;
  annotations: Annotation[];
  updatedAt: string;
}

export interface ManifestFileEntry {
  path: string;
  annotationCount: number;
  orphanedCount: number;
  updatedAt: string;
}

export interface Manifest {
  schemaVersion: number;
  generator: string;
  updatedAt: string;
  files: ManifestFileEntry[];
}

export const DEFAULT_STYLE: AnnotationStyle = {
  stroke: '#3B82F6',
  strokeWidth: 2,
  opacity: 1,
  fill: null,
  fillOpacity: 0.14,
  dash: 'solid',
  fontSize: 15,
  textColor: '#E6EDF3',
  arrowHead: 'end',
  cornerRadius: 5,
};

export const SHAPE_KINDS: readonly ShapeKind[] = [
  'pencil',
  'line',
  'arrow',
  'rectangle',
  'ellipse',
  'text',
  'note',
  'image',
];

export const TOOL_IDS: readonly ToolId[] = ['select', ...SHAPE_KINDS, 'eraser'];

export const PALETTE = [
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#EF4444',
  '#F97316',
  '#EAB308',
  '#22C55E',
  '#14B8A6',
  '#E6EDF3',
  '#94A3B8',
] as const;

export const NOTE_FILL = '#FEF3C7';
export const NOTE_TEXT = '#422006';
export const NOTE_BORDER = '#D97706';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function stripHash(color: string): string {
  return color.trim().replace(/^#/, '');
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

export function normalizeHexColor(value: string, fallback: string): string {
  if (!isHexColor(value)) return fallback;
  const raw = stripHash(value).toLowerCase();
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  return `#${raw.toUpperCase()}`;
}

export function hexToRgba(color: string | null, alpha: number): string {
  if (!color) return 'transparent';
  const raw = stripHash(color);
  const a = clamp01(alpha);
  if (raw.length === 3) {
    const r = parseInt(`${raw[0]}${raw[0]}`, 16);
    const g = parseInt(`${raw[1]}${raw[1]}`, 16);
    const b = parseInt(`${raw[2]}${raw[2]}`, 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const r = parseInt(raw.slice(0, 2), 16);
  const g = parseInt(raw.slice(2, 4), 16);
  const b = parseInt(raw.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function newId(): string {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function') {
    return cryptoObject.randomUUID();
  }
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createDefaultStyle(overrides: Partial<AnnotationStyle> = {}): AnnotationStyle {
  return {
    ...DEFAULT_STYLE,
    textColor: DEFAULT_STYLE.textColor,
    ...overrides,
  };
}

export function createEmptyAnchor(line = 1, column = 0, endLine = line, endColumn = column): Anchor {
  return {
    line,
    column,
    endLine,
    endColumn,
    lineText: '',
    contextBefore: [],
    contextAfter: [],
    blockText: '',
    orphaned: false,
    confidence: 1,
    fullLine: true,
    span: Math.max(0, endLine - line),
  };
}

export function shapeLabel(kind: ShapeKind): string {
  switch (kind) {
    case 'pencil':
      return 'Freehand';
    case 'line':
      return 'Line';
    case 'arrow':
      return 'Arrow';
    case 'rectangle':
      return 'Rectangle';
    case 'ellipse':
      return 'Ellipse';
    case 'text':
      return 'Text';
    case 'note':
      return 'Sticky note';
    case 'image':
      return 'Image';
    default:
      return 'Annotation';
  }
}

export function annotationLabel(annotation: Annotation): string {
  const text = annotation.text?.replace(/\s+/g, ' ').trim();
  if (annotation.kind === 'image') return annotation.assetPath ? 'Image' : 'Image';
  if (text) return text.length > 64 ? `${text.slice(0, 61)}...` : text;
  return shapeLabel(annotation.kind);
}

export function annotationAnchorLabel(annotation: Annotation): string {
  const { anchor } = annotation;
  if (anchor.endLine > anchor.line) return `lines ${anchor.line}–${anchor.endLine}`;
  return `line ${anchor.line}`;
}

export function normalizeText(text: string, max = MAX_TEXT_LENGTH): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').slice(0, max);
}

export function sortAnnotations(annotations: Annotation[]): Annotation[] {
  return [...annotations].sort((a, b) => {
    if (a.anchor.line !== b.anchor.line) return a.anchor.line - b.anchor.line;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function cloneAnnotation(annotation: Annotation): Annotation {
  return JSON.parse(JSON.stringify(annotation)) as Annotation;
}

/**
 * Returns a shallow structural equality check ignoring updatedAt. Used to avoid
 * marking an editor dirty when nothing actually changed.
 */
export function sameAnnotations(a: readonly Annotation[], b: readonly Annotation[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (!left || !right || left.id !== right.id || left.updatedAt !== right.updatedAt) return false;
  }
  return true;
}

export function isShapeKind(value: unknown): value is ShapeKind {
  return typeof value === 'string' && (SHAPE_KINDS as readonly string[]).includes(value);
}

export function isToolId(value: unknown): value is ToolId {
  return typeof value === 'string' && (TOOL_IDS as readonly string[]).includes(value);
}
