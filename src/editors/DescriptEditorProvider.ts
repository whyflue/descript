import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import * as vscode from 'vscode';
import { captureLineAnchor, reconcileAfterChanges, resolveAnnotations, splitLines } from '../core/anchoring';
import { diffText } from '../core/textDiff';
import type { Annotation, FreehandAnnotation } from '../models/Annotation';
import {
  parseWebviewMessage,
  type EditorSettings,
  type HostToWebviewMessage,
  type WebviewToHostMessage,
} from '../shared/protocol';
import { AnnotationStorage } from '../storage/AnnotationStorage';
import { normalizeRelativePath, toPosixPath } from '../storage/paths';
import { buildEditorHtml, buildErrorHtml, type WebviewAssetUris } from '../webview/html';
import { eolOf, readEditorSettings } from './editorSettings';
import { readEditorTheme } from './editorTheme';

export const VIEW_TYPE = 'descript.editor';

export interface DescriptLogger {
  info(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}

export const noopLogger: DescriptLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

interface CanvasSession {
  id: string;
  document: vscode.TextDocument;
  panel: vscode.WebviewPanel;
  uriKey: string;
  relativePath: string;
  storage: AnnotationStorage;
  annotations: Annotation[];
  lines: string[];
  loaded: boolean;
  ready: boolean;
  initialized: boolean;
  disposed: boolean;
  queue: Promise<void>;
  startupWarning?: string;
  disposables: vscode.Disposable[];
}

interface PendingOrigin {
  sessionId: string;
  token: symbol;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function nonce(): string {
  return randomBytes(18).toString('base64');
}

/**
 * Custom text editor for Descript.
 *
 * VS Code owns the real `TextDocument`. The webview displays it with its own
 * Monaco instance and an independent SVG drawing layer. Text flows both ways:
 * webview edits are applied with `WorkspaceEdit`, external document changes are
 * pushed into Monaco, and echo messages are suppressed using per-edit origins.
 */
export class DescriptEditorProvider implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly context: vscode.ExtensionContext;
  private readonly logger: DescriptLogger;
  private readonly storageByWorkspace = new Map<string, AnnotationStorage>();
  private readonly sessionsByUri = new Map<string, CanvasSession>();
  private readonly pendingOrigins = new Map<string, PendingOrigin>();
  private readonly disposables: vscode.Disposable[] = [];
  private activeSession: CanvasSession | undefined;

  constructor(context: vscode.ExtensionContext, logger: DescriptLogger = noopLogger) {
    this.context = context;
    this.logger = logger;

    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => this.onDocumentChanged(event)),
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.broadcastTheme();
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        const editorOrDescriptChanged =
          event.affectsConfiguration('editor') || event.affectsConfiguration('descript');
        const themeChanged =
          editorOrDescriptChanged ||
          event.affectsConfiguration('workbench.colorTheme') ||
          event.affectsConfiguration('workbench.colorCustomizations');
        if (!editorOrDescriptChanged && !themeChanged) return;
        for (const session of this.sessionsByUri.values()) {
          if (!session.initialized || session.disposed) continue;
          if (editorOrDescriptChanged) {
            this.post(session, { type: 'settingsChanged', settings: readEditorSettings(session.document) });
          }
          if (themeChanged) {
            this.post(session, { type: 'themeChanged', theme: readEditorTheme(session.document) });
          }
        }
      }),
    );
  }

  // -------------------------------------------------------------------------
  // CustomTextEditorProvider
  // -------------------------------------------------------------------------

  async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    const webview = webviewPanel.webview;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
      enableCommandUris: false,
    };

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!workspaceFolder || document.uri.scheme !== 'file') {
      webview.html = buildErrorHtml(
        webview.cspSource,
        'Descript needs a workspace folder',
        'Annotations are stored in .descript/ next to your code. Open a local workspace folder, or use "Reopen Editor With..." to open this file in the standard Text Editor.',
      );
      return;
    }

    const relativePath = normalizeRelativePath(
      toPosixPath(path.relative(workspaceFolder.uri.fsPath, document.uri.fsPath)),
    );
    if (!relativePath) {
      webview.html = buildErrorHtml(
        webview.cspSource,
        'Descript cannot access this file',
        'The file path is outside the workspace folder.',
      );
      return;
    }

    webview.html = buildEditorHtml({
      cspSource: webview.cspSource,
      assets: this.assetUris(webview),
      title: path.basename(document.uri.fsPath),
      nonce: nonce(),
    });

    const session: CanvasSession = {
      id: randomUUID(),
      document,
      panel: webviewPanel,
      uriKey: document.uri.toString(),
      relativePath,
      storage: this.storageFor(workspaceFolder),
      annotations: [],
      lines: splitLines(document.getText()),
      loaded: false,
      ready: false,
      initialized: false,
      disposed: false,
      queue: Promise.resolve(),
      disposables: [],
    };
    this.sessionsByUri.set(session.uriKey, session);
    if (this.activeSession === undefined || webviewPanel.active) this.activeSession = session;

    session.disposables.push(
      webview.onDidReceiveMessage((raw) => this.onWebviewMessage(session, raw)),
      webviewPanel.onDidChangeViewState((event) => {
        if (event.webviewPanel.active) this.activeSession = session;
      }),
      webviewPanel.onDidDispose(() => this.disposeSession(session)),
    );

    try {
      const loaded = await session.storage.load(relativePath);
      if (session.disposed) return;
      if (loaded.warning) {
        this.logger.warn(loaded.warning);
        session.startupWarning = 'Annotations for this file could not be read. A backup of the invalid file was kept.';
      }
      const lines = splitLines(document.getText());
      const resolved = resolveAnnotations(loaded.data?.annotations ?? [], lines);
      session.lines = lines;
      session.annotations = resolved.annotations;
      session.loaded = true;
      if (resolved.changed) {
        try {
          await this.persist(session);
          if (session.disposed) return;
        } catch (error) {
          // Keep the reconciled annotations in memory even if writing the
          // updated anchors failed; the document itself must still open.
          this.logger.warn(`Could not persist re-anchored annotations for ${relativePath}`, error);
          session.startupWarning ??= `Some annotation anchors could not be saved: ${messageOf(error)}`;
        }
      }
      if (session.ready) this.initializeSession(session);
    } catch (error) {
      if (session.disposed) return;
      this.logger.error(`Could not load annotations for ${relativePath}`, error);
      session.lines = splitLines(document.getText());
      session.annotations = [];
      session.loaded = true;
      session.startupWarning = `Could not load annotations: ${messageOf(error)}`;
      if (session.ready) this.initializeSession(session);
    }
  }

  // -------------------------------------------------------------------------
  // Public command surface
  // -------------------------------------------------------------------------

  /** Send a host-side command to the active Descript editor. */
  postCommand(command: 'toggleDrawingMode'): boolean {
    const session = this.findActiveSession();
    if (!session || !session.initialized) return false;
    this.post(session, { type: 'command', command });
    return true;
  }

  /** Save the active Descript editor's underlying VS Code document. */
  async saveActive(): Promise<boolean> {
    const session = this.findActiveSession();
    if (!session) return false;
    try {
      return await session.document.save();
    } catch (error) {
      this.logger.error('Could not save document', error);
      return false;
    }
  }

  dispose(): void {
    for (const disposable of this.disposables.splice(0)) disposable.dispose();
    for (const session of [...this.sessionsByUri.values()]) this.disposeSession(session);
    this.pendingOrigins.clear();
    this.activeSession = undefined;
  }

  // -------------------------------------------------------------------------
  // Webview messages
  // -------------------------------------------------------------------------

  private onWebviewMessage(session: CanvasSession, raw: unknown): void {
    if (session.disposed) return;
    const message = parseWebviewMessage(raw);
    if (!message) {
      this.logger.warn(`Ignored invalid webview message in ${session.relativePath}`);
      return;
    }
    if (session.panel.active) this.activeSession = session;
    session.queue = session.queue
      .then(() => this.handleMessage(session, message))
      .catch((error) => {
        this.logger.error(`Error handling webview message in ${session.relativePath}`, error);
      });
  }

  private async handleMessage(session: CanvasSession, message: WebviewToHostMessage): Promise<void> {
    if (session.disposed) return;
    switch (message.type) {
      case 'ready':
        session.ready = true;
        if (session.loaded) this.initializeSession(session);
        break;

      case 'edit':
        await this.handleEdit(session, message);
        break;

      case 'save':
        await this.handleSave(session);
        break;

      case 'createFreehand':
        await this.handleCreateFreehand(session, message);
        break;

      case 'deleteAnnotations':
        await this.handleDeleteAnnotations(session, message);
        break;

      case 'fatal':
        this.logger.error(`Descript webview failed in ${session.relativePath}: ${message.message}`);
        void vscode.window.showErrorMessage(`Descript editor failed to start: ${message.message}`);
        break;
    }
  }

  private initializeSession(session: CanvasSession): void {
    if (session.disposed || session.initialized || !session.loaded || !session.ready) return;
    session.initialized = true;
    this.post(session, {
      type: 'init',
      sessionId: session.id,
      documentUri: session.document.uri.toString(),
      relativePath: session.relativePath,
      languageId: session.document.languageId,
      text: session.document.getText(),
      version: session.document.version,
      eol: eolOf(session.document),
      annotations: session.annotations,
      settings: readEditorSettings(session.document),
      theme: readEditorTheme(session.document),
    });
    if (session.startupWarning) {
      this.post(session, { type: 'notice', level: 'warning', message: session.startupWarning });
      session.startupWarning = undefined;
    }
  }

  private async handleEdit(
    session: CanvasSession,
    message: Extract<WebviewToHostMessage, { type: 'edit' }>,
  ): Promise<void> {
    if (session.disposed || !session.initialized) return;
    const document = session.document;

    // The webview must edit the document version it last received. If the
    // host advanced meanwhile (external edit), the document wins and the
    // webview receives the current text instead of overwriting newer content.
    if (document.version !== message.baseVersion) {
      this.post(session, {
        type: 'resync',
        requestId: message.requestId,
        version: document.version,
        text: document.getText(),
        eol: eolOf(document),
      });
      return;
    }

    const currentText = document.getText();
    const diff = diffText(currentText, message.text);
    if (!diff) {
      this.post(session, { type: 'editAck', requestId: message.requestId, version: document.version });
      return;
    }

    const range = new vscode.Range(document.positionAt(diff.start), document.positionAt(diff.end));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, range, diff.text);

    const token = Symbol('webview-edit');
    this.pendingOrigins.set(session.uriKey, { sessionId: session.id, token });
    let applied = false;
    try {
      applied = await vscode.workspace.applyEdit(edit);
    } catch (error) {
      this.logger.error(`WorkspaceEdit failed for ${session.relativePath}`, error);
    } finally {
      const pending = this.pendingOrigins.get(session.uriKey);
      if (pending && pending.token === token) this.pendingOrigins.delete(session.uriKey);
    }
    if (session.disposed) return;

    if (!applied) {
      this.post(session, {
        type: 'resync',
        requestId: message.requestId,
        version: document.version,
        text: document.getText(),
        eol: eolOf(document),
      });
      return;
    }
    this.post(session, { type: 'editAck', requestId: message.requestId, version: document.version });
  }

  private async handleSave(session: CanvasSession): Promise<void> {
    if (session.disposed) return;
    try {
      await session.document.save();
    } catch (error) {
      this.logger.error(`Could not save ${session.relativePath}`, error);
      if (!session.disposed && session.initialized) {
        this.post(session, { type: 'notice', level: 'error', message: `Could not save the file: ${messageOf(error)}` });
      }
    }
  }

  private async handleCreateFreehand(
    session: CanvasSession,
    message: Extract<WebviewToHostMessage, { type: 'createFreehand' }>,
  ): Promise<void> {
    if (session.disposed || !session.initialized) return;
    const document = session.document;
    const lines = splitLines(document.getText());
    if (message.line < 1 || message.line > lines.length) {
      this.post(session, {
        type: 'annotationFailed',
        strokeId: message.strokeId,
        message: 'The anchor line no longer exists in the document.',
      });
      return;
    }

    const now = new Date().toISOString();
    const annotation: FreehandAnnotation = {
      id: randomUUID(),
      type: 'freehand',
      anchor: captureLineAnchor(lines, message.line, message.column),
      points: message.points,
      style: message.style,
      createdAt: now,
      updatedAt: now,
    };

    session.annotations = [...session.annotations, annotation];
    try {
      await session.storage.save(session.relativePath, session.annotations);
      if (session.disposed) return;
    } catch (error) {
      this.logger.error(`Could not save annotation in ${session.relativePath}`, error);
      // A document change may have reconciled anchors while the save was in
      // flight, so remove by id from the *current* collection.
      session.annotations = session.annotations.filter((item) => item.id !== annotation.id);
      if (session.disposed) return;
      const text = `Could not save annotation: ${messageOf(error)}`;
      this.post(session, { type: 'annotationFailed', strokeId: message.strokeId, message: text });
      this.post(session, { type: 'annotationsUpdated', annotations: session.annotations });
      return;
    }

    this.post(session, {
      type: 'annotationsUpdated',
      annotations: session.annotations,
      acknowledgedStrokeId: message.strokeId,
    });
  }

  private async handleDeleteAnnotations(
    session: CanvasSession,
    message: Extract<WebviewToHostMessage, { type: 'deleteAnnotations' }>,
  ): Promise<void> {
    if (session.disposed || !session.initialized) return;
    const ids = new Set(message.ids);
    const removed = session.annotations.filter((item) => ids.has(item.id));
    if (removed.length === 0) {
      this.post(session, {
        type: 'annotationsUpdated',
        annotations: session.annotations,
        acknowledgedDeletionId: message.deletionId,
      });
      return;
    }

    const remaining = session.annotations.filter((item) => !ids.has(item.id));
    session.annotations = remaining;
    try {
      await session.storage.save(session.relativePath, remaining);
      if (session.disposed) return;
    } catch (error) {
      this.logger.error(`Could not delete annotation in ${session.relativePath}`, error);
      if (session.disposed) return;
      // Restore the erased annotations into the *current* collection so an
      // anchor reconciliation that ran while saving is not lost.
      const currentIds = new Set(session.annotations.map((item) => item.id));
      const restored = removed.filter((item) => !currentIds.has(item.id));
      if (restored.length > 0) session.annotations = [...session.annotations, ...restored];
      this.post(session, {
        type: 'annotationsUpdated',
        annotations: session.annotations,
        acknowledgedDeletionId: message.deletionId,
      });
      this.post(session, {
        type: 'notice',
        level: 'error',
        message: `Could not delete annotation: ${messageOf(error)}`,
      });
      return;
    }

    this.post(session, {
      type: 'annotationsUpdated',
      annotations: session.annotations,
      acknowledgedDeletionId: message.deletionId,
    });
  }

  // -------------------------------------------------------------------------
  // Document changes and anchor reconciliation
  // -------------------------------------------------------------------------

  private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const session = this.sessionsByUri.get(event.document.uri.toString());
    if (!session || session.disposed || event.contentChanges.length === 0) return;

    const lines = splitLines(event.document.getText());
    if (!session.loaded) {
      session.lines = lines;
      return;
    }

    const changes = event.contentChanges.map((change) => ({
      range: {
        start: { line: change.range.start.line, character: change.range.start.character },
        end: { line: change.range.end.line, character: change.range.end.character },
      },
      text: change.text,
    }));

    const resolved = reconcileAfterChanges(session.annotations, changes, lines);
    session.lines = lines;
    session.annotations = resolved.annotations;

    const pending = this.pendingOrigins.get(session.uriKey);
    this.pendingOrigins.delete(session.uriKey);
    const originSessionId = pending?.sessionId;

    if (resolved.changed) {
      void this.persist(session).catch((error) => {
        this.logger.error(`Could not persist re-anchored annotations for ${session.relativePath}`, error);
      });
    }

    if (!session.initialized) return;
    if (originSessionId !== session.id) {
      this.post(session, {
        type: 'documentChanged',
        version: event.document.version,
        text: event.document.getText(),
        eol: eolOf(event.document),
        originSessionId,
      });
    }
    if (resolved.changed) {
      this.post(session, { type: 'annotationsUpdated', annotations: session.annotations });
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private storageFor(folder: vscode.WorkspaceFolder): AnnotationStorage {
    const root = folder.uri.fsPath;
    let storage = this.storageByWorkspace.get(root);
    if (!storage) {
      storage = new AnnotationStorage({
        workspaceRoot: root,
        logger: {
          log: (level, message, detail) => {
            if (level === 'error') this.logger.error(message, detail);
            else if (level === 'warn') this.logger.warn(message, detail);
            else this.logger.info(message, detail);
          },
        },
      });
      this.storageByWorkspace.set(root, storage);
    }
    return storage;
  }

  private async persist(session: CanvasSession): Promise<void> {
    await session.storage.save(session.relativePath, session.annotations);
  }

  private assetUris(webview: vscode.Webview): WebviewAssetUris {
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
    const worker = (name: string): string =>
      webview.asWebviewUri(vscode.Uri.joinPath(dist, 'workers', name)).toString();
    return {
      script: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js')).toString(),
      style: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css')).toString(),
      workers: {
        editor: worker('editor.worker.js'),
        typescript: worker('ts.worker.js'),
        json: worker('json.worker.js'),
        css: worker('css.worker.js'),
        html: worker('html.worker.js'),
      },
    };
  }

  private post(session: CanvasSession, message: HostToWebviewMessage): void {
    if (session.disposed) return;
    void Promise.resolve(session.panel.webview.postMessage(message)).catch((error) => {
      this.logger.warn(`Could not post ${message.type} to the Descript webview`, error);
    });
  }

  private broadcastTheme(): void {
    for (const session of this.sessionsByUri.values()) {
      if (!session.initialized || session.disposed) continue;
      this.post(session, { type: 'themeChanged', theme: readEditorTheme(session.document) });
    }
  }

  private findActiveSession(): CanvasSession | undefined {
    if (this.activeSession && !this.activeSession.disposed && this.activeSession.panel.active) {
      return this.activeSession;
    }
    for (const session of this.sessionsByUri.values()) {
      if (!session.disposed && session.panel.active) {
        this.activeSession = session;
        return session;
      }
    }
    return undefined;
  }

  private disposeSession(session: CanvasSession): void {
    if (session.disposed) return;
    session.disposed = true;
    for (const disposable of session.disposables.splice(0)) disposable.dispose();
    if (this.sessionsByUri.get(session.uriKey) === session) this.sessionsByUri.delete(session.uriKey);
    if (this.activeSession === session) this.activeSession = undefined;
    const pending = this.pendingOrigins.get(session.uriKey);
    if (pending && pending.sessionId === session.id) this.pendingOrigins.delete(session.uriKey);
  }
}

export type { Annotation, EditorSettings };
