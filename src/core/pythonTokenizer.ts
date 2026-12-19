/**
 * Standalone Python tokenizer for Monaco.
 *
 * Monaco's bundled Python Monarch grammar is intentionally shallow: it emits
 * generic `keyword` / `identifier` tokens and cannot reproduce the scopes that
 * VS Code's Python language extension contributes. This lexer keeps lexical
 * state across lines (triple-quoted strings, def parameter lists, imports) and
 * emits more specific Monaco token names that `src/core/theme.ts` maps through
 * the active theme's TextMate and semantic token colors.
 */

export type PythonSymbolKind = 'variable' | 'parameter' | 'function' | 'type' | 'namespace';

type ImportMode = 'none' | 'fromModule' | 'importTargets' | 'plainImport';

export interface PythonToken {
  start: number;
  length: number;
  type: string;
}

export interface PythonTokenizeResult {
  state: PythonTokenizerState;
  tokens: PythonToken[];
}

export class PythonTokenizerState {
  tripleQuote: string | null = null;
  symbols = new Map<string, PythonSymbolKind>();
  pendingDefName = false;
  awaitDefParen = false;
  pendingClassName = false;
  inDefParams = false;
  defParamsDepth = 0;
  paramExpect = false;
  importMode: ImportMode = 'none';
  expectAlias = false;
  forTarget = false;
  logicalLineDepth = 0;

  clone(): PythonTokenizerState {
    const copy = new PythonTokenizerState();
    copy.tripleQuote = this.tripleQuote;
    copy.symbols = new Map(this.symbols);
    copy.pendingDefName = this.pendingDefName;
    copy.awaitDefParen = this.awaitDefParen;
    copy.pendingClassName = this.pendingClassName;
    copy.inDefParams = this.inDefParams;
    copy.defParamsDepth = this.defParamsDepth;
    copy.paramExpect = this.paramExpect;
    copy.importMode = this.importMode;
    copy.expectAlias = this.expectAlias;
    copy.forTarget = this.forTarget;
    copy.logicalLineDepth = this.logicalLineDepth;
    return copy;
  }

  equals(other: PythonTokenizerState): boolean {
    if (!(other instanceof PythonTokenizerState)) return false;
    if (
      this.tripleQuote !== other.tripleQuote ||
      this.pendingDefName !== other.pendingDefName ||
      this.awaitDefParen !== other.awaitDefParen ||
      this.pendingClassName !== other.pendingClassName ||
      this.inDefParams !== other.inDefParams ||
      this.defParamsDepth !== other.defParamsDepth ||
      this.paramExpect !== other.paramExpect ||
      this.importMode !== other.importMode ||
      this.expectAlias !== other.expectAlias ||
      this.forTarget !== other.forTarget ||
      this.logicalLineDepth !== other.logicalLineDepth ||
      this.symbols.size !== other.symbols.size
    ) {
      return false;
    }
    for (const [name, kind] of this.symbols) {
      if (other.symbols.get(name) !== kind) return false;
    }
    return true;
  }
}

export function initialPythonState(): PythonTokenizerState {
  return new PythonTokenizerState();
}

const KEYWORDS: ReadonlySet<string> = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for',
  'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

const CONSTANT_KEYWORDS: ReadonlySet<string> = new Set(['False', 'None', 'True']);
const LOGICAL_KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not', 'in', 'is']);

const BUILTIN_TYPES: ReadonlySet<string> = new Set([
  'BaseException', 'BlockingIOError', 'BrokenPipeError', 'BufferError', 'BytesWarning',
  'ChildProcessError', 'ConnectionAbortedError', 'ConnectionError', 'ConnectionRefusedError',
  'ConnectionResetError', 'DeprecationWarning', 'EOFError', 'Ellipsis', 'Exception',
  'FileExistsError', 'FileNotFoundError', 'FloatingPointError', 'FutureWarning',
  'GeneratorExit', 'IOError', 'ImportError', 'ImportWarning', 'IndentationError',
  'IndexError', 'InterruptedError', 'IsADirectoryError', 'KeyError', 'KeyboardInterrupt',
  'LookupError', 'MemoryError', 'ModuleNotFoundError', 'NameError', 'NotADirectoryError',
  'NotImplemented', 'NotImplementedError', 'OSError', 'OverflowError',
  'PendingDeprecationWarning', 'PermissionError', 'ProcessLookupError', 'RecursionError',
  'ReferenceError', 'ResourceWarning', 'RuntimeError', 'RuntimeWarning', 'StopAsyncIteration',
  'StopIteration', 'SyntaxError', 'SyntaxWarning', 'SystemError', 'SystemExit', 'TabError',
  'TimeoutError', 'TypeError', 'UnboundLocalError', 'UnicodeDecodeError', 'UnicodeEncodeError',
  'UnicodeError', 'UnicodeTranslateError', 'UnicodeWarning', 'UserWarning', 'ValueError',
  'Warning', 'ZeroDivisionError', 'bool', 'bytearray', 'bytes', 'classmethod', 'complex',
  'dict', 'enumerate', 'filter', 'float', 'frozenset', 'int', 'list', 'map', 'memoryview',
  'object', 'property', 'range', 'reversed', 'set', 'slice', 'staticmethod', 'str',
  'super', 'tuple', 'type', 'zip',
]);

const BUILTIN_FUNCTIONS: ReadonlySet<string> = new Set([
  '__import__', 'abs', 'aiter', 'all', 'anext', 'any', 'ascii', 'bin', 'breakpoint',
  'callable', 'chr', 'compile', 'delattr', 'dir', 'divmod', 'eval', 'exec', 'format',
  'getattr', 'globals', 'hasattr', 'hash', 'help', 'hex', 'id', 'input', 'isinstance',
  'issubclass', 'iter', 'len', 'locals', 'max', 'min', 'next', 'oct', 'open', 'ord',
  'pow', 'print', 'repr', 'round', 'setattr', 'sorted', 'sum', 'vars',
]);

const ASSIGNMENT_OPERATORS: ReadonlySet<string> = new Set([
  '=', '+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '>>=', '<<=', '@=', ':=',
]);
const COMPARISON_OPERATORS: ReadonlySet<string> = new Set(['==', '!=', '<', '>', '<=', '>=']);
const ARITHMETIC_OPERATORS: ReadonlySet<string> = new Set([
  '+', '-', '*', '/', '//', '%', '**', '@', '->',
]);
const LOGICAL_OPERATORS: ReadonlySet<string> = new Set(['&', '|', '^', '~', '<<', '>>']);
const PUNCTUATION: ReadonlySet<string> = new Set([
  '(', ')', '[', ']', '{', '}', ',', ':', ';', '.', '...', '\\',
]);

const OPERATORS: readonly string[] = [
  '>>=', '<<=', '**=', '//=', '...', '->', ':=', '**', '//', '<<', '>>', '<=', '>=',
  '==', '!=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '@=', '+', '-', '*',
  '/', '%', '@', '&', '|', '^', '~', '<', '>', '=', '(', ')', '[', ']', '{', '}',
  ',', ':', ';', '.', '\\',
];

const NUMBER_PATTERN =
  /^(?:0[xX][0-9a-fA-F](?:_?[0-9a-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|(?:(?:\d(?:_?\d)*)?\.\d(?:_?\d)*|\d(?:_?\d)*\.(?:\d(?:_?\d)*)?|\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?[jJ]?)/;
const STRING_START_PATTERN = /^(?:[rRbBuUfF]{1,2})?(?:"""|'''|"|')/;

type RawCategory = 'identifier' | 'keyword' | 'string' | 'number' | 'operator' | 'punctuation' | 'comment';

interface RawToken {
  start: number;
  length: number;
  text: string;
  category: RawCategory;
  fixedType?: string;
}

function findClosingTriple(line: string, from: number, delimiter: string): number {
  let index = line.indexOf(delimiter, from);
  while (index >= 0) {
    let backslashes = 0;
    for (let cursor = index - 1; cursor >= from && line[cursor] === '\\'; cursor -= 1) {
      backslashes += 1;
    }
    if (backslashes % 2 === 0) return index;
    index = line.indexOf(delimiter, index + 1);
  }
  return -1;
}

function pushStringRange(
  tokens: RawToken[],
  start: number,
  end: number,
  raw: boolean,
  line: string,
): void {
  if (start >= end) return;
  if (raw) {
    tokens.push({ start, length: end - start, text: line.slice(start, end), category: 'string', fixedType: 'string' });
    return;
  }
  let segmentStart = start;
  let index = start;
  while (index < end) {
    if (line[index] !== '\\') {
      index += 1;
      continue;
    }
    if (index > segmentStart) {
      tokens.push({
        start: segmentStart,
        length: index - segmentStart,
        text: line.slice(segmentStart, index),
        category: 'string',
        fixedType: 'string',
      });
    }
    let escapeEnd = Math.min(index + 2, end);
    const escapeKind = line[index + 1];
    if (escapeKind === 'x' && index + 4 <= end && /^[0-9a-fA-F]{2}$/.test(line.slice(index + 2, index + 4))) {
      escapeEnd = index + 4;
    } else if (escapeKind === 'u' && index + 6 <= end && /^[0-9a-fA-F]{4}$/.test(line.slice(index + 2, index + 6))) {
      escapeEnd = index + 6;
    } else if (escapeKind === 'U' && index + 10 <= end && /^[0-9a-fA-F]{8}$/.test(line.slice(index + 2, index + 10))) {
      escapeEnd = index + 10;
    } else if (escapeKind === 'N' && index + 2 < end && line[index + 2] === '{') {
      const close = line.indexOf('}', index + 3);
      if (close >= 0 && close < end) escapeEnd = close + 1;
    }
    tokens.push({
      start: index,
      length: escapeEnd - index,
      text: line.slice(index, escapeEnd),
      category: 'string',
      fixedType: 'string.escape',
    });
    index = escapeEnd;
    segmentStart = index;
  }
  if (segmentStart < end) {
    tokens.push({
      start: segmentStart,
      length: end - segmentStart,
      text: line.slice(segmentStart, end),
      category: 'string',
      fixedType: 'string',
    });
  }
}

function pushStringStart(
  tokens: RawToken[],
  line: string,
  pos: number,
  matchText: string,
  state: PythonTokenizerState,
): number {
  const delimiter = matchText.endsWith('"""') ? '"""' : matchText.endsWith("'''") ? "'''" : matchText.endsWith('"') ? '"' : "'";
  const prefix = matchText.slice(0, matchText.length - delimiter.length);
  const raw = /[rR]/.test(prefix);
  const contentStart = pos + matchText.length;
  if (delimiter.length === 3) {
    const close = findClosingTriple(line, contentStart, delimiter);
    if (close < 0) {
      pushStringRange(tokens, pos, line.length, raw, line);
      state.tripleQuote = delimiter;
      return line.length;
    }
    const end = close + 3;
    pushStringRange(tokens, pos, end, raw, line);
    return end;
  }
  let index = contentStart;
  let closed = false;
  while (index < line.length) {
    const char = line[index];
    if (char === '\\') {
      index += 2;
      continue;
    }
    if (char === delimiter) {
      index += 1;
      closed = true;
      break;
    }
    index += 1;
  }
  const end = closed ? index : line.length;
  pushStringRange(tokens, pos, Math.min(end, line.length), raw, line);
  return Math.min(end, line.length);
}

function lexLine(line: string, state: PythonTokenizerState): RawToken[] {
  const tokens: RawToken[] = [];
  let pos = 0;
  if (state.tripleQuote) {
    const close = findClosingTriple(line, 0, state.tripleQuote);
    if (close < 0) {
      if (line.length > 0) {
        tokens.push({ start: 0, length: line.length, text: line, category: 'string', fixedType: 'string' });
      }
      return tokens;
    }
    const end = close + 3;
    pushStringRange(tokens, 0, end, true, line);
    state.tripleQuote = null;
    pos = end;
  }

  while (pos < line.length) {
    const char = line[pos] ?? '';
    if (/\s/.test(char)) {
      pos += 1;
      continue;
    }
    if (char === '#') {
      tokens.push({ start: pos, length: line.length - pos, text: line.slice(pos), category: 'comment', fixedType: 'comment' });
      break;
    }
    const slice = line.slice(pos);
    const stringMatch = STRING_START_PATTERN.exec(slice);
    if (stringMatch) {
      pos = pushStringStart(tokens, line, pos, stringMatch[0], state);
      continue;
    }
    const numberMatch = NUMBER_PATTERN.exec(slice);
    if (numberMatch) {
      const text = numberMatch[0];
      let type = 'number';
      if (/^0[xX]/.test(text)) type = 'number.hex';
      else if (/^0[bB]/.test(text)) type = 'number.bin';
      else if (/^0[oO]/.test(text)) type = 'number.octal';
      else if (/[.eEjJ]/.test(text)) type = 'number.float';
      tokens.push({ start: pos, length: text.length, text, category: 'number', fixedType: type });
      pos += text.length;
      continue;
    }
    const identifierMatch = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(slice);
    if (identifierMatch) {
      const text = identifierMatch[0];
      tokens.push({
        start: pos,
        length: text.length,
        text,
        category: KEYWORDS.has(text) ? 'keyword' : 'identifier',
      });
      pos += text.length;
      continue;
    }
    let operator: string | undefined;
    for (const candidate of OPERATORS) {
      if (slice.startsWith(candidate)) {
        operator = candidate;
        break;
      }
    }
    if (operator) {
      let category: RawCategory = 'operator';
      let type = 'keyword.operator';
      if (PUNCTUATION.has(operator)) {
        category = 'punctuation';
        type = 'delimiter';
      } else if (ASSIGNMENT_OPERATORS.has(operator)) {
        type = 'keyword.operator.assignment';
      } else if (COMPARISON_OPERATORS.has(operator)) {
        type = 'keyword.operator.comparison';
      } else if (ARITHMETIC_OPERATORS.has(operator)) {
        type = 'keyword.operator.arithmetic';
      } else if (LOGICAL_OPERATORS.has(operator)) {
        type = 'keyword.operator.logical';
      }
      tokens.push({ start: pos, length: operator.length, text: operator, category, fixedType: type });
      pos += operator.length;
      continue;
    }
    tokens.push({ start: pos, length: 1, text: char, category: 'punctuation', fixedType: 'delimiter' });
    pos += 1;
  }
  return tokens;
}

function symbolTokenType(kind: PythonSymbolKind): string {
  switch (kind) {
    case 'parameter':
      return 'variable.parameter';
    case 'function':
      return 'function';
    case 'type':
      return 'type.identifier';
    case 'namespace':
      return 'namespace';
    case 'variable':
    default:
      return 'identifier';
  }
}

function classifyTokens(tokens: readonly RawToken[], state: PythonTokenizerState, line: string): PythonToken[] {
  const result: PythonToken[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    const previous = index > 0 ? tokens[index - 1] : undefined;
    const next = index + 1 < tokens.length ? tokens[index + 1] : undefined;
    const previousText = previous?.text ?? '';
    const nextText = next?.text ?? '';
    let type = token.fixedType ?? '';

    if (token.category === 'keyword') {
      const text = token.text;
      if (text === 'def') {
        type = 'keyword.function';
        state.pendingDefName = true;
        state.awaitDefParen = false;
        state.inDefParams = false;
        state.defParamsDepth = 0;
        state.paramExpect = false;
        state.importMode = 'none';
        state.expectAlias = false;
      } else if (text === 'class') {
        type = 'keyword.class';
        state.pendingClassName = true;
        state.importMode = 'none';
        state.expectAlias = false;
      } else if (text === 'from') {
        type = 'keyword.control.import';
        state.importMode = 'fromModule';
        state.expectAlias = false;
      } else if (text === 'import') {
        type = 'keyword.control.import';
        state.importMode = state.importMode === 'fromModule' ? 'importTargets' : 'plainImport';
        state.expectAlias = false;
      } else if (text === 'as') {
        type = 'keyword.control';
        state.expectAlias = true;
      } else if (CONSTANT_KEYWORDS.has(text)) {
        type = 'constant.language';
      } else if (LOGICAL_KEYWORDS.has(text)) {
        type = 'keyword.operator.logical';
        if (text === 'in' && state.forTarget) state.forTarget = false;
      } else if (text === 'lambda') {
        type = 'keyword.function';
      } else {
        type = 'keyword.control';
        if (text === 'for') state.forTarget = true;
        if (state.importMode !== 'none') state.importMode = 'none';
      }
    } else if (token.category === 'identifier') {
      const name = token.text;
      if (state.pendingDefName) {
        type = 'function';
        state.symbols.set(name, 'function');
        state.pendingDefName = false;
        state.awaitDefParen = true;
      } else if (state.pendingClassName) {
        type = 'type.identifier';
        state.symbols.set(name, 'type');
        state.pendingClassName = false;
      } else if (state.expectAlias) {
        type = 'identifier';
        state.symbols.set(name, 'variable');
        state.expectAlias = false;
      } else if (state.importMode !== 'none') {
        if (state.importMode === 'importTargets') {
          type = 'identifier';
          state.symbols.set(name, 'variable');
        } else {
          type = 'namespace';
          state.symbols.set(name, 'namespace');
        }
      } else if (state.inDefParams && state.defParamsDepth === 1 && state.paramExpect) {
        type = 'variable.parameter';
        state.symbols.set(name, 'parameter');
        state.paramExpect = false;
      } else {
        const existing = state.symbols.get(name);
        const afterDot = previous?.category === 'punctuation' && previous.text === '.';
        const nextIsCall = next?.category === 'punctuation' && next.text === '(';
        const assignmentTarget =
          next?.category === 'operator' && next.fixedType === 'keyword.operator.assignment';
        const insideDefSignature =
          state.inDefParams && state.defParamsDepth > 0 && !state.paramExpect;
        const annotationPosition =
          previousText === '->' || (previousText === ':' && state.inDefParams);
        if (afterDot) {
          type = nextIsCall ? 'function' : 'property';
        } else if ((state.forTarget || assignmentTarget) && !insideDefSignature) {
          if (existing === 'parameter') {
            type = 'variable.parameter';
          } else {
            type = 'identifier';
            state.symbols.set(name, 'variable');
          }
        } else if (existing) {
          type = symbolTokenType(existing);
        } else if (BUILTIN_TYPES.has(name)) {
          type = 'type.identifier';
        } else if (annotationPosition) {
          type = 'type.identifier';
        } else if (BUILTIN_FUNCTIONS.has(name)) {
          type = 'predefined.function';
        } else if (nextIsCall) {
          type = 'function';
        } else {
          type = 'identifier';
        }
      }
    } else if (token.category === 'operator' || token.category === 'punctuation') {
      const text = token.text;
      const previousCategory = previous?.category;
      const unarySignContext =
        previous === undefined ||
        previousCategory === 'keyword' ||
        previousCategory === 'operator' ||
        (previousCategory === 'punctuation' &&
          ['(', '[', '{', ',', ':', ';'].includes(previous?.text ?? ''));
      const unaryNumberType =
        (text === '-' || text === '+') &&
        unarySignContext &&
        next?.category === 'number' &&
        next.start === token.start + token.length
          ? next.fixedType ?? 'number'
          : undefined;
      if (text === '(' || text === '[' || text === '{') {
        state.logicalLineDepth += 1;
        if (text === '(' && state.awaitDefParen && !state.inDefParams) {
          state.inDefParams = true;
          state.defParamsDepth = 1;
          state.paramExpect = true;
          state.awaitDefParen = false;
        } else if (state.inDefParams) {
          state.defParamsDepth += 1;
          state.paramExpect = false;
        }
      } else if (text === ')' || text === ']' || text === '}') {
        state.logicalLineDepth = Math.max(0, state.logicalLineDepth - 1);
        if (state.inDefParams) {
          state.defParamsDepth = Math.max(0, state.defParamsDepth - 1);
          if (state.defParamsDepth <= 0) {
            state.inDefParams = false;
            state.defParamsDepth = 0;
            state.paramExpect = false;
          } else if (state.defParamsDepth === 1) {
            state.paramExpect = false;
          }
        }
      } else if (state.inDefParams && state.defParamsDepth === 1) {
        if (text === ',') {
          state.paramExpect = true;
        } else if ((text === '*' || text === '**') && (previousText === '(' || previousText === ',')) {
          state.paramExpect = true;
        } else if (text === '=' || text === ':' || text === '/') {
          state.paramExpect = false;
        }
      }
      type = unaryNumberType ?? token.fixedType ?? 'delimiter';
    } else {
      type = token.fixedType ?? '';
    }

    if (token.length > 0) {
      result.push({ start: token.start, length: token.length, type });
    }
  }

  const lineContinues = /\\\s*$/.test(line);
  if (state.logicalLineDepth === 0 && !lineContinues) {
    state.importMode = 'none';
    state.expectAlias = false;
    state.forTarget = false;
    state.pendingDefName = false;
    state.pendingClassName = false;
    if (!state.inDefParams) {
      state.paramExpect = false;
      state.awaitDefParen = false;
    }
  }
  return result;
}

/** Tokenize one line and return the next state without mutating the input state. */
export function tokenizePythonLine(line: string, input: PythonTokenizerState): PythonTokenizeResult {
  const state = input.clone();
  const rawTokens = lexLine(line, state);
  const tokens = classifyTokens(rawTokens, state, line);
  return { state, tokens };
}
