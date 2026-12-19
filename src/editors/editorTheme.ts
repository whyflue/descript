import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  buildEditorTheme,
  mergeResolvedThemes,
  normalizeThemeFile,
  parseJsonc,
  type EditorTheme,
  type ResolvedThemeData,
  type ThemeKind,
} from '../core/theme';
import { readThemeKind } from './editorSettings';

interface ThemeContribution {
  extensionPath: string;
  id?: string;
  rawLabel?: string;
  label: string;
  uiTheme?: string;
  themePath: string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJsonObject(filePath: string): UnknownRecord | undefined {
  try {
    const parsed = parseJsonc(fs.readFileSync(filePath, 'utf8'));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

const nlsCache = new Map<string, Record<string, string>>();

function readExtensionNls(extensionPath: string): Record<string, string> {
  const cached = nlsCache.get(extensionPath);
  if (cached) return cached;
  const locale = (vscode.env.language || 'en').toLowerCase();
  const candidates = [
    path.join(extensionPath, `package.nls.${locale}.json`),
    path.join(extensionPath, `package.nls.${locale.split('-')[0] ?? locale}.json`),
    path.join(extensionPath, 'package.nls.json'),
  ];
  const merged: Record<string, string> = {};
  // Apply the fallback first, then locale-specific strings.
  for (const candidate of [...candidates].reverse()) {
    const parsed = readJsonObject(candidate);
    if (!parsed) continue;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') merged[key] = value;
    }
  }
  nlsCache.set(extensionPath, merged);
  return merged;
}

function resolveNlsLabel(raw: string | undefined, nls: Record<string, string>): string | undefined {
  if (!raw) return undefined;
  const match = /^%(.+)%$/.exec(raw);
  if (!match) return raw;
  return nls[match[1] ?? ''] ?? raw.slice(1, -1);
}

function collectThemeContributions(): ThemeContribution[] {
  const contributions: ThemeContribution[] = [];
  for (const extension of vscode.extensions.all) {
    const packageJSON = extension.packageJSON as unknown;
    if (!isRecord(packageJSON)) continue;
    const contributes = packageJSON.contributes;
    if (!isRecord(contributes)) continue;
    const themes = contributes.themes;
    if (!Array.isArray(themes)) continue;
    const nls = readExtensionNls(extension.extensionPath);
    for (const rawTheme of themes) {
      if (!isRecord(rawTheme)) continue;
      const relativePath = rawTheme.path;
      if (typeof relativePath !== 'string' || !relativePath.trim()) continue;
      const themePath = path.resolve(extension.extensionPath, relativePath);
      const id = typeof rawTheme.id === 'string' ? rawTheme.id : undefined;
      const rawLabel = typeof rawTheme.label === 'string' ? rawTheme.label : undefined;
      const label = resolveNlsLabel(rawLabel, nls) ?? id ?? path.basename(relativePath);
      contributions.push({
        extensionPath: extension.extensionPath,
        id,
        rawLabel,
        label,
        uiTheme: typeof rawTheme.uiTheme === 'string' ? rawTheme.uiTheme : undefined,
        themePath,
      });
    }
  }
  return contributions;
}

function normalizeThemeName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^default\s+/, '')
    .replace(/\s+\(default (?:dark|light|high contrast)\)$/, '');
}

function kindFallbackNames(kind: ThemeKind): readonly string[] {
  switch (kind) {
    case 'light':
      return ['Light Modern', 'Default Light Modern', 'Light+', 'Default Light+', 'Light 2026', 'Light (Visual Studio)'];
    case 'high-contrast':
      return ['Default High Contrast', 'Dark High Contrast', 'High Contrast'];
    case 'high-contrast-light':
      return ['Default High Contrast Light', 'Light High Contrast', 'High Contrast Light'];
    case 'dark':
    default:
      return ['Dark Modern', 'Default Dark Modern', 'Dark+', 'Default Dark+', 'Dark 2026', 'Dark (Visual Studio)'];
  }
}

function kindUiTheme(kind: ThemeKind): string {
  switch (kind) {
    case 'light':
      return 'vs';
    case 'high-contrast':
      return 'hc-black';
    case 'high-contrast-light':
      return 'hc-light';
    case 'dark':
    default:
      return 'vs-dark';
  }
}

function findThemeContribution(
  setting: string,
  contributions: readonly ThemeContribution[],
  kind: ThemeKind,
): ThemeContribution | undefined {
  const names = setting ? [setting] : kindFallbackNames(kind);
  for (const name of names) {
    const exact = contributions.find(
      (item) => item.id === name || item.label === name || item.rawLabel === name,
    );
    if (exact) return exact;
  }
  for (const name of names) {
    const normalized = normalizeThemeName(name);
    if (!normalized) continue;
    const match = contributions.find(
      (item) =>
        (item.id !== undefined && normalizeThemeName(item.id) === normalized) ||
        normalizeThemeName(item.label) === normalized,
    );
    if (match) return match;
  }
  if (!setting) {
    const uiTheme = kindUiTheme(kind);
    return contributions.find((item) => item.uiTheme === uiTheme);
  }
  return undefined;
}

function resolveRelativeFile(baseDir: string, reference: string): string | undefined {
  if (!reference.trim()) return undefined;
  const tryPaths = [path.resolve(baseDir, reference)];
  if (!path.extname(reference)) tryPaths.push(`${tryPaths[0]}.json`);
  for (const candidate of tryPaths) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return undefined;
}

function loadTokenColorsReference(baseDir: string, reference: string): unknown[] | undefined {
  const resolved = resolveRelativeFile(baseDir, reference);
  if (!resolved) return undefined;
  try {
    const text = fs.readFileSync(resolved, 'utf8');
    if (text.trimStart().startsWith('<')) {
      // XML plist (.tmTheme) syntax is not parsed here. Report the token source
      // as unavailable so the webview keeps Monaco's base token rules instead
      // of replacing every token with the default foreground.
      return undefined;
    }
    const parsed = parseJsonc(text);
    if (Array.isArray(parsed)) return parsed;
    if (isRecord(parsed) && Array.isArray(parsed.tokenColors)) return parsed.tokenColors;
    return undefined;
  } catch {
    return undefined;
  }
}

interface LoadedTheme {
  data: ResolvedThemeData;
  /** True when at least one token color source in the include chain was parsed. */
  tokenColorsAvailable: boolean;
}

function loadThemeFile(filePath: string, active: Set<string>, depth: number): LoadedTheme | undefined {
  if (depth > 16) return undefined;
  const resolved = path.resolve(filePath);
  if (active.has(resolved)) return undefined;
  active.add(resolved);
  try {
    let text: string;
    try {
      text = fs.readFileSync(resolved, 'utf8');
    } catch {
      return undefined;
    }
    const raw = parseJsonc(text);
    const data = normalizeThemeFile(raw);
    if (!data) return undefined;
    const inlineTokenColors = isRecord(raw) && Array.isArray(raw.tokenColors);
    const hasInlineSemanticColors =
      isRecord(raw) &&
      isRecord(raw.semanticTokenColors) &&
      Object.keys(raw.semanticTokenColors).length > 0;

    let base: LoadedTheme | undefined;
    if (data.include) {
      const includePath = resolveRelativeFile(path.dirname(resolved), data.include);
      if (includePath) base = loadThemeFile(includePath, active, depth + 1);
    }

    let child = data;
    let childTokenColorsAvailable = inlineTokenColors || hasInlineSemanticColors;
    if (data.tokenColorsReference) {
      const referenced = loadTokenColorsReference(path.dirname(resolved), data.tokenColorsReference);
      child = { ...data, tokenColors: referenced ?? [] };
      childTokenColorsAvailable = childTokenColorsAvailable || referenced !== undefined;
    }
    return {
      data: mergeResolvedThemes(base?.data, child),
      tokenColorsAvailable: (base?.tokenColorsAvailable ?? false) || childTokenColorsAvailable,
    };
  } finally {
    active.delete(resolved);
  }
}

/**
 * Resolve the active VS Code color theme (colors and TextMate token colors)
 * into data the webview can apply to Monaco.
 */
export function readEditorTheme(document?: vscode.TextDocument): EditorTheme {
  const kind = readThemeKind();
  const scope = document ? { uri: document.uri, languageId: document.languageId } : undefined;
  const workbench = vscode.workspace.getConfiguration('workbench', document ? document.uri : undefined);
  const rawSetting = workbench.get<unknown>('colorTheme');
  const setting = typeof rawSetting === 'string' ? rawSetting.trim() : '';
  const contributions = collectThemeContributions();
  const contribution = findThemeContribution(setting, contributions, kind);

  let resolved: LoadedTheme | undefined;
  if (contribution) {
    resolved = loadThemeFile(contribution.themePath, new Set<string>(), 0);
  }
  const data = resolved?.data;

  const name = contribution?.label ?? data?.name ?? setting ?? 'Default';
  const themeNames = [
    setting,
    contribution?.id,
    contribution?.label,
    contribution?.rawLabel,
    data?.name,
  ].filter((value): value is string => typeof value === 'string' && value.trim().length > 0);

  const editorConfig = vscode.workspace.getConfiguration('editor', scope);
  const colorCustomizations = workbench.get<unknown>('colorCustomizations');
  const tokenColorCustomizations = editorConfig.get<unknown>('tokenColorCustomizations');
  const semanticTokenColorCustomizations = editorConfig.get<unknown>('semanticTokenColorCustomizations');

  return buildEditorTheme({
    kind,
    name,
    themeColors: data?.colors ?? {},
    tokenColors: data?.tokenColors ?? [],
    semanticTokenColors: data?.semanticTokenColors,
    themeNames,
    colorCustomizations,
    tokenColorCustomizations,
    semanticTokenColorCustomizations,
    languageId: document?.languageId,
    includeTokenRules: resolved?.tokenColorsAvailable === true,
  });
}
