import path from 'node:path';
import * as vscode from 'vscode';
import {
  captureLineAnchor,
  mapAnchorsThroughChanges,
  resolveDirtyAnchors,
  splitLines,
} from '../core/anchoring';
import type { Anchor, Annotation } from '../shared/model';
import type {
  AnnotationsUpdatedMessage,
  AssetUris,
  DocumentChangedMessage,
  HostCommandMessage,
  HostToWebviewMessage,
  InitMessage,
  InsertImageMessage,
  WebviewToHostMessage,
} from '../shared/protocol';
import { parseWebviewMessage } from '../shared/protocol';
import { formatValidationIssues, validateAnnotationPayload } from '../shared/validation';
import type { AnnotationService } from './annotationService';
import { canvasHtml, errorHtml } from './html';
import type { DescriptLogger } from './logger';
import {
  documentSnapshotFor,
  lineChangesFromEvent,
  storageUri,
  webviewConfigFor,
  workspaceFolderFor,
} from './util';

export const VIEW_TYPE = 'descript.canvas';

export interface CanvasOpenOptions {
  annotationId?: string;
  line?: number;
}

export interface CanvasSessionInfo {
  documentUri: string;
  fileName: string;
  annotationCount: number;
  orphanedCount: number;
  readOnly: boolean;
  active: boolean;
}

/**
 * Custom editor provider. Each panel owns a CanvasSession that synchronizes the
 * real TextDocument with the CodeMirror canvas and persists annotations through
 * the workspace store.
 */
export class DescriptEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly sessions = new Map<string, Set<CanvasSession>>();
  private readonly preselect = new Map<string, CanvasOpenOptions>();
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private active: CanvasSession | undefined;

  readonly onDidChange = this.changeEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly service: AnnotationService,
    private readonly logger: DescriptLogger,
  ) {
    this.disposables.push(
      vscode.window.onDidChangeVisibleTextEditors(() => {
        for (const session of this.allSessions()) session.syncNativeState();
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
        for (const session of this.sessionsForUri(event.textEditor.document.uri)) {
          session.followNativeScroll(event);
        }
      }),
      vscode.window.onDidChangeActiveTextEditor(() => this.touch()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('descript') || event.affectsConfiguration('editor')) {
          for (const session of this.allSessions()) session.pushConfig();
        }
      }),
      this.service.onDidChange(() => this.touch()),
    );
  }

  // -------------------------------------------------------------------------
  // Custom editor lifecycle
  // -------------------------------------------------------------------------

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const folder = workspaceFolderFor(document.uri);
    if (!folder || document.uri.scheme !== 'file') {
      panel.webview.options = { enableScripts: false };
      panel.webview.html = errorHtml(
        panel.webview,
        'Descript can only annotate files inside a local workspace folder. Open a folder and try again.',
        document.uri.toString(),
      );
      return;
    }
    if (document.uri.fsPath.includes(`${path.sep}${path.sep}`)) {
      // Guard against odd network paths that cannot be represented portably.
      this.logger.warn(`Opening unusual path ${document.uri.fsPath}`);
    }

    const localRoots = [
      vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
      vscode.Uri.joinPath(this.context.extensionUri, 'media'),
    ];
    for (const workspaceFolder of vscode.workspace.workspaceFolders ?? []) {
      try {
        localRoots.push(storageUri(workspaceFolder));
      } catch {
        // Ignore folders without a usable storage URI.
      }
    }

    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: localRoots,
    };
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'icon.png');
    panel.title = `${path.basename(document.uri.fsPath)} — Descript`;
    panel.webview.html = canvasHtml(panel.webview, this.context.extensionUri, panel.title);

    const session = new CanvasSession(this, this.service, this.logger, document, panel, this.context);
    this.register(session);
    session.start();
    if (this.preselect.has(document.uri.toString())) {
      session.setInitialSelection(this.preselect.get(document.uri.toString()));
      this.preselect.delete(document.uri.toString());
    }
    token.onCancellationRequested(() => session.dispose());
  }

  // -------------------------------------------------------------------------
  // Session registry
  // -------------------------------------------------------------------------

  private register(session: CanvasSession): void {
    const key = session.document.uri.toString();
    let set = this.sessions.get(key);
    if (!set) {
      set = new Set();
      this.sessions.set(key, set);
    }
    set.add(session);
    if (session.panel.active) this.active = session;
    this.touch();
  }

  unregister(session: CanvasSession): void {
    const key = session.document.uri.toString();
    const set = this.sessions.get(key);
    if (set) {
      set.delete(session);
      if (set.size === 0) this.sessions.delete(key);
    }
    if (this.active === session) this.active = undefined;
    this.touch();
  }

  setActive(session: CanvasSession): void {
    this.active = session;
    this.touch();
  }

  allSessions(): CanvasSession[] {
    return [...this.sessions.values()].flatMap((set) => [...set]);
  }

  sessionsForUri(uri: vscode.Uri): CanvasSession[] {
    return [...(this.sessions.get(uri.toString()) ?? [])];
  }

  getActiveSession(): CanvasSession | undefined {
    if (this.active && !this.active.isDisposed()) return this.active;
    return undefined;
  }

  activeSessionInfo(): CanvasSessionInfo | undefined {
    const session = this.getActiveSession();
    if (!session) return undefined;
    return {
      documentUri: session.document.uri.toString(),
      fileName: path.basename(session.document.uri.fsPath),
      annotationCount: session.annotationCount(),
      orphanedCount: session.orphanedCount(),
      readOnly: session.isCompanion(),
      active: true,
    };
  }

  touch(): void {
    this.changeEmitter.fire();
  }

  // -------------------------------------------------------------------------
  // Broadcasting
  // -------------------------------------------------------------------------

  broadcastAnnotations(
    document: vscode.TextDocument,
    annotations: readonly Annotation[],
    revision: number,
    source: AnnotationsUpdatedMessage['source'],
  ): void {
    for (const session of this.sessionsForUri(document.uri)) {
      session.postAnnotations(annotations, revision, source);
    }
  }

  broadcastDocumentChanged(
    document: vscode.TextDocument,
    version: number,
    changes: DocumentChangedMessage['changes'],
    except?: CanvasSession,
  ): void {
    for (const session of this.sessionsForUri(document.uri)) {
      if (session === except) continue;
      session.postDocumentChanged(version, changes);
    }
  }

  postCommand(command: HostCommandMessage): boolean {
    const session = this.getActiveSession();
    if (!session || !session.isReady()) return false;
    session.postMessage(command);
    return true;
  }

  // -------------------------------------------------------------------------
  // Commands used by the extension entry point
  // -------------------------------------------------------------------------

  async openCanvas(uri: vscode.Uri | undefined, beside: boolean, options: CanvasOpenOptions = {}): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!target) {
      void vscode.window.showInformationMessage('Descript: open a source file first.');
      return;
    }
    if (target.scheme !== 'file') {
      void vscode.window.showWarningMessage('Descript can only annotate files on disk.');
      return;
    }
    if (!workspaceFolderFor(target)) {
      void vscode.window.showWarningMessage('Descript needs the file to be inside an open workspace folder.');
      return;
    }
    const existing = this.sessionsForUri(target)[0];
    if (existing) {
      existing.panel.reveal(beside ? vscode.ViewColumn.Beside : existing.panel.viewColumn, true);
      existing.reveal(options);
      this.setActive(existing);
      return;
    }
    this.preselect.set(target.toString(), options);
    try {
      if (beside) {
        await vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE, vscode.ViewColumn.Beside);
      } else {
        await vscode.commands.executeCommand('vscode.openWith', target, VIEW_TYPE);
      }
    } catch (error) {
      this.preselect.delete(target.toString());
      this.logger.error('Could not open the Descript canvas', error);
      void vscode.window.showErrorMessage(`Descript could not open the canvas: ${messageOf(error)}`);
    }
  }

  async addImage(session?: CanvasSession): Promise<void> {
    const target = session ?? this.getActiveSession();
    if (!target) {
      void vscode.window.showInformationMessage('Descript: open a canvas first, then add an image.');
      return;
    }
    await target.addImageFromDialog();
  }

  async reanchorActive(): Promise<void> {
    const session = this.getActiveSession();
    if (!session) {
      void vscode.window.showInformationMessage('Descript: open a canvas and select an annotation first.');
      return;
    }
    await session.reanchorSelected();
  }

  openNativeEditor(session?: CanvasSession): void {
    const target = session ?? this.getActiveSession();
    if (!target) {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        void vscode.window.showTextDocument(editor.document, { viewColumn: vscode.ViewColumn.Beside, preview: false });
      }
      return;
    }
    void target.openNativeEditor();
  }

  dispose(): void {
    for (const session of this.allSessions()) session.dispose();
    this.sessions.clear();
    for (const disposable of this.disposables) disposable.dispose();
    this.changeEmitter.dispose();
  }
}

// ---------------------------------------------------------------------------
// Canvas session
// ---------------------------------------------------------------------------

interface PendingReveal {
  annotationId?: string;
  line?: number;
}

export class CanvasSession implements vscode.Disposable {
  readonly document: vscode.TextDocument;
  readonly panel: vscode.WebviewPanel;

  private annotations: Annotation[] = [];
  private revision = 0;
  private ready = false;
  private initialized = false;
  private disposed = false;
  private nativeVisible = false;
  private lastCursorLine = 1;
  private selectedAnnotationId: string | undefined;
  private pendingReveal: PendingReveal | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private savePending = false;
  private ownEditDepth = 0;
  private lastKnownText = '';
  private readonly disposables: vscode.Disposable[] = [];
  private editQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly provider: DescriptEditorProvider,
    private readonly service: AnnotationService,
    private readonly logger: DescriptLogger,
    document: vscode.TextDocument,
    panel: vscode.WebviewPanel,
    private readonly context: vscode.ExtensionContext,
  ) {
    this.document = document;
    this.panel = panel;
  }

  start(): void {
    this.nativeVisible = this.computeNativeVisible();
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage((raw) => {
        void this.onMessage(raw);
      }),
      this.panel.onDidDispose(() => this.dispose()),
      this.panel.onDidChangeViewState((event) => {
        if (event.webviewPanel.active) this.provider.setActive(this);
        if (!event.webviewPanel.visible) void this.flushSave();
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.document.uri.toString() === this.document.uri.toString()) this.onDocumentChanged(event);
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('descript.storageDirectory')) {
          void this.reloadFromDisk();
        }
      }),
    );
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  isReady(): boolean {
    return this.ready && !this.disposed;
  }

  annotationCount(): number {
    return this.annotations.length;
  }

  orphanedCount(): number {
    return this.annotations.filter((annotation) => annotation.anchor.orphaned).length;
  }

  isCompanion(): boolean {
    return this.nativeVisible;
  }

  setInitialSelection(options: CanvasOpenOptions | undefined): void {
    if (!options) return;
    this.pendingReveal = { annotationId: options.annotationId, line: options.line };
    if (this.ready) this.flushPendingReveal();
  }

  reveal(options: CanvasOpenOptions): void {
    let line = options.line;
    if (!line && options.annotationId) {
      line = this.annotations.find((annotation) => annotation.id === options.annotationId)?.anchor.line;
    }
    this.pendingReveal = { annotationId: options.annotationId, line };
    if (this.ready) this.flushPendingReveal();
  }

  // -------------------------------------------------------------------------
  // Webview messages
  // -------------------------------------------------------------------------

  private async onMessage(raw: unknown): Promise<void> {
    const message = parseWebviewMessage(raw);
    if (!message) {
      this.logger.warn('Rejected malformed message from the Descript webview.');
      return;
    }
    try {
      await this.handleMessage(message);
    } catch (error) {
      this.logger.error(`Error while handling webview message "${message.type}"`, error);
      this.toast('error', `Descript: ${messageOf(error)}`);
    }
  }

  private async handleMessage(message: WebviewToHostMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.ready = true;
        await this.initialize();
        return;
      case 'requestResync':
        await this.initialize();
        return;
      case 'applyEdit':
        await this.enqueueEdit(() => this.handleApplyEdit(message));
        return;
      case 'annotationsCommit':
        await this.handleAnnotationsCommit(message);
        return;
      case 'saveAsset':
        await this.handleSaveAsset(message);
        return;
      case 'selectAnnotation':
        this.selectedAnnotationId = message.annotationId ?? undefined;
        return;
      case 'reanchorAnnotation':
        await this.reanchor(message.annotationId, message.line);
        return;
      case 'openNativeEditor':
        await this.openNativeEditor(message.line);
        return;
      case 'revealInNativeEditor':
        await this.revealInNativeEditor(message.line, message.column);
        return;
      case 'cursorChanged':
        this.lastCursorLine = message.line;
        return;
      case 'requestAddImage':
        await this.addImageFromDialog();
        return;
      case 'log':
        this.logger[message.level](`[webview] ${message.message}`, message.detail);
        return;
      case 'error':
        this.logger.error(`[webview] ${message.message}`, message.detail);
        this.toast('error', message.message);
        return;
      default:
        return;
    }
  }

  private enqueueEdit(task: () => Promise<void>): Promise<void> {
    const run = this.editQueue.then(task, task);
    this.editQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  // -------------------------------------------------------------------------
  // Initialization
  // -------------------------------------------------------------------------

  private async initialize(): Promise<void> {
    if (this.disposed) return;
    this.ready = true;
    await this.flushSave();
    let loaded;
    try {
      loaded = await this.service.load(this.document);
    } catch (error) {
      this.logger.error('Could not load annotation data', error);
      this.toast('error', `Descript could not load annotations: ${messageOf(error)}`);
      this.panel.webview.html = errorHtml(
        this.panel.webview,
        'Descript could not load annotation data for this file.',
        messageOf(error),
      );
      return;
    }
    this.annotations = loaded.annotations;
    this.revision = this.initialized ? this.revision + 1 : 0;
    this.initialized = true;
    this.nativeVisible = this.computeNativeVisible();
    this.service.rememberAnnotations(this.document, this.annotations);
    this.lastKnownText = this.document.getText();
    if (loaded.repaired) this.scheduleSave();

    const config = webviewConfigFor(this.document, this.nativeVisible ? 'companion' : 'canvas', this.showAnchorIndicators());
    const init: InitMessage = {
      type: 'init',
      document: documentSnapshotFor(this.document, workspaceFolderFor(this.document.uri) as vscode.WorkspaceFolder),
      annotations: this.annotations,
      assetUris: this.buildAssetUris(),
      annotationsRevision: this.revision,
      config,
      readOnly: this.nativeVisible,
      readOnlyReason: this.nativeVisible ? 'The source editor is open beside the canvas, so code editing is paused here.' : undefined,
      nativeEditorVisible: this.nativeVisible,
      selectedAnnotationId: this.selectedAnnotationId,
    };
    this.postMessage(init);
    this.flushPendingReveal();
    if (loaded.errors.length > 0) {
      this.toast(
        'warn',
        `Descript repaired ${loaded.errors.length} annotation issue${loaded.errors.length === 1 ? '' : 's'}. A backup was kept.`,
        7000,
      );
    } else if (loaded.warnings.length > 0) {
      this.logger.warn('Annotation warnings while loading the canvas', loaded.warnings);
    }
  }

  private async reloadFromDisk(): Promise<void> {
    if (this.disposed) return;
    await this.flushSave();
    await this.initialize();
  }

  private flushPendingReveal(): void {
    const reveal = this.pendingReveal;
    if (!reveal) return;
    this.pendingReveal = undefined;
    if (reveal.annotationId) {
      this.postMessage({ type: 'command', command: 'selectAnnotation', annotationId: reveal.annotationId });
      this.selectedAnnotationId = reveal.annotationId;
    }
    if (reveal.line) {
      this.postMessage({ type: 'revealLine', line: reveal.line, at: 'center' });
    }
  }

  // -------------------------------------------------------------------------
  // Code editing
  // -------------------------------------------------------------------------

  private async handleApplyEdit(message: Extract<WebviewToHostMessage, { type: 'applyEdit' }>): Promise<void> {
    if (this.nativeVisible) {
      this.postMessage({
        type: 'editRejected',
        editId: message.editId,
        reason: 'readonly',
        text: this.document.getText(),
        version: this.document.version,
      });
      return;
    }
    if (message.baseVersion !== this.document.version) {
      this.postMessage({
        type: 'editRejected',
        editId: message.editId,
        reason: 'conflict',
        text: this.document.getText(),
        version: this.document.version,
      });
      return;
    }
    const textLength = this.document.getText().length;
    const sorted = [...message.changes].sort((a, b) => a.from - b.from || a.to - b.to);
    let previousEnd = -1;
    for (const change of sorted) {
      if (change.from > textLength || change.to > textLength || change.from < previousEnd) {
        this.postMessage({
          type: 'editRejected',
          editId: message.editId,
          reason: 'failed',
          text: this.document.getText(),
          version: this.document.version,
        });
        return;
      }
      previousEnd = change.to;
    }
    if (sorted.length === 0) {
      this.postMessage({ type: 'editAck', editId: message.editId, version: this.document.version });
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    for (const change of sorted) {
      const range = new vscode.Range(this.document.positionAt(change.from), this.document.positionAt(change.to));
      edit.replace(this.document.uri, range, change.insert);
    }
    this.ownEditDepth += 1;
    let applied = false;
    try {
      applied = await vscode.workspace.applyEdit(edit);
    } finally {
      this.ownEditDepth = Math.max(0, this.ownEditDepth - 1);
    }
    if (!applied) {
      this.postMessage({
        type: 'editRejected',
        editId: message.editId,
        reason: 'failed',
        text: this.document.getText(),
        version: this.document.version,
      });
      return;
    }
    this.postMessage({ type: 'editAck', editId: message.editId, version: this.document.version });
  }

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    if (this.disposed) return;
    const changes = lineChangesFromEvent(event);
    if (changes.length === 0) return;
    const lines = splitLines(this.document.getText());
    const mapped = mapAnchorsThroughChanges(this.annotations, changes, lines.length);
    const resolved = resolveDirtyAnchors(mapped.annotations, mapped.dirtyIds, lines, mapped.previousLines);
    const next = resolved.annotations;
    const anchorsChanged = !sameAnchors(this.annotations, next);
    const oldText = this.lastKnownText;
    this.lastKnownText = this.document.getText();
    if (anchorsChanged) {
      this.annotations = next;
      this.revision += 1;
      this.service.rememberAnnotations(this.document, this.annotations);
      this.provider.broadcastAnnotations(this.document, this.annotations, this.revision, 'anchor');
      this.scheduleSave();
      this.provider.touch();
    }
    const own = this.ownEditDepth > 0;
    this.provider.broadcastDocumentChanged(this.document, this.document.version, event.contentChanges.map((change) => ({
      from: offsetAtInText(oldText, change.range.start.line, change.range.start.character),
      to: offsetAtInText(oldText, change.range.end.line, change.range.end.character),
      insert: change.text,
    })), own ? this : undefined);
  }

  private async handleAnnotationsCommit(
    message: Extract<WebviewToHostMessage, { type: 'annotationsCommit' }>,
  ): Promise<void> {
    if (message.baseRevision !== this.revision) {
      this.postMessage({
        type: 'annotationsRejected',
        reason: 'conflict',
        annotations: this.annotations,
        assetUris: this.buildAssetUris(),
        revision: this.revision,
        message: 'Annotations changed elsewhere. The canvas has been refreshed.',
      });
      return;
    }
    const validation = validateAnnotationPayload(message.annotations);
    if (!validation.value || !validation.ok) {
      this.logger.warn(`Rejected invalid annotations: ${formatValidationIssues(validation.errors)}`);
      this.postMessage({
        type: 'annotationsRejected',
        reason: 'invalid',
        annotations: this.annotations,
        assetUris: this.buildAssetUris(),
        revision: this.revision,
        message: `The annotation could not be saved: ${formatValidationIssues(validation.errors)}`,
      });
      return;
    }
    this.annotations = validation.value;
    this.revision += 1;
    this.service.rememberAnnotations(this.document, this.annotations);
    this.postMessage({ type: 'annotationsAck', revision: this.revision });
    this.provider.broadcastAnnotations(this.document, this.annotations, this.revision, 'webview');
    this.scheduleSave();
    this.provider.touch();
  }

  // -------------------------------------------------------------------------
  // Assets
  // -------------------------------------------------------------------------

  private async handleSaveAsset(message: Extract<WebviewToHostMessage, { type: 'saveAsset' }>): Promise<void> {
    try {
      const saved = await this.service.saveAsset(this.document, message.dataBase64, message.mime, message.fileName);
      const assetUri = this.service.assetUri(this.panel.webview, this.document, saved.assetPath);
      if (!assetUri) throw new Error('The image could not be resolved inside the workspace.');
      this.postMessage({
        type: 'assetSaved',
        requestId: message.requestId,
        assetPath: saved.assetPath,
        assetUri,
        mime: saved.mime,
        bytes: saved.bytes,
      });
    } catch (error) {
      this.logger.warn('Could not save an image asset', error);
      this.postMessage({ type: 'assetFailed', requestId: message.requestId, message: messageOf(error) });
    }
  }

  async addImageFromDialog(): Promise<void> {
    if (this.disposed) return;
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      openLabel: 'Add image',
      filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
    });
    const file = picked?.[0];
    if (!file) return;
    try {
      const saved = await this.service.saveAssetFile(this.document, file);
      const assetUri = this.service.assetUri(this.panel.webview, this.document, saved.assetPath);
      if (!assetUri) throw new Error('The image could not be resolved inside the workspace.');
      const message: InsertImageMessage = {
        type: 'insertImage',
        assetPath: saved.assetPath,
        assetUri,
        mime: saved.mime,
      };
      this.postMessage(message);
    } catch (error) {
      this.logger.error('Could not add the image', error);
      this.toast('error', `Descript could not add the image: ${messageOf(error)}`);
    }
  }

  // -------------------------------------------------------------------------
  // Re-anchoring & native editor
  // -------------------------------------------------------------------------

  async reanchorSelected(): Promise<void> {
    if (!this.selectedAnnotationId) {
      this.toast('info', 'Select an annotation first, then re-anchor it to the cursor.');
      return;
    }
    const editor = vscode.window.activeTextEditor;
    const line = editor && editor.document.uri.toString() === this.document.uri.toString()
      ? editor.selection.active.line + 1
      : this.lastCursorLine;
    await this.reanchor(this.selectedAnnotationId, line);
  }

  private async reanchor(annotationId: string, line: number): Promise<void> {
    const index = this.annotations.findIndex((annotation) => annotation.id === annotationId);
    if (index < 0) {
      this.toast('warn', 'That annotation no longer exists.');
      return;
    }
    const lines = splitLines(this.document.getText());
    const safeLine = Math.min(lines.length, Math.max(1, Math.floor(line)));
    const anchor = captureLineAnchor(lines, safeLine, safeLine);
    const current = this.annotations[index] as Annotation;
    const next = [...this.annotations];
    next[index] = { ...current, anchor, updatedAt: new Date().toISOString() };
    this.annotations = next;
    this.revision += 1;
    this.service.rememberAnnotations(this.document, this.annotations);
    this.provider.broadcastAnnotations(this.document, this.annotations, this.revision, 'reanchor');
    this.scheduleSave();
    this.provider.touch();
    this.toast('info', `Re-anchored to line ${safeLine}.`, 2200);
  }

  async openNativeEditor(line?: number): Promise<void> {
    const visible = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === this.document.uri.toString(),
    );
    if (visible) {
      await vscode.window.showTextDocument(this.document, {
        viewColumn: visible.viewColumn,
        preserveFocus: false,
        preview: false,
        selection: line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined,
      });
      if (line) {
        const position = new vscode.Position(Math.max(0, line - 1), 0);
        visible.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
      }
      return;
    }
    const editor = await vscode.window.showTextDocument(this.document, {
      viewColumn: vscode.ViewColumn.Beside,
      preserveFocus: false,
      preview: false,
      selection: line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined,
    });
    if (line) {
      const position = new vscode.Position(Math.max(0, line - 1), 0);
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
    }
  }

  private async revealInNativeEditor(line: number, column = 0): Promise<void> {
    const position = new vscode.Position(Math.max(0, line - 1), Math.max(0, column));
    const visible = vscode.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === this.document.uri.toString(),
    );
    if (visible) {
      visible.selection = new vscode.Selection(position, position);
      visible.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
      await vscode.window.showTextDocument(this.document, { viewColumn: visible.viewColumn, preserveFocus: false });
      return;
    }
    const editor = await vscode.window.showTextDocument(this.document, {
      viewColumn: vscode.ViewColumn.Beside,
      preserveFocus: false,
      preview: false,
      selection: new vscode.Range(position, position),
    });
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }

  // -------------------------------------------------------------------------
  // Native editor companion mode
  // -------------------------------------------------------------------------

  private computeNativeVisible(): boolean {
    return vscode.window.visibleTextEditors.some(
      (editor) => editor.document.uri.toString() === this.document.uri.toString(),
    );
  }

  syncNativeState(): void {
    if (this.disposed) return;
    const visible = this.computeNativeVisible();
    if (visible === this.nativeVisible) return;
    this.nativeVisible = visible;
    this.provider.touch();
    if (!this.ready) return;
    this.postMessage({
      type: 'setReadOnly',
      readOnly: visible,
      reason: visible ? 'The source editor is open beside the canvas, so code editing is paused here.' : undefined,
    });
    this.postMessage({ type: 'nativeEditorState', visible });
    this.postMessage({
      type: 'configChanged',
      config: webviewConfigFor(this.document, visible ? 'companion' : 'canvas', this.showAnchorIndicators()),
    });
    this.toast(
      visible ? 'info' : 'info',
      visible ? 'Companion mode: edit code in the source editor. Annotations stay live here.' : 'Canvas editing is enabled.',
      2600,
    );
  }

  followNativeScroll(event: vscode.TextEditorVisibleRangesChangeEvent): void {
    if (!this.ready || this.disposed) return;
    const enabled = vscode.workspace.getConfiguration('descript', this.document.uri).get<boolean>('syncNativeEditorScroll', true);
    if (!enabled || !this.nativeVisible) return;
    const range = event.visibleRanges[0];
    if (!range) return;
    this.postMessage({ type: 'revealLine', line: range.start.line + 1, at: 'top' });
  }

  pushConfig(): void {
    if (!this.ready || this.disposed) return;
    this.postMessage({
      type: 'configChanged',
      config: webviewConfigFor(this.document, this.nativeVisible ? 'companion' : 'canvas', this.showAnchorIndicators()),
    });
  }

  private showAnchorIndicators(): boolean {
    return vscode.workspace.getConfiguration('descript', this.document.uri).get<boolean>('showAnchorIndicators', true);
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  private scheduleSave(): void {
    this.savePending = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const delay = vscode.workspace.getConfiguration('descript', this.document.uri).get<number>('autoSaveDelay', 350);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.flushSave();
    }, Math.min(5000, Math.max(50, delay)));
  }

  async flushSave(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    if (!this.savePending || this.disposed) return;
    this.savePending = false;
    const snapshot = this.annotations;
    try {
      await this.service.save(this.document, snapshot);
    } catch (error) {
      this.savePending = true;
      this.logger.error('Could not persist annotations', error);
      this.toast('error', `Descript could not save annotations: ${messageOf(error)}`, 6000);
    }
  }

  // -------------------------------------------------------------------------
  // Messages to the webview
  // -------------------------------------------------------------------------

  private buildAssetUris(): AssetUris {
    const uris: AssetUris = {};
    for (const annotation of this.annotations) {
      if (annotation.kind !== 'image' || !annotation.assetPath) continue;
      const uri = this.service.assetUri(this.panel.webview, this.document, annotation.assetPath);
      if (uri) uris[annotation.assetPath] = uri;
    }
    return uris;
  }

  postAnnotations(
    annotations: readonly Annotation[],
    revision: number,
    source: AnnotationsUpdatedMessage['source'],
  ): void {
    if (!this.ready || this.disposed) return;
    // Asset URIs are computed against this session's webview origin.
    const previous = this.annotations;
    this.annotations = [...annotations];
    this.revision = revision;
    this.postMessage({
      type: 'annotationsUpdated',
      annotations: this.annotations,
      assetUris: this.buildAssetUris(),
      revision,
      source,
    });
    if (previous.length !== this.annotations.length) this.provider.touch();
  }

  postDocumentChanged(version: number, changes: DocumentChangedMessage['changes']): void {
    if (!this.ready || this.disposed) return;
    this.postMessage({ type: 'documentChanged', version, changes });
  }

  postMessage(message: HostToWebviewMessage): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage(message).then(
      () => undefined,
      (error: unknown) => this.logger.warn('Could not post message to webview', error),
    );
  }

  private toast(level: 'info' | 'warn' | 'error', message: string, timeoutMs?: number): void {
    this.postMessage({ type: 'toast', level, message, timeoutMs });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.savePending) {
      const snapshot = this.annotations;
      void this.service.save(this.document, snapshot).catch((error: unknown) => {
        this.logger.error('Could not save annotations while closing the canvas', error);
      });
    }
    for (const disposable of this.disposables) disposable.dispose();
    this.provider.unregister(this);
  }
}

function sameAnchors(left: readonly Annotation[], right: readonly Annotation[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] as Annotation;
    const b = right[index] as Annotation;
    if (a.id !== b.id || !sameAnchor(a.anchor, b.anchor)) return false;
  }
  return true;
}

function sameAnchor(a: Anchor, b: Anchor): boolean {
  return (
    a.line === b.line &&
    a.endLine === b.endLine &&
    a.column === b.column &&
    a.endColumn === b.endColumn &&
    a.span === b.span &&
    a.lineText === b.lineText &&
    a.blockText === b.blockText &&
    a.orphaned === b.orphaned &&
    a.orphanReason === b.orphanReason &&
    a.confidence === b.confidence &&
    sameStrings(a.contextBefore, b.contextBefore) &&
    sameStrings(a.contextAfter, b.contextAfter)
  );
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((entry, index) => entry === b[index]);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Offset of a VS Code-style (line, character) position inside a plain string. */
function offsetAtInText(text: string, line: number, character: number): number {
  let offset = 0;
  for (let current = 0; current < line; current += 1) {
    const newline = text.indexOf('\n', offset);
    if (newline < 0) return text.length;
    offset = newline + 1;
  }
  let lineEnd = text.indexOf('\n', offset);
  if (lineEnd < 0) lineEnd = text.length;
  return Math.min(lineEnd, offset + Math.max(0, character));
}
