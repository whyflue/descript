import { viewportPointToUnits, type AnchorOrigin, type EditorMetrics } from '../../core/geometry';
import {
  MAX_POINTS_PER_STROKE,
  type StrokePoint,
  type StrokeStyle,
} from '../../models/Annotation';
import type { MonacoEditorHost } from '../editor/monacoEditor';
import type { PendingStroke } from './overlay';

export interface DrawingGeometry {
  getMetrics(): EditorMetrics;
  getAnchorOrigin(line: number): AnchorOrigin | null;
  getSvgRect(): DOMRect;
}

export interface CompletedStroke {
  anchorLine: number;
  anchorColumn: number;
  points: StrokePoint[];
  style: StrokeStyle;
}

export interface FreehandCallbacks {
  getStyle: () => StrokeStyle;
  onLiveStroke: (stroke: PendingStroke | null) => void;
  onAnchorChange?: (line: number | null) => void;
  onComplete: (stroke: CompletedStroke) => void;
  onCancel?: () => void;
}

interface ActiveGesture {
  pointerId: number;
  anchorLine: number;
  anchorColumn: number;
  points: StrokePoint[];
  style: StrokeStyle;
}

/**
 * Captures pointer input on the overlay while drawing mode is enabled.
 *
 * The gesture is anchored to the document line under the initial pointerdown:
 * the anchor line decides where the stroke lives, while every point is stored
 * relative to that line's text origin in font-relative units. A stroke may
 * therefore travel far below or above its starting line while still moving
 * with that starting line when the editor scrolls.
 */
export class FreehandController {
  private readonly svg: SVGSVGElement;
  private readonly host: MonacoEditorHost;
  private readonly geometry: DrawingGeometry;
  private readonly callbacks: FreehandCallbacks;
  private enabled = false;
  private active: ActiveGesture | null = null;

  constructor(
    svg: SVGSVGElement,
    host: MonacoEditorHost,
    geometry: DrawingGeometry,
    callbacks: FreehandCallbacks,
  ) {
    this.svg = svg;
    this.host = host;
    this.geometry = geometry;
    this.callbacks = callbacks;

    this.svg.addEventListener('pointerdown', this.handlePointerDown);
    this.svg.addEventListener('pointermove', this.handlePointerMove);
    this.svg.addEventListener('pointerup', this.handlePointerUp);
    this.svg.addEventListener('pointercancel', this.handlePointerCancel);
    this.svg.addEventListener('lostpointercapture', this.handleLostPointerCapture);
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.svg.classList.toggle('is-drawing', enabled);
    if (!enabled) this.cancelActive();
  }

  cancelActive(): void {
    const active = this.active;
    if (!active) return;
    // Clear the active gesture before releasing capture so a synchronously
    // dispatched lostpointercapture event does not re-enter cancellation.
    this.active = null;
    this.releaseCapture(active.pointerId);
    this.callbacks.onLiveStroke(null);
    this.callbacks.onAnchorChange?.(null);
    this.callbacks.onCancel?.();
  }

  dispose(): void {
    this.cancelActive();
    this.svg.removeEventListener('pointerdown', this.handlePointerDown);
    this.svg.removeEventListener('pointermove', this.handlePointerMove);
    this.svg.removeEventListener('pointerup', this.handlePointerUp);
    this.svg.removeEventListener('pointercancel', this.handlePointerCancel);
    this.svg.removeEventListener('lostpointercapture', this.handleLostPointerCapture);
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!this.enabled || this.active) return;
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();

    const location = this.host.locateLineAtClientPoint(event.clientX, event.clientY);
    if (!location) return;
    const point = this.clientPointToUnits(event.clientX, event.clientY, location.line);
    if (!point) return;

    const style = this.callbacks.getStyle();
    this.active = {
      pointerId: event.pointerId,
      anchorLine: location.line,
      anchorColumn: location.column,
      points: [point],
      style: { color: style.color, strokeWidth: style.strokeWidth },
    };
    try {
      this.svg.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; drawing still works inside the SVG.
    }
    this.callbacks.onAnchorChange?.(location.line);
    this.emitLiveStroke();
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    event.preventDefault();
    const point = this.clientPointToUnits(event.clientX, event.clientY, active.anchorLine);
    if (!point) return;
    if (this.appendPoint(active, point)) this.emitLiveStroke();
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    event.preventDefault();
    event.stopPropagation();

    const point = this.clientPointToUnits(event.clientX, event.clientY, active.anchorLine);
    if (point) this.appendPoint(active, point);

    this.active = null;
    this.releaseCapture(active.pointerId);
    this.callbacks.onLiveStroke(null);
    this.callbacks.onAnchorChange?.(null);
    this.callbacks.onComplete({
      anchorLine: active.anchorLine,
      anchorColumn: active.anchorColumn,
      points: active.points.slice(),
      style: { ...active.style },
    });
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    this.cancelActive();
  };

  private readonly handleLostPointerCapture = (event: PointerEvent): void => {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    this.cancelActive();
  };

  private appendPoint(active: ActiveGesture, point: StrokePoint): boolean {
    if (active.points.length >= MAX_POINTS_PER_STROKE) return false;
    const previous = active.points[active.points.length - 1];
    if (previous && previous.x === point.x && previous.y === point.y) return false;
    active.points.push(point);
    return true;
  }

  private clientPointToUnits(clientX: number, clientY: number, anchorLine: number): StrokePoint | null {
    const origin = this.geometry.getAnchorOrigin(anchorLine);
    if (!origin) return null;
    const metrics = this.geometry.getMetrics();
    const rect = this.geometry.getSvgRect();
    return viewportPointToUnits(
      { x: clientX - rect.left, y: clientY - rect.top },
      origin,
      metrics,
    );
  }

  private emitLiveStroke(): void {
    const active = this.active;
    if (!active) return;
    this.callbacks.onLiveStroke({
      id: 'live',
      anchorLine: active.anchorLine,
      points: active.points,
      style: active.style,
    });
  }

  private releaseCapture(pointerId: number): void {
    try {
      if (this.svg.hasPointerCapture(pointerId)) this.svg.releasePointerCapture(pointerId);
    } catch {
      // Ignore: capture may already be released by the browser.
    }
  }
}
