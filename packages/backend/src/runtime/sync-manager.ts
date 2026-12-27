import WebSocket from "ws";
import dgram from "node:dgram";

import { config } from "../config.js";
import { AppError } from "../errors.js";
import { logger as getLogger } from "../utils/logger.js";

const logger = getLogger("core");

type SyncState = "degraded" | "running" | "starting" | "stopped";

interface RuntimeInfo {
  cdpPort: number;
}

interface RuntimeManager {
  get(profileId: string | null): RuntimeInfo | null | undefined;
}

interface CdpTargetInfo {
  attached?: boolean;
  targetId: string;
  type: string;
  url?: string;
}

interface CdpResult {
  targetId?: string;
  targetInfos?: CdpTargetInfo[];
  windowId?: number | string;
}

interface CdpVersionResponse {
  webSocketDebuggerUrl?: unknown;
}

interface CdpParams {
  [key: string]: unknown;
  name?: string;
  sessionId?: string;
  targetId?: string;
  targetInfo?: CdpTargetInfo;
}

interface CdpMessage {
  id?: number;
  method?: string;
  params?: CdpParams;
  result?: CdpResult;
  sessionId?: string;
}

interface BrowserConnection {
  lastActiveSessionId: string | null;
  pages: Map<string, string>;
  ws: WebSocket;
  onPageAttached: () => void;
}

interface UdpInputEvent {
  btn?: string;
  cc: number;
  code?: string;
  dx: number;
  dy: number;
  key?: string;
  mod: number;
  p?: string;
  text?: string;
  type: string;
  vk?: number;
  x: number;
  y: number;
}

interface WindowBounds {
  height: number;
  left: number;
  top: number;
  width: number;
}

interface SyncStatus {
  clickDelayMs?: number;
  failedSubIds?: string[];
  initTimeMs?: number;
  mainProfileId: string | null;
  paused?: boolean;
  readySubIds?: string[];
  state: SyncState;
  status: "running" | "stopped";
  subProfileIds: string[];
}

type CdpCallback = (message: CdpMessage) => void;
type LayoutCallback = (total: number) => WindowBounds[];


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/*
 * Manages native input synchronization between Chromium instances.
 * Receives low-level events over UDP from the main profile and
 * replicates them over persistent CDP WebSocket connections to sub profiles.
 */
export class SyncManager {
  declare _mainStartupReady: boolean;
  declare _pendingAttachedTargets: CdpMessage[];
  declare _pendingCloseTabTimer: NodeJS.Timeout | null;
  declare callbacks: Map<number, CdpCallback>;
  declare clickDelayMs: number;
  declare connections: Map<string, BrowserConnection>;
  declare failedSubIds: string[];
  declare idSeq: number;
  declare initTimeMs: number;
  declare lastRuntimeManager: RuntimeManager | null;
  declare mainConnection: BrowserConnection | null;
  declare mainLastUrls: Map<string, string>;
  declare mainPages: Map<string, string>;
  declare mainProfileId: string | null;
  declare mainStartupTargets: Set<string>;
  declare paused: boolean;
  declare readySubIds: string[];
  declare reconnectAttempts: Map<string, number>;
  declare state: SyncState;
  declare subProfileIds: string[];
  declare udpSocket: ReturnType<typeof dgram.createSocket> | null;

  constructor() {
    this.mainProfileId = null;
    this.subProfileIds = [];
    this.paused = false;
    this.clickDelayMs = 0;
    this.udpSocket = null;
    this.connections = new Map();
    this.mainConnection = null;
    this.idSeq = 0;
    this.callbacks = new Map();

    this.mainStartupTargets = new Set();
    this.mainPages = new Map();
    this.mainLastUrls = new Map();

    this.state = "stopped";
    this.readySubIds = [];
    this.failedSubIds = [];
    this.initTimeMs = 0;
    this.lastRuntimeManager = null;
    this.reconnectAttempts = new Map();

    this._mainStartupReady = false;
    this._pendingAttachedTargets = [];
    this._pendingCloseTabTimer = null;
  }

  /*
   * Starts the synchronizer session. Sets up the UDP listener socket and
   * initializes persistent CDP connections to main and sub browsers in parallel.
   * Validates runtime states first, and resolves once active CDP page targets attach.
   */
  async start(mainId: string, subIds: string[], runtimeManager: RuntimeManager): Promise<SyncStatus> {
    if (this.udpSocket) {
      await this.stop();
    }

    const mainRuntime = runtimeManager.get(mainId);
    if (!mainRuntime) {
      throw new AppError("Main profile is not running", 400, "MAIN_PROFILE_NOT_RUNNING");
    }
    for (const subId of subIds) {
      const subRuntime = runtimeManager.get(subId);
      if (!subRuntime) {
        throw new AppError(`Sub profile ${subId} is not running`, 400, `SUB_PROFILE_NOT_RUNNING_${subId}`);
      }
    }

    this.mainProfileId = mainId;
    this.subProfileIds = subIds;
    this.paused = false;
    this.clickDelayMs = 0;
    this.mainStartupTargets.clear();
    this.mainPages.clear();
    this.mainLastUrls.clear();
    this.reconnectAttempts.clear();
    this.lastRuntimeManager = runtimeManager;
    this.state = "starting";

    const startTime = Date.now();

    await this.startUdpListener();

    const connectPromises = [];

    connectPromises.push(
      this.connectMainBrowser(runtimeManager).then((success) => {
        if (!success) throw new Error("Main browser CDP failed to attach page target");
        return { type: "main", id: mainId };
      }),
    );

    for (const subId of subIds) {
      connectPromises.push(
        this.connectSubBrowser(subId, runtimeManager).then((success) => {
          if (!success) throw new Error(`Sub browser ${subId} CDP failed to attach page target`);
          return { type: "sub", id: subId };
        }),
      );
    }

    const results = await Promise.allSettled(connectPromises);

    const mainResult = results[0];
    if (!mainResult || mainResult.status === "rejected") {
      await this.stop();
      const reason = mainResult?.status === "rejected" ? getErrorMessage(mainResult.reason) : "Missing connection result";
      throw new AppError(`Failed to connect to Main browser: ${reason}`, 502, "MAIN_CONNECTION_FAILED");
    }

    const readySubs = [];
    const failedSubs = [];
    for (let i = 1; i < results.length; i += 1) {
      const subId = subIds[i - 1]!;
      const res = results[i]!;
      if (res.status === "fulfilled") {
        readySubs.push(subId);
      } else {
        failedSubs.push(subId);
      }
    }

    if (readySubs.length === 0) {
      await this.stop();
      throw new AppError("No sub browsers were able to connect successfully", 502, "NO_SUBS_CONNECTED");
    }

    this.state = readySubs.length === subIds.length ? "running" : "degraded";
    this.readySubIds = readySubs;
    this.failedSubIds = failedSubs;
    this.initTimeMs = Date.now() - startTime;

    return this.getStatus();
  }

  /*
   * Tears down the active session. Closes the UDP socket and terminates all
   * persistent WebSocket connections.
   */
  async stop(): Promise<void> {
    if (this.udpSocket) {
      try {
        this.udpSocket.close();
      } catch (err) {
        logger.error("[SyncManager] Error closing UDP socket:", getErrorMessage(err));
      }
      this.udpSocket = null;
    }

    if (this.mainConnection) {
      try {
        this.mainConnection.ws.close();
      } catch (err) {
        logger.error("[SyncManager] Error closing Main WebSocket:", getErrorMessage(err));
      }
      this.mainConnection = null;
    }

    for (const [subId, conn] of this.connections.entries()) {
      try {
        conn.ws.close();
      } catch (err) {
        logger.error(`[SyncManager] Error closing WebSocket for ${subId}:`, getErrorMessage(err));
      }
    }
    this.connections.clear();

    this.mainProfileId = null;
    this.subProfileIds = [];
    this.paused = false;
    this.callbacks.clear();
    this.state = "stopped";
    this.readySubIds = [];
    this.failedSubIds = [];
    this.initTimeMs = 0;
    this.cancelPendingCloseTabSync();
  }

  /*
   * Suspends inputs processing.
   */
  pause(): void {
    this.paused = true;
  }

  /*
   * Resumes inputs processing.
   */
  resume(): void {
    this.paused = false;
  }

  /*
   * Sets delay parameter for mouse click operations.
   */
  setClickDelay(ms: number): void {
    this.clickDelayMs = Math.max(0, ms);
  }

  /*
   * Sends raw text input to the active page targets of all sub browsers via CDP.
   */
  async typeText(text: string): Promise<void> {
    if (!this.udpSocket) {
      throw new AppError("No active synchronizer session", 400, "NO_ACTIVE_SESSION");
    }
    for (const conn of this.connections.values()) {
      if (conn.lastActiveSessionId) {
        this.sendCdp(conn.ws, "Input.insertText", { text }, conn.lastActiveSessionId);
      }
    }
  }

  /*
   * Returns current synchronizer session state.
   */
  getStatus(): SyncStatus {
    if (!this.udpSocket) {
      return { status: "stopped", mainProfileId: "", subProfileIds: [], state: "stopped" };
    }

    return {
      status: "running",
      state: this.state || "running",
      mainProfileId: this.mainProfileId,
      subProfileIds: this.subProfileIds,
      paused: this.paused,
      clickDelayMs: this.clickDelayMs,
      readySubIds: this.readySubIds || [],
      failedSubIds: this.failedSubIds || [],
      initTimeMs: this.initTimeMs || 0,
    };
  }

  /*
   * Returns the list of sub profile IDs when the given profile is the active main.
   * Returns empty array if sync is not running or profileId is not main.
   */
  getSubProfileIds(mainProfileId: string): string[] {
    if (this.mainProfileId !== mainProfileId) return [];
    return this.subProfileIds;
  }

  /*
   * Target.targetDestroyed can be emitted during browser-side target replacement,
   * not only when the user closes a tab. Debounce sub tab closing so a following
   * navigation event can cancel it.
   */
  scheduleCloseTabSync(): void {
    this.cancelPendingCloseTabSync();

    this._pendingCloseTabTimer = setTimeout(() => {
      this._pendingCloseTabTimer = null;
      this.syncCloseTab();
    }, 500);
  }

  cancelPendingCloseTabSync(): void {
    if (this._pendingCloseTabTimer) {
      clearTimeout(this._pendingCloseTabTimer);
      this._pendingCloseTabTimer = null;
    }
  }

  /*
   * Binds and configures the UDP listener socket to capture C++ events.
   */
  startUdpListener(): Promise<void> {
    return new Promise((resolve, reject) => {
      const port = config.syncPort || 49221;
      const socket = dgram.createSocket("udp4");

      socket.on("error", (err) => {
        logger.error("[SyncManager] UDP socket error:", err.message);
        reject(err);
      });

      socket.on("message", (msg) => {
        if (this.paused) return;
        try {
          const ev = JSON.parse(msg.toString()) as UdpInputEvent;
          if (ev.p !== this.mainProfileId) return;

          this.dispatchUdpEvent(ev);
        } catch {
          return;
        }
      });

      socket.bind(port, "127.0.0.1", () => {
        this.udpSocket = socket;
        resolve();
      });
    });
  }

  /*
   * Connects to the Main browser to track target creation and tab changes.
   * Resolves a Promise to true once a target of type page attaches, or to false/reject on error.
   */
  connectMainBrowser(runtimeManager: RuntimeManager): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const runtime = runtimeManager.get(this.mainProfileId);
      if (!runtime) {
        return resolve(false);
      }

      fetch(`http://127.0.0.1:${runtime.cdpPort}/json/version`)
        .then((res) => res.json())
        .then((info) => {
          const wsUrl = (info as CdpVersionResponse).webSocketDebuggerUrl;
          if (typeof wsUrl !== "string" || !wsUrl) return resolve(false);

          const ws = new WebSocket(wsUrl);
          let resolved = false;

          const resolveOnceReady = () => {
            if (!resolved) {
              resolved = true;
              resolve(true);
            }
          };

          const connInfo = {
            ws,
            lastActiveSessionId: null,
            pages: new Map(),
            onPageAttached: resolveOnceReady,
          };

          this.mainConnection = connInfo;

          ws.once("open", () => {
            this._mainStartupReady = false;
            this._pendingAttachedTargets = [];

            this.sendCdp(ws, "Target.setAutoAttach", {
              autoAttach: true,
              flatten: true,
              waitForDebuggerOnStart: false,
            });

            this.sendCdp(ws, "Target.setDiscoverTargets", {
              discover: true,
            });

            this.sendCdpWithCallback(ws, "Target.getTargets", {}, (msg) => {
              const targets = msg.result?.targetInfos || [];
              for (const target of targets) {
                if (target.type === "page") {
                  this.mainStartupTargets.add(target.targetId);

                  this.sendCdp(ws, "Target.attachToTarget", {
                    targetId: target.targetId,
                    flatten: true,
                  });
                }
              }

              // getTargets is complete, so attachedToTarget events can now be processed safely.
              // Drain events that were buffered during startup.
              this._mainStartupReady = true;
              const pending = this._pendingAttachedTargets || [];
              this._pendingAttachedTargets = [];
              for (const buffered of pending) {
                this.handleMainCdpMessage(buffered);
              }
            });
          });

          ws.on("message", (data) => {
            try {
              const msg = JSON.parse(data.toString());
              if (msg.id && this.callbacks.has(msg.id)) {
                const cb = this.callbacks.get(msg.id);
                this.callbacks.delete(msg.id);
                cb?.(msg);
              }
              this.handleMainCdpMessage(msg);

              if (this.mainPages.size > 0 && connInfo.lastActiveSessionId) {
                resolveOnceReady();
              }
            } catch (err) {
              logger.error("[SyncManager] Error handling Main message:", getErrorMessage(err));
            }
          });

          ws.on("close", () => {
            this.mainConnection = null;
            const mainProfileId = this.mainProfileId;
            if (this.udpSocket && mainProfileId) {
              this.reconnectCdp(mainProfileId, true).catch(logger.error);
            }
          });

          ws.on("error", (err) => {
            if (!resolved) {
              resolved = true;
              reject(err);
            }
          });

          setTimeout(() => {
            if (!resolved) {
              resolved = true;
              resolve(Boolean(connInfo.lastActiveSessionId));
            }
          }, 4000);
        })
        .catch((err) => {
          reject(err);
        });
    });
  }

  /*
   * Processes target attachment events on the Main browser to replicate tab operations.
   */
  handleMainCdpMessage(msg: CdpMessage): void {
    if (msg.method === "Target.attachedToTarget") {
      const targetInfo = msg.params?.targetInfo;
      const sessionId = msg.params?.sessionId;
      if (targetInfo && sessionId && targetInfo.type === "page") {
        this.mainPages.set(targetInfo.targetId, sessionId);
        if (this.mainConnection) {
          this.mainConnection.lastActiveSessionId = sessionId;
          if (this.mainConnection.onPageAttached) {
            this.mainConnection.onPageAttached();
          }
        }

        // Buffer events until getTargets completes to avoid treating an existing
        // tab as new and calling syncNewTab() incorrectly.
        if (!this._mainStartupReady) {
          this._pendingAttachedTargets = this._pendingAttachedTargets || [];
          this._pendingAttachedTargets.push(msg);
          return;
        }

        if (!this.mainStartupTargets.has(targetInfo.targetId)) {
          this.mainStartupTargets.add(targetInfo.targetId);
          this.syncNewTab(targetInfo.url || "chrome://newtab/");
        }
      }
    } else if (msg.method === "Target.targetDestroyed") {
      const targetId = msg.params?.targetId;
      if (targetId) {
        const destroyedSessionId = this.mainPages.get(targetId);
        const wasKnownPage = this.mainPages.has(targetId) || this.mainStartupTargets.has(targetId);
        this.mainPages.delete(targetId);
        this.mainStartupTargets.delete(targetId);
        this.mainLastUrls.delete(targetId);
        if (this.mainConnection && this.mainConnection.lastActiveSessionId === destroyedSessionId) {
          const remainingSessionIds = Array.from(this.mainPages.values());
          this.mainConnection.lastActiveSessionId = remainingSessionIds[remainingSessionIds.length - 1] || null;
        }
        if (wasKnownPage) {
          this.scheduleCloseTabSync();
        }
      }
    } else if (msg.method === "Target.detachedFromTarget") {
      const sessionId = msg.params?.sessionId;
      if (sessionId) {
        for (const [targetId, sId] of this.mainPages.entries()) {
          if (sId === sessionId) {
            this.mainPages.delete(targetId);
            this.mainStartupTargets.delete(targetId);
            this.mainLastUrls.delete(targetId);
          }
        }
        if (this.mainConnection && this.mainConnection.lastActiveSessionId === sessionId) {
          const remainingSessionIds = Array.from(this.mainPages.values());
          this.mainConnection.lastActiveSessionId = remainingSessionIds[remainingSessionIds.length - 1] || null;
        }
      }
    } else if (msg.method === "Page.lifecycleEvent") {
      const name = msg.params?.name;
      const sessionId = msg.sessionId;
      if (sessionId && (name === "init" || name === "commit")) {
        if (this.mainConnection && Array.from(this.mainPages.values()).includes(sessionId)) {
          this.mainConnection.lastActiveSessionId = sessionId;
        }
      }
    } else if (msg.method === "Target.targetInfoChanged") {
      const targetInfo = msg.params?.targetInfo;
      if (targetInfo && targetInfo.type === "page") {
        const targetId = targetInfo.targetId;
        const url = targetInfo.url;
        if (url && !url.startsWith("chrome://") && !url.startsWith("about:") && !url.startsWith("devtools://")) {
          const lastUrl = this.mainLastUrls.get(targetId);
          if (lastUrl !== url) {
            this.cancelPendingCloseTabSync();
            this.mainLastUrls.set(targetId, url);
            this.syncNavigate(url);
          }
        }
      }
    }
  }

  /*
   * Replicates new tab creation to all sub browsers.
   */
  syncNewTab(url: string): void {
    for (const conn of this.connections.values()) {
      this.sendCdpWithCallback(
        conn.ws,
        "Target.createTarget",
        {
          url,
          background: true,
        },
        (res) => {
          const subTid = res.result?.targetId;
          if (subTid) {
            this.sendCdp(conn.ws, "Target.activateTarget", { targetId: subTid });
          }
        },
      );
    }
  }

  /*
   * Closes the active tab on all sub browsers.
   */
  syncCloseTab(): void {
    for (const conn of this.connections.values()) {
      if (conn.lastActiveSessionId) {
        this.sendCdp(conn.ws, "Page.close", {}, conn.lastActiveSessionId);
      }
    }
  }

  /*
   * Triggers navigation to the new URL on all sub browsers.
   */
  syncNavigate(url: string): void {
    for (const conn of this.connections.values()) {
      if (conn.lastActiveSessionId) {
        this.sendCdp(conn.ws, "Page.navigate", { url }, conn.lastActiveSessionId);
      }
    }
  }

  /*
   * Placeholder to satisfy start flow since connections are now initialized in parallel.
   */
  async connectSubBrowsers(_runtimeManager: RuntimeManager): Promise<void> {}

  /*
   * Establishes a persistent CDP WebSocket connection to a single sub browser.
   * Resolves a Promise to true once a target of type page attaches, or to false/reject on error.
   */
  connectSubBrowser(subId: string, runtimeManager: RuntimeManager): Promise<boolean> {
    return new Promise((resolve, reject) => {
      const runtime = runtimeManager.get(subId);
      if (!runtime) {
        return resolve(false);
      }

      fetch(`http://127.0.0.1:${runtime.cdpPort}/json/version`)
        .then((res) => res.json())
        .then((info) => {
          const wsUrl = (info as CdpVersionResponse).webSocketDebuggerUrl;
          if (typeof wsUrl !== "string" || !wsUrl) return resolve(false);

          const ws = new WebSocket(wsUrl);
          let resolved = false;

          const resolveOnceReady = () => {
            if (!resolved) {
              resolved = true;
              resolve(true);
            }
          };

          const connInfo = {
            ws,
            lastActiveSessionId: null,
            pages: new Map(),
            onPageAttached: resolveOnceReady,
          };

          this.connections.set(subId, connInfo);

          ws.once("open", () => {
            this.sendCdp(ws, "Target.setAutoAttach", {
              autoAttach: true,
              flatten: true,
              waitForDebuggerOnStart: false,
            });
            this.sendCdp(ws, "Target.setDiscoverTargets", {
              discover: true,
            });
            this.sendCdpWithCallback(ws, "Target.getTargets", {}, (msg) => {
              const targets = msg.result?.targetInfos || [];
              for (const target of targets) {
                if (target.type === "page" && !target.attached) {
                  this.sendCdp(ws, "Target.attachToTarget", {
                    targetId: target.targetId,
                    flatten: true,
                  });
                }
              }
            });
          });

          ws.on("message", (data) => {
            try {
              const msg = JSON.parse(data.toString()) as CdpMessage;
              if (msg.id && this.callbacks.has(msg.id)) {
                const cb = this.callbacks.get(msg.id);
                this.callbacks.delete(msg.id);
                cb?.(msg);
              }
              this.handleCdpMessage(connInfo, msg);

              if (connInfo.pages.size > 0 && connInfo.lastActiveSessionId) {
                resolveOnceReady();
              }
            } catch (err) {
              logger.error(`[SyncManager] Error handling message for ${subId}:`, getErrorMessage(err));
            }
          });

          ws.on("error", (err) => {
            if (!resolved) {
              resolved = true;
              reject(err);
            }
          });

          ws.on("close", () => {
            this.connections.delete(subId);
            if (this.udpSocket) {
              this.reconnectCdp(subId, false).catch(logger.error);
            }
          });

          setTimeout(() => {
            if (!resolved) {
              resolved = true;
              resolve(Boolean(connInfo.lastActiveSessionId));
            }
          }, 4000);
        })
        .catch((err) => {
          reject(err);
        });
    });
  }

  /*
   * Reconnects to the Main or Sub browser CDP WebSocket using a backoff retry logic.
   */
  async reconnectCdp(profileId: string, isMain: boolean): Promise<void> {
    if (!this.udpSocket || !this.lastRuntimeManager) return;

    const attempt = (this.reconnectAttempts.get(profileId) || 0) + 1;
    if (attempt > 5) {
      logger.error(`[SyncManager] Max reconnect attempts reached for ${profileId}`);
      this.state = "degraded";
      return;
    }

    this.reconnectAttempts.set(profileId, attempt);
    const delay = Math.min(1000 * Math.pow(2, attempt - 1), 10000);
    logger.info(`[SyncManager] Reconnecting CDP for ${profileId} (attempt ${attempt}) in ${delay}ms`);

    await new Promise((resolve) => setTimeout(resolve, delay));
    if (!this.udpSocket || !this.lastRuntimeManager) return;

    try {
      if (isMain) {
        const success = await this.connectMainBrowser(this.lastRuntimeManager);
        if (success) {
          this.reconnectAttempts.delete(profileId);
          logger.info(`[SyncManager] Main browser CDP reconnected successfully`);
          this.updateSyncStateStatus();
        } else {
          throw new Error("Failed to attach to main page target");
        }
      } else {
        const success = await this.connectSubBrowser(profileId, this.lastRuntimeManager);
        if (success) {
          this.reconnectAttempts.delete(profileId);
          logger.info(`[SyncManager] Sub browser ${profileId} CDP reconnected successfully`);
          this.updateSyncStateStatus();
        } else {
          throw new Error("Failed to attach to sub page target");
        }
      }
    } catch (err) {
      logger.error(`[SyncManager] Reconnect attempt ${attempt} failed for ${profileId}:`, getErrorMessage(err));
      this.reconnectCdp(profileId, isMain).catch(logger.error);
    }
  }

  /*
   * Recalculates and updates the state of the active synchronizer session.
   */
  updateSyncStateStatus(): void {
    const totalSubs = this.subProfileIds.length;
    const connectedSubs = Array.from(this.connections.keys());
    const isMainConnected = !!this.mainConnection;

    if (!isMainConnected || connectedSubs.length === 0) {
      this.state = "degraded";
    } else if (connectedSubs.length === totalSubs) {
      this.state = "running";
    } else {
      this.state = "degraded";
    }
  }

  /*
   * Decodes incoming browser session target messages to keep the target reference updated.
   */
  handleCdpMessage(conn: BrowserConnection, msg: CdpMessage): void {
    if (msg.method === "Target.attachedToTarget") {
      const targetInfo = msg.params?.targetInfo;
      const sessionId = msg.params?.sessionId;
      if (targetInfo && sessionId && targetInfo.type === "page") {
        conn.pages.set(sessionId, targetInfo.targetId);
        conn.lastActiveSessionId = sessionId;

        this.sendCdp(conn.ws, "Page.enable", {}, sessionId);
        this.sendCdp(conn.ws, "Page.setLifecycleEventsEnabled", { enabled: true }, sessionId);

        if (conn.onPageAttached) {
          conn.onPageAttached();
        }
      }
    } else if (msg.method === "Target.detachedFromTarget") {
      const sessionId = msg.params?.sessionId;
      if (sessionId) {
        conn.pages.delete(sessionId);
        if (conn.lastActiveSessionId === sessionId) {
          conn.lastActiveSessionId = Array.from(conn.pages.keys())[0] || null;
        }
      }
    } else if (msg.method === "Page.lifecycleEvent") {
      const name = msg.params?.name;
      const sessionId = msg.sessionId;
      if (sessionId && (name === "init" || name === "commit")) {
        if (conn.pages.has(sessionId)) {
          conn.lastActiveSessionId = sessionId;
        }
      }
    }
  }

  /*
   * Formats and relays raw UDP inputs into CDP parameters.
   */
  dispatchUdpEvent(ev: UdpInputEvent): void {
    const isMouse = ["mouseMoved", "mousePressed", "mouseReleased", "mouseWheel"].includes(ev.type);

    if (isMouse) {
      const params: Record<string, unknown> = {
        type: ev.type,
        x: ev.x,
        y: ev.y,
        modifiers: ev.mod || 0,
      };

      if (ev.type === "mousePressed" || ev.type === "mouseReleased") {
        params.button = ev.btn && ev.btn !== "none" ? ev.btn : "left";
        params.clickCount = ev.cc > 0 ? ev.cc : 1;
      } else {
        if (ev.btn && ev.btn !== "none") {
          params.button = ev.btn;
        }
        if (ev.cc > 0) {
          params.clickCount = ev.cc;
        }
      }

      if (ev.type === "mouseWheel") {
        params.deltaX = -ev.dx;
        params.deltaY = -ev.dy;
      }

      const sendAction = () => {
        for (const conn of this.connections.values()) {
          if (conn.lastActiveSessionId) {
            this.sendCdp(conn.ws, "Input.dispatchMouseEvent", params, conn.lastActiveSessionId);
          }
        }
      };

      if (this.clickDelayMs > 0 && (ev.type === "mousePressed" || ev.type === "mouseReleased")) {
        setTimeout(sendAction, this.clickDelayMs);
      } else {
        sendAction();
      }
    } else if (["keyDown", "keyUp", "rawKeyDown", "char"].includes(ev.type)) {
      const params: Record<string, unknown> = {
        type: ev.type,
        modifiers: ev.mod || 0,
      };

      if (ev.key) params.key = ev.key;
      if (ev.code) params.code = ev.code;
      if (ev.text) params.text = ev.text;
      if (ev.vk) {
        params.windowsVirtualKeyCode = ev.vk;
        params.nativeVirtualKeyCode = ev.vk;
      }

      for (const conn of this.connections.values()) {
        if (conn.lastActiveSessionId) {
          this.sendCdp(conn.ws, "Input.dispatchKeyEvent", params, conn.lastActiveSessionId);
        }
      }
    }
  }

  /*
   * Sends stringified JSON frames down the CDP WebSocket channel.
   */
  sendCdp(ws: WebSocket, method: string, params: Record<string, unknown> = {}, sessionId?: string): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const id = ++this.idSeq;

    ws.send(
      JSON.stringify({
        id,
        method,
        params,
        ...(sessionId ? { sessionId } : {}),
      }),
    );
  }

  /*
   * Sends CDP command and registers a one-time callback response listener.
   */
  sendCdpWithCallback(ws: WebSocket, method: string, params: Record<string, unknown> = {}, callback: CdpCallback): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const id = ++this.idSeq;
    this.callbacks.set(id, callback);

    ws.send(
      JSON.stringify({
        id,
        method,
        params,
      }),
    );
  }

  /*
   * Sets up connection client instance, retrieves target context, and triggers resizing.
   */
  async configureWindowBounds(runtimeManager: RuntimeManager, layoutCallback: LayoutCallback): Promise<void> {
    const activeIds = [this.mainProfileId, ...this.subProfileIds].filter((id): id is string => Boolean(id));

    const runtimes = activeIds
      .map((id) => runtimeManager.get(id))
      .filter((runtime): runtime is RuntimeInfo => Boolean(runtime));

    if (runtimes.length === 0) return;

    const boundsData = layoutCallback(runtimes.length);

    runtimes.forEach((runtime, idx) => {
      const bounds = boundsData[idx];
      if (!bounds) return;

      const ws = new WebSocket(`ws://127.0.0.1:${runtime.cdpPort}/devtools/browser`);
      ws.once("open", () => {
        let idSeq = 0;

        const sendCmd = (method: string, params: Record<string, unknown> = {}): void => {
          ws.send(JSON.stringify({ id: ++idSeq, method, params }));
        };

        ws.on("message", (data) => {
          try {
            const msg = JSON.parse(data.toString()) as CdpMessage;
            if (msg.id === 1) {
              const targetInfos = msg.result?.targetInfos || [];
              const page = targetInfos.find((t) => t.type === "page");
              if (page) {
                sendCmd("Browser.getWindowForTarget", { targetId: page.targetId });
              } else {
                ws.close();
              }
            } else if (msg.id === 2) {
              const windowId = msg.result?.windowId;
              if (windowId) {
                sendCmd("Browser.setWindowBounds", {
                  windowId,
                  bounds: {
                    left: bounds.left,
                    top: bounds.top,
                    width: bounds.width,
                    height: bounds.height,
                    windowState: "normal",
                  },
                });
              }
              setTimeout(() => ws.close(), 100);
            }
          } catch {
            ws.close();
          }
        });

        sendCmd("Target.getTargets");
      });
      ws.on("error", () => {});
    });
  }

  /*
   * Formats window positions in tile format using resolution ratios.
   */
  async arrangeWindows(runtimeManager: RuntimeManager): Promise<void> {
    await this.configureWindowBounds(runtimeManager, (total) => {
      const cols = Math.ceil(Math.sqrt(total));
      const rows = Math.ceil(total / cols);
      const screenW = 1920;
      const screenH = 1040;
      const winW = Math.floor(screenW / cols);
      const winH = Math.floor(screenH / rows);

      return Array.from({ length: total }, (_, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        return {
          height: winH,
          left: col * winW,
          top: row * winH,
          width: winW,
        };
      });
    });
  }

  /*
   * Formats window layouts in offset cascades.
   */
  async cascadeWindows(runtimeManager: RuntimeManager): Promise<void> {
    await this.configureWindowBounds(runtimeManager, (total) => {
      const winW = 1200;
      const winH = 800;
      const offset = 40;

      return Array.from({ length: total }, (_, i) => ({
        height: winH,
        left: i * offset,
        top: i * offset,
        width: winW,
      }));
    });
  }
}

export const syncManager = new SyncManager();
