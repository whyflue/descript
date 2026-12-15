import type { Anchor, Annotation } from '../shared/model';
import { clamp } from '../shared/model';

/**
 * Code anchoring engine.
 *
 * The engine is deliberately pure: it works on plain arrays of lines so that
 * it can be unit-tested without VS Code and reused in any host.
 *
 * Strategy
 * --------
 * 1. Every annotation stores an anchor with line numbers, columns and a
 *    contextual fingerprint (line text, two lines before/after, block text).
 * 2. On every document change we map line numbers through the change ranges.
 *    Annotations whose range was touched are marked "dirty".
 * 3. After edits settle, dirty annotations are re-resolved against the new
 *    document: exact matches are looked up in an index, renamed/moved blocks
 *    are found using fuzzy line similarity plus context and block text.
 * 4. When no reliable match exists the annotation is kept and marked orphaned
 *    rather than being deleted. Its original fingerprint is preserved so it can
 *    be recovered by a later edit or re-anchored manually.
 */

export interface LineChange {
  /** 1-based first line of the replaced range in the old document. */
  startLine: number;
  /** 1-based last line of the replaced range in the old document. */
  endLine: number;
  /** newLines - oldLines. */
  lineDelta: number;
}

export interface ChangeMappingResult {
  annotations: Annotation[];
  dirtyIds: string[];
  previousLines: Record<string, number>;
}

export interface ResolutionContext {
  lines: string[];
  /** Normalized exact line text -> line numbers. */
  index: Map<string, number[]>;
  /** Identifier token -> line numbers, used to find far-away renamed blocks. */
  tokenIndex: Map<string, number[]>;
  fuzzyWindow: number;
}

export interface ResolveResult {
  anchor: Anchor;
  accepted: boolean;
  score: number;
  moved: boolean;
}

export interface ResolveAnchorsResult {
  annotations: Annotation[];
  changedIds: string[];
  orphanedIds: string[];
  recoveredIds: string[];
}

const CONTEXT_LINES = 2;
const BLOCK_TEXT_LIMIT = 800;
const ORPHAN_THRESHOLD = 0.55;

export function normalizeLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function normalizeBlockText(text: string): string {
  return normalizeLine(text).slice(0, BLOCK_TEXT_LIMIT);
}

export function lineAt(lines: readonly string[], line: number): string {
  return lines[line - 1] ?? '';
}

function clampLine(line: number, lineCount: number): number {
  const count = Math.max(1, lineCount);
  if (!Number.isFinite(line)) return 1;
  return Math.min(count, Math.max(1, Math.floor(line)));
}

function captureContext(lines: readonly string[], startLine: number, endLine: number): {
  before: string[];
  after: string[];
} {
  const before: string[] = [];
  for (let line = Math.max(1, startLine - CONTEXT_LINES); line < startLine; line += 1) {
    before.push(normalizeLine(lineAt(lines, line)));
  }
  const after: string[] = [];
  for (let line = endLine + 1; line <= Math.min(lines.length, endLine + CONTEXT_LINES); line += 1) {
    after.push(normalizeLine(lineAt(lines, line)));
  }
  return { before, after };
}

function captureBlock(lines: readonly string[], startLine: number, endLine: number): string {
  const joined = lines.slice(startLine - 1, endLine).join('\n');
  return normalizeBlockText(joined);
}

/**
 * Capture a fingerprint anchor for a range in the given document lines.
 * Line numbers are 1-based, columns are 0-based.
 */
export function captureAnchor(
  lines: readonly string[],
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
): Anchor {
  const lineCount = Math.max(1, lines.length);
  const safeStart = clampLine(startLine, lineCount);
  const safeEnd = Math.max(safeStart, clampLine(endLine, lineCount));
  const startLineText = lineAt(lines, safeStart);
  const endLineText = lineAt(lines, safeEnd);
  const startCol = Math.min(startLineText.length, Math.max(0, Math.floor(startColumn)));
  const endCol = Math.min(endLineText.length, Math.max(0, Math.floor(endColumn)));
  const fullLine = safeEnd > safeStart || (startCol === 0 && endCol >= startLineText.length);
  const context = captureContext(lines, safeStart, safeEnd);
  return {
    line: safeStart,
    column: fullLine ? 0 : startCol,
    endLine: safeEnd,
    endColumn: fullLine ? endLineText.length : endCol,
    lineText: normalizeLine(startLineText),
    contextBefore: context.before,
    contextAfter: context.after,
    blockText: captureBlock(lines, safeStart, safeEnd),
    orphaned: false,
    confidence: 1,
    fullLine,
    span: safeEnd - safeStart,
  };
}

/** Capture an anchor covering complete lines. */
export function captureLineAnchor(lines: readonly string[], startLine: number, endLine: number): Anchor {
  const lineCount = Math.max(1, lines.length);
  const start = clampLine(startLine, lineCount);
  const end = Math.max(start, clampLine(endLine, lineCount));
  return captureAnchor(lines, start, 0, end, lineAt(lines, end).length);
}

// ---------------------------------------------------------------------------
// Line mapping through edits
// ---------------------------------------------------------------------------

export function sortChanges(changes: readonly LineChange[]): LineChange[] {
  return [...changes].sort((a, b) => {
    if (a.startLine !== b.startLine) return a.startLine - b.startLine;
    return a.endLine - b.endLine;
  });
}

interface MappedLine {
  line: number;
  dirty: boolean;
}

function mapLine(line: number, changes: readonly LineChange[]): MappedLine {
  let delta = 0;
  for (const change of changes) {
    if (line < change.startLine) break;
    if (line > change.endLine) {
      delta += change.lineDelta;
      continue;
    }
    // The line itself was touched by the edit. Use the accumulated delta as a
    // best-effort position until fingerprint resolution runs.
    return { line: line + delta, dirty: true };
  }
  return { line: line + delta, dirty: false };
}

function rangesIntersect(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
): boolean {
  return startA <= endB && endA >= startB;
}

/**
 * Map annotation line numbers through a batch of changes.
 *
 * Annotations after the changes are shifted immediately so they visually keep
 * up with inserted/deleted lines. Annotations that intersect a change are
 * marked dirty; their line numbers are estimated and later corrected by
 * `resolveDirtyAnchors`.
 */
export function mapAnchorsThroughChanges(
  annotations: readonly Annotation[],
  changes: readonly LineChange[],
  newLineCount: number,
): ChangeMappingResult {
  const sorted = sortChanges(changes).filter((change) => change.startLine >= 1 && change.endLine >= change.startLine);
  const dirtyIds: string[] = [];
  const previousLines: Record<string, number> = {};
  if (sorted.length === 0) {
    return { annotations: annotations as Annotation[], dirtyIds, previousLines };
  }
  const result: Annotation[] = [];
  for (const annotation of annotations) {
    const start = annotation.anchor.line;
    const end = annotation.anchor.endLine;
    const mappedStart = mapLine(start, sorted);
    const mappedEnd = mapLine(end, sorted);
    let dirty = mappedStart.dirty || mappedEnd.dirty;
    if (!dirty) {
      for (const change of sorted) {
        if (rangesIntersect(start, end, change.startLine, change.endLine)) {
          dirty = true;
          break;
        }
      }
    }
    const newStart = clampLine(mappedStart.line, newLineCount);
    const newEnd = Math.max(newStart, clampLine(mappedEnd.line, newLineCount));
    previousLines[annotation.id] = start;
    const oldSpan = Math.max(0, annotation.anchor.span ?? end - start);
    let newSpan = Math.max(0, newEnd - newStart);
    if (annotation.anchor.orphaned) newSpan = Math.max(oldSpan, newSpan);
    // When a multi-line range is completely swallowed by an edit (or deleted),
    // both endpoints collapse onto the same line. Keep the original span so
    // the annotation can recover if the code is restored (for example, undo).
    if (dirty && newStart === newEnd && end > start) newSpan = Math.max(oldSpan, newSpan);
    if (dirty) dirtyIds.push(annotation.id);
    if (!dirty && newStart === start && newEnd === end) {
      result.push(annotation);
      continue;
    }
    result.push({
      ...annotation,
      anchor: {
        ...annotation.anchor,
        line: newStart,
        endLine: newEnd,
        span: newSpan,
      },
    });
  }
  return { annotations: result, dirtyIds, previousLines };
}

// ---------------------------------------------------------------------------
// Similarity helpers
// ---------------------------------------------------------------------------

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  // Keep the shorter string as the row to reduce memory.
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
  const maxLength = Math.max(a.length, b.length);
  if (maxLength === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLength;
}

const TOKEN_PATTERN = /[A-Za-z_$][\w$]*|\d+/g;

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

export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const lev = levenshteinSimilarity(a, b);
  const jaccard = tokenJaccard(a, b);
  return 0.65 * lev + 0.35 * jaccard;
}

/**
 * Cheaper similarity used for context and block fingerprints. Avoids the
 * quadratic Levenshtein cost when scoring hundreds of candidate positions.
 */
export function fastSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const jaccard = tokenJaccard(a, b);
  const maxLength = Math.max(a.length, b.length);
  let prefix = 0;
  const prefixLimit = Math.min(a.length, b.length, 48);
  while (prefix < prefixLimit && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix += 1;
  const prefixScore = maxLength === 0 ? 1 : prefix / maxLength;
  if (jaccard === 0 && prefix === 0) return 0;
  return 0.72 * jaccard + 0.28 * prefixScore;
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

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
]);

export function buildResolutionContext(lines: readonly string[]): ResolutionContext {
  const index = new Map<string, number[]>();
  const tokenIndex = new Map<string, number[]>();
  for (let number = 1; number <= lines.length; number += 1) {
    const raw = lines[number - 1] ?? '';
    const normalized = normalizeLine(raw);
    if (normalized) {
      const bucket = index.get(normalized);
      if (bucket) bucket.push(number);
      else index.set(normalized, [number]);
    }
    const tokens = new Set(tokenize(normalized).filter((token) => token.length >= 3 && !STOP_TOKENS.has(token)));
    for (const token of tokens) {
      const bucket = tokenIndex.get(token);
      if (bucket) bucket.push(number);
      else tokenIndex.set(token, [number]);
    }
  }
  return {
    lines: lines as string[],
    index,
    tokenIndex,
    fuzzyWindow: 60,
  };
}

function contextSimilarityForLine(anchor: Anchor, candidateLine: number, lines: readonly string[]): number {
  const beforeCount = anchor.contextBefore.length;
  const afterCount = anchor.contextAfter.length;
  const total = beforeCount + afterCount;
  if (total === 0) return 0.5;
  let sum = 0;
  let weight = 0;
  for (let index = 0; index < beforeCount; index += 1) {
    const expected = anchor.contextBefore[index] ?? '';
    const actual = normalizeLine(lineAt(lines, candidateLine - beforeCount + index));
    // The nearest line matters the most.
    const w = 1 + index * 0.5;
    sum += fastSimilarity(expected, actual) * w;
    weight += w;
  }
  for (let index = 0; index < afterCount; index += 1) {
    const expected = anchor.contextAfter[index] ?? '';
    const actual = normalizeLine(lineAt(lines, candidateLine + 1 + index));
    const w = 1 + (afterCount - 1 - index) * 0.5;
    sum += fastSimilarity(expected, actual) * w;
    weight += w;
  }
  return weight === 0 ? 0.5 : sum / weight;
}

function blockSimilarityForLine(anchor: Anchor, candidateLine: number, span: number, lines: readonly string[]): number {
  if (!anchor.blockText) return 0.5;
  const end = Math.min(lines.length, candidateLine + span);
  const candidateBlock = normalizeBlockText(lines.slice(candidateLine - 1, end).join('\n'));
  return fastSimilarity(anchor.blockText, candidateBlock);
}

interface ScoredCandidate {
  line: number;
  score: number;
}

function collectContextCandidates(anchor: Anchor, context: ResolutionContext, candidates: Set<number>): void {
  const addAround = (text: string, offset: number): void => {
    if (!text) return;
    const bucket = context.index.get(text);
    if (!bucket) return;
    for (const line of bucket) {
      const candidate = line + offset;
      if (candidate >= 1 && candidate <= context.lines.length) candidates.add(candidate);
    }
  };
  const before = anchor.contextBefore;
  const after = anchor.contextAfter;
  // contextBefore is in document order, closest to the anchor last.
  if (before.length >= 1) addAround(before[before.length - 1] ?? '', 1);
  if (before.length >= 2) addAround(before[before.length - 2] ?? '', 2);
  if (after.length >= 1) addAround(after[0] ?? '', -1);
  if (after.length >= 2) addAround(after[1] ?? '', -2);
}

function scoreCandidate(
  anchor: Anchor,
  candidateLine: number,
  targetLine: number,
  span: number,
  lines: readonly string[],
  lineTextEmpty: boolean,
): number {
  const candidateText = normalizeLine(lineAt(lines, candidateLine));
  let lineScore: number;
  if (lineTextEmpty) {
    lineScore = candidateText === '' ? 0.35 : 0;
  } else {
    lineScore = candidateText === anchor.lineText ? 1 : similarity(anchor.lineText, candidateText);
  }
  const contextScore = contextSimilarityForLine(anchor, candidateLine, lines);
  const blockScore = blockSimilarityForLine(anchor, candidateLine, span, lines);
  const distance = Math.abs(candidateLine - targetLine);
  const proximity = 1 - Math.min(1, distance / 200);
  if (lineTextEmpty) {
    return clamp(0.45 * lineScore + 0.35 * contextScore + 0.15 * blockScore + 0.05 * proximity, 0, 1);
  }
  return clamp(0.62 * lineScore + 0.2 * contextScore + 0.1 * blockScore + 0.08 * proximity, 0, 1);
}

/**
 * Resolve one anchor against the current document.
 *
 * `targetLine` is the mapped line from the edit (used for proximity and as the
 * fallback position). The anchor's stored fingerprint is never overwritten
 * unless a match is accepted.
 */
export function resolveAnchor(anchor: Anchor, context: ResolutionContext, targetLine?: number): ResolveResult {
  const { lines } = context;
  const lineCount = Math.max(1, lines.length);
  const target = clampLine(targetLine ?? anchor.line, lineCount);
  const requestedSpan = Math.max(0, Math.floor(Math.max(anchor.span ?? 0, anchor.endLine - anchor.line)));
  const span = Math.min(lineCount - 1, requestedSpan);
  const lineTextEmpty = anchor.lineText.length === 0;
  const candidates = new Set<number>();
  const exactBucket = lineTextEmpty ? undefined : context.index.get(anchor.lineText);

  if (exactBucket) {
    for (const line of exactBucket) candidates.add(line);
  }
  collectContextCandidates(anchor, context, candidates);
  candidates.add(target);

  // Nearby lines for fuzzy matches (renamed code, shifted blocks).
  const windowStart = Math.max(1, target - context.fuzzyWindow);
  const windowEnd = Math.min(lineCount, target + context.fuzzyWindow);
  for (let line = windowStart; line <= windowEnd; line += 1) candidates.add(line);

  // Token index candidates let us find a heavily edited or moved block that is
  // far from the mapped line. Keep only the strongest token overlaps so the
  // candidate set stays bounded.
  if (!lineTextEmpty) {
    const tokenScores = new Map<number, number>();
    const queryTokens = new Set(tokenize(anchor.lineText).filter((token) => token.length >= 3 && !STOP_TOKENS.has(token)));
    for (const token of queryTokens) {
      const bucket = context.tokenIndex.get(token);
      if (!bucket || bucket.length > 500) continue;
      for (const line of bucket) {
        tokenScores.set(line, (tokenScores.get(line) ?? 0) + 1);
      }
    }
    const topTokens = [...tokenScores.entries()]
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return Math.abs(a[0] - target) - Math.abs(b[0] - target);
      })
      .slice(0, 12);
    for (const [line] of topTokens) candidates.add(line);
  }

  // Score candidates. To keep large files fast, when there are many exact
  // matches only score those close to the target or backed by context.
  let scored: ScoredCandidate[] = [];
  for (const line of candidates) {
    scored.push({ line, score: scoreCandidate(anchor, line, target, span, lines, lineTextEmpty) });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Math.abs(a.line - target) - Math.abs(b.line - target);
  });
  scored = scored.slice(0, 5);
  const best = scored[0];
  const threshold = ORPHAN_THRESHOLD;

  const currentScore = scoreCandidate(anchor, target, target, span, lines, lineTextEmpty);
  if (currentScore >= 0.82 && (!best || currentScore >= best.score - 0.03)) {
    // The line under the anchor is still the same code. Keep it in place.
    return {
      anchor: refreshAnchor(anchor, target, span, context, currentScore),
      accepted: true,
      score: currentScore,
      moved: target !== anchor.line,
    };
  }

  if (best && best.score >= threshold) {
    return {
      anchor: refreshAnchor(anchor, best.line, span, context, best.score),
      accepted: true,
      score: best.score,
      moved: best.line !== anchor.line,
    };
  }

  const orphaned: Anchor = {
    ...anchor,
    line: target,
    endLine: Math.min(lineCount, Math.max(target, target + requestedSpan)),
    fullLine: anchor.fullLine,
    span: requestedSpan,
    orphaned: true,
    orphanReason: anchor.orphaned && anchor.orphanReason ? anchor.orphanReason : 'unmatched',
    confidence: Math.round((best?.score ?? currentScore) * 100) / 100,
  };
  return { anchor: orphaned, accepted: false, score: best?.score ?? currentScore, moved: false };
}

function refreshAnchor(
  anchor: Anchor,
  line: number,
  span: number,
  context: ResolutionContext,
  score: number,
): Anchor {
  const { lines } = context;
  const lineCount = Math.max(1, lines.length);
  const newLine = clampLine(line, lineCount);
  const newEnd = clampLine(newLine + span, lineCount);
  const endLineText = lineAt(lines, newEnd);
  const startLineText = lineAt(lines, newLine);
  const fullLine = anchor.fullLine !== false;
  const captured = captureAnchor(
    lines,
    newLine,
    fullLine ? 0 : anchor.column,
    newEnd,
    fullLine ? endLineText.length : anchor.endColumn,
  );
  captured.lineText = normalizeLine(startLineText);
  if (!fullLine) {
    captured.column = Math.min(startLineText.length, Math.max(0, anchor.column));
    captured.endColumn = Math.min(endLineText.length, Math.max(0, anchor.endColumn));
    captured.fullLine = false;
  } else {
    captured.fullLine = true;
  }
  captured.orphaned = false;
  captured.orphanReason = undefined;
  captured.confidence = Math.round(clamp(score, 0, 1) * 100) / 100;
  return captured;
}

/**
 * Re-resolve a set of dirty annotations against the current document.
 * If `dirtyIds` is omitted every annotation is validated.
 */
export function resolveDirtyAnchors(
  annotations: readonly Annotation[],
  dirtyIds: readonly string[] | undefined,
  lines: readonly string[],
  previousLines: Record<string, number> = {},
  context?: ResolutionContext,
): ResolveAnchorsResult {
  const dirtySet = dirtyIds ? new Set(dirtyIds) : undefined;
  const resolutionContext = context ?? buildResolutionContext(lines);
  const result: Annotation[] = [];
  const changedIds: string[] = [];
  const orphanedIds: string[] = [];
  const recoveredIds: string[] = [];

  for (const annotation of annotations) {
    if (dirtySet && !dirtySet.has(annotation.id)) {
      result.push(annotation);
      continue;
    }
    const wasOrphaned = annotation.anchor.orphaned;
    const targetLine = previousLines[annotation.id] ?? annotation.anchor.line;
    const resolution = resolveAnchor(annotation.anchor, resolutionContext, targetLine);
    const next = resolution.anchor;
    if (next.orphaned) orphanedIds.push(annotation.id);
    else if (wasOrphaned) recoveredIds.push(annotation.id);
    const changed =
      next.line !== annotation.anchor.line ||
      next.endLine !== annotation.anchor.endLine ||
      next.column !== annotation.anchor.column ||
      next.endColumn !== annotation.anchor.endColumn ||
      next.lineText !== annotation.anchor.lineText ||
      next.blockText !== annotation.anchor.blockText ||
      next.span !== annotation.anchor.span ||
      next.orphaned !== annotation.anchor.orphaned ||
      next.confidence !== annotation.anchor.confidence ||
      next.orphanReason !== annotation.anchor.orphanReason;
    if (changed) {
      changedIds.push(annotation.id);
      result.push({ ...annotation, anchor: next });
    } else {
      result.push(annotation);
    }
  }
  return { annotations: result, changedIds, orphanedIds, recoveredIds };
}

/**
 * Validate all anchors of a document when it is loaded. Anchors that still
 * match stay untouched; anchors affected by external edits (other tools, git,
 * etc.) are moved or orphaned.
 */
export function validateAnchors(annotations: readonly Annotation[], lines: readonly string[]): ResolveAnchorsResult {
  return resolveDirtyAnchors(annotations, undefined, lines);
}

/**
 * Build a full-line anchor for a line range and update an existing annotation.
 * Used by the "Re-anchor to cursor" command.
 */
export function reanchorToLines(annotation: Annotation, lines: readonly string[], startLine: number, endLine = startLine): Annotation {
  const lineCount = Math.max(1, lines.length);
  const start = clampLine(startLine, lineCount);
  const end = Math.max(start, clampLine(endLine, lineCount));
  return {
    ...annotation,
    anchor: captureLineAnchor(lines, start, end),
  };
}

/**
 * Lines are the source of truth; this helper converts raw text into lines.
 * Passing an array returns a copy so tests and callers can use either form.
 */
export function splitLines(text: string | readonly string[]): string[] {
  if (Array.isArray(text)) return [...text];
  return (text as string).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

export function isRangeEmpty(lines: readonly string[], startLine: number, endLine: number): boolean {
  const start = clampLine(startLine, lines.length);
  const end = Math.max(start, clampLine(endLine, lines.length));
  return lines.slice(start - 1, end).every((line) => line.trim().length === 0);
}
