import { EventEmitter } from "node:events";

interface WindowDimensions {
  windowHeight: number;
  windowWidth: number;
}

interface ViewerCursorHubOptions {
  defaultEnabled?: boolean;
  resolveContextWindow?: ((contextId: string) => WindowDimensions | null) | null;
}

interface ViewportInput {
  clientHeight?: unknown;
  clientWidth?: unknown;
  height?: unknown;
  viewportHeight?: unknown;
  viewportWidth?: unknown;
  width?: unknown;
}

interface TargetViewport {
  contextId: string | null;
  updatedAt: number;
  viewportHeight: number;
  viewportWidth: number;
}

export interface ViewerCursorInput {
  action?: unknown;
  button?: unknown;
  clickCount?: unknown;
  offsetX?: unknown;
  offsetY?: unknown;
  targetId?: unknown;
  updatedAt?: unknown;
  viewportHeight?: unknown;
  viewportWidth?: unknown;
  visible?: boolean;
  windowHeight?: unknown;
  windowWidth?: unknown;
  x: unknown;
  y: unknown;
}

export interface ViewerCursorEvent {
  action?: string;
  button?: string;
  clickCount?: number;
  offsetX?: number;
  offsetY?: number;
  runtimeContextId: string;
  targetId: string;
  updatedAt?: number;
  viewportHeight?: number;
  viewportWidth?: number;
  visible: boolean;
  windowHeight?: number;
  windowWidth?: number;
  x: number;
  y: number;
}

export interface ViewerCursorConfigEvent {
  enabled: boolean;
  runtimeContextId: string;
}


const eventName = (contextId: string): string => `cursor:${contextId}`;


const configEventName = (contextId: string): string => `cursor-config:${contextId}`;


const normalizePoint = (value: unknown, field: string): number => {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`Viewer cursor ${field} must be finite.`);
  return number;
};


const optionalFiniteNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

export class ViewerCursorHub {
  declare defaultEnabled: boolean;
  declare enabledByContext: Map<string, boolean>;
  declare events: EventEmitter;
  declare lastCursorByContext: Map<string, ViewerCursorEvent>;
  declare resolveContextWindow: ((contextId: string) => WindowDimensions | null) | null;
  declare targetViewports: Map<string, TargetViewport>;

  constructor(options?: ViewerCursorHubOptions) {
    this.events = new EventEmitter();
    this.events.setMaxListeners(0);
    this.defaultEnabled = Boolean(options?.defaultEnabled ?? false);
    this.resolveContextWindow = typeof options?.resolveContextWindow === "function" ? options.resolveContextWindow : null;
    this.enabledByContext = new Map();
    this.lastCursorByContext = new Map();
    this.targetViewports = new Map();
  }

  isEnabled(contextId: string): boolean {
    if (!contextId) return false;
    const id = String(contextId);
    return this.enabledByContext.has(id) ? this.enabledByContext.get(id)! : this.defaultEnabled;
  }

  setEnabled(contextId: string, enabled: unknown): ViewerCursorConfigEvent {
    const id = String(contextId);
    const nextEnabled = Boolean(enabled);
    this.enabledByContext.set(id, nextEnabled);

    if (!nextEnabled) {
      const last = this.lastCursorByContext.get(id);
      this.lastCursorByContext.delete(id);

      this.events.emit(eventName(id), {
        runtimeContextId: id,
        targetId: last?.targetId || "",
        visible: false,
        x: last?.x ?? 0,
        y: last?.y ?? 0,
      });
    }

    const configEvent = {
      enabled: nextEnabled,
      runtimeContextId: id,
    };

    this.events.emit(configEventName(id), configEvent);
    return configEvent;
  }

  getState(contextId: string): { cursor: ViewerCursorEvent | null; enabled: boolean; runtimeContextId: string } {
    const id = String(contextId);
    const enabled = this.isEnabled(id);

    return {
      runtimeContextId: id,
      enabled,
      cursor: enabled ? this.lastCursorByContext.get(id) || null : null,
    };
  }

  setTargetViewport(targetId: string, viewport: ViewportInput, contextId: string | null = null): void {
    if (!targetId || !viewport) return;
    const vw = optionalFiniteNumber(viewport.viewportWidth ?? viewport.width ?? viewport.clientWidth);
    const vh = optionalFiniteNumber(viewport.viewportHeight ?? viewport.height ?? viewport.clientHeight);
    if (!vw || vw <= 0 || !vh || vh <= 0) return;

    const tid = String(targetId);

    this.targetViewports.set(tid, {
      viewportWidth: vw,
      viewportHeight: vh,
      contextId: contextId ? String(contextId) : this.targetViewports.get(tid)?.contextId || null,
      updatedAt: Date.now(),
    });

    if (contextId && this.isEnabled(contextId)) {
      const cid = String(contextId);
      const last = this.lastCursorByContext.get(cid);
      if (last && last.visible && (!last.viewportWidth || !last.viewportHeight)) {
        this.publish(cid, {
          ...last,
          viewportWidth: vw,
          viewportHeight: vh,
        });
      }
    }
  }

  getTargetViewport(targetId: string, contextId: string | null = null): TargetViewport | null {
    if (targetId && this.targetViewports.has(String(targetId))) {
      return this.targetViewports.get(String(targetId)) || null;
    }
    if (contextId) {
      const cid = String(contextId);
      for (const entry of this.targetViewports.values()) {
        if (entry.contextId === cid) return entry;
      }
    }
    return null;
  }

  publish(contextId: string, input: ViewerCursorInput): ViewerCursorEvent | null {
    const id = String(contextId);
    if (!this.isEnabled(id)) return null;

    const targetId = String(input.targetId ?? "");
    const cachedViewport = this.getTargetViewport(targetId, id);
    const viewportWidth = optionalFiniteNumber(input.viewportWidth) ?? cachedViewport?.viewportWidth;
    const viewportHeight = optionalFiniteNumber(input.viewportHeight) ?? cachedViewport?.viewportHeight;

    const event: ViewerCursorEvent = {
      runtimeContextId: id,
      targetId,
      visible: input.visible !== false,
      x: normalizePoint(input.x, "x"),
      y: normalizePoint(input.y, "y"),
    };

    if (viewportWidth !== undefined && viewportWidth > 0) event.viewportWidth = viewportWidth;
    if (viewportHeight !== undefined && viewportHeight > 0) event.viewportHeight = viewportHeight;

    const resolvedWindow = this.resolveContextWindow ? this.resolveContextWindow(id) : null;
    const windowWidth = optionalFiniteNumber(input.windowWidth) ?? optionalFiniteNumber(resolvedWindow?.windowWidth);
    const windowHeight = optionalFiniteNumber(input.windowHeight) ?? optionalFiniteNumber(resolvedWindow?.windowHeight);
    if (windowWidth !== undefined && windowWidth > 0) event.windowWidth = windowWidth;
    if (windowHeight !== undefined && windowHeight > 0) event.windowHeight = windowHeight;

    const explicitOffsetX = optionalFiniteNumber(input.offsetX);
    const explicitOffsetY = optionalFiniteNumber(input.offsetY);
    if (explicitOffsetX !== undefined) {
      event.offsetX = explicitOffsetX;
    } else if (event.windowWidth && event.viewportWidth) {
      event.offsetX = Math.max(0, Math.round((event.windowWidth - event.viewportWidth) / 2));
    }

    if (explicitOffsetY !== undefined) {
      event.offsetY = explicitOffsetY;
    } else if (event.windowHeight && event.viewportHeight) {
      const ox = event.offsetX ?? 0;
      event.offsetY = Math.max(0, event.windowHeight - event.viewportHeight - ox);
    }

    if (typeof input.action === "string" && input.action.length > 0) event.action = input.action;
    if (typeof input.button === "string" && input.button.length > 0) event.button = input.button;
    const clickCount = optionalFiniteNumber(input.clickCount);
    if (clickCount !== undefined) event.clickCount = clickCount;
    const updatedAt = optionalFiniteNumber(input.updatedAt);
    if (updatedAt !== undefined) event.updatedAt = updatedAt;

    if (event.visible) {
      this.lastCursorByContext.set(id, event);
    } else {
      this.lastCursorByContext.delete(id);
    }

    this.events.emit(eventName(id), event);
    return event;
  }

  subscribe(contextId: string, listener: (event: ViewerCursorEvent) => void): () => void {
    const name = eventName(String(contextId));
    this.events.on(name, listener);
    return () => this.events.off(name, listener);
  }

  subscribeConfig(contextId: string, listener: (event: ViewerCursorConfigEvent) => void): () => void {
    const name = configEventName(String(contextId));
    this.events.on(name, listener);
    return () => this.events.off(name, listener);
  }
}
