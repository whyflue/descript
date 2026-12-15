import type { HostToWebviewMessage, WebviewToHostMessage } from '../shared/protocol';

export interface Transport {
  send(message: WebviewToHostMessage): void;
  onMessage(handler: (message: HostToWebviewMessage) => void): void;
}

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

export function createVsCodeTransport(): Transport | undefined {
  if (typeof acquireVsCodeApi !== 'function') return undefined;
  const api = acquireVsCodeApi();
  const handlers: Array<(message: HostToWebviewMessage) => void> = [];
  window.addEventListener('message', (event: MessageEvent<unknown>) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    for (const handler of handlers) handler(data as HostToWebviewMessage);
  });
  return {
    send(message) {
      try {
        api.postMessage(message);
      } catch (error) {
        console.error('[descript] postMessage failed', error);
      }
    },
    onMessage(handler) {
      handlers.push(handler);
    },
  };
}
