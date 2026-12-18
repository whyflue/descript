import {
  MAX_ANNOTATIONS_PER_FILE,
  MAX_POINTS_PER_STROKE,
  type Annotation,
  type StrokePoint,
  type StrokeStyle,
} from '../models/Annotation';
import type { EditorTheme, ThemeKind } from '../core/theme';
import type { EditorOptions } from './editorOptions';
import { validateStrokePoint, validateStrokeStyle } from './validation';

export type { EditorTheme, ThemeKind, ThemeTokenRule } from '../core/theme';
export type { EditorOptions } from './editorOptions';
export type { WordWrapMode } from './editorOptions';

export const MAX_DOCUMENT_TEXT_LENGTH = 20_000_000;

export type EolString = '\n' | '\r\n';

export interface EditorSettings {
  /** All VS Code `editor.*` options supported by standalone Monaco. */
  editor: EditorOptions;
  defaultStrokeColor: string;
  defaultStrokeWidth: number;
}

/** Messages sent by the webview to the extension host. */
export type WebviewToHostMessage =
  | { type: 'ready' }
  | { type: 'edit'; requestId: number; baseVersion: number; text: string }
  | { type: 'save' }
  | {
      type: 'createFreehand';
      strokeId: string;
      line: number;
      column: number;
      points: StrokePoint[];
      style: StrokeStyle;
    }
  | { type: 'deleteAnnotations'; deletionId: string; ids: string[] }
  | { type: 'fatal'; message: string };

/** Messages sent by the extension host to the webview. */
export type HostToWebviewMessage =
  | {
      type: 'init';
      sessionId: string;
      documentUri: string;
      relativePath: string;
      languageId: string;
      text: string;
      version: number;
      eol: EolString;
      annotations: Annotation[];
      settings: EditorSettings;
      theme: EditorTheme;
    }
  | { type: 'documentChanged'; version: number; text: string; eol: EolString; originSessionId?: string }
  | { type: 'editAck'; requestId: number; version: number }
  | { type: 'resync'; requestId?: number; version: number; text: string; eol: EolString }
  | {
      type: 'annotationsUpdated';
      annotations: Annotation[];
      acknowledgedStrokeId?: string;
      acknowledgedDeletionId?: string;
    }
  | { type: 'annotationFailed'; strokeId: string; message: string }
  | { type: 'command'; command: 'toggleDrawingMode' }
  | { type: 'settingsChanged'; settings: EditorSettings }
  | { type: 'themeChanged'; theme: EditorTheme }
  | { type: 'notice'; level: 'info' | 'warning' | 'error'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;
}

/**
 * Runtime trust-boundary validator for every message coming from the webview.
 * Returns a freshly built, sanitized message or `undefined` for malformed input.
 */
export function parseWebviewMessage(raw: unknown): WebviewToHostMessage | undefined {
  if (!isRecord(raw) || typeof raw.type !== 'string') return undefined;

  switch (raw.type) {
    case 'ready':
      return { type: 'ready' };

    case 'save':
      return { type: 'save' };

    case 'fatal': {
      if (typeof raw.message !== 'string') return undefined;
      const message = raw.message.trim().slice(0, 2000);
      if (!message) return undefined;
      return { type: 'fatal', message };
    }

    case 'edit': {
      if (!isNonNegativeInteger(raw.requestId, 2_147_483_647)) return undefined;
      if (!isNonNegativeInteger(raw.baseVersion)) return undefined;
      if (typeof raw.text !== 'string' || raw.text.length > MAX_DOCUMENT_TEXT_LENGTH) return undefined;
      return {
        type: 'edit',
        requestId: raw.requestId,
        baseVersion: raw.baseVersion,
        text: raw.text,
      };
    }

    case 'createFreehand': {
      if (typeof raw.strokeId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw.strokeId)) return undefined;
      if (!isNonNegativeInteger(raw.line, 10_000_000) || raw.line < 1) return undefined;
      if (!isNonNegativeInteger(raw.column, 10_000_000)) return undefined;
      if (!Array.isArray(raw.points) || raw.points.length === 0 || raw.points.length > MAX_POINTS_PER_STROKE) {
        return undefined;
      }

      const issues: Array<{ path: string; message: string }> = [];
      const points: StrokePoint[] = [];
      for (let index = 0; index < raw.points.length; index += 1) {
        const point = validateStrokePoint(raw.points[index], `points[${index}]`, issues);
        if (point) points.push(point);
      }
      const style = validateStrokeStyle(raw.style, 'style', issues);
      if (issues.length > 0 || !style) return undefined;

      return {
        type: 'createFreehand',
        strokeId: raw.strokeId,
        line: raw.line,
        column: raw.column,
        points,
        style,
      };
    }

    case 'deleteAnnotations': {
      if (typeof raw.deletionId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw.deletionId)) return undefined;
      if (!Array.isArray(raw.ids) || raw.ids.length === 0 || raw.ids.length > MAX_ANNOTATIONS_PER_FILE) {
        return undefined;
      }
      const ids: string[] = [];
      const seen = new Set<string>();
      for (const value of raw.ids) {
        if (typeof value !== 'string' || value.length === 0 || value.length > 128) return undefined;
        if (seen.has(value)) continue;
        seen.add(value);
        ids.push(value);
      }
      if (ids.length === 0) return undefined;
      return { type: 'deleteAnnotations', deletionId: raw.deletionId, ids };
    }

    default:
      return undefined;
  }
}
