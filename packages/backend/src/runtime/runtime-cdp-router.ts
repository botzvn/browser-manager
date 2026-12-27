import WebSocket from "ws";
import { WebSocketServer } from "ws";

import { logger as getLogger } from "../utils/logger.js";
import { buildNativeTargetRecord, bumpNativeRevision } from "./runtime-context-manager.js";
import { getBrowserWebSocketUrl, isRuntimeTokenExpiredCdpError, isTokenGatedCdpMethod } from "./cdp-client.js";

import type { RuntimeTokenRefreshHook } from "./cdp-client.js";
import type { RuntimeCdpHostManager, RuntimeCdpRouterOptions } from "./runtime-cdp-router.interface.js";
import type { CdpConnectionMetadata, CdpCursorObservationOptions } from "./runtime-cdp-router.interface.js";
import type { RuntimeCdpViewerCursorHub, UpgradeRequest, UpgradeSocket } from "./runtime-cdp-router.interface.js";
import type { RouterWebSocket, RuntimeCdpContext, RuntimeCdpContextManager } from "./runtime-cdp-router.interface.js";
import type { CdpInternalCommand, CdpMessage, CdpPayload, PendingCdpCommand } from "./runtime-cdp-router.interface.js";
import { browserScopeFromTargetUrl, CdpDocumentQuietGate, pageTargetIdFromTargetUrl } from "../proxy/cdp-document-quiet-gate.js";

const logger = getLogger("core");

const MAX_CONNECTING_QUEUE_ITEMS = 512;
const MAX_CONNECTING_QUEUE_BYTES = 4 * 1024 * 1024;
const MAX_WS_BUFFERED_BYTES = 16 * 1024 * 1024;


type CdpRawData = string | Buffer | ArrayBuffer;


function getFrameByteLength(data: unknown): number {
  if (Buffer.isBuffer(data)) return data.byteLength;
  if (typeof data === "string") return Buffer.byteLength(data);
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}


function rawDataToText(rawData: unknown): string {
  return Buffer.isBuffer(rawData) ? rawData.toString() : String(rawData);
}


function parseCdpMessage(rawData: unknown): CdpMessage {
  return JSON.parse(rawDataToText(rawData)) as CdpMessage;
}


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Context-scoped CDP WebSocket router.
 *
 * Exposes two path patterns:
 *   /runtime-hosts/:hostId/cdp/devtools/...
 *   /runtime-contexts/:contextId/cdp/devtools/...
 *
 * For context-scoped connections, CDP commands that reference other contexts
 * or list all targets are blocked to enforce tenant isolation per plan §B5.
 *
 * In `off`/`shadow` mode, only the host path is used (equivalent to current
 * behavior).  In `on` mode, context path adds BrowserContext filtering.
 */
export class RuntimeCdpRouter {
  private readonly contextManager: RuntimeCdpContextManager;
  private readonly hostManager: RuntimeCdpHostManager;
  private readonly resolveBrowserWebSocketUrl: NonNullable<RuntimeCdpRouterOptions["resolveBrowserWebSocketUrl"]>;
  private runtimeTokenRefreshHook: RuntimeTokenRefreshHook | null = null;
  private readonly viewerCursorHub: RuntimeCdpViewerCursorHub | null;
  private readonly wss: WebSocketServer;

  constructor({ contextManager, hostManager, resolveBrowserWebSocketUrl = getBrowserWebSocketUrl, viewerCursorHub = null }: RuntimeCdpRouterOptions) {
    this.hostManager = hostManager;
    this.contextManager = contextManager;
    this.viewerCursorHub = viewerCursorHub;
    this.resolveBrowserWebSocketUrl = resolveBrowserWebSocketUrl;
    this.wss = new WebSocketServer({ noServer: true });

    this.wss.on("connection", (clientWs, _req, ...args) => {
      const { browserContextId, contextId, hostId, targetUrl } = args[0] as CdpConnectionMetadata;
      this._bridge(clientWs, targetUrl, browserContextId, contextId, hostId);
    });
  }

  setRuntimeTokenRefreshHook(hook: RuntimeTokenRefreshHook | null): void {
    this.runtimeTokenRefreshHook = hook;
  }

  /**
   * @param {import('http').IncomingMessage} request
   * @param {import('net').Socket} socket
   * @param {Buffer} head
   * @returns {boolean} true if this router handled the upgrade
   */
  handleUpgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer): boolean {
    const url = new URL(request.url || "", "http://localhost");

    const hostMatch = url.pathname.match(/^\/api\/v1\/runtime-hosts\/([^/]+)\/cdp(\/devtools\/.+)$/);
    if (hostMatch) {
      const hostId = decodeURIComponent(hostMatch[1] ?? "");
      const host = this.hostManager.get(hostId);
      if (!host) {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return true;
      }
      this._upgrade(request, socket, head, host.cdpPort, hostMatch[2] ?? "", url.search, null, null, hostId);
      return true;
    }

    const ctxMatch = url.pathname.match(/^\/api\/v1\/runtime-contexts\/([^/]+)\/cdp(\/devtools\/.+)$/);
    if (ctxMatch) {
      const contextId = decodeURIComponent(ctxMatch[1] ?? "");
      const ctx = this.contextManager.get(contextId);
      if (!ctx || ctx.state !== "active") {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return true;
      }

      const host = this.hostManager.get(ctx.hostId);
      if (!host) {
        socket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        socket.destroy();
        return true;
      }

      this._upgrade(request, socket, head, host.cdpPort, ctxMatch[2] ?? "", url.search, ctx.browserContextId ?? null, contextId, ctx.hostId);
      return true;
    }

    return false;
  }

  private async _resolveTargetUrl(cdpPort: number, devtoolsPath: string, search = ""): Promise<string> {
    if (devtoolsPath === "/devtools/browser") {
      const browserUrl = new URL(await this.resolveBrowserWebSocketUrl(cdpPort));
      browserUrl.search = search;
      return browserUrl.toString();
    }
    return `ws://127.0.0.1:${cdpPort}${devtoolsPath}${search}`;
  }

  private _upgrade(request: UpgradeRequest, socket: UpgradeSocket, head: Buffer, cdpPort: number, devtoolsPath: string, search: string, browserContextId: string | null, contextId: string | null = null, hostId: string | null = null): void {
    if (browserContextId && devtoolsPath !== "/devtools/browser") {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }

    this._resolveTargetUrl(cdpPort, devtoolsPath, search)
      .then((targetUrl) => {
        if (socket.destroyed) return;
        this.wss.handleUpgrade(request, socket, head, (ws) => {
          this.wss.emit("connection", ws, request, { targetUrl, browserContextId, contextId, hostId });
        });
      })
      .catch((error: unknown) => {
        logger.error("[CdpRouter] Failed to resolve CDP target:", getErrorMessage(error));
        if (!socket.destroyed) {
          socket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
          socket.destroy();
        }
      });
  }

  private _bridge(clientWs: RouterWebSocket, targetUrl: string, browserContextId: string | null, contextId: string | null = null, hostId: string | null = null): void {
    const targetWs = new WebSocket(targetUrl);
    targetWs.binaryType = "arraybuffer";
    const queue: Array<{ data: CdpRawData; isBinary: boolean }> = [];
    let queuedBytes = 0;
    const ownedTargetIds = new Set<string>();
    const ownedSessionIds = new Set<string>();
    const ownedDownloadGuids = new Set<string>();
    const pendingCommands = new Map<number | string, PendingCdpCommand>();
    const retryableTokenCommands = new Map<number | string, { data: CdpRawData; isBinary: boolean; retried: boolean }>();
    const sessionToTargetId = new Map<string, string>();
    const inFlightLayoutSessions = new Set<string>();
    let nextInternalCommandId = -1;

    const clearQueue = (): void => {
      queue.length = 0;
      queuedBytes = 0;
      retryableTokenCommands.clear();
    };

    const forwardToTarget = (data: CdpRawData, isBinary: boolean): void => {
      if (targetWs.readyState === WebSocket.OPEN) {
        if ((targetWs.bufferedAmount ?? 0) >= MAX_WS_BUFFERED_BYTES) {
          clearQueue();
          clientWs.close(1009, "CDP target buffer overflow");
          targetWs.close();
          return;
        }
        targetWs.send(data, { binary: isBinary });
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
      onHold: ({ method, targetId, waitMs }) =>
        logger.info(`[CdpRouter] document quiet window: holding ${method} on ${targetId.slice(0, 8)} for ${waitMs}ms`),
      send: (data, isBinary) => forwardToTarget(data as CdpRawData, isBinary),
    });

    const sendInternalCommand = ({ contextId: cmdContextId, method, sessionId, targetId }: CdpInternalCommand): void => {
      if (!sessionId || targetWs.readyState !== WebSocket.OPEN) return;
      if (inFlightLayoutSessions.has(sessionId)) return;
      inFlightLayoutSessions.add(sessionId);
      const id = nextInternalCommandId--;
      pendingCommands.set(id, {
        method,
        sessionId,
        targetId,
        contextId: cmdContextId,
        internal: true,
        onComplete: () => {
          inFlightLayoutSessions.delete(sessionId);
        },
      });
      try {
        targetWs.send(JSON.stringify({ id, sessionId, method, params: {} }));
      } catch {
        pendingCommands.delete(id);
        inFlightLayoutSessions.delete(sessionId);
      }
    };

    targetWs.onopen = () => {
      logger.debug(`[CdpRouter] targetWs open, queue=${queue.length} ctxFilter=${browserContextId || "none"}`);
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;
        targetWs.send(item.data, { binary: item.isBinary });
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

      if (this.runtimeTokenRefreshHook && retryableTokenCommands.size > 0) {
        try {
          const message = parseCdpMessage(event.data);
          if (message.id !== null && message.id !== undefined && retryableTokenCommands.has(message.id)) {
            const entry = retryableTokenCommands.get(message.id)!;
            if (message.error && isRuntimeTokenExpiredCdpError(message.error.message) && !entry.retried) {
              entry.retried = true;
              const refreshHook = this.runtimeTokenRefreshHook;
              const rawErrorFrame = event.data as CdpRawData;
              const rawErrorBinary = event.isBinary || typeof rawErrorFrame !== "string";
              const commandId = message.id;

              void refreshHook()
                .catch(() => false)
                .then((refreshed) => {
                  if (refreshed && targetWs.readyState === WebSocket.OPEN) {
                    targetWs.send(entry.data, { binary: entry.isBinary });
                    return;
                  }
                  retryableTokenCommands.delete(commandId);
                  pendingCommands.delete(commandId);
                  if (clientWs.readyState === WebSocket.OPEN) {
                    clientWs.send(rawErrorFrame, { binary: rawErrorBinary });
                  }
                });

              return;
            }
            retryableTokenCommands.delete(message.id);
          }
        } catch {
          // Ignore non-JSON CDP frames.
        }
      }

      // In context-scoped mode, filter Target.targetCreated / targetInfoChanged
      // events that belong to other browser contexts so tenants cannot observe
      // each other's targets.
      if (browserContextId) {
        const filtered = this._filterResponseForContext(
          event.data as CdpRawData,
          browserContextId,
          ownedTargetIds,
          ownedSessionIds,
          ownedDownloadGuids,
          pendingCommands,
          sessionToTargetId,
          contextId,
          hostId,
        );

        if (filtered === null) return;
        clientWs.send(filtered, { binary: event.isBinary || typeof filtered !== "string" });
        return;
      }

      if (this.viewerCursorHub && (contextId || hostId)) {
        try {
          const message = parseCdpMessage(event.data);

          const observed = this._observeTargetMessageForCursor(message, {
            browserContextId,
            contextId,
            hostId,
            pendingCommands,
            sessionToTargetId,
          });

          if (observed.suppress) return;
        } catch {
          // Ignore non-JSON CDP frames
        }
      }

      clientWs.send(event.data, { binary: event.isBinary || typeof event.data !== "string" });
    };

    targetWs.onerror = (err) => {
      clearQueue();
      logger.error("[CdpRouter] targetWs error:", getErrorMessage(err));
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close(1011, "CDP target error");
    };

    targetWs.onclose = () => {
      clearQueue();
      if (clientWs.readyState === WebSocket.OPEN) clientWs.close();
    };

    clientWs.on("message", (data, isBinary) => {
      let outgoing = data;
      if (browserContextId) {
        const prepared = this._prepareRequestForContext(
          data,
          browserContextId,
          ownedTargetIds,
          ownedSessionIds,
          pendingCommands,
          sessionToTargetId,
          contextId,
          hostId,
          sendInternalCommand,
        );

        if (prepared.error) {
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify(prepared.error));
          }
          return;
        }
        outgoing = prepared.data ?? data;
      } else if (this.viewerCursorHub && (contextId || hostId)) {
        try {
          const message = parseCdpMessage(data);

          this._observeClientMessageForCursor(message, {
            browserContextId,
            contextId,
            hostId,
            pendingCommands,
            sendInternalCommand,
            sessionToTargetId,
          });
        } catch {
          // Ignore non-JSON CDP frames
        }
      }
      const outgoingIsBinary = isBinary && outgoing === data;
      if (this.runtimeTokenRefreshHook) {
        try {
          const outgoingMessage = parseCdpMessage(outgoing);
          if (
            outgoingMessage.id !== null &&
            outgoingMessage.id !== undefined &&
            isTokenGatedCdpMethod(outgoingMessage.method)
          ) {
            retryableTokenCommands.set(outgoingMessage.id, {
              data: outgoing as CdpRawData,
              isBinary: outgoingIsBinary,
              retried: false,
            });
          }
        } catch {
          // Ignore non-JSON CDP frames.
        }
      }

      if (quietGate.handleClientMessage(outgoing, outgoingIsBinary)) return;
      forwardToTarget(outgoing as CdpRawData, outgoingIsBinary);
    });

    const unsubscribeContextDisposal =
      contextId && this.contextManager?.subscribeNativeEvents
        ? this.contextManager.subscribeNativeEvents(contextId, (event) => {
            if (event.event === "context_disposed" && clientWs.readyState === WebSocket.OPEN) {
              clientWs.close(1000, "Runtime context disposed");
            }
          })
        : null;

    const closeBridge = () => {
      quietGate.dispose();
      clearQueue();
      unsubscribeContextDisposal?.();
      targetWs.close();
    };

    clientWs.on("close", closeBridge);

    clientWs.on("error", (err) => {
      logger.error("[CdpRouter] clientWs error:", err);
      closeBridge();
    });
  }

  /**
   * Follow a user-created target only after proving that it belongs to the
   * native window currently rendered by this context's viewer. Target events
   * are asynchronous and a target with no opener can be created by a
   * noopener link, so the viewer record and the native target identity must
   * agree before changing viewer selection.
   */
  private _scheduleSameWindowUserTargetFollow(ctx: RuntimeCdpContext, targetId: string): Promise<void> {
    return (async () => {
      try {
        const liveContext = this.contextManager?.get?.(ctx.id) || ctx;
        if (!liveContext || liveContext.state !== "active") return;

        const host = this.hostManager?.get?.(liveContext.hostId) || null;
        const viewer = this.hostManager?.getContextViewer?.(liveContext.id) || null;
        const client = host ? this.contextManager.nativeClientFactory?.({ cdpPort: host.cdpPort }) : null;
        if (!client?.getWindowForTarget || !viewer?.windowId) {
          logger.debug(`[CdpRouter] Skipping viewer follow for target ${targetId}: native viewer identity is unavailable`);
          return;
        }

        const viewerTargetId = liveContext.selectedViewerTargetId || liveContext.interactiveTargetId || null;
        if (!viewerTargetId) {
          logger.debug(`[CdpRouter] Skipping viewer follow for target ${targetId}: viewer target is unavailable`);
          return;
        }

        const [targetWindowInfo, viewerWindowInfo] = await Promise.all([
          client.getWindowForTarget(targetId).catch(() => null),
          client.getWindowForTarget(viewerTargetId).catch(() => null),
        ]);

        const recordedViewerWindowId = String(viewer.windowId);

        const targetWindowId =
          targetWindowInfo?.windowId !== null && targetWindowInfo?.windowId !== undefined
            ? String(targetWindowInfo.windowId)
            : null;

        const nativeViewerWindowId =
          viewerWindowInfo?.windowId !== null && viewerWindowInfo?.windowId !== undefined
            ? String(viewerWindowInfo.windowId)
            : null;

        if (!targetWindowId || !nativeViewerWindowId || recordedViewerWindowId !== nativeViewerWindowId) {
          logger.debug(`[CdpRouter] Skipping viewer follow for target ${targetId}: window identity is stale or unavailable`);
          return;
        }
        if (targetWindowId !== nativeViewerWindowId) {
          logger.debug(`[CdpRouter] Skipping cross-window follow for target ${targetId} (targetWindow=${targetWindowId}, viewerWindow=${nativeViewerWindowId})`);
          return;
        }

        const targetInfo = client.getTargetInfo ? await client.getTargetInfo(targetId).catch(() => null) : null;
        const currentContext = this.contextManager?.get?.(ctx.id) || liveContext;
        const currentViewerWindowId = this.hostManager?.getContextViewer?.(currentContext.id)?.windowId;
        if (
          !targetInfo ||
          targetInfo.browserContextId !== currentContext.browserContextId ||
          currentContext.state !== "active" ||
          currentViewerWindowId === null ||
          currentViewerWindowId === undefined
        ) {
          logger.debug(`[CdpRouter] Skipping viewer follow for target ${targetId}: target/context changed`);
          return;
        }

        await this.contextManager.followUserCreatedViewerTarget(currentContext.id, targetId, this.hostManager);
      } catch (error: unknown) {
        logger.warn(`[CdpRouter] Failed to follow same-window user target ${targetId}: ${getErrorMessage(error)}`);
      }
    })();
  }

  /**
   * Filter CDP messages to only expose targets that belong to the given
   * browserContextId.  Returns null if the message should be suppressed.
   *
   * @param {string|Buffer} rawData
   * @param {string} browserContextId
   * @returns {string|Buffer|null}
   */
  private _filterResponseForContext(
    rawData: CdpRawData,
    browserContextId: string,
    ownedTargetIds: Set<string> = new Set(),
    ownedSessionIds: Set<string> = new Set(),
    ownedDownloadGuids: Set<string> = new Set(),
    pendingCommands: Map<number | string, PendingCdpCommand> = new Map(),
    sessionToTargetId: Map<string, string> = new Map(),
    contextId: string | null = null,
    hostId: string | null = null,
  ): CdpRawData | null {
    let message;
    try {
      message = parseCdpMessage(rawData);
    } catch {
      return rawData;
    }

    if (message.id !== null && message.id !== undefined && pendingCommands.get(message.id)?.internal) {
      const observed = this._observeTargetMessageForCursor(message, {
        browserContextId,
        contextId,
        hostId,
        pendingCommands,
        sessionToTargetId,
      });

      if (observed.suppress) return null;
    }

    if (message.sessionId && !ownedSessionIds.has(message.sessionId)) return null;
    if (message.params?.browserContextId && message.params.browserContextId !== browserContextId) return null;

    if (message.method === "Browser.downloadWillBegin") {
      if (message.params?.guid) ownedDownloadGuids.add(message.params.guid);
      return rawData;
    }
    if (message.method === "Browser.downloadProgress") {
      if (!message.params?.guid || !ownedDownloadGuids.has(message.params.guid)) return null;
      if (message.params.state === "completed" || message.params.state === "canceled") {
        ownedDownloadGuids.delete(message.params.guid);
      }
      return rawData;
    }

    if (message.method === "Target.attachedToTarget") {
      const targetInfo = message.params?.targetInfo;
      const targetId = targetInfo?.targetId;
      const ctx = this._findActiveContext(browserContextId, contextId);

      const matchesContext =
        targetInfo?.browserContextId === browserContextId ||
        (targetId && ownedTargetIds.has(targetId)) ||
        (targetId && ctx && (ctx.knownTargetIds?.has(targetId) || ctx.agentTargetIds?.has(targetId) || targetId === ctx.interactiveTargetId)) ||
        (!targetInfo?.browserContextId && ctx && (ctx.inFlightAgentTargetCount || 0) > 0);

      if (!matchesContext) return null;
      if (targetId) ownedTargetIds.add(targetId);
      if (message.params?.sessionId) {
        ownedSessionIds.add(message.params.sessionId);
        if (targetId) sessionToTargetId.set(message.params.sessionId, targetId);
      }
      return rawData;
    }

    if (message.method === "Target.detachedFromTarget") {
      const sessionId = message.params?.sessionId;
      if (!sessionId || !ownedSessionIds.has(sessionId)) return null;
      sessionToTargetId.delete(sessionId);
      return rawData;
    }

    if (message.method === "Target.targetDestroyed") {
      const targetId = message.params?.targetId;
      if (!targetId || !ownedTargetIds.has(targetId)) return null;
      ownedTargetIds.delete(targetId);
      if (this.contextManager && browserContextId) {
        const ctx = this._findActiveContext(browserContextId, contextId);
        const pendingUpsert = ctx?.pendingTargetUpserts?.get(targetId);
        if (pendingUpsert) {
          clearTimeout(pendingUpsert.timeout);
          ctx?.pendingTargetUpserts?.delete(targetId);
        }
        if (ctx && ctx.knownTargetIds?.has(targetId)) {
          ctx.agentTargetIds?.delete(targetId);
          ctx.knownTargetIds.delete(targetId);
          const revision = bumpNativeRevision(ctx);
          this.contextManager._emitNativeEvent(ctx.id, { event: "target_destroyed", targetId, revision });

          void this.contextManager
            .restoreViewerPrimaryAfterTargetDestroyed(ctx.id, targetId, this.hostManager)
            .catch((error) => logger.warn(`[CdpRouter] Failed to restore viewer target after ${targetId} closed: ${error.message}`));
        }
      }
      return rawData;
    }

    const targetEvents = new Set(["Target.targetCreated", "Target.targetInfoChanged"]);

    if (message.method && targetEvents.has(message.method)) {
      const targetBrowserContextId = message.params?.targetInfo?.browserContextId || message.params?.targetBrowserContextId;

      if (targetBrowserContextId !== browserContextId) return null;
      const targetInfo = message.params?.targetInfo;
      if (!targetInfo) return rawData;
      const targetId = targetInfo.targetId;
      if (targetId) {
        ownedTargetIds.add(targetId);
        const targetType = targetInfo.type;
        if (message.method === "Target.targetCreated" && (targetType === "page" || !targetType) && this.contextManager && browserContextId) {
          const ctx = this._findActiveContext(browserContextId, contextId);
          if (ctx) {
            ctx.knownTargetIds ??= new Set();
            if (ctx.interactiveTargetId) ctx.knownTargetIds.add(ctx.interactiveTargetId);

            // Manager-created agent targets already emit an authoritative
            // lifecycle event. Synthesizing another one here can arrive after
            // the manager has closed the target and resurrect it locally.
            if (ctx.agentTargetIds?.has(targetId)) return rawData;

            if (!ctx.knownTargetIds.has(targetId)) {
              ctx.knownTargetIds.add(targetId);
              if (!ctx.interactiveTargetId) {
                ctx.interactiveTargetId = targetId;
              }
              const isPrimary = targetId === ctx.interactiveTargetId;
              const hasOpener = !!targetInfo.openerId;

              if (isPrimary) {
                const targetObj = buildNativeTargetRecord(ctx, targetInfo, "agent");
                const revision = bumpNativeRevision(ctx);
                this.contextManager._emitNativeEvent(ctx.id, { event: "target_upserted", target: targetObj, revision, reason: "created" });
              } else if (hasOpener) {
                const targetObj = buildNativeTargetRecord(ctx, targetInfo, "user");
                const revision = bumpNativeRevision(ctx);
                this.contextManager._emitNativeEvent(ctx.id, { event: "target_upserted", target: targetObj, revision, reason: "created" });
                void this._scheduleSameWindowUserTargetFollow(ctx, targetId);
              } else if (ctx.agentTargetIds?.has(targetId)) {
                const targetObj = buildNativeTargetRecord(ctx, targetInfo, "agent");
                const revision = bumpNativeRevision(ctx);
                this.contextManager._emitNativeEvent(ctx.id, { event: "target_upserted", target: targetObj, revision, reason: "created" });
              } else {
                ctx.pendingTargetUpserts ??= new Map();
                const pendingTargetUpserts = ctx.pendingTargetUpserts;

                const timeout = setTimeout(() => {
                  pendingTargetUpserts.delete(targetId);
                  if (ctx.state !== "active" || !ctx.knownTargetIds?.has(targetId) || ctx.agentTargetIds?.has(targetId)) return;
                  const targetObj = buildNativeTargetRecord(ctx, targetInfo, "user");
                  const revision = bumpNativeRevision(ctx);
                  this.contextManager._emitNativeEvent(ctx.id, { event: "target_upserted", target: targetObj, revision, reason: "created" });
                  void this._scheduleSameWindowUserTargetFollow(ctx, targetId);
                }, 500);

                pendingTargetUpserts.set(targetId, { targetInfo, timeout });
              }
            }
          }
        }
      }
    }

    if (message.id !== null && message.id !== undefined && message.result?.targetInfo) {
      if (message.result.targetInfo.browserContextId && message.result.targetInfo.browserContextId !== browserContextId) {
        pendingCommands.delete(message.id);
        return JSON.stringify({ id: message.id, error: { code: -32000, message: "Target does not belong to this context" } });
      }
      if (message.result.targetInfo.targetId) ownedTargetIds.add(message.result.targetInfo.targetId);
      pendingCommands.delete(message.id);
      return JSON.stringify(message);
    }

    if (message.id !== null && message.id !== undefined && message.result?.targetInfos) {
      message.result.targetInfos = message.result.targetInfos.filter((target) => target.browserContextId === browserContextId);
      for (const target of message.result.targetInfos) if (target.targetId) ownedTargetIds.add(target.targetId);

      if (pendingCommands.get(message.id)?.method === "Target.getTargets") {
        pendingCommands.delete(message.id);
        return JSON.stringify(message);
      }

      pendingCommands.delete(message.id);
      return JSON.stringify(message);
    }

    if (message.id !== null && message.id !== undefined && Array.isArray(message.result?.targets)) {
      message.result.targets = message.result.targets.filter((target) => target.browserContextId === browserContextId);
      for (const target of message.result.targets) if (target.targetId) ownedTargetIds.add(target.targetId);
      pendingCommands.delete(message.id);
      return JSON.stringify(message);
    }

    if (message.id !== null && message.id !== undefined) {
      const pending = pendingCommands.get(message.id);
      pendingCommands.delete(message.id);
      if (pending?.method === "Target.createTarget" && message.result?.targetId) {
        const targetId = message.result.targetId;
        ownedTargetIds.add(targetId);
        if (this.contextManager && browserContextId) {
          const ctx = this._findActiveContext(browserContextId, contextId);
          if (ctx) {
            (ctx.agentTargetIds ??= new Set()).add(targetId);
            if (ctx.pendingTargetUpserts?.has(targetId)) {
              const pendingUpsert = ctx.pendingTargetUpserts.get(targetId);
              if (pendingUpsert) {
                clearTimeout(pendingUpsert.timeout);
                ctx.pendingTargetUpserts.delete(targetId);
                const targetObj = buildNativeTargetRecord(ctx, pendingUpsert.targetInfo, "agent");
                const revision = bumpNativeRevision(ctx);
                this.contextManager._emitNativeEvent(ctx.id, { event: "target_upserted", target: targetObj, revision, reason: "created" });
              }
            }
          }
        }
      }
      if (pending?.method && ["Target.attachToBrowserTarget", "Target.attachToTarget"].includes(pending.method) && message.result?.sessionId) {
        ownedSessionIds.add(message.result.sessionId);
        if (pending?.targetId) sessionToTargetId.set(message.result.sessionId, pending.targetId);
      }
      if (pending?.method === "Target.detachFromTarget") {
        const detachedSessionId = pending.targetSessionId || pending.sessionId;
        if (detachedSessionId) {
          ownedSessionIds.delete(detachedSessionId);
          sessionToTargetId.delete(detachedSessionId);
        }
      }
      if (pending?.method === "Page.getLayoutMetrics" && message.result) {
        const targetId = pending.targetId || (pending.sessionId ? sessionToTargetId.get(pending.sessionId) : null);
        this._recordLayoutMetrics(message.result, targetId, this._resolveContextId({ contextId, browserContextId, hostId }));
      }
      return rawData;
    }

    return rawData;
  }

  private _prepareRequestForContext(
    rawData: CdpRawData,
    browserContextId: string,
    ownedTargetIds: Set<string> = new Set(),
    ownedSessionIds: Set<string> = new Set(),
    pendingCommands: Map<number | string, PendingCdpCommand> = new Map(),
    sessionToTargetId: Map<string, string> = new Map(),
    contextId: string | null = null,
    hostId: string | null = null,
    sendInternalCommand: ((command: CdpInternalCommand) => void) | null = null,
  ): { data?: CdpRawData; error?: CdpMessage } {
    let message;
    try {
      message = parseCdpMessage(rawData);
    } catch {
      return { error: this._cdpIsolationError(null, "Malformed CDP request") };
    }

    const deniedMethods = new Set([
      "Botzvn.createBrowserContext",
      "Botzvn.disposeBrowserContext",
      "Botzvn.getContextStatus",
      "Browser.close",
      "Target.createBrowserContext",
      "Target.disposeBrowserContext",
      "Target.getBrowserContexts",
      "Target.setRemoteLocations",
      "Target.attachToBrowserTarget",
    ]);

    if (message.method && deniedMethods.has(message.method)) {
      return { error: this._cdpIsolationError(message.id, `${message.method} is not available on a session endpoint`) };
    }

    const referencedSessionId = message.sessionId ?? message.params?.sessionId;
    if (referencedSessionId && !ownedSessionIds.has(referencedSessionId)) {
      return { error: this._cdpIsolationError(message.id, "CDP session does not belong to this runtime session", "SESSION_CONTEXT_MISMATCH") };
    }
    if (message.params?.browserContextId && message.params.browserContextId !== browserContextId) {
      return { error: this._cdpIsolationError(message.id, "Target does not belong to the requested runtime context", "TARGET_CONTEXT_MISMATCH") };
    }

    let mutatedRequest = false;

    const contextBoundMethods = new Set([
      "Browser.grantPermissions",
      "Browser.resetPermissions",
      "Browser.setDownloadBehavior",
      "Storage.clearCookies",
      "Storage.getCookies",
      "Storage.setCookies",
      "Target.createTarget",
    ]);

    if (message.method && contextBoundMethods.has(message.method)) {
      message.params = { ...(message.params || {}), browserContextId };
      mutatedRequest = true;
    }

    const targetBoundMethods = new Set(["Target.activateTarget", "Target.attachToTarget", "Target.closeTarget", "Target.getTargetInfo"]);
    if (message.method && targetBoundMethods.has(message.method)) {
      const targetId = message.params?.targetId;
      if (targetId && !ownedTargetIds.has(targetId)) {
        let allowed = false;
        if (this.contextManager && browserContextId) {
          const ctx = this._findActiveContext(browserContextId, contextId);
          if (ctx && (ctx.agentTargetIds?.has(targetId) || targetId === ctx.interactiveTargetId)) {
            allowed = true;
            ownedTargetIds.add(targetId);
          }
        }
        if (!allowed && message.method !== "Target.getTargetInfo") {
          return { error: this._cdpIsolationError(message.id, "Target does not belong to the requested runtime context", "TARGET_CONTEXT_MISMATCH") };
        } else if (!allowed && message.method === "Target.getTargetInfo") {
          return { error: this._cdpIsolationError(message.id, "No target with given id found", -32000) };
        }
      }
    }

    if (message.id !== null && message.id !== undefined) {
      pendingCommands.set(message.id, {
        method: message.method,
        sessionId: referencedSessionId,
        targetId: message.params?.targetId,
        targetSessionId: message.params?.sessionId,
      });
    }

    this._observeClientMessageForCursor(message, {
      browserContextId,
      contextId,
      hostId,
      pendingCommands,
      sendInternalCommand,
      sessionToTargetId,
    });

    return { data: mutatedRequest ? JSON.stringify(message) : rawData };
  }

  private _findActiveContext(browserContextId: string | null, contextId: string | null = null): RuntimeCdpContext | null {
    if (!this.contextManager) return null;
    if (contextId) {
      const direct = this.contextManager.get?.(contextId);
      if (direct && direct.state === "active" && (!browserContextId || direct.browserContextId === browserContextId)) {
        return direct;
      }
    }
    if (!browserContextId || !this.contextManager.contexts) return null;
    for (const candidate of this.contextManager.contexts.values()) {
      if (candidate.browserContextId === browserContextId && candidate.state === "active") {
        return candidate;
      }
    }
    return null;
  }

  private _resolveContextId({ browserContextId = null, contextId = null, hostId = null }: { browserContextId?: string | null; contextId?: string | null; hostId?: string | null } = {}): string | null {
    if (contextId) return contextId;
    if (!this.contextManager?.contexts) return null;
    if (browserContextId) {
      const ctx = this._findActiveContext(browserContextId);
      if (ctx) return ctx.id;
    }
    if (hostId) {
      let matchedId: string | null = null;
      for (const candidate of this.contextManager.contexts.values()) {
        if (candidate.hostId === hostId && candidate.state === "active") {
          if (matchedId) return null;
          matchedId = candidate.id;
        }
      }
      if (matchedId) return matchedId;
    }
    return null;
  }

  private _recordLayoutMetrics(result: CdpPayload, targetId: string | null | undefined, contextId: string | null): void {
    const setTargetViewport = this.viewerCursorHub?.setTargetViewport;
    if (!setTargetViewport || !result) return;
    const vp = result.cssVisualViewport || result.cssLayoutViewport || result.visualViewport;
    const width = Number(vp?.clientWidth);
    const height = Number(vp?.clientHeight);
    if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return;

    const resolvedTargetId =
      targetId ||
      (contextId && this.contextManager?.get?.(contextId)?.selectedViewerTargetId) ||
      (contextId && this.contextManager?.get?.(contextId)?.interactiveTargetId) ||
      "";

    if (!resolvedTargetId) return;
    setTargetViewport.call(this.viewerCursorHub, resolvedTargetId, { viewportWidth: width, viewportHeight: height }, contextId);
  }

  private _observeTargetMessageForCursor(message: CdpMessage, { pendingCommands, sessionToTargetId, browserContextId = null, contextId = null, hostId = null }: CdpCursorObservationOptions): { suppress: boolean } {
    if (message.id !== null && message.id !== undefined && pendingCommands?.get(message.id)?.internal) {
      const pending = pendingCommands.get(message.id);
      pendingCommands.delete(message.id);
      if (!pending) return { suppress: false };
      pending.onComplete?.();
      if (pending.method === "Page.getLayoutMetrics" && message.result) {
        const resolvedContextId = pending.contextId || this._resolveContextId({ contextId, browserContextId, hostId });
        this._recordLayoutMetrics(message.result, pending.targetId, resolvedContextId);
      }
      return { suppress: true };
    }

    if (message.method === "Target.attachedToTarget") {
      const sessionId = message.params?.sessionId;
      const targetId = message.params?.targetInfo?.targetId;
      if (sessionId && targetId && sessionToTargetId) {
        sessionToTargetId.set(sessionId, targetId);
      }
      return { suppress: false };
    }

    if (message.method === "Target.detachedFromTarget") {
      const sessionId = message.params?.sessionId;
      if (sessionId && sessionToTargetId) {
        sessionToTargetId.delete(sessionId);
      }
      return { suppress: false };
    }

    if (message.id !== null && message.id !== undefined && pendingCommands) {
      const pending = pendingCommands.get(message.id);
      if (!browserContextId) {
        pendingCommands.delete(message.id);
      }
      if (pending?.method === "Target.attachToTarget" && message.result?.sessionId && pending.targetId && sessionToTargetId) {
        sessionToTargetId.set(message.result.sessionId, pending.targetId);
      }
      if (pending?.method === "Page.getLayoutMetrics" && message.result) {
        const targetId = pending.targetId || (pending.sessionId && sessionToTargetId ? sessionToTargetId.get(pending.sessionId) : null);
        const resolvedContextId = this._resolveContextId({ contextId, browserContextId, hostId });
        this._recordLayoutMetrics(message.result, targetId, resolvedContextId);
      }
    }

    return { suppress: false };
  }

  private _observeClientMessageForCursor(
    message: CdpMessage,
    { pendingCommands, sessionToTargetId, browserContextId = null, contextId = null, hostId = null, sendInternalCommand = null }: CdpCursorObservationOptions,
  ): void {
    if (!this.viewerCursorHub || !message || typeof message !== "object") return;

    if (
      !browserContextId &&
      message.id !== null &&
      message.id !== undefined &&
      pendingCommands &&
      (message.method === "Target.attachToTarget" || message.method === "Page.getLayoutMetrics")
    ) {
      pendingCommands.set(message.id, {
        method: message.method,
        sessionId: message.sessionId ?? message.params?.sessionId,
        targetId: message.params?.targetId,
      });
    }

    let mouseSessionId = message.sessionId;
    let mouseParams: CdpPayload | null = null;
    if (message.method === "Input.dispatchMouseEvent") {
      mouseParams = message.params ?? null;
    } else if (
      message.method === "Target.sendMessageToTarget" &&
      typeof message.params?.message === "string" &&
      message.params.message.includes("Input.dispatchMouseEvent")
    ) {
      try {
        const inner = JSON.parse(message.params.message) as CdpMessage;
        if (inner?.method === "Input.dispatchMouseEvent") {
          mouseSessionId = message.params.sessionId || inner.sessionId;
          mouseParams = inner.params ?? null;
        }
      } catch {
        // Ignore malformed nested message
      }
    }

    if (!mouseParams) return;

    const resolvedContextId = this._resolveContextId({ contextId, browserContextId, hostId });
    if (!resolvedContextId || !this.viewerCursorHub.isEnabled(resolvedContextId)) return;

    const x = Number(mouseParams.x);
    const y = Number(mouseParams.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;

    const ctx = this.contextManager?.get?.(resolvedContextId) || null;

    const targetId =
      (mouseSessionId && sessionToTargetId ? sessionToTargetId.get(mouseSessionId) : null) ||
      ctx?.selectedViewerTargetId ||
      ctx?.interactiveTargetId ||
      "";

    const cachedViewport = this.viewerCursorHub.getTargetViewport?.(targetId, resolvedContextId);
    if ((!cachedViewport || Date.now() - (cachedViewport.updatedAt || 0) > 5000) && mouseSessionId && typeof sendInternalCommand === "function") {
      sendInternalCommand({
        targetId,
        contextId: resolvedContextId,
        method: "Page.getLayoutMetrics",
        sessionId: mouseSessionId,
      });
    }

    const type = mouseParams.type;

    const action =
      type === "mousePressed"
        ? "down"
        : type === "mouseReleased"
          ? "up"
          : type === "mouseWheel"
            ? "wheel"
            : "move";

    this.viewerCursorHub.publish(resolvedContextId, {
      action,
      targetId,
      x,
      y,
      button: typeof mouseParams.button === "string" ? mouseParams.button : undefined,
      clickCount: Number.isFinite(Number(mouseParams.clickCount)) ? Number(mouseParams.clickCount) : undefined,
      updatedAt: Date.now(),
      visible: true,
    });
  }

  private _cdpIsolationError(id: CdpMessage["id"], message: string, code: number | string = -32000): CdpMessage {
    if (typeof code === "string") {
      return { id: id ?? 0, error: { code: -32000, message, data: { code } } };
    }
    return { id: id ?? 0, error: { code, message } };
  }
}
