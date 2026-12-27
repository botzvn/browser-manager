import net from "node:net";
import WebSocket from "ws";
import { WebSocketServer } from "ws";

import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

const WS_LOW_WATER_MARK = 1024 * 1024;
const WS_HIGH_WATER_MARK = 4 * 1024 * 1024;
const WS_MAX_BUFFERED_BYTES = 16 * 1024 * 1024;

interface RuntimeProfile {
  id: string;
}

interface RuntimeInstance {
  profile: RuntimeProfile;
}

interface RuntimeViewer {
  vncPort: number;
}

interface RuntimeManager {
  decrementViewerCount(profileId: string): Promise<void>;
  get(profileId: string): RuntimeInstance | null | undefined;
  getViewer(profileId: string): unknown;
  incrementViewerCount(profileId: string): Promise<void>;
}

interface RuntimeContext {
  id: string;
  state: string;
}

interface ContextManager {
  get(contextId: string): RuntimeContext | null | undefined;
}

interface HostManager {
  decrementContextViewerCount(contextId: string): Promise<void>;
  getContextViewer(contextId: string): unknown;
  incrementContextViewerCount(contextId: string): Promise<void>;
}

interface UpgradeRequest {
  url?: string;
}

interface UpgradeSocket {
  destroy(): void;
  write(data: string): void;
}


function isVncViewer(value: unknown): value is RuntimeViewer {
  return typeof value === "object" && value !== null && "vncPort" in value && typeof value.vncPort === "number";
}


function toBuffer(data: Buffer | string | ArrayBuffer): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === "string") return Buffer.from(data);
  return Buffer.from(new Uint8Array(data));
}

export interface VncWsBridgeOptions {
  contextManager?: ContextManager | null;
  hostManager?: HostManager | null;
}

export class VncWsBridge {
  private readonly contextManager: ContextManager | null;
  private readonly hostManager: HostManager | null;
  private readonly runtimeManager: RuntimeManager;
  private readonly wss: WebSocketServer;

  constructor(runtimeManager: RuntimeManager, { contextManager = null, hostManager = null }: VncWsBridgeOptions = {}) {
    this.runtimeManager = runtimeManager;
    this.contextManager = contextManager;
    this.hostManager = hostManager;
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on("connection", (ws, request, runtime, context) => {
      if (context) this.bridgeContext(ws, context as RuntimeContext);
      else this.bridge(ws, runtime as RuntimeInstance);
    });
  }

  handleUpgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer): boolean {
    const url = new URL(request.url ?? "", "http://localhost");
    const contextMatch = url.pathname.match(/^\/api\/(?:v1\/)?runtime-contexts\/([^/]+)\/vnc$/);
    if (contextMatch && this.contextManager && this.hostManager) {
      const contextId = decodeURIComponent(contextMatch[1] ?? "");
      const context = this.contextManager.get(contextId);
      const viewer = this.hostManager.getContextViewer(contextId);
      if (!context || context.state !== "active" || !isVncViewer(viewer)) {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return true;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.wss.emit("connection", ws, request, null, context);
      });

      return true;
    }

    const match = url.pathname.match(/^\/api\/(?:v1\/)?profiles\/([^/]+)\/vnc$/);
    if (!match) return false;
    const profileId = decodeURIComponent(match[1] ?? "");
    const runtime = this.runtimeManager.get(profileId);
    if (!runtime || !isVncViewer(this.runtimeManager.getViewer(profileId))) {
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
  bridge(ws: WebSocket, runtime: RuntimeInstance): void {
    const profileId = runtime.profile.id;
    const viewer = this.runtimeManager.getViewer(profileId);
    if (!isVncViewer(viewer)) {
      ws.close(1011, "VNC viewer is unavailable");
      return;
    }

    this.runtimeManager.incrementViewerCount(profileId).catch(logger.error);

    this.#pipeVncSocket(ws, viewer.vncPort, () => {
      this.runtimeManager.decrementViewerCount(profileId).catch(logger.error);
    });
  }

  bridgeContext(ws: WebSocket, context: RuntimeContext): void {
    const viewer = this.hostManager?.getContextViewer(context.id);
    if (!this.hostManager || !isVncViewer(viewer)) {
      ws.close(1011, "Context VNC viewer is unavailable");
      return;
    }

    const hostManager = this.hostManager;
    hostManager.incrementContextViewerCount(context.id).catch(logger.error);

    this.#pipeVncSocket(ws, viewer.vncPort, () => {
      hostManager.decrementContextViewerCount(context.id).catch(logger.error);
    });
  }

  #pipeVncSocket(ws: WebSocket, vncPort: number, onClose: () => void): void {
    const tcp = net.connect({ host: "127.0.0.1", port: vncPort });
    let closed = false;

    const handleClose = (): void => {
      if (closed) return;
      closed = true;
      tcp.destroy();
      onClose();
    };

    tcp.on("data", (chunk: Buffer) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const bufferedAmount = ws.bufferedAmount ?? 0;
      if (bufferedAmount >= WS_MAX_BUFFERED_BYTES) {
        ws.close(1009, "VNC client buffer overflow");
        handleClose();
        return;
      }

      if (bufferedAmount + chunk.length >= WS_HIGH_WATER_MARK) {
        tcp.pause();

        ws.send(chunk, () => {
          if (!closed && (ws.bufferedAmount ?? 0) <= WS_LOW_WATER_MARK) {
            tcp.resume();
          }
        });

        return;
      }

      ws.send(chunk);
    });

    tcp.on("drain", () => {
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.resume();
      }
    });

    tcp.on("error", () => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1011, "VNC TCP error");
      handleClose();
    });

    tcp.on("close", () => {
      if (ws.readyState === WebSocket.OPEN) ws.close();
      handleClose();
    });

    ws.on("message", (data) => {
      if (!tcp.writable) return;
      if (!tcp.write(toBuffer(data))) {
        ws.pause();
      }
    });

    ws.on("close", handleClose);
    ws.on("error", handleClose);
  }
}
