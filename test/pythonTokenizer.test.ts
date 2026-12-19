import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  initialPythonState,
  tokenizePythonLine,
  type PythonTokenizerState,
} from '../src/core/pythonTokenizer';

interface SimpleToken {
  text: string;
  type: string;
}

function tokenizeLines(text: string): { lines: SimpleToken[][]; state: PythonTokenizerState } {
  let state = initialPythonState();
  const lines = text.split('\n').map((line) => {
    const result = tokenizePythonLine(line, state);
    state = result.state;
    return result.tokens.map((token) => ({
      text: line.slice(token.start, token.start + token.length),
      type: token.type,
    }));
  });
  return { lines, state };
}

test('Python tokenizer reproduces the screenshot code categories', () => {
  const code = [
    'from string import ascii_lowercase',
    '',
    'alph = ascii_lowercase',
    'def cipher(k, word):',
    '    k = k * len(word)',
    '    while len(k) != len(word):',
    '        k = k[:-1]',
    "    res = ''",
    '    for i in range(len(word)):',
    '        res += alph[(alph.index(word[i]) + alph.index(k[i])) % 26]',
    '    return res',
    "print(cipher(input('ключ: '), input('слово: ')))",
  ].join('\n');
  const { lines } = tokenizeLines(code);

  assert.deepEqual(lines[0], [
    { text: 'from', type: 'keyword.control.import' },
    { text: 'string', type: 'namespace' },
    { text: 'import', type: 'keyword.control.import' },
    { text: 'ascii_lowercase', type: 'identifier' },
  ]);
  assert.deepEqual(lines[2], [
    { text: 'alph', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: 'ascii_lowercase', type: 'identifier' },
  ]);
  assert.deepEqual(lines[3], [
    { text: 'def', type: 'keyword.function' },
    { text: 'cipher', type: 'function' },
    { text: '(', type: 'delimiter' },
    { text: 'k', type: 'variable.parameter' },
    { text: ',', type: 'delimiter' },
    { text: 'word', type: 'variable.parameter' },
    { text: ')', type: 'delimiter' },
    { text: ':', type: 'delimiter' },
  ]);
  assert.deepEqual(lines[4], [
    { text: 'k', type: 'variable.parameter' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: 'k', type: 'variable.parameter' },
    { text: '*', type: 'keyword.operator.arithmetic' },
    { text: 'len', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: 'word', type: 'variable.parameter' },
    { text: ')', type: 'delimiter' },
  ]);
  assert.deepEqual(lines[5], [
    { text: 'while', type: 'keyword.control' },
    { text: 'len', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: 'k', type: 'variable.parameter' },
    { text: ')', type: 'delimiter' },
    { text: '!=', type: 'keyword.operator.comparison' },
    { text: 'len', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: 'word', type: 'variable.parameter' },
    { text: ')', type: 'delimiter' },
    { text: ':', type: 'delimiter' },
  ]);
  assert.deepEqual(lines[6], [
    { text: 'k', type: 'variable.parameter' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: 'k', type: 'variable.parameter' },
    { text: '[', type: 'delimiter' },
    { text: ':', type: 'delimiter' },
    { text: '-', type: 'number' },
    { text: '1', type: 'number' },
    { text: ']', type: 'delimiter' },
  ]);
  assert.deepEqual(lines[7], [
    { text: 'res', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: "''", type: 'string' },
  ]);
  assert.deepEqual(lines[8], [
    { text: 'for', type: 'keyword.control' },
    { text: 'i', type: 'identifier' },
    { text: 'in', type: 'keyword.operator.logical' },
    { text: 'range', type: 'type.identifier' },
    { text: '(', type: 'delimiter' },
    { text: 'len', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: 'word', type: 'variable.parameter' },
    { text: ')', type: 'delimiter' },
    { text: ')', type: 'delimiter' },
    { text: ':', type: 'delimiter' },
  ]);
  const line10 = lines[9]!;
  assert.equal(line10.find((token) => token.text === '.')?.type, 'delimiter');
  assert.equal(line10.filter((token) => token.text === 'index').every((token) => token.type === 'function'), true);
  assert.equal(line10.find((token) => token.text === '+=')?.type, 'keyword.operator.assignment');
  assert.equal(line10.find((token) => token.text === '+')?.type, 'keyword.operator.arithmetic');
  assert.equal(line10.find((token) => token.text === '%')?.type, 'keyword.operator.arithmetic');
  assert.equal(line10.find((token) => token.text === '26')?.type, 'number');
  assert.deepEqual(lines[10], [
    { text: 'return', type: 'keyword.control' },
    { text: 'res', type: 'identifier' },
  ]);
  assert.deepEqual(lines[11], [
    { text: 'print', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: 'cipher', type: 'function' },
    { text: '(', type: 'delimiter' },
    { text: 'input', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: "'ключ: '", type: 'string' },
    { text: ')', type: 'delimiter' },
    { text: ',', type: 'delimiter' },
    { text: 'input', type: 'predefined.function' },
    { text: '(', type: 'delimiter' },
    { text: "'слово: '", type: 'string' },
    { text: ')', type: 'delimiter' },
    { text: ')', type: 'delimiter' },
    { text: ')', type: 'delimiter' },
  ]);
});

test('Python tokenizer handles strings, escapes, comments, numbers and Unicode identifiers', () => {
  const { lines } = tokenizeLines([
    '# comment',
    'x = "a\\n\\u1234" # trailing',
    "raw = r'\\n'",
    'hex = 0xFF + 1.5e-3j',
    'переменная = 42',
  ].join('\n'));

  assert.deepEqual(lines[0], [{ text: '# comment', type: 'comment' }]);
  assert.deepEqual(lines[1], [
    { text: 'x', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: '"a', type: 'string' },
    { text: '\\n', type: 'string.escape' },
    { text: '\\u1234', type: 'string.escape' },
    { text: '"', type: 'string' },
    { text: '# trailing', type: 'comment' },
  ]);
  assert.deepEqual(lines[2], [
    { text: 'raw', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: "r'\\n'", type: 'string' },
  ]);
  assert.deepEqual(lines[3], [
    { text: 'hex', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: '0xFF', type: 'number.hex' },
    { text: '+', type: 'keyword.operator.arithmetic' },
    { text: '1.5e-3j', type: 'number.float' },
  ]);
  assert.deepEqual(lines[4], [
    { text: 'переменная', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: '42', type: 'number' },
  ]);
});

test('Python tokenizer keeps triple-quoted string state across lines', () => {
  const { lines, state } = tokenizeLines(['text = """line 1', 'line 2', '""" + suffix'].join('\n'));
  assert.deepEqual(lines[0], [
    { text: 'text', type: 'identifier' },
    { text: '=', type: 'keyword.operator.assignment' },
    { text: '"""line 1', type: 'string' },
  ]);
  assert.deepEqual(lines[1], [{ text: 'line 2', type: 'string' }]);
  assert.deepEqual(lines[2], [
    { text: '"""', type: 'string' },
    { text: '+', type: 'keyword.operator.arithmetic' },
    { text: 'suffix', type: 'identifier' },
  ]);
  assert.equal(state.tripleQuote, null);
});

test('Python tokenizer tracks multiline def parameters and annotations', () => {
  const { lines } = tokenizeLines([
    'def f(',
    '    a,',
    '    b=1,',
    '    *args,',
    '    c: int = 2,',
    '    **kwargs',
    ') -> str:',
    '    return a + b + args + c + kwargs',
  ].join('\n'));

  assert.equal(lines[0]!.find((token) => token.text === 'f')?.type, 'function');
  assert.equal(lines[1]!.find((token) => token.text === 'a')?.type, 'variable.parameter');
  assert.equal(lines[2]!.find((token) => token.text === 'b')?.type, 'variable.parameter');
  assert.equal(lines[2]!.find((token) => token.text === '1')?.type, 'number');
  assert.equal(lines[3]!.find((token) => token.text === 'args')?.type, 'variable.parameter');
  assert.equal(lines[4]!.find((token) => token.text === 'c')?.type, 'variable.parameter');
  assert.equal(lines[4]!.find((token) => token.text === 'int')?.type, 'type.identifier');
  assert.equal(lines[4]!.find((token) => token.text === '2')?.type, 'number');
  assert.equal(lines[5]!.find((token) => token.text === 'kwargs')?.type, 'variable.parameter');
  assert.equal(lines[6]!.find((token) => token.text === 'str')?.type, 'type.identifier');
  const finalLine = lines[7]!;
  assert.equal(finalLine.find((token) => token.text === 'return')?.type, 'keyword.control');
  for (const name of ['a', 'b', 'args', 'c', 'kwargs']) {
    assert.equal(finalLine.find((token) => token.text === name)?.type, 'variable.parameter');
  }
});

test('Python tokenizer distinguishes classes, imports, attributes, builtins and unary literals', () => {
  const { lines } = tokenizeLines([
    'import os.path as module_alias',
    'from pkg import name as alias',
    'class Thing:',
    '    kind = "x"',
    'value = Thing().missing_field',
    'call = obj.method(True, None)',
    'nums = [-1, a - 1, +2]',
  ].join('\n'));

  assert.deepEqual(lines[0], [
    { text: 'import', type: 'keyword.control.import' },
    { text: 'os', type: 'namespace' },
    { text: '.', type: 'delimiter' },
    { text: 'path', type: 'namespace' },
    { text: 'as', type: 'keyword.control' },
    { text: 'module_alias', type: 'identifier' },
  ]);
  assert.deepEqual(lines[1], [
    { text: 'from', type: 'keyword.control.import' },
    { text: 'pkg', type: 'namespace' },
    { text: 'import', type: 'keyword.control.import' },
    { text: 'name', type: 'identifier' },
    { text: 'as', type: 'keyword.control' },
    { text: 'alias', type: 'identifier' },
  ]);
  assert.equal(lines[2]!.find((token) => token.text === 'class')?.type, 'keyword.class');
  assert.equal(lines[2]!.find((token) => token.text === 'Thing')?.type, 'type.identifier');
  assert.equal(lines[3]!.find((token) => token.text === 'kind')?.type, 'identifier');
  assert.equal(lines[4]!.find((token) => token.text === 'Thing')?.type, 'type.identifier');
  assert.equal(lines[4]!.find((token) => token.text === 'missing_field')?.type, 'property');
  assert.equal(lines[5]!.find((token) => token.text === 'call')?.type, 'identifier');
  assert.equal(lines[5]!.find((token) => token.text === 'method')?.type, 'function');
  assert.equal(lines[5]!.find((token) => token.text === 'True')?.type, 'constant.language');
  assert.equal(lines[5]!.find((token) => token.text === 'None')?.type, 'constant.language');
  const nums = lines[6]!;
  assert.equal(nums.find((token) => token.text === '-')?.type, 'number');
  assert.equal(nums.filter((token) => token.text === '-')[1]?.type, 'keyword.operator.arithmetic');
  assert.equal(nums.find((token) => token.text === '+')?.type, 'number');
});

test('Python tokenizer state cloning does not mutate the input state', () => {
  const initial = initialPythonState();
  const first = tokenizePythonLine('def f(a):', initial);
  assert.equal(initial.symbols.size, 0);
  assert.equal(first.state.symbols.get('f'), 'function');
  assert.equal(first.state.symbols.get('a'), 'parameter');
  const clone = first.state.clone();
  assert.equal(clone.equals(first.state), true);
  const second = tokenizePythonLine('    return a', clone);
  assert.equal(clone.equals(first.state), true);
  assert.equal(second.state.symbols.get('f'), 'function');
  assert.equal(second.state.symbols.get('a'), 'parameter');
});
