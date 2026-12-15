import * as vscode from 'vscode';
import type { StoreLogger } from '../storage/store';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/**
 * Small logger that writes to the Descript output channel and mirrors warnings
 * and errors to the user. Avoids noisy popups for recoverable issues.
 */
export class DescriptLogger implements StoreLogger {
  constructor(private readonly output: vscode.OutputChannel) {}

  debug(message: string, detail?: unknown): void {
    this.write('debug', message, detail);
  }

  info(message: string, detail?: unknown): void {
    this.write('info', message, detail);
  }

  warn(message: string, detail?: unknown): void {
    this.write('warn', message, detail);
  }

  error(message: string, detail?: unknown): void {
    this.write('error', message, detail);
  }

  private write(level: LogLevel, message: string, detail?: unknown): void {
    const stamp = new Date().toISOString().slice(11, 23);
    const prefix = level.toUpperCase().padEnd(5);
    this.output.appendLine(`[${stamp}] [${prefix}] ${message}`);
    if (detail !== undefined) {
      let rendered: string;
      try {
        rendered = typeof detail === 'string' ? detail : JSON.stringify(detail);
      } catch {
        rendered = String(detail);
      }
      if (rendered) {
        for (const line of rendered.split('\n')) {
          this.output.appendLine(`                       ${line}`);
        }
      }
    }
    if (level === 'error') {
      this.output.show(true);
    }
  }
}
