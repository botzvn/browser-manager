import WebSocket, { WebSocketServer } from "ws";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

export class CdpWsBridge {
  constructor(runtimeManager) {
    this.runtimeManager = runtimeManager;
    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on("connection", (clientWs, request, targetUrl) => {
      this.bridge(clientWs, targetUrl);
    });
  }

  handleUpgrade(request, socket, head) {
    const url = new URL(request.url, "http://localhost");
    const match = url.pathname.match(/^\/api\/v1\/profiles\/([^/]+)\/cdp(\/devtools\/.+)$/);
    if (!match) return false;
    const profileId = decodeURIComponent(match[1]);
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

  bridge(clientWs, targetUrl) {
    const targetWs = new WebSocket(targetUrl);
    targetWs.binaryType = "arraybuffer";
    const queue = [];

    targetWs.onopen = () => {
      logger.info(`[CDP] targetWs open, queue size: ${queue.length}`);
      while (queue.length > 0) {
        const item = queue.shift();
        targetWs.send(item.data, { binary: item.isBinary });
      }
    };
    targetWs.onmessage = (event) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(event.data, { binary: event.isBinary || typeof event.data !== "string" });
      }
    };
    targetWs.onerror = (err) => {
      logger.error(`[CDP] targetWs error:`, err.message);
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close(1011, "CDP target error");
    };
    targetWs.onclose = () => {
      logger.info(`[CDP] targetWs closed`);
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close();
    };
    clientWs.on("message", (data, isBinary) => {
      if (targetWs.readyState === WebSocket.OPEN) {
        targetWs.send(data, { binary: isBinary });
      } else if (targetWs.readyState === WebSocket.CONNECTING) {
        queue.push({ data, isBinary });
      }
    });
    clientWs.on("close", () => {
      logger.info(`[CDP] clientWs closed`);
      targetWs.close();
    });
    clientWs.on("error", (err) => {
      logger.error(`[CDP] clientWs error:`, err);
      targetWs.close();
    });
  }
}
