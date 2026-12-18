/**
 * Serializable editor options shared between the extension host (which reads
 * them from VS Code's `editor.*` configuration) and the webview (which applies
 * them to the standalone Monaco editor). Field names follow Monaco's option
 * names so `editor.updateOptions(settings.editor)` is a one-to-one sync.
 */

export type FontLigaturesSetting = boolean | string;

export type LineNumbersMode = 'off' | 'on' | 'relative' | 'interval';
export type ShowFoldingControls = 'always' | 'never' | 'mouseover';
export type FoldingStrategy = 'auto' | 'indentation';
export type RenderLineHighlight = 'none' | 'gutter' | 'line' | 'all';
export type RenderWhitespace = 'none' | 'boundary' | 'selection' | 'trailing' | 'all';
export type RenderFinalNewline = 'on' | 'off' | 'dimmed';
export type CursorStyle = 'line' | 'block' | 'underline' | 'line-thin' | 'block-outline' | 'underline-thin';
export type CursorBlinking = 'blink' | 'smooth' | 'phase' | 'expand' | 'solid';
export type CursorSmoothCaretAnimation = 'off' | 'explicit' | 'on';
export type CursorSurroundingLinesStyle = 'default' | 'all';
export type WordWrapMode = 'off' | 'on' | 'wordWrapColumn' | 'bounded';
export type WrappingIndent = 'none' | 'same' | 'indent' | 'deepIndent';
export type WrappingStrategy = 'simple' | 'advanced';
export type WordBreakMode = 'normal' | 'keepAll';
export type ScrollbarVisibility = 'auto' | 'visible' | 'hidden';
export type MinimapSide = 'right' | 'left';
export type MinimapSize = 'proportional' | 'fill' | 'fit';
export type MinimapSlider = 'always' | 'mouseover';
export type MinimapAutohide = 'none' | 'mouseover' | 'scroll';
export type BracketGuideMode = boolean | 'active';
export type IndentGuideHighlight = boolean | 'always';
export type MatchBracketsMode = 'never' | 'near' | 'always';
export type OccurrencesHighlightMode = 'off' | 'singleFile' | 'multiFile';
export type DefaultColorDecorators = 'auto' | 'always' | 'never';
export type ColorDecoratorsActivatedOn = 'clickAndHover' | 'click' | 'hover';
export type MultiCursorModifier = 'alt' | 'ctrlCmd';
export type MultiCursorPaste = 'spread' | 'full';
export type AccessibilitySupport = 'auto' | 'off' | 'on';
export type AutoClosingStrategy = 'always' | 'languageDefined' | 'beforeWhitespace' | 'never';
export type AutoClosingEditStrategy = 'always' | 'auto' | 'never';
export type AutoSurroundStrategy = 'languageDefined' | 'quotes' | 'brackets' | 'never';
export type AutoIndentStrategy = 'none' | 'keep' | 'brackets' | 'advanced' | 'full';
export type TabCompletion = 'on' | 'off' | 'onlySnippets';
export type SnippetSuggestions = 'top' | 'bottom' | 'inline' | 'none';
export type AcceptSuggestionOnEnter = 'on' | 'smart' | 'off';
export type WordBasedSuggestions = 'off' | 'currentDocument' | 'matchingDocuments' | 'allDocuments';
export type SuggestSelection = 'first' | 'recentlyUsed' | 'recentlyUsedByPrefix';
export type QuickSuggestionsValue = boolean | 'on' | 'inline' | 'off' | 'offWhenInlineCompletions';
export type LightbulbMode = 'off' | 'onCode' | 'on';
export type InlayHintsMode = 'on' | 'off' | 'offUnlessPressed' | 'onUnlessPressed';
export type HoverEnabledMode = 'on' | 'off' | 'onKeyboardModifier';
export type SeedSearchStringFromSelection = 'never' | 'always' | 'selection';
export type AutoFindInSelection = 'never' | 'always' | 'multiline';
export type UnusualLineTerminators = 'auto' | 'off' | 'prompt';
export type SuggestSelectionMode = 'always' | 'never' | 'whenTriggerCharacter' | 'whenQuickSuggestion';
export type SuggestPreviewMode = 'prefix' | 'subword' | 'subwordSmart';
export type SuggestInsertMode = 'insert' | 'replace';
export type UnicodeHighlightOption = boolean | 'inUntrustedWorkspace';

export type SuggestVisibilityOption =
  | 'showMethods'
  | 'showFunctions'
  | 'showConstructors'
  | 'showDeprecated'
  | 'matchOnWordStartOnly'
  | 'showFields'
  | 'showVariables'
  | 'showClasses'
  | 'showStructs'
  | 'showInterfaces'
  | 'showModules'
  | 'showProperties'
  | 'showEvents'
  | 'showOperators'
  | 'showUnits'
  | 'showValues'
  | 'showConstants'
  | 'showEnums'
  | 'showEnumMembers'
  | 'showKeywords'
  | 'showWords'
  | 'showColors'
  | 'showFiles'
  | 'showReferences'
  | 'showFolders'
  | 'showTypeParameters'
  | 'showIssues'
  | 'showUsers'
  | 'showSnippets';

export interface EditorScrollbarOptions {
  vertical: ScrollbarVisibility;
  horizontal: ScrollbarVisibility;
  verticalScrollbarSize: number;
  horizontalScrollbarSize: number;
  verticalSliderSize: number;
  horizontalSliderSize: number;
  useShadows: boolean;
  alwaysConsumeMouseWheel: boolean;
  scrollByPage: boolean;
  ignoreHorizontalScrollbarInContentHeight: boolean;
}

export interface EditorMinimapOptions {
  enabled: boolean;
  autohide: MinimapAutohide;
  side: MinimapSide;
  size: MinimapSize;
  showSlider: MinimapSlider;
  renderCharacters: boolean;
  maxColumn: number;
  scale: number;
  showRegionSectionHeaders: boolean;
  showMarkSectionHeaders: boolean;
  markSectionHeaderRegex: string;
  sectionHeaderFontSize: number;
  sectionHeaderLetterSpacing: number;
}

export interface EditorStickyScrollOptions {
  enabled: boolean;
  maxLineCount: number;
  defaultModel: 'outlineModel' | 'foldingProviderModel' | 'indentationModel';
  scrollWithEditor: boolean;
}

export interface EditorPaddingOptions {
  top: number;
  bottom: number;
}

export interface EditorGuidesOptions {
  indentation: boolean;
  bracketPairs: BracketGuideMode;
  bracketPairsHorizontal: BracketGuideMode;
  highlightActiveBracketPair: boolean;
  highlightActiveIndentation: IndentGuideHighlight;
}

export interface EditorBracketPairColorizationOptions {
  enabled: boolean;
  independentColorPoolPerBracketType: boolean;
}

export interface EditorSuggestOptions {
  insertMode: SuggestInsertMode;
  filterGraceful: boolean;
  snippetsPreventQuickSuggestions: boolean;
  localityBonus: boolean;
  shareSuggestSelections: boolean;
  selectionMode: SuggestSelectionMode;
  showIcons: boolean;
  showStatusBar: boolean;
  preview: boolean;
  previewMode: SuggestPreviewMode;
  showInlineDetails: boolean;
}

export type EditorSuggestVisibility = Record<SuggestVisibilityOption, boolean>;
export type FullEditorSuggestOptions = EditorSuggestOptions & EditorSuggestVisibility;

export interface EditorParameterHintsOptions {
  enabled: boolean;
  cycle: boolean;
}

export interface EditorLightbulbOptions {
  enabled: LightbulbMode;
}

export interface EditorInlayHintsOptions {
  enabled: InlayHintsMode;
  fontSize: number;
  fontFamily: string;
  padding: boolean;
  maximumLength: number;
}

export interface EditorHoverOptions {
  enabled: HoverEnabledMode;
  delay: number;
  sticky: boolean;
  hidingDelay: number;
  above: boolean;
  showLongLineWarning: boolean;
}

export interface EditorFindOptions {
  cursorMoveOnType: boolean;
  findOnType: boolean;
  seedSearchStringFromSelection: SeedSearchStringFromSelection;
  autoFindInSelection: AutoFindInSelection;
  addExtraSpaceOnTop: boolean;
  loop: boolean;
  closeOnResult: boolean;
}

export interface EditorQuickSuggestionsOptions {
  other: QuickSuggestionsValue;
  comments: QuickSuggestionsValue;
  strings: QuickSuggestionsValue;
}

export interface EditorUnicodeHighlightOptions {
  nonBasicASCII: UnicodeHighlightOption;
  invisibleCharacters: boolean;
  ambiguousCharacters: boolean;
  includeComments: UnicodeHighlightOption;
  includeStrings: UnicodeHighlightOption;
  allowedCharacters: Record<string, true>;
  allowedLocales: Record<string, true>;
}

export interface EditorOptions {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  fontLigatures: FontLigaturesSetting;
  fontVariations: FontLigaturesSetting;
  letterSpacing: number;
  lineHeight: number;
  tabSize: number;
  insertSpaces: boolean;
  useTabStops: boolean;
  stickyTabStops: boolean;

  lineNumbers: LineNumbersMode;
  lineNumbersMinChars: number;
  glyphMargin: boolean;
  folding: boolean;
  showFoldingControls: ShowFoldingControls;
  foldingHighlight: boolean;
  foldingImportsByDefault: boolean;
  unfoldOnClickAfterEndOfLine: boolean;
  foldingStrategy: FoldingStrategy;
  foldingMaximumRegions: number;
  showUnused: boolean;
  showDeprecated: boolean;

  renderLineHighlight: RenderLineHighlight;
  renderLineHighlightOnlyWhenFocus: boolean;
  renderWhitespace: RenderWhitespace;
  renderControlCharacters: boolean;
  renderFinalNewline: RenderFinalNewline;

  cursorStyle: CursorStyle;
  cursorWidth: number;
  cursorBlinking: CursorBlinking;
  cursorSmoothCaretAnimation: CursorSmoothCaretAnimation;
  cursorSurroundingLines: number;
  cursorSurroundingLinesStyle: CursorSurroundingLinesStyle;

  mouseWheelZoom: boolean;
  mouseWheelScrollSensitivity: number;
  fastScrollSensitivity: number;
  smoothScrolling: boolean;
  scrollBeyondLastLine: boolean;
  scrollBeyondLastColumn: number;
  scrollbar: EditorScrollbarOptions;
  minimap: EditorMinimapOptions;
  stickyScroll: EditorStickyScrollOptions;
  padding: EditorPaddingOptions;
  overviewRulerBorder: boolean;
  hideCursorInOverviewRuler: boolean;
  overviewRulerLanes: number;

  wordWrap: WordWrapMode;
  wordWrapColumn: number;
  wrappingIndent: WrappingIndent;
  wrappingStrategy: WrappingStrategy;
  wordBreak: WordBreakMode;
  stopRenderingLineAfter: number;
  largeFileOptimizations: boolean;
  maxTokenizationLineLength: number;
  wordSeparators: string;
  unusualLineTerminators: UnusualLineTerminators;
  rulers: Array<number | { column: number; color?: string }>;

  guides: EditorGuidesOptions;
  bracketPairColorization: EditorBracketPairColorizationOptions;
  matchBrackets: MatchBracketsMode;
  selectionHighlight: boolean;
  selectionHighlightMultiline: boolean;
  occurrencesHighlight: OccurrencesHighlightMode;

  codeLens: boolean;
  colorDecorators: boolean;
  defaultColorDecorators: DefaultColorDecorators;
  colorDecoratorsActivatedOn: ColorDecoratorsActivatedOn;
  colorDecoratorsLimit: number;
  links: boolean;
  contextmenu: boolean;
  roundedSelection: boolean;
  columnSelection: boolean;
  multiCursorModifier: MultiCursorModifier;
  multiCursorMergeOverlapping: boolean;
  multiCursorPaste: MultiCursorPaste;
  multiCursorLimit: number;
  accessibilitySupport: AccessibilitySupport;
  accessibilityPageSize: number;
  dragAndDrop: boolean;
  emptySelectionClipboard: boolean;
  selectionClipboard: boolean;
  copyWithSyntaxHighlighting: boolean;

  autoClosingBrackets: AutoClosingStrategy;
  autoClosingQuotes: AutoClosingStrategy;
  autoClosingComments: AutoClosingStrategy;
  autoClosingOvertype: AutoClosingEditStrategy;
  autoClosingDelete: AutoClosingEditStrategy;
  autoSurround: AutoSurroundStrategy;
  autoIndent: AutoIndentStrategy;
  autoIndentOnPaste: boolean;
  formatOnType: boolean;
  formatOnPaste: boolean;
  trimAutoWhitespace: boolean;
  linkedEditing: boolean;
  renameOnType: boolean;

  tabCompletion: TabCompletion;
  snippetSuggestions: SnippetSuggestions;
  suggestOnTriggerCharacters: boolean;
  acceptSuggestionOnEnter: AcceptSuggestionOnEnter;
  acceptSuggestionOnCommitCharacter: boolean;
  wordBasedSuggestions: WordBasedSuggestions;
  quickSuggestions: boolean | EditorQuickSuggestionsOptions;
  quickSuggestionsDelay: number;
  suggestSelection: SuggestSelection;
  suggestFontSize: number;
  suggestLineHeight: number;
  suggest: FullEditorSuggestOptions;
  parameterHints: EditorParameterHintsOptions;
  lightbulb: EditorLightbulbOptions;
  inlayHints: EditorInlayHintsOptions;
  hover: EditorHoverOptions;
  find: EditorFindOptions;
  unicodeHighlight: EditorUnicodeHighlightOptions;
}
