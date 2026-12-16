import './styles.css';
import type { Annotation } from '../models/Annotation';
import type {
  EditorSettings,
  HostToWebviewMessage,
  WebviewToHostMessage,
} from '../shared/protocol';
import { DrawingOverlay, type PendingStroke } from './drawing/overlay';
import { FreehandController, type CompletedStroke } from './drawing/freehand';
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
const statusText = requiredElement<HTMLSpanElement>('status-text');
const orphanBadge = requiredElement<HTMLSpanElement>('orphan-badge');
const noticeElement = requiredElement<HTMLDivElement>('notice');

let host: MonacoEditorHost | undefined;
let sync: DocumentSync | undefined;
let overlay: DrawingOverlay | undefined;
let freehand: FreehandController | undefined;
let resizeObserver: ResizeObserver | undefined;

let initialized = false;
let sessionId = '';
let settings: EditorSettings | undefined;
let annotations: Annotation[] = [];
const pendingStrokes = new Map<string, PendingStroke>();
let drawingEnabled = false;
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

function setDrawingMode(enabled: boolean, focusEditor = true): void {
  drawingEnabled = enabled;
  if (!freehand) return;
  freehand.setEnabled(enabled);
  drawToggle.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  drawToggle.classList.toggle('is-active', enabled);
  document.body.dataset.drawing = enabled ? 'true' : 'false';
  if (enabled) {
    setStatus('Drawing mode — start a stroke on any line');
    if (focusEditor) host?.focus();
  } else {
    setStatus('Freehand');
  }
}

function refreshAnnotations(next: Annotation[]): void {
  annotations = next;
  document.body.dataset.annotationCount = String(annotations.length);
  overlay?.scheduleRender();
}

function createStrokeId(): string {
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function onStrokeComplete(stroke: CompletedStroke): void {
  const strokeId = createStrokeId();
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
      getAnnotations: () => annotations,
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
        } else if (drawingEnabled) {
          setStatus('Drawing mode — start a stroke on any line');
        } else {
          setStatus('Freehand');
        }
      },
      onComplete: onStrokeComplete,
    });

    resizeObserver = new ResizeObserver(() => overlay?.scheduleRender());
    resizeObserver.observe(editorShell);
    window.addEventListener('resize', () => overlay?.scheduleRender());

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

setStatus('Loading…');
post({ type: 'ready' });
