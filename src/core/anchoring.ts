/**
 * Single-line code anchoring engine.
 *
 * Design goals:
 *  - pure (plain strings/objects), so it can be unit-tested without VS Code;
 *  - shift anchors precisely through edits above them using change ranges;
 *  - resolve touched / moved / orphaned anchors with line similarity and
 *    surrounding context;
 *  - never drop an annotation and never silently attach a deleted one to
 *    unrelated code: if no reliable match exists the anchor is marked
 *    `orphaned` and keeps its original fingerprint so it can recover later.
 */

import {
  MAX_CONTEXT_LINE_LENGTH,
  MAX_LINE_TEXT_LENGTH,
  clamp,
  type Annotation,
  type LineAnchor,
  type OrphanReason,
} from '../models/Annotation';

/** 0-based line/character position, compatible with VS Code ranges. */
export interface TextPosition {
  line: number;
  character: number;
}

/** A document change, with its range expressed in the old document. */
export interface TextChange {
  range: {
    start: TextPosition;
    end: TextPosition;
  };
  text: string;
}

export interface ResolutionContext {
  lines: readonly string[];
  /** Whitespace-normalized lines (index = line - 1). */
  normalized: readonly string[];
  /** Normalized line text -> 1-based line numbers. */
  exactIndex: Map<string, number[]>;
  /** Identifier token -> 1-based line numbers. */
  tokenIndex: Map<string, number[]>;
}

export interface ResolveAnchorResult {
  anchor: LineAnchor;
  accepted: boolean;
  score: number;
  moved: boolean;
}

export interface ResolveAnnotationsResult {
  annotations: Annotation[];
  changed: boolean;
  changedIds: string[];
  orphanedIds: string[];
  recoveredIds: string[];
}

const CONTEXT_LINES = 2;
const FUZZY_WINDOW = 50;
const SEARCH_THRESHOLD = 0.62;
const KEEP_AT_HINT_THRESHOLD = 0.82;
const FUZZY_LINE_THRESHOLD = 0.55;
const FUZZY_AT_HINT_THRESHOLD = 0.66;

const STOP_TOKENS = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'true',
  'false',
  'null',
  'undefined',
  'this',
  'class',
  'import',
  'export',
  'from',
  'public',
  'private',
  'protected',
  'static',
  'async',
  'await',
  'void',
  'new',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'throw',
  'try',
  'catch',
  'finally',
  'type',
  'interface',
  'extends',
  'implements',
]);

const TOKEN_PATTERN = /[A-Za-z_$][\w$]*|\d+/g;

// ---------------------------------------------------------------------------
// Line helpers
// ---------------------------------------------------------------------------

export function splitLines(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

export function normalizeLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clampLine(line: number, lineCount: number): number {
  const count = Math.max(1, lineCount);
  if (!Number.isFinite(line)) return 1;
  return Math.min(count, Math.max(1, Math.floor(line)));
}

export function lineAt(lines: readonly string[], line: number): string {
  return lines[line - 1] ?? '';
}

/** Deterministic FNV-1a hash of the whitespace-normalized line. */
export function fingerprintLine(text: string): string {
  const normalized = normalizeLine(text);
  let hash = 0x811c9dc5;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Capture a single-line anchor. `line` is 1-based, `column` is 0-based. */
export function captureLineAnchor(lines: readonly string[], line: number, column = 0): LineAnchor {
  const safeLines = lines.length > 0 ? lines : [''];
  const safeLine = clampLine(line, safeLines.length);
  const rawLine = lineAt(safeLines, safeLine);
  const normalized = normalizeLine(rawLine).slice(0, MAX_LINE_TEXT_LENGTH);
  const contextBefore: string[] = [];
  for (let number = Math.max(1, safeLine - CONTEXT_LINES); number < safeLine; number += 1) {
    contextBefore.push(normalizeLine(lineAt(safeLines, number)).slice(0, MAX_CONTEXT_LINE_LENGTH));
  }
  const contextAfter: string[] = [];
  for (let number = safeLine + 1; number <= Math.min(safeLines.length, safeLine + CONTEXT_LINES); number += 1) {
    contextAfter.push(normalizeLine(lineAt(safeLines, number)).slice(0, MAX_CONTEXT_LINE_LENGTH));
  }
  return {
    line: safeLine,
    column: Math.min(rawLine.length, Math.max(0, Math.floor(Number.isFinite(column) ? column : 0))),
    lineText: normalized,
    fingerprint: fingerprintLine(normalized),
    contextBefore,
    contextAfter,
    originalLine: safeLine,
    orphaned: false,
    confidence: 1,
  };
}

// ---------------------------------------------------------------------------
// Similarity
// ---------------------------------------------------------------------------

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const left = a.length <= b.length ? a : b;
  const right = a.length <= b.length ? b : a;
  let previous = new Array<number>(left.length + 1);
  let current = new Array<number>(left.length + 1);
  for (let i = 0; i <= left.length; i += 1) previous[i] = i;
  for (let j = 1; j <= right.length; j += 1) {
    current[0] = j;
    const rightChar = right.charCodeAt(j - 1);
    for (let i = 1; i <= left.length; i += 1) {
      const cost = left.charCodeAt(i - 1) === rightChar ? 0 : 1;
      const insertion = (current[i - 1] ?? 0) + 1;
      const deletion = (previous[i] ?? 0) + 1;
      const substitution = (previous[i - 1] ?? 0) + cost;
      current[i] = Math.min(insertion, deletion, substitution);
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[left.length] ?? Math.max(left.length, right.length);
}

export function levenshteinSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  return 1 - levenshteinDistance(a, b) / Math.max(a.length, b.length);
}

export function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

export function tokenJaccard(a: string, b: string): number {
  const left = new Set(tokenize(a));
  const right = new Set(tokenize(b));
  if (left.size === 0 && right.size === 0) return a === b ? 1 : 0;
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Line similarity used for the primary fingerprint. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  return 0.65 * levenshteinSimilarity(a, b) + 0.35 * tokenJaccard(a, b);
}

/** Cheap similarity used for context lines. */
export function fastSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const jaccard = tokenJaccard(a, b);
  const maxLength = Math.max(a.length, b.length);
  let prefix = 0;
  const limit = Math.min(a.length, b.length, 48);
  while (prefix < limit && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix += 1;
  const prefixScore = maxLength === 0 ? 1 : prefix / maxLength;
  if (jaccard === 0 && prefix === 0) return 0;
  return 0.72 * jaccard + 0.28 * prefixScore;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export function buildResolutionContext(lines: readonly string[]): ResolutionContext {
  const safeLines = lines.length > 0 ? lines : [''];
  const normalized = safeLines.map((line) => normalizeLine(line));
  const exactIndex = new Map<string, number[]>();
  const tokenIndex = new Map<string, number[]>();
  for (let number = 1; number <= normalized.length; number += 1) {
    const text = normalized[number - 1] ?? '';
    const bucket = exactIndex.get(text);
    if (bucket) bucket.push(number);
    else exactIndex.set(text, [number]);
    if (!text) continue;
    const tokens = new Set(tokenize(text).filter((token) => token.length >= 3 && !STOP_TOKENS.has(token)));
    for (const token of tokens) {
      const tokenBucket = tokenIndex.get(token);
      if (tokenBucket) tokenBucket.push(number);
      else tokenIndex.set(token, [number]);
    }
  }
  return { lines: safeLines, normalized, exactIndex, tokenIndex };
}

function contextSimilarity(anchor: LineAnchor, candidateLine: number, normalized: readonly string[]): number {
  const before = anchor.contextBefore;
  const after = anchor.contextAfter;
  const lineCount = normalized.length;
  let sum = 0;
  let weight = 0;

  for (let index = 0; index < before.length; index += 1) {
    const actualLine = candidateLine - before.length + index;
    if (actualLine < 1 || actualLine > lineCount) continue;
    const expected = before[index] ?? '';
    const actual = normalized[actualLine - 1] ?? '';
    const w = 1 + index * 0.5;
    sum += fastSimilarity(expected, actual) * w;
    weight += w;
  }
  for (let index = 0; index < after.length; index += 1) {
    const actualLine = candidateLine + 1 + index;
    if (actualLine < 1 || actualLine > lineCount) continue;
    const expected = after[index] ?? '';
    const actual = normalized[actualLine - 1] ?? '';
    const w = 1 + (after.length - 1 - index) * 0.5;
    sum += fastSimilarity(expected, actual) * w;
    weight += w;
  }
  return weight === 0 ? 0.5 : sum / weight;
}

interface CandidateScore {
  line: number;
  score: number;
  lineScore: number;
}

function scoreCandidate(
  anchor: LineAnchor,
  candidateLine: number,
  hintLine: number,
  normalized: readonly string[],
): CandidateScore {
  const candidateText = normalized[candidateLine - 1] ?? '';
  const emptyAnchor = anchor.lineText.length === 0;
  const lineScore = emptyAnchor
    ? candidateText === ''
      ? 1
      : 0
    : candidateText === anchor.lineText
      ? 1
      : similarity(anchor.lineText, candidateText);
  const contextScore = contextSimilarity(anchor, candidateLine, normalized);
  const proximity = 1 - Math.min(1, Math.abs(candidateLine - hintLine) / 100);
  const score = emptyAnchor
    ? clamp(0.45 * lineScore + 0.45 * contextScore + 0.1 * proximity, 0, 1)
    : clamp(0.68 * lineScore + 0.22 * contextScore + 0.1 * proximity, 0, 1);
  return { line: candidateLine, score, lineScore };
}

function collectCandidates(anchor: LineAnchor, hintLine: number, context: ResolutionContext): Set<number> {
  const { normalized, exactIndex, tokenIndex } = context;
  const count = normalized.length;
  const candidates = new Set<number>();
  candidates.add(hintLine);

  const emptyAnchor = anchor.lineText.length === 0;
  if (!emptyAnchor) {
    for (const line of exactIndex.get(anchor.lineText) ?? []) candidates.add(line);

    const queryTokens = new Set(
      tokenize(anchor.lineText).filter((token) => token.length >= 3 && !STOP_TOKENS.has(token)),
    );
    const tokenScores = new Map<number, number>();
    for (const token of queryTokens) {
      const bucket = tokenIndex.get(token);
      if (!bucket || bucket.length > 500) continue;
      for (const line of bucket) tokenScores.set(line, (tokenScores.get(line) ?? 0) + 1);
    }
    const top = [...tokenScores.entries()]
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return Math.abs(a[0] - hintLine) - Math.abs(b[0] - hintLine);
      })
      .slice(0, 12);
    for (const [line] of top) candidates.add(line);
  }

  // Lines whose surrounding text matches one of the captured context lines.
  // This also finds moved blocks and disambiguates duplicate/blank lines.
  const addAroundContext = (text: string, offset: number): void => {
    if (!text) return;
    const bucket = exactIndex.get(text);
    if (!bucket) return;
    for (const line of bucket) {
      const candidate = line + offset;
      if (candidate >= 1 && candidate <= count) candidates.add(candidate);
    }
  };
  if (anchor.contextBefore.length > 0) {
    addAroundContext(anchor.contextBefore[anchor.contextBefore.length - 1] ?? '', 1);
    if (anchor.contextBefore.length > 1) {
      addAroundContext(anchor.contextBefore[anchor.contextBefore.length - 2] ?? '', 2);
    }
  }
  if (anchor.contextAfter.length > 0) {
    addAroundContext(anchor.contextAfter[0] ?? '', -1);
    if (anchor.contextAfter.length > 1) {
      addAroundContext(anchor.contextAfter[1] ?? '', -2);
    }
  }

  const start = Math.max(1, hintLine - FUZZY_WINDOW);
  const end = Math.min(count, hintLine + FUZZY_WINDOW);
  for (let line = start; line <= end; line += 1) candidates.add(line);

  return candidates;
}

function refreshAnchor(
  anchor: LineAnchor,
  line: number,
  context: ResolutionContext,
  score: number,
): LineAnchor {
  const captured = captureLineAnchor(context.lines, line, anchor.column);
  // Preserve the first captured original line as metadata about the anchor.
  captured.originalLine = anchor.originalLine;
  captured.orphaned = false;
  captured.orphanReason = undefined;
  captured.confidence = Math.round(clamp(score, 0, 1) * 100) / 100;
  return captured;
}

function sameAnchor(a: LineAnchor, b: LineAnchor): boolean {
  return (
    a.line === b.line &&
    a.column === b.column &&
    a.lineText === b.lineText &&
    a.fingerprint === b.fingerprint &&
    a.originalLine === b.originalLine &&
    a.orphaned === b.orphaned &&
    a.orphanReason === b.orphanReason &&
    a.confidence === b.confidence &&
    a.contextBefore.length === b.contextBefore.length &&
    a.contextAfter.length === b.contextAfter.length &&
    a.contextBefore.every((value, index) => value === b.contextBefore[index]) &&
    a.contextAfter.every((value, index) => value === b.contextAfter[index])
  );
}

/**
 * Resolve one anchor against the current document.
 *
 * `hintLine` is the mapped line after applying edit shifts (or the stored line
 * when there is no edit information). The stored fingerprint is only replaced
 * when a match is accepted; an orphaned anchor keeps its original fingerprint
 * so a later edit or undo can recover it.
 */
export function resolveAnchor(
  anchor: LineAnchor,
  context: ResolutionContext,
  hintLine: number = anchor.line,
  preferredOrphanReason?: OrphanReason,
): ResolveAnchorResult {
  const count = context.normalized.length;
  const hint = clampLine(hintLine, count);
  const emptyAnchor = anchor.lineText.length === 0;

  const candidates = collectCandidates(anchor, hint, context);
  const scored: CandidateScore[] = [];
  for (const line of candidates) scored.push(scoreCandidate(anchor, line, hint, context.normalized));
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Math.abs(a.line - hint) - Math.abs(b.line - hint);
  });
  const best = scored[0];

  const target = scoreCandidate(anchor, hint, hint, context.normalized);
  const competitive = !best || target.score >= best.score - 0.03;

  // 1. The mapped/current line still carries the same or a very similar line of code.
  if (!emptyAnchor) {
    const strongKeep = target.lineScore === 1 && target.score >= KEEP_AT_HINT_THRESHOLD && competitive;
    const fuzzyKeep =
      target.lineScore >= FUZZY_LINE_THRESHOLD && target.score >= FUZZY_AT_HINT_THRESHOLD && competitive;
    if (strongKeep || fuzzyKeep) {
      return {
        anchor: refreshAnchor(anchor, hint, context, target.score),
        accepted: true,
        score: target.score,
        moved: hint !== anchor.line,
      };
    }
  } else if (target.lineScore === 1 && target.score >= SEARCH_THRESHOLD && competitive) {
    return {
      anchor: refreshAnchor(anchor, hint, context, target.score),
      accepted: true,
      score: target.score,
      moved: hint !== anchor.line,
    };
  }

  // 2. Search for a reliable match elsewhere (moved/renamed line, recovery).
  if (best) {
    const validLine = emptyAnchor ? best.lineScore === 1 : best.lineScore >= FUZZY_LINE_THRESHOLD;
    if (best.score >= SEARCH_THRESHOLD && validLine) {
      return {
        anchor: refreshAnchor(anchor, best.line, context, best.score),
        accepted: true,
        score: best.score,
        moved: best.line !== anchor.line,
      };
    }
  }

  // 3. No reliable match: preserve the annotation and its original fingerprint.
  const oldTextStillExists = !emptyAnchor && context.exactIndex.has(anchor.lineText);
  const heuristicReason: OrphanReason = oldTextStillExists
    ? 'changed'
    : anchor.lineText.length === 0
      ? 'changed'
      : 'deleted';
  const reason: OrphanReason =
    anchor.orphaned && anchor.orphanReason
      ? anchor.orphanReason
      : (preferredOrphanReason ?? heuristicReason);
  const orphaned: LineAnchor = {
    ...anchor,
    line: hint,
    orphaned: true,
    orphanReason: reason,
    confidence: Math.round(clamp(best?.score ?? target.score, 0, 1) * 100) / 100,
  };
  return {
    anchor: orphaned,
    accepted: false,
    score: best?.score ?? target.score,
    moved: false,
  };
}

/**
 * Reconcile annotations against a document without explicit edit information.
 * Used after loading from disk. Existing good anchors stay in place, moved
 * anchors are found by fingerprint/context, missing ones become orphaned.
 */
export function resolveAnnotations(
  annotations: readonly Annotation[],
  lines: readonly string[],
  hints?: ReadonlyMap<string, number>,
  orphanReasons?: ReadonlyMap<string, OrphanReason>,
): ResolveAnnotationsResult {
  if (annotations.length === 0) {
    return { annotations: [], changed: false, changedIds: [], orphanedIds: [], recoveredIds: [] };
  }
  const context = buildResolutionContext(lines);
  const result: Annotation[] = [];
  const changedIds: string[] = [];
  const orphanedIds: string[] = [];
  const recoveredIds: string[] = [];

  for (const annotation of annotations) {
    const hint = hints?.get(annotation.id) ?? annotation.anchor.line;
    const wasOrphaned = annotation.anchor.orphaned;
    const resolution = resolveAnchor(annotation.anchor, context, hint, orphanReasons?.get(annotation.id));
    const nextAnchor = resolution.anchor;
    if (nextAnchor.orphaned) orphanedIds.push(annotation.id);
    else if (wasOrphaned) recoveredIds.push(annotation.id);
    if (!sameAnchor(annotation.anchor, nextAnchor)) {
      changedIds.push(annotation.id);
      result.push({ ...annotation, anchor: nextAnchor });
    } else {
      result.push(annotation);
    }
  }

  return {
    annotations: result,
    changed: changedIds.length > 0,
    changedIds,
    orphanedIds,
    recoveredIds,
  };
}

function countLineBreaks(text: string): number {
  if (!text) return 0;
  const matches = text.match(/\r\n|\r|\n/g);
  return matches ? matches.length : 0;
}

/**
 * Map anchors through VS Code-style content changes (ranges are 0-based and
 * relative to the document before the change) and then resolve every anchor
 * against the new document.
 *
 * Line-level shifts above an anchor are deterministic, so annotations stay on
 * their original code without any fuzzy search. Anchors touched by an edit
 * (or already orphaned) are re-resolved using their fingerprint and context.
 */
export function reconcileAfterChanges(
  annotations: readonly Annotation[],
  changes: readonly TextChange[],
  newLines: readonly string[],
): ResolveAnnotationsResult {
  if (annotations.length === 0) {
    return { annotations: [], changed: false, changedIds: [], orphanedIds: [], recoveredIds: [] };
  }
  const sorted = [...changes].sort((a, b) => {
    if (a.range.start.line !== b.range.start.line) return a.range.start.line - b.range.start.line;
    if (a.range.start.character !== b.range.start.character) {
      return a.range.start.character - b.range.start.character;
    }
    return a.range.end.line - b.range.end.line;
  });
  const lineCount = Math.max(1, newLines.length);
  const hints = new Map<string, number>();
  const orphanReasons = new Map<string, OrphanReason>();

  for (const annotation of annotations) {
    const originalLine = annotation.anchor.line;
    let shifted = originalLine;
    let touched: OrphanReason | undefined;

    for (const change of sorted) {
      const startLine = change.range.start.line + 1;
      const endLine = change.range.end.line + 1;
      const removedLines = endLine - startLine;
      const insertedLines = countLineBreaks(change.text);
      const lineDelta = insertedLines - removedLines;

      // A change whose range ends before the first character of the anchor
      // line only shifts it, even if the end position is exactly the start of
      // the anchor line (for example deleting all lines above it, or pressing
      // Enter at column 0). Changes that touch any character of the anchor line
      // (or insert in the middle/end of it) are resolved below with fuzzy
      // matching using their fingerprint and context.
      const endsBeforeAnchorContent =
        endLine < originalLine || (endLine === originalLine && change.range.end.character === 0);
      if (endsBeforeAnchorContent) {
        shifted += lineDelta;
      }

      const endsAtLineBoundary =
        change.range.end.character === 0 && change.range.end.line > change.range.start.line;
      const lastAffectedLine = endsAtLineBoundary ? endLine - 1 : endLine;
      if (startLine <= originalLine && originalLine <= lastAffectedLine) {
        const deletesWholeLine =
          change.text.length === 0 &&
          change.range.start.character === 0 &&
          change.range.end.character === 0 &&
          change.range.end.line > change.range.start.line;
        if (deletesWholeLine) {
          touched = 'deleted';
        } else if (touched !== 'deleted') {
          touched = 'changed';
        }
      }
    }

    hints.set(annotation.id, clampLine(shifted, lineCount));
    if (touched) orphanReasons.set(annotation.id, touched);
  }

  return resolveAnnotations(annotations, newLines, hints, orphanReasons);
}
