import type { Annotation, AnnotationStyle, ShapeKind, ToolId } from './model';

export type WebviewMode = 'canvas' | 'companion';

export interface EditorConfig {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  tabSize: number;
  insertSpaces: boolean;
  wordWrap: boolean;
  fontLigatures: boolean;
}

export interface WebviewConfig {
  mode: WebviewMode;
  defaultStyle: AnnotationStyle;
  maxAssetSizeMB: number;
  autoSaveDelay: number;
  showAnchorIndicators: boolean;
  annotationFontScale: number;
  editor: EditorConfig;
  storageDirectory: string;
}

export interface DocumentSnapshot {
  uri: string;
  workspaceRelativePath: string;
  languageId: string;
  version: number;
  text: string;
  eol: 'lf' | 'crlf';
}

export interface AssetUris {
  [assetPath: string]: string;
}

export interface InitMessage {
  type: 'init';
  document: DocumentSnapshot;
  annotations: Annotation[];
  assetUris: AssetUris;
  annotationsRevision: number;
  config: WebviewConfig;
  readOnly: boolean;
  readOnlyReason?: string;
  nativeEditorVisible: boolean;
  selectedAnnotationId?: string;
}

export interface DocumentChangedMessage {
  type: 'documentChanged';
  version: number;
  changes: Array<{ from: number; to: number; insert: string }>;
}

export interface DocumentResetMessage {
  type: 'documentReset';
  version: number;
  text: string;
  reason: 'resync' | 'external' | 'reload';
}

export interface AnnotationsUpdatedMessage {
  type: 'annotationsUpdated';
  annotations: Annotation[];
  assetUris: AssetUris;
  revision: number;
  source: 'disk' | 'webview' | 'anchor' | 'reanchor' | 'cleanup' | 'other';
}

export interface SetReadOnlyMessage {
  type: 'setReadOnly';
  readOnly: boolean;
  reason?: string;
}

export interface RevealLineMessage {
  type: 'revealLine';
  line: number;
  at: 'top' | 'center';
}

export interface ConfigChangedMessage {
  type: 'configChanged';
  config: WebviewConfig;
}

export interface HostCommandMessage {
  type: 'command';
  command:
    | 'toggleDrawingMode'
    | 'toggleAnnotationLayer'
    | 'undo'
    | 'redo'
    | 'addImage'
    | 'reanchorSelection'
    | 'selectAnnotation'
    | 'focus';
  annotationId?: string;
}

export interface ToastMessage {
  type: 'toast';
  level: 'info' | 'warn' | 'error';
  message: string;
  timeoutMs?: number;
}

export interface EditAckMessage {
  type: 'editAck';
  editId: string;
  version: number;
}

export interface EditRejectedMessage {
  type: 'editRejected';
  editId: string;
  reason: 'conflict' | 'failed' | 'readonly';
  text?: string;
  version?: number;
}

export interface AnnotationsAckMessage {
  type: 'annotationsAck';
  revision: number;
}

export interface AnnotationsRejectedMessage {
  type: 'annotationsRejected';
  reason: 'conflict' | 'invalid' | 'readonly';
  annotations?: Annotation[];
  assetUris?: AssetUris;
  revision?: number;
  message?: string;
}

export interface AssetSavedMessage {
  type: 'assetSaved';
  requestId: string;
  assetPath: string;
  assetUri: string;
  mime: string;
  bytes: number;
}

export interface AssetFailedMessage {
  type: 'assetFailed';
  requestId: string;
  message: string;
}

export interface NativeEditorStateMessage {
  type: 'nativeEditorState';
  visible: boolean;
}

export interface InsertImageMessage {
  type: 'insertImage';
  assetPath: string;
  assetUri: string;
  mime: string;
  aspect?: number;
}

export type HostToWebviewMessage =
  | InitMessage
  | DocumentChangedMessage
  | DocumentResetMessage
  | AnnotationsUpdatedMessage
  | SetReadOnlyMessage
  | RevealLineMessage
  | ConfigChangedMessage
  | HostCommandMessage
  | ToastMessage
  | EditAckMessage
  | EditRejectedMessage
  | AnnotationsAckMessage
  | AnnotationsRejectedMessage
  | AssetSavedMessage
  | AssetFailedMessage
  | NativeEditorStateMessage
  | InsertImageMessage;

export interface ReadyMessage {
  type: 'ready';
}

export interface ApplyEditMessage {
  type: 'applyEdit';
  editId: string;
  baseVersion: number;
  changes: Array<{ from: number; to: number; insert: string }>;
}

export interface AnnotationsCommitMessage {
  type: 'annotationsCommit';
  annotations: Annotation[];
  baseRevision: number;
  reason: 'draw' | 'style' | 'delete' | 'undo' | 'redo' | 'text' | 'reanchor' | 'import' | 'other';
}

export interface SaveAssetMessage {
  type: 'saveAsset';
  requestId: string;
  dataBase64: string;
  mime: string;
  fileName?: string;
  width?: number;
  height?: number;
}

export interface SelectAnnotationMessage {
  type: 'selectAnnotation';
  annotationId: string | null;
}

export interface ReanchorAnnotationMessage {
  type: 'reanchorAnnotation';
  annotationId: string;
  line: number;
  column?: number;
}

export interface OpenNativeEditorMessage {
  type: 'openNativeEditor';
  line?: number;
}

export interface RevealInNativeEditorMessage {
  type: 'revealInNativeEditor';
  line: number;
  column?: number;
}

export interface CursorChangedMessage {
  type: 'cursorChanged';
  line: number;
  column: number;
  selectionLine?: number;
}

export interface RequestResyncMessage {
  type: 'requestResync';
}

export interface WebviewLogMessage {
  type: 'log';
  level: 'debug' | 'info' | 'warn' | 'error';
  message: string;
  detail?: string;
}

export interface WebviewErrorMessage {
  type: 'error';
  message: string;
  detail?: string;
}

export interface RequestAddImageMessage {
  type: 'requestAddImage';
}

export type WebviewToHostMessage =
  | ReadyMessage
  | ApplyEditMessage
  | AnnotationsCommitMessage
  | SaveAssetMessage
  | SelectAnnotationMessage
  | ReanchorAnnotationMessage
  | OpenNativeEditorMessage
  | RevealInNativeEditorMessage
  | CursorChangedMessage
  | RequestResyncMessage
  | WebviewLogMessage
  | WebviewErrorMessage
  | RequestAddImageMessage;

export interface AnnotationDraft {
  kind: ShapeKind;
  tool: ToolId;
}

/** Runtime validation for webview -> host messages. Never trust the webview. */
export function parseWebviewMessage(input: unknown): WebviewToHostMessage | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const message = input as Record<string, unknown>;
  if (typeof message.type !== 'string') return undefined;
  switch (message.type) {
    case 'ready':
      return { type: 'ready' };
    case 'requestResync':
      return { type: 'requestResync' };
    case 'requestAddImage':
      return { type: 'requestAddImage' };
    case 'applyEdit': {
      if (typeof message.editId !== 'string' || typeof message.baseVersion !== 'number' || !Array.isArray(message.changes)) {
        return undefined;
      }
      const changes: Array<{ from: number; to: number; insert: string }> = [];
      for (const change of message.changes) {
        if (typeof change !== 'object' || change === null) return undefined;
        const candidate = change as Record<string, unknown>;
        if (typeof candidate.from !== 'number' || typeof candidate.to !== 'number' || typeof candidate.insert !== 'string') {
          return undefined;
        }
        if (!Number.isInteger(candidate.from) || !Number.isInteger(candidate.to) || candidate.from < 0 || candidate.to < candidate.from) {
          return undefined;
        }
        changes.push({ from: candidate.from, to: candidate.to, insert: candidate.insert.slice(0, 5_000_000) });
        if (changes.length > 1000) return undefined;
      }
      return { type: 'applyEdit', editId: message.editId.slice(0, 80), baseVersion: message.baseVersion, changes };
    }
    case 'annotationsCommit': {
      if (!Array.isArray(message.annotations) || typeof message.baseRevision !== 'number') return undefined;
      const reason = typeof message.reason === 'string' ? message.reason : 'other';
      const allowed = new Set(['draw', 'style', 'delete', 'undo', 'redo', 'text', 'reanchor', 'import', 'other']);
      return {
        type: 'annotationsCommit',
        annotations: message.annotations as Annotation[],
        baseRevision: message.baseRevision,
        reason: (allowed.has(reason) ? reason : 'other') as AnnotationsCommitMessage['reason'],
      };
    }
    case 'saveAsset': {
      if (
        typeof message.requestId !== 'string' ||
        typeof message.dataBase64 !== 'string' ||
        typeof message.mime !== 'string' ||
        message.dataBase64.length > 90_000_000
      ) {
        return undefined;
      }
      return {
        type: 'saveAsset',
        requestId: message.requestId.slice(0, 80),
        dataBase64: message.dataBase64,
        mime: message.mime.slice(0, 80),
        fileName: typeof message.fileName === 'string' ? message.fileName.slice(0, 200) : undefined,
        width: typeof message.width === 'number' ? message.width : undefined,
        height: typeof message.height === 'number' ? message.height : undefined,
      };
    }
    case 'selectAnnotation':
      return {
        type: 'selectAnnotation',
        annotationId: typeof message.annotationId === 'string' ? message.annotationId.slice(0, 80) : null,
      };
    case 'reanchorAnnotation':
      if (typeof message.annotationId !== 'string' || typeof message.line !== 'number' || !Number.isInteger(message.line) || message.line < 1) {
        return undefined;
      }
      return {
        type: 'reanchorAnnotation',
        annotationId: message.annotationId.slice(0, 80),
        line: message.line,
        column: typeof message.column === 'number' ? Math.max(0, Math.floor(message.column)) : undefined,
      };
    case 'openNativeEditor':
      return {
        type: 'openNativeEditor',
        line: typeof message.line === 'number' && Number.isInteger(message.line) && message.line > 0 ? message.line : undefined,
      };
    case 'revealInNativeEditor':
      if (typeof message.line !== 'number' || !Number.isInteger(message.line) || message.line < 1) return undefined;
      return {
        type: 'revealInNativeEditor',
        line: message.line,
        column: typeof message.column === 'number' ? Math.max(0, Math.floor(message.column)) : undefined,
      };
    case 'cursorChanged':
      if (typeof message.line !== 'number' || !Number.isInteger(message.line) || message.line < 1) return undefined;
      return {
        type: 'cursorChanged',
        line: message.line,
        column: typeof message.column === 'number' ? Math.max(0, Math.floor(message.column)) : 0,
        selectionLine:
          typeof message.selectionLine === 'number' && Number.isInteger(message.selectionLine) && message.selectionLine > 0
            ? message.selectionLine
            : undefined,
      };
    case 'log':
      return {
        type: 'log',
        level: message.level === 'debug' || message.level === 'warn' || message.level === 'error' ? message.level : 'info',
        message: typeof message.message === 'string' ? message.message.slice(0, 2000) : 'webview log',
        detail: typeof message.detail === 'string' ? message.detail.slice(0, 8000) : undefined,
      };
    case 'error':
      return {
        type: 'error',
        message: typeof message.message === 'string' ? message.message.slice(0, 2000) : 'Unknown webview error',
        detail: typeof message.detail === 'string' ? message.detail.slice(0, 8000) : undefined,
      };
    default:
      return undefined;
  }
}
