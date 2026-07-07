import net from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

export class VncWsBridge {
  constructor(runtimeManager) {
    this.runtimeManager = runtimeManager;
    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on("connection", (ws, request, runtime) => {
      this.bridge(ws, runtime);
    });
  }

  handleUpgrade(request, socket, head) {
    const url = new URL(request.url, "http://localhost");
    const match = url.pathname.match(/^\/api\/profiles\/([^/]+)\/vnc$/);
    if (!match) return false;
    const profileId = decodeURIComponent(match[1]);
    const runtime = this.runtimeManager.get(profileId);
    if (!runtime?.viewer) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return true;
    }
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.wss.emit("connection", ws, request, runtime);
    });
    return true;
  }

  /*
   * Bridges data traffic between a frontend WebSocket connection and local VNC server.
   * Tracks viewer count on connection open/close to coordinate lazy VNC shutdown.
   */
  bridge(ws, runtime) {
    const profileId = runtime.profile.id;
    this.runtimeManager.incrementViewerCount(profileId).catch(logger.error);

    const tcp = net.connect({ host: "127.0.0.1", port: runtime.viewer.vncPort });
    tcp.on("data", (chunk) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(chunk);
    });
    tcp.on("error", () => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1011, "VNC TCP error");
    });
    tcp.on("close", () => {
      if (ws.readyState === WebSocket.OPEN) ws.close();
    });
    ws.on("message", (data) => {
      if (tcp.writable) tcp.write(Buffer.from(data));
    });

    let closed = false;
    const handleClose = () => {
      if (closed) return;
      closed = true;
      tcp.destroy();
      this.runtimeManager.decrementViewerCount(profileId).catch(logger.error);
    };

    ws.on("close", handleClose);
    ws.on("error", handleClose);
  }
}
