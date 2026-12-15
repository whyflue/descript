import * as vscode from 'vscode';
import { AnnotationService } from './host/annotationService';
import { DescriptEditorProvider, VIEW_TYPE } from './host/descriptEditorProvider';
import { DescriptTreeProvider } from './host/explorer';
import { DescriptLogger } from './host/logger';
import { DescriptStatusBar } from './host/status';

let logger: DescriptLogger | undefined;
let provider: DescriptEditorProvider | undefined;
let service: AnnotationService | undefined;
let tree: DescriptTreeProvider | undefined;
let status: DescriptStatusBar | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const channel = vscode.window.createOutputChannel('Descript');
  logger = new DescriptLogger(channel);
  service = new AnnotationService(logger);
  provider = new DescriptEditorProvider(context, service, logger);
  tree = new DescriptTreeProvider(service, logger);
  status = new DescriptStatusBar(provider, service);

  const treeView = vscode.window.createTreeView('descript.annotations', {
    treeDataProvider: tree,
    showCollapseAll: true,
  });

  context.subscriptions.push(
    channel,
    service,
    provider,
    tree,
    status,
    treeView,
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: false },
      supportsMultipleEditorsPerDocument: true,
    }),
  );

  const command = (id: string, handler: (...args: any[]) => unknown): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  };

  command('descript.openCanvas', async (...args: unknown[]) => {
    const uri = asUri(args[0]);
    if (!uri) {
      const session = provider?.getActiveSession();
      if (session) {
        session.panel.reveal();
        return;
      }
    }
    await provider?.openCanvas(uri, false);
  });

  command('descript.openCanvasBeside', async (...args: unknown[]) => {
    await provider?.openCanvas(asUri(args[0]), true);
  });

  command('descript.openAnnotation', async (...args: unknown[]) => {
    const uri = asUri(args[0]);
    const annotationId = typeof args[1] === 'string' ? args[1] : undefined;
    if (!uri) return;
    await provider?.openCanvas(uri, true, { annotationId });
  });

  command('descript.openNativeEditor', () => {
    provider?.openNativeEditor();
  });

  command('descript.toggleDrawingMode', () => {
    postCommand({ type: 'command', command: 'toggleDrawingMode' });
  });

  command('descript.toggleAnnotationLayer', () => {
    postCommand({ type: 'command', command: 'toggleAnnotationLayer' });
  });

  command('descript.undoAnnotation', () => {
    postCommand({ type: 'command', command: 'undo' });
  });

  command('descript.redoAnnotation', () => {
    postCommand({ type: 'command', command: 'redo' });
  });

  command('descript.addImage', async () => {
    await provider?.addImage();
  });

  command('descript.reanchorSelection', async () => {
    await provider?.reanchorActive();
  });

  command('descript.cleanupAssets', async () => {
    if (!service || !vscode.workspace.workspaceFolders?.length) {
      void vscode.window.showInformationMessage('Descript: open a workspace folder first.');
      return;
    }
    try {
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Descript: cleaning up unused images…' },
        () => (service as AnnotationService).cleanupAssets(),
      );
      const failed = result.failed > 0 ? ` ${result.failed} could not be removed.` : '';
      void vscode.window.showInformationMessage(
        `Descript removed ${result.removed} unused image${result.removed === 1 ? '' : 's'}; ${result.kept} still in use.${failed}`,
      );
      tree?.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Descript could not clean up images: ${message}`);
    }
  });

  command('descript.cleanupMissingFiles', async () => {
    if (!service) return;
    const answer = await vscode.window.showWarningMessage(
      'Remove annotation data for source files that no longer exist? This cannot be undone.',
      { modal: true },
      'Remove Data',
    );
    if (answer !== 'Remove Data') return;
    try {
      const removed = await (service as AnnotationService).removeDataForMissingFiles();
      void vscode.window.showInformationMessage(
        removed.length === 0
          ? 'Descript: every annotation file still has a matching source file.'
          : `Descript removed data for ${removed.length} missing source file${removed.length === 1 ? '' : 's'}.`,
      );
      tree?.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Descript could not remove missing file data: ${message}`);
    }
  });

  command('descript.refreshExplorer', () => {
    tree?.refresh();
  });

  command('descript.showOutput', () => {
    channel.show();
  });

  // Keep annotation data in step with file moves and deletions.
  const annotationWatcher = vscode.workspace.createFileSystemWatcher('**/.descript/**/*.descript.json');
  context.subscriptions.push(
    vscode.workspace.onDidRenameFiles(async (event) => {
      if (!service) return;
      for (const file of event.files) {
        try {
          await service.moveForRename(file.oldUri, file.newUri);
        } catch (error) {
          logger?.error(`Could not move annotations for ${file.oldUri.fsPath}`, error);
        }
      }
      tree?.refresh();
    }),
    vscode.workspace.onDidDeleteFiles(() => {
      // Annotation data is intentionally kept when source files disappear so it
      // can be recovered. It is listed under "Remove Data for Missing Files".
      service?.touch();
    }),
    vscode.workspace.onDidCreateFiles(() => {
      service?.touch();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      tree?.refresh();
    }),
    annotationWatcher,
    annotationWatcher.onDidChange(() => service?.touch()),
    annotationWatcher.onDidCreate(() => service?.touch()),
    annotationWatcher.onDidDelete(() => service?.touch()),
  );

  logger.info('Descript activated. Visualize your code.');
}

export function deactivate(): void {
  provider?.dispose();
  service?.dispose();
  tree?.dispose();
  status?.dispose();
  provider = undefined;
  service = undefined;
  tree = undefined;
  status = undefined;
  logger = undefined;
}

function asUri(value: unknown): vscode.Uri | undefined {
  if (value instanceof vscode.Uri) return value;
  if (typeof value === 'object' && value !== null) {
    const candidate = value as { resourceUri?: unknown; uri?: unknown };
    if (candidate.resourceUri instanceof vscode.Uri) return candidate.resourceUri;
    if (candidate.uri instanceof vscode.Uri) return candidate.uri;
  }
  return vscode.window.activeTextEditor?.document.uri;
}

function postCommand(command: { type: 'command'; command: 'toggleDrawingMode' | 'toggleAnnotationLayer' | 'undo' | 'redo' }): void {
  if (!provider?.postCommand(command)) {
    void vscode.window.showInformationMessage('Descript: open a visual canvas first.');
  }
}
