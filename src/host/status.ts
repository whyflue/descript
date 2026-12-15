import * as vscode from 'vscode';
import type { AnnotationService } from './annotationService';
import type { DescriptEditorProvider } from './descriptEditorProvider';

/**
 * Status bar entry that surfaces annotation counts for the focused canvas or
 * native editor and offers a one-click way back to the canvas.
 */
export class DescriptStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly provider: DescriptEditorProvider,
    private readonly service: AnnotationService,
  ) {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
    this.item.name = 'Descript';
    this.disposables.push(
      this.item,
      this.provider.onDidChange(() => this.update()),
      this.service.onDidChange(() => this.update()),
      vscode.window.onDidChangeActiveTextEditor(() => this.update()),
    );
    this.update();
  }

  update(): void {
    const session = this.provider.activeSessionInfo();
    if (session) {
      const count = session.annotationCount;
      const orphaned = session.orphanedCount;
      const icon = orphaned > 0 ? '$(warning)' : '$(paintcan)';
      this.item.text = `${icon} Descript${count > 0 ? ` ${count}` : ''}`;
      this.item.tooltip = new vscode.MarkdownString(
        `**Descript** — Visualize your code.\n\n${count} annotation${count === 1 ? '' : 's'} in \`${session.fileName}\`${
          orphaned > 0 ? `\n\n$(warning) ${orphaned} annotation${orphaned === 1 ? '' : 's'} lost their code anchor.` : ''
        }${session.readOnly ? '\n\n_Companion mode: edit code in the source editor._' : ''}`,
      );
      this.item.command = { command: 'descript.openCanvas', title: 'Focus Descript Canvas' };
      this.item.backgroundColor = orphaned > 0 ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
      this.item.show();
      return;
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') {
      this.item.hide();
      return;
    }
    const count = this.service.countForDocument(editor.document);
    if (!count || count.annotationCount === 0) {
      this.item.hide();
      return;
    }
    const orphaned = count.orphanedCount;
    this.item.text = `${orphaned > 0 ? '$(warning)' : '$(paintcan)'} Descript ${count.annotationCount}`;
    this.item.tooltip = new vscode.MarkdownString(
      `**Descript** — ${count.annotationCount} annotation${count.annotationCount === 1 ? '' : 's'} in this file${
        orphaned > 0 ? `\n\n$(warning) ${orphaned} orphaned.` : ''
      }\n\nClick to open the visual canvas beside the editor.`,
    );
    this.item.command = { command: 'descript.openCanvasBeside', title: 'Open Descript Canvas Beside' };
    this.item.backgroundColor = orphaned > 0 ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.item.show();
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }
}
