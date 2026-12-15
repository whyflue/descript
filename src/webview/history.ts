import type { Annotation } from '../shared/model';

interface HistoryEntry {
  annotations: Annotation[];
  label: string;
  at: number;
}

const HISTORY_LIMIT = 120;

/**
 * Snapshot-based annotation history. Annotations are treated as immutable, so
 * storing the array reference is enough and keeps undo fast even for large
 * drawings.
 */
export class AnnotationHistory {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private lastPushAt = 0;
  private lastLabel = '';

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string {
    return this.undoStack[this.undoStack.length - 1]?.label ?? '';
  }

  get redoLabel(): string {
    return this.redoStack[this.redoStack.length - 1]?.label ?? '';
  }

  /**
   * Coalesce rapid changes with the same label (for example, dragging a slider)
   * into a single undo step.
   */
  push(annotations: readonly Annotation[], label: string, coalesceMs = 700): void {
    const now = Date.now();
    if (coalesceMs > 0 && label === this.lastLabel && now - this.lastPushAt < coalesceMs && this.undoStack.length > 0) {
      this.lastPushAt = now;
      this.redoStack = [];
      return;
    }
    this.undoStack.push({ annotations: [...annotations], label, at: now });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.lastPushAt = now;
    this.lastLabel = label;
  }

  undo(current: readonly Annotation[]): Annotation[] | undefined {
    const entry = this.undoStack.pop();
    if (!entry) return undefined;
    this.redoStack.push({ annotations: [...current], label: entry.label, at: Date.now() });
    this.lastPushAt = 0;
    this.lastLabel = '';
    return entry.annotations;
  }

  redo(current: readonly Annotation[]): Annotation[] | undefined {
    const entry = this.redoStack.pop();
    if (!entry) return undefined;
    this.undoStack.push({ annotations: [...current], label: entry.label, at: Date.now() });
    this.lastPushAt = 0;
    this.lastLabel = '';
    return entry.annotations;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.lastPushAt = 0;
    this.lastLabel = '';
  }
}
