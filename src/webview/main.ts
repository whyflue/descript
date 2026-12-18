import './styles.css';
import type { Annotation } from '../models/Annotation';
import type {
  EditorSettings,
  HostToWebviewMessage,
  WebviewToHostMessage,
} from '../shared/protocol';
import { DrawingOverlay, type PendingStroke } from './drawing/overlay';
import { FreehandController, type CompletedStroke } from './drawing/freehand';
import { EraserController } from './drawing/eraser';
import { MonacoEditorHost } from './editor/monacoEditor';
import { DocumentSync } from './sync/documentSync';
import { getVsCodeApi } from './vscodeApi';

type InitMessage = Extract<HostToWebviewMessage, { type: 'init' }>;

function requiredElement<T extends Element>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing webview element: #${id}`);
  return element as unknown as T;
}

const api = getVsCodeApi();
const post = (message: WebviewToHostMessage): void => api.postMessage(message);

const editorShell = requiredElement<HTMLDivElement>('editor-shell');
const monacoContainer = requiredElement<HTMLDivElement>('monaco-editor');
const overlaySvg = requiredElement<SVGSVGElement>('drawing-overlay');
const loadingElement = requiredElement<HTMLDivElement>('loading');
const drawToggle = requiredElement<HTMLButtonElement>('draw-toggle');
const drawToggleLabel = requiredElement<HTMLSpanElement>('draw-toggle-label');
const drawTools = requiredElement<HTMLDivElement>('draw-tools');
const toolPen = requiredElement<HTMLButtonElement>('tool-pen');
const toolEraser = requiredElement<HTMLButtonElement>('tool-eraser');
const eraserCursor = requiredElement<HTMLDivElement>('eraser-cursor');
const statusText = requiredElement<HTMLSpanElement>('status-text');
const orphanBadge = requiredElement<HTMLSpanElement>('orphan-badge');
const noticeElement = requiredElement<HTMLDivElement>('notice');

type DrawingTool = 'pen' | 'eraser';

let host: MonacoEditorHost | undefined;
let sync: DocumentSync | undefined;
let overlay: DrawingOverlay | undefined;
let freehand: FreehandController | undefined;
let eraser: EraserController | undefined;
let resizeObserver: ResizeObserver | undefined;

let initialized = false;
let sessionId = '';
let settings: EditorSettings | undefined;
let annotations: Annotation[] = [];
const pendingStrokes = new Map<string, PendingStroke>();
const pendingErasePreview = new Set<string>();
const pendingDeleteIds = new Set<string>();
const pendingDeletions = new Map<string, Set<string>>();
let drawingEnabled = false;
let activeTool: DrawingTool = 'pen';
let noticeTimer: number | undefined;

function setStatus(text: string): void {
  statusText.textContent = text;
}

function updateOrphanBadge(count: number): void {
  document.body.dataset.orphanCount = String(count);
  if (count > 0) {
    orphanBadge.hidden = false;
    orphanBadge.textContent = count === 1 ? '1 orphaned' : `${count} orphaned`;
    orphanBadge.title =
      'Orphaned annotations are preserved in .descript/annotations but hidden because their anchor code was deleted or substantially changed.';
  } else {
    orphanBadge.hidden = true;
    orphanBadge.textContent = '';
    orphanBadge.removeAttribute('title');
  }
}

function showNotice(level: 'info' | 'warning' | 'error', message: string): void {
  if (noticeTimer !== undefined) window.clearTimeout(noticeTimer);
  noticeElement.hidden = false;
  noticeElement.dataset.level = level;
  noticeElement.textContent = message;
  noticeTimer = window.setTimeout(
    () => {
      noticeElement.hidden = true;
      noticeTimer = undefined;
    },
    level === 'info' ? 4000 : 8000,
  );
}

function visibleAnnotations(): Annotation[] {
  if (pendingErasePreview.size === 0 && pendingDeleteIds.size === 0) return annotations;
  return annotations.filter((annotation) => !pendingErasePreview.has(annotation.id) && !pendingDeleteIds.has(annotation.id));
}

function idleStatus(): string {
  if (!drawingEnabled) return 'Freehand';
  return activeTool === 'eraser'
    ? 'Eraser — touch a stroke to delete it'
    : 'Drawing mode — start a stroke on any line';
}

function applyToolState(): void {
  const penActive = drawingEnabled && activeTool === 'pen';
  const eraserActive = drawingEnabled && activeTool === 'eraser';
  freehand?.setEnabled(penActive);
  eraser?.setEnabled(eraserActive);
  overlaySvg.classList.toggle('is-drawing', drawingEnabled);
  overlaySvg.classList.toggle('is-erasing', eraserActive);
  document.body.dataset.tool = drawingEnabled ? activeTool : 'none';
  toolPen.setAttribute('aria-pressed', penActive ? 'true' : 'false');
  toolEraser.setAttribute('aria-pressed', eraserActive ? 'true' : 'false');
  if (!eraserActive) eraserCursor.hidden = true;
}

function setActiveTool(tool: DrawingTool): void {
  if (!drawingEnabled || activeTool === tool) return;
  activeTool = tool;
  applyToolState();
  setStatus(idleStatus());
}

function updateEraserCursor(event: PointerEvent): void {
  if (!drawingEnabled || activeTool !== 'eraser') return;
  const rect = editorShell.getBoundingClientRect();
  eraserCursor.hidden = false;
  eraserCursor.style.left = `${event.clientX - rect.left}px`;
  eraserCursor.style.top = `${event.clientY - rect.top}px`;
}

function setDrawingMode(enabled: boolean, focusEditor = true): void {
  drawingEnabled = enabled;
  if (!enabled) activeTool = 'pen';
  drawToggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  drawToggle.classList.toggle('is-active', enabled);
  document.body.dataset.drawing = enabled ? 'true' : 'false';
  drawTools.hidden = !enabled;
  applyToolState();
  if (enabled) {
    setStatus(idleStatus());
    if (focusEditor) host?.focus();
  } else {
    setStatus('Freehand');
  }
}

function refreshAnnotations(next: Annotation[]): void {
  annotations = next;
  document.body.dataset.annotationCount = String(visibleAnnotations().length);
  overlay?.scheduleRender();
}

function createMessageId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function eraseAnnotations(ids: readonly string[]): void {
  pendingErasePreview.clear();
  const knownIds = new Set(annotations.map((annotation) => annotation.id));
  const targets = ids.filter((id) => knownIds.has(id) && !pendingDeleteIds.has(id));
  if (targets.length === 0) {
    overlay?.scheduleRender();
    setStatus(idleStatus());
    return;
  }
  const deletionId = createMessageId('d');
  pendingDeletions.set(deletionId, new Set(targets));
  for (const id of targets) pendingDeleteIds.add(id);
  overlay?.scheduleRender();
  setStatus(idleStatus());
  post({ type: 'deleteAnnotations', deletionId, ids: targets });
}

function onStrokeComplete(stroke: CompletedStroke): void {
  const strokeId = createMessageId('s');
  const pending: PendingStroke = {
    id: strokeId,
    anchorLine: stroke.anchorLine,
    points: stroke.points,
    style: stroke.style,
  };
  pendingStrokes.set(strokeId, pending);
  overlay?.scheduleRender();
  post({
    type: 'createFreehand',
    strokeId,
    line: stroke.anchorLine,
    column: stroke.anchorColumn,
    points: stroke.points,
    style: stroke.style,
  });
}

function initialize(message: InitMessage): void {
  if (initialized) return;
  initialized = true;
  sessionId = message.sessionId;
  settings = message.settings;
  annotations = message.annotations;
  document.body.dataset.annotationCount = String(annotations.length);
  updateOrphanBadge(annotations.filter((annotation) => annotation.anchor.orphaned).length);

  try {
    host = new MonacoEditorHost({
      container: monacoContainer,
      documentUri: message.documentUri,
      languageId: message.languageId,
      text: message.text,
      eol: message.eol,
      settings: message.settings,
      theme: message.theme,
    });

    sync = new DocumentSync(host, post, message.sessionId, message.version, message.text);

    overlay = new DrawingOverlay(overlaySvg, host, {
      getAnnotations: () => visibleAnnotations(),
      getPendingStrokes: () => [...pendingStrokes.values()],
      onOrphanedCountChanged: (count) => updateOrphanBadge(count),
    });

    freehand = new FreehandController(overlaySvg, host, overlay, {
      getStyle: () => ({
        color: settings?.defaultStrokeColor ?? '#F97316',
        strokeWidth: settings?.defaultStrokeWidth ?? 3,
      }),
      onLiveStroke: (stroke) => overlay?.setLiveStroke(stroke),
      onAnchorChange: (line) => {
        if (line !== null) {
          setStatus(`Anchored to line ${line} — release to save`);
        } else {
          setStatus(idleStatus());
        }
      },
      onComplete: onStrokeComplete,
    });

    eraser = new EraserController(overlaySvg, overlay, {
      getTargets: () =>
        annotations
          .filter((annotation) => !annotation.anchor.orphaned && !pendingDeleteIds.has(annotation.id))
          .map((annotation) => ({
            id: annotation.id,
            anchorLine: annotation.anchor.line,
            points: annotation.points,
            strokeWidth: annotation.style.strokeWidth,
          })),
      onPreview: (ids) => {
        pendingErasePreview.clear();
        for (const id of ids) pendingErasePreview.add(id);
        document.body.dataset.erasing = String(ids.size);
        overlay?.scheduleRender();
        if (ids.size > 0) {
          setStatus(ids.size === 1 ? '1 stroke marked — release to delete' : `${ids.size} strokes marked — release to delete`);
        } else {
          setStatus(idleStatus());
        }
      },
      onComplete: (ids) => eraseAnnotations(ids),
    });

    resizeObserver = new ResizeObserver(() => overlay?.scheduleRender());
    resizeObserver.observe(editorShell);
    window.addEventListener('resize', () => overlay?.scheduleRender());

    overlaySvg.addEventListener('pointermove', updateEraserCursor);
    overlaySvg.addEventListener('pointerdown', updateEraserCursor);
    overlaySvg.addEventListener('pointerleave', () => {
      eraserCursor.hidden = true;
    });

    drawToggle.disabled = false;
    drawToggleLabel.textContent = 'Draw';
    loadingElement.hidden = true;
    document.body.dataset.descriptState = 'ready';
    document.body.dataset.drawing = 'false';
    setDrawingMode(false, false);
    overlay.scheduleRender();
    host.focus();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    document.body.dataset.descriptState = 'error';
    loadingElement.hidden = false;
    loadingElement.textContent = 'Descript could not start the editor.';
    showNotice('error', `Descript failed to start: ${detail}`);
    post({ type: 'fatal', message: detail });
  }
}

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as HostToWebviewMessage | null;
  if (!message || typeof message !== 'object') return;

  switch (message.type) {
    case 'init':
      initialize(message);
      break;
    case 'documentChanged':
      sync?.handleDocumentChanged(message);
      break;
    case 'editAck':
      sync?.handleEditAck(message);
      break;
    case 'resync':
      sync?.handleResync(message);
      break;
    case 'annotationsUpdated':
      if (message.acknowledgedStrokeId) pendingStrokes.delete(message.acknowledgedStrokeId);
      if (message.acknowledgedDeletionId) {
        const batch = pendingDeletions.get(message.acknowledgedDeletionId);
        if (batch) {
          pendingDeletions.delete(message.acknowledgedDeletionId);
          for (const id of batch) pendingDeleteIds.delete(id);
        }
      }
      refreshAnnotations(message.annotations);
      break;
    case 'annotationFailed':
      pendingStrokes.delete(message.strokeId);
      overlay?.scheduleRender();
      showNotice('error', message.message);
      break;
    case 'command':
      if (message.command === 'toggleDrawingMode') setDrawingMode(!drawingEnabled);
      break;
    case 'settingsChanged':
      settings = message.settings;
      host?.updateSettings(settings);
      overlay?.scheduleRender();
      break;
    case 'themeChanged':
      host?.updateTheme(message.theme);
      overlay?.scheduleRender();
      break;
    case 'notice':
      showNotice(message.level, message.message);
      break;
  }
});

window.addEventListener(
  'keydown',
  (event: KeyboardEvent) => {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      post({ type: 'save' });
      return;
    }
    if (event.key === 'Escape' && drawingEnabled) {
      event.preventDefault();
      setDrawingMode(false);
    }
  },
  true,
);

drawToggle.addEventListener('click', () => {
  setDrawingMode(!drawingEnabled);
  if (drawingEnabled) host?.focus();
});

toolPen.addEventListener('click', () => {
  setActiveTool('pen');
  host?.focus();
});

toolEraser.addEventListener('click', () => {
  setActiveTool('eraser');
  host?.focus();
});

setStatus('Loading…');
post({ type: 'ready' });
