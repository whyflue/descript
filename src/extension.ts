import * as vscode from 'vscode';
import { DescriptEditorProvider, VIEW_TYPE, type DescriptLogger } from './editors/DescriptEditorProvider';

let provider: DescriptEditorProvider | undefined;
let output: vscode.OutputChannel | undefined;

function formatDetail(detail: unknown): string {
  if (detail === undefined) return '';
  if (detail instanceof Error) return `: ${detail.stack ?? detail.message}`;
  try {
    return `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`;
  } catch {
    return `: ${String(detail)}`;
  }
}

function createLogger(channel: vscode.OutputChannel): DescriptLogger {
  return {
    info: (message, detail) => channel.appendLine(`[info] ${message}${formatDetail(detail)}`),
    warn: (message, detail) => channel.appendLine(`[warn] ${message}${formatDetail(detail)}`),
    error: (message, detail) => channel.appendLine(`[error] ${message}${formatDetail(detail)}`),
  };
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('Descript');
  const logger = createLogger(output);
  provider = new DescriptEditorProvider(context, logger);

  context.subscriptions.push(
    output,
    provider,
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: false },
      supportsMultipleEditorsPerDocument: false,
    }),
    vscode.commands.registerCommand('descript.toggleDrawingMode', () => {
      if (!provider?.postCommand('toggleDrawingMode')) {
        void vscode.window.showInformationMessage(
          'Descript: open a supported source file in the Descript editor first.',
        );
      }
    }),
    vscode.commands.registerCommand('descript.save', async () => {
      if (provider && (await provider.saveActive())) return;
      try {
        await vscode.commands.executeCommand('workbench.action.files.save');
      } catch (error) {
        logger.error('Could not save the active editor', error);
      }
    }),
  );

  logger.info('Descript activated.');
}

export function deactivate(): void {
  provider?.dispose();
  provider = undefined;
  output = undefined;
}
