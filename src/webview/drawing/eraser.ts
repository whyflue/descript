import {
  ERASER_RADIUS,
  eraserTouchesStroke,
  strokeToViewportPoints,
  type AnchorOrigin,
  type EditorMetrics,
  type ScreenPoint,
} from '../../core/geometry';
import type { StrokePoint } from '../../models/Annotation';

export interface EraseTarget {
  id: string;
  anchorLine: number;
  points: readonly StrokePoint[];
  strokeWidth: number;
}

export interface EraserGeometry {
  getMetrics(): EditorMetrics;
  getAnchorOrigin(line: number): AnchorOrigin | null;
  getSvgRect(): DOMRect;
}

export interface EraserCallbacks {
  /** Visible annotations the eraser can hit. */
  getTargets: () => readonly EraseTarget[];
  /** IDs currently touched by the active eraser gesture (optimistic preview). */
  onPreview?: (ids: ReadonlySet<string>) => void;
  /** IDs erased by a finished gesture; each whole stroke should be deleted. */
  onComplete: (ids: string[]) => void;
}

interface ActiveErase {
  pointerId: number;
  last: ScreenPoint;
  erased: Set<string>;
}

/**
 * Captures pointer input for the eraser tool. Every pointer segment (including
 * a simple click) is tested against all visible strokes in viewport space; a
 * stroke touched anywhere is collected and deleted as a whole on release.
 */
export class EraserController {
  private readonly svg: SVGSVGElement;
  private readonly geometry: EraserGeometry;
  private readonly callbacks: EraserCallbacks;
  private enabled = false;
  private active: ActiveErase | null = null;

  constructor(svg: SVGSVGElement, geometry: EraserGeometry, callbacks: EraserCallbacks) {
    this.svg = svg;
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
    if (!enabled) this.cancelActive();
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

    const point = this.clientPoint(event);
    if (!point) return;
    const active: ActiveErase = { pointerId: event.pointerId, last: point, erased: new Set() };
    this.active = active;
    try {
      this.svg.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; erasing still works inside the SVG.
    }
    this.applyHits(this.hitTest(point, point, active.erased), active);
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    event.preventDefault();
    const point = this.clientPoint(event);
    if (!point) return;
    const hits = this.hitTest(active.last, point, active.erased);
    active.last = point;
    this.applyHits(hits, active);
  };

  private readonly handlePointerUp = (event: PointerEvent): void => {
    const active = this.active;
    if (!active || event.pointerId !== active.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const point = this.clientPoint(event);
    if (point) {
      const hits = this.hitTest(active.last, point, active.erased);
      active.last = point;
      this.applyHits(hits, active);
    }
    this.finishActive();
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

  private applyHits(hits: readonly string[], active: ActiveErase): void {
    if (hits.length === 0) return;
    for (const id of hits) active.erased.add(id);
    this.callbacks.onPreview?.(new Set(active.erased));
  }

  private hitTest(from: ScreenPoint, to: ScreenPoint, alreadyErased: ReadonlySet<string>): string[] {
    const targets = this.callbacks.getTargets();
    if (targets.length === 0) return [];
    const metrics = this.geometry.getMetrics();
    const hits: string[] = [];
    for (const target of targets) {
      if (alreadyErased.has(target.id)) continue;
      const origin = this.geometry.getAnchorOrigin(target.anchorLine);
      if (!origin) continue;
      const viewportPoints = strokeToViewportPoints(target.points, origin, metrics);
      if (eraserTouchesStroke(viewportPoints, target.strokeWidth, from, to, ERASER_RADIUS)) {
        hits.push(target.id);
      }
    }
    return hits;
  }

  private clientPoint(event: PointerEvent): ScreenPoint | null {
    const rect = this.geometry.getSvgRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private finishActive(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    this.releaseCapture(active.pointerId);
    const ids = [...active.erased];
    if (ids.length > 0) this.callbacks.onComplete(ids);
    else this.callbacks.onPreview?.(new Set());
  }

  private cancelActive(): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    this.releaseCapture(active.pointerId);
    this.callbacks.onPreview?.(new Set());
  }

  private releaseCapture(pointerId: number): void {
    try {
      if (this.svg.hasPointerCapture(pointerId)) this.svg.releasePointerCapture(pointerId);
    } catch {
      // Ignore: capture may already be released by the browser.
    }
  }
}
