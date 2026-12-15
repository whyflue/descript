import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { css } from '@codemirror/lang-css';
import { go } from '@codemirror/lang-go';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { php } from '@codemirror/lang-php';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { StreamLanguage, syntaxHighlighting, HighlightStyle, type LanguageSupport } from '@codemirror/language';
import { csharp } from '@codemirror/legacy-modes/mode/clike';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { sass } from '@codemirror/legacy-modes/mode/sass';
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  type DecorationSet,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { EditorConfig } from '../shared/protocol';

export interface EditorChange {
  from: number;
  to: number;
  insert: string;
}

export interface EditorCallbacks {
  onDocChanged(changes: EditorChange[]): void;
  onSelectionChanged(line: number, column: number, selectedLines: number): void;
  onViewportChanged(): void;
}

export interface EditorLineMetrics {
  top: number;
  left: number;
  bottom: number;
  height: number;
}

export interface EditorCell {
  line: number;
  column: number;
  /** Offset from the anchor line top, in line-heights. */
  y: number;
}

const setAnchorLines = StateEffect.define<number[]>();

const anchorLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setAnchorLines)) continue;
      const builder = new RangeSetBuilder<Decoration>();
      const seen = new Set<number>();
      const lines = [...effect.value].sort((a, b) => a - b);
      for (const line of lines) {
        if (seen.has(line)) continue;
        seen.add(line);
        if (line < 1 || line > transaction.state.doc.lines) continue;
        const info = transaction.state.doc.line(line);
        builder.add(info.from, info.from, Decoration.line({ class: 'descript-anchor-line' }));
      }
      next = builder.finish();
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const editorTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'var(--vscode-editor-background, #1e1e1e)',
      color: 'var(--vscode-editor-foreground, #d4d4d4)',
    },
    '.cm-scroller': {
      fontFamily: 'var(--descript-editor-font-family)',
      fontSize: 'var(--descript-editor-font-size)',
      lineHeight: 'var(--descript-editor-line-height)',
      overflow: 'auto',
    },
    '.cm-content': {
      caretColor: 'var(--vscode-editorCursor-foreground, #aeafad)',
      padding: '14px 0 40vh 0',
    },
    '.cm-line': {
      padding: '0 16px 0 8px',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--vscode-editorGutter-background, transparent)',
      color: 'var(--vscode-editorLineNumber-foreground, #858585)',
      border: 'none',
      paddingLeft: '8px',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 12px 0 8px',
      minWidth: '28px',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--vscode-editorGutter-activeBackground, rgba(255,255,255,0.04))',
      color: 'var(--vscode-editorLineNumber-activeForeground, #c6c6c6)',
    },
    '.cm-activeLine': {
      backgroundColor: 'var(--vscode-editor-lineHighlightBackground, rgba(255,255,255,0.045))',
    },
    '&.cm-focused .cm-cursor': {
      borderLeftColor: 'var(--vscode-editorCursor-foreground, #aeafad)',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'var(--vscode-editor-selectionBackground, #264f78) !important',
    },
    '.cm-panels': {
      backgroundColor: 'var(--vscode-editorWidget-background)',
      color: 'var(--vscode-editorWidget-foreground)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--vscode-editorWidget-background)',
      border: '1px solid var(--vscode-editorWidget-border)',
    },
    '.descript-anchor-line': {
      backgroundImage:
        'linear-gradient(90deg, color-mix(in srgb, var(--descript-accent) 15%, transparent), transparent 72px)',
      boxShadow: 'inset 2px 0 0 color-mix(in srgb, var(--descript-accent) 65%, transparent)',
    },
  },
  { dark: isDarkTheme() },
);

const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, color: 'var(--vscode-descriptionForeground, #6A9955)', fontStyle: 'italic' },
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword], color: 'var(--vscode-symbolIcon-keywordForeground, #C586C0)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--vscode-symbolIcon-stringForeground, #CE9178)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--vscode-symbolIcon-numberForeground, #B5CEA8)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--vscode-symbolIcon-functionForeground, #DCDCAA)' },
  { tag: [tags.className, tags.typeName, tags.namespace], color: 'var(--vscode-symbolIcon-classForeground, #4EC9B0)' },
  { tag: [tags.variableName, tags.propertyName, tags.attributeName], color: 'var(--vscode-symbolIcon-variableForeground, #9CDCFE)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--vscode-editor-foreground, #d4d4d4)' },
  { tag: [tags.meta, tags.annotation, tags.processingInstruction], color: 'var(--vscode-descriptionForeground, #9da5b4)' },
  { tag: [tags.heading, tags.strong], color: 'var(--vscode-editor-foreground, #d4d4d4)', fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--vscode-textLink-foreground, #4daafc)', textDecoration: 'underline' },
  { tag: tags.invalid, color: 'var(--vscode-errorForeground, #f48771)' },
]);

function isDarkTheme(): boolean {
  return document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');
}

function languageExtension(languageId: string): Extension {
  switch (languageId) {
    case 'typescript':
      return javascript({ typescript: true });
    case 'typescriptreact':
      return javascript({ typescript: true, jsx: true });
    case 'javascript':
      return javascript();
    case 'javascriptreact':
      return javascript({ jsx: true });
    case 'json':
    case 'jsonc':
      return json();
    case 'css':
    case 'less':
      return css();
    case 'scss':
    case 'sass':
      return StreamLanguage.define(sass);
    case 'html':
    case 'vue':
    case 'svelte':
      return html();
    case 'markdown':
    case 'mdx':
      return markdown();
    case 'python':
      return python();
    case 'java':
      return java();
    case 'c':
      return cpp();
    case 'cpp':
    case 'cuda':
      return cpp();
    case 'rust':
      return rust();
    case 'go':
      return go();
    case 'php':
      return php();
    case 'sql':
      return sql();
    case 'xml':
    case 'svg':
      return xml();
    case 'yaml':
      return StreamLanguage.define(yaml);
    case 'toml':
      return StreamLanguage.define(toml);
    case 'shellscript':
    case 'bash':
    case 'sh':
      return StreamLanguage.define(shell);
    case 'ruby':
      return StreamLanguage.define(ruby);
    case 'csharp':
      return StreamLanguage.define(csharp);
    case 'powershell':
      return StreamLanguage.define(powerShell);
    case 'dockerfile':
      return StreamLanguage.define(dockerFile);
    default:
      return [];
  }
}

export class CanvasEditor {
  /** Matches the left padding of `.cm-line` in styles.css/editorTheme. */
  private static readonly LINE_PADDING_LEFT = 8;

  readonly view: EditorView;

  private readonly languageCompartment = new Compartment();
  private readonly readOnlyCompartment = new Compartment();
  private readonly wrapCompartment = new Compartment();
  private readonly stage: HTMLElement;
  private readonly callbacks: EditorCallbacks;
  private readonly scrollListener: () => void;
  private config: EditorConfig;
  private anchorLines: number[] = [];

  constructor(options: {
    parent: HTMLElement;
    stage: HTMLElement;
    text: string;
    languageId: string;
    config: EditorConfig;
    readOnly: boolean;
    callbacks: EditorCallbacks;
  }) {
    this.stage = options.stage;
    this.callbacks = options.callbacks;
    this.config = options.config;
    this.applyCssVariables();
    this.view = new EditorView({
      parent: options.parent,
      doc: options.text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        highlightActiveLine(),
        EditorState.allowMultipleSelections.of(true),
        history(),
        keymap.of([...historyKeymap, ...defaultKeymap]),
        editorTheme,
        syntaxHighlighting(highlightStyle),
        this.languageCompartment.of(languageExtension(options.languageId)),
        this.readOnlyCompartment.of(readOnlyExtensions(options.readOnly)),
        this.wrapCompartment.of(options.config.wordWrap ? EditorView.lineWrapping : []),
        anchorLineField,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const changes: EditorChange[] = [];
            update.changes.iterChanges((from, to, _fromNew, _toNew, inserted) => {
              changes.push({ from, to, insert: inserted.toString() });
            });
            this.callbacks.onDocChanged(changes);
          }
          if (update.docChanged || update.selectionSet) {
            const range = update.state.selection.main;
            const line = update.state.doc.lineAt(range.head);
            const startLine = update.state.doc.lineAt(range.from).number;
            const endLine = update.state.doc.lineAt(range.to).number;
            this.callbacks.onSelectionChanged(line.number, range.head - line.from, endLine - startLine + 1);
          }
          if (update.docChanged || update.viewportChanged || update.geometryChanged) {
            this.callbacks.onViewportChanged();
          }
        }),
        EditorView.contentAttributes.of({
          'aria-label': 'Source code with Descript annotations',
          spellcheck: 'false',
        }),
      ],
    });
    this.scrollListener = () => this.callbacks.onViewportChanged();
    this.view.scrollDOM.addEventListener('scroll', this.scrollListener, { passive: true });
    this.stage.style.setProperty('--descript-char-width', `${this.view.defaultCharacterWidth}px`);
  }

  setConfig(config: EditorConfig, readOnly: boolean): void {
    const wrapChanged = config.wordWrap !== this.config.wordWrap;
    this.config = config;
    this.applyCssVariables();
    this.view.dispatch({
      effects: [
        this.readOnlyCompartment.reconfigure(readOnlyExtensions(readOnly)),
        ...(wrapChanged ? [this.wrapCompartment.reconfigure(config.wordWrap ? EditorView.lineWrapping : [])] : []),
      ],
    });
    requestAnimationFrame(() => this.stage.style.setProperty('--descript-char-width', `${this.view.defaultCharacterWidth}px`));
  }

  setLanguage(languageId: string): void {
    this.view.dispatch({ effects: this.languageCompartment.reconfigure(languageExtension(languageId)) });
  }

  setReadOnly(readOnly: boolean): void {
    this.view.dispatch({ effects: this.readOnlyCompartment.reconfigure(readOnlyExtensions(readOnly)) });
  }

  setWordWrap(wordWrap: boolean): void {
    this.config = { ...this.config, wordWrap };
    this.view.dispatch({ effects: this.wrapCompartment.reconfigure(wordWrap ? EditorView.lineWrapping : []) });
  }

  setAnchorLines(lines: number[]): void {
    this.anchorLines = lines;
    this.view.dispatch({ effects: setAnchorLines.of(lines) });
  }

  getAnchorLines(): number[] {
    return this.anchorLines;
  }

  getText(): string {
    return this.view.state.doc.toString();
  }

  getLineCount(): number {
    return this.view.state.doc.lines;
  }

  getTextLength(): number {
    return this.view.state.doc.length;
  }

  getCursor(): { line: number; column: number } {
    const range = this.view.state.selection.main;
    const line = this.view.state.doc.lineAt(range.head);
    return { line: line.number, column: range.head - line.from };
  }

  getSelectionLines(): number {
    const range = this.view.state.selection.main;
    return this.view.state.doc.lineAt(range.to).number - this.view.state.doc.lineAt(range.from).number + 1;
  }

  focus(): void {
    this.view.focus();
  }

  applyChanges(changes: ReadonlyArray<{ from: number; to: number; insert: string }>): void {
    this.view.dispatch({
      changes: changes.map((change) => ({ from: change.from, to: change.to, insert: change.insert })),
    });
  }

  setText(text: string): void {
    const line = this.getCursor().line;
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: text },
      selection: { anchor: 0 },
    });
    requestAnimationFrame(() => this.scrollToLine(Math.min(line, this.view.state.doc.lines), 'center'));
  }

  scrollToLine(line: number, at: 'top' | 'center' = 'center'): void {
    const safeLine = Math.min(this.view.state.doc.lines, Math.max(1, Math.floor(line)));
    const position = this.view.state.doc.line(safeLine).from;
    this.view.dispatch({
      effects: EditorView.scrollIntoView(position, { y: at === 'top' ? 'start' : 'center' }),
    });
  }

  scrollBy(dx: number, dy: number): void {
    this.view.scrollDOM.scrollBy({ left: dx, top: dy, behavior: 'auto' });
  }

  get charWidth(): number {
    return this.view.defaultCharacterWidth;
  }

  get fontSize(): number {
    return this.config.fontSize;
  }

  get lineHeight(): number {
    return this.config.lineHeight;
  }

  lineMetrics(line: number): EditorLineMetrics | undefined {
    if (line < 1 || line > this.view.state.doc.lines) return undefined;
    const lineInfo = this.view.state.doc.line(line);
    // coordsAtPos only resolves coordinates for lines that are currently
    // rendered, so derive the vertical position from the height map instead.
    // This keeps tall annotations visible when their anchor line scrolls out
    // of view, as long as the annotation body still intersects the viewport.
    const block = this.view.lineBlockAt(lineInfo.from);
    const stage = this.stage.getBoundingClientRect();
    const top = this.view.documentTop + block.top - stage.top;
    const height = Math.max(1, block.height);
    const coords = this.view.coordsAtPos(lineInfo.from, 1);
    const content = this.view.contentDOM.getBoundingClientRect();
    const left = (coords ? coords.left : content.left + this.linePaddingLeft) - stage.left;
    return {
      top,
      left,
      bottom: top + height,
      height,
    };
  }

  cellAtClient(clientX: number, clientY: number): EditorCell | undefined {
    const position = this.view.posAtCoords({ x: clientX, y: clientY }, false);
    if (position === null) return undefined;
    const line = this.view.state.doc.lineAt(position).number;
    const metrics = this.lineMetrics(line);
    if (!metrics) return undefined;
    const stage = this.stage.getBoundingClientRect();
    return {
      line,
      column: Math.max(0, (clientX - stage.left - metrics.left) / Math.max(1, this.charWidth)),
      y: (clientY - stage.top - metrics.top) / Math.max(1, this.lineHeight),
    };
  }

  lineAtClientY(clientY: number): number {
    const content = this.view.contentDOM.getBoundingClientRect();
    const position = this.view.posAtCoords({ x: content.left + 4, y: clientY }, false);
    if (position === null) return 1;
    return this.view.state.doc.lineAt(position).number;
  }

  private get linePaddingLeft(): number {
    return CanvasEditor.LINE_PADDING_LEFT;
  }

  private applyCssVariables(): void {
    const parent = this.stage;
    parent.style.setProperty('--descript-editor-font-family', this.config.fontFamily);
    parent.style.setProperty('--descript-editor-font-size', `${this.config.fontSize}px`);
    parent.style.setProperty('--descript-editor-line-height', `${this.config.lineHeight}px`);
  }

  destroy(): void {
    this.view.scrollDOM.removeEventListener('scroll', this.scrollListener);
    this.view.destroy();
  }
}

function readOnlyExtensions(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
}
