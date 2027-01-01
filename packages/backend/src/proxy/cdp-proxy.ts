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


const MAX_CONNECTING_QUEUE_ITEMS = 512;
const MAX_CONNECTING_QUEUE_BYTES = 4 * 1024 * 1024;
const MAX_WS_BUFFERED_BYTES = 16 * 1024 * 1024;


function getFrameByteLength(data: unknown): number {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (typeof data === 'string') return Buffer.byteLength(data);
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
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
    let pendingBytes = 0;
    let closed = false;

    const closeBoth = (code = 1000, reason?: string): void => {
      if (closed) return;
      closed = true;
      pending.length = 0;
      pendingBytes = 0;
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        clientWs.close(code, reason);
      }
      if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
        upstreamWs.close();
      }
    };

    upstreamWs.on('open', () => {
      for (const item of pending.splice(0)) {
        if (upstreamWs.readyState === WebSocket.OPEN) {
          upstreamWs.send(item.data, { binary: item.isBinary });
        }
      }
      pendingBytes = 0;
    });

    upstreamWs.on('message', (data, isBinary) => {
      if (clientWs.readyState !== WebSocket.OPEN) return;
      if ((clientWs.bufferedAmount ?? 0) >= MAX_WS_BUFFERED_BYTES) {
        closeBoth(1009, 'CDP client buffer overflow');
        return;
      }
      clientWs.send(data, { binary: isBinary });
    });

    clientWs.on('message', (data, isBinary) => {
      if (closed) return;
      if (upstreamWs.readyState === WebSocket.OPEN) {
        if ((upstreamWs.bufferedAmount ?? 0) >= MAX_WS_BUFFERED_BYTES) {
          closeBoth(1009, 'CDP target buffer overflow');
          return;
        }
        upstreamWs.send(data, { binary: isBinary });
      } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
        const frameBytes = getFrameByteLength(data);
        if (pending.length >= MAX_CONNECTING_QUEUE_ITEMS || pendingBytes + frameBytes > MAX_CONNECTING_QUEUE_BYTES) {
          closeBoth(1009, 'CDP connecting queue overflow');
          return;
        }
        pendingBytes += frameBytes;
        pending.push({ data, isBinary });
      }
    });

    upstreamWs.on('error', (error) => {
      logger.warn(`[CdpWsBridge] Upstream error: ${error.message}`);
      closeBoth(1011, 'CDP target error');
    });

    clientWs.on('error', () => closeBoth(1011));
    upstreamWs.on('close', () => closeBoth(1000));
    clientWs.on('close', () => closeBoth(1000));
  }
}
