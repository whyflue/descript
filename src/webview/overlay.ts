import type { Annotation, Point, ShapeKind, ToolId } from '../shared/model';
import { NOTE_BORDER, NOTE_FILL, NOTE_TEXT, hexToRgba } from '../shared/model';
import type { AssetUris } from '../shared/protocol';
import type { CanvasEditor } from './editor';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface OverlayOptions {
  selectedId: string | null;
  editingId: string | null;
  showAnnotations: boolean;
  assetUris: AssetUris;
  fontScale: number;
  draft?: Annotation | null;
  tool: ToolId;
}

export interface AnnotationRect {
  left: number;
  top: number;
  width: number;
  height: number;
  strokeScale: number;
}

export class AnnotationOverlay {
  constructor(
    private readonly svg: SVGSVGElement,
    private readonly stage: HTMLElement,
    private readonly editor: CanvasEditor,
  ) {}

  render(annotations: readonly Annotation[], options: OverlayOptions): void {
    const width = this.stage.clientWidth;
    const height = this.stage.clientHeight;
    this.svg.setAttribute('viewBox', `0 0 ${Math.max(1, width)} ${Math.max(1, height)}`);
    this.svg.replaceChildren();
    this.svg.classList.toggle('annotations-hidden', !options.showAnnotations);
    if (!options.showAnnotations) return;

    const defs = svgElement('defs');
    this.svg.append(defs);

    for (const annotation of annotations) {
      if (annotation.id === options.editingId) continue;
      const rect = this.rectFor(annotation);
      if (!rect) continue;
      if (rect.top > height + 240 || rect.top + rect.height < -240) continue;
      this.renderAnnotation(defs, annotation, rect, options);
    }

    if (options.draft) {
      const rect = this.rectFor(options.draft);
      if (rect) this.renderAnnotation(defs, { ...options.draft, id: '__draft' }, rect, { ...options, selectedId: null }, true);
    }

    const selected = annotations.find((annotation) => annotation.id === options.selectedId);
    if (selected && selected.id !== options.editingId) {
      const rect = this.rectFor(selected);
      if (rect) this.renderSelection(rect);
    }
  }

  rectFor(annotation: Annotation): AnnotationRect | undefined {
    const metrics = this.editor.lineMetrics(annotation.anchor.line);
    if (!metrics) return undefined;
    const charWidth = Math.max(1, this.editor.charWidth);
    const lineHeight = Math.max(1, this.editor.lineHeight);
    return {
      left: metrics.left + annotation.x * charWidth,
      top: metrics.top + annotation.y * lineHeight,
      width: Math.max(4, annotation.width * charWidth),
      height: Math.max(4, annotation.height * lineHeight),
      strokeScale: Math.max(0.65, this.editor.fontSize / 14),
    };
  }

  hitTest(clientX: number, clientY: number, annotations: readonly Annotation[]): Annotation | undefined {
    const stageRect = this.stage.getBoundingClientRect();
    const x = clientX - stageRect.left;
    const y = clientY - stageRect.top;
    for (let index = annotations.length - 1; index >= 0; index -= 1) {
      const annotation = annotations[index] as Annotation;
      const rect = this.rectFor(annotation);
      if (!rect) continue;
      if (this.pointHits(annotation, rect, x, y)) return annotation;
    }
    return undefined;
  }

  annotationIdFromTarget(target: EventTarget | null): string | undefined {
    if (!(target instanceof Element)) return undefined;
    const element = target.closest('[data-annotation-id]');
    return element instanceof Element ? element.getAttribute('data-annotation-id') ?? undefined : undefined;
  }

  handleFromTarget(target: EventTarget | null): string | undefined {
    if (!(target instanceof Element)) return undefined;
    const element = target.closest('[data-handle]');
    return element instanceof Element ? element.getAttribute('data-handle') ?? undefined : undefined;
  }

  private renderAnnotation(
    defs: SVGElement,
    annotation: Annotation,
    rect: AnnotationRect,
    options: OverlayOptions,
    draft = false,
  ): void {
    const group = svgElement('g', {
      class: `annotation ${annotation.anchor.orphaned ? 'is-orphaned' : ''} ${draft ? 'is-draft' : ''}`,
      'data-annotation-id': annotation.id,
    });
    const style = annotation.style;
    const scale = rect.strokeScale;
    const strokeWidth = Math.max(1, style.strokeWidth * scale);
    const stroke = style.stroke;
    const fill = style.fill ? hexToRgba(style.fill, style.fillOpacity) : 'none';
    const dash = dashArray(style.dash, strokeWidth);
    group.style.setProperty('--annotation-stroke', stroke);
    group.style.setProperty('--annotation-fill', fill);

    switch (annotation.kind) {
      case 'pencil':
      case 'line':
      case 'arrow':
        this.renderStrokeShape(defs, group, annotation, rect, stroke, strokeWidth, dash);
        break;
      case 'rectangle':
        group.append(
          svgElement('rect', {
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
            rx: Math.min(style.cornerRadius * scale, rect.width / 2, rect.height / 2),
            fill,
            stroke,
            'stroke-width': strokeWidth,
            'stroke-dasharray': dash,
            class: 'annotation-shape',
          }),
        );
        break;
      case 'ellipse':
        group.append(
          svgElement('ellipse', {
            cx: rect.left + rect.width / 2,
            cy: rect.top + rect.height / 2,
            rx: rect.width / 2,
            ry: rect.height / 2,
            fill,
            stroke,
            'stroke-width': strokeWidth,
            'stroke-dasharray': dash,
            class: 'annotation-shape',
          }),
        );
        break;
      case 'text':
      case 'note':
        this.renderTextShape(group, annotation, rect, options.fontScale);
        break;
      case 'image':
        this.renderImage(group, annotation, rect, options.assetUris);
        break;
      default:
        break;
    }

    if (annotation.anchor.orphaned) {
      group.append(...this.orphanMarks(rect));
    }

    if (!draft) this.appendHitTarget(group, annotation, rect, strokeWidth);
    this.svg.append(group);
  }

  private renderStrokeShape(
    defs: SVGElement,
    group: SVGElement,
    annotation: Annotation,
    rect: AnnotationRect,
    stroke: string,
    strokeWidth: number,
    dash: string,
  ): void {
    const points = screenPoints(annotation, rect);
    if (annotation.kind === 'pencil') {
      group.append(
        svgElement('path', {
          d: freehandPath(points),
          fill: 'none',
          stroke,
          'stroke-width': strokeWidth,
          'stroke-dasharray': dash,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          class: 'annotation-shape',
        }),
      );
      return;
    }
    const start = points[0] ?? { x: rect.left, y: rect.top };
    const end = points[points.length - 1] ?? { x: rect.left + rect.width, y: rect.top + rect.height };
    group.append(
      svgElement('line', {
        x1: start.x,
        y1: start.y,
        x2: end.x,
        y2: end.y,
        stroke,
        'stroke-width': strokeWidth,
        'stroke-dasharray': dash,
        'stroke-linecap': 'round',
        class: 'annotation-shape',
      }),
    );
    if (annotation.kind === 'arrow' && annotation.style.arrowHead) {
      const headLength = Math.max(9, strokeWidth * 3.6);
      group.append(arrowHead('arrow-end', end, start, headLength, stroke, strokeWidth));
      if (annotation.style.arrowHead === 'both') {
        group.append(arrowHead('arrow-start', start, end, headLength, stroke, strokeWidth));
      }
    }
    void defs;
  }

  private renderTextShape(group: SVGElement, annotation: Annotation, rect: AnnotationRect, fontScale: number): void {
    const note = annotation.kind === 'note';
    const style = annotation.style;
    const fontSize = Math.max(9, style.fontSize * fontScale);
    const object = svgElement('foreignObject', {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      class: 'annotation-foreign-object',
    });
    const wrapper = document.createElement('div');
    wrapper.className = note ? 'descript-note' : 'descript-text-object';
    wrapper.style.fontSize = `${fontSize}px`;
    if (note) {
      // Notes need to stay readable over syntax-highlighted code, so keep the
      // paper nearly opaque regardless of the fill-opacity chosen in the style
      // panel, and pick a text color that contrasts with the paper.
      const paper = style.fill ?? NOTE_FILL;
      const fill = style.fill ? hexToRgba(style.fill, Math.min(1, Math.max(0.9, style.fillOpacity + 0.55))) : NOTE_FILL;
      wrapper.style.color = contrastText(paper);
      wrapper.style.background = fill;
      wrapper.style.borderColor = style.fill ?? NOTE_BORDER;
      wrapper.style.borderWidth = `${Math.max(1, Math.min(3, style.strokeWidth * rect.strokeScale * 0.7))}px`;
    } else {
      wrapper.style.color = style.textColor || 'var(--vscode-editor-foreground)';
    }
    const text = annotation.text?.trim().length ? annotation.text : '';
    if (text) {
      wrapper.textContent = text;
    } else {
      wrapper.textContent = note ? 'Sticky note' : 'Text';
      wrapper.classList.add('is-placeholder');
    }
    object.append(wrapper);
    group.append(object);
  }

  private renderImage(group: SVGElement, annotation: Annotation, rect: AnnotationRect, assetUris: AssetUris): void {
    const uri = annotation.assetPath ? assetUris[annotation.assetPath] : undefined;
    const style = annotation.style;
    const radius = Math.min(style.cornerRadius * rect.strokeScale, rect.width / 2, rect.height / 2);
    group.append(
      svgElement('rect', {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        rx: radius,
        fill: 'var(--vscode-editorWidget-background, rgba(0,0,0,0.2))',
        stroke: style.stroke,
        'stroke-width': Math.max(1, style.strokeWidth * rect.strokeScale),
        'stroke-opacity': 0.7,
        class: 'annotation-image-frame',
      }),
    );
    if (uri) {
      group.append(
        svgElement('image', {
          href: uri,
          x: rect.left + 1.5,
          y: rect.top + 1.5,
          width: Math.max(1, rect.width - 3),
          height: Math.max(1, rect.height - 3),
          preserveAspectRatio: 'xMidYMid meet',
          class: 'annotation-image',
        }),
      );
    } else {
      const label = svgElement('text', {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
        'text-anchor': 'middle',
        'dominant-baseline': 'middle',
        fill: 'var(--vscode-descriptionForeground)',
        'font-size': '12',
        class: 'annotation-image-missing',
      });
      label.textContent = 'Image unavailable';
      group.append(label);
    }
  }

  private appendHitTarget(group: SVGElement, annotation: Annotation, rect: AnnotationRect, strokeWidth: number): void {
    if (annotation.kind === 'pencil' || annotation.kind === 'line' || annotation.kind === 'arrow') {
      const points = screenPoints(annotation, rect);
      if (annotation.kind === 'pencil') {
        group.append(
          svgElement('path', {
            d: freehandPath(points),
            fill: 'none',
            stroke: 'transparent',
            'stroke-width': Math.max(16, strokeWidth + 12),
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            class: 'annotation-hit',
          }),
        );
      } else {
        const start = points[0] ?? { x: rect.left, y: rect.top };
        const end = points[points.length - 1] ?? { x: rect.left + rect.width, y: rect.top + rect.height };
        group.append(
          svgElement('line', {
            x1: start.x,
            y1: start.y,
            x2: end.x,
            y2: end.y,
            stroke: 'transparent',
            'stroke-width': Math.max(16, strokeWidth + 12),
            'stroke-linecap': 'round',
            class: 'annotation-hit',
          }),
        );
      }
      return;
    }
    group.append(
      svgElement('rect', {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        fill: 'transparent',
        class: 'annotation-hit annotation-hit-box',
      }),
    );
  }

  private renderSelection(rect: AnnotationRect): void {
    const group = svgElement('g', { class: 'selection-group' });
    group.append(
      svgElement('rect', {
        x: rect.left - 3,
        y: rect.top - 3,
        width: rect.width + 6,
        height: rect.height + 6,
        rx: 4,
        fill: 'none',
        stroke: 'var(--descript-accent)',
        'stroke-width': 1.4,
        'stroke-dasharray': '5 4',
        class: 'selection-outline',
      }),
    );
    const points: Array<[string, number, number]> = [
      ['nw', rect.left, rect.top],
      ['n', rect.left + rect.width / 2, rect.top],
      ['ne', rect.left + rect.width, rect.top],
      ['e', rect.left + rect.width, rect.top + rect.height / 2],
      ['se', rect.left + rect.width, rect.top + rect.height],
      ['s', rect.left + rect.width / 2, rect.top + rect.height],
      ['sw', rect.left, rect.top + rect.height],
      ['w', rect.left, rect.top + rect.height / 2],
    ];
    for (const [handle, x, y] of points) {
      group.append(
        svgElement('rect', {
          x: x - 4,
          y: y - 4,
          width: 8,
          height: 8,
          rx: 2,
          fill: 'var(--vscode-editor-background, #1e1e1e)',
          stroke: 'var(--descript-accent)',
          'stroke-width': 1.4,
          class: `selection-handle handle-${handle}`,
          'data-handle': handle,
        }),
      );
    }
    this.svg.append(group);
  }

  private orphanMarks(rect: AnnotationRect): SVGElement[] {
    const outline = svgElement('rect', {
      x: rect.left - 5,
      y: rect.top - 5,
      width: rect.width + 10,
      height: rect.height + 10,
      rx: 6,
      fill: 'none',
      stroke: 'var(--descript-warning)',
      'stroke-width': 1.3,
      'stroke-dasharray': '3 5',
      'pointer-events': 'none',
      class: 'orphan-outline',
    });
    const label = svgElement('g', {
      transform: `translate(${Math.max(2, rect.left - 5)}, ${Math.max(2, rect.top - 25)})`,
      class: 'orphan-label',
      'pointer-events': 'none',
    });
    label.append(
      svgElement('rect', {
        width: 88,
        height: 18,
        rx: 9,
        fill: 'var(--descript-warning)',
        opacity: 0.92,
      }),
    );
    const text = svgElement('text', {
      x: 44,
      y: 12.5,
      'text-anchor': 'middle',
      'font-size': '10.5',
      'font-weight': '600',
      fill: '#1c1400',
    });
    text.textContent = 'orphaned anchor';
    label.append(text);
    return [outline, label];
  }

  private pointHits(annotation: Annotation, rect: AnnotationRect, x: number, y: number): boolean {
    switch (annotation.kind) {
      case 'pencil':
      case 'line':
      case 'arrow': {
        const points = screenPoints(annotation, rect);
        const threshold = Math.max(9, annotation.style.strokeWidth * rect.strokeScale + 7);
        if (annotation.kind === 'pencil') return distanceToPolyline(points, x, y) <= threshold;
        const start = points[0] ?? { x: rect.left, y: rect.top };
        const end = points[points.length - 1] ?? { x: rect.left + rect.width, y: rect.top + rect.height };
        return distanceToSegment(x, y, start.x, start.y, end.x, end.y) <= threshold;
      }
      case 'ellipse': {
        const rx = rect.width / 2;
        const ry = rect.height / 2;
        if (rx <= 0 || ry <= 0) return false;
        const dx = (x - (rect.left + rx)) / rx;
        const dy = (y - (rect.top + ry)) / ry;
        return dx * dx + dy * dy <= 1;
      }
      default:
        return x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height;
    }
  }
}

function contrastText(color: string): string {
  const match = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (!match) return NOTE_TEXT;
  let hex = match[1] as string;
  if (hex.length === 3) hex = hex.split('').map((part) => part + part).join('');
  if (hex.length !== 6) return NOTE_TEXT;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness >= 150 ? NOTE_TEXT : '#F8FAFC';
}

function svgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value));
  }
  return element;
}

function screenPoints(annotation: Annotation, rect: AnnotationRect): Array<{ x: number; y: number }> {
  const points = annotation.points ?? [];
  if (points.length === 0) {
    let start: Point = { x: 0, y: 0 };
    let end: Point = { x: 1, y: 1 };
    if (annotation.kind === 'line' || annotation.kind === 'arrow') {
      start = { x: 0, y: 0 };
      end = { x: 1, y: 1 };
    }
    return [
      { x: rect.left + start.x * rect.width, y: rect.top + start.y * rect.height },
      { x: rect.left + end.x * rect.width, y: rect.top + end.y * rect.height },
    ];
  }
  return points.map((point) => ({
    x: rect.left + point.x * rect.width,
    y: rect.top + point.y * rect.height,
  }));
}

function freehandPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0]?.x ?? 0} ${points[0]?.y ?? 0} l 0.01 0`;
  const first = points[0] as { x: number; y: number };
  let path = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index] as { x: number; y: number };
    const next = points[index + 1] as { x: number; y: number };
    const midX = (previous.x + next.x) / 2;
    const midY = (previous.y + next.y) / 2;
    path += ` Q ${previous.x.toFixed(2)} ${previous.y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }
  const last = points[points.length - 1] as { x: number; y: number };
  path += ` T ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  return path;
}

function arrowHead(
  className: string,
  tip: { x: number; y: number },
  from: { x: number; y: number },
  length: number,
  stroke: string,
  strokeWidth: number,
): SVGElement {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const spread = Math.PI / 7;
  const left = {
    x: tip.x - length * Math.cos(angle - spread),
    y: tip.y - length * Math.sin(angle - spread),
  };
  const right = {
    x: tip.x - length * Math.cos(angle + spread),
    y: tip.y - length * Math.sin(angle + spread),
  };
  return svgElement('path', {
    d: `M ${left.x.toFixed(2)} ${left.y.toFixed(2)} L ${tip.x.toFixed(2)} ${tip.y.toFixed(2)} L ${right.x.toFixed(2)} ${right.y.toFixed(2)}`,
    fill: 'none',
    stroke,
    'stroke-width': Math.max(1, strokeWidth),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    class: `arrow-head ${className}`,
  });
}

function dashArray(dash: Annotation['style']['dash'], width: number): string {
  if (dash === 'dashed') return `${Math.max(5, width * 4)} ${Math.max(4, width * 2.4)}`;
  if (dash === 'dotted') return `${Math.max(1.5, width)} ${Math.max(3.5, width * 2.2)}`;
  return 'none';
}

function distanceToPolyline(points: Array<{ x: number; y: number }>, x: number, y: number): number {
  if (points.length === 0) return Number.POSITIVE_INFINITY;
  if (points.length === 1) {
    const only = points[0] as { x: number; y: number };
    return Math.hypot(x - only.x, y - only.y);
  }
  let best = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1] as { x: number; y: number };
    const b = points[index] as { x: number; y: number };
    best = Math.min(best, distanceToSegment(x, y, a.x, a.y, b.x, b.y));
  }
  return best;
}

function distanceToSegment(x: number, y: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(x - x1, y - y1);
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
}

export function kindFromTool(tool: ToolId): ShapeKind | undefined {
  if (tool === 'select' || tool === 'eraser') return undefined;
  return tool;
}
