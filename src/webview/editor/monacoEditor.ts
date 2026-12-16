import * as monaco from 'monaco-editor';
import { resolveMonacoLanguage } from '../../core/languages';
import type { AnchorOrigin, EditorMetrics } from '../../core/geometry';
import type { EditorSettings, EolString, ThemeKind } from '../../shared/protocol';

export interface MonacoEditorInit {
  container: HTMLElement;
  documentUri: string;
  languageId: string;
  text: string;
  eol: EolString;
  settings: EditorSettings;
  theme: ThemeKind;
}

export interface ClientLineLocation {
  /** 1-based line number. */
  line: number;
  /** 0-based column. */
  column: number;
}

const THEME_NAME = 'descript';
const THEME_VARIABLES: ReadonlyArray<readonly [string, string]> = [
  ['editor.background', '--vscode-editor-background'],
  ['editor.foreground', '--vscode-editor-foreground'],
  ['editorLineNumber.foreground', '--vscode-editorLineNumber-foreground'],
  ['editorLineNumber.activeForeground', '--vscode-editorLineNumber-activeForeground'],
  ['editor.lineHighlightBackground', '--vscode-editor-lineHighlightBackground'],
  ['editor.lineHighlightBorder', '--vscode-editor-lineHighlightBorder'],
  ['editorCursor.foreground', '--vscode-editorCursor-foreground'],
  ['editor.selectionBackground', '--vscode-editor-selectionBackground'],
  ['editor.inactiveSelectionBackground', '--vscode-editor-inactiveSelectionBackground'],
  ['editorIndentGuide.background1', '--vscode-editorIndentGuide-background1'],
  ['editorIndentGuide.activeBackground1', '--vscode-editorIndentGuide-activeBackground1'],
  ['editorWidget.background', '--vscode-editorWidget-background'],
  ['editorWidget.border', '--vscode-editorWidget-border'],
  ['editorSuggestWidget.background', '--vscode-editorSuggestWidget-background'],
  ['editorSuggestWidget.border', '--vscode-editorSuggestWidget-border'],
  ['editorSuggestWidget.selectedBackground', '--vscode-editorSuggestWidget-selectedBackground'],
  ['editorHoverWidget.background', '--vscode-editorHoverWidget-background'],
  ['editorHoverWidget.border', '--vscode-editorHoverWidget-border'],
  ['scrollbarSlider.background', '--vscode-scrollbarSlider-background'],
  ['scrollbarSlider.hoverBackground', '--vscode-scrollbarSlider-hoverBackground'],
  ['scrollbarSlider.activeBackground', '--vscode-scrollbarSlider-activeBackground'],
];

function builtinBase(theme: ThemeKind): 'vs' | 'vs-dark' | 'hc-black' | 'hc-light' {
  switch (theme) {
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

function hexChannel(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0').toUpperCase();
}

/** Convert a VS Code CSS color (hex/rgb/rgba) into a Monaco-compatible hex color. */
function toMonacoColor(raw: string): string | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(value)) {
    return value;
  }
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
  if (!match) return undefined;
  const red = Number(match[1]);
  const green = Number(match[2]);
  const blue = Number(match[3]);
  if (![red, green, blue].every(Number.isFinite)) return undefined;
  const alphaText = match[4];
  let result = `#${hexChannel(red)}${hexChannel(green)}${hexChannel(blue)}`;
  if (alphaText !== undefined) {
    const alpha = Number(alphaText);
    if (!Number.isFinite(alpha)) return undefined;
    result += hexChannel(Math.max(0, Math.min(1, alpha)) * 255);
  }
  return result;
}

function readThemeColors(): { [colorId: string]: string } {
  // VS Code injects its theme variables onto the webview document; reading the
  // body's computed style resolves variables defined on either html or body.
  const computed = getComputedStyle(document.body);
  const colors: { [colorId: string]: string } = {};
  for (const [monacoId, cssVariable] of THEME_VARIABLES) {
    const value = toMonacoColor(computed.getPropertyValue(cssVariable));
    if (value) colors[monacoId] = value;
  }
  return colors;
}

function defineDescriptTheme(theme: ThemeKind): void {
  monaco.editor.defineTheme(THEME_NAME, {
    base: builtinBase(theme),
    inherit: true,
    rules: [],
    colors: readThemeColors(),
  });
  document.body.dataset.theme = theme;
}

/**
 * Owns the Monaco model, editor and the environment-specific geometry queries
 * used by the drawing overlay. The Monaco DOM and the SVG overlay are siblings
 * with identical bounds, so viewport positions use the editor's top-left as
 * their origin.
 */
export class MonacoEditorHost {
  readonly editor: monaco.editor.IStandaloneCodeEditor;
  readonly model: monaco.editor.ITextModel;
  private settings: EditorSettings;
  private readonly container: HTMLElement;

  constructor(init: MonacoEditorInit) {
    this.container = init.container;
    this.settings = init.settings;

    // Enable JSX in the TypeScript worker while preserving its other defaults.
    try {
      const ts = monaco.typescript;
      const compilerOptions = ts.typescriptDefaults.getCompilerOptions();
      ts.typescriptDefaults.setCompilerOptions({
        ...compilerOptions,
        allowNonTsExtensions: true,
        jsx: ts.JsxEmit.React,
      });
    } catch {
      // Language service defaults are optional; syntax highlighting still works.
    }

    const registered = new Set(monaco.languages.getLanguages().map((language) => language.id));
    const language = resolveMonacoLanguage(init.languageId, registered);
    let uri: monaco.Uri;
    try {
      uri = monaco.Uri.parse(init.documentUri);
    } catch {
      uri = monaco.Uri.parse(`inmemory://descript/${encodeURIComponent(init.documentUri)}`);
    }

    this.model = monaco.editor.createModel(init.text, language, uri);
    this.model.setEOL(
      init.eol === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF,
    );
    this.model.updateOptions({ tabSize: init.settings.tabSize, insertSpaces: init.settings.insertSpaces });

    defineDescriptTheme(init.theme);
    this.editor = monaco.editor.create(init.container, {
      model: this.model,
      theme: THEME_NAME,
      automaticLayout: true,
      ariaLabel: 'Code editor',
      lineNumbers: 'on',
      glyphMargin: false,
      folding: true,
      contextmenu: true,
      fixedOverflowWidgets: true,
      fontFamily: init.settings.fontFamily,
      fontSize: init.settings.fontSize,
      lineHeight: init.settings.lineHeight,
      fontLigatures: init.settings.fontLigatures,
      tabSize: init.settings.tabSize,
      insertSpaces: init.settings.insertSpaces,
      wordWrap: init.settings.wordWrap,
      wordWrapColumn: init.settings.wordWrapColumn,
      minimap: { enabled: init.settings.minimap },
      scrollBeyondLastLine: init.settings.scrollBeyondLastLine,
      scrollbar: { useShadows: false },
      renderLineHighlight: 'line',
      smoothScrolling: true,
    });
  }

  updateSettings(settings: EditorSettings): void {
    this.settings = settings;
    this.editor.updateOptions({
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      lineHeight: settings.lineHeight,
      fontLigatures: settings.fontLigatures,
      wordWrap: settings.wordWrap,
      wordWrapColumn: settings.wordWrapColumn,
      minimap: { enabled: settings.minimap },
      scrollBeyondLastLine: settings.scrollBeyondLastLine,
    });
    this.model.updateOptions({ tabSize: settings.tabSize, insertSpaces: settings.insertSpaces });
  }

  updateTheme(theme: ThemeKind): void {
    defineDescriptTheme(theme);
    monaco.editor.setTheme(THEME_NAME);
  }

  /** Current character width / line height in CSS pixels. */
  getMetrics(): EditorMetrics {
    const fontInfo = this.editor.getOption(monaco.editor.EditorOption.fontInfo);
    const charWidth =
      fontInfo.typicalHalfwidthCharacterWidth > 0
        ? fontInfo.typicalHalfwidthCharacterWidth
        : fontInfo.spaceWidth > 0
          ? fontInfo.spaceWidth
          : Math.max(1, this.settings.fontSize * 0.6);
    const lineHeight =
      fontInfo.lineHeight > 0
        ? fontInfo.lineHeight
        : this.settings.lineHeight > 0
          ? this.settings.lineHeight
          : Math.max(1, Math.round(this.settings.fontSize * 1.5));
    return { charWidth, lineHeight };
  }

  /**
   * Viewport origin (relative to the editor's top-left) of the text on a line:
   * x is the start of column 1, y is the top of the line.
   */
  getAnchorOrigin(line: number): AnchorOrigin | null {
    if (!Number.isFinite(line) || line < 1 || line > this.model.getLineCount()) return null;
    const layout = this.editor.getLayoutInfo();
    const top = this.editor.getTopForLineNumber(Math.floor(line));
    if (!Number.isFinite(top)) return null;
    return {
      x: layout.contentLeft - this.editor.getScrollLeft(),
      y: top - this.editor.getScrollTop(),
    };
  }

  /**
   * Locate the document line/column under a client point. Uses Monaco's own
   * hit-testing API first and falls back to vertical line geometry for clicks in
   * empty space or the editor margin.
   */
  locateLineAtClientPoint(clientX: number, clientY: number): ClientLineLocation | null {
    if (this.model.isDisposed()) return null;
    try {
      const target = this.editor.getTargetAtClientPoint(clientX, clientY);
      const position = target?.position;
      if (position && Number.isFinite(position.lineNumber) && position.lineNumber >= 1) {
        const line = Math.min(this.model.getLineCount(), Math.max(1, Math.floor(position.lineNumber)));
        return { line, column: Math.max(0, Math.floor(position.column) - 1) };
      }
    } catch {
      // Fall through to geometry-based lookup.
    }

    const dom = this.editor.getDomNode();
    if (!dom) return null;
    const rect = dom.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const contentY = clientY - rect.top + this.editor.getScrollTop();
    const lineCount = this.model.getLineCount();
    let low = 1;
    let high = lineCount;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const top = this.editor.getTopForLineNumber(mid);
      if (top <= contentY) low = mid;
      else high = mid - 1;
    }
    return { line: low, column: 0 };
  }

  focus(): void {
    this.editor.focus();
  }

  getContainer(): HTMLElement {
    return this.container;
  }

  dispose(): void {
    this.editor.dispose();
    this.model.dispose();
  }
}
