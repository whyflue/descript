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
