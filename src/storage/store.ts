import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ASSETS_DIRECTORY,
  FILE_SUFFIX,
  FILES_DIRECTORY,
  MANIFEST_SCHEMA_VERSION,
  MAX_ASSET_BYTES,
  SCHEMA_VERSION,
  type Annotation,
  type DocumentInfo,
  type FileAnnotationData,
  type Manifest,
  type ManifestFileEntry,
} from '../shared/model';
import { nowIso } from '../shared/model';
import {
  type ValidationIssue,
  formatValidationIssues,
  sanitizeAssetPath,
  validateAnnotationPayload,
  validateFileAnnotationData,
  validateManifest,
} from '../shared/validation';
import {
  absoluteFromRelative,
  annotationFileRelativePath,
  basenameWithoutExtension,
  normalizeRelativePath,
  normalizeStorageDirectory,
  sourcePathFromAnnotationFile,
} from './paths';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StoreLogger {
  debug(message: string, detail?: unknown): void;
  info(message: string, detail?: unknown): void;
  warn(message: string, detail?: unknown): void;
  error(message: string, detail?: unknown): void;
}

export const silentLogger: StoreLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export type StorageErrorCode =
  | 'INVALID_PATH'
  | 'INVALID_DATA'
  | 'FILE_TOO_LARGE'
  | 'ASSET_TOO_LARGE'
  | 'UNSUPPORTED_ASSET'
  | 'CLEANUP_UNSAFE'
  | 'IO';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

export interface AnnotationStoreOptions {
  workspaceRoot: string;
  storageDirectory?: string;
  generator?: string;
  maxAssetBytes?: number;
  logger?: StoreLogger;
}

export interface LoadResult {
  data: FileAnnotationData | null;
  exists: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  backupPath?: string;
  sizeBytes?: number;
}

export interface SaveResult {
  filePath: string | null;
  removed: boolean;
  annotationCount: number;
}

export interface AssetSaveResult {
  assetPath: string;
  mime: string;
  bytes: number;
  existed: boolean;
}

export interface CleanupAssetsResult {
  removed: string[];
  kept: number;
  failed: Array<{ assetPath: string; message: string }>;
}

export interface ScannedAnnotationFile {
  sourcePath: string;
  absolutePath: string;
  relativeToStorage: string;
}

const MAX_ANNOTATION_FILE_BYTES = 25 * 1024 * 1024;
const GENERATOR = 'descript/0.1.0';
const GITIGNORE_CONTENT = '*.tmp\n*.corrupt-*\n';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function timestampForFile(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

async function atomicWrite(filePath: string, data: string | Buffer): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tempPath, data);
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

function sniffImageMime(data: Buffer): { mime: string; extension: string } | undefined {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: 'image/png', extension: 'png' };
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mime: 'image/jpeg', extension: 'jpg' };
  }
  if (data.length >= 6) {
    const header = data.subarray(0, 6).toString('ascii');
    if (header === 'GIF87a' || header === 'GIF89a') {
      return { mime: 'image/gif', extension: 'gif' };
    }
  }
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', extension: 'webp' };
  }
  return undefined;
}

function safeAssetBaseName(fileName: string | undefined): string {
  const raw = basenameWithoutExtension(fileName ?? 'image')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 32);
  if (!raw || raw === 'image' || raw === 'blob') return 'image';
  if (raw === 'screenshot' || raw === 'screen-shot') return 'screenshot';
  return raw;
}

export class AnnotationStore {
  readonly workspaceRoot: string;
  readonly storageDirectory: string;
  readonly storageRoot: string;
  readonly generator: string;
  readonly maxAssetBytes: number;
  private readonly logger: StoreLogger;
  private manifestQueue: Promise<unknown> = Promise.resolve();

  constructor(options: AnnotationStoreOptions) {
    this.workspaceRoot = path.resolve(options.workspaceRoot);
    this.storageDirectory = normalizeStorageDirectory(options.storageDirectory);
    this.storageRoot = absoluteFromRelative(this.workspaceRoot, this.storageDirectory);
    this.generator = options.generator ?? GENERATOR;
    this.maxAssetBytes = options.maxAssetBytes ?? MAX_ASSET_BYTES;
    this.logger = options.logger ?? silentLogger;
  }

  // -------------------------------------------------------------------------
  // Paths
  // -------------------------------------------------------------------------

  annotationFileAbsPath(workspaceRelativePath: string): string {
    const rel = annotationFileRelativePath(workspaceRelativePath, this.storageDirectory);
    if (!rel) throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    return absoluteFromRelative(this.workspaceRoot, rel);
  }

  assetFileAbsPath(assetPath: string): string {
    const clean = sanitizeAssetPath(assetPath);
    if (!clean) throw new StorageError('INVALID_PATH', `Invalid asset path: ${assetPath}`);
    return absoluteFromRelative(this.storageRoot, clean);
  }

  private filesRoot(): string {
    return path.join(this.storageRoot, FILES_DIRECTORY);
  }

  private assetsRoot(): string {
    return path.join(this.storageRoot, ASSETS_DIRECTORY);
  }

  private manifestPath(): string {
    return path.join(this.storageRoot, 'manifest.json');
  }

  private async ensureStorageMarkers(): Promise<void> {
    await fs.mkdir(this.storageRoot, { recursive: true });
    const gitignore = path.join(this.storageRoot, '.gitignore');
    try {
      await fs.access(gitignore);
    } catch {
      await fs.writeFile(gitignore, GITIGNORE_CONTENT, 'utf8');
    }
  }

  // -------------------------------------------------------------------------
  // Loading & saving annotation files
  // -------------------------------------------------------------------------

  async load(workspaceRelativePath: string): Promise<LoadResult> {
    const normalized = normalizeRelativePath(workspaceRelativePath);
    if (!normalized) {
      return {
        data: null,
        exists: false,
        errors: [{ path: 'document.path', message: `Invalid workspace-relative path: ${workspaceRelativePath}` }],
        warnings: [],
      };
    }
    const filePath = this.annotationFileAbsPath(normalized);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch (error) {
      if (isNotFound(error)) return { data: null, exists: false, errors: [], warnings: [] };
      return {
        data: null,
        exists: false,
        errors: [{ path: '$', message: `Could not read annotation file: ${errorMessage(error)}` }],
        warnings: [],
      };
    }
    if (!stat.isFile()) {
      return { data: null, exists: false, errors: [], warnings: [] };
    }
    if (stat.size > MAX_ANNOTATION_FILE_BYTES) {
      const backupPath = await this.backupFile(filePath);
      return {
        data: null,
        exists: true,
        sizeBytes: stat.size,
        backupPath,
        errors: [{ path: '$', message: `Annotation file is too large (${Math.round(stat.size / 1024 / 1024)} MB).` }],
        warnings: [],
      };
    }
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      return {
        data: null,
        exists: true,
        errors: [{ path: '$', message: `Could not read annotation file: ${errorMessage(error)}` }],
        warnings: [],
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      const backupPath = await this.backupFile(filePath);
      return {
        data: null,
        exists: true,
        sizeBytes: stat.size,
        backupPath,
        errors: [{ path: '$', message: `Annotation file contains invalid JSON (${errorMessage(error)}). A backup was created.` }],
        warnings: [],
      };
    }
    const validation = validateFileAnnotationData(parsed, normalized);
    if (!validation.value) {
      const backupPath = await this.backupFile(filePath);
      return {
        data: null,
        exists: true,
        sizeBytes: stat.size,
        backupPath,
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }
    const hasErrors = validation.errors.length > 0;
    let backupPath: string | undefined;
    if (hasErrors) {
      // Preserve the original before any repaired version is written.
      backupPath = await this.backupFile(filePath);
    }
    const data: FileAnnotationData = {
      ...validation.value,
      document: {
        ...validation.value.document,
        path: normalized,
      },
    };
    return {
      data,
      exists: true,
      sizeBytes: stat.size,
      backupPath,
      errors: validation.errors,
      warnings: validation.warnings,
    };
  }

  private async backupFile(filePath: string): Promise<string | undefined> {
    try {
      const backupPath = `${filePath}.corrupt-${timestampForFile()}`;
      await fs.copyFile(filePath, backupPath);
      this.logger.warn(`Backed up annotation data to ${backupPath}`);
      return backupPath;
    } catch (error) {
      this.logger.error(`Could not back up ${filePath}: ${errorMessage(error)}`);
      return undefined;
    }
  }

  async save(workspaceRelativePath: string, languageId: string, annotations: readonly Annotation[]): Promise<SaveResult> {
    const normalized = normalizeRelativePath(workspaceRelativePath);
    if (!normalized) throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    const validation = validateAnnotationPayload(annotations);
    if (!validation.ok || !validation.value) {
      throw new StorageError('INVALID_DATA', `Refusing to save invalid annotations: ${formatValidationIssues(validation.errors)}`);
    }
    const filePath = this.annotationFileAbsPath(normalized);
    if (validation.value.length === 0) {
      await this.remove(normalized);
      return { filePath: null, removed: true, annotationCount: 0 };
    }
    const data: FileAnnotationData = {
      schemaVersion: SCHEMA_VERSION,
      generator: this.generator,
      document: { path: normalized, languageId: languageId || 'plaintext' } satisfies DocumentInfo,
      annotations: validation.value,
      updatedAt: nowIso(),
    };
    await this.ensureStorageMarkers();
    await atomicWrite(filePath, `${JSON.stringify(data, null, 2)}\n`);
    await this.updateManifestForSave(normalized, validation.value, data.updatedAt);
    return { filePath, removed: false, annotationCount: validation.value.length };
  }

  async remove(workspaceRelativePath: string): Promise<void> {
    const normalized = normalizeRelativePath(workspaceRelativePath);
    if (!normalized) throw new StorageError('INVALID_PATH', `Invalid workspace-relative path: ${workspaceRelativePath}`);
    const filePath = this.annotationFileAbsPath(normalized);
    await fs.rm(filePath, { force: true }).catch((error) => {
      if (!isNotFound(error)) throw new StorageError('IO', `Could not remove ${filePath}: ${errorMessage(error)}`);
    });
    await this.updateManifestForRemove(normalized);
    await this.pruneStorageIfEmpty();
  }

  // -------------------------------------------------------------------------
  // Scanning & manifest
  // -------------------------------------------------------------------------

  async scanAnnotationFiles(): Promise<ScannedAnnotationFile[]> {
    const results: ScannedAnnotationFile[] = [];
    const filesRoot = this.filesRoot();
    const walk = async (directory: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (isNotFound(error)) return;
        throw error;
      }
      for (const entry of entries) {
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await walk(absolutePath);
        } else if (entry.isFile() && entry.name.endsWith(FILE_SUFFIX)) {
          const relativeToStorage = path.relative(this.storageRoot, absolutePath).split(path.sep).join('/');
          const relativeToWorkspace = path.relative(this.workspaceRoot, absolutePath).split(path.sep).join('/');
          const sourcePath = sourcePathFromAnnotationFile(relativeToWorkspace, this.storageDirectory);
          if (sourcePath) results.push({ sourcePath, absolutePath, relativeToStorage });
        }
      }
    };
    await walk(filesRoot);
    results.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));
    return results;
  }

  private readManifest(): Promise<Manifest | null> {
    return this.enqueueManifest(async () => this.readManifestUnsafe());
  }

  private async readManifestUnsafe(): Promise<Manifest | null> {
    try {
      const raw = await fs.readFile(this.manifestPath(), 'utf8');
      const parsed = JSON.parse(raw);
      const validation = validateManifest(parsed);
      return validation.value ?? null;
    } catch {
      return null;
    }
  }

  private async writeManifestUnsafe(manifest: Manifest): Promise<void> {
    if (manifest.files.length === 0) {
      await fs.rm(this.manifestPath(), { force: true }).catch(() => undefined);
      return;
    }
    await this.ensureStorageMarkers();
    const sorted: Manifest = {
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      generator: manifest.generator || 'descript',
      updatedAt: nowIso(),
      files: [...manifest.files].sort((a, b) => a.path.localeCompare(b.path)),
    };
    await atomicWrite(this.manifestPath(), `${JSON.stringify(sorted, null, 2)}\n`);
  }

  private enqueueManifest<T>(task: () => Promise<T>): Promise<T> {
    const run = this.manifestQueue.then(task, task);
    this.manifestQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private updateManifestForSave(workspaceRelativePath: string, annotations: readonly Annotation[], updatedAt: string): Promise<void> {
    return this.enqueueManifest(async () => {
      const manifest = (await this.readManifestUnsafe()) ?? { schemaVersion: MANIFEST_SCHEMA_VERSION, generator: 'descript', updatedAt: nowIso(), files: [] };
      const entry: ManifestFileEntry = {
        path: workspaceRelativePath,
        annotationCount: annotations.length,
        orphanedCount: annotations.filter((annotation) => annotation.anchor.orphaned).length,
        updatedAt,
      };
      const files = manifest.files.filter((file) => file.path !== workspaceRelativePath);
      files.push(entry);
      await this.writeManifestUnsafe({ ...manifest, files });
    });
  }

  private updateManifestForRemove(workspaceRelativePath: string): Promise<void> {
    return this.enqueueManifest(async () => {
      const manifest = await this.readManifestUnsafe();
      if (!manifest) return;
      const files = manifest.files.filter((file) => file.path !== workspaceRelativePath);
      await this.writeManifestUnsafe({ ...manifest, files });
    });
  }

  private async countAnnotationsInFile(absolutePath: string): Promise<{ annotationCount: number; orphanedCount: number; updatedAt: string }> {
    try {
      const raw = await fs.readFile(absolutePath, 'utf8');
      const parsed = JSON.parse(raw) as { annotations?: unknown; updatedAt?: unknown };
      const annotations = Array.isArray(parsed.annotations) ? parsed.annotations : [];
      const orphaned = annotations.filter(
        (entry) => typeof entry === 'object' && entry !== null && (entry as { anchor?: { orphaned?: unknown } }).anchor?.orphaned === true,
      ).length;
      return {
        annotationCount: annotations.length,
        orphanedCount: orphaned,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : nowIso(),
      };
    } catch {
      return { annotationCount: 0, orphanedCount: 0, updatedAt: nowIso() };
    }
  }

  private async rebuildManifestUnsafe(): Promise<Manifest> {
    const scanned = await this.scanAnnotationFiles();
    const files: ManifestFileEntry[] = [];
    for (const file of scanned) {
      const counts = await this.countAnnotationsInFile(file.absolutePath);
      files.push({ path: file.sourcePath, ...counts });
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    const manifest: Manifest = {
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      generator: 'descript',
      updatedAt: nowIso(),
      files,
    };
    await this.writeManifestUnsafe(manifest);
    return manifest;
  }

  async listFiles(): Promise<ManifestFileEntry[]> {
    const scanned = await this.scanAnnotationFiles();
    if (scanned.length === 0) {
      // Keep the manifest honest even if files were deleted outside VS Code.
      await this.enqueueManifest(async () => {
        await this.writeManifestUnsafe({ schemaVersion: MANIFEST_SCHEMA_VERSION, generator: 'descript', updatedAt: nowIso(), files: [] });
      });
      return [];
    }
    const manifest = await this.readManifest();
    if (manifest) {
      const manifestPaths = new Set(manifest.files.map((file) => file.path));
      const scannedPaths = new Set(scanned.map((file) => file.sourcePath));
      if (manifestPaths.size === scannedPaths.size && [...scannedPaths].every((entry) => manifestPaths.has(entry))) {
        return manifest.files;
      }
    }
    const rebuilt = await this.enqueueManifest(async () => this.rebuildManifestUnsafe());
    return rebuilt.files;
  }

  async rebuildManifest(): Promise<Manifest> {
    return this.enqueueManifest(async () => this.rebuildManifestUnsafe());
  }

  // -------------------------------------------------------------------------
  // Assets
  // -------------------------------------------------------------------------

  async saveAsset(data: Buffer, _declaredMime: string, fileName?: string): Promise<AssetSaveResult> {
    if (data.length === 0) throw new StorageError('UNSUPPORTED_ASSET', 'The image is empty.');
    if (data.length > this.maxAssetBytes) {
      throw new StorageError(
        'ASSET_TOO_LARGE',
        `Image is too large (${(data.length / 1024 / 1024).toFixed(1)} MB). The limit is ${(this.maxAssetBytes / 1024 / 1024).toFixed(0)} MB.`,
      );
    }
    const sniffed = sniffImageMime(data);
    if (!sniffed) {
      throw new StorageError('UNSUPPORTED_ASSET', 'Only PNG, JPEG, GIF and WebP images are supported.');
    }
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 16);
    await this.ensureStorageMarkers();
    await fs.mkdir(this.assetsRoot(), { recursive: true });
    // Content-addressed dedupe: the same image is stored once even when it is
    // pasted or imported again under a different file name.
    let existingName: string | undefined;
    try {
      const entries = await fs.readdir(this.assetsRoot());
      existingName = entries.find((entry) => entry.startsWith(`${hash}-`));
    } catch {
      existingName = undefined;
    }
    const base = safeAssetBaseName(fileName);
    const assetPath = `${ASSETS_DIRECTORY}/${existingName ?? `${hash}-${base}.${sniffed.extension}`}`;
    const absolutePath = this.assetFileAbsPath(assetPath);
    const existed = existingName !== undefined;
    if (!existed) {
      await atomicWrite(absolutePath, data);
    }
    return { assetPath, mime: sniffed.mime, bytes: data.length, existed };
  }

  async readAsset(assetPath: string): Promise<Buffer | undefined> {
    const clean = sanitizeAssetPath(assetPath);
    if (!clean) return undefined;
    try {
      return await fs.readFile(this.assetFileAbsPath(clean));
    } catch {
      return undefined;
    }
  }

  async assetExists(assetPath: string): Promise<boolean> {
    const clean = sanitizeAssetPath(assetPath);
    if (!clean) return false;
    return pathExists(this.assetFileAbsPath(clean));
  }

  async cleanupAssets(): Promise<CleanupAssetsResult> {
    const scanned = await this.scanAnnotationFiles();
    const referenced = new Set<string>();
    for (const file of scanned) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await fs.readFile(file.absolutePath, 'utf8'));
      } catch (error) {
        throw new StorageError(
          'CLEANUP_UNSAFE',
          `Cannot clean assets while ${file.relativeToStorage} is unreadable (${errorMessage(error)}).`,
        );
      }
      const annotations = typeof parsed === 'object' && parsed !== null ? (parsed as { annotations?: unknown }).annotations : undefined;
      if (!Array.isArray(annotations)) {
        throw new StorageError('CLEANUP_UNSAFE', `Cannot clean assets while ${file.relativeToStorage} has an unexpected format.`);
      }
      for (const annotation of annotations) {
        if (typeof annotation !== 'object' || annotation === null) continue;
        const candidate = annotation as { kind?: unknown; assetPath?: unknown };
        if (candidate.kind !== 'image') continue;
        const clean = sanitizeAssetPath(candidate.assetPath);
        if (clean) referenced.add(clean);
      }
    }
    let entries: string[] = [];
    try {
      entries = await fs.readdir(this.assetsRoot());
    } catch (error) {
      if (!isNotFound(error)) throw new StorageError('IO', `Could not list assets: ${errorMessage(error)}`);
    }
    const removed: string[] = [];
    const failed: Array<{ assetPath: string; message: string }> = [];
    let kept = 0;
    for (const entry of entries) {
      const assetPath = `${ASSETS_DIRECTORY}/${entry}`;
      if (!sanitizeAssetPath(assetPath)) continue;
      if (referenced.has(assetPath)) {
        kept += 1;
        continue;
      }
      try {
        await fs.rm(path.join(this.assetsRoot(), entry), { force: true });
        removed.push(assetPath);
      } catch (error) {
        failed.push({ assetPath, message: errorMessage(error) });
      }
    }
    await this.pruneStorageIfEmpty();
    return { removed, kept, failed };
  }

  // -------------------------------------------------------------------------
  // Maintenance
  // -------------------------------------------------------------------------

  private async removeEmptyDirectories(directory: string): Promise<boolean> {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return false;
    }
    let empty = true;
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const childEmpty = await this.removeEmptyDirectories(path.join(directory, entry.name));
        if (!childEmpty) empty = false;
      } else {
        empty = false;
      }
    }
    if (empty) {
      await fs.rmdir(directory).catch(() => undefined);
    }
    return empty;
  }

  async pruneStorageIfEmpty(): Promise<boolean> {
    await this.removeEmptyDirectories(this.filesRoot());
    await this.removeEmptyDirectories(this.assetsRoot());
    const [scanned, assetEntries] = await Promise.all([
      this.scanAnnotationFiles(),
      fs.readdir(this.assetsRoot()).catch(() => [] as string[]),
    ]);
    if (scanned.length > 0) return false;
    const assetFiles = assetEntries.filter((entry) => sanitizeAssetPath(`${ASSETS_DIRECTORY}/${entry}`));
    if (assetFiles.length > 0) return false;
    let rootEntries;
    try {
      rootEntries = await fs.readdir(this.storageRoot, { withFileTypes: true });
    } catch {
      return false;
    }
    const removable = new Set(['.gitignore', 'manifest.json', FILES_DIRECTORY, ASSETS_DIRECTORY]);
    for (const entry of rootEntries) {
      if (!removable.has(entry.name)) return false;
      if (entry.isDirectory()) {
        try {
          const children = await fs.readdir(path.join(this.storageRoot, entry.name));
          if (children.length > 0) return false;
        } catch {
          return false;
        }
      }
    }
    try {
      await fs.rm(this.storageRoot, { recursive: true, force: true });
      return true;
    } catch (error) {
      this.logger.warn(`Could not prune empty storage directory: ${errorMessage(error)}`);
      return false;
    }
  }

  async listMissingSourceFiles(): Promise<string[]> {
    const files = await this.listFiles();
    const missing: string[] = [];
    for (const file of files) {
      try {
        const stat = await fs.stat(absoluteFromRelative(this.workspaceRoot, file.path));
        if (!stat.isFile()) missing.push(file.path);
      } catch {
        missing.push(file.path);
      }
    }
    return missing;
  }

  async removeDataForMissingFiles(): Promise<string[]> {
    const missing = await this.listMissingSourceFiles();
    for (const file of missing) {
      await this.remove(file);
    }
    return missing;
  }

  /**
   * Move annotation data when source files or folders are renamed inside
   * VS Code. Assets are content-addressed and do not need to move.
   */
  async moveForRename(oldRelativePath: string, newRelativePath: string): Promise<{ moved: number; targets: string[] }> {
    const oldRel = normalizeRelativePath(oldRelativePath);
    const newRel = normalizeRelativePath(newRelativePath);
    if (!oldRel || !newRel) throw new StorageError('INVALID_PATH', 'Invalid rename path.');
    if (oldRel === newRel) return { moved: 0, targets: [] };
    const scanned = await this.scanAnnotationFiles();
    const matches = scanned.filter((file) => file.sourcePath === oldRel || file.sourcePath.startsWith(`${oldRel}/`));
    let moved = 0;
    const targets: string[] = [];
    for (const file of matches) {
      const targetSourcePath = `${newRel}${file.sourcePath.slice(oldRel.length)}`;
      const loaded = await this.load(file.sourcePath);
      if (!loaded.data) {
        // Preserve unreadable data by moving the raw file beside the new path.
        const targetAbs = this.annotationFileAbsPath(targetSourcePath);
        await fs.mkdir(path.dirname(targetAbs), { recursive: true });
        await fs.rename(file.absolutePath, targetAbs).catch(async () => {
          await fs.copyFile(file.absolutePath, targetAbs);
          await fs.rm(file.absolutePath, { force: true });
        });
        targets.push(targetSourcePath);
        moved += 1;
        continue;
      }
      let annotations: Annotation[] = loaded.data.annotations;
      const targetAbs = this.annotationFileAbsPath(targetSourcePath);
      if (await pathExists(targetAbs)) {
        const existing = await this.load(targetSourcePath);
        if (existing.exists && !existing.data) {
          // Keep a copy of the unreadable destination instead of destroying it.
          await this.backupFile(targetAbs);
        } else if (existing.data) {
          const existingIds = new Set(existing.data.annotations.map((annotation) => annotation.id));
          annotations = [...existing.data.annotations, ...annotations.filter((annotation) => !existingIds.has(annotation.id))];
        }
      }
      await this.save(targetSourcePath, loaded.data.document.languageId, annotations);
      await fs.rm(file.absolutePath, { force: true }).catch(() => undefined);
      await this.updateManifestForRemove(file.sourcePath);
      targets.push(targetSourcePath);
      moved += 1;
    }
    return { moved, targets };
  }

}
