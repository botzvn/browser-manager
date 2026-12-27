/**
 * Holds page-touching CDP commands while a freshly committed document boots.
 *
 * Anti-bot SDKs (for example Shopee SFU) collect their risk payload during the
 * first seconds after a document commits. Any CDP client that evaluates script,
 * walks the DOM/accessibility tree or dispatches input inside that window shifts
 * what the SDK observes. This gate sits in the manager's CDP proxies, so it
 * applies to every client (Playwright, raw CDP ports, future code) without
 * relying on agent instructions.
 *
 * State is keyed by browser endpoint + target id and shared across proxy
 * connections, because one agent run talks to the same tab over several
 * sockets (Playwright and a raw CDP port).
 */

const DEFAULT_QUIET_WINDOW_MS = 4_500;
const PENDING_NAVIGATION_CAP_MS = 15_000;

const HELD_METHODS = new Set([
  "Page.captureScreenshot",
  "Page.captureSnapshot",
  "Page.createIsolatedWorld",
  "Page.getLayoutMetrics",
  "Page.startScreencast",
  "Runtime.callFunctionOn",
  "Runtime.compileScript",
  "Runtime.evaluate",
  "Runtime.getProperties",
  "Runtime.globalLexicalScopeNames",
  "Runtime.queryObjects",
  "Runtime.runScript",
]);

const HELD_DOMAIN_PREFIXES = [
  "Accessibility.",
  "Animation.",
  "CSS.",
  "DOM.",
  "DOMDebugger.",
  "DOMSnapshot.",
  "Input.",
  "LayerTree.",
  "Overlay.",
];

const NAVIGATION_METHODS = new Set(["Page.navigate", "Page.navigateToHistoryEntry", "Page.reload"]);

export function isPageTouchingCdpMethod(method: string | undefined): boolean {
  if (!method) return false;
  if (HELD_METHODS.has(method)) return true;
  return HELD_DOMAIN_PREFIXES.some((prefix) => method.startsWith(prefix));
}

export function resolveDocumentQuietWindowMs(raw: string | undefined = process.env.BOTZVN_CDP_DOCUMENT_QUIET_MS): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_QUIET_WINDOW_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_QUIET_WINDOW_MS;
}

interface TargetQuietState {
  pendingNavigationUntil: number;
  quietUntil: number;
}

type Listener = () => void;

/** Process-wide quiet state per browser target, shared by all proxy connections. */
export class DocumentQuietRegistry {
  private readonly states = new Map<string, TargetQuietState>();
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(private readonly now: () => number = Date.now) {}

  private state(key: string): TargetQuietState {
    let state = this.states.get(key);
    if (!state) {
      state = { pendingNavigationUntil: 0, quietUntil: 0 };
      this.states.set(key, state);
    }
    return state;
  }

  /** Milliseconds a page-touching command must still wait; 0 when the page is settled. */
  remainingMs(key: string): number {
    const state = this.states.get(key);
    if (!state) return 0;
    const now = this.now();
    const until = Math.max(state.quietUntil, state.pendingNavigationUntil);
    return until > now ? until - now : 0;
  }

  markNavigationRequested(key: string): void {
    this.state(key).pendingNavigationUntil = this.now() + PENDING_NAVIGATION_CAP_MS;
    this.notify(key);
  }

  clearPendingNavigation(key: string): void {
    const state = this.states.get(key);
    if (!state) return;
    state.pendingNavigationUntil = 0;
    this.notify(key);
  }

  markDocumentCommitted(key: string, quietMs: number): void {
    const state = this.state(key);
    state.pendingNavigationUntil = 0;
    state.quietUntil = this.now() + quietMs;
    this.notify(key);
  }

  forget(key: string): void {
    this.states.delete(key);
    this.notify(key);
  }

  subscribe(key: string, listener: Listener): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set?.size === 0) this.listeners.delete(key);
    };
  }

  private notify(key: string): void {
    for (const listener of [...(this.listeners.get(key) ?? [])]) listener();
  }
}

export const sharedDocumentQuietRegistry = new DocumentQuietRegistry();

interface CdpFrame {
  error?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  sessionId?: unknown;
}

interface HeldFrame {
  data: unknown;
  isBinary: boolean;
}

export interface CdpDocumentQuietGateOptions {
  /** Identifies the browser behind the proxy, e.g. "127.0.0.1:9301". */
  browserScope: string;
  /** Target id when the client connected to /devtools/page/<id> (sessionless frames). */
  pageTargetId?: string | null;
  quietMs?: number;
  registry?: DocumentQuietRegistry;
  clearTimer?: (handle: unknown) => void;
  onHold?: (info: { method: string; targetId: string; waitMs: number }) => void;
  send: (data: unknown, isBinary: boolean) => void;
  setTimer?: (callback: () => void, ms: number) => unknown;
}

function parseFrame(data: unknown): CdpFrame | null {
  try {
    let text: string;
    if (typeof data === "string") text = data;
    else if (Buffer.isBuffer(data)) text = data.toString("utf8");
    else if (data instanceof ArrayBuffer) text = Buffer.from(data).toString("utf8");
    else if (Array.isArray(data)) text = Buffer.concat(data as Buffer[]).toString("utf8");
    else if (ArrayBuffer.isView(data)) text = Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8");
    else return null;
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as CdpFrame) : null;
  } catch {
    return null;
  }
}

const isWebDocumentUrl = (url: unknown): boolean => typeof url === "string" && /^https?:/iu.test(url);

/** One per proxied client connection. */
export class CdpDocumentQuietGate {
  private readonly registry: DocumentQuietRegistry;
  private readonly quietMs: number;
  private readonly sessionTargets = new Map<string, string>();
  private readonly pageTargets = new Set<string>();
  private readonly attachRequests = new Map<string, string>();
  private readonly navigationRequests = new Map<string, { method: string; targetId: string }>();
  private readonly held = new Map<string, HeldFrame[]>();
  private readonly timers = new Map<string, unknown>();
  private readonly unsubscribers = new Map<string, () => void>();
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private disposed = false;

  constructor(private readonly options: CdpDocumentQuietGateOptions) {
    this.registry = options.registry ?? sharedDocumentQuietRegistry;
    this.quietMs = options.quietMs ?? resolveDocumentQuietWindowMs();
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
    if (options.pageTargetId) {
      this.sessionTargets.set("", options.pageTargetId);
      this.pageTargets.add(options.pageTargetId);
    }
  }

  get enabled(): boolean {
    return this.quietMs > 0;
  }

  private key(targetId: string): string {
    return `${this.options.browserScope}|${targetId}`;
  }

  private targetForSession(sessionId: unknown): string | null {
    const id = typeof sessionId === "string" ? sessionId : "";
    const targetId = this.sessionTargets.get(id);
    return targetId && this.pageTargets.has(targetId) ? targetId : null;
  }

  /** Feed every browser-to-client frame through here before forwarding it. */
  observeTargetMessage(data: unknown): void {
    if (!this.enabled) return;
    const frame = parseFrame(data);
    if (!frame) return;

    if (frame.method === "Target.attachedToTarget") {
      const info = frame.params?.targetInfo as { targetId?: unknown; type?: unknown } | undefined;
      const sessionId = frame.params?.sessionId;
      if (typeof sessionId === "string" && typeof info?.targetId === "string") {
        this.sessionTargets.set(sessionId, info.targetId);
        if (info.type === "page") this.pageTargets.add(info.targetId);
      }
      return;
    }

    if (frame.method === "Target.detachedFromTarget") {
      const sessionId = frame.params?.sessionId;
      if (typeof sessionId === "string") {
        this.flushSession(sessionId);
        this.sessionTargets.delete(sessionId);
      }
      return;
    }

    if (frame.method === "Target.targetDestroyed") {
      const targetId = frame.params?.targetId;
      if (typeof targetId === "string") this.registry.forget(this.key(targetId));
      return;
    }

    if (frame.method === "Page.frameNavigated") {
      const targetId = this.targetForSession(frame.sessionId);
      const navigated = frame.params?.frame as { parentId?: unknown; url?: unknown } | undefined;
      if (!targetId || !navigated || navigated.parentId) return;
      if (frame.params?.type === "BackForwardCacheRestore") return;
      if (isWebDocumentUrl(navigated.url)) {
        this.registry.markDocumentCommitted(this.key(targetId), this.quietMs);
      } else {
        this.registry.clearPendingNavigation(this.key(targetId));
      }
      return;
    }

    if (frame.id !== undefined && frame.id !== null) {
      const requestKey = `${String(frame.sessionId ?? "")}#${String(frame.id)}`;
      const attachTarget = this.attachRequests.get(requestKey);
      if (attachTarget) {
        this.attachRequests.delete(requestKey);
        const sessionId = frame.result?.sessionId;
        if (typeof sessionId === "string") this.sessionTargets.set(sessionId, attachTarget);
        return;
      }
      const navigation = this.navigationRequests.get(requestKey);
      if (navigation) {
        this.navigationRequests.delete(requestKey);
        const failed = Boolean(frame.error) || Boolean(frame.result?.errorText);
        // Page.navigate omits loaderId when the navigation stayed in the same document.
        const sameDocument = navigation.method === "Page.navigate" && frame.result !== undefined && !("loaderId" in frame.result);
        if (failed || sameDocument) this.registry.clearPendingNavigation(this.key(navigation.targetId));
      }
    }
  }

  /**
   * Returns true when the gate took ownership of the frame (it will be sent
   * later through options.send); false when the caller should send it now.
   */
  handleClientMessage(data: unknown, isBinary: boolean): boolean {
    if (!this.enabled || this.disposed) return false;
    const frame = parseFrame(data);
    if (!frame) return false;
    const sessionId = typeof frame.sessionId === "string" ? frame.sessionId : "";
    const method = typeof frame.method === "string" ? frame.method : undefined;

    if (method === "Target.attachToTarget" && typeof frame.params?.targetId === "string") {
      this.attachRequests.set(`${sessionId}#${String(frame.id)}`, frame.params.targetId);
    }

    const targetId = this.targetForSession(sessionId);
    if (!targetId) return false;

    const queue = this.held.get(sessionId);
    if (queue && queue.length > 0) {
      // Keep per-session ordering once anything is held.
      queue.push({ data, isBinary });
      this.trackNavigation(method, sessionId, frame.id, targetId);
      return true;
    }

    if (isPageTouchingCdpMethod(method)) {
      const waitMs = this.registry.remainingMs(this.key(targetId));
      if (waitMs > 0) {
        this.held.set(sessionId, [{ data, isBinary }]);
        this.options.onHold?.({ method: method!, targetId, waitMs });
        this.watch(sessionId, targetId);
        return true;
      }
    }

    this.trackNavigation(method, sessionId, frame.id, targetId);
    return false;
  }

  private trackNavigation(method: string | undefined, sessionId: string, id: unknown, targetId: string): void {
    if (!method || !NAVIGATION_METHODS.has(method)) return;
    this.registry.markNavigationRequested(this.key(targetId));
    if (id !== undefined && id !== null) this.navigationRequests.set(`${sessionId}#${String(id)}`, { method, targetId });
  }

  private watch(sessionId: string, targetId: string): void {
    const key = this.key(targetId);
    if (!this.unsubscribers.has(sessionId)) {
      this.unsubscribers.set(sessionId, this.registry.subscribe(key, () => this.schedule(sessionId, targetId)));
    }
    this.schedule(sessionId, targetId);
  }

  private schedule(sessionId: string, targetId: string): void {
    const existing = this.timers.get(sessionId);
    if (existing !== undefined) this.clearTimer(existing);
    const waitMs = this.registry.remainingMs(this.key(targetId));
    this.timers.set(
      sessionId,
      this.setTimer(() => {
        this.timers.delete(sessionId);
        if (this.registry.remainingMs(this.key(targetId)) > 0) {
          this.schedule(sessionId, targetId);
          return;
        }
        this.flushSession(sessionId);
      }, Math.max(0, waitMs)),
    );
  }

  private flushSession(sessionId: string): void {
    const timer = this.timers.get(sessionId);
    if (timer !== undefined) this.clearTimer(timer);
    this.timers.delete(sessionId);
    this.unsubscribers.get(sessionId)?.();
    this.unsubscribers.delete(sessionId);
    const queue = this.held.get(sessionId) ?? [];
    this.held.delete(sessionId);
    if (this.disposed) return;
    for (const item of queue) {
      const frame = parseFrame(item.data);
      const targetId = this.targetForSession(sessionId);
      if (frame && targetId) {
        this.trackNavigation(typeof frame.method === "string" ? frame.method : undefined, sessionId, frame.id, targetId);
      }
      this.options.send(item.data, item.isBinary);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) this.clearTimer(timer);
    this.timers.clear();
    for (const unsubscribe of this.unsubscribers.values()) unsubscribe();
    this.unsubscribers.clear();
    this.held.clear();
  }
}

/** "127.0.0.1:9301" from a ws://127.0.0.1:9301/devtools/... URL. */
export function browserScopeFromTargetUrl(targetUrl: string): string {
  try {
    return new URL(targetUrl).host;
  } catch {
    return targetUrl;
  }
}

/** Target id for /devtools/page/<id> endpoints; null for browser endpoints. */
export function pageTargetIdFromTargetUrl(targetUrl: string): string | null {
  try {
    const match = new URL(targetUrl).pathname.match(/^\/devtools\/page\/([^/]+)$/u);
    return match ? decodeURIComponent(match[1]!) : null;
  } catch {
    return null;
  }
}
