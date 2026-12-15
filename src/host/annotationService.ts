import * as vscode from 'vscode';
import { splitLines, validateAnchors } from '../core/anchoring';
import type { Annotation, ManifestFileEntry } from '../shared/model';
import type { ValidationIssue } from '../shared/validation';
import { AnnotationStore, StorageError, type AssetSaveResult } from '../storage/store';
import type { DescriptLogger } from './logger';
import { annotationAssetUri, relativeWorkspacePath, storageDirectory, workspaceFolderFor } from './util';

export interface AnnotationLoadResult {
  annotations: Annotation[];
  exists: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  backupPath?: string;
  /** True when anchor validation or sanitizing changed the persisted payload. */
  repaired: boolean;
}

export interface WorkspaceFileEntry extends ManifestFileEntry {
  folder: vscode.WorkspaceFolder;
}

/**
 * Owns one AnnotationStore per workspace folder/storage directory and
 * serializes writes so the manifest cannot race.
 */
export class AnnotationService implements vscode.Disposable {
  private readonly stores = new Map<string, AnnotationStore>();
  private readonly writeQueues = new Map<string, Promise<unknown>>();
  private readonly countCache = new Map<string, ManifestFileEntry>();
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  readonly onDidChange = this.changeEmitter.event;

  constructor(private readonly logger: DescriptLogger) {
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.stores.clear();
        this.countCache.clear();
        this.touch();
      }),
    );
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('descript.storageDirectory') || event.affectsConfiguration('descript.maxAssetSizeMB')) {
          this.stores.clear();
          this.countCache.clear();
          this.touch();
        }
      }),
    );
  }

  folderFor(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
    return workspaceFolderFor(uri);
  }

  storeFor(folder: vscode.WorkspaceFolder): AnnotationStore {
    const directory = storageDirectory();
    const maxAssetMB = vscode.workspace.getConfiguration('descript', folder.uri).get<number>('maxAssetSizeMB', 15);
    const key = `${folder.uri.toString()}\u0000${directory}\u0000${maxAssetMB}`;
    let store = this.stores.get(key);
    if (!store) {
      store = new AnnotationStore({
        workspaceRoot: folder.uri.fsPath,
        storageDirectory: directory,
        generator: 'descript/0.1.0',
        maxAssetBytes: Math.max(1, maxAssetMB) * 1024 * 1024,
        logger: this.logger,
      });
      this.stores.set(key, store);
    }
    return store;
  }

  async load(document: vscode.TextDocument): Promise<AnnotationLoadResult> {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) {
      throw new Error('Descript requires the file to be inside an open workspace folder.');
    }
    const relative = relativeWorkspacePath(folder, document.uri);
    if (!relative) {
      throw new Error('Descript can only annotate files inside the workspace.');
    }
    const store = this.storeFor(folder);
    const loaded = await store.load(relative);
    if (!loaded.data) {
      return {
        annotations: [],
        exists: loaded.exists,
        errors: loaded.errors,
        warnings: loaded.warnings,
        backupPath: loaded.backupPath,
        repaired: false,
      };
    }
    const lines = splitLines(document.getText());
    const resolved = validateAnchors(loaded.data.annotations, lines);
    const repaired = resolved.changedIds.length > 0 || loaded.errors.length > 0;
    this.rememberCount(folder, relative, {
      path: relative,
      annotationCount: resolved.annotations.length,
      orphanedCount: resolved.annotations.filter((annotation) => annotation.anchor.orphaned).length,
      updatedAt: loaded.data.updatedAt,
    });
    if (loaded.errors.length > 0) {
      this.logger.warn(
        `Repaired annotation data for ${relative}: ${loaded.errors.map((issue) => issue.message).join('; ')}`,
      );
    }
    return {
      annotations: resolved.annotations,
      exists: loaded.exists,
      errors: loaded.errors,
      warnings: loaded.warnings,
      backupPath: loaded.backupPath,
      repaired,
    };
  }

  save(document: vscode.TextDocument, annotations: readonly Annotation[]): Promise<void> {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) return Promise.reject(new Error('The document is not inside a workspace folder.'));
    const relative = relativeWorkspacePath(folder, document.uri);
    if (!relative) return Promise.reject(new Error('The document is not inside the workspace.'));
    const store = this.storeFor(folder);
    const key = `${folder.uri.toString()}\u0000${relative}`;
    const task = async (): Promise<void> => {
      try {
        await store.save(relative, document.languageId, annotations);
        this.rememberCount(folder, relative, {
          path: relative,
          annotationCount: annotations.length,
          orphanedCount: annotations.filter((annotation) => annotation.anchor.orphaned).length,
          updatedAt: new Date().toISOString(),
        });
        this.touch();
      } catch (error) {
        this.logger.error(`Could not save annotations for ${relative}`, error);
        throw error;
      }
    };
    const previous = this.writeQueues.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    this.writeQueues.set(
      key,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  async saveAsset(
    document: vscode.TextDocument,
    dataBase64: string,
    declaredMime: string,
    fileName?: string,
  ): Promise<AssetSaveResult> {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) throw new Error('The document is not inside a workspace folder.');
    const data = Buffer.from(dataBase64, 'base64');
    if (data.length === 0) throw new StorageError('UNSUPPORTED_ASSET', 'The image is empty.');
    return this.storeFor(folder).saveAsset(data, declaredMime, fileName);
  }

  async saveAssetFile(document: vscode.TextDocument, file: vscode.Uri): Promise<AssetSaveResult> {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) throw new Error('The document is not inside a workspace folder.');
    const data = await vscode.workspace.fs.readFile(file);
    return this.storeFor(folder).saveAsset(Buffer.from(data), '', file.path.split('/').pop());
  }

  assetUri(webview: vscode.Webview, document: vscode.TextDocument, assetPath: string): string | undefined {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) return undefined;
    try {
      return webview.asWebviewUri(annotationAssetUri(folder, assetPath)).toString();
    } catch {
      return undefined;
    }
  }

  async listFiles(folder?: vscode.WorkspaceFolder): Promise<WorkspaceFileEntry[]> {
    const folders = folder ? [folder] : vscode.workspace.workspaceFolders ?? [];
    const entries: WorkspaceFileEntry[] = [];
    for (const current of folders) {
      try {
        const files = await this.storeFor(current).listFiles();
        for (const file of files) {
          entries.push({ ...file, folder: current });
          this.rememberCount(current, file.path, file);
        }
      } catch (error) {
        this.logger.error(`Could not list annotations for ${current.name}`, error);
      }
    }
    entries.sort((a, b) => {
      const folderOrder = a.folder.uri.toString().localeCompare(b.folder.uri.toString());
      return folderOrder !== 0 ? folderOrder : a.path.localeCompare(b.path);
    });
    return entries;
  }

  async loadFile(folder: vscode.WorkspaceFolder, relativePath: string): Promise<Annotation[]> {
    const loaded = await this.storeFor(folder).load(relativePath);
    return loaded.data?.annotations ?? [];
  }

  async cleanupAssets(folder?: vscode.WorkspaceFolder): Promise<{ removed: number; kept: number; failed: number }> {
    const folders = folder ? [folder] : vscode.workspace.workspaceFolders ?? [];
    let removed = 0;
    let kept = 0;
    let failed = 0;
    for (const current of folders) {
      try {
        const result = await this.storeFor(current).cleanupAssets();
        removed += result.removed.length;
        kept += result.kept;
        failed += result.failed.length;
      } catch (error) {
        this.logger.error(`Could not clean assets in ${current.name}`, error);
        throw error;
      }
    }
    this.touch();
    return { removed, kept, failed };
  }

  async removeDataForMissingFiles(folder?: vscode.WorkspaceFolder): Promise<string[]> {
    const folders = folder ? [folder] : vscode.workspace.workspaceFolders ?? [];
    const removed: string[] = [];
    for (const current of folders) {
      const missing = await this.storeFor(current).removeDataForMissingFiles();
      removed.push(...missing.map((entry) => `${current.name}/${entry}`));
    }
    this.touch();
    return removed;
  }

  async moveForRename(oldUri: vscode.Uri, newUri: vscode.Uri): Promise<void> {
    const oldFolder = workspaceFolderFor(oldUri);
    const newFolder = workspaceFolderFor(newUri);
    if (!oldFolder || !newFolder || oldFolder.uri.toString() !== newFolder.uri.toString()) {
      this.logger.info('Skipped moving annotation data across workspace folders.');
      return;
    }
    const oldRelative = relativeWorkspacePath(oldFolder, oldUri);
    const newRelative = relativeWorkspacePath(newFolder, newUri);
    if (!oldRelative || !newRelative) return;
    const result = await this.storeFor(oldFolder).moveForRename(oldRelative, newRelative);
    if (result.moved > 0) {
      this.logger.info(`Moved annotation data for ${result.moved} file(s).`);
      this.touch();
    }
  }

  countForDocument(document: vscode.TextDocument): ManifestFileEntry | undefined {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) return undefined;
    const relative = relativeWorkspacePath(folder, document.uri);
    if (!relative) return undefined;
    return this.countCache.get(this.countKey(folder, relative));
  }

  countsForFolder(folder: vscode.WorkspaceFolder): ManifestFileEntry[] {
    const prefix = `${folder.uri.toString()}\u0000`;
    return [...this.countCache.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([, entry]) => entry);
  }

  rememberAnnotations(document: vscode.TextDocument, annotations: readonly Annotation[]): void {
    const folder = workspaceFolderFor(document.uri);
    if (!folder) return;
    const relative = relativeWorkspacePath(folder, document.uri);
    if (!relative) return;
    this.rememberCount(folder, relative, {
      path: relative,
      annotationCount: annotations.length,
      orphanedCount: annotations.filter((annotation) => annotation.anchor.orphaned).length,
      updatedAt: new Date().toISOString(),
    });
  }

  private rememberCount(folder: vscode.WorkspaceFolder, relative: string, entry: ManifestFileEntry): void {
    const key = this.countKey(folder, relative);
    if (entry.annotationCount <= 0) this.countCache.delete(key);
    else this.countCache.set(key, entry);
  }

  private countKey(folder: vscode.WorkspaceFolder, relative: string): string {
    return `${folder.uri.toString()}\u0000${relative}`;
  }

  touch(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.changeEmitter.fire();
    }, 150);
  }

  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    for (const disposable of this.disposables) disposable.dispose();
    this.changeEmitter.dispose();
  }
}
