/**
 * Small single-range text diff used for synchronising Monaco and VS Code.
 *
 * Both editors work with UTF-16 strings. A single minimal replacement range is
 * enough for every edit that reaches the other side, including multi-cursor
 * edits (the enclosing range is replaced) and undo/redo. It keeps VS Code's
 * workspace edits small and preserves Monaco's cursor/undo behavior when an
 * external change is applied.
 */

export interface TextDiff {
  /** Start offset in the old text, inclusive. */
  start: number;
  /** End offset in the old text, exclusive. */
  end: number;
  /** Replacement text. */
  text: string;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function diffText(oldText: string, newText: string): TextDiff | null {
  if (oldText === newText) return null;

  const minLength = Math.min(oldText.length, newText.length);
  let prefix = 0;
  while (prefix < minLength && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix += 1;
  }
  // Never split a surrogate pair at the start of the replaced range.
  if (
    prefix > 0 &&
    isHighSurrogate(oldText.charCodeAt(prefix - 1)) &&
    ((prefix < oldText.length && isLowSurrogate(oldText.charCodeAt(prefix))) ||
      (prefix < newText.length && isLowSurrogate(newText.charCodeAt(prefix))))
  ) {
    prefix -= 1;
  }

  const maxSuffix = Math.min(oldText.length - prefix, newText.length - prefix);
  let suffix = 0;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix += 1;
  }
  // Never split a surrogate pair at the end of the replaced range.
  if (
    suffix > 0 &&
    isLowSurrogate(oldText.charCodeAt(oldText.length - suffix)) &&
    isHighSurrogate(oldText.charCodeAt(oldText.length - suffix - 1))
  ) {
    suffix -= 1;
  }

  return {
    start: prefix,
    end: oldText.length - suffix,
    text: newText.slice(prefix, newText.length - suffix),
  };
}

/** Apply a diff produced by `diffText`, useful in tests and diagnostics. */
export function applyTextDiff(text: string, diff: TextDiff | null): string {
  if (!diff) return text;
  return text.slice(0, diff.start) + diff.text + text.slice(diff.end);
}

/**
 * Rebase local edits made on top of `baseText` onto a newer host version.
 *
 * Resyncs happen while the user may already have typed more characters than
 * the single in-flight edit. Replacing the model with the host text would lose
 * those characters, so both sides' single-range diffs are combined. Disjoint
 * changes are applied in order; overlapping changes keep both replacement
 * texts (host first) rather than silently dropping either side. This is a
 * deliberately small merge for the editor sync layer, not a full merge tool.
 */
export function rebaseText(baseText: string, localText: string, hostText: string): string {
  const localDiff = diffText(baseText, localText);
  if (!localDiff) return hostText;

  const hostDiff = diffText(baseText, hostText);
  if (!hostDiff) return localText;

  const localLength = localDiff.end - localDiff.start;
  const hostLength = hostDiff.end - hostDiff.start;

  // Concurrent insertions at the same position are the common conflict while
  // typing. Keep the host insertion first, then the locally typed text.
  if (localLength === 0 && hostLength === 0 && localDiff.start === hostDiff.start) {
    const afterHost = hostDiff.start + hostDiff.text.length;
    return hostText.slice(0, afterHost) + localDiff.text + hostText.slice(afterHost);
  }

  if (localDiff.end <= hostDiff.start) {
    // Local changes are before the host change; their offsets are unchanged.
    return applyTextDiff(hostText, localDiff);
  }

  if (hostDiff.end <= localDiff.start) {
    // Host changes are before the local ones; shift local offsets by the host
    // replacement length.
    const delta = hostDiff.text.length - hostLength;
    return applyTextDiff(hostText, {
      start: localDiff.start + delta,
      end: localDiff.end + delta,
      text: localDiff.text,
    });
  }

  // Overlapping replacements: use the union range and preserve both
  // replacement texts. Every offset in an overlapping union is covered by at
  // least one of the two diffs, so no unchanged base text is lost.
  const start = Math.min(localDiff.start, hostDiff.start);
  const end = Math.max(localDiff.end, hostDiff.end);
  return baseText.slice(0, start) + hostDiff.text + localDiff.text + baseText.slice(end);
}
