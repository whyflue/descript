import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KNOWN_MONACO_LANGUAGES, resolveMonacoLanguage } from '../src/core/languages';

test('VS Code language ids are mapped to Monaco language ids', () => {
  assert.equal(resolveMonacoLanguage('typescript'), 'typescript');
  assert.equal(resolveMonacoLanguage('typescriptreact'), 'typescript');
  assert.equal(resolveMonacoLanguage('javascriptreact'), 'javascript');
  assert.equal(resolveMonacoLanguage('jsonc'), 'json');
  assert.equal(resolveMonacoLanguage('shellscript'), 'shell');
  assert.equal(resolveMonacoLanguage('c'), 'cpp');
  assert.equal(resolveMonacoLanguage('csharp'), 'csharp');
  assert.equal(resolveMonacoLanguage('vue'), 'html');
  assert.equal(resolveMonacoLanguage('toml'), 'ini');
  assert.equal(resolveMonacoLanguage('TOML'), 'ini');
});

test('unknown languages fall back to plaintext unless the registered language exists', () => {
  assert.equal(resolveMonacoLanguage('some-custom-language'), 'plaintext');
  assert.equal(resolveMonacoLanguage(''), 'plaintext');
  assert.equal(resolveMonacoLanguage('foo', new Set(['foo'])), 'foo');
  assert.equal(resolveMonacoLanguage('typescript', new Set(['typescript'])), 'typescript');
  assert.equal(resolveMonacoLanguage('typescript', new Set(['plaintext'])), 'plaintext');
  assert.equal(resolveMonacoLanguage('typescriptreact', new Set(['plaintext'])), 'plaintext');
  assert.ok(KNOWN_MONACO_LANGUAGES.has('typescript'));
  assert.ok(KNOWN_MONACO_LANGUAGES.has('markdown'));
});
