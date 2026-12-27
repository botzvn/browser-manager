import type WebSocket from "ws";
import type { ViewerCursorInput } from "./viewer-cursor-hub.js";

export interface CdpTargetInfo {
  [key: string]: unknown;
  browserContextId?: string | null | undefined;
  openerId?: string;
  targetId?: string;
  type?: string;
}

export interface CdpPayload {
  [key: string]: unknown;
  browserContextId?: string;
  button?: unknown;
  clickCount?: unknown;
  cssLayoutViewport?: CdpPayload;
  cssVisualViewport?: CdpPayload;
  guid?: string;
  height?: unknown;
  message?: unknown;
  sessionId?: string;
  state?: string;
  targetId?: string;
  targetInfo?: CdpTargetInfo;
  targetInfos?: CdpTargetInfo[];
  targets?: CdpTargetInfo[];
  type?: unknown;
  viewport?: CdpPayload;
  visualViewport?: CdpPayload;
  width?: unknown;
  windowId?: unknown;
  x?: unknown;
  y?: unknown;
}

export interface CdpMessage {
  [key: string]: unknown;
  error?: CdpPayload;
  id?: number | string | null;
  method?: string;
  params?: CdpPayload;
  result?: CdpPayload;
  sessionId?: string;
}

export interface PendingCdpCommand {
  contextId?: string | null | undefined;
  internal?: boolean | undefined;
  method?: string | undefined;
  onComplete?: (() => void) | undefined;
  sessionId?: string | undefined;
  targetId?: string | undefined;
  targetSessionId?: string | undefined;
}

export interface RuntimeCdpContext {
  [key: string]: unknown;
  agentTargetIds?: Set<string>;
  browserContextId?: string | null;
  hostId: string;
  id: string;
  inFlightAgentTargetCount?: number;
  interactiveTargetId?: string | null;
  knownTargetIds?: Set<string>;
  pendingTargetUpserts?: Map<string, { targetInfo: CdpTargetInfo; timeout: ReturnType<typeof setTimeout> }>;
  selectedViewerTargetId?: string | null;
  state: string;
}

export interface RuntimeCdpHost {
  cdpPort: number;
}

export interface RuntimeCdpHostManager {
  get(hostId: string): RuntimeCdpHost | null;
  getContextViewer?(contextId: string): { windowId?: string | number | null } | null;
}

export interface RuntimeCdpContextManager {
  contexts: Map<string, RuntimeCdpContext>;
  _emitNativeEvent(contextId: string, event: CdpMessage): void;
  followUserCreatedViewerTarget(contextId: string, targetId: string, hostManager: RuntimeCdpHostManager): Promise<unknown>;
  get(contextId: string): RuntimeCdpContext | null;
  nativeClientFactory?(options: { cdpPort: number }): RuntimeCdpNativeClient;
  restoreViewerPrimaryAfterTargetDestroyed(contextId: string, targetId: string, hostManager: RuntimeCdpHostManager): Promise<unknown>;
  subscribeNativeEvents?(contextId: string, listener: (event: CdpMessage) => void): () => void;
}

export interface RuntimeCdpNativeClient {
  getTargetInfo?(targetId: string): Promise<CdpTargetInfo | null>;
  getWindowForTarget?(targetId: string): Promise<{ windowId?: unknown } | null>;
}

export interface RuntimeCdpViewerCursorHub {
  getTargetViewport?(targetId: string, contextId: string): { updatedAt?: number } | null;
  isEnabled(contextId: string): boolean;
  publish(contextId: string, event: ViewerCursorInput): unknown;
  setTargetViewport?(targetId: string, viewport: { viewportHeight: number; viewportWidth: number }, contextId: string | null): void;
}

export type ResolveBrowserWebSocketUrl = (cdpPort: number) => Promise<string>;

export interface RuntimeCdpRouterOptions {
  contextManager: RuntimeCdpContextManager;
  hostManager: RuntimeCdpHostManager;
  resolveBrowserWebSocketUrl?: ResolveBrowserWebSocketUrl;
  viewerCursorHub?: RuntimeCdpViewerCursorHub | null;
}

export interface CdpConnectionMetadata {
  browserContextId: string | null;
  contextId: string | null;
  hostId: string | null;
  targetUrl: string;
}

export interface CdpCursorObservationOptions {
  browserContextId?: string | null;
  contextId?: string | null;
  hostId?: string | null;
  pendingCommands?: Map<number | string, PendingCdpCommand>;
  sendInternalCommand?: ((command: CdpInternalCommand) => void) | null;
  sessionToTargetId?: Map<string, string>;
}

export interface CdpInternalCommand {
  contextId: string;
  method: string;
  sessionId: string;
  targetId?: string;
  onComplete?: () => void;
}

export type RouterWebSocket = WebSocket;

export interface UpgradeRequest {
  url?: string;
}

export interface UpgradeSocket {
  destroyed: boolean;
  destroy(): void;
  write(data: string): boolean;
}
