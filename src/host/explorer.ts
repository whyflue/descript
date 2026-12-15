import * as vscode from 'vscode';
import {
  annotationAnchorLabel,
  annotationLabel,
  type Annotation,
} from '../shared/model';
import type { AnnotationService, WorkspaceFileEntry } from './annotationService';
import type { DescriptLogger } from './logger';

export type DescriptNode = DescriptFileNode | DescriptAnnotationNode;

export class DescriptFileNode {
  readonly kind = 'file';
  constructor(
    readonly folder: vscode.WorkspaceFolder,
    readonly entry: WorkspaceFileEntry,
    readonly label: string,
  ) {}
}

export class DescriptAnnotationNode {
  readonly kind = 'annotation';
  constructor(
    readonly folder: vscode.WorkspaceFolder,
    readonly file: DescriptFileNode,
    readonly annotation: Annotation,
  ) {}
}

/**
 * Activity-bar tree: annotation files grouped by workspace folder, with each
 * annotation as a child. Clicking an annotation opens the canvas at its line.
 */
export class DescriptTreeProvider implements vscode.TreeDataProvider<DescriptNode>, vscode.Disposable {
  private readonly changeEmitter = new vscode.EventEmitter<DescriptNode | undefined>();
  private readonly disposables: vscode.Disposable[] = [];

  readonly onDidChangeTreeData = this.changeEmitter.event;

  constructor(
    private readonly service: AnnotationService,
    private readonly logger: DescriptLogger,
  ) {
    this.disposables.push(this.service.onDidChange(() => this.refresh()));
  }

  refresh(): void {
    this.changeEmitter.fire(undefined);
  }

  getTreeItem(element: DescriptNode): vscode.TreeItem {
    if (element.kind === 'file') {
      const item = new vscode.TreeItem(
        element.label,
        element.entry.annotationCount > 0 ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
      );
      const orphaned = element.entry.orphanedCount;
      item.description = orphaned > 0
        ? `${element.entry.annotationCount} annotation${element.entry.annotationCount === 1 ? '' : 's'} · ${orphaned} orphaned`
        : `${element.entry.annotationCount} annotation${element.entry.annotationCount === 1 ? '' : 's'}`;
      item.tooltip = `${element.entry.path}\n${element.entry.annotationCount} annotation(s)\nUpdated ${formatTime(element.entry.updatedAt)}`;
      item.iconPath = new vscode.ThemeIcon(orphaned > 0 ? 'warning' : 'file-media');
      item.contextValue = 'descript.file';
      item.resourceUri = vscode.Uri.joinPath(element.folder.uri, ...element.entry.path.split('/'));
      item.command = {
        command: 'descript.openCanvasBeside',
        title: 'Open Visual Canvas Beside',
        arguments: [item.resourceUri],
      };
      return item;
    }
    const annotation = element.annotation;
    const item = new vscode.TreeItem(annotationLabel(annotation), vscode.TreeItemCollapsibleState.None);
    item.description = annotation.anchor.orphaned
      ? `orphaned · ${annotationAnchorLabel(annotation)}`
      : annotationAnchorLabel(annotation);
    const text = annotation.text?.trim();
    item.tooltip = new vscode.MarkdownString(
      `**${annotationLabel(annotation)}**\n\n${annotationAnchorLabel(annotation)}${
        annotation.anchor.orphaned ? '\n\n_This annotation lost its code anchor._' : ''
      }${text ? `\n\n${escapeMarkdown(text.slice(0, 400))}` : ''}`,
    );
    item.iconPath = new vscode.ThemeIcon(
      annotation.anchor.orphaned ? 'warning' : iconForKind(annotation.kind),
      annotation.anchor.orphaned ? new vscode.ThemeColor('problemsWarningIcon.foreground') : undefined,
    );
    item.contextValue = 'descript.annotation';
    item.command = {
      command: 'descript.openAnnotation',
      title: 'Open Annotation',
      arguments: [element.folder, element.annotation.id],
    };
    return item;
  }

  async getChildren(element?: DescriptNode): Promise<DescriptNode[]> {
    if (!element) {
      try {
        const files = await this.service.listFiles();
        const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
        return files.map((entry) => {
          const label = multiRoot ? `${entry.folder.name}/${entry.path}` : entry.path;
          return new DescriptFileNode(entry.folder, entry, label);
        });
      } catch (error) {
        this.logger.error('Could not load the Descript explorer', error);
        return [];
      }
    }
    if (element.kind === 'file') {
      try {
        const annotations = await this.service.loadFile(element.folder, element.entry.path);
        return annotations
          .slice()
          .sort((a, b) => a.anchor.line - b.anchor.line)
          .map((annotation) => new DescriptAnnotationNode(element.folder, element, annotation));
      } catch (error) {
        this.logger.warn(`Could not load annotations for ${element.entry.path}`, error);
        return [];
      }
    }
    return [];
  }

  getParent(element: DescriptNode): DescriptNode | undefined {
    return element.kind === 'annotation' ? element.file : undefined;
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
    this.changeEmitter.dispose();
  }
}

function iconForKind(kind: Annotation['kind']): string {
  switch (kind) {
    case 'note':
      return 'note';
    case 'text':
      return 'symbol-string';
    case 'image':
      return 'file-media';
    case 'pencil':
      return 'edit';
    case 'line':
    case 'arrow':
      return 'arrow-right';
    case 'rectangle':
      return 'symbol-structure';
    case 'ellipse':
      return 'circle-large-outline';
    default:
      return 'paintcan';
  }
}

function formatTime(value: string): string {
  if (!value) return 'unknown';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!|>]/g, '\\$&');
}
