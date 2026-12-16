import * as vscode from 'vscode';
import {
  DEFAULT_STROKE_COLOR,
  DEFAULT_STROKE_WIDTH,
  MAX_STROKE_WIDTH,
  MIN_STROKE_WIDTH,
  clamp,
  normalizeHexColor,
} from '../models/Annotation';
import type { EditorSettings, EolString, ThemeKind, WordWrapMode } from '../shared/protocol';

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'false' || value.toLowerCase() === 'off') return false;
    if (value.toLowerCase() === 'true' || value.toLowerCase() === 'on') return true;
  }
  return fallback;
}

function wordWrapMode(value: unknown): WordWrapMode {
  if (value === 'on' || value === 'off' || value === 'wordWrapColumn' || value === 'bounded') return value;
  return 'off';
}

/** Read the relevant VS Code settings for a document (including language overrides). */
export function readEditorSettings(document: vscode.TextDocument): EditorSettings {
  const editor = vscode.workspace.getConfiguration('editor', {
    uri: document.uri,
    languageId: document.languageId,
  });
  const descript = vscode.workspace.getConfiguration('descript', document.uri);

  const fontFamily = (editor.get<string>('fontFamily', '') || '').trim();
  const fontSize = clamp(Math.round(asNumber(editor.get('fontSize'), 14)), 6, 100);
  const lineHeight = clamp(Math.round(asNumber(editor.get('lineHeight'), 0)), 0, 200);
  const tabSize = clamp(Math.round(asNumber(editor.get('tabSize'), 4)), 1, 16);
  const insertSpaces = asBoolean(editor.get('insertSpaces'), true);
  const rawLigatures = editor.get('fontLigatures');
  const fontLigatures =
    typeof rawLigatures === 'string' ? rawLigatures.trim().length > 0 : asBoolean(rawLigatures, false);
  const wordWrap = wordWrapMode(editor.get('wordWrap'));
  const wordWrapColumn = clamp(Math.round(asNumber(editor.get('wordWrapColumn'), 80)), 20, 1000);
  const minimapSetting = editor.get<{ enabled?: unknown }>('minimap');
  const minimap = asBoolean(minimapSetting?.enabled, true);
  const scrollBeyondLastLine = asBoolean(editor.get('scrollBeyondLastLine'), true);

  const rawColor = descript.get<string>('defaultStrokeColor', DEFAULT_STROKE_COLOR);
  const defaultStrokeColor = normalizeHexColor(
    typeof rawColor === 'string' ? rawColor : DEFAULT_STROKE_COLOR,
    DEFAULT_STROKE_COLOR,
  );
  const defaultStrokeWidth = Math.round(
    clamp(asNumber(descript.get('defaultStrokeWidth'), DEFAULT_STROKE_WIDTH), MIN_STROKE_WIDTH, MAX_STROKE_WIDTH) * 100,
  ) / 100;

  return {
    fontFamily: fontFamily || 'Consolas, "Courier New", monospace',
    fontSize,
    lineHeight,
    tabSize,
    insertSpaces,
    fontLigatures,
    wordWrap,
    wordWrapColumn,
    minimap,
    scrollBeyondLastLine,
    defaultStrokeColor,
    defaultStrokeWidth,
  };
}

export function eolOf(document: vscode.TextDocument): EolString {
  return document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
}

export function readThemeKind(): ThemeKind {
  switch (vscode.window.activeColorTheme.kind) {
    case vscode.ColorThemeKind.Light:
      return 'light';
    case vscode.ColorThemeKind.HighContrast:
      return 'high-contrast';
    case vscode.ColorThemeKind.HighContrastLight:
      return 'high-contrast-light';
    case vscode.ColorThemeKind.Dark:
    default:
      return 'dark';
  }
}
