import path from 'node:path';
import * as vscode from 'vscode';
import type { LineChange } from '../core/anchoring';
import { createDefaultStyle, normalizeHexColor, type AnnotationStyle } from '../shared/model';
import type { DocumentSnapshot, EditorConfig, WebviewConfig, WebviewMode } from '../shared/protocol';
import { normalizeStorageDirectory } from '../storage/paths';

export function workspaceFolderFor(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
  return vscode.workspace.getWorkspaceFolder(uri);
}

export function relativeWorkspacePath(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string | undefined {
  if (uri.scheme !== 'file') return undefined;
  const relative = path.relative(folder.uri.fsPath, uri.fsPath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join('/');
}

export function storageDirectory(): string {
  const configured = vscode.workspace.getConfiguration('descript').get<string>('storageDirectory');
  return normalizeStorageDirectory(configured);
}

export function storageUri(folder: vscode.WorkspaceFolder): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, ...storageDirectory().split('/'));
}

export function annotationAssetUri(folder: vscode.WorkspaceFolder, assetPath: string): vscode.Uri {
  return vscode.Uri.joinPath(folder.uri, ...storageDirectory().split('/'), ...assetPath.split('/'));
}

export function editorConfigFor(document: vscode.TextDocument): EditorConfig {
  const editor = vscode.workspace.getConfiguration('editor', document.uri);
  const descript = vscode.workspace.getConfiguration('descript', document.uri);
  const fontSize = numberSetting(editor.get<number>('fontSize'), 14);
  const rawLineHeight = numberSetting(editor.get<number>('lineHeight'), 0);
  const fontLigatures = editor.get<boolean | string>('fontLigatures', false);
  return {
    fontFamily: stringSetting(editor.get<string>('fontFamily'), "'Cascadia Code', 'Fira Code', Consolas, monospace"),
    fontSize,
    lineHeight: rawLineHeight > 0 ? rawLineHeight : Math.round(fontSize * 1.5),
    tabSize: numberSetting(editor.get<number>('tabSize'), 4),
    insertSpaces: editor.get<boolean>('insertSpaces', true),
    wordWrap: descript.get<boolean>('wordWrap', false),
    fontLigatures: fontLigatures === true || (typeof fontLigatures === 'string' && fontLigatures !== 'false' && fontLigatures !== 'off'),
  };
}

export function defaultStyleFromSettings(document: vscode.TextDocument): AnnotationStyle {
  const config = vscode.workspace.getConfiguration('descript', document.uri);
  const color = config.get<string>('defaultColor', '#3B82F6');
  const width = config.get<number>('defaultStrokeWidth', 2);
  const style = createDefaultStyle();
  return {
    ...style,
    stroke: normalizeHexColor(color, style.stroke),
    strokeWidth: clampNumber(width, 0.5, 24, style.strokeWidth),
  };
}

export function webviewConfigFor(
  document: vscode.TextDocument,
  mode: WebviewMode,
  showAnchorIndicators: boolean,
): WebviewConfig {
  const descript = vscode.workspace.getConfiguration('descript', document.uri);
  return {
    mode,
    defaultStyle: defaultStyleFromSettings(document),
    maxAssetSizeMB: clampNumber(descript.get<number>('maxAssetSizeMB'), 1, 100, 15),
    autoSaveDelay: clampNumber(descript.get<number>('autoSaveDelay'), 50, 5000, 350),
    showAnchorIndicators,
    annotationFontScale: clampNumber(descript.get<number>('annotationFontScale'), 0.5, 2, 1),
    editor: editorConfigFor(document),
    storageDirectory: storageDirectory(),
  };
}

export function documentSnapshotFor(document: vscode.TextDocument, folder: vscode.WorkspaceFolder): DocumentSnapshot {
  const relative = relativeWorkspacePath(folder, document.uri);
  return {
    uri: document.uri.toString(),
    workspaceRelativePath: relative ?? path.basename(document.uri.fsPath),
    languageId: document.languageId,
    version: document.version,
    text: document.getText(),
    eol: document.eol === vscode.EndOfLine.CRLF ? 'crlf' : 'lf',
  };
}

/**
 * Translate VS Code content changes into the line-based change model used by
 * the anchoring engine. VS Code reports every range against the document
 * *before* the edit, so this translation is safe to batch.
 */
export function lineChangesFromEvent(event: vscode.TextDocumentChangeEvent): LineChange[] {
  const changes: LineChange[] = [];
  for (const change of event.contentChanges) {
    const startLine = change.range.start.line + 1;
    let endLine = change.range.end.line + 1;
    // A selection that ends at column 0 of the following line does not touch
    // that following line. Keep it outside the replaced range so anchors on it
    // shift instead of being marked dirty.
    if (change.range.end.character === 0 && change.range.end.line > change.range.start.line) {
      endLine -= 1;
    }
    const removedNewlines = change.range.end.line - change.range.start.line;
    const insertedNewlines = countNewlines(change.text);
    changes.push({
      startLine,
      endLine: Math.max(startLine, endLine),
      lineDelta: insertedNewlines - removedNewlines,
    });
  }
  return changes;
}

function countNewlines(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) count += 1;
  }
  return count;
}

export function stringSetting(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export function numberSetting(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function isFileUri(uri: vscode.Uri): boolean {
  return uri.scheme === 'file';
}
