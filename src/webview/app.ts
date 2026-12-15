import { captureLineAnchor, splitLines } from '../core/anchoring';
import type { Annotation, AnnotationStyle, Point, ShapeKind, ToolId } from '../shared/model';
import {
  clamp,
  cloneAnnotation,
  createDefaultStyle,
  newId,
  normalizeHexColor,
  nowIso,
  shapeLabel,
} from '../shared/model';
import type {
  AssetUris,
  DocumentSnapshot,
  EditAckMessage,
  HostCommandMessage,
  HostToWebviewMessage,
  InitMessage,
  InsertImageMessage,
  WebviewConfig,
  WebviewToHostMessage,
} from '../shared/protocol';
import { CanvasEditor, type EditorChange } from './editor';
import { AnnotationHistory } from './history';
import { icon } from './icons';
import { AnnotationOverlay, kindFromTool } from './overlay';
import { Toolbar, type ToolbarState } from './toolbar';
import type { Transport } from './transport';

const MIN_WIDTH = 0.25;
const MIN_HEIGHT = 0.2;
const SHAPE_TOOLS = new Set<ShapeKind>(['pencil', 'line', 'arrow', 'rectangle', 'ellipse', 'text', 'note']);
const TOOL_SHORTCUTS: Record<string, ToolId> = {
  v: 'select',
  p: 'pencil',
  l: 'line',
  a: 'arrow',
  r: 'rectangle',
  o: 'ellipse',
  t: 'text',
  n: 'note',
  e: 'eraser',
};

type AnnotationCommitReason = 'draw' | 'style' | 'delete' | 'undo' | 'redo' | 'text' | 'reanchor' | 'import' | 'other';

interface StagePoint {
  x: number;
  y: number;
}

interface DrawInteraction {
  kind: 'draw';
  tool: ShapeKind;
  start: StagePoint;
  current: StagePoint;
  points: StagePoint[];
  shift: boolean;
  before: Annotation[];
}

interface MoveInteraction {
  kind: 'move';
  start: StagePoint;
  current: StagePoint;
  original: Annotation;
  before: Annotation[];
  changed: boolean;
  shift: boolean;
}

interface ResizeInteraction {
  kind: 'resize';
  handle: string;
  start: StagePoint;
  current: StagePoint;
  original: Annotation;
  before: Annotation[];
  changed: boolean;
  shift: boolean;
}

interface EraseInteraction {
  kind: 'erase';
  before: Annotation[];
  removed: Set<string>;
}

type Interaction = DrawInteraction | MoveInteraction | ResizeInteraction | EraseInteraction;

interface InlineEditorState {
  annotationId: string;
  isNew: boolean;
  original: Annotation;
  before: Annotation[];
  textarea: HTMLTextAreaElement;
  closing: boolean;
}

interface PendingImage {
  requestId: string;
  line: number;
  column: number;
  aspect?: number;
}

interface QueuedCodeEdit {
  changes: EditorChange[];
}

interface StatusElements {
  file: HTMLElement;
  path: HTMLElement;
  count: HTMLElement;
  orphan: HTMLElement;
  cursor: HTMLElement;
  sync: HTMLElement;
  mode: HTMLElement;
  hint: HTMLElement;
}

/**
 * The webview controller. It is intentionally independent of the VS Code API:
 * the host is reached exclusively through a Transport, which keeps the canvas
 * testable and lets the demo harness provide an in-memory editor.
 */
export class DescriptApp {
  private readonly history = new AnnotationHistory();
  private boot: HTMLElement | null;

  private toolbar: Toolbar | undefined;
  private editor: CanvasEditor | undefined;
  private overlay: AnnotationOverlay | undefined;
  private stage: HTMLElement | undefined;
  private editorHost: HTMLElement | undefined;
  private svg: SVGSVGElement | undefined;
  private drawLayer: HTMLElement | undefined;
  private welcome: HTMLElement | undefined;
  private orphanBanner: HTMLElement | undefined;
  private orphanText: HTMLElement | undefined;
  private toasts: HTMLElement | undefined;
  private status: StatusElements | undefined;
  private inline: InlineEditorState | undefined;
  private resizeObserver: ResizeObserver | undefined;

  private document: DocumentSnapshot | undefined;
  private config: WebviewConfig | undefined;
  private annotations: Annotation[] = [];
  private assetUris: AssetUris = {};
  private revision = 0;
  private docVersion = 0;
  private textLines: string[] = [''];
  private readOnly = false;
  private nativeVisible = false;
  private ready = false;
  private destroyed = false;

  private tool: ToolId = 'select';
  private defaultStyle: AnnotationStyle = createDefaultStyle();
  private styleCustomized = false;
  private selectedId: string | null = null;
  private editingId: string | null = null;
  private showAnnotations = true;
  private welcomeDismissed = false;
  private hint = '';
  private cursorLine = 1;
  private cursorColumn = 0;

  private interaction: Interaction | undefined;
  private draft: Annotation | undefined;
  private lastDrawPoint: StagePoint | undefined;

  private annotationDirty = false;
  private annotationCommitInFlight = false;
  private pendingCommitReason: AnnotationCommitReason = 'other';
  private codeEditInFlight: { editId: string } | undefined;
  private codeEditQueue: QueuedCodeEdit[] = [];
  private suppressEditorChanges = false;
  private cursorNotifyTimer: ReturnType<typeof setTimeout> | undefined;
  private pendingImages = new Map<string, PendingImage>();
  private readonly toastTimers = new Set<ReturnType<typeof setTimeout>>();
  private renderQueued = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly transport: Transport,
  ) {
    this.boot = this.root.querySelector('#boot');
    this.welcomeDismissed = readDismissed();
    this.transport.onMessage((message) => this.handleMessage(message));
    this.transport.send({ type: 'ready' });
  }

  // -------------------------------------------------------------------------
  // Layout
  // -------------------------------------------------------------------------

  private ensureLayout(init: InitMessage): void {
    if (!this.stage) {
      this.root.classList.add('descript-app');
      this.root.removeAttribute('aria-busy');

      this.stage = element('div', 'stage');
      this.stage.tabIndex = -1;
      this.editorHost = element('div');
      this.editorHost.id = 'editor-host';
      this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      this.svg.id = 'overlay';
      this.svg.setAttribute('aria-hidden', 'true');
      this.drawLayer = element('div', 'draw-layer');
      this.drawLayer.id = 'draw-layer';
      this.drawLayer.tabIndex = 0;
      this.drawLayer.setAttribute('aria-label', 'Annotation drawing canvas');
      this.drawLayer.dataset.tool = 'select';
      this.welcome = this.buildWelcome();
      this.orphanBanner = this.buildOrphanBanner();
      this.toasts = element('div', 'toasts');
      this.toasts.setAttribute('aria-live', 'polite');
      this.stage.append(this.editorHost, this.svg, this.drawLayer, this.orphanBanner, this.welcome, this.toasts);

      this.toolbar = new Toolbar(this.root, this.toolbarCallbacks(), this.toolbarState());
      const statusbar = this.buildStatusbar();
      this.root.append(this.stage, statusbar);

      this.editor = new CanvasEditor({
        parent: this.editorHost,
        stage: this.stage,
        text: init.document.text,
        languageId: init.document.languageId,
        config: init.config.editor,
        readOnly: init.readOnly,
        callbacks: {
          onDocChanged: (changes) => this.handleEditorChanges(changes),
          onSelectionChanged: (line, column, selectedLines) => this.handleCursor(line, column, selectedLines),
          onViewportChanged: () => {
            this.scheduleRender();
            this.updateStatus();
          },
        },
      });
      this.overlay = new AnnotationOverlay(this.svg, this.stage, this.editor);

      this.bindCanvasEvents();
      this.bindWindowEvents();
      this.resizeObserver = new ResizeObserver(() => {
        this.scheduleRender();
        requestAnimationFrame(() => {
          this.stage?.style.setProperty('--descript-char-width', `${this.editor?.charWidth ?? 8}px`);
        });
      });
      this.resizeObserver.observe(this.stage);
    }
  }

  private buildWelcome(): HTMLElement {
    const card = element('aside', 'welcome-card');
    card.setAttribute('aria-label', 'Getting started with Descript');
    const eyebrow = element('div', 'welcome-eyebrow');
    eyebrow.textContent = 'Draw on your code';
    const title = document.createElement('h2');
    title.textContent = 'Annotate without leaving the code';
    const copy = document.createElement('p');
    copy.textContent =
      'Sketch a flow, circle a bug, or paste a screenshot. Everything stays anchored to the source as you edit.';
    const actions = element('div', 'welcome-actions');
    const freehand = button('primary-button', 'Start drawing');
    freehand.addEventListener('click', () => {
      this.dismissWelcome();
      this.setTool('pencil');
    });
    const addImage = button('ghost-button', 'Add image');
    addImage.addEventListener('click', () => {
      this.dismissWelcome();
      this.requestAddImage();
    });
    const shortcuts = button('ghost-button', 'Shortcuts');
    shortcuts.addEventListener('click', () => this.toolbar?.toggleHelp());
    const dismiss = button('ghost-button', 'Dismiss');
    dismiss.addEventListener('click', () => this.dismissWelcome());
    actions.append(freehand, addImage, shortcuts, dismiss);
    card.append(eyebrow, title, copy, actions);
    card.hidden = true;
    return card;
  }

  private buildOrphanBanner(): HTMLElement {
    const banner = element('div', 'orphan-banner');
    banner.hidden = true;
    const mark = document.createElement('span');
    mark.innerHTML = icon('warning', 14);
    this.orphanText = element('span');
    const action = button('', 'Re-anchor');
    action.addEventListener('click', () => this.reanchorSelected());
    banner.append(mark, this.orphanText, action);
    return banner;
  }

  private buildStatusbar(): HTMLElement {
    const bar = element('div', 'statusbar');
    bar.setAttribute('role', 'status');
    const file = element('span', 'status-chip is-accent');
    const path = element('span', 'status-hint');
    const count = element('span', 'status-chip');
    const orphan = element('span', 'status-chip is-warning');
    const spacer = element('span', 'spacer');
    const hint = element('span', 'status-hint');
    const cursor = element('span', 'status-chip');
    const mode = element('span', 'status-chip');
    const sync = element('span', 'status-chip');
    bar.append(file, path, count, orphan, spacer, hint, cursor, mode, sync);
    this.status = { file, path, count, orphan, cursor, sync, mode, hint };
    return bar;
  }

  private toolbarState(): ToolbarState {
    const selected = this.selectedAnnotation();
    const style = selected?.style ?? this.defaultStyle;
    return {
      tool: this.tool,
      style,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      layerVisible: this.showAnnotations,
      mode: this.config?.mode ?? 'canvas',
      annotationCount: this.annotations.length,
      orphanedCount: this.orphanedCount(),
      selection: selected
        ? {
            kind: selected.kind,
            line: selected.anchor.line,
            endLine: selected.anchor.endLine,
            orphaned: selected.anchor.orphaned,
          }
        : undefined,
    };
  }

  private toolbarCallbacks() {
    return {
      onTool: (tool: ToolId) => this.setTool(tool),
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onStyleChange: (patch: Partial<AnnotationStyle>, final: boolean) => this.changeStyle(patch, final),
      onToggleLayer: () => this.toggleLayer(),
      onClearAll: () => void this.clearAll(),
      onAddImage: () => this.requestAddImage(),
    };
  }

  // -------------------------------------------------------------------------
  // Host messages
  // -------------------------------------------------------------------------

  private handleMessage(message: HostToWebviewMessage): void {
    if (this.destroyed || !message || typeof message !== 'object') return;
    switch (message.type) {
      case 'init':
        this.applyInit(message);
        break;
      case 'documentChanged':
        this.applyDocumentChanged(message.version, message.changes);
        break;
      case 'documentReset':
        this.applyDocumentReset(message.version, message.text, message.reason);
        break;
      case 'annotationsUpdated':
        this.applyAnnotationsUpdated(message.annotations, message.assetUris, message.revision, message.source);
        break;
      case 'setReadOnly':
        this.readOnly = message.readOnly;
        this.editor?.setReadOnly(message.readOnly);
        this.updateUi();
        if (message.reason) this.hint = message.reason;
        break;
      case 'nativeEditorState':
        this.nativeVisible = message.visible;
        if (this.config) {
          this.config = { ...this.config, mode: message.visible ? 'companion' : 'canvas' };
        }
        this.updateUi();
        break;
      case 'configChanged':
        this.applyConfig(message.config);
        break;
      case 'revealLine':
        this.editor?.scrollToLine(message.line, message.at);
        this.scheduleRender();
        break;
      case 'command':
        this.handleHostCommand(message);
        break;
      case 'toast':
        this.toast(message.level, message.message, message.timeoutMs);
        break;
      case 'editAck':
        this.applyEditAck(message);
        break;
      case 'editRejected':
        this.applyEditRejected(message.reason, message.text, message.version);
        break;
      case 'annotationsAck':
        this.annotationCommitInFlight = false;
        this.revision = Math.max(this.revision, message.revision);
        this.flushAnnotationCommit();
        this.updateUi();
        break;
      case 'annotationsRejected':
        this.applyAnnotationsRejected(message);
        break;
      case 'assetSaved':
        this.finishAssetSave(message.requestId, message.assetPath, message.assetUri, message.mime);
        break;
      case 'assetFailed':
        this.pendingImages.delete(message.requestId);
        this.toast('error', `Could not add the image: ${message.message}`, 6000);
        break;
      case 'insertImage':
        void this.insertImageFromHost(message);
        break;
      default:
        break;
    }
  }

  private applyInit(init: InitMessage): void {
    const first = !this.document;
    this.ensureLayout(init);
    this.config = init.config;
    this.document = init.document;
    this.revision = init.annotationsRevision;
    this.docVersion = init.document.version;
    this.textLines = splitLines(init.document.text);
    this.readOnly = init.readOnly;
    this.nativeVisible = init.nativeEditorVisible;
    this.annotations = init.annotations.map(cloneAnnotation);
    this.assetUris = init.assetUris;
    this.editingId = null;
    this.selectedId =
      init.selectedAnnotationId && this.annotations.some((annotation) => annotation.id === init.selectedAnnotationId)
        ? init.selectedAnnotationId
        : this.selectedId && this.annotations.some((annotation) => annotation.id === this.selectedId)
          ? this.selectedId
          : null;
    this.annotationDirty = false;
    this.annotationCommitInFlight = false;
    this.codeEditInFlight = undefined;
    this.codeEditQueue = [];
    this.pendingCommitReason = 'other';
    this.history.clear();

    if (!this.styleCustomized) {
      this.defaultStyle = createDefaultStyle(init.config.defaultStyle);
    }
    if (this.editor) {
      this.suppressEditorChanges = true;
      try {
        this.editor.setText(init.document.text);
        this.editor.setLanguage(init.document.languageId);
        this.editor.setConfig(init.config.editor, init.readOnly);
      } finally {
        this.suppressEditorChanges = false;
      }
    }
    this.editor?.setReadOnly(init.readOnly);
    this.applyConfig(init.config, false);
    this.ready = true;
    this.hideBoot();
    this.updateUi();
    this.showWelcomeIfAppropriate();
    if (init.readOnlyReason) this.hint = init.readOnlyReason;
    if (!first) this.toast('info', 'Canvas synchronized with the source document.', 2200);
  }

  private applyConfig(config: WebviewConfig, applyDefaultStyle = true): void {
    const wordWrapChanged = this.config?.editor.wordWrap !== config.editor.wordWrap;
    this.config = config;
    this.editor?.setConfig(config.editor, this.readOnly);
    if (wordWrapChanged) this.scheduleRender();
    if (applyDefaultStyle && !this.styleCustomized) {
      this.defaultStyle = createDefaultStyle(config.defaultStyle);
    }
    this.updateUi();
  }

  private applyDocumentChanged(
    version: number,
    changes: Array<{ from: number; to: number; insert: string }>,
  ): void {
    if (!this.editor || !this.ready) return;
    if (this.codeEditInFlight || this.codeEditQueue.length > 0) {
      this.transport.send({ type: 'requestResync' });
      return;
    }
    this.suppressEditorChanges = true;
    try {
      this.editor.applyChanges(changes);
    } finally {
      this.suppressEditorChanges = false;
    }
    this.docVersion = version;
    this.textLines = splitLines(this.editor.getText());
    this.scheduleRender();
    this.updateStatus();
  }

  private applyDocumentReset(version: number, text: string, reason: string): void {
    if (!this.editor) return;
    this.codeEditInFlight = undefined;
    this.codeEditQueue = [];
    this.suppressEditorChanges = true;
    try {
      if (this.editor.getText() !== text) this.editor.setText(text);
    } finally {
      this.suppressEditorChanges = false;
    }
    this.docVersion = version;
    this.textLines = splitLines(text);
    this.scheduleRender();
    this.updateStatus();
    if (reason !== 'resync') this.toast('info', 'The source document changed and the canvas was refreshed.', 2800);
  }

  private applyEditAck(message: EditAckMessage): void {
    if (!this.codeEditInFlight || this.codeEditInFlight.editId !== message.editId) return;
    this.codeEditInFlight = undefined;
    this.docVersion = message.version;
    this.flushCodeEdits();
  }

  private applyEditRejected(reason: string, text?: string, version?: number): void {
    this.codeEditInFlight = undefined;
    this.codeEditQueue = [];
    if (text !== undefined && this.editor) {
      this.suppressEditorChanges = true;
      try {
        this.editor.setText(text);
      } finally {
        this.suppressEditorChanges = false;
      }
      this.docVersion = version ?? this.docVersion;
      this.textLines = splitLines(text);
    }
    this.toast(
      reason === 'readonly' ? 'warn' : 'error',
      reason === 'conflict'
        ? 'The document changed elsewhere. The canvas was refreshed; review your last code edit.'
        : reason === 'readonly'
          ? 'The code editor is active beside the canvas. Edit code there.'
          : 'The code edit could not be applied. The canvas was refreshed.',
      5000,
    );
    this.scheduleRender();
  }

  private applyAnnotationsUpdated(
    annotations: Annotation[],
    assetUris: AssetUris,
    revision: number,
    source: string,
  ): void {
    if (this.annotationDirty || this.annotationCommitInFlight) {
      // Local annotations are ahead of the host. A conflict response will give
      // us the authoritative snapshot; applying this older one would lose work.
      return;
    }
    if (revision <= this.revision) {
      this.assetUris = { ...this.assetUris, ...assetUris };
      this.updateUi();
      return;
    }
    this.annotations = annotations.map(cloneAnnotation);
    this.assetUris = assetUris;
    this.revision = revision;
    if (this.selectedId && !this.annotations.some((annotation) => annotation.id === this.selectedId)) {
      this.selectedId = null;
    }
    if (this.editingId && source !== 'anchor') {
      const editing = this.annotations.find((annotation) => annotation.id === this.editingId);
      if (!editing) this.cancelInlineEditor();
    }
    this.updateUi();
  }

  private applyAnnotationsRejected(
    message: Extract<HostToWebviewMessage, { type: 'annotationsRejected' }>,
  ): void {
    this.annotationCommitInFlight = false;
    this.annotationDirty = false;
    if (message.annotations) {
      this.annotations = message.annotations.map(cloneAnnotation);
      if (message.assetUris) this.assetUris = message.assetUris;
      if (message.revision !== undefined) this.revision = message.revision;
      if (this.selectedId && !this.annotations.some((annotation) => annotation.id === this.selectedId)) {
        this.selectedId = null;
      }
      if (this.editingId && !this.annotations.some((annotation) => annotation.id === this.editingId)) {
        this.cancelInlineEditor();
      }
    }
    const copy =
      message.reason === 'readonly'
        ? 'Annotations cannot be changed in this mode.'
        : message.reason === 'conflict'
          ? message.message ?? 'Annotations changed elsewhere. The canvas was refreshed.'
          : message.message ?? 'The annotation change could not be saved.';
    this.toast(message.reason === 'conflict' ? 'warn' : 'error', copy, 5200);
    this.updateUi();
  }

  private handleHostCommand(message: HostCommandMessage): void {
    switch (message.command) {
      case 'toggleDrawingMode':
        this.setTool(this.tool === 'select' ? 'pencil' : 'select');
        break;
      case 'toggleAnnotationLayer':
        this.toggleLayer();
        break;
      case 'undo':
        this.undo();
        break;
      case 'redo':
        this.redo();
        break;
      case 'addImage':
        this.requestAddImage();
        break;
      case 'reanchorSelection':
        this.reanchorSelected();
        break;
      case 'selectAnnotation':
        if (message.annotationId) this.selectAnnotation(message.annotationId, true);
        break;
      case 'focus':
        this.focusCanvas();
        break;
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Code editing
  // -------------------------------------------------------------------------

  private handleEditorChanges(changes: EditorChange[]): void {
    if (!this.editor) return;
    this.textLines = splitLines(this.editor.getText());
    if (this.suppressEditorChanges || changes.length === 0) {
      this.scheduleRender();
      return;
    }
    if (this.readOnly) return;
    this.codeEditQueue.push({ changes });
    this.flushCodeEdits();
  }

  private flushCodeEdits(): void {
    if (this.codeEditInFlight || !this.editor) return;
    const next = this.codeEditQueue.shift();
    if (!next) return;
    const editId = newId();
    this.codeEditInFlight = { editId };
    const message: WebviewToHostMessage = {
      type: 'applyEdit',
      editId,
      baseVersion: this.docVersion,
      changes: next.changes,
    };
    this.transport.send(message);
  }

  private handleCursor(line: number, column: number, selectedLines: number): void {
    this.cursorLine = line;
    this.cursorColumn = column;
    this.updateStatus();
    if (this.cursorNotifyTimer) clearTimeout(this.cursorNotifyTimer);
    this.cursorNotifyTimer = setTimeout(() => {
      this.transport.send({
        type: 'cursorChanged',
        line: this.cursorLine,
        column: this.cursorColumn,
        selectionLine: selectedLines > 0 ? selectedLines : undefined,
      });
    }, 120);
  }

  // -------------------------------------------------------------------------
  // Annotation commits
  // -------------------------------------------------------------------------

  private markAnnotationsDirty(reason: AnnotationCommitReason): void {
    this.annotationDirty = true;
    this.pendingCommitReason = reason;
    this.flushAnnotationCommit();
    this.updateUi();
  }

  private flushAnnotationCommit(): void {
    if (!this.ready || this.annotationDirty === false || this.annotationCommitInFlight) {
      this.updateUi();
      return;
    }
    this.annotationDirty = false;
    this.annotationCommitInFlight = true;
    this.transport.send({
      type: 'annotationsCommit',
      annotations: this.annotations,
      baseRevision: this.revision,
      reason: this.pendingCommitReason,
    });
    this.updateUi();
  }

  // -------------------------------------------------------------------------
  // Selection, tools, and style
  // -------------------------------------------------------------------------

  private selectedAnnotation(): Annotation | undefined {
    return this.selectedId ? this.annotations.find((annotation) => annotation.id === this.selectedId) : undefined;
  }

  private selectAnnotation(id: string | null, reveal = false): void {
    this.selectedId = id;
    if (id) {
      const annotation = this.annotations.find((entry) => entry.id === id);
      if (annotation && reveal) this.editor?.scrollToLine(annotation.anchor.line, 'center');
      this.transport.send({ type: 'selectAnnotation', annotationId: id });
    } else {
      this.transport.send({ type: 'selectAnnotation', annotationId: null });
    }
    this.updateUi();
  }

  private setTool(tool: ToolId): void {
    if (!this.drawLayer) return;
    this.tool = tool;
    const drawing = tool !== 'select';
    this.drawLayer.classList.toggle('is-active', drawing);
    this.drawLayer.dataset.tool = tool;
    if (drawing) {
      this.dismissWelcome();
      this.drawLayer.focus();
    }
    this.toolbar?.closeOverlays();
    this.updateUi();
  }

  private toggleLayer(): void {
    this.showAnnotations = !this.showAnnotations;
    if (!this.showAnnotations && this.tool !== 'select') this.setTool('select');
    this.scheduleRender();
    this.updateUi();
    this.toast('info', this.showAnnotations ? 'Annotation layer shown.' : 'Annotation layer hidden.', 1800);
  }

  private changeStyle(patch: Partial<AnnotationStyle>, final: boolean): void {
    const selected = this.selectedAnnotation();
    if (!selected) {
      this.styleCustomized = true;
      this.defaultStyle = createDefaultStyle({ ...this.defaultStyle, ...patch });
      this.updateUi();
      return;
    }
    this.history.push(this.annotations, 'Style', 1800);
    const style: AnnotationStyle = { ...selected.style, ...patch };
    if (patch.stroke) style.stroke = normalizeHexColor(patch.stroke, style.stroke);
    if (patch.fill) style.fill = normalizeHexColor(patch.fill, style.fill ?? style.stroke);
    const next = { ...selected, style, updatedAt: nowIso() };
    this.annotations = this.annotations.map((annotation) => (annotation.id === selected.id ? next : annotation));
    this.scheduleRender();
    this.updateUi();
    if (final) this.markAnnotationsDirty('style');
  }

  private clearAll(): void {
    if (this.annotations.length === 0) return;
    this.history.push(this.annotations, 'Clear all');
    this.annotations = [];
    this.selectedId = null;
    this.setTool('select');
    this.markAnnotationsDirty('delete');
    this.toast('info', 'All annotations removed. Use Undo to restore them.', 2600);
  }

  private undo(): boolean {
    const previous = this.history.undo(this.annotations);
    if (!previous) {
      this.toast('info', 'There are no annotation changes to undo.', 1800);
      return false;
    }
    this.cancelInlineEditor();
    this.annotations = previous.map(cloneAnnotation);
    if (this.selectedId && !this.annotations.some((annotation) => annotation.id === this.selectedId)) {
      this.selectedId = null;
    }
    this.markAnnotationsDirty('undo');
    this.scheduleRender();
    return true;
  }

  private redo(): boolean {
    const next = this.history.redo(this.annotations);
    if (!next) {
      this.toast('info', 'There are no annotation changes to redo.', 1800);
      return false;
    }
    this.cancelInlineEditor();
    this.annotations = next.map(cloneAnnotation);
    if (this.selectedId && !this.annotations.some((annotation) => annotation.id === this.selectedId)) {
      this.selectedId = null;
    }
    this.markAnnotationsDirty('redo');
    this.scheduleRender();
    return true;
  }

  private deleteSelected(): void {
    const selected = this.selectedAnnotation();
    if (!selected) return;
    this.history.push(this.annotations, 'Delete');
    this.annotations = this.annotations.filter((annotation) => annotation.id !== selected.id);
    this.selectedId = null;
    this.transport.send({ type: 'selectAnnotation', annotationId: null });
    this.markAnnotationsDirty('delete');
    this.scheduleRender();
  }

  private reanchorSelected(): void {
    const selected = this.selectedAnnotation();
    if (!selected || !this.editor) {
      this.toast('info', 'Select an annotation first, then place the cursor on the line it should follow.', 3400);
      return;
    }
    this.transport.send({
      type: 'reanchorAnnotation',
      annotationId: selected.id,
      line: Math.max(1, this.cursorLine),
      column: Math.max(0, this.cursorColumn),
    });
    this.hint = 'Re-anchoring to the cursor…';
    this.updateStatus();
  }

  // -------------------------------------------------------------------------
  // Drawing interactions
  // -------------------------------------------------------------------------

  private bindCanvasEvents(): void {
    if (!this.stage || !this.svg || !this.drawLayer) return;
    this.drawLayer.addEventListener('pointerdown', (event) => this.onDrawPointerDown(event));
    this.svg.addEventListener('pointerdown', (event) => this.onSelectPointerDown(event));
    this.svg.addEventListener('dblclick', (event) => this.onCanvasDoubleClick(event));
    this.stage.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.stage.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.stage.addEventListener('pointercancel', () => this.cancelInteraction());
    this.stage.addEventListener('dragover', (event) => {
      if (!hasImageTransfer(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      this.stage?.classList.add('is-drop-target');
    });
    this.stage.addEventListener('dragleave', (event) => {
      if (event.target === this.stage) this.stage?.classList.remove('is-drop-target');
    });
    this.stage.addEventListener('drop', (event) => {
      this.stage?.classList.remove('is-drop-target');
      if (!event.dataTransfer) return;
      const images = [...event.dataTransfer.files].filter((file) => file.type.startsWith('image/'));
      if (images.length === 0) return;
      event.preventDefault();
      void this.importImageFiles(images);
    });
  }

  private bindWindowEvents(): void {
    window.addEventListener('keydown', (event) => this.onKeyDown(event));
    window.addEventListener('paste', (event) => {
      if (this.isTypingTarget(event.target)) return;
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const files = [...clipboard.files].filter((file) => file.type.startsWith('image/'));
      if (files.length === 0) return;
      event.preventDefault();
      void this.importImageFiles(files);
    });
    window.addEventListener('dragover', (event) => {
      if (!this.stage?.classList.contains('is-drop-target')) event.preventDefault();
    });
    window.addEventListener('drop', (event) => {
      if (!this.stage?.contains(event.target as Node)) event.preventDefault();
    });
  }

  private onDrawPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !this.editor || !this.drawLayer) return;
    event.preventDefault();
    this.dismissWelcome();
    this.toolbar?.closeOverlays();
    this.drawLayer.focus();
    this.stage?.setPointerCapture(event.pointerId);
    const point = this.stagePoint(event);

    if (this.tool === 'eraser') {
      this.interaction = { kind: 'erase', before: [...this.annotations], removed: new Set() };
      this.eraseAt(event.clientX, event.clientY);
      return;
    }
    const kind = kindFromTool(this.tool);
    if (!kind) return;
    this.interaction = {
      kind: 'draw',
      tool: kind,
      start: point,
      current: point,
      points: [point],
      shift: event.shiftKey,
      before: [...this.annotations],
    };
    this.lastDrawPoint = point;
    this.updateDraft();
  }

  private onSelectPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !this.overlay || !this.editor || !this.svg) return;
    event.preventDefault();
    this.dismissWelcome();
    this.toolbar?.closeOverlays();
    const handle = this.overlay.handleFromTarget(event.target);
    const targetId = this.overlay.annotationIdFromTarget(event.target);
    const selected = this.selectedAnnotation();
    if (handle && selected) {
      this.svg.setPointerCapture(event.pointerId);
      this.interaction = {
        kind: 'resize',
        handle,
        start: this.stagePoint(event),
        current: this.stagePoint(event),
        original: cloneAnnotation(selected),
        before: [...this.annotations],
        changed: false,
        shift: event.shiftKey,
      };
      return;
    }
    const hit = targetId ? this.annotations.find((annotation) => annotation.id === targetId) : this.overlay.hitTest(event.clientX, event.clientY, this.annotations);
    if (!hit) {
      this.selectAnnotation(null);
      return;
    }
    this.selectAnnotation(hit.id);
    this.svg.setPointerCapture(event.pointerId);
    this.interaction = {
      kind: 'move',
      start: this.stagePoint(event),
      current: this.stagePoint(event),
      original: cloneAnnotation(hit),
      before: [...this.annotations],
      changed: false,
      shift: event.shiftKey,
    };
  }

  private onCanvasDoubleClick(event: MouseEvent): void {
    if (!this.overlay) return;
    const targetId = this.overlay.annotationIdFromTarget(event.target);
    if (!targetId) return;
    const annotation = this.annotations.find((entry) => entry.id === targetId);
    if (!annotation) return;
    this.selectAnnotation(annotation.id);
    if (annotation.kind === 'text' || annotation.kind === 'note') {
      event.preventDefault();
      this.openTextEditor(annotation, false);
    } else if (annotation.kind === 'image') {
      this.toast('info', 'Images are moved and resized with the Select tool. Paste or drop to add a new one.', 3200);
    }
  }

  private onPointerMove(event: PointerEvent): void {
    if (!this.interaction || !this.editor) return;
    event.preventDefault();
    const point = this.stagePoint(event);
    switch (this.interaction.kind) {
      case 'draw': {
        this.interaction.current = point;
        this.interaction.shift = event.shiftKey;
        if (this.interaction.tool === 'pencil') {
          const last = this.lastDrawPoint;
          if (!last || Math.hypot(point.x - last.x, point.y - last.y) >= 1.6) {
            this.interaction.points.push(point);
            this.lastDrawPoint = point;
          }
        }
        this.updateDraft();
        break;
      }
      case 'erase':
        this.eraseAt(event.clientX, event.clientY);
        break;
      case 'move':
        this.moveAnnotation(point, event.shiftKey);
        break;
      case 'resize':
        this.resizeAnnotation(point, event.shiftKey);
        break;
      default:
        break;
    }
  }

  private onPointerUp(event: PointerEvent): void {
    const interaction = this.interaction;
    if (!interaction) return;
    this.interaction = undefined;
    switch (interaction.kind) {
      case 'draw':
        this.finishDraw(interaction);
        break;
      case 'erase':
        if (interaction.removed.size > 0) {
          this.history.push(interaction.before, 'Erase');
          this.markAnnotationsDirty('delete');
        }
        this.scheduleRender();
        break;
      case 'move':
      case 'resize':
        if (interaction.changed) {
          this.history.push(interaction.before, interaction.kind === 'move' ? 'Move' : 'Resize');
          this.markAnnotationsDirty('other');
        }
        this.scheduleRender();
        break;
      default:
        break;
    }
    this.stage?.focus({ preventScroll: true });
    try {
      this.stage?.releasePointerCapture(event.pointerId);
      this.svg?.releasePointerCapture(event.pointerId);
    } catch {
      // Pointer capture may already have been released by the browser.
    }
  }

  private cancelInteraction(): void {
    const interaction = this.interaction;
    this.interaction = undefined;
    this.draft = undefined;
    if (interaction && (interaction.kind === 'move' || interaction.kind === 'resize')) {
      this.annotations = interaction.before;
    }
    this.scheduleRender();
  }

  private updateDraft(): void {
    if (!this.interaction || this.interaction.kind !== 'draw' || !SHAPE_TOOLS.has(this.interaction.tool)) return;
    const { tool, start, current, points, shift } = this.interaction;
    if (tool === 'text' || tool === 'note') return;
    let end = current;
    if (shift) end = constrainPoint(tool, start, current);
    if (tool === 'pencil') {
      this.draft = this.buildDraft(tool, points, shift);
    } else {
      this.draft = this.buildDraft(tool, [start, end], shift);
    }
    this.scheduleRender();
  }

  private finishDraw(interaction: DrawInteraction): void {
    if (!this.editor) return;
    const moved = Math.hypot(interaction.current.x - interaction.start.x, interaction.current.y - interaction.start.y) > 3;
    if (!moved && (interaction.tool === 'pencil' || interaction.tool === 'line' || interaction.tool === 'arrow' || interaction.tool === 'rectangle' || interaction.tool === 'ellipse')) {
      this.draft = undefined;
      this.scheduleRender();
      return;
    }
    let draft = this.draft;
    this.draft = undefined;
    if (interaction.tool === 'text' || interaction.tool === 'note') {
      draft = this.buildTextDraft(interaction.tool, interaction.start, interaction.current, moved);
    }
    if (!draft) {
      this.scheduleRender();
      return;
    }
    let annotation = { ...draft, id: newId(), createdAt: nowIso(), updatedAt: nowIso() };
    annotation = this.ensureAnchor(annotation);
    this.annotations = [...this.annotations, annotation];
    this.selectedId = annotation.id;
    this.setTool('select');
    if (interaction.tool === 'text' || interaction.tool === 'note') {
      this.openTextEditor(annotation, true, interaction.before);
    } else {
      this.history.push(interaction.before, `Draw ${shapeLabel(interaction.tool)}`);
      this.markAnnotationsDirty('draw');
    }
    this.scheduleRender();
  }

  private buildDraft(tool: ShapeKind, points: StagePoint[], shift: boolean): Annotation | undefined {
    if (!this.editor || !this.stage) return undefined;
    if (points.length === 0) return undefined;
    const constrained = shift && (tool === 'line' || tool === 'arrow')
      ? [points[0] as StagePoint, constrainPoint(tool, points[0] as StagePoint, points[points.length - 1] as StagePoint)]
      : points;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const point of constrained) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    if (tool !== 'pencil') {
      const inset = 2;
      if (maxX - minX < inset) {
        minX -= inset / 2;
        maxX += inset / 2;
      }
      if (maxY - minY < inset) {
        minY -= inset / 2;
        maxY += inset / 2;
      }
    }
    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(this.stage.clientWidth, maxX);
    maxY = Math.min(this.stage.clientHeight, maxY);
    const widthPx = Math.max(2, maxX - minX);
    const heightPx = Math.max(2, maxY - minY);
    const topLine = this.editor.lineAtClientY(this.stage.getBoundingClientRect().top + minY);
    const bottomLine = this.editor.lineAtClientY(this.stage.getBoundingClientRect().top + maxY);
    const metrics = this.editor.lineMetrics(topLine);
    if (!metrics) return undefined;
    const charWidth = Math.max(1, this.editor.charWidth);
    const lineHeight = Math.max(1, this.editor.lineHeight);
    const annotationPoints: Point[] | undefined = (tool === 'pencil' || tool === 'line' || tool === 'arrow')
      ? constrained.map((point) => ({
          x: clamp((point.x - minX) / widthPx, 0, 1),
          y: clamp((point.y - minY) / heightPx, 0, 1),
        }))
      : undefined;
    const style = createDefaultStyle(this.defaultStyle);
    const anchor = captureLineAnchor(this.textLines, topLine, Math.max(topLine, bottomLine));
    return {
      id: '__draft',
      kind: tool,
      anchor,
      x: (minX - metrics.left) / charWidth,
      y: (minY - metrics.top) / lineHeight,
      width: Math.max(MIN_WIDTH, widthPx / charWidth),
      height: Math.max(MIN_HEIGHT, heightPx / lineHeight),
      points: annotationPoints,
      style,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
  }

  private buildTextDraft(tool: ShapeKind, start: StagePoint, current: StagePoint, moved: boolean): Annotation | undefined {
    if (!this.editor || !this.stage) return undefined;
    const charWidth = Math.max(1, this.editor.charWidth);
    const lineHeight = Math.max(1, this.editor.lineHeight);
    const stageRect = this.stage.getBoundingClientRect();
    let left = start.x;
    let top = start.y;
    let widthPx = moved ? Math.max(80, Math.abs(current.x - start.x)) : (tool === 'note' ? 260 : 220);
    let heightPx = moved ? Math.max(44, Math.abs(current.y - start.y)) : (tool === 'note' ? 118 : 44);
    if (moved) {
      left = Math.min(start.x, current.x);
      top = Math.min(start.y, current.y);
    }
    widthPx = Math.min(widthPx, this.stage.clientWidth - left - 8);
    heightPx = Math.min(heightPx, this.stage.clientHeight - top - 8);
    left = clamp(left, 0, Math.max(0, this.stage.clientWidth - 60));
    top = clamp(top, 0, Math.max(0, this.stage.clientHeight - 30));
    const line = this.editor.lineAtClientY(stageRect.top + top);
    const bottomLine = this.editor.lineAtClientY(stageRect.top + top + heightPx);
    const metrics = this.editor.lineMetrics(line);
    if (!metrics) return undefined;
    const anchor = captureLineAnchor(this.textLines, line, Math.max(line, bottomLine));
    return {
      id: '__draft',
      kind: tool,
      anchor,
      x: (left - metrics.left) / charWidth,
      y: (top - metrics.top) / lineHeight,
      width: Math.max(4, widthPx / charWidth),
      height: Math.max(1, heightPx / lineHeight),
      text: '',
      style: createDefaultStyle(this.defaultStyle),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
  }

  private ensureAnchor(annotation: Annotation): Annotation {
    if (!this.document) return annotation;
    const line = clamp(Math.floor(annotation.anchor.line), 1, Math.max(1, this.textLines.length));
    const endLine = clamp(Math.floor(annotation.anchor.endLine), line, Math.max(1, this.textLines.length));
    return {
      ...annotation,
      anchor: {
        ...captureLineAnchor(this.textLines, line, endLine),
        confidence: 1,
      },
    };
  }

  private moveAnnotation(point: StagePoint, shift: boolean): void {
    if (!this.interaction || this.interaction.kind !== 'move' || !this.editor) return;
    const interaction = this.interaction;
    let dx = (point.x - interaction.start.x) / Math.max(1, this.editor.charWidth);
    let dy = (point.y - interaction.start.y) / Math.max(1, this.editor.lineHeight);
    if (shift) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const next: Annotation = {
      ...interaction.original,
      x: interaction.original.x + dx,
      y: interaction.original.y + dy,
      updatedAt: nowIso(),
    };
    if (interaction.original.kind === 'text' || interaction.original.kind === 'note' || interaction.original.kind === 'image') {
      next.anchor = {
        ...interaction.original.anchor,
        endLine: Math.min(
          Math.max(1, this.textLines.length),
          next.anchor.line + Math.max(0, Math.ceil(next.height + Math.max(0, next.y))),
        ),
      };
    }
    interaction.changed = Math.hypot(dx, dy) > 0.01;
    this.annotations = this.annotations.map((annotation) => (annotation.id === next.id ? next : annotation));
    this.scheduleRender();
  }

  private resizeAnnotation(point: StagePoint, shift: boolean): void {
    if (!this.interaction || this.interaction.kind !== 'resize' || !this.editor) return;
    const interaction = this.interaction;
    const { original, handle } = interaction;
    const dx = (point.x - interaction.start.x) / Math.max(1, this.editor.charWidth);
    const dy = (point.y - interaction.start.y) / Math.max(1, this.editor.lineHeight);
    let { x, y, width, height } = original;
    if (handle.includes('e')) width = Math.max(MIN_WIDTH, original.width + dx);
    if (handle.includes('w')) {
      width = Math.max(MIN_WIDTH, original.width - dx);
      x = original.x + (original.width - width);
    }
    if (handle.includes('s')) height = Math.max(MIN_HEIGHT, original.height + dy);
    if (handle.includes('n')) {
      height = Math.max(MIN_HEIGHT, original.height - dy);
      y = original.y + (original.height - height);
    }
    if (shift && (handle === 'nw' || handle === 'ne' || handle === 'se' || handle === 'sw')) {
      const ratio = original.height > 0 ? original.width / original.height : 1;
      if (Math.abs(width - original.width) > Math.abs(height - original.height)) {
        height = Math.max(MIN_HEIGHT, width / Math.max(0.01, ratio));
      } else {
        width = Math.max(MIN_WIDTH, height * ratio);
      }
      if (handle.includes('w')) x = original.x + original.width - width;
      if (handle.includes('n')) y = original.y + original.height - height;
    }
    const next: Annotation = { ...original, x, y, width, height, updatedAt: nowIso() };
    interaction.changed = Math.abs(dx) + Math.abs(dy) > 0.01;
    this.annotations = this.annotations.map((annotation) => (annotation.id === next.id ? next : annotation));
    this.scheduleRender();
  }

  private eraseAt(clientX: number, clientY: number): void {
    if (!this.overlay || !this.interaction || this.interaction.kind !== 'erase') return;
    const annotation = this.overlay.hitTest(clientX, clientY, this.annotations);
    if (!annotation) return;
    this.interaction.removed.add(annotation.id);
    this.annotations = this.annotations.filter((entry) => entry.id !== annotation.id);
    if (this.selectedId === annotation.id) this.selectedId = null;
    this.scheduleRender();
  }

  // -------------------------------------------------------------------------
  // Text and notes
  // -------------------------------------------------------------------------

  private openTextEditor(annotation: Annotation, isNew: boolean, before?: Annotation[]): void {
    if (!this.editor || !this.stage || !this.overlay) return;
    this.cancelInlineEditor();
    const rect = this.overlay.rectFor(annotation);
    if (!rect) {
      if (isNew) this.annotations = this.annotations.filter((entry) => entry.id !== annotation.id);
      this.toast('warn', 'Scroll the annotation into view before adding text.', 2800);
      return;
    }
    const textarea = document.createElement('textarea');
    textarea.className = `inline-text-editor${annotation.kind === 'note' ? ' is-note' : ''}`;
    textarea.value = annotation.text ?? '';
    textarea.placeholder = annotation.kind === 'note' ? 'Write a note…' : 'Type annotation text…';
    textarea.spellcheck = false;
    const fontScale = this.config?.annotationFontScale ?? 1;
    textarea.style.left = `${Math.max(4, rect.left)}px`;
    textarea.style.top = `${Math.max(4, rect.top)}px`;
    textarea.style.width = `${Math.max(90, Math.min(rect.width, (this.stage.clientWidth || 600) - 20))}px`;
    textarea.style.height = `${Math.max(42, rect.height)}px`;
    textarea.style.fontSize = `${Math.max(9, annotation.style.fontSize * fontScale)}px`;
    textarea.style.zIndex = '40';
    this.stage.append(textarea);
    this.editingId = annotation.id;
    this.selectedId = annotation.id;
    this.inline = {
      annotationId: annotation.id,
      isNew,
      original: cloneAnnotation(annotation),
      before: before ? [...before] : [...this.annotations],
      textarea,
      closing: false,
    };
    textarea.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.cancelInlineEditor();
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        const commitWithEnter = annotation.kind === 'text' || event.ctrlKey || event.metaKey;
        if (commitWithEnter) {
          event.preventDefault();
          this.commitInlineEditor();
        }
      }
      event.stopPropagation();
    });
    textarea.addEventListener('blur', () => {
      if (this.inline === undefined) return;
      requestAnimationFrame(() => {
        if (this.inline?.textarea === textarea) this.commitInlineEditor();
      });
    });
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      textarea.style.height = `${Math.min(
        this.stage?.clientHeight ?? 400,
        Math.max(42, textarea.scrollHeight + 4),
      )}px`;
    });
    this.scheduleRender();
  }

  private commitInlineEditor(): void {
    const state = this.inline;
    if (!state || state.closing) return;
    const text = state.textarea.value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').slice(0, 20_000);
    state.closing = true;
    this.closeInlineEditor();
    const existing = this.annotations.find((annotation) => annotation.id === state.annotationId);
    if (!existing) return;
    if (text.trim().length === 0) {
      if (state.isNew) {
        this.annotations = this.annotations.filter((annotation) => annotation.id !== state.annotationId);
        this.selectedId = null;
        this.scheduleRender();
        return;
      }
      this.history.push(state.before, 'Delete text');
      this.annotations = this.annotations.filter((annotation) => annotation.id !== state.annotationId);
      this.selectedId = null;
      this.markAnnotationsDirty('delete');
      this.scheduleRender();
      return;
    }
    this.history.push(state.before, state.isNew ? `Draw ${shapeLabel(existing.kind)}` : 'Edit text');
    const next: Annotation = { ...existing, text, updatedAt: nowIso() };
    this.annotations = this.annotations.map((annotation) => (annotation.id === next.id ? next : annotation));
    this.selectedId = next.id;
    this.markAnnotationsDirty(state.isNew ? 'draw' : 'text');
    this.scheduleRender();
  }

  private cancelInlineEditor(): void {
    const state = this.inline;
    if (!state) return;
    state.closing = true;
    this.closeInlineEditor();
    if (state.isNew) {
      this.annotations = this.annotations.filter((annotation) => annotation.id !== state.annotationId);
      if (this.selectedId === state.annotationId) this.selectedId = null;
    } else {
      this.annotations = this.annotations.map((annotation) =>
        annotation.id === state.annotationId ? cloneAnnotation(state.original) : annotation,
      );
    }
    this.scheduleRender();
  }

  private closeInlineEditor(): void {
    const state = this.inline;
    this.inline = undefined;
    this.editingId = null;
    if (state) state.textarea.remove();
    this.scheduleRender();
  }

  // -------------------------------------------------------------------------
  // Images
  // -------------------------------------------------------------------------

  private requestAddImage(): void {
    this.dismissWelcome();
    this.transport.send({ type: 'requestAddImage' });
    this.toast('info', 'Choose an image to add to the canvas.', 2000);
  }

  private async importImageFiles(files: File[]): Promise<void> {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      const maxBytes = Math.max(1, this.config?.maxAssetSizeMB ?? 15) * 1024 * 1024;
      if (file.size > maxBytes) {
        this.toast('error', `"${file.name || 'Image'}" is too large. The limit is ${this.config?.maxAssetSizeMB ?? 15} MB.`, 6000);
        continue;
      }
      try {
        const data = await readFileAsBase64(file);
        const requestId = newId();
        const cursor = this.editor?.getCursor() ?? { line: 1, column: 0 };
        const aspect = await imageAspectFromFile(file);
        this.pendingImages.set(requestId, {
          requestId,
          line: cursor.line,
          column: cursor.column,
          aspect,
        });
        this.transport.send({
          type: 'saveAsset',
          requestId,
          dataBase64: data,
          mime: file.type,
          fileName: file.name,
        });
        this.hint = 'Saving image…';
        this.updateStatus();
      } catch (error) {
        this.toast('error', `Could not read the image: ${error instanceof Error ? error.message : String(error)}`, 6000);
      }
    }
  }

  private finishAssetSave(requestId: string, assetPath: string, assetUri: string, mime: string): void {
    const pending = this.pendingImages.get(requestId);
    this.pendingImages.delete(requestId);
    if (!pending) return;
    this.assetUris = { ...this.assetUris, [assetPath]: assetUri };
    void this.insertImageAnnotation(assetPath, assetUri, mime, pending.aspect, pending.line, pending.column);
  }

  private async insertImageFromHost(message: InsertImageMessage): Promise<void> {
    this.assetUris = { ...this.assetUris, [message.assetPath]: message.assetUri };
    const cursor = this.editor?.getCursor() ?? { line: 1, column: 0 };
    await this.insertImageAnnotation(message.assetPath, message.assetUri, message.mime, message.aspect, cursor.line, cursor.column);
  }

  private async insertImageAnnotation(
    assetPath: string,
    assetUri: string,
    mime: string,
    aspect: number | undefined,
    line: number,
    column: number,
  ): Promise<void> {
    if (!this.editor || !this.stage) return;
    const charWidth = Math.max(1, this.editor.charWidth);
    const lineHeight = Math.max(1, this.editor.lineHeight);
    const safeAspect = aspect && aspect > 0 ? aspect : await loadImageAspect(assetUri);
    const maxWidthColumns = Math.max(12, Math.floor((this.stage.clientWidth - 80) / charWidth));
    const width = Math.max(12, Math.min(46, maxWidthColumns));
    let height = (width * charWidth) / Math.max(0.05, safeAspect) / lineHeight;
    height = clamp(height, 1.5, 36);
    const safeLine = clamp(line, 1, Math.max(1, this.textLines.length));
    const endLine = clamp(safeLine + Math.max(0, Math.ceil(height)), safeLine, Math.max(1, this.textLines.length));
    const x = Math.max(-4, Math.min(column, 80));
    const annotation: Annotation = {
      id: newId(),
      kind: 'image',
      anchor: captureLineAnchor(this.textLines, safeLine, endLine),
      x,
      y: 0.1,
      width,
      height,
      assetPath,
      assetMime: mime || 'image/png',
      assetAspect: safeAspect,
      style: createDefaultStyle(this.defaultStyle),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    this.history.push(this.annotations, 'Add image');
    this.annotations = [...this.annotations, annotation];
    this.assetUris = { ...this.assetUris, [assetPath]: assetUri };
    this.selectedId = annotation.id;
    this.assetUris = { ...this.assetUris };
    this.setTool('select');
    this.markAnnotationsDirty('import');
    this.editor?.scrollToLine(safeLine, 'center');
    this.scheduleRender();
    this.hint = 'Image added. Drag it to position it, or pull a corner to resize.';
    this.updateStatus();
  }

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  private onKeyDown(event: KeyboardEvent): void {
    if (this.inline || this.isTypingTarget(event.target)) {
      if (event.key === 'Escape') {
        this.toolbar?.closeOverlays();
        this.selectAnnotation(null);
        (event.target as HTMLElement | null)?.blur();
      }
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.shiftKey && event.key.toLowerCase() === 'z') {
      if (this.history.canUndo) {
        event.preventDefault();
        this.undo();
        return;
      }
    }
    if ((mod && event.shiftKey && event.key.toLowerCase() === 'z') || (mod && event.key.toLowerCase() === 'y')) {
      if (this.history.canRedo) {
        event.preventDefault();
        this.redo();
        return;
      }
    }
    if (mod || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'escape') {
      event.preventDefault();
      this.toolbar?.closeOverlays();
      if (this.interaction) this.cancelInteraction();
      if (this.selectedId) this.selectAnnotation(null);
      else if (this.tool !== 'select') this.setTool('select');
      return;
    }
    if (key === 'delete' || key === 'backspace') {
      if (this.selectedId) {
        event.preventDefault();
        this.deleteSelected();
      }
      return;
    }
    if (key === 'enter' && this.selectedId) {
      const selected = this.selectedAnnotation();
      if (selected && (selected.kind === 'text' || selected.kind === 'note')) {
        event.preventDefault();
        this.openTextEditor(selected, false);
      }
      return;
    }
    if (key === '?' || (key === '/' && event.shiftKey)) {
      event.preventDefault();
      this.toolbar?.toggleHelp();
      return;
    }
    if (key === ' ' && !(event.target instanceof Element && event.target.closest('button, a, select'))) {
      event.preventDefault();
      this.focusCanvas();
      return;
    }
    if (TOOL_SHORTCUTS[key]) {
      event.preventDefault();
      this.setTool(TOOL_SHORTCUTS[key] as ToolId);
      return;
    }
    if (this.selectedId && (key === 'arrowleft' || key === 'arrowright' || key === 'arrowup' || key === 'arrowdown')) {
      event.preventDefault();
      this.nudgeSelected(key, event.shiftKey ? 5 : 1);
    }
  }

  private nudgeSelected(direction: string, amount: number): void {
    const selected = this.selectedAnnotation();
    if (!selected) return;
    const dx = direction === 'arrowleft' ? -amount : direction === 'arrowright' ? amount : 0;
    const dy = direction === 'arrowup' ? -amount : direction === 'arrowdown' ? amount : 0;
    this.history.push(this.annotations, 'Nudge', 900);
    const next: Annotation = { ...selected, x: selected.x + dx, y: selected.y + dy, updatedAt: nowIso() };
    this.annotations = this.annotations.map((annotation) => (annotation.id === next.id ? next : annotation));
    this.markAnnotationsDirty('other');
    this.scheduleRender();
  }

  private focusCanvas(): void {
    if (this.tool !== 'select' && this.drawLayer) this.drawLayer.focus();
    else this.editor?.focus();
  }

  // -------------------------------------------------------------------------
  // Rendering and status
  // -------------------------------------------------------------------------

  private scheduleRender(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.render();
    });
  }

  private render(): void {
    if (!this.overlay || !this.editor) return;
    const scale = this.config?.annotationFontScale ?? 1;
    this.overlay.render(this.annotations, {
      selectedId: this.showAnnotations ? this.selectedId : null,
      editingId: this.editingId,
      showAnnotations: this.showAnnotations,
      assetUris: this.assetUris,
      fontScale: scale,
      draft: this.draft ?? null,
      tool: this.tool,
    });
    const showAnchors = this.config?.showAnchorIndicators ?? true;
    const lines = showAnchors
      ? [...new Set(this.annotations.map((annotation) => annotation.anchor.line))].filter((line) => line >= 1)
      : [];
    this.editor.setAnchorLines(lines);
    this.updateStatus();
  }

  private updateUi(): void {
    this.toolbar?.update(this.toolbarState());
    this.scheduleRender();
    this.updateWelcome();
    this.updateOrphanBanner();
    this.updateStatus();
  }

  private updateWelcome(): void {
    if (!this.welcome) return;
    const show = this.ready && this.annotations.length === 0 && !this.welcomeDismissed && this.inline === undefined;
    this.welcome.hidden = !show;
  }

  private updateOrphanBanner(): void {
    if (!this.orphanBanner) return;
    const count = this.orphanedCount();
    this.orphanBanner.hidden = count === 0;
    if (this.orphanText) {
      this.orphanText.textContent = `${count} annotation${count === 1 ? '' : 's'} lost the code anchor.`;
    }
  }

  private updateStatus(): void {
    if (!this.status || !this.document) return;
    const orphaned = this.orphanedCount();
    const fileName = this.document.workspaceRelativePath.split('/').pop() ?? this.document.workspaceRelativePath;
    this.status.file.textContent = fileName;
    this.status.file.title = this.document.workspaceRelativePath;
    this.status.path.textContent = this.document.workspaceRelativePath;
    this.status.count.textContent = `${this.annotations.length} annotation${this.annotations.length === 1 ? '' : 's'}`;
    this.status.orphan.hidden = orphaned === 0;
    this.status.orphan.textContent = `${orphaned} orphaned`;
    this.status.cursor.textContent = `Ln ${this.cursorLine}, Col ${this.cursorColumn + 1}`;
    this.status.mode.textContent = this.nativeVisible ? 'Companion' : 'Canvas';
    this.status.mode.title = this.nativeVisible
      ? 'The source editor is primary. Code edits happen there; annotations remain live here.'
      : 'The canvas is the active editor for this file.';
    const unsaved = this.annotationDirty || this.annotationCommitInFlight;
    this.status.sync.textContent = unsaved ? 'Syncing…' : 'Synced';
    this.status.sync.classList.toggle('is-warning', unsaved);
    this.status.hint.textContent = this.hint || (this.readOnly ? 'Edit code in the source editor' : 'Click code to edit · Draw over it to annotate');
    if (this.welcome) this.welcome.hidden = this.welcome.hidden || !this.ready;
  }

  private showWelcomeIfAppropriate(): void {
    if (this.welcomeDismissed) return;
    if (this.annotations.length > 0) return;
    this.updateWelcome();
  }

  private dismissWelcome(): void {
    this.welcomeDismissed = true;
    try {
      localStorage.setItem('descript.welcomeDismissed', '1');
    } catch {
      // Storage can be unavailable in hardened webviews.
    }
    if (this.welcome) this.welcome.hidden = true;
  }

  private orphanedCount(): number {
    return this.annotations.filter((annotation) => annotation.anchor.orphaned).length;
  }

  private stagePoint(event: PointerEvent): StagePoint {
    const rect = this.stage?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    return target instanceof Element &&
      (target.closest('.cm-editor') !== null ||
        target.closest('input') !== null ||
        target.closest('textarea') !== null ||
        target.closest('[contenteditable="true"]') !== null ||
        target.closest('.inline-text-editor') !== null);
  }

  private hideBoot(): void {
    if (!this.boot) return;
    this.boot.remove();
    this.boot = null;
    document.body.dataset.descript = 'ready';
  }

  // -------------------------------------------------------------------------
  // Toasts and teardown
  // -------------------------------------------------------------------------

  private toast(level: 'info' | 'warn' | 'error', message: string, timeoutMs = 3600): void {
    if (!this.toasts) return;
    const toast = element('div', `toast${level === 'warn' ? ' is-warn' : level === 'error' ? ' is-error' : ''}`);
    toast.setAttribute('role', level === 'error' ? 'alert' : 'status');
    toast.textContent = message;
    this.toasts.append(toast);
    while (this.toasts.children.length > 4) this.toasts.firstElementChild?.remove();
    const timeout = setTimeout(() => {
      this.toastTimers.delete(timeout);
      toast.classList.add('is-leaving');
      setTimeout(() => toast.remove(), 180);
    }, Math.max(1200, timeoutMs));
    this.toastTimers.add(timeout);
  }

  dispose(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.cursorNotifyTimer) clearTimeout(this.cursorNotifyTimer);
    for (const timeout of this.toastTimers) clearTimeout(timeout);
    this.toastTimers.clear();
    this.resizeObserver?.disconnect();
    this.editor?.destroy();
    this.inline?.textarea.remove();
    this.root.replaceChildren();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function button(className: string, label: string): HTMLButtonElement {
  const node = element('button', className);
  node.type = 'button';
  node.textContent = label;
  return node;
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem('descript.welcomeDismissed') === '1';
  } catch {
    return false;
  }
}

function constrainPoint(tool: ShapeKind, start: StagePoint, end: StagePoint): StagePoint {
  if (tool === 'line' || tool === 'arrow') {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const angle = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI) / 4;
    const distance = Math.hypot(dx, dy);
    return { x: start.x + Math.cos(angle) * distance, y: start.y + Math.sin(angle) * distance };
  }
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: start.x + (dx < 0 ? -side : side),
    y: start.y + (dy < 0 ? -side : side),
  };
}

function hasImageTransfer(transfer: DataTransfer | null): boolean {
  if (!transfer) return false;
  if ([...transfer.items].some((item) => item.kind === 'file' && item.type.startsWith('image/'))) return true;
  return [...transfer.files].some((file) => file.type.startsWith('image/'));
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('The image could not be read.'));
    reader.onload = () => {
      const value = typeof reader.result === 'string' ? reader.result : '';
      const comma = value.indexOf(',');
      if (comma < 0) {
        reject(new Error('The image could not be read.'));
        return;
      }
      resolve(value.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function imageAspectFromFile(file: File): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    const finish = (value: number | undefined): void => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    image.onload = () => finish(image.naturalWidth / Math.max(1, image.naturalHeight));
    image.onerror = () => finish(undefined);
    image.src = url;
    setTimeout(() => finish(undefined), 3200);
  });
}

function loadImageAspect(uri: string): Promise<number> {
  return new Promise((resolve) => {
    const image = new Image();
    const finish = (value: number): void => resolve(value > 0 && Number.isFinite(value) ? value : 16 / 10);
    image.onload = () => finish(image.naturalWidth / Math.max(1, image.naturalHeight));
    image.onerror = () => finish(16 / 10);
    image.src = uri;
    setTimeout(() => finish(16 / 10), 3200);
  });
}
