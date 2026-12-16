import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ANNOTATIONS_DIRECTORY,
  GENERATOR,
  SCHEMA_VERSION,
  STORAGE_DIRECTORY,
  type Annotation,
  type AnnotationDocument,
} from '../models/Annotation';
import { formatValidationIssues, validateAnnotationDocument } from '../shared/validation';
import {
  absoluteFromRelative,
  annotationFileRelativePath,
  normalizeRelativePath,
  normalizeStorageDirectory,
} from './paths';

export type StorageLogLevel = 'info' | 'warn' | 'error';

export interface StorageLogger {
  log(level: StorageLogLevel, message: string, detail?: unknown): void;
}

export const silentStorageLogger: StorageLogger = {
  log: () => undefined,
};

export type StorageErrorCode = 'INVALID_PATH' | 'INVALID_DATA' | 'IO';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

export interface AnnotationStorageOptions {
  /** Absolute workspace root. `.descript/` is created inside it. */
  workspaceRoot: string;
  /** Workspace-relative storage directory. Defaults to `.descript`. */
  storageDirectory?: string;
  generator?: string;
  logger?: StorageLogger;
}

export interface LoadResult {
  data: AnnotationDocument | null;
  exists: boolean;
  /** Set when an invalid annotation file was moved aside instead of overwritten. */
  backupPath?: string;
  warning?: string;
}

export interface SaveResult {
  /** Absolute annotation file path, or null when all annotations were removed. */
  filePath: string | null;
  removed: boolean;
  annotationCount: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as NodeJS.ErrnoException).code : undefined;
}

function timestampForFile(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function atomicWrite(filePath: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tempPath, data, 'utf8');
  try {
    await fs.rename(tempPath, filePath);
  } catch (firstError) {
    // Windows can refuse to rename over an existing file. Fall back to a
    // remove-then-rename sequence while keeping the temp file intact.
    try {
      await fs.rm(filePath, { force: true });
      await fs.rename(tempPath, filePath);
    } catch (secondError) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw new StorageError('IO', `Could not write ${filePath}: ${errorMessage(secondError ?? firstError)}`);
    }
  }
}

/**
 * JSON storage for annotations, kept entirely outside source files:
 *
 *   <workspace>/.descript/annotations/<encoded source path>.json
 *
 * Invariants:
 *  - reading never creates directories or files;
 *  - saving zero annotations removes the per-file entry and prunes empty dirs;
 *  - corrupt/invalid files are renamed to `*.corrupt-<timestamp>` and never
 *    silently overwritten;
 *  - writes are atomic (temp file + rename) and serialized per annotation file.
 */
export class AnnotationStorage {
  readonly workspaceRoot: string;
  readonly storageDirectory: string;
  readonly storageRoot: string;
  readonly generator: string;
  private readonly logger: StorageLogger;
  private readonly writeQueues = new Map<string, Promise<unknown>>();

  constructor(options: AnnotationStorageOptions) {
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.storageDirectory = normalizeStorageDirectory(options.storageDirectory ?? STORAGE_DIRECTORY);
    this.storageRoot = absoluteFromRelative(this.workspaceRoot, this.storageDirectory);
    this.generator = options.generator ?? GENERATOR;
    this.logger = options.logger ?? silentStorageLogger;
  }

  /** Absolute path of the annotation JSON file for a workspace-relative source file. */
  annotationFileAbsPath(workspaceRelativePath: string): string {
    const normalized = normalizeRelativePath(workspaceRelativePath);
    if (!normalized) throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    const relative = annotationFileRelativePath(normalized, this.storageDirectory);
    if (!relative) throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    return absoluteFromRelative(this.workspaceRoot, relative);
  }

  /** Load annotations for a source file. Never creates files or directories. */
  async load(workspaceRelativePath: string): Promise<LoadResult> {
    const normalized = normalizeRelativePath(workspaceRelativePath);
    if (!normalized) {
      throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    }
    const filePath = this.annotationFileAbsPath(normalized);
    return this.inspectExisting(filePath, normalized);
  }

  /**
   * Persist annotations for a source file atomically. The annotations array is
   * validated and copied; callers may keep mutating their own array afterwards.
   */
  async save(workspaceRelativePath: string, annotations: readonly Annotation[]): Promise<SaveResult> {
    const normalized = normalizeRelativePath(workspaceRelativePath);
    if (!normalized) {
      throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    }
    const filePath = this.annotationFileAbsPath(normalized);
    const key = path.resolve(filePath);

    if (annotations.length === 0) {
      return this.enqueue(key, async () => {
        // Inspect inside the queue immediately before mutating the entry so a
        // file corrupted externally after an earlier load/save is still moved
        // aside instead of being deleted or overwritten.
        const existing = await this.inspectExisting(filePath, normalized);
        const stillExists = await pathExists(filePath);
        if (stillExists) await fs.rm(filePath, { force: true });
        if (existing.exists) await this.pruneEmptyDirectories(path.dirname(filePath));
        return { filePath: null, removed: existing.exists, annotationCount: 0 };
      });
    }

    const now = new Date().toISOString();
    const document: AnnotationDocument = {
      schemaVersion: SCHEMA_VERSION,
      generator: this.generator,
      document: { path: normalized },
      // Validation below clones every annotation/point into a fresh object.
      annotations: [...annotations],
      updatedAt: now,
    };
    const validation = validateAnnotationDocument(document, { expectedPath: normalized });
    if (!validation.ok) {
      throw new StorageError('INVALID_DATA', `Refusing to write invalid annotations: ${formatValidationIssues(validation.issues)}`);
    }
    const serialized = `${JSON.stringify(validation.value, null, 2)}\n`;

    return this.enqueue(key, async () => {
      // Always inspect the current file before writing. Caching that check
      // would let a file corrupted after load be silently overwritten.
      await this.inspectExisting(filePath, normalized);
      try {
        await atomicWrite(filePath, serialized);
      } catch (error) {
        if (error instanceof StorageError) throw error;
        throw new StorageError('IO', `Could not save annotations for ${normalized}: ${errorMessage(error)}`);
      }
      this.logger.log('info', `Saved ${annotations.length} annotation(s) to ${filePath}`);
      return { filePath, removed: false, annotationCount: annotations.length };
    });
  }

  private async inspectExisting(filePath: string, relativeSourcePath: string): Promise<LoadResult> {
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return { data: null, exists: false };
      }
      throw new StorageError('IO', `Could not read ${filePath}: ${errorMessage(error)}`);
    }

    let parsed: unknown;
    let validation;
    try {
      parsed = JSON.parse(raw) as unknown;
      validation = validateAnnotationDocument(parsed, { expectedPath: relativeSourcePath });
    } catch (error) {
      validation = {
        ok: false as const,
        issues: [{ path: 'root', message: `Invalid JSON: ${errorMessage(error)}` }],
      };
    }

    if (validation.ok) {
      return { data: validation.value, exists: true };
    }

    // Preserve corrupt/unexpected data instead of overwriting it later.
    const backupPath = await this.backupCorrupt(filePath);
    const warning = `Annotation file ${filePath} was invalid (${formatValidationIssues(validation.issues)}). It was moved to ${backupPath}.`;
    this.logger.log('warn', warning);
    return { data: null, exists: true, backupPath, warning };
  }

  private async backupCorrupt(filePath: string): Promise<string> {
    let backupPath = `${filePath}.corrupt-${timestampForFile()}`;
    let suffix = 1;
    while (await pathExists(backupPath)) {
      backupPath = `${filePath}.corrupt-${timestampForFile()}-${suffix}`;
      suffix += 1;
    }
    try {
      await fs.rename(filePath, backupPath);
    } catch (renameError) {
      try {
        await fs.copyFile(filePath, backupPath);
        await fs.rm(filePath, { force: true });
      } catch (copyError) {
        throw new StorageError(
          'IO',
          `Could not move corrupt annotation file aside: ${errorMessage(copyError ?? renameError)}`,
        );
      }
    }
    return backupPath;
  }

  private async pruneEmptyDirectories(startDirectory: string): Promise<void> {
    let current = path.resolve(startDirectory);
    const root = path.resolve(this.storageRoot);
    while (current === root || current.startsWith(root + path.sep)) {
      try {
        await fs.rmdir(current);
      } catch {
        break;
      }
      if (current === root) break;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }

  private enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.writeQueues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.writeQueues.set(key, next);
    void next.finally(() => {
      if (this.writeQueues.get(key) === next) this.writeQueues.delete(key);
    });
    return next;
  }
}
