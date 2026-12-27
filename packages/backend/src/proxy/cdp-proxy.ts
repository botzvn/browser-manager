import WebSocket from "ws";
import { WebSocketServer } from "ws";

import { logger as getLogger } from "../utils/logger.js";
import { browserScopeFromTargetUrl, CdpDocumentQuietGate, pageTargetIdFromTargetUrl } from "./cdp-document-quiet-gate.js";

const logger = getLogger("core");

const MAX_CONNECTING_QUEUE_ITEMS = 512;
const MAX_CONNECTING_QUEUE_BYTES = 4 * 1024 * 1024;
const MAX_WS_BUFFERED_BYTES = 16 * 1024 * 1024;


function getFrameByteLength(data: unknown): number {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (typeof data === "string") return Buffer.byteLength(data);
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

interface RuntimeInfo {
  cdpPort: number;
}

interface RuntimeManager {
  get(profileId: string): RuntimeInfo | null | undefined;
}

interface UpgradeRequest {
  url?: string;
}

interface UpgradeSocket {
  destroy(): void;
  write(data: string): void;
}

interface QueuedMessage {
  data: unknown;
  isBinary: boolean;
}


export class CdpWsBridge {
  declare runtimeManager: RuntimeManager;
  declare wss: WebSocketServer;

  constructor(runtimeManager: RuntimeManager) {
    this.runtimeManager = runtimeManager;
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on("connection", (clientWs, _request, targetUrl) => {
      this.bridge(clientWs, String(targetUrl));
    });
  }

  handleUpgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer): boolean {
    const url = new URL(request.url || "", "http://localhost");
    const match = url.pathname.match(/^\/api\/(?:v1\/)?profiles\/([^/]+)\/cdp(\/devtools\/.+)$/);
    if (!match) return false;
    const profileId = decodeURIComponent(match[1]!);
    const runtime = this.runtimeManager.get(profileId);
    if (!runtime) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return true;
    }
    const targetUrl = `ws://127.0.0.1:${runtime.cdpPort}${match[2]}${url.search}`;

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.wss.emit("connection", ws, request, targetUrl);
    });

    return true;
  }

  bridge(clientWs: WebSocket, targetUrl: string): void {
    const targetWs = new WebSocket(targetUrl);
    targetWs.binaryType = "arraybuffer";
    const queue: QueuedMessage[] = [];
    let queuedBytes = 0;

    const clearQueue = (): void => {
      queue.length = 0;
      queuedBytes = 0;
    };

    const forwardToTarget = (data: unknown, isBinary: boolean): void => {
      if (targetWs.readyState === WebSocket.OPEN) {
        if ((targetWs.bufferedAmount ?? 0) >= MAX_WS_BUFFERED_BYTES) {
          clearQueue();
          clientWs.close(1009, "CDP target buffer overflow");
          targetWs.close();
          return;
        }
        targetWs.send(data as Buffer, { binary: isBinary });
      } else if (targetWs.readyState === WebSocket.CONNECTING) {
        const frameBytes = getFrameByteLength(data);
        if (queue.length >= MAX_CONNECTING_QUEUE_ITEMS || queuedBytes + frameBytes > MAX_CONNECTING_QUEUE_BYTES) {
          clearQueue();
          clientWs.close(1009, "CDP connecting queue overflow");
          targetWs.close();
          return;
        }
        queuedBytes += frameBytes;
        queue.push({ data, isBinary });
      }
    };

    const quietGate = new CdpDocumentQuietGate({
      browserScope: browserScopeFromTargetUrl(targetUrl),
      pageTargetId: pageTargetIdFromTargetUrl(targetUrl),
      send: forwardToTarget,
      onHold: ({ method, targetId, waitMs }) =>
        logger.info(`[CDP] document quiet window: holding ${method} on ${targetId.slice(0, 8)} for ${waitMs}ms`),
    });

    targetWs.onopen = () => {
      logger.info(`[CDP] targetWs open, queue size: ${queue.length}`);
      while (queue.length > 0) {
        const item = queue.shift();
        if (item) targetWs.send(item.data, { binary: item.isBinary });
      }
      queuedBytes = 0;
    };

    targetWs.onmessage = (event) => {
      quietGate.observeTargetMessage(event.data);
      if (clientWs.readyState !== WebSocket.OPEN) return;
      if ((clientWs.bufferedAmount ?? 0) >= MAX_WS_BUFFERED_BYTES) {
        clearQueue();
        clientWs.close(1009, "CDP client buffer overflow");
        targetWs.close();
        return;
      }
      clientWs.send(event.data, { binary: event.isBinary || typeof event.data !== "string" });
    };

    targetWs.onerror = (error) => {
      clearQueue();
      logger.error(`[CDP] targetWs error:`, error.message);
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close(1011, "CDP target error");
    };

    targetWs.onclose = () => {
      clearQueue();
      logger.info(`[CDP] targetWs closed`);
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close();
    };

    clientWs.on("message", (data, isBinary) => {
      if (quietGate.handleClientMessage(data, isBinary)) return;
      forwardToTarget(data, isBinary);
    });

    clientWs.on("close", () => {
      quietGate.dispose();
      clearQueue();
      logger.info(`[CDP] clientWs closed`);
      targetWs.close();
    });

    clientWs.on("error", (error) => {
      quietGate.dispose();
      clearQueue();
      logger.error(`[CDP] clientWs error:`, error);
      targetWs.close();
    });
  }
}
