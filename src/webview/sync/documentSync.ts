import * as monaco from 'monaco-editor';
import { diffText, rebaseText } from '../../core/textDiff';
import type { HostToWebviewMessage, WebviewToHostMessage } from '../../shared/protocol';
import type { MonacoEditorHost } from '../editor/monacoEditor';

type ExternalDocumentMessage =
  | Extract<HostToWebviewMessage, { type: 'documentChanged' }>
  | Extract<HostToWebviewMessage, { type: 'resync' }>;

/**
 * Two-way text synchronisation between the Monaco model and the real VS Code
 * `TextDocument` held by the extension host.
 *
 * Protocol invariants:
 *  - only one edit request is in flight at a time; local edits made meanwhile
 *    are coalesced and sent after the acknowledgement;
 *  - each edit carries the host document version the model was based on, so a
 *    concurrent external edit causes a safe resync instead of overwriting newer
 *    content;
 *  - host-originated edits are applied to Monaco with `executeEdits` under a
 *    guard flag so they never echo back; the host also tags its own echoes by
 *    session id and does not resend them to the editing webview;
 *  - external updates and resyncs rebase any locally typed, not-yet-acknowledged
 *    text onto the host text instead of overwriting the user's input.
 */
export class DocumentSync {
  private readonly host: MonacoEditorHost;
  private readonly post: (message: WebviewToHostMessage) => void;
  private readonly sessionId: string;
  private readonly changeSubscription: { dispose(): void };
  private hostVersion: number;
  private acknowledgedText: string;
  private inFlight: { requestId: number; text: string } | null = null;
  private nextRequestId = 1;
  private flushScheduled = false;
  private applyingHost = false;
  private deferredExternal: ExternalDocumentMessage | null = null;
  private disposed = false;

  constructor(
    host: MonacoEditorHost,
    post: (message: WebviewToHostMessage) => void,
    sessionId: string,
    version: number,
    initialText: string,
  ) {
    this.host = host;
    this.post = post;
    this.sessionId = sessionId;
    this.hostVersion = version;
    this.acknowledgedText = initialText;
    this.changeSubscription = host.model.onDidChangeContent(() => this.onModelContentChanged());
  }

  handleDocumentChanged(message: Extract<HostToWebviewMessage, { type: 'documentChanged' }>): void {
    if (this.disposed) return;
    if (message.originSessionId === this.sessionId) return;
    if (this.inFlight) {
      // The host will reject our stale edit with a resync if it processed an
      // external change first; keep the newest external state until then.
      this.deferredExternal = message;
      return;
    }
    this.reconcileExternal(message.text, message.version, message.eol);
  }

  handleEditAck(message: Extract<HostToWebviewMessage, { type: 'editAck' }>): void {
    if (this.disposed) return;
    if (!this.inFlight || this.inFlight.requestId !== message.requestId) return;
    const sent = this.inFlight;
    this.inFlight = null;
    this.hostVersion = message.version;
    this.acknowledgedText = sent.text;

    const deferred = this.deferredExternal;
    this.deferredExternal = null;
    if (deferred && deferred.version > message.version) {
      this.reconcileExternal(deferred.text, deferred.version, deferred.eol);
    }
    this.flush();
  }

  handleResync(message: Extract<HostToWebviewMessage, { type: 'resync' }>): void {
    if (this.disposed) return;
    if (message.requestId !== undefined && this.inFlight && message.requestId !== this.inFlight.requestId) {
      return;
    }
    this.inFlight = null;
    this.deferredExternal = null;
    this.reconcileExternal(message.text, message.version, message.eol);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.changeSubscription.dispose();
    this.inFlight = null;
    this.deferredExternal = null;
  }

  private onModelContentChanged(): void {
    if (this.disposed || this.applyingHost) return;
    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.disposed || this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      this.flush();
    });
  }

  private flush(): void {
    if (this.disposed || this.inFlight) return;
    const text = this.host.model.getValue();
    if (text === this.acknowledgedText) return;
    const requestId = this.nextRequestId;
    this.nextRequestId += 1;
    this.inFlight = { requestId, text };
    this.post({ type: 'edit', requestId, baseVersion: this.hostVersion, text });
  }

  /**
   * Apply newer host text while preserving any local edits the host has not
   * acknowledged yet. `hostText` becomes the new acknowledged baseline; if
   * local edits were rebased on top, `flush()` sends them as the next edit.
   */
  private reconcileExternal(text: string, version: number, eol: '\n' | '\r\n'): void {
    const localText = this.host.model.getValue();
    const merged = rebaseText(this.acknowledgedText, localText, text);
    this.applyExternal(merged, version, eol, text);
    this.flush();
  }

  private applyExternal(text: string, version: number, eol: '\n' | '\r\n', acknowledgedText = text): void {
    this.applyingHost = true;
    try {
      if (this.host.model.getEOL() !== eol) {
        this.host.model.setEOL(
          eol === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF,
        );
      }
      const current = this.host.model.getValue();
      if (current !== text) {
        const diff = diffText(current, text);
        if (diff) {
          const start = this.host.model.getPositionAt(diff.start);
          const end = this.host.model.getPositionAt(diff.end);
          const range = new monaco.Range(
            start.lineNumber,
            start.column,
            end.lineNumber,
            end.column,
          );
          this.host.editor.executeEdits('descript-host', [
            { range, text: diff.text, forceMoveMarkers: false },
          ]);
        }
      }
    } finally {
      this.applyingHost = false;
    }
    this.hostVersion = version;
    this.acknowledgedText = acknowledgedText;
  }
}
