import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildEditorTheme,
  buildMonacoTokenRules,
  mergeResolvedThemes,
  normalizeThemeColor,
  normalizeThemeFile,
  parseJsonc,
  resolveColorCustomizations,
  resolveSemanticTokenCustomizations,
} from '../src/core/theme';

test('parseJsonc accepts comments, trailing commas, BOM and comment-like strings', () => {
  const text = `\uFEFF{
    // line comment
    "url": "https://example.com/* not a comment */",
    /* block comment */
    "list": [1, 2,],
    "template": "closing } ] , stays in string",
  }`;
  assert.deepEqual(parseJsonc(text), {
    url: 'https://example.com/* not a comment */',
    list: [1, 2],
    template: 'closing } ] , stays in string',
  });
  assert.equal(parseJsonc('{ trailing: true'), undefined);
});

test('normalizeThemeColor converts hex, rgb/rgba and transparent into Monaco colors', () => {
  assert.equal(normalizeThemeColor('#abc'), '#AABBCC');
  assert.equal(normalizeThemeColor('#abcd'), '#AABBCCDD');
  assert.equal(normalizeThemeColor('#aabbccff'), '#AABBCC');
  assert.equal(normalizeThemeColor('#aabbcc80'), '#AABBCC80');
  assert.equal(normalizeThemeColor('rgb(255, 0, 128)'), '#FF0080');
  assert.equal(normalizeThemeColor('rgba(1, 2, 3, 0.5)'), '#01020380');
  assert.equal(normalizeThemeColor('rgb(100% 0% 0% / 50%)'), '#FF000080');
  assert.equal(normalizeThemeColor('transparent'), '#00000000');
  assert.equal(normalizeThemeColor('red'), undefined);
  assert.equal(normalizeThemeColor('#12'), undefined);
  assert.equal(normalizeThemeColor(123), undefined);
});

test('normalizeThemeFile reads metadata, colors, inline tokenColors and tokenColors references', () => {
  const inline = normalizeThemeFile({
    name: ' Base Theme ',
    include: './base.json',
    colors: {
      'editor.background': '#12345688',
      'editor.foreground': '#abcdef',
      'editor.invalid': 'not-a-color',
    },
    tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff0000' } }],
  });
  assert.deepEqual(inline, {
    name: 'Base Theme',
    include: './base.json',
    colors: { 'editor.background': '#12345688', 'editor.foreground': '#ABCDEF' },
    tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff0000' } }],
  });

  const referenced = normalizeThemeFile({ tokenColors: './syntax.json' });
  assert.deepEqual(referenced, {
    colors: {},
    tokenColors: [],
    tokenColorsReference: './syntax.json',
  });
  assert.equal(normalizeThemeFile('not a theme'), undefined);
});

test('mergeResolvedThemes applies child colors and appends token rules in cascade order', () => {
  const base = {
    name: 'Base',
    colors: { 'editor.background': '#111111', 'editor.foreground': '#222222' },
    tokenColors: [{ scope: 'comment', settings: { foreground: '#333333' } }],
    semanticTokenColors: { namespace: '#111111', variable: '#222222' },
  };
  const merged = mergeResolvedThemes(base, {
    name: undefined,
    colors: { 'editor.foreground': '#444444' },
    tokenColors: [{ scope: 'string', settings: { foreground: '#555555' } }],
    semanticTokenColors: { property: '#333333', variable: '#444444' },
  });
  assert.equal(merged.name, 'Base');
  assert.deepEqual(merged.colors, {
    'editor.background': '#111111',
    'editor.foreground': '#444444',
  });
  assert.deepEqual(merged.tokenColors, [
    { scope: 'comment', settings: { foreground: '#333333' } },
    { scope: 'string', settings: { foreground: '#555555' } },
  ]);
  assert.deepEqual(merged.semanticTokenColors, {
    namespace: '#111111',
    variable: '#444444',
    property: '#333333',
  });

  const renamed = mergeResolvedThemes(merged, {
    name: 'Child',
    colors: {},
    tokenColors: [],
  });
  assert.equal(renamed.name, 'Child');
  assert.deepEqual(renamed.semanticTokenColors, merged.semanticTokenColors);
});

test('normalizeThemeFile preserves theme semanticTokenColors', () => {
  const inline = normalizeThemeFile({
    semanticTokenColors: {
      namespace: '#abc',
      property: { foreground: '#ddeeff', bold: true },
    },
  });
  assert.deepEqual(inline, {
    colors: {},
    tokenColors: [],
    semanticTokenColors: {
      namespace: '#abc',
      property: { foreground: '#ddeeff', bold: true },
    },
  });
});

test('resolveColorCustomizations merges global and active-theme scoped colors', () => {
  const resolved = resolveColorCustomizations(
    {
      'editor.background': '#101010',
      'editor.invalid': 'red',
      '[Bearded Theme Monokai Black]': {
        'editor.background': '#202020',
        'editorLineNumber.foreground': '#303030',
      },
      '[Other Theme]': { 'editor.background': '#999999' },
      '[Bearded Theme Monokai Black][Other Theme]': {
        'editorCursor.foreground': '#404040',
      },
    },
    ['bearded theme monokai black'],
  );
  assert.deepEqual(resolved, {
    'editor.background': '#202020',
    'editorLineNumber.foreground': '#303030',
    'editorCursor.foreground': '#404040',
  });
});

test('buildEditorTheme maps theme colors, customizations and TextMate token rules to Monaco', () => {
  const theme = buildEditorTheme({
    kind: 'dark',
    name: 'Test Theme',
    themeColors: {
      'editor.background': '#111111',
      'editor.foreground': '#eeeeee',
      'editorLineNumber.activeForeground': '#aaaaaa',
      'editorIndentGuide.background1': '#22222280',
      'editor.selectionBackground': '#333333',
    },
    tokenColors: [
      { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#808080', fontStyle: 'italic' } },
      { scope: 'comment.line', settings: { foreground: '#909090' } },
      { scope: 'keyword', settings: { foreground: '#ff00aa', fontStyle: 'bold' } },
      { scope: 'keyword.control', settings: { foreground: '#00ffaa' } },
      { scope: 'string', settings: { foreground: '#aabbcc' } },
      { scope: 'constant.numeric', settings: { foreground: '#123456' } },
      { scope: 'meta.object-literal.key', settings: { foreground: '#654321' } },
      { scope: 'punctuation', settings: { foreground: '#777777' } },
      { scope: 'source.js keyword', settings: { foreground: '#ffffff' } },
    ],
    themeNames: ['Test Theme'],
    colorCustomizations: { 'editor.foreground': '#fafafa' },
  });

  assert.equal(theme.kind, 'dark');
  assert.equal(theme.name, 'Test Theme');
  assert.equal(theme.colors['editor.background'], '#111111');
  assert.equal(theme.colors['editor.foreground'], '#FAFAFA');
  assert.equal(theme.colors['editorLineNumber.activeForeground'], '#AAAAAA');
  assert.equal(theme.colors['editorIndentGuide.background1'], '#22222280');
  assert.equal(theme.colors['editorIndentGuide.background'], '#22222280');
  assert.equal(theme.colors['editor.selectionBackground'], '#333333');

  const rule = (token: string) => theme.rules.find((item) => item.token === token);
  assert.deepEqual(rule('keyword'), { token: 'keyword', foreground: '#FF00AA', fontStyle: 'bold' });
  assert.deepEqual(rule('keyword.control'), {
    token: 'keyword.control',
    foreground: '#00FFAA',
    fontStyle: 'bold',
  });
  // `comment.line` is more specific than `comment`, so it overrides foreground
  // while inheriting the italic style from the generic comment rule.
  assert.deepEqual(rule('comment'), { token: 'comment', foreground: '#909090', fontStyle: 'italic' });
  assert.deepEqual(rule('string'), { token: 'string', foreground: '#AABBCC', fontStyle: '' });
  assert.deepEqual(rule('number'), { token: 'number', foreground: '#123456', fontStyle: '' });
  assert.deepEqual(rule('key'), { token: 'key', foreground: '#654321', fontStyle: '' });
  assert.deepEqual(rule('string.key'), { token: 'string.key', foreground: '#654321', fontStyle: '' });
  assert.deepEqual(rule('delimiter'), { token: 'delimiter', foreground: '#777777', fontStyle: '' });
  // Unmatched categories use the resolved editor foreground instead of the
  // built-in Monaco base theme colors.
  assert.deepEqual(rule('function'), { token: 'function', foreground: '#FAFAFA', fontStyle: '' });
  // Descendant selectors are ignored without breaking other rules.
  assert.equal(theme.rules.some((item) => item.foreground === '#FFFFFF'), false);
});

test('buildEditorTheme can keep Monaco base token rules when a theme file is unresolved', () => {
  const theme = buildEditorTheme({
    kind: 'light',
    name: 'Unresolved',
    themeColors: { 'editor.background': '#ffffff' },
    tokenColors: [{ scope: 'keyword', settings: { foreground: '#ff0000' } }],
    includeTokenRules: false,
  });
  assert.deepEqual(theme.rules, []);
  assert.equal(theme.colors['editor.background'], '#FFFFFF');
});

test('editor.tokenColorCustomizations overrides theme rules globally and per active theme', () => {
  const theme = buildEditorTheme({
    kind: 'light',
    name: 'My Theme',
    themeColors: { 'editor.foreground': '#111111' },
    tokenColors: [
      { scope: 'comment', settings: { foreground: '#aaaaaa' } },
      { scope: 'keyword', settings: { foreground: '#0000ff' } },
    ],
    themeNames: ['Light Modern', 'My Theme'],
    tokenColorCustomizations: {
      comments: '#ff0000',
      '[My Theme]': {
        comments: { foreground: '#00aa00', fontStyle: 'bold' },
        keywords: '#cc00cc',
        textMateRules: [{ scope: 'string.quoted', settings: { foreground: '#123123', fontStyle: 'italic' } }],
      },
      '[Other Theme]': { comments: '#999999' },
    },
  });
  const rule = (token: string) => theme.rules.find((item) => item.token === token);
  assert.deepEqual(rule('comment'), { token: 'comment', foreground: '#00AA00', fontStyle: 'bold' });
  assert.deepEqual(rule('keyword'), { token: 'keyword', foreground: '#CC00CC', fontStyle: '' });
  assert.deepEqual(rule('string'), { token: 'string', foreground: '#123123', fontStyle: 'italic' });
});

test('buildEditorTheme applies semanticTokenColors and semantic customizations before TextMate fallbacks', () => {
  const theme = buildEditorTheme({
    kind: 'dark',
    name: 'Semantic Theme',
    themeColors: { 'editor.foreground': '#EEEEEE' },
    tokenColors: [
      { scope: 'entity.name.namespace', settings: { foreground: '#101010' } },
      { scope: 'variable.other.property', settings: { foreground: '#202020' } },
      { scope: 'variable.parameter', settings: { foreground: '#303030' } },
      { scope: 'variable.other.readwrite', settings: { foreground: '#404040' } },
      { scope: 'support.function', settings: { foreground: '#505050' } },
      { scope: 'string', settings: { foreground: '#606060' } },
    ],
    semanticTokenColors: {
      namespace: '#AA0000',
      property: { foreground: '#BB0000', fontStyle: 'bold' },
      parameter: '#CC0000',
      variable: '#DD0000',
      'variable:javascript': '#EEEEEE',
      'property.readonly': '#FF0000',
      'function.defaultLibrary': '#070707',
    },
    semanticTokenColorCustomizations: {
      rules: { namespace: '#00AA00' },
      '[Semantic Theme]': {
        rules: { property: { foreground: '#123456', fontStyle: 'italic' } },
      },
      '[Other Theme]': { rules: { namespace: '#999999' } },
    },
    languageId: 'python',
    themeNames: ['Semantic Theme'],
  });

  const rule = (token: string) => theme.rules.find((item) => item.token === token);
  assert.deepEqual(rule('namespace'), { token: 'namespace', foreground: '#00AA00', fontStyle: '' });
  assert.deepEqual(rule('property'), { token: 'property', foreground: '#123456', fontStyle: 'italic' });
  assert.deepEqual(rule('variable.parameter'), {
    token: 'variable.parameter',
    foreground: '#CC0000',
    fontStyle: '',
  });
  assert.deepEqual(rule('identifier'), { token: 'identifier', foreground: '#DD0000', fontStyle: '' });
  assert.deepEqual(rule('predefined.function'), {
    token: 'predefined.function',
    foreground: '#070707',
    fontStyle: '',
  });
  assert.deepEqual(rule('string'), { token: 'string', foreground: '#606060', fontStyle: '' });
});

test('semantic token selectors respect document language and modifier qualifiers', () => {
  const theme = buildEditorTheme({
    kind: 'dark',
    name: 'Qualified',
    themeColors: {},
    tokenColors: [
      { scope: 'entity.name.namespace', settings: { foreground: '#010101' } },
      { scope: 'variable.other.property', settings: { foreground: '#020202' } },
    ],
    semanticTokenColors: {
      'namespace:javascript': '#111111',
      'namespace:python': '#222222',
      property: '#333333',
      'property.readonly': '#444444',
    },
    languageId: 'python',
  });
  const rule = (token: string) => theme.rules.find((item) => item.token === token);
  assert.equal(rule('namespace')?.foreground, '#222222');
  // A selector with modifiers must not override a token that has none.
  assert.equal(rule('property')?.foreground, '#333333');
});

test('resolveSemanticTokenCustomizations merges global and active-theme rules only', () => {
  const resolved = resolveSemanticTokenCustomizations(
    {
      rules: { namespace: '#111111' },
      '[Semantic Theme]': { rules: { property: '#222222' } },
      '[Other Theme]': { rules: { namespace: '#333333' } },
    },
    ['Semantic Theme'],
  );
  assert.deepEqual(resolved, { namespace: '#111111', property: '#222222' });
});

test('buildMonacoTokenRules falls back to the given default foreground', () => {
  const rules = buildMonacoTokenRules([], '#ABCDEF');
  assert.ok(rules.length > 0);
  const keyword = rules.find((rule) => rule.token === 'keyword');
  assert.deepEqual(keyword, { token: 'keyword', foreground: '#ABCDEF', fontStyle: '' });
});
