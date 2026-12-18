import * as vscode from 'vscode';
import {
  DEFAULT_STROKE_COLOR,
  DEFAULT_STROKE_WIDTH,
  MAX_STROKE_WIDTH,
  MIN_STROKE_WIDTH,
  clamp,
  normalizeHexColor,
} from '../models/Annotation';
import { normalizeThemeColor } from '../core/theme';
import type {
  EditorOptions,
  EditorQuickSuggestionsOptions,
  FullEditorSuggestOptions,
  QuickSuggestionsValue,
  SuggestVisibilityOption,
} from '../shared/editorOptions';
import type { EditorSettings, EolString, ThemeKind } from '../shared/protocol';

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function intValue(value: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clamp(asNumber(value, fallback), min, max));
}

function numberValue(value: unknown, fallback: number, min: number, max: number): number {
  return clamp(asNumber(value, fallback), min, max);
}

function fontWeightValue(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const numeric = Math.round(clamp(value, 100, 900) / 100) * 100;
    return String(numeric);
  }
  if (typeof value !== 'string') return 'normal';
  const trimmed = value.trim();
  if (trimmed === 'normal' || trimmed === 'bold' || /^[1-9]00$/.test(trimmed)) return trimmed;
  return 'normal';
}

function fontFeatureValue(value: unknown, fallback: boolean | string): boolean | string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : false;
  }
  if (typeof value === 'boolean') return value;
  return fallback;
}

function activeOrBoolean(value: unknown, fallback: boolean | 'active'): boolean | 'active' {
  if (value === 'active') return 'active';
  if (typeof value === 'boolean') return value;
  return fallback;
}

function booleanOrAlways(value: unknown, fallback: boolean | 'always'): boolean | 'always' {
  if (value === 'always') return 'always';
  if (typeof value === 'boolean') return value;
  return fallback;
}

function booleanOrUntrusted(value: unknown, fallback: boolean | 'inUntrustedWorkspace'): boolean | 'inUntrustedWorkspace' {
  if (value === 'inUntrustedWorkspace') return 'inUntrustedWorkspace';
  if (typeof value === 'boolean') return value;
  return fallback;
}

function occurrencesValue(value: unknown): EditorOptions['occurrencesHighlight'] {
  if (typeof value === 'boolean') return value ? 'singleFile' : 'off';
  return enumValue(value, ['off', 'singleFile', 'multiFile'] as const, 'singleFile');
}

function wordBasedSuggestionsValue(value: unknown): EditorOptions['wordBasedSuggestions'] {
  if (typeof value === 'boolean') return value ? 'currentDocument' : 'off';
  if (value === 'true') return 'currentDocument';
  if (value === 'false' || value === undefined || value === null) return 'off';
  return enumValue(
    value,
    ['off', 'currentDocument', 'matchingDocuments', 'allDocuments'] as const,
    'currentDocument',
  );
}

function quickSuggestionsValue(value: unknown, fallback: QuickSuggestionsValue): QuickSuggestionsValue {
  if (typeof value === 'boolean') return value;
  if (
    typeof value === 'string' &&
    (['on', 'inline', 'off', 'offWhenInlineCompletions'] as readonly string[]).includes(value)
  ) {
    return value as Exclude<QuickSuggestionsValue, boolean>;
  }
  return fallback;
}

function quickSuggestionsSetting(value: unknown): boolean | EditorQuickSuggestionsOptions {
  if (typeof value === 'boolean') return value;
  if (isRecord(value)) {
    return {
      other: quickSuggestionsValue(value.other, true),
      comments: quickSuggestionsValue(value.comments, false),
      strings: quickSuggestionsValue(value.strings, false),
    };
  }
  return { other: true, comments: false, strings: false };
}

function normalizeRulers(value: unknown): EditorOptions['rulers'] {
  const result: EditorOptions['rulers'] = [];
  if (!Array.isArray(value)) return result;
  for (const item of value.slice(0, 100)) {
    if (typeof item === 'number' && Number.isFinite(item) && item > 0 && item <= 10000) {
      result.push(Math.round(item));
      continue;
    }
    if (!isRecord(item)) continue;
    const column = item.column;
    if (typeof column !== 'number' || !Number.isFinite(column) || column <= 0 || column > 10000) continue;
    const ruler: { column: number; color?: string } = { column: Math.round(column) };
    if (typeof item.color === 'string') {
      const color = normalizeThemeColor(item.color);
      if (color) ruler.color = color;
    }
    result.push(ruler);
  }
  return result;
}

function normalizeAllowedCharacters(value: unknown): Record<string, true> {
  const result: Record<string, true> = {};
  if (!isRecord(value)) return result;
  for (const [key, enabled] of Object.entries(value)) {
    if (enabled === true || enabled === 'true' || enabled === 1) result[key] = true;
  }
  return result;
}

function normalizeAllowedLocales(value: unknown): Record<string, true> {
  const result: Record<string, true> = {};
  if (!isRecord(value)) return result;
  for (const [key, enabled] of Object.entries(value)) {
    if (enabled === false || enabled === 'false' || enabled === 0) continue;
    if (enabled === true || enabled === 'true' || enabled === 1 || enabled === '_os' || enabled === '_vscode') {
      result[key] = true;
    }
  }
  return result;
}

const SUGGEST_VISIBILITY_KEYS: readonly SuggestVisibilityOption[] = [
  'showMethods',
  'showFunctions',
  'showConstructors',
  'showDeprecated',
  'matchOnWordStartOnly',
  'showFields',
  'showVariables',
  'showClasses',
  'showStructs',
  'showInterfaces',
  'showModules',
  'showProperties',
  'showEvents',
  'showOperators',
  'showUnits',
  'showValues',
  'showConstants',
  'showEnums',
  'showEnumMembers',
  'showKeywords',
  'showWords',
  'showColors',
  'showFiles',
  'showReferences',
  'showFolders',
  'showTypeParameters',
  'showIssues',
  'showUsers',
  'showSnippets',
];

function readEditorOptions(editor: vscode.WorkspaceConfiguration): EditorOptions {
  const raw = (key: string): unknown => editor.get<unknown>(key);
  const str = (key: string, fallback: string): string => {
    const value = raw(key);
    return typeof value === 'string' ? value : fallback;
  };
  const bool = (key: string, fallback: boolean): boolean => asBoolean(raw(key), fallback);
  const int = (key: string, fallback: number, min: number, max: number): number =>
    intValue(raw(key), fallback, min, max);
  const number = (key: string, fallback: number, min: number, max: number): number =>
    numberValue(raw(key), fallback, min, max);

  const fontFamily = str('fontFamily', '').trim() || 'Consolas, "Courier New", monospace';
  const fontSize = int('fontSize', 14, 6, 100);
  const fontWeight = fontWeightValue(raw('fontWeight'));
  const fontLigatures = fontFeatureValue(raw('fontLigatures'), false);
  const fontVariations = fontFeatureValue(raw('fontVariations'), false);
  const letterSpacing = number('letterSpacing', 0, -20, 50);
  const lineHeight = int('lineHeight', 0, 0, 200);
  const tabSize = int('tabSize', 4, 1, 16);
  const insertSpaces = bool('insertSpaces', true);

  const scrollbar: EditorOptions['scrollbar'] = {
    vertical: enumValue(raw('scrollbar.vertical'), ['auto', 'visible', 'hidden'] as const, 'auto'),
    horizontal: enumValue(raw('scrollbar.horizontal'), ['auto', 'visible', 'hidden'] as const, 'auto'),
    verticalScrollbarSize: int('scrollbar.verticalScrollbarSize', 14, 2, 100),
    horizontalScrollbarSize: int('scrollbar.horizontalScrollbarSize', 12, 2, 100),
    verticalSliderSize: int('scrollbar.verticalSliderSize', 0, 0, 100),
    horizontalSliderSize: int('scrollbar.horizontalSliderSize', 0, 0, 100),
    useShadows: bool('scrollbar.useShadows', false),
    alwaysConsumeMouseWheel: bool('scrollbar.alwaysConsumeMouseWheel', true),
    scrollByPage: bool('scrollbar.scrollByPage', false),
    ignoreHorizontalScrollbarInContentHeight: bool('scrollbar.ignoreHorizontalScrollbarInContentHeight', false),
  };

  const minimap: EditorOptions['minimap'] = {
    enabled: bool('minimap.enabled', true),
    autohide: enumValue(raw('minimap.autohide'), ['none', 'mouseover', 'scroll'] as const, 'none'),
    side: enumValue(raw('minimap.side'), ['right', 'left'] as const, 'right'),
    size: enumValue(raw('minimap.size'), ['proportional', 'fill', 'fit'] as const, 'proportional'),
    showSlider: enumValue(raw('minimap.showSlider'), ['always', 'mouseover'] as const, 'mouseover'),
    renderCharacters: bool('minimap.renderCharacters', true),
    maxColumn: int('minimap.maxColumn', 120, 20, 1000),
    scale: number('minimap.scale', 1, 1, 3),
    showRegionSectionHeaders: bool('minimap.showRegionSectionHeaders', true),
    showMarkSectionHeaders: bool('minimap.showMarkSectionHeaders', true),
    markSectionHeaderRegex: str('minimap.markSectionHeaderRegex', '\\bMARK:\\s*(?<label>.*)$'),
    sectionHeaderFontSize: number('minimap.sectionHeaderFontSize', 9, 6, 30),
    sectionHeaderLetterSpacing: number('minimap.sectionHeaderLetterSpacing', 1, 0, 10),
  };

  const stickyScroll: EditorOptions['stickyScroll'] = {
    enabled: bool('stickyScroll.enabled', true),
    maxLineCount: int('stickyScroll.maxLineCount', 5, 1, 20),
    defaultModel: enumValue(
      raw('stickyScroll.defaultModel'),
      ['outlineModel', 'foldingProviderModel', 'indentationModel'] as const,
      'outlineModel',
    ),
    scrollWithEditor: bool('stickyScroll.scrollWithEditor', true),
  };

  const padding: EditorOptions['padding'] = {
    top: int('padding.top', 0, 0, 1000),
    bottom: int('padding.bottom', 0, 0, 1000),
  };

  const guides: EditorOptions['guides'] = {
    indentation: bool('guides.indentation', true),
    bracketPairs: activeOrBoolean(raw('guides.bracketPairs'), false),
    bracketPairsHorizontal: activeOrBoolean(raw('guides.bracketPairsHorizontal'), 'active'),
    highlightActiveBracketPair: bool('guides.highlightActiveBracketPair', true),
    highlightActiveIndentation: booleanOrAlways(raw('guides.highlightActiveIndentation'), true),
  };

  const bracketPairColorization: EditorOptions['bracketPairColorization'] = {
    enabled: bool('bracketPairColorization.enabled', true),
    independentColorPoolPerBracketType: bool('bracketPairColorization.independentColorPoolPerBracketType', false),
  };

  const suggestVisibility = {} as Record<SuggestVisibilityOption, boolean>;
  for (const key of SUGGEST_VISIBILITY_KEYS) {
    suggestVisibility[key] = bool(`suggest.${key}`, true);
  }
  const suggest: FullEditorSuggestOptions = {
    ...suggestVisibility,
    insertMode: enumValue(raw('suggest.insertMode'), ['insert', 'replace'] as const, 'insert'),
    filterGraceful: bool('suggest.filterGraceful', true),
    snippetsPreventQuickSuggestions: bool('suggest.snippetsPreventQuickSuggestions', true),
    localityBonus: bool('suggest.localityBonus', false),
    shareSuggestSelections: bool('suggest.shareSuggestSelections', false),
    selectionMode: enumValue(
      raw('suggest.selectionMode'),
      ['always', 'never', 'whenTriggerCharacter', 'whenQuickSuggestion'] as const,
      'whenQuickSuggestion',
    ),
    showIcons: bool('suggest.showIcons', true),
    showStatusBar: bool('suggest.showStatusBar', false),
    preview: bool('suggest.preview', true),
    previewMode: enumValue(
      raw('suggest.previewMode'),
      ['prefix', 'subword', 'subwordSmart'] as const,
      'subwordSmart',
    ),
    showInlineDetails: bool('suggest.showInlineDetails', true),
  };

  const parameterHints: EditorOptions['parameterHints'] = {
    enabled: bool('parameterHints.enabled', true),
    cycle: bool('parameterHints.cycle', false),
  };

  const lightbulb: EditorOptions['lightbulb'] = {
    enabled: enumValue(raw('lightbulb.enabled'), ['off', 'onCode', 'on'] as const, 'onCode'),
  };

  const inlayHints: EditorOptions['inlayHints'] = {
    enabled: enumValue(
      raw('inlayHints.enabled'),
      ['on', 'off', 'offUnlessPressed', 'onUnlessPressed'] as const,
      'on',
    ),
    fontSize: int('inlayHints.fontSize', 0, 0, 100),
    fontFamily: str('inlayHints.fontFamily', ''),
    padding: bool('inlayHints.padding', true),
    maximumLength: int('inlayHints.maximumLength', 43, 1, 1000),
  };

  const hover: EditorOptions['hover'] = {
    enabled: enumValue(raw('hover.enabled'), ['on', 'off', 'onKeyboardModifier'] as const, 'on'),
    delay: int('hover.delay', 300, 0, 10000),
    sticky: bool('hover.sticky', true),
    hidingDelay: int('hover.hidingDelay', 0, 0, 10000),
    above: bool('hover.above', false),
    showLongLineWarning: bool('hover.showLongLineWarning', true),
  };

  const find: EditorOptions['find'] = {
    cursorMoveOnType: bool('find.cursorMoveOnType', true),
    findOnType: bool('find.findOnType', true),
    seedSearchStringFromSelection: enumValue(
      raw('find.seedSearchStringFromSelection'),
      ['never', 'always', 'selection'] as const,
      'selection',
    ),
    autoFindInSelection: enumValue(
      raw('find.autoFindInSelection'),
      ['never', 'always', 'multiline'] as const,
      'never',
    ),
    addExtraSpaceOnTop: bool('find.addExtraSpaceOnTop', true),
    loop: bool('find.loop', true),
    closeOnResult: bool('find.closeOnResult', false),
  };

  const unicodeHighlight: EditorOptions['unicodeHighlight'] = {
    nonBasicASCII: booleanOrUntrusted(raw('unicodeHighlight.nonBasicASCII'), true),
    invisibleCharacters: bool('unicodeHighlight.invisibleCharacters', true),
    ambiguousCharacters: bool('unicodeHighlight.ambiguousCharacters', true),
    includeComments: booleanOrUntrusted(raw('unicodeHighlight.includeComments'), true),
    includeStrings: booleanOrUntrusted(raw('unicodeHighlight.includeStrings'), true),
    allowedCharacters: normalizeAllowedCharacters(raw('unicodeHighlight.allowedCharacters')),
    allowedLocales: normalizeAllowedLocales(raw('unicodeHighlight.allowedLocales')),
  };

  return {
    fontFamily,
    fontSize,
    fontWeight,
    fontLigatures,
    fontVariations,
    letterSpacing,
    lineHeight,
    tabSize,
    insertSpaces,
    useTabStops: bool('useTabStops', true),
    stickyTabStops: bool('stickyTabStops', false),

    lineNumbers: enumValue(raw('lineNumbers'), ['off', 'on', 'relative', 'interval'] as const, 'on'),
    lineNumbersMinChars: int('lineNumbersMinChars', 5, 1, 20),
    glyphMargin: bool('glyphMargin', true),
    folding: bool('folding', true),
    showFoldingControls: enumValue(raw('showFoldingControls'), ['always', 'never', 'mouseover'] as const, 'mouseover'),
    foldingHighlight: bool('foldingHighlight', true),
    foldingImportsByDefault: bool('foldingImportsByDefault', false),
    unfoldOnClickAfterEndOfLine: bool('unfoldOnClickAfterEndOfLine', false),
    foldingStrategy: enumValue(raw('foldingStrategy'), ['auto', 'indentation'] as const, 'auto'),
    foldingMaximumRegions: int('foldingMaximumRegions', 5000, 100, 100000),
    showUnused: bool('showUnused', true),
    showDeprecated: bool('showDeprecated', true),

    renderLineHighlight: enumValue(raw('renderLineHighlight'), ['none', 'gutter', 'line', 'all'] as const, 'line'),
    renderLineHighlightOnlyWhenFocus: bool('renderLineHighlightOnlyWhenFocus', false),
    renderWhitespace: enumValue(
      raw('renderWhitespace'),
      ['none', 'boundary', 'selection', 'trailing', 'all'] as const,
      'selection',
    ),
    renderControlCharacters: bool('renderControlCharacters', true),
    renderFinalNewline: enumValue(raw('renderFinalNewline'), ['on', 'off', 'dimmed'] as const, 'on'),

    cursorStyle: enumValue(
      raw('cursorStyle'),
      ['line', 'block', 'underline', 'line-thin', 'block-outline', 'underline-thin'] as const,
      'line',
    ),
    cursorWidth: int('cursorWidth', 0, 0, 20),
    cursorBlinking: enumValue(raw('cursorBlinking'), ['blink', 'smooth', 'phase', 'expand', 'solid'] as const, 'blink'),
    cursorSmoothCaretAnimation: enumValue(
      raw('cursorSmoothCaretAnimation'),
      ['off', 'explicit', 'on'] as const,
      'off',
    ),
    cursorSurroundingLines: int('cursorSurroundingLines', 0, 0, 100),
    cursorSurroundingLinesStyle: enumValue(
      raw('cursorSurroundingLinesStyle'),
      ['default', 'all'] as const,
      'default',
    ),

    mouseWheelZoom: bool('mouseWheelZoom', false),
    mouseWheelScrollSensitivity: number('mouseWheelScrollSensitivity', 1, 0.1, 10),
    fastScrollSensitivity: number('fastScrollSensitivity', 5, 0, 50),
    smoothScrolling: bool('smoothScrolling', true),
    scrollBeyondLastLine: bool('scrollBeyondLastLine', true),
    scrollBeyondLastColumn: int('scrollBeyondLastColumn', 5, 0, 1000),
    scrollbar,
    minimap,
    stickyScroll,
    padding,
    overviewRulerBorder: bool('overviewRulerBorder', true),
    hideCursorInOverviewRuler: bool('hideCursorInOverviewRuler', false),
    overviewRulerLanes: int('overviewRulerLanes', 3, 0, 3),

    wordWrap: enumValue(raw('wordWrap'), ['off', 'on', 'wordWrapColumn', 'bounded'] as const, 'off'),
    wordWrapColumn: int('wordWrapColumn', 80, 20, 1000),
    wrappingIndent: enumValue(raw('wrappingIndent'), ['none', 'same', 'indent', 'deepIndent'] as const, 'same'),
    wrappingStrategy: enumValue(raw('wrappingStrategy'), ['simple', 'advanced'] as const, 'simple'),
    wordBreak: enumValue(raw('wordBreak'), ['normal', 'keepAll'] as const, 'normal'),
    stopRenderingLineAfter: int('stopRenderingLineAfter', 10000, -1, 1000000),
    largeFileOptimizations: bool('largeFileOptimizations', true),
    maxTokenizationLineLength: int('maxTokenizationLineLength', 20000, 100, 1000000),
    wordSeparators: str('wordSeparators', '`~!@#$%^&*()-=+[{]}\\|;:\'",.<>/?'),
    unusualLineTerminators: enumValue(raw('unusualLineTerminators'), ['auto', 'off', 'prompt'] as const, 'auto'),
    rulers: normalizeRulers(raw('rulers')),

    guides,
    bracketPairColorization,
    matchBrackets: enumValue(raw('matchBrackets'), ['never', 'near', 'always'] as const, 'always'),
    selectionHighlight: bool('selectionHighlight', true),
    selectionHighlightMultiline: bool('selectionHighlightMultiline', true),
    occurrencesHighlight: occurrencesValue(raw('occurrencesHighlight')),

    codeLens: bool('codeLens', true),
    colorDecorators: bool('colorDecorators', true),
    defaultColorDecorators: enumValue(raw('defaultColorDecorators'), ['auto', 'always', 'never'] as const, 'auto'),
    colorDecoratorsActivatedOn: enumValue(
      raw('colorDecoratorsActivatedOn'),
      ['clickAndHover', 'click', 'hover'] as const,
      'clickAndHover',
    ),
    colorDecoratorsLimit: int('colorDecoratorsLimit', 500, 0, 100000),
    links: bool('links', true),
    contextmenu: bool('contextmenu', true),
    roundedSelection: bool('roundedSelection', true),
    columnSelection: bool('columnSelection', false),
    multiCursorModifier: enumValue(raw('multiCursorModifier'), ['alt', 'ctrlCmd'] as const, 'alt'),
    multiCursorMergeOverlapping: bool('multiCursorMergeOverlapping', true),
    multiCursorPaste: enumValue(raw('multiCursorPaste'), ['spread', 'full'] as const, 'spread'),
    multiCursorLimit: int('multiCursorLimit', 10000, 1, 100000),
    accessibilitySupport: enumValue(raw('accessibilitySupport'), ['auto', 'off', 'on'] as const, 'auto'),
    accessibilityPageSize: int('accessibilityPageSize', 10, 1, 2000),
    dragAndDrop: bool('dragAndDrop', true),
    emptySelectionClipboard: bool('emptySelectionClipboard', true),
    selectionClipboard: bool('selectionClipboard', true),
    copyWithSyntaxHighlighting: bool('copyWithSyntaxHighlighting', true),

    autoClosingBrackets: enumValue(
      raw('autoClosingBrackets'),
      ['always', 'languageDefined', 'beforeWhitespace', 'never'] as const,
      'languageDefined',
    ),
    autoClosingQuotes: enumValue(
      raw('autoClosingQuotes'),
      ['always', 'languageDefined', 'beforeWhitespace', 'never'] as const,
      'languageDefined',
    ),
    autoClosingComments: enumValue(
      raw('autoClosingComments'),
      ['always', 'languageDefined', 'beforeWhitespace', 'never'] as const,
      'languageDefined',
    ),
    autoClosingOvertype: enumValue(raw('autoClosingOvertype'), ['always', 'auto', 'never'] as const, 'auto'),
    autoClosingDelete: enumValue(raw('autoClosingDelete'), ['always', 'auto', 'never'] as const, 'auto'),
    autoSurround: enumValue(
      raw('autoSurround'),
      ['languageDefined', 'quotes', 'brackets', 'never'] as const,
      'languageDefined',
    ),
    autoIndent: enumValue(
      raw('autoIndent'),
      ['none', 'keep', 'brackets', 'advanced', 'full'] as const,
      'full',
    ),
    autoIndentOnPaste: bool('autoIndentOnPaste', true),
    formatOnType: bool('formatOnType', false),
    formatOnPaste: bool('formatOnPaste', false),
    trimAutoWhitespace: bool('trimAutoWhitespace', true),
    linkedEditing: bool('linkedEditing', false),
    renameOnType: bool('renameOnType', false),

    tabCompletion: enumValue(raw('tabCompletion'), ['on', 'off', 'onlySnippets'] as const, 'off'),
    snippetSuggestions: enumValue(raw('snippetSuggestions'), ['top', 'bottom', 'inline', 'none'] as const, 'top'),
    suggestOnTriggerCharacters: bool('suggestOnTriggerCharacters', true),
    acceptSuggestionOnEnter: enumValue(raw('acceptSuggestionOnEnter'), ['on', 'smart', 'off'] as const, 'on'),
    acceptSuggestionOnCommitCharacter: bool('acceptSuggestionOnCommitCharacter', true),
    wordBasedSuggestions: wordBasedSuggestionsValue(raw('wordBasedSuggestions')),
    quickSuggestions: quickSuggestionsSetting(raw('quickSuggestions')),
    quickSuggestionsDelay: int('quickSuggestionsDelay', 10, 0, 10000),
    suggestSelection: enumValue(
      raw('suggestSelection'),
      ['first', 'recentlyUsed', 'recentlyUsedByPrefix'] as const,
      'first',
    ),
    suggestFontSize: int('suggestFontSize', 0, 0, 100),
    suggestLineHeight: int('suggestLineHeight', 0, 0, 100),
    suggest,
    parameterHints,
    lightbulb,
    inlayHints,
    hover,
    find,
    unicodeHighlight,
  };
}

/** Read the relevant VS Code settings for a document (including language overrides). */
export function readEditorSettings(document: vscode.TextDocument): EditorSettings {
  const editor = vscode.workspace.getConfiguration('editor', {
    uri: document.uri,
    languageId: document.languageId,
  });
  const descript = vscode.workspace.getConfiguration('descript', document.uri);

  const rawColor = descript.get<string>('defaultStrokeColor', DEFAULT_STROKE_COLOR);
  const defaultStrokeColor = normalizeHexColor(
    typeof rawColor === 'string' ? rawColor : DEFAULT_STROKE_COLOR,
    DEFAULT_STROKE_COLOR,
  );
  const defaultStrokeWidth =
    Math.round(
      clamp(asNumber(descript.get('defaultStrokeWidth'), DEFAULT_STROKE_WIDTH), MIN_STROKE_WIDTH, MAX_STROKE_WIDTH) *
        100,
    ) / 100;

  return {
    editor: readEditorOptions(editor),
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
