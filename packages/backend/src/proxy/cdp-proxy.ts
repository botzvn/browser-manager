import WebSocket from 'ws';
import { WebSocketServer } from 'ws';

import { logger as getLogger } from '../utils/logger.js';

import type { WorkerRuntimeClient } from '../runtime/worker-runtime-client.js';

const logger = getLogger('core');

const PROFILE_CDP_WS_RE = /^\/api\/(?:v1\/)?profiles\/([^/]+)\/cdp(\/devtools\/.+)$/u;
const CONTEXT_CDP_WS_RE = /^\/api\/(?:v1\/)?runtime-contexts\/([^/]+)\/cdp(\/devtools\/.+)$/u;

interface UpgradeRequest {
  url?: string;
}

interface UpgradeSocket {
  destroyed?: boolean;
  destroy(): void;
  write(data: string): void;
}


function toWsBase(workerUrl: string): string {
  return workerUrl.trim().replace(/\/+$/u, '').replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
}


function rejectUpgrade(socket: UpgradeSocket, status: number, reason: string): void {
  if (!socket.destroyed) {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
  socket.destroy();
}


export class CdpWsBridge {
  private readonly runtimeManager: WorkerRuntimeClient | null;
  private readonly wss = new WebSocketServer({ noServer: true });

  constructor(runtimeManager?: WorkerRuntimeClient) {
    this.runtimeManager = runtimeManager ?? null;

    this.wss.on('connection', (clientWs, _req, targetUrl, token) => {
      this.relay(clientWs, String(targetUrl), typeof token === 'string' ? token : '');
    });
  }

  handleUpgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer): boolean {
    const url = new URL(request.url || '', 'http://localhost');
    const profileMatch = PROFILE_CDP_WS_RE.exec(url.pathname);
    const contextMatch = CONTEXT_CDP_WS_RE.exec(url.pathname);
    if (!profileMatch && !contextMatch) return false;

    if (!this.runtimeManager) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
      return true;
    }

    const contextId = contextMatch ? decodeURIComponent(contextMatch[1] ?? '') : undefined;
    const profileId = profileMatch ? decodeURIComponent(profileMatch[1] ?? '') : undefined;
    const devtoolsPath = (profileMatch?.[2] ?? contextMatch?.[2] ?? '') + url.search;

    void this.runtimeManager
      .resolveWorkerForStream({ contextId, profileId })
      .then((worker) => {
        if (!worker?.url) {
          rejectUpgrade(socket, 503, 'Service Unavailable');
          return;
        }
        if (socket.destroyed) return;

        const wsBase = toWsBase(worker.url);

        const targetUrl = contextId
          ? `${wsBase}/v1/runtime-contexts/${encodeURIComponent(contextId)}/cdp${devtoolsPath}`
          : `${wsBase}/v1/profiles/${encodeURIComponent(profileId ?? '')}/cdp${devtoolsPath}`;

        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.wss.emit('connection', ws, request, targetUrl, worker.token);
        });
      })
      .catch(() => {
        rejectUpgrade(socket, 502, 'Bad Gateway');
      });

    return true;
  }

  private relay(clientWs: WebSocket, targetUrl: string, token: string): void {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const upstreamWs = new WebSocket(targetUrl, { headers });
    const pending: Array<{ data: ArrayBuffer | Buffer | string; isBinary: boolean }> = [];
    let closed = false;

    const closeBoth = (): void => {
      if (closed) return;
      closed = true;
      pending.length = 0;
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) clientWs.close();
      if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) upstreamWs.close();
    };

    upstreamWs.on('open', () => {
      for (const item of pending.splice(0)) {
        if (upstreamWs.readyState === WebSocket.OPEN) {
          upstreamWs.send(item.data, { binary: item.isBinary });
        }
      }
    });

    upstreamWs.on('message', (data, isBinary) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data, { binary: isBinary });
      }
    });

    clientWs.on('message', (data, isBinary) => {
      if (upstreamWs.readyState === WebSocket.OPEN) {
        upstreamWs.send(data, { binary: isBinary });
      } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
        pending.push({ data, isBinary });
      }
    });

    upstreamWs.on('error', (error) => {
      logger.warn(`[CdpWsBridge] Upstream error: ${error.message}`);
      closeBoth();
    });

    clientWs.on('error', closeBoth);
    upstreamWs.on('close', closeBoth);
    clientWs.on('close', closeBoth);
  }
}
