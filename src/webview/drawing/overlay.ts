import { pointsToSvgPath, type AnchorOrigin, type EditorMetrics } from '../../core/geometry';
import { DEFAULT_STROKE_COLOR, type Annotation, type StrokePoint, type StrokeStyle } from '../../models/Annotation';
import type { MonacoEditorHost } from '../editor/monacoEditor';

export interface PendingStroke {
  id: string;
  anchorLine: number;
  points: StrokePoint[];
  style: StrokeStyle;
}

export interface OverlayCallbacks {
  getAnnotations: () => readonly Annotation[];
  getPendingStrokes: () => readonly PendingStroke[];
  onOrphanedCountChanged?: (count: number) => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Draws all annotations on a transparent SVG layer that sits above Monaco.
 * Every frame recomputes points from anchor line geometry and current font
 * metrics, so strokes stay attached when scrolling, resizing, editing or
 * changing font size/line height. Orphaned annotations are kept in storage but
 * intentionally not drawn at an arbitrary location.
 */
export class DrawingOverlay {
  private readonly svg: SVGSVGElement;
  private readonly host: MonacoEditorHost;
  private readonly callbacks: OverlayCallbacks;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private frame: number | null = null;
  private liveStroke: PendingStroke | null = null;
  private lastOrphanedCount = -1;
  private disposed = false;

  constructor(svg: SVGSVGElement, host: MonacoEditorHost, callbacks: OverlayCallbacks) {
    this.svg = svg;
    this.host = host;
    this.callbacks = callbacks;

    this.disposables.push(
      host.editor.onDidScrollChange(() => this.scheduleRender()),
      host.editor.onDidLayoutChange(() => this.scheduleRender()),
      host.editor.onDidChangeConfiguration(() => this.scheduleRender()),
      host.model.onDidChangeContent(() => this.scheduleRender()),
    );
  }

  getMetrics(): EditorMetrics {
    return this.host.getMetrics();
  }

  getAnchorOrigin(line: number): AnchorOrigin | null {
    return this.host.getAnchorOrigin(line);
  }

  getSvgRect(): DOMRect {
    return this.svg.getBoundingClientRect();
  }

  setLiveStroke(stroke: PendingStroke | null): void {
    this.liveStroke = stroke;
    this.scheduleRender();
  }

  scheduleRender(): void {
    if (this.disposed || this.frame !== null) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = null;
      if (!this.disposed) this.render();
    });
  }

  render(): void {
    if (this.disposed) return;
    const annotations = this.callbacks.getAnnotations();
    const pending = this.callbacks.getPendingStrokes();

    let orphanedCount = 0;
    for (const annotation of annotations) {
      if (annotation.anchor.orphaned) orphanedCount += 1;
    }
    if (orphanedCount !== this.lastOrphanedCount) {
      this.lastOrphanedCount = orphanedCount;
      this.callbacks.onOrphanedCountChanged?.(orphanedCount);
    }

    const metrics = this.getMetrics();
    const fragment = document.createDocumentFragment();

    for (const annotation of annotations) {
      if (annotation.anchor.orphaned) continue;
      const origin = this.host.getAnchorOrigin(annotation.anchor.line);
      if (!origin) continue;
      const path = this.createPath(
        annotation.points,
        origin,
        metrics,
        annotation.style,
        `annotation:${annotation.id}`,
      );
      if (path) fragment.appendChild(path);
    }

    for (const stroke of pending) {
      const origin = this.host.getAnchorOrigin(stroke.anchorLine);
      if (!origin) continue;
      const path = this.createPath(stroke.points, origin, metrics, stroke.style, `pending:${stroke.id}`);
      if (path) fragment.appendChild(path);
    }

    if (this.liveStroke) {
      const origin = this.host.getAnchorOrigin(this.liveStroke.anchorLine);
      if (origin) {
        const path = this.createPath(
          this.liveStroke.points,
          origin,
          metrics,
          this.liveStroke.style,
          'live-stroke',
        );
        if (path) fragment.appendChild(path);
      }
    }

    this.svg.replaceChildren(fragment);
  }

  private createPath(
    points: readonly StrokePoint[],
    origin: AnchorOrigin,
    metrics: EditorMetrics,
    style: StrokeStyle,
    descriptor: string,
  ): SVGPathElement | null {
    if (points.length === 0) return null;
    const d = pointsToSvgPath(points, origin, metrics);
    if (!d) return null;
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', style.color || DEFAULT_STROKE_COLOR);
    path.setAttribute('stroke-width', String(style.strokeWidth));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    path.setAttribute('pointer-events', 'none');
    path.setAttribute('data-descript-stroke', descriptor);
    return path;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frame !== null) {
      window.cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    for (const disposable of this.disposables.splice(0)) disposable.dispose();
    this.liveStroke = null;
  }
}
