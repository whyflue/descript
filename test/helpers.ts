import type { ChangeMappingResult, ResolveAnchorsResult } from '../src/core/anchoring';
import { createDefaultStyle, type Anchor, type Annotation } from '../src/shared/model';

export type EditResult = ResolveAnchorsResult & { mapped: ChangeMappingResult };

export interface TextEdit {
  /** 1-based inclusive start line. */
  startLine: number;
  /** 1-based inclusive end line. */
  endLine: number;
  /** Replacement lines. */
  lines: string[];
}

export function makeAnnotation(id: string, anchor: Anchor, overrides: Partial<Annotation> = {}): Annotation {
  return {
    id,
    kind: 'note',
    anchor,
    x: 2,
    y: 0,
    width: 20,
    height: 5,
    text: 'note',
    style: createDefaultStyle(),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Replace a range of lines in a string array (test helper). */
export function applyEdit(lines: readonly string[], edit: TextEdit): string[] {
  const next = [...lines];
  next.splice(edit.startLine - 1, edit.endLine - edit.startLine + 1, ...edit.lines);
  return next;
}

/** Move a block of lines so it appears before `insertBefore` (1-based). */
export function moveBlock(
  lines: readonly string[],
  fromStart: number,
  fromEnd: number,
  insertBefore: number,
): string[] {
  const block = lines.slice(fromStart - 1, fromEnd);
  const remaining = [...lines.slice(0, fromStart - 1), ...lines.slice(fromEnd)];
  const index = Math.max(0, insertBefore - 1);
  remaining.splice(index, 0, ...block);
  return remaining;
}
