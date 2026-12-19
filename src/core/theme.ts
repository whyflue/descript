/**
 * Pure helpers for synchronizing VS Code color themes with the Monaco editor.
 *
 * VS Code exposes workbench colors to webviews as CSS variables, but syntax
 * token colors live in the active color theme file (including `include` chains
 * and user `editor.tokenColorCustomizations`). This module parses those files,
 * resolves their TextMate token colors and translates the common scopes into
 * Monaco token rules. It has no VS Code or DOM dependencies so it can be unit
 * tested in plain Node.
 */

export type ThemeKind = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light';

export interface ThemeTokenRule {
  token: string;
  /** Normalized `#RRGGBB` or `#RRGGBBAA` value. */
  foreground?: string;
  /** Normalized `#RRGGBB` or `#RRGGBBAA` value. */
  background?: string;
  fontStyle?: string;
}

export interface EditorTheme {
  kind: ThemeKind;
  /** Active theme label/name, when it could be resolved. */
  name: string;
  /** Monaco color ids mapped to normalized CSS colors. */
  colors: Record<string, string>;
  rules: ThemeTokenRule[];
}

export interface ThemeFileData {
  name?: string;
  include?: string;
  colors: Record<string, string>;
  tokenColors: unknown[];
  tokenColorsReference?: string;
  semanticTokenColors?: Record<string, unknown>;
}

export interface ResolvedThemeData {
  name?: string;
  colors: Record<string, string>;
  tokenColors: unknown[];
  semanticTokenColors?: Record<string, unknown>;
}

export interface BuildEditorThemeInput {
  kind: ThemeKind;
  name: string;
  /** VS Code color ids from the resolved theme file. */
  themeColors: Record<string, string>;
  /** Raw `tokenColors` entries from the resolved theme file chain. */
  tokenColors: readonly unknown[];
  /** Raw `semanticTokenColors` from the resolved theme file. */
  semanticTokenColors?: Record<string, unknown>;
  /** Theme labels/ids/names used to match `[Theme Name]` customizations. */
  themeNames?: readonly string[];
  colorCustomizations?: unknown;
  tokenColorCustomizations?: unknown;
  semanticTokenColorCustomizations?: unknown;
  /** Document language id used for language-qualified semantic token selectors. */
  languageId?: string;
  /** When false (for example an unresolved theme file), keep Monaco's built-in token rules. */
  includeTokenRules?: boolean;
}

/**
 * VS Code color id -> Monaco color id pairs. The webview resolves the VS Code
 * value from the injected `--vscode-*` CSS variable; the host uses the same
 * table to pass resolved theme-file colors as a fallback.
 */
export const MONACO_THEME_COLOR_BINDINGS: ReadonlyArray<readonly [string, string]> = [
  ['editor.background', 'editor.background'],
  ['editor.foreground', 'editor.foreground'],
  ['editorLineNumber.foreground', 'editorLineNumber.foreground'],
  ['editorLineNumber.activeForeground', 'editorLineNumber.activeForeground'],
  ['editorLineNumber.dimmedForeground', 'editorLineNumber.dimmedForeground'],
  ['editorActiveLineNumber.foreground', 'editorActiveLineNumber.foreground'],
  ['editor.lineHighlightBackground', 'editor.lineHighlightBackground'],
  ['editor.lineHighlightBorder', 'editor.lineHighlightBorder'],
  ['editor.inactiveLineHighlightBackground', 'editor.inactiveLineHighlightBackground'],
  ['editorCursor.foreground', 'editorCursor.foreground'],
  ['editorCursor.background', 'editorCursor.background'],
  ['editorMultiCursor.primary.foreground', 'editorMultiCursor.primary.foreground'],
  ['editorMultiCursor.primary.background', 'editorMultiCursor.primary.background'],
  ['editorMultiCursor.secondary.foreground', 'editorMultiCursor.secondary.foreground'],
  ['editorMultiCursor.secondary.background', 'editorMultiCursor.secondary.background'],
  ['editor.selectionBackground', 'editor.selectionBackground'],
  ['editor.inactiveSelectionBackground', 'editor.inactiveSelectionBackground'],
  ['editor.selectionForeground', 'editor.selectionForeground'],
  ['editor.selectionHighlightBackground', 'editor.selectionHighlightBackground'],
  ['editor.selectionHighlightBorder', 'editor.selectionHighlightBorder'],
  ['editor.wordHighlightBackground', 'editor.wordHighlightBackground'],
  ['editor.wordHighlightBorder', 'editor.wordHighlightBorder'],
  ['editor.wordHighlightStrongBackground', 'editor.wordHighlightStrongBackground'],
  ['editor.wordHighlightStrongBorder', 'editor.wordHighlightStrongBorder'],
  ['editor.wordHighlightTextBackground', 'editor.wordHighlightTextBackground'],
  ['editor.wordHighlightTextBorder', 'editor.wordHighlightTextBorder'],
  ['editor.symbolHighlightBackground', 'editor.symbolHighlightBackground'],
  ['editor.symbolHighlightBorder', 'editor.symbolHighlightBorder'],
  ['editor.findMatchForeground', 'editor.findMatchForeground'],
  ['editor.findMatchBackground', 'editor.findMatchBackground'],
  ['editor.findMatchBorder', 'editor.findMatchBorder'],
  ['editor.findMatchHighlightForeground', 'editor.findMatchHighlightForeground'],
  ['editor.findMatchHighlightBackground', 'editor.findMatchHighlightBackground'],
  ['editor.findMatchHighlightBorder', 'editor.findMatchHighlightBorder'],
  ['editor.findRangeHighlightBackground', 'editor.findRangeHighlightBackground'],
  ['editor.findRangeHighlightBorder', 'editor.findRangeHighlightBorder'],
  ['editor.hoverHighlightBackground', 'editor.hoverHighlightBackground'],
  ['editor.foldBackground', 'editor.foldBackground'],
  ['editor.rangeHighlightBackground', 'editor.rangeHighlightBackground'],
  ['editor.rangeHighlightBorder', 'editor.rangeHighlightBorder'],
  ['editor.linkedEditingBackground', 'editor.linkedEditingBackground'],
  ['editorIndentGuide.background', 'editorIndentGuide.background1'],
  ['editorIndentGuide.background1', 'editorIndentGuide.background1'],
  ['editorIndentGuide.background2', 'editorIndentGuide.background2'],
  ['editorIndentGuide.background3', 'editorIndentGuide.background3'],
  ['editorIndentGuide.background4', 'editorIndentGuide.background4'],
  ['editorIndentGuide.background5', 'editorIndentGuide.background5'],
  ['editorIndentGuide.background6', 'editorIndentGuide.background6'],
  ['editorIndentGuide.activeBackground', 'editorIndentGuide.activeBackground1'],
  ['editorIndentGuide.activeBackground1', 'editorIndentGuide.activeBackground1'],
  ['editorIndentGuide.activeBackground2', 'editorIndentGuide.activeBackground2'],
  ['editorIndentGuide.activeBackground3', 'editorIndentGuide.activeBackground3'],
  ['editorIndentGuide.activeBackground4', 'editorIndentGuide.activeBackground4'],
  ['editorIndentGuide.activeBackground5', 'editorIndentGuide.activeBackground5'],
  ['editorIndentGuide.activeBackground6', 'editorIndentGuide.activeBackground6'],
  ['editorWhitespace.foreground', 'editorWhitespace.foreground'],
  ['editorRuler.foreground', 'editorRuler.foreground'],
  ['editorGutter.background', 'editorGutter.background'],
  ['editorGutter.foldingControlForeground', 'editorGutter.foldingControlForeground'],
  ['editorBracketMatch.background', 'editorBracketMatch.background'],
  ['editorBracketMatch.border', 'editorBracketMatch.border'],
  ['editorBracketMatch.foreground', 'editorBracketMatch.foreground'],
  ['editorBracketHighlight.foreground1', 'editorBracketHighlight.foreground1'],
  ['editorBracketHighlight.foreground2', 'editorBracketHighlight.foreground2'],
  ['editorBracketHighlight.foreground3', 'editorBracketHighlight.foreground3'],
  ['editorBracketHighlight.foreground4', 'editorBracketHighlight.foreground4'],
  ['editorBracketHighlight.foreground5', 'editorBracketHighlight.foreground5'],
  ['editorBracketHighlight.foreground6', 'editorBracketHighlight.foreground6'],
  ['editorBracketHighlight.unexpectedBracket.foreground', 'editorBracketHighlight.unexpectedBracket.foreground'],
  ['editorBracketPairGuide.background1', 'editorBracketPairGuide.background1'],
  ['editorBracketPairGuide.background2', 'editorBracketPairGuide.background2'],
  ['editorBracketPairGuide.background3', 'editorBracketPairGuide.background3'],
  ['editorBracketPairGuide.background4', 'editorBracketPairGuide.background4'],
  ['editorBracketPairGuide.background5', 'editorBracketPairGuide.background5'],
  ['editorBracketPairGuide.background6', 'editorBracketPairGuide.background6'],
  ['editorBracketPairGuide.activeBackground1', 'editorBracketPairGuide.activeBackground1'],
  ['editorBracketPairGuide.activeBackground2', 'editorBracketPairGuide.activeBackground2'],
  ['editorBracketPairGuide.activeBackground3', 'editorBracketPairGuide.activeBackground3'],
  ['editorBracketPairGuide.activeBackground4', 'editorBracketPairGuide.activeBackground4'],
  ['editorBracketPairGuide.activeBackground5', 'editorBracketPairGuide.activeBackground5'],
  ['editorBracketPairGuide.activeBackground6', 'editorBracketPairGuide.activeBackground6'],
  ['editorWidget.background', 'editorWidget.background'],
  ['editorWidget.foreground', 'editorWidget.foreground'],
  ['editorWidget.border', 'editorWidget.border'],
  ['editorWidget.resizeBorder', 'editorWidget.resizeBorder'],
  ['editorSuggestWidget.background', 'editorSuggestWidget.background'],
  ['editorSuggestWidget.border', 'editorSuggestWidget.border'],
  ['editorSuggestWidget.foreground', 'editorSuggestWidget.foreground'],
  ['editorSuggestWidget.selectedBackground', 'editorSuggestWidget.selectedBackground'],
  ['editorSuggestWidget.selectedForeground', 'editorSuggestWidget.selectedForeground'],
  ['editorSuggestWidget.highlightForeground', 'editorSuggestWidget.highlightForeground'],
  ['editorSuggestWidget.focusHighlightForeground', 'editorSuggestWidget.focusHighlightForeground'],
  ['editorSuggestWidget.focusOutline', 'editorSuggestWidget.focusOutline'],
  ['editorSuggestWidget.selectedIconForeground', 'editorSuggestWidget.selectedIconForeground'],
  ['editorSuggestWidgetStatus.foreground', 'editorSuggestWidgetStatus.foreground'],
  ['editorHoverWidget.background', 'editorHoverWidget.background'],
  ['editorHoverWidget.foreground', 'editorHoverWidget.foreground'],
  ['editorHoverWidget.border', 'editorHoverWidget.border'],
  ['editorHoverWidget.highlightForeground', 'editorHoverWidget.highlightForeground'],
  ['editorHoverWidget.statusBarBackground', 'editorHoverWidget.statusBarBackground'],
  ['editorGhostText.foreground', 'editorGhostText.foreground'],
  ['editorGhostText.background', 'editorGhostText.background'],
  ['editorGhostText.border', 'editorGhostText.border'],
  ['editorCodeLens.foreground', 'editorCodeLens.foreground'],
  ['editorLink.activeForeground', 'editorLink.activeForeground'],
  ['editorInlayHint.foreground', 'editorInlayHint.foreground'],
  ['editorInlayHint.background', 'editorInlayHint.background'],
  ['editorInlayHint.parameterForeground', 'editorInlayHint.parameterForeground'],
  ['editorInlayHint.parameterBackground', 'editorInlayHint.parameterBackground'],
  ['editorInlayHint.typeForeground', 'editorInlayHint.typeForeground'],
  ['editorInlayHint.typeBackground', 'editorInlayHint.typeBackground'],
  ['editorStickyScroll.background', 'editorStickyScroll.background'],
  ['editorStickyScrollHover.background', 'editorStickyScrollHover.background'],
  ['editorStickyScroll.border', 'editorStickyScroll.border'],
  ['editorStickyScroll.shadow', 'editorStickyScroll.shadow'],
  ['editorStickyScrollGutter.background', 'editorStickyScrollGutter.background'],
  ['editorOverviewRuler.background', 'editorOverviewRuler.background'],
  ['editorOverviewRuler.border', 'editorOverviewRuler.border'],
  ['editorOverviewRuler.errorForeground', 'editorOverviewRuler.errorForeground'],
  ['editorOverviewRuler.warningForeground', 'editorOverviewRuler.warningForeground'],
  ['editorOverviewRuler.infoForeground', 'editorOverviewRuler.infoForeground'],
  ['editorOverviewRuler.findMatchForeground', 'editorOverviewRuler.findMatchForeground'],
  ['editorOverviewRuler.rangeHighlightForeground', 'editorOverviewRuler.rangeHighlightForeground'],
  ['editorOverviewRuler.selectionHighlightForeground', 'editorOverviewRuler.selectionHighlightForeground'],
  ['editorOverviewRuler.wordHighlightForeground', 'editorOverviewRuler.wordHighlightForeground'],
  ['editorOverviewRuler.wordHighlightStrongForeground', 'editorOverviewRuler.wordHighlightStrongForeground'],
  ['editorOverviewRuler.wordHighlightTextForeground', 'editorOverviewRuler.wordHighlightTextForeground'],
  ['editorOverviewRuler.bracketMatchForeground', 'editorOverviewRuler.bracketMatchForeground'],
  ['editorError.foreground', 'editorError.foreground'],
  ['editorError.background', 'editorError.background'],
  ['editorError.border', 'editorError.border'],
  ['editorWarning.foreground', 'editorWarning.foreground'],
  ['editorWarning.background', 'editorWarning.background'],
  ['editorWarning.border', 'editorWarning.border'],
  ['editorInfo.foreground', 'editorInfo.foreground'],
  ['editorInfo.background', 'editorInfo.background'],
  ['editorInfo.border', 'editorInfo.border'],
  ['editorHint.foreground', 'editorHint.foreground'],
  ['editorHint.border', 'editorHint.border'],
  ['editorUnnecessaryCode.border', 'editorUnnecessaryCode.border'],
  ['editorUnnecessaryCode.opacity', 'editorUnnecessaryCode.opacity'],
  ['editorUnicodeHighlight.border', 'editorUnicodeHighlight.border'],
  ['editorUnicodeHighlight.background', 'editorUnicodeHighlight.background'],
  ['editorWordWrapIndicator.foreground', 'editorWordWrapIndicator.foreground'],
  ['editorLightBulb.foreground', 'editorLightBulb.foreground'],
  ['editorLightBulbAutoFix.foreground', 'editorLightBulbAutoFix.foreground'],
  ['editorLightBulbAi.foreground', 'editorLightBulbAi.foreground'],
  ['editorMarkerNavigation.background', 'editorMarkerNavigation.background'],
  ['editorMarkerNavigationError.background', 'editorMarkerNavigationError.background'],
  ['editorMarkerNavigationWarning.background', 'editorMarkerNavigationWarning.background'],
  ['editorMarkerNavigationInfo.background', 'editorMarkerNavigationInfo.background'],
  ['minimap.background', 'minimap.background'],
  ['minimap.errorHighlight', 'minimap.errorHighlight'],
  ['minimap.warningHighlight', 'minimap.warningHighlight'],
  ['minimap.infoHighlight', 'minimap.infoHighlight'],
  ['minimap.findMatchHighlight', 'minimap.findMatchHighlight'],
  ['minimap.selectionHighlight', 'minimap.selectionHighlight'],
  ['minimap.selectionOccurrenceHighlight', 'minimap.selectionOccurrenceHighlight'],
  ['minimapSlider.background', 'minimapSlider.background'],
  ['minimapSlider.hoverBackground', 'minimapSlider.hoverBackground'],
  ['minimapSlider.activeBackground', 'minimapSlider.activeBackground'],
  ['scrollbar.background', 'scrollbar.background'],
  ['scrollbar.shadow', 'scrollbar.shadow'],
  ['scrollbarSlider.background', 'scrollbarSlider.background'],
  ['scrollbarSlider.hoverBackground', 'scrollbarSlider.hoverBackground'],
  ['scrollbarSlider.activeBackground', 'scrollbarSlider.activeBackground'],
  ['input.background', 'input.background'],
  ['input.foreground', 'input.foreground'],
  ['input.border', 'input.border'],
  ['input.placeholderForeground', 'input.placeholderForeground'],
  ['inputOption.activeBackground', 'inputOption.activeBackground'],
  ['inputOption.activeBorder', 'inputOption.activeBorder'],
  ['inputOption.activeForeground', 'inputOption.activeForeground'],
  ['inputOption.hoverBackground', 'inputOption.hoverBackground'],
  ['inputValidation.errorBackground', 'inputValidation.errorBackground'],
  ['inputValidation.errorBorder', 'inputValidation.errorBorder'],
  ['inputValidation.errorForeground', 'inputValidation.errorForeground'],
  ['inputValidation.infoBackground', 'inputValidation.infoBackground'],
  ['inputValidation.infoBorder', 'inputValidation.infoBorder'],
  ['inputValidation.infoForeground', 'inputValidation.infoForeground'],
  ['inputValidation.warningBackground', 'inputValidation.warningBackground'],
  ['inputValidation.warningBorder', 'inputValidation.warningBorder'],
  ['inputValidation.warningForeground', 'inputValidation.warningForeground'],
  ['focusBorder', 'focusBorder'],
  ['list.hoverBackground', 'list.hoverBackground'],
  ['list.hoverForeground', 'list.hoverForeground'],
  ['list.focusBackground', 'list.focusBackground'],
  ['list.focusForeground', 'list.focusForeground'],
  ['list.focusOutline', 'list.focusOutline'],
  ['list.focusAndSelectionOutline', 'list.focusAndSelectionOutline'],
  ['list.focusHighlightForeground', 'list.focusHighlightForeground'],
  ['list.activeSelectionBackground', 'list.activeSelectionBackground'],
  ['list.activeSelectionForeground', 'list.activeSelectionForeground'],
  ['list.activeSelectionIconForeground', 'list.activeSelectionIconForeground'],
  ['list.inactiveSelectionBackground', 'list.inactiveSelectionBackground'],
  ['list.inactiveSelectionForeground', 'list.inactiveSelectionForeground'],
  ['list.inactiveSelectionIconForeground', 'list.inactiveSelectionIconForeground'],
  ['list.inactiveFocusBackground', 'list.inactiveFocusBackground'],
  ['list.inactiveFocusOutline', 'list.inactiveFocusOutline'],
  ['list.highlightForeground', 'list.highlightForeground'],
  ['list.deemphasizedForeground', 'list.deemphasizedForeground'],
  ['list.dropBackground', 'list.dropBackground'],
  ['list.dropBetweenBackground', 'list.dropBetweenBackground'],
  ['list.errorForeground', 'list.errorForeground'],
  ['list.warningForeground', 'list.warningForeground'],
  ['list.invalidItemForeground', 'list.invalidItemForeground'],
  ['list.filterMatchBackground', 'list.filterMatchBackground'],
  ['list.filterMatchBorder', 'list.filterMatchBorder'],
  ['listFilterWidget.background', 'listFilterWidget.background'],
  ['listFilterWidget.outline', 'listFilterWidget.outline'],
  ['listFilterWidget.noMatchesOutline', 'listFilterWidget.noMatchesOutline'],
  ['listFilterWidget.shadow', 'listFilterWidget.shadow'],
  ['menu.background', 'menu.background'],
  ['menu.foreground', 'menu.foreground'],
  ['menu.border', 'menu.border'],
  ['menu.selectionBackground', 'menu.selectionBackground'],
  ['menu.selectionForeground', 'menu.selectionForeground'],
  ['menu.selectionBorder', 'menu.selectionBorder'],
  ['menu.separatorBackground', 'menu.separatorBackground'],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0').toUpperCase();
}

function normalizeHashedHex(value: string): string | undefined {
  const hex = value.slice(1);
  if (!/^[0-9a-fA-F]+$/.test(hex)) return undefined;
  let expanded: string;
  if (hex.length === 3 || hex.length === 4) {
    expanded = hex
      .split('')
      .map((part) => `${part}${part}`)
      .join('');
  } else if (hex.length === 6 || hex.length === 8) {
    expanded = hex;
  } else {
    return undefined;
  }
  const upper = expanded.toUpperCase();
  if (upper.length === 8 && upper.endsWith('FF')) return `#${upper.slice(0, 6)}`;
  return `#${upper}`;
}

function parseCssChannel(value: string): number | undefined {
  const text = value.trim();
  if (text.endsWith('%')) {
    const percent = Number(text.slice(0, -1));
    if (!Number.isFinite(percent)) return undefined;
    return (Math.max(0, Math.min(100, percent)) / 100) * 255;
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
}

/**
 * Normalize a VS Code/CSS color into `#RRGGBB` or `#RRGGBBAA`. Returns
 * undefined for values Monaco cannot parse (for example CSS keywords).
 */
export function normalizeThemeColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  if (raw.toLowerCase() === 'transparent') return '#00000000';
  if (raw.startsWith('#')) return normalizeHashedHex(raw);
  const match = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(raw);
  if (!match) return undefined;
  const body = match[1];
  if (!body) return undefined;
  const parts = body.replace(/\s*\/\s*/g, ',').split(/[\s,]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return undefined;
  const red = parseCssChannel(parts[0] ?? '');
  const green = parseCssChannel(parts[1] ?? '');
  const blue = parseCssChannel(parts[2] ?? '');
  if (red === undefined || green === undefined || blue === undefined) return undefined;
  let result = `#${hexChannel(red)}${hexChannel(green)}${hexChannel(blue)}`;
  const alphaText = parts[3];
  if (alphaText !== undefined) {
    const alphaPart = alphaText.trim();
    let alpha: number;
    if (alphaPart.endsWith('%')) {
      alpha = Number(alphaPart.slice(0, -1)) / 100;
    } else {
      alpha = Number(alphaPart);
    }
    if (!Number.isFinite(alpha)) return undefined;
    const alphaByte = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    if (alphaByte < 255) result += hexChannel(alphaByte);
  }
  return result;
}

function stripJsonComments(text: string): string {
  let output = '';
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const char = text[index] ?? '';
    const next = text[index + 1] ?? '';
    if (inString) {
      output += char;
      if (char === '\\') {
        output += next;
        index += 2;
        continue;
      }
      if (char === '"') inString = false;
      index += 1;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      index += 1;
      continue;
    }
    if (char === '/' && next === '/') {
      index += 2;
      while (index < text.length) {
        const commentChar = text[index] ?? '';
        if (commentChar === '\n' || commentChar === '\r') break;
        index += 1;
      }
      output += ' ';
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      output += ' ';
      while (index < text.length) {
        const commentChar = text[index] ?? '';
        const commentNext = text[index + 1] ?? '';
        if (commentChar === '*' && commentNext === '/') {
          index += 2;
          break;
        }
        if (commentChar === '\n' || commentChar === '\r') output += commentChar;
        index += 1;
      }
      continue;
    }
    output += char;
    index += 1;
  }
  return output;
}

function stripTrailingCommas(text: string): string {
  let output = '';
  let index = 0;
  let inString = false;
  while (index < text.length) {
    const char = text[index] ?? '';
    const next = text[index + 1] ?? '';
    if (inString) {
      output += char;
      if (char === '\\') {
        output += next;
        index += 2;
        continue;
      }
      if (char === '"') inString = false;
      index += 1;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      index += 1;
      continue;
    }
    if (char === ',') {
      let lookahead = index + 1;
      while (lookahead < text.length && /\s/.test(text[lookahead] ?? '')) lookahead += 1;
      const following = text[lookahead] ?? '';
      if (following === '}' || following === ']') {
        index += 1;
        continue;
      }
    }
    output += char;
    index += 1;
  }
  return output;
}

/** Parse JSONC (comments and trailing commas) used by VS Code theme files. */
export function parseJsonc(text: string): unknown | undefined {
  if (typeof text !== 'string') return undefined;
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const cleaned = stripTrailingCommas(stripJsonComments(withoutBom));
  try {
    return JSON.parse(cleaned) as unknown;
  } catch {
    return undefined;
  }
}

export function normalizeThemeFile(raw: unknown): ThemeFileData | undefined {
  if (!isRecord(raw)) return undefined;
  const data: ThemeFileData = { colors: {}, tokenColors: [] };
  if (typeof raw.name === 'string' && raw.name.trim()) data.name = raw.name.trim();
  if (typeof raw.include === 'string' && raw.include.trim()) data.include = raw.include.trim();
  if (isRecord(raw.colors)) {
    for (const [key, value] of Object.entries(raw.colors)) {
      const normalized = normalizeThemeColor(value);
      if (normalized) data.colors[key] = normalized;
    }
  }
  if (Array.isArray(raw.tokenColors)) {
    data.tokenColors = raw.tokenColors;
  } else if (typeof raw.tokenColors === 'string' && raw.tokenColors.trim()) {
    data.tokenColorsReference = raw.tokenColors.trim();
  }
  if (isRecord(raw.semanticTokenColors)) {
    data.semanticTokenColors = { ...raw.semanticTokenColors };
  }
  return data;
}

export function mergeResolvedThemes(
  base: ResolvedThemeData | undefined,
  child: ThemeFileData,
): ResolvedThemeData {
  const semanticTokenColors =
    base?.semanticTokenColors || child.semanticTokenColors
      ? { ...(base?.semanticTokenColors ?? {}), ...(child.semanticTokenColors ?? {}) }
      : undefined;
  return {
    name: child.name ?? base?.name,
    colors: { ...(base?.colors ?? {}), ...child.colors },
    tokenColors: [...(base?.tokenColors ?? []), ...child.tokenColors],
    ...(semanticTokenColors ? { semanticTokenColors } : {}),
  };
}

function scopedKeyMatches(key: string, themeNames: readonly string[]): boolean {
  if (!key.startsWith('[') || !key.endsWith(']')) return false;
  const content = key.slice(1, -1);
  const candidates = content
    .split(/\]\s*\[/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const names = themeNames.map((name) => name.trim().toLowerCase()).filter(Boolean);
  return candidates.some((candidate) => names.includes(candidate));
}

function isScopedKey(key: string): boolean {
  return key.startsWith('[') && key.endsWith(']');
}

function mergePlainRecords(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (isScopedKey(key)) continue;
    const existing = result[key];
    if (isRecord(existing) && isRecord(value)) {
      result[key] = mergePlainRecords(existing, value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function mergeTokenCustomizationRecords(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (isScopedKey(key)) continue;
    const existing = result[key];
    if (key === 'textMateRules' && Array.isArray(existing) && Array.isArray(value)) {
      result[key] = [...existing, ...value];
    } else if (isRecord(existing) && isRecord(value)) {
      result[key] = mergeTokenCustomizationRecords(existing, value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

/** Merge global and `[Active Theme]` scoped `workbench.colorCustomizations`. */
export function resolveColorCustomizations(
  raw: unknown,
  themeNames: readonly string[],
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!isRecord(raw)) return result;
  const apply = (record: Record<string, unknown>): void => {
    for (const [key, value] of Object.entries(record)) {
      if (isScopedKey(key)) continue;
      const normalized = normalizeThemeColor(value);
      if (normalized) result[key] = normalized;
    }
  };
  apply(raw);
  for (const [key, value] of Object.entries(raw)) {
    if (isScopedKey(key) && scopedKeyMatches(key, themeNames) && isRecord(value)) apply(value);
  }
  return result;
}

function resolveTokenCustomizations(raw: unknown, themeNames: readonly string[]): Record<string, unknown> {
  let result: Record<string, unknown> = {};
  if (!isRecord(raw)) return result;
  for (const [key, value] of Object.entries(raw)) {
    if (isScopedKey(key)) continue;
    result[key] = value;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (isScopedKey(key) && scopedKeyMatches(key, themeNames) && isRecord(value)) {
      result = mergeTokenCustomizationRecords(result, value);
    }
  }
  if (Array.isArray(result.textMateRules)) {
    // Keep a stable array reference; later entries override earlier ones.
    result.textMateRules = [...result.textMateRules];
  }
  return result;
}

/** Merge global and `[Active Theme]` scoped `editor.semanticTokenColorCustomizations`. */
export function resolveSemanticTokenCustomizations(
  raw: unknown,
  themeNames: readonly string[],
): Record<string, unknown> {
  let result: Record<string, unknown> = {};
  if (!isRecord(raw)) return result;
  const apply = (container: Record<string, unknown>): void => {
    if (isRecord(container.rules)) result = { ...result, ...container.rules };
  };
  apply(raw);
  for (const [key, value] of Object.entries(raw)) {
    if (isScopedKey(key) && scopedKeyMatches(key, themeNames) && isRecord(value)) {
      apply(value);
    }
  }
  return result;
}

const NAMED_TOKEN_SCOPES: Readonly<Record<string, readonly string[]>> = {
  comments: ['comment', 'punctuation.definition.comment'],
  strings: ['string'],
  keywords: ['keyword', 'storage'],
  numbers: ['constant.numeric'],
  types: ['entity.name.type', 'support.type', 'support.class', 'entity.name.class'],
  functions: ['entity.name.function', 'support.function'],
  variables: ['variable'],
};

function normalizeFontStyle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const parts = value.toLowerCase().split(/\s+/).filter(Boolean);
  return ['italic', 'bold', 'underline', 'strikethrough'].filter((style) => parts.includes(style)).join(' ');
}

interface TokenSettings {
  foreground?: string;
  background?: string;
  fontStyle?: string;
}

function extractTokenSettings(raw: unknown): TokenSettings | undefined {
  if (!isRecord(raw)) return undefined;
  let foreground = normalizeThemeColor(raw.foreground);
  let background = normalizeThemeColor(raw.background);
  let fontStyle = normalizeFontStyle(raw.fontStyle);
  if (fontStyle === undefined) {
    const booleanKeys = ['italic', 'bold', 'underline', 'strikethrough'] as const;
    if (booleanKeys.some((key) => typeof raw[key] === 'boolean')) {
      fontStyle = booleanKeys
        .filter((key) => raw[key] === true)
        .join(' ');
    }
  }
  if (foreground === undefined && background === undefined && fontStyle === undefined) return undefined;
  const settings: TokenSettings = {};
  if (foreground !== undefined) settings.foreground = foreground;
  if (background !== undefined) settings.background = background;
  if (fontStyle !== undefined) settings.fontStyle = fontStyle;
  return settings;
}

function entriesFromTokenCustomizations(raw: unknown, themeNames: readonly string[]): unknown[] {
  const merged = resolveTokenCustomizations(raw, themeNames);
  const entries: unknown[] = [];
  for (const [key, scopes] of Object.entries(NAMED_TOKEN_SCOPES)) {
    if (!(key in merged)) continue;
    const value = merged[key];
    let settings: TokenSettings | undefined;
    if (typeof value === 'string') {
      settings = extractTokenSettings({ foreground: value });
    } else if (isRecord(value)) {
      settings = extractTokenSettings(value);
    }
    if (settings) entries.push({ scope: scopes, settings });
  }
  if (Array.isArray(merged.textMateRules)) entries.push(...merged.textMateRules);
  return entries;
}

interface FlatTokenRule extends TokenSettings {
  selector: string;
  specificity: number;
  order: number;
}

function flattenTokenRules(entries: readonly unknown[]): FlatTokenRule[] {
  const rules: FlatTokenRule[] = [];
  let order = 0;
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const settings = extractTokenSettings(entry.settings) ?? extractTokenSettings(entry);
    if (!settings) continue;
    const rawScopes = Array.isArray(entry.scope) ? entry.scope : entry.scope === undefined ? [] : [entry.scope];
    for (const rawScope of rawScopes) {
      if (typeof rawScope !== 'string') continue;
      for (const rawSelector of rawScope.split(',')) {
        const selector = rawSelector.trim();
        if (!selector) continue;
        // Descendant selectors need grammar ancestry information that
        // standalone Monaco tokenizers do not expose; simple scopes cover the
        // standard token categories Monaco can actually produce.
        if (/[\s>]/.test(selector) || selector.startsWith('-')) continue;
        const components = selector.split('.').filter(Boolean);
        if (components.length === 0) continue;
        rules.push({
          selector,
          specificity: components.length,
          order: order++,
          ...settings,
        });
      }
    }
  }
  return rules;
}

function scopeMatches(selector: string, scope: string): boolean {
  return scope === selector || scope.startsWith(`${selector}.`);
}

function resolveScopeStyle(scope: string, rules: readonly FlatTokenRule[]): TokenSettings | undefined {
  const matches = rules.filter((rule) => scopeMatches(rule.selector, scope));
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const resolved: TokenSettings = {};
  let hasValue = false;
  for (const rule of matches) {
    if (rule.foreground !== undefined) {
      resolved.foreground = rule.foreground;
      hasValue = true;
    }
    if (rule.background !== undefined) {
      resolved.background = rule.background;
      hasValue = true;
    }
    if (rule.fontStyle !== undefined) {
      resolved.fontStyle = rule.fontStyle;
      hasValue = true;
    }
  }
  return hasValue ? resolved : undefined;
}

/**
 * Semantic token selectors come from theme `semanticTokenColors` (for example
 * `variable.defaultLibrary` or `property.readonly:python`). These apply before
 * the TextMate token scope fallbacks for tokens where we know the semantic
 * category.
 */
interface ParsedSemanticSelector {
  type: string;
  modifiers: string[];
  language?: string;
}

interface FlatSemanticRule extends TokenSettings {
  selector: ParsedSemanticSelector;
  specificity: number;
  order: number;
}

function parseSemanticSelector(raw: string): ParsedSemanticSelector | undefined {
  let text = raw.trim();
  if (!text) return undefined;
  let language: string | undefined;
  const colon = text.indexOf(':');
  if (colon >= 0) {
    const languagePart = text.slice(colon + 1).trim();
    if (languagePart) language = languagePart;
    text = text.slice(0, colon).trim();
  }
  const parts = text.split('.').map((part) => part.trim()).filter(Boolean);
  const type = parts[0];
  if (!type) return undefined;
  return { type, modifiers: parts.slice(1), ...(language ? { language } : {}) };
}

function semanticSelectorMatches(
  selector: ParsedSemanticSelector,
  requested: ParsedSemanticSelector,
  languageId?: string,
): boolean {
  if (selector.type !== '*' && selector.type !== requested.type) return false;
  for (const modifier of selector.modifiers) {
    if (modifier === '*') {
      if (requested.modifiers.length === 0) return false;
      continue;
    }
    if (!requested.modifiers.includes(modifier)) return false;
  }
  if (selector.language && selector.language !== '*') {
    if (!languageId || selector.language.toLowerCase() !== languageId.toLowerCase()) return false;
  }
  return true;
}

function flattenSemanticTokenRules(
  raw: Record<string, unknown> | undefined,
): FlatSemanticRule[] {
  const rules: FlatSemanticRule[] = [];
  if (!raw) return rules;
  let order = 0;
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    const settings =
      typeof rawValue === 'string'
        ? extractTokenSettings({ foreground: rawValue })
        : extractTokenSettings(rawValue);
    if (!settings) continue;
    for (const part of rawKey.split(',')) {
      const selector = parseSemanticSelector(part);
      if (!selector) continue;
      const specificity =
        (selector.type === '*' ? 0 : 2) +
        selector.modifiers.length +
        (selector.language && selector.language !== '*' ? 1 : 0);
      rules.push({ selector, specificity, order: order++, ...settings });
    }
  }
  return rules;
}

function resolveSemanticStyle(
  selector: string,
  rules: readonly FlatSemanticRule[],
  languageId?: string,
): TokenSettings | undefined {
  const requested = parseSemanticSelector(selector);
  if (!requested) return undefined;
  const matches = rules.filter((rule) => semanticSelectorMatches(rule.selector, requested, languageId));
  if (matches.length === 0) return undefined;
  matches.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
  const resolved: TokenSettings = {};
  let hasValue = false;
  for (const rule of matches) {
    if (rule.foreground !== undefined) {
      resolved.foreground = rule.foreground;
      hasValue = true;
    }
    if (rule.background !== undefined) {
      resolved.background = rule.background;
      hasValue = true;
    }
    if (rule.fontStyle !== undefined) {
      resolved.fontStyle = rule.fontStyle;
      hasValue = true;
    }
  }
  return hasValue ? resolved : undefined;
}

/** Theme `semanticTokenColors` selectors keyed by Monaco token names. */
const TOKEN_SEMANTIC_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  class: ['class'],
  function: ['function'],
  identifier: ['variable'],
  namespace: ['namespace'],
  'predefined.function': ['function.defaultLibrary'],
  property: ['property'],
  type: ['type'],
  'type.identifier': ['type', 'class'],
  variable: ['variable'],
  'variable.parameter': ['parameter'],
};

/**
 * Maps Monaco token selectors (which are derived from built-in Monarch
 * tokenizers) to representative TextMate scopes used by VS Code themes.
 */
const TOKEN_SCOPE_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  annotation: ['entity.name.function.decorator', 'meta.decorator', 'storage.type.annotation', 'keyword.other'],
  'annotation.brackets': ['punctuation.decorator', 'punctuation'],
  attribute: ['entity.other.attribute-name', 'support.type.property-name'],
  'attribute.name': ['entity.other.attribute-name'],
  'attribute.value': ['string.quoted.double', 'string.quoted', 'string'],
  'attribute.value.hex.css': ['constant.other.color.rgb-value', 'support.constant.property-value', 'string.quoted'],
  'attribute.value.html': ['string.quoted.double.html', 'string.quoted', 'string'],
  'attribute.value.number': ['constant.numeric', 'support.constant.property-value'],
  'attribute.value.number.css': ['constant.numeric', 'support.constant.property-value'],
  'attribute.value.unit': ['keyword.other.unit', 'constant.numeric', 'support.constant.property-value'],
  'attribute.value.unit.css': ['keyword.other.unit', 'constant.numeric', 'support.constant.property-value'],
  'attribute.value.xml': ['string.quoted', 'string'],
  'attribute.delimiter': ['punctuation', 'delimiter'],
  class: ['entity.name.class', 'entity.name.type', 'support.class', 'type'],
  comment: ['comment.line', 'comment.block', 'comment'],
  'comment.doc': ['comment.block.documentation', 'comment.doc', 'comment'],
  'comment.doc.param': ['comment.block.documentation', 'comment'],
  'comment.punctuation': ['punctuation.definition.comment', 'comment'],
  'comment.quote': ['comment'],
  'comment.content': ['comment'],
  'comment.invalid': ['invalid', 'comment'],
  constant: ['constant', 'constant.language'],
  'constant.language': ['constant.language', 'constant'],
  'constant.character.escape': ['constant.character.escape', 'constant'],
  'constant.delimiter': ['punctuation', 'constant'],
  'constant.punctuation': ['punctuation', 'constant'],
  delimiter: ['punctuation', 'delimiter'],
  'delimiter.bracket': ['punctuation', 'meta.brace'],
  'delimiter.brackets': ['punctuation', 'meta.brace'],
  'delimiter.parenthesis': ['punctuation', 'meta.brace'],
  'delimiter.square': ['punctuation', 'meta.brace'],
  'delimiter.curly': ['punctuation', 'meta.brace'],
  'delimiter.brace': ['punctuation', 'meta.brace'],
  'delimiter.angle': ['punctuation.definition.generic', 'punctuation'],
  'delimiter.array': ['punctuation', 'meta.brace'],
  'delimiter.html': ['punctuation.definition.tag', 'punctuation'],
  'delimiter.xml': ['punctuation.definition.tag', 'punctuation'],
  'delimiter.tag.liquid': ['punctuation.definition.tag', 'punctuation'],
  emphasis: ['markup.italic', 'emphasis'],
  entity: ['entity.name.type', 'entity.name', 'type'],
  escape: ['constant.character.escape', 'constant'],
  function: ['entity.name.function', 'support.function', 'meta.function-call'],
  identifier: ['variable.other.readwrite', 'variable.other', 'variable'],
  invalid: ['invalid.illegal', 'invalid'],
  key: ['meta.object-literal.key', 'support.type.property-name', 'variable.other.property', 'string.key', 'string'],
  keyword: ['keyword', 'keyword.control', 'keyword.other', 'storage.type', 'storage.modifier', 'storage'],
  'keyword.control': ['keyword.control', 'keyword'],
  'keyword.control.conditional': ['keyword.control.conditional', 'keyword.control', 'keyword'],
  'keyword.control.import': ['keyword.control.import', 'keyword.control', 'keyword'],
  'keyword.control.export': ['keyword.control.export', 'keyword.control', 'keyword'],
  'keyword.flow': ['keyword.control', 'keyword.flow', 'keyword'],
  'keyword.flow.scss': ['keyword.control', 'keyword.flow', 'keyword'],
  'keyword.json': ['keyword.json', 'constant.language.json', 'constant.language', 'constant'],
  'keyword.operator': ['keyword.operator', 'keyword'],
  'keyword.operator.assignment': ['keyword.operator.assignment', 'keyword.operator', 'keyword'],
  'keyword.operator.comparison': ['keyword.operator.comparison', 'keyword.operator', 'keyword'],
  'keyword.operator.logical': ['keyword.operator.logical', 'keyword.operator', 'keyword'],
  'keyword.operator.arithmetic': ['keyword.operator.arithmetic', 'keyword.operator', 'keyword'],
  'keyword.operator.new': ['keyword.operator.new', 'keyword.operator', 'keyword'],
  'keyword.other': ['keyword.other', 'keyword'],
  'keyword.type': ['keyword.type', 'storage.type', 'keyword'],
  'keyword.constant': ['keyword.constant', 'constant.language', 'constant'],
  'keyword.declaration': ['keyword.declaration', 'storage.type', 'keyword'],
  'keyword.class': ['storage.type.class', 'storage.type', 'keyword'],
  'keyword.function': ['keyword.function', 'storage.type.function', 'keyword'],
  'keyword.directive': ['keyword.directive', 'keyword.other', 'keyword'],
  'keyword.modifier': ['storage.modifier', 'keyword'],
  'keyword.block': ['keyword.control', 'keyword'],
  'keyword.catch': ['keyword.control', 'keyword'],
  'keyword.try': ['keyword.control', 'keyword'],
  'keyword.php': ['keyword', 'keyword.control'],
  'keyword.cs': ['keyword', 'keyword.control'],
  'keyword.liquid': ['keyword', 'keyword.other'],
  'keyword.twig': ['keyword', 'keyword.other'],
  label: ['entity.name.label', 'variable.other'],
  meta: ['meta', 'punctuation'],
  'meta.scss': ['meta.property-list', 'punctuation', 'meta'],
  'meta.tag': ['meta.tag', 'punctuation.definition.tag', 'entity.name.tag'],
  metatag: ['entity.name.tag', 'meta.tag', 'keyword'],
  'metatag.content.html': ['string.quoted', 'string', 'metatag.content.html'],
  'metatag.html': ['entity.name.tag', 'meta.tag.html', 'metatag.html'],
  'metatag.php': ['entity.name.tag', 'meta.tag', 'keyword'],
  'metatag.xml': ['entity.name.tag', 'meta.tag.xml', 'metatag.xml'],
  'metatag.content': ['metatag.content.html', 'string.quoted', 'string'],
  'metatag.cs': ['entity.name.tag', 'meta.tag', 'keyword'],
  mixin: ['entity.name.function', 'entity.name.type', 'support.function', 'type'],
  namespace: ['entity.name.namespace', 'entity.name.type', 'type'],
  number: ['constant.numeric', 'constant'],
  'number.float': ['constant.numeric.float', 'constant.numeric', 'constant'],
  'number.hex': ['constant.numeric.hex', 'constant.numeric', 'constant'],
  'number.bin': ['constant.numeric', 'constant'],
  'number.binary': ['constant.numeric', 'constant'],
  'number.octal': ['constant.numeric', 'constant'],
  'number.constant': ['constant.numeric', 'constant.language', 'constant'],
  'number.date': ['constant.numeric', 'constant'],
  'number.semver': ['constant.numeric', 'constant'],
  operator: ['keyword.operator', 'punctuation', 'keyword'],
  'operator.scss': ['keyword.operator', 'keyword'],
  'operator.sql': ['keyword.operator', 'keyword'],
  'operator.swift': ['keyword.operator', 'keyword'],
  predefined: ['support.function', 'support.class', 'support.type', 'variable.language', 'support.constant'],
  'predefined.function': ['support.function', 'support'],
  'predefined.sql': ['support.function', 'support.constant', 'support'],
  property: ['variable.other.property', 'variable.other', 'variable'],
  regexp: ['string.regexp', 'string'],
  'regexp.escape': ['constant.character.escape', 'string.regexp'],
  'regexp.escape.control': ['punctuation.definition.character-class.regexp', 'string.regexp', 'punctuation'],
  'regexp.invalid': ['invalid.illegal', 'invalid', 'string.regexp'],
  'regexp.delim': ['punctuation.definition.group.regexp', 'string.regexp', 'punctuation'],
  'regexp.delimiter': ['punctuation.definition.group.regexp', 'string.regexp', 'punctuation'],
  'regexp.modifier': ['keyword.other', 'string.regexp'],
  source: ['source'],
  string: ['string.quoted.double', 'string.quoted', 'string'],
  'string.double': ['string.quoted.double', 'string'],
  'string.single': ['string.quoted.single', 'string'],
  'string.html': ['string.quoted', 'string'],
  'string.key': ['meta.object-literal.key', 'support.type.property-name', 'string.key', 'variable.other.property', 'string'],
  'string.key.json': ['meta.object-literal.key', 'support.type.property-name.json', 'support.type.property-name', 'string.key', 'string'],
  'string.value': ['string.quoted.double', 'string'],
  'string.value.json': ['string.quoted.double.json', 'string.quoted.double', 'string'],
  'string.sql': ['string.quoted', 'string'],
  'string.yaml': ['string.unquoted', 'string'],
  'string.escape': ['constant.character.escape', 'string'],
  'string.escape.invalid': ['invalid.illegal', 'string'],
  'string.invalid': ['invalid.illegal', 'invalid', 'string'],
  'string.raw': ['string.quoted.other', 'string'],
  'string.quote': ['punctuation.definition.string', 'string'],
  'string.character': ['string.quoted.single', 'constant.character', 'string'],
  'string.char': ['string.quoted.single', 'constant.character', 'string'],
  'string.template': ['string.template', 'string'],
  'string.heredoc': ['string.unquoted.heredoc', 'string'],
  strong: ['markup.bold', 'strong'],
  tag: ['entity.name.tag', 'meta.tag'],
  'tag.html': ['entity.name.tag.html', 'entity.name.tag'],
  'tag.class': ['entity.other.attribute-name.class', 'entity.other.attribute-name', 'entity.name.tag'],
  'tag.id': ['entity.other.attribute-name.id', 'entity.other.attribute-name', 'entity.name.tag'],
  'tag.class.pug': ['entity.other.attribute-name.class', 'entity.other.attribute-name', 'entity.name.tag'],
  'tag.id.pug': ['entity.other.attribute-name.id', 'entity.other.attribute-name', 'entity.name.tag'],
  text: ['text', 'source'],
  type: ['entity.name.type', 'support.type', 'entity.name.class', 'type'],
  'type.identifier': ['entity.name.type', 'support.class', 'support.type', 'entity.name.class', 'type'],
  'type.member': ['entity.name.type', 'support.type', 'type'],
  'type.effect': ['entity.name.type', 'support.type', 'keyword', 'type'],
  variable: ['variable', 'variable.other.readwrite', 'variable.other'],
  'variable.language': ['variable.language', 'variable'],
  'variable.parameter': ['variable.parameter', 'variable'],
  'variable.predefined': ['variable.predefined', 'support.variable', 'variable'],
  'variable.name': ['variable.other.readwrite', 'variable'],
  'variable.decl': ['variable', 'variable.other'],
  'variable.ref': ['variable', 'variable.other'],
  'variable.source': ['variable', 'variable.other'],
  'variable.php': ['variable', 'variable.other'],
  'variable.twig': ['variable', 'variable.other'],
  'variable.liquid': ['variable', 'variable.other'],
};

export function buildMonacoTokenRules(
  tokenColors: readonly unknown[],
  defaultForeground?: string,
  semanticTokenColors?: Record<string, unknown>,
  languageId?: string,
): ThemeTokenRule[] {
  const flatRules = flattenTokenRules(tokenColors);
  const semanticRules = flattenSemanticTokenRules(semanticTokenColors);
  const rules: ThemeTokenRule[] = [];
  for (const [token, candidates] of Object.entries(TOKEN_SCOPE_CANDIDATES)) {
    let textMateStyle: TokenSettings | undefined;
    for (const candidate of candidates) {
      textMateStyle = resolveScopeStyle(candidate, flatRules);
      if (textMateStyle) break;
    }
    let semanticStyle: TokenSettings | undefined;
    const semanticCandidates = TOKEN_SEMANTIC_CANDIDATES[token];
    if (semanticCandidates) {
      for (const selector of semanticCandidates) {
        semanticStyle = resolveSemanticStyle(selector, semanticRules, languageId);
        if (semanticStyle) break;
      }
    }
    const style = semanticStyle
      ? { ...(textMateStyle ?? {}), ...semanticStyle }
      : textMateStyle;
    let rule: ThemeTokenRule;
    if (style) {
      rule = {
        token,
        fontStyle: style.fontStyle ?? '',
      };
      if (style.foreground !== undefined) rule.foreground = style.foreground;
      if (style.background !== undefined) rule.background = style.background;
    } else {
      rule = { token, fontStyle: '' };
      if (defaultForeground) rule.foreground = defaultForeground;
    }
    rules.push(rule);
  }
  return rules;
}

function isLightKind(kind: ThemeKind): boolean {
  return kind === 'light' || kind === 'high-contrast-light';
}

export function buildEditorTheme(input: BuildEditorThemeInput): EditorTheme {
  const themeNames = [...new Set([input.name, ...(input.themeNames ?? [])].filter(Boolean))];
  const mergedColors: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.themeColors)) {
    const normalized = normalizeThemeColor(value);
    if (normalized) mergedColors[key] = normalized;
  }
  const customizations = resolveColorCustomizations(input.colorCustomizations, themeNames);
  for (const [key, value] of Object.entries(customizations)) mergedColors[key] = value;

  const colors: Record<string, string> = {};
  for (const [monacoId, vscodeId] of MONACO_THEME_COLOR_BINDINGS) {
    if (monacoId in colors) continue;
    const normalized = mergedColors[vscodeId];
    if (normalized) colors[monacoId] = normalized;
  }

  const defaultForeground =
    mergedColors['editor.foreground'] ?? (isLightKind(input.kind) ? '#3B3B3B' : '#D4D4D4');
  const tokenEntries = [
    ...input.tokenColors,
    ...entriesFromTokenCustomizations(input.tokenColorCustomizations, themeNames),
  ];
  const semanticTokenColors = {
    ...(input.semanticTokenColors ?? {}),
    ...resolveSemanticTokenCustomizations(input.semanticTokenColorCustomizations, themeNames),
  };
  return {
    kind: input.kind,
    name: input.name,
    colors,
    rules:
      input.includeTokenRules === false
        ? []
        : buildMonacoTokenRules(tokenEntries, defaultForeground, semanticTokenColors, input.languageId),
  };
}
