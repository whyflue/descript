import * as monaco from 'monaco-editor';
import { resolveMonacoLanguage } from '../../core/languages';
import type { AnchorOrigin, EditorMetrics } from '../../core/geometry';
import {
  MONACO_THEME_COLOR_BINDINGS,
  normalizeThemeColor,
  type EditorTheme,
  type ThemeKind,
} from '../../core/theme';
import type { EditorSettings, EolString } from '../../shared/protocol';
import { registerPythonLanguage } from './pythonLanguage';

export interface MonacoEditorInit {
  container: HTMLElement;
  documentUri: string;
  languageId: string;
  text: string;
  eol: EolString;
  settings: EditorSettings;
  theme: EditorTheme;
}

export interface ClientLineLocation {
  /** 1-based line number. */
  line: number;
  /** 0-based column. */
  column: number;
}

const THEME_NAME = 'descript';
const THEME_VARIABLES: ReadonlyArray<readonly [string, string]> = MONACO_THEME_COLOR_BINDINGS.map(
  ([monacoId, vscodeColorId]) => [monacoId, `--vscode-${vscodeColorId.replace(/\./g, '-')}`] as const,
);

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

function readThemeColors(theme: EditorTheme): { [colorId: string]: string } {
  const colors: { [colorId: string]: string } = {};
  // Theme-file colors give an immediate, race-free baseline for the active
  // theme, including token colors and workbench color customizations.
  for (const [monacoId, raw] of Object.entries(theme.colors)) {
    const value = normalizeThemeColor(raw);
    if (value) colors[monacoId] = value;
  }
  // VS Code injects fully resolved workbench colors (including derived
  // defaults) as CSS variables onto the webview document. They take
  // precedence once they have switched to the new theme.
  const computed = getComputedStyle(document.body);
  for (const [monacoId, cssVariable] of THEME_VARIABLES) {
    const value = normalizeThemeColor(computed.getPropertyValue(cssVariable));
    if (value) colors[monacoId] = value;
  }
  return colors;
}

function defineDescriptTheme(
  theme: EditorTheme,
  colors: { [colorId: string]: string } = readThemeColors(theme),
): void {
  monaco.editor.defineTheme(THEME_NAME, {
    base: builtinBase(theme.kind),
    inherit: true,
    rules: theme.rules,
    colors,
  });
  document.body.dataset.theme = theme.kind;
}

function themeSignature(theme: EditorTheme, colors: { [colorId: string]: string }): string {
  return `${theme.kind}|${theme.name}|${JSON.stringify(theme.rules)}|${JSON.stringify(colors)}`;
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
  private currentTheme: EditorTheme;
  private themeSignature = '';
  private themeFrame: number | null = null;
  private themeTimers: number[] = [];
  private themeObserver: MutationObserver | undefined;
  private disposed = false;

  constructor(init: MonacoEditorInit) {
    this.container = init.container;
    this.settings = init.settings;
    this.currentTheme = init.theme;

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
    registerPythonLanguage();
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
    this.model.updateOptions({
      tabSize: init.settings.editor.tabSize,
      insertSpaces: init.settings.editor.insertSpaces,
      trimAutoWhitespace: init.settings.editor.trimAutoWhitespace,
      bracketColorizationOptions: init.settings.editor.bracketPairColorization,
    });

    const initialColors = readThemeColors(init.theme);
    defineDescriptTheme(init.theme, initialColors);
    this.themeSignature = themeSignature(init.theme, initialColors);
    this.editor = monaco.editor.create(init.container, {
      ...init.settings.editor,
      model: this.model,
      theme: THEME_NAME,
      automaticLayout: true,
      ariaLabel: 'Code editor',
      fixedOverflowWidgets: true,
    } as unknown as monaco.editor.IStandaloneEditorConstructionOptions);

    this.observeThemeChanges();
    // VS Code can inject/update the webview theme CSS variables just after the
    // custom editor starts or after a theme-changed message. Re-check both when
    // the injected styles mutate and on a couple of short timers.
    this.scheduleThemeRefresh(true);
  }

  updateSettings(settings: EditorSettings): void {
    this.settings = settings;
    this.editor.updateOptions(
      settings.editor as unknown as Parameters<monaco.editor.IStandaloneCodeEditor['updateOptions']>[0],
    );
    this.model.updateOptions({
      tabSize: settings.editor.tabSize,
      insertSpaces: settings.editor.insertSpaces,
      trimAutoWhitespace: settings.editor.trimAutoWhitespace,
      bracketColorizationOptions: settings.editor.bracketPairColorization,
    });
  }

  updateTheme(theme: EditorTheme): void {
    this.currentTheme = theme;
    this.scheduleThemeRefresh(true);
  }

  private observeThemeChanges(): void {
    if (typeof MutationObserver === 'undefined') return;
    this.themeObserver = new MutationObserver(() => this.scheduleThemeRefresh());
    // VS Code applies a color theme by replacing the webview's injected CSS
    // variables/classes. Watch those containers without watching body
    // `data-theme` (which this class writes) so the observer cannot loop.
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme-kind', 'data-vscode-theme-kind'],
    });
    this.themeObserver.observe(document.head, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    this.themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
  }

  private scheduleThemeRefresh(resetRetries = false): void {
    if (this.disposed) return;
    if (resetRetries) {
      for (const timer of this.themeTimers.splice(0)) window.clearTimeout(timer);
    }
    if (this.themeFrame === null) {
      this.themeFrame = window.requestAnimationFrame(() => {
        this.themeFrame = null;
        this.refreshThemeIfNeeded();
      });
    }
    if (this.themeTimers.length > 0) return;
    // Keep a few delayed checks: the themeChanged event can arrive before the
    // webview's CSS variables finish switching, and CSSOM updates may not emit
    // DOM mutations. refreshThemeIfNeeded only touches Monaco when the colors
    // actually changed.
    for (const delay of [60, 200, 500]) {
      const timer = window.setTimeout(() => {
        this.themeTimers = this.themeTimers.filter((id) => id !== timer);
        this.refreshThemeIfNeeded();
      }, delay);
      this.themeTimers.push(timer);
    }
  }

  private refreshThemeIfNeeded(): void {
    if (this.disposed) return;
    const colors = readThemeColors(this.currentTheme);
    const signature = themeSignature(this.currentTheme, colors);
    if (signature === this.themeSignature) return;
    this.themeSignature = signature;
    defineDescriptTheme(this.currentTheme, colors);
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
          : Math.max(1, this.settings.editor.fontSize * 0.6);
    const lineHeight =
      fontInfo.lineHeight > 0
        ? fontInfo.lineHeight
        : this.settings.editor.lineHeight > 0
          ? this.settings.editor.lineHeight
          : Math.max(1, Math.round(this.settings.editor.fontSize * 1.5));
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
    if (this.disposed) return;
    this.disposed = true;
    if (this.themeFrame !== null) {
      window.cancelAnimationFrame(this.themeFrame);
      this.themeFrame = null;
    }
    for (const timer of this.themeTimers.splice(0)) window.clearTimeout(timer);
    this.themeObserver?.disconnect();
    this.themeObserver = undefined;
    this.editor.dispose();
    this.model.dispose();
  }
}
