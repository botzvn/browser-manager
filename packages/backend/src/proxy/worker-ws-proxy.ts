import WebSocket from 'ws';
import { WebSocketServer } from 'ws';

import { logger as getLogger } from '../utils/logger.js';

import type { ResolvedWorkerEndpoint, WorkerRuntimeClient } from '../runtime/worker-runtime-client.js';

const logger = getLogger('core');

const WS_HIGH_WATER_MARK = 4 * 1024 * 1024;
const WS_LOW_WATER_MARK = 1024 * 1024;
const WS_MAX_BUFFERED_BYTES = 16 * 1024 * 1024;

interface UpgradeRequest {
  url?: string;
}

interface UpgradeSocket {
  destroyed?: boolean;
  destroy(): void;
  write(data: string): void;
}


function toBuffer(data: ArrayBuffer | Buffer | string): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'string') return Buffer.from(data);
  return Buffer.from(data);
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


export class WorkerWsProxy {
  private readonly channel: 'clipboard' | 'vnc';
  private readonly contextPathPattern: RegExp;
  private readonly pathPattern: RegExp;
  private readonly runtimeManager: WorkerRuntimeClient;
  private readonly wss: WebSocketServer;

  constructor(runtimeManager: WorkerRuntimeClient, channel: 'clipboard' | 'vnc') {
    this.runtimeManager = runtimeManager;
    this.channel = channel;
    this.pathPattern = new RegExp(`^/api/(?:v1/)?profiles/([^/]+)/${channel}$`);
    this.contextPathPattern = new RegExp(`^/api/(?:v1/)?runtime-contexts/([^/]+)/${channel}$`);

    this.wss =
      channel === 'vnc'
        ? new WebSocketServer({
            noServer: true,
            handleProtocols(protocols) {
              return protocols.has('binary') ? 'binary' : false;
            },
          })
        : new WebSocketServer({ noServer: true });

    this.wss.on('connection', (clientWs, _req, targetUrl, token) => {
      this.relay(clientWs, String(targetUrl), typeof token === 'string' ? token : '');
    });
  }

  handleUpgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer): boolean {
    const url = new URL(request.url ?? '', 'http://localhost');
    const profileMatch = this.pathPattern.exec(url.pathname);
    const contextMatch = this.contextPathPattern.exec(url.pathname);
    if (!profileMatch && !contextMatch) return false;

    const contextId = contextMatch ? decodeURIComponent(contextMatch[1] ?? '') : undefined;
    const profileId = profileMatch ? decodeURIComponent(profileMatch[1] ?? '') : undefined;

    void this.runtimeManager
      .resolveWorkerForStream({ contextId, profileId })
      .then((worker: ResolvedWorkerEndpoint | null) => {
        if (!worker?.url) {
          rejectUpgrade(socket, 503, 'Service Unavailable');
          return;
        }
        if (socket.destroyed) return;

        const wsBase = toWsBase(worker.url);

        const targetUrl = contextId
          ? `${wsBase}/v1/runtime-contexts/${encodeURIComponent(contextId)}/${this.channel}`
          : `${wsBase}/v1/profiles/${encodeURIComponent(profileId ?? '')}/${this.channel}`;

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
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else {
      Object.assign(headers, this.runtimeManager.getAuthHeaders());
      delete headers['Content-Type'];
    }

    const upstreamWs =
      this.channel === 'vnc' ? new WebSocket(targetUrl, ['binary'], { headers }) : new WebSocket(targetUrl, { headers });

    const pending: Array<{ data: Buffer; isBinary: boolean }> = [];
    let pendingBytes = 0;
    let closed = false;

    const closeBoth = (code = 1000, reason = ''): void => {
      if (closed) return;
      closed = true;
      pending.length = 0;
      pendingBytes = 0;

      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        try {
          clientWs.close(code, reason);
        } catch {
          clientWs.terminate();
        }
      }
      if (upstreamWs.readyState === WebSocket.OPEN || upstreamWs.readyState === WebSocket.CONNECTING) {
        try {
          upstreamWs.close(code, reason);
        } catch {
          upstreamWs.terminate();
        }
      }
    };

    const forwardWithBackpressure = (source: WebSocket, dest: WebSocket, data: Buffer, binary: boolean): void => {
      if (dest.readyState !== WebSocket.OPEN) return;
      const buffered = dest.bufferedAmount ?? 0;
      if (buffered >= WS_MAX_BUFFERED_BYTES) {
        closeBoth(1009, 'Stream buffer overflow');
        return;
      }

      if (buffered + data.length >= WS_HIGH_WATER_MARK) {
        source.pause();

        dest.send(data, { binary }, () => {
          if (!closed && (dest.bufferedAmount ?? 0) <= WS_LOW_WATER_MARK && source.readyState === WebSocket.OPEN) {
            source.resume();
          }
        });

        return;
      }

      dest.send(data, { binary });
    };

    upstreamWs.on('open', () => {
      if (closed) {
        upstreamWs.close();
        return;
      }
      for (const item of pending.splice(0)) {
        forwardWithBackpressure(clientWs, upstreamWs, item.data, item.isBinary);
      }
      pendingBytes = 0;
    });

    upstreamWs.on('message', (data, isBinary) => {
      if (closed) return;
      forwardWithBackpressure(upstreamWs, clientWs, toBuffer(data), isBinary);
    });

    clientWs.on('message', (data, isBinary) => {
      if (closed) return;
      const buf = toBuffer(data);
      if (upstreamWs.readyState === WebSocket.CONNECTING) {
        pendingBytes += buf.length;
        if (pendingBytes > WS_MAX_BUFFERED_BYTES) {
          closeBoth(1009, 'Stream buffer overflow');
          return;
        }
        pending.push({ data: buf, isBinary });
        return;
      }
      forwardWithBackpressure(clientWs, upstreamWs, buf, isBinary);
    });

    upstreamWs.on('close', (code) => {
      const n = typeof code === 'number' ? code : 1000;
      const safeCode = n >= 1000 && n <= 4999 && n !== 1005 && n !== 1006 ? n : 1000;
      closeBoth(safeCode);
    });

    clientWs.on('close', (code) => {
      const n = typeof code === 'number' ? code : 1000;
      const safeCode = n >= 1000 && n <= 4999 && n !== 1005 && n !== 1006 ? n : 1000;
      closeBoth(safeCode);
    });

    upstreamWs.on('error', (error) => {
      logger.warn(`[WorkerWsProxy:${this.channel}] Upstream error: ${error.message}`);
      closeBoth(1011, `Worker ${this.channel} stream error`);
    });

    clientWs.on('error', () => closeBoth(1011, `Client ${this.channel} stream error`));
  }
}
