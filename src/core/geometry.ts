/**
 * Pure drawing geometry shared by the overlay and tests.
 *
 * A point is stored in editor-relative units (character cells horizontally,
 * line heights vertically) relative to the text origin of its anchor line.
 * The overlay converts those units to viewport pixels using the anchor line's
 * current position and the current Monaco font metrics. Scrolling, resizing or
 * changing the font therefore never requires rewriting stored points.
 */

import { roundCoordinate, type StrokePoint } from '../models/Annotation';

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface AnchorOrigin {
  /** Viewport x (px) of the anchor line's text origin (column 1). */
  x: number;
  /** Viewport y (px) of the top of the anchor line. */
  y: number;
}

export interface EditorMetrics {
  /** Width of a character cell in CSS pixels. */
  charWidth: number;
  /** Height of a line in CSS pixels. */
  lineHeight: number;
}

/** Radius in CSS pixels of the circular eraser footprint. */
export const ERASER_RADIUS = 12;

export function viewportPointToUnits(
  viewportPoint: ScreenPoint,
  anchorOrigin: AnchorOrigin,
  metrics: EditorMetrics,
): StrokePoint {
  const charWidth = metrics.charWidth > 0 ? metrics.charWidth : 1;
  const lineHeight = metrics.lineHeight > 0 ? metrics.lineHeight : 1;
  return {
    x: roundCoordinate((viewportPoint.x - anchorOrigin.x) / charWidth),
    y: roundCoordinate((viewportPoint.y - anchorOrigin.y) / lineHeight),
  };
}

export function unitsToViewportPoint(
  point: StrokePoint,
  anchorOrigin: AnchorOrigin,
  metrics: EditorMetrics,
): ScreenPoint {
  const charWidth = metrics.charWidth > 0 ? metrics.charWidth : 1;
  const lineHeight = metrics.lineHeight > 0 ? metrics.lineHeight : 1;
  return {
    x: anchorOrigin.x + point.x * charWidth,
    y: anchorOrigin.y + point.y * lineHeight,
  };
}

export function strokeToViewportPoints(
  points: readonly StrokePoint[],
  anchorOrigin: AnchorOrigin,
  metrics: EditorMetrics,
): ScreenPoint[] {
  return points.map((point) => unitsToViewportPoint(point, anchorOrigin, metrics));
}

function format(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * Build a smooth SVG path through the points using quadratic curves between
 * segment midpoints (the standard smoothing approach that passes through the
 * first/last points and keeps live drawing cheap to recompute).
 */
export function buildSmoothPath(points: readonly ScreenPoint[]): string {
  if (points.length === 0) return '';
  const first = points[0] as ScreenPoint;
  if (points.length === 1) {
    // A click without movement is still a visible dot because of round caps.
    return `M ${format(first.x)} ${format(first.y)} L ${format(first.x + 0.01)} ${format(first.y)}`;
  }
  if (points.length === 2) {
    const second = points[1] as ScreenPoint;
    return `M ${format(first.x)} ${format(first.y)} L ${format(second.x)} ${format(second.y)}`;
  }

  let path = `M ${format(first.x)} ${format(first.y)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index] as ScreenPoint;
    const next = points[index + 1] as ScreenPoint;
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    path += ` Q ${format(current.x)} ${format(current.y)} ${format(midX)} ${format(midY)}`;
  }
  const last = points[points.length - 1] as ScreenPoint;
  path += ` L ${format(last.x)} ${format(last.y)}`;
  return path;
}

/** Convert stored units to viewport pixels and build the SVG path. */
export function pointsToSvgPath(
  points: readonly StrokePoint[],
  anchorOrigin: AnchorOrigin,
  metrics: EditorMetrics,
): string {
  return buildSmoothPath(strokeToViewportPoints(points, anchorOrigin, metrics));
}

function finitePoint(point: ScreenPoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** Squared distance from a point to a finite line segment (zero-length safe). */
export function pointToSegmentDistanceSquared(point: ScreenPoint, start: ScreenPoint, end: ScreenPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    const px = point.x - start.x;
    const py = point.y - start.y;
    return px * px + py * py;
  }
  const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
  const t = Math.max(0, Math.min(1, projection));
  const closestX = start.x + t * dx;
  const closestY = start.y + t * dy;
  const px = point.x - closestX;
  const py = point.y - closestY;
  return px * px + py * py;
}

function cross(origin: ScreenPoint, a: ScreenPoint, b: ScreenPoint): number {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}

function segmentsIntersect(aStart: ScreenPoint, aEnd: ScreenPoint, bStart: ScreenPoint, bEnd: ScreenPoint): boolean {
  const d1 = cross(bStart, bEnd, aStart);
  const d2 = cross(bStart, bEnd, aEnd);
  const d3 = cross(aStart, aEnd, bStart);
  const d4 = cross(aStart, aEnd, bEnd);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Squared distance between two line segments; zero when they touch or cross. */
export function segmentToSegmentDistanceSquared(
  aStart: ScreenPoint,
  aEnd: ScreenPoint,
  bStart: ScreenPoint,
  bEnd: ScreenPoint,
): number {
  if (segmentsIntersect(aStart, aEnd, bStart, bEnd)) return 0;
  return Math.min(
    pointToSegmentDistanceSquared(aStart, bStart, bEnd),
    pointToSegmentDistanceSquared(aEnd, bStart, bEnd),
    pointToSegmentDistanceSquared(bStart, aStart, aEnd),
    pointToSegmentDistanceSquared(bEnd, aStart, aEnd),
  );
}

/**
 * Hit-test an eraser gesture (a segment from `eraserFrom` to `eraserTo`, or a
 * single point when both are equal) against a stroke polyline. The eraser
 * footprint and half of the stroke width count as contact, so touching any part
 * of a stroke marks the whole stroke for deletion.
 */
export function eraserTouchesStroke(
  points: readonly ScreenPoint[],
  strokeWidth: number,
  eraserFrom: ScreenPoint,
  eraserTo: ScreenPoint,
  eraserRadius = ERASER_RADIUS,
): boolean {
  if (points.length === 0 || !finitePoint(eraserFrom) || !finitePoint(eraserTo)) return false;
  if (!Number.isFinite(strokeWidth) || !Number.isFinite(eraserRadius)) return false;
  const threshold = Math.max(0, eraserRadius) + Math.max(0, strokeWidth) / 2;
  const limit = threshold * threshold + 1e-9;
  const first = points[0] as ScreenPoint;
  if (!finitePoint(first)) return false;
  if (points.length === 1) {
    return pointToSegmentDistanceSquared(first, eraserFrom, eraserTo) <= limit;
  }
  let previous = first;
  for (let index = 1; index < points.length; index += 1) {
    const current = points[index] as ScreenPoint;
    if (!finitePoint(current)) return false;
    if (segmentToSegmentDistanceSquared(previous, current, eraserFrom, eraserTo) <= limit) return true;
    previous = current;
  }
  return false;
}
