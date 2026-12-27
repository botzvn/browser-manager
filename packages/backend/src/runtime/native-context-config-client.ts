import crypto from "node:crypto";

import { logger as getLogger } from "../utils/logger.js";
import { callCDP, getBrowserWebSocketUrl } from "./cdp-client.js";
import { stripChromiumManagedFingerprintFields } from "../modules/profiles/profiles.service.js";

import type { ProfileData } from "../modules/profiles/profiles.interface.js";

const logger = getLogger("core");


type CdpResult = Record<string, unknown>;

interface ErrorWithCode extends Error {
  code?: string;
}

interface TargetInfo {
  [key: string]: unknown;
  browserContextId?: string;
  targetId: string;
  type: string;
  url?: string;
}

interface ProxyConfig {
  host: string;
  password: string | null;
  port: number;
  type: string;
  username: string | null;
}

interface ContextBounds {
  height: number;
  width: number;
  x: number;
  y: number;
}

interface ClearOriginOptions {
  clearCookies?: boolean;
  clearHttpCache?: boolean;
  origin?: string;
  storageTypes?: string;
}

interface CompiledConfig {
  configDigest: string;
  payload: CdpResult;
  proxy: ProxyConfig | null;
  proxyDigest: string | null;
}


function isPlainObject(value: unknown): value is ProfileData {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}


function isTargetInfo(value: unknown): value is TargetInfo {
  if (!isPlainObject(value)) return false;
  return typeof value.targetId === "string" && typeof value.type === "string";
}


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


export function createPageTargetParams(params: Record<string, unknown>): Record<string, unknown> {
  return { ...params, forTab: false };
}


export function assertPageTarget(targetInfo: TargetInfo | null | undefined, operation: string): TargetInfo {
  if (targetInfo?.type === "page") return targetInfo;
  const error: ErrorWithCode = new Error(`${operation} did not create a renderer page target`);
  error.code = "AUTOMATION_PAGE_TARGET_REQUIRED";
  throw error;
}


/** Merge only identity data; arrays and scalar values intentionally replace the parent value. */
function mergeFingerprint(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) return override ?? base;
  const merged = { ...base };
  for (const [key, value] of Object.entries(override)) {
    merged[key] = isPlainObject(value) && isPlainObject(base[key]) ? mergeFingerprint(base[key], value) : value;
  }
  return merged;
}

/**
 * Compiles a fingerprint/proxy config for a native BrowserContext and
 * delivers it via the Chromium CDP channel.
 *
 * Botzvn.createBrowserContext is mandatory. Falling back to the standard CDP
 * command would silently create an OffTheRecord Profile and break persistent
 * cookies, storage and browser identity.
 */
interface NativeContextConfigClientOptions {
  cdpPort: number;
  displayScale?: number | undefined;
}

export class NativeContextConfigClient {
  declare cdpPort: number;
  declare displayScale: number;

  constructor({ cdpPort, displayScale = 1 }: NativeContextConfigClientOptions) {
    const normalizedScale =
      typeof displayScale === "number" && Number.isFinite(displayScale) && displayScale > 0 && displayScale < 1
        ? displayScale
        : 1;

    this.cdpPort = cdpPort;
    this.displayScale = normalizedScale;
  }

  /**
   * Compile a normalized config payload from a profile.
   *
   * @param {object} profile - Full profile record from DB.
   * @param {object} [override] - `{ fingerprint, proxy }` session identity override.
   *   Legacy flat fingerprint overrides remain supported for existing API clients.
   * @returns {{ payload: object, configDigest: string, proxyDigest: string }}
   */
  compileConfig(profile: ProfileData, override: ProfileData = {}): CompiledConfig {
    const raw = this._resolveFingerprint(profile);
    const isStructuredOverride = isPlainObject(override) && (Object.hasOwn(override, "fingerprint") || Object.hasOwn(override, "proxy"));
    const fingerprintOverride = isStructuredOverride ? override.fingerprint || {} : override;
    const merged = mergeFingerprint(raw, fingerprintOverride);
    const mergedProfile = isPlainObject(merged) ? merged : {};
    const normalized = stripChromiumManagedFingerprintFields(mergedProfile);
    // Interactive contexts are placed at non-zero coordinates inside a shared
    // Xvfb grid. Keep the physical slot origin out of DOM Screen/Window APIs;
    // the native BotZVN renderer consumes these values per BrowserContext.
    normalized.screen = {
      ...(normalized.screen || {}),
      screenX: normalized.screen?.screenX ?? 0,
      screenY: normalized.screen?.screenY ?? 0,
    };

    // `navigator.userAgent` is retained for native profile propagation. The
    // browser patch needs this value to keep Blink and HTTP headers aligned.
    const userAgent = isPlainObject(mergedProfile.navigator) ? mergedProfile.navigator.userAgent : undefined;
    if (userAgent) normalized.navigator = { ...(normalized.navigator || {}), userAgent };

    const proxy = this._resolveProxy(profile, isStructuredOverride && isPlainObject(override.proxy) ? override.proxy : undefined);

    const configDigest = crypto.createHash("sha256").update(JSON.stringify(normalized)).digest("hex").slice(0, 16);

    const proxyDigest = proxy ? crypto.createHash("sha256").update(`${proxy.type}:${proxy.host}:${proxy.port}`).digest("hex").slice(0, 16) : null;

    const payload = {
      configDigest,
      proxyDigest,
      fingerprint: normalized,
      issuedAt: new Date().toISOString(),
      proxyRef: proxy ? { type: proxy.type, host: proxy.host, port: proxy.port, hasAuth: Boolean(proxy.username) } : null,
      schemaVersion: 1,
    };

    return { payload, configDigest, proxyDigest, proxy };
  }

  /**
   * Create a native BrowserContext on the host browser and return the Chromium
   * browserContextId.
   *
   * @param {object} profile
   * @param {object} [override]
   * @param {string} storageKey - Stable key for the session Profile directory.
   * @returns {Promise<{ browserContextId: string, nativeFingerprint: boolean, configDigest: string, proxyDigest: string }>}
   */
  async createBrowserContext(profile: ProfileData, override: ProfileData = {}, storageKey: string): Promise<{
    browserContextId: string;
    configDigest: string;
    nativeFingerprint: boolean;
    proxyDigest: string | null;
  }> {
    if (!storageKey || !/^[A-Za-z0-9_-]{1,80}$/.test(storageKey)) {
      throw new Error("A valid persistent context storage key is required");
    }
    const { payload, configDigest, proxyDigest, proxy } = this.compileConfig(profile, override);
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);

    const result = (await callCDP(wsUrl, "Botzvn.createBrowserContext", {
      storageKey,
      fingerprintJson: JSON.stringify(payload.fingerprint),
      ...(proxy ? { proxyString: this._buildProxyString(proxy) } : {}),
    })) as { browserContextId?: unknown; nativeFingerprint?: unknown };

    const browserContextId = typeof result.browserContextId === "string" ? result.browserContextId : null;
    const nativeFingerprint = result?.nativeFingerprint === true;

    if (!browserContextId || !nativeFingerprint) {
      throw new Error("Browser did not provide a persistent native profile context");
    }

    return { browserContextId, nativeFingerprint, configDigest, proxyDigest };
  }

  /**
   * A native BrowserContext needs a host window before CDP can create its
   * first page target. Keep that host in the background until Browser View
   * explicitly activates it.
   */
  async createInteractiveTarget(browserContextId: string, _marker: unknown, targetUrl?: string): Promise<CdpResult> {
    if (!browserContextId) throw new Error("browserContextId is required");
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    const existingTargets = await this.listPageTargets(browserContextId).catch(() => []);
    const hasExistingWindow = existingTargets.length > 0;

    const result = (await callCDP(wsUrl, "Target.createTarget", createPageTargetParams({
      url: "chrome://newtab/",
      ...(targetUrl ? { url: targetUrl } : {}),
      browserContextId,
      ...(hasExistingWindow ? { forTab: true } : { newWindow: true }),
      background: true,
    }))) as { targetId?: unknown } & CdpResult;

    const targetId = typeof result.targetId === "string" ? result.targetId : null;
    if (targetId !== null) {
      const deadline = Date.now() + 5_000;
      let targetInfo: TargetInfo | null = null;
      while (Date.now() < deadline) {
        const targetResult = (await callCDP(wsUrl, "Target.getTargetInfo", { targetId })) as { targetInfo?: unknown };
        targetInfo = isTargetInfo(targetResult.targetInfo) ? targetResult.targetInfo : null;
        if (targetInfo?.type && targetInfo.type !== "page") assertPageTarget(targetInfo, "Target.createTarget");
        if (targetInfo?.type === "page" && targetInfo.url) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assertPageTarget(targetInfo, "Target.createTarget");
    }
    return result;
  }

  /** Create an agent-owned page target inside an existing native BrowserContext. */
  async createAgentTarget(browserContextId: string, { newWindow = false }: { newWindow?: boolean } = {}): Promise<TargetInfo> {
    if (!browserContextId) throw new Error("browserContextId is required");
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);

    const knownPageTargetIds = new Set(
      (await this.listPageTargets(browserContextId)).map((target) => target.targetId),
    );

    const result = (await callCDP(wsUrl, "Target.createTarget", createPageTargetParams({
      browserContextId,
      background: true,
      ...(newWindow ? { newWindow: true } : { forTab: true }),
      url: "about:blank",
    }))) as { targetId?: unknown };

    const tabTargetId = typeof result.targetId === "string" ? result.targetId : null;
    if (tabTargetId === null) throw new Error("Chromium did not return an agent tab target ID");

    const deadline = Date.now() + 10_000;
    let targetInfo: TargetInfo | null = null;
    while (Date.now() < deadline) {
      const candidates = (await this.listPageTargets(browserContextId)).filter(
        (target) => !knownPageTargetIds.has(target.targetId),
      );

      if (candidates.length === 1) {
        targetInfo = candidates[0] ?? null;
        break;
      }
      if (candidates.length > 1) {
        await this.closeTarget(tabTargetId).catch(() => {});
        throw new Error(`Agent tab ${tabTargetId} produced multiple page targets`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!targetInfo) {
      await this.closeTarget(tabTargetId).catch(() => {});
      throw new Error(`Agent tab ${tabTargetId} did not expose a renderer page target`);
    }
    assertPageTarget(targetInfo, "Target.createTarget");
    if (targetInfo?.browserContextId !== browserContextId) {
      await this.closeTarget(tabTargetId).catch(() => {});
      throw new Error("Chromium created an agent target outside the native BrowserContext");
    }
    return targetInfo;
  }

  async getTargetInfo(targetId: string): Promise<TargetInfo | null> {
    if (!targetId) return null;
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    const result = (await callCDP(wsUrl, "Target.getTargetInfo", { targetId })) as { targetInfo?: unknown };
    return isTargetInfo(result.targetInfo) ? result.targetInfo : null;
  }

  /** Read the native windowId for a target without mutating any state. */
  async getWindowForTarget(targetId: string): Promise<{ windowId: number } | null> {
    if (!targetId) return null;
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    const result = (await callCDP(wsUrl, "Browser.getWindowForTarget", { targetId })) as { windowId?: unknown };
    return typeof result.windowId === "number" ? { windowId: result.windowId } : null;
  }

  async listPageTargets(browserContextId: string): Promise<TargetInfo[]> {
    if (!browserContextId) return [];
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    const result = (await callCDP(wsUrl, "Target.getTargets")) as { targetInfos?: unknown };
    const targetInfos = Array.isArray(result.targetInfos) ? result.targetInfos.filter(isTargetInfo) : [];
    return targetInfos.filter((target) => target.type === "page" && target.browserContextId === browserContextId);
  }

  async activateTarget(targetId: string): Promise<void> {
    if (!targetId) throw new Error("targetId is required");
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    await callCDP(wsUrl, "Target.activateTarget", { targetId });
  }

  /**
   * Move a native Chrome window into its framebuffer slot in DIP coordinates,
   * compensating for X11Window::AdjustSizeForDisplay's 1px shrink when a
   * requested window matches the X11 display size so Blink never renders a
   * 1px horizontal overflow scrollbar.
   */
  async placeInteractiveTarget(targetId: string, bounds: ContextBounds): Promise<{ bounds: ContextBounds; windowId: number }> {
    if (!targetId) throw new Error("targetId is required");
    const scale = this.displayScale;
    const maxShrinkDip = Math.max(1, Math.ceil(1 / scale));
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);

    const dipBounds =
      scale < 1
        ? {
            height: Math.round(bounds.height / scale),
            width: Math.round(bounds.width / scale),
            x: Math.round(bounds.x / scale),
            y: Math.round(bounds.y / scale),
          }
        : bounds;

    const result = (await callCDP(wsUrl, "Browser.getWindowForTarget", { targetId })) as {
      bounds?: { height?: unknown; left?: unknown; top?: unknown; width?: unknown; windowState?: unknown };
      windowId?: unknown;
    };

    const windowId = result.windowId;
    if (typeof windowId !== "number") throw new Error(`No browser window was found for target ${targetId}`);

    const currentBounds = result.bounds;
    const currentWidth = typeof currentBounds?.width === "number" ? currentBounds.width : null;
    const currentHeight = typeof currentBounds?.height === "number" ? currentBounds.height : null;

    if (
      currentBounds?.windowState === "normal" &&
      currentBounds.left === dipBounds.x &&
      currentBounds.top === dipBounds.y &&
      currentWidth === dipBounds.width &&
      currentHeight !== null &&
      currentHeight <= dipBounds.height &&
      dipBounds.height - currentHeight <= maxShrinkDip
    ) {
      return { bounds, windowId };
    }

    const previousWidthShrink =
      currentWidth !== null && currentWidth < dipBounds.width && dipBounds.width - currentWidth <= maxShrinkDip
        ? dipBounds.width - currentWidth
        : 0;

    const initialHeight =
      previousWidthShrink > 0 &&
      currentHeight === dipBounds.height - previousWidthShrink &&
      dipBounds.height > previousWidthShrink
        ? dipBounds.height - previousWidthShrink
        : dipBounds.height;

    await callCDP(wsUrl, "Browser.setWindowBounds", {
      windowId,
      bounds: { windowState: "normal" },
    });

    await callCDP(wsUrl, "Browser.setWindowBounds", {
      windowId,
      bounds: {
        height: initialHeight,
        left: dipBounds.x,
        top: dipBounds.y,
        width: dipBounds.width,
        windowState: "normal",
      },
    });

    const applied = (await callCDP(wsUrl, "Browser.getWindowForTarget", { targetId }).catch(() => null)) as {
      bounds?: { height?: unknown; width?: unknown };
    } | null;

    const appliedWidth = typeof applied?.bounds?.width === "number" ? applied.bounds.width : null;

    const appliedShrink =
      appliedWidth !== null && appliedWidth < dipBounds.width && dipBounds.width - appliedWidth <= maxShrinkDip
        ? dipBounds.width - appliedWidth
        : 0;

    if (appliedShrink > 0 && dipBounds.height > appliedShrink) {
      await callCDP(wsUrl, "Browser.setWindowBounds", {
        windowId,
        bounds: {
          height: dipBounds.height - appliedShrink,
          left: dipBounds.x,
          top: dipBounds.y,
          width: dipBounds.width,
          windowState: "normal",
        },
      });
    }

    return { bounds, windowId };
  }

  /**
   * Normalize all page windows on a dedicated browser process to the exact
   * physical framebuffer bounds so startup tiling offsets or X11 1px shrinks
   * never produce horizontal overflow scrollbars.
   */
  async normalizePageWindowBounds(bounds: ContextBounds): Promise<void> {
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    const result = (await callCDP(wsUrl, "Target.getTargets")) as { targetInfos?: unknown };
    const targetInfos = Array.isArray(result.targetInfos) ? result.targetInfos.filter(isTargetInfo) : [];
    const pageTargets = targetInfos.filter((target) => target.type === "page");
    const seenWindows = new Set<number>();

    for (const target of pageTargets) {
      try {
        const windowInfo = await this.getWindowForTarget(target.targetId);
        if (!windowInfo || seenWindows.has(windowInfo.windowId)) continue;
        seenWindows.add(windowInfo.windowId);
        await this.placeInteractiveTarget(target.targetId, bounds);
      } catch {
        // Ignore transient popup or startup targets that close mid-normalization.
      }
    }
  }

  async closeTarget(targetId: string): Promise<void> {
    if (!targetId) return;
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    await callCDP(wsUrl, "Target.closeTarget", { targetId });
  }

  /** Return whether a persisted BrowserContext still exists in this host. */
  async getBrowserContextStatus(browserContextId: string): Promise<string> {
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    const result = (await callCDP(wsUrl, "Botzvn.getContextStatus", { browserContextId })) as { status?: unknown };
    return typeof result.status === "string" && result.status ? result.status : "not_found";
  }

  /**
   * Dispose a BrowserContext by its Chromium ID.
   *
   * @param {string} browserContextId
   */
  async disposeBrowserContext(browserContextId: string): Promise<void> {
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);
    await callCDP(wsUrl, "Botzvn.disposeBrowserContext", { browserContextId });
    logger.info(`[NativeContextConfigClient] released persistent context lease contextId=${browserContextId}`);
  }

  /**
   * Atomically wipe cookies and local/session storage for an origin in lockstep.
   *
   * @param {string} browserContextId
   * @param {object} [options]
   * @param {string} [options.origin]
   * @param {string} [options.storageTypes='all']
   * @param {boolean} [options.clearCookies=true]
   * @param {boolean} [options.clearHttpCache=true]
   */
  async clearOriginData(browserContextId: string, { origin, clearCookies = true, clearHttpCache = true, storageTypes = "all" }: ClearOriginOptions = {}): Promise<{
    ok: true;
    origin: string | null;
    storageTypes: string;
  }> {
    if (!browserContextId) throw new Error("browserContextId is required");
    const wsUrl = await getBrowserWebSocketUrl(this.cdpPort);

    if (clearCookies) {
      await callCDP(wsUrl, "Storage.clearCookies", { browserContextId }).catch((err) => {
        logger.warn("[NativeContextConfigClient] Storage.clearCookies warning:", getErrorMessage(err));
      });
    }

    if (origin) {
      await callCDP(wsUrl, "Storage.clearDataForOrigin", { origin, storageTypes, browserContextId }).catch((err) => {
        logger.warn("[NativeContextConfigClient] Storage.clearDataForOrigin browser-level warning:", getErrorMessage(err));
      });
    }

    const targets = await this.listPageTargets(browserContextId);
    const target = targets[0];
    let createdTempTarget = false;
    let targetId = target?.targetId;

    if (!targetId) {
      const created = (await callCDP(wsUrl, "Target.createTarget", {
        browserContextId,
        background: true,
        url: "about:blank",
      })) as { targetId?: unknown };

      const createdTargetId = created?.targetId;
      targetId = typeof createdTargetId === "string" ? createdTargetId : undefined;
      createdTempTarget = true;
    }

    if (targetId) {
      try {
        const attach = (await callCDP(wsUrl, "Target.attachToTarget", { targetId, flatten: true })) as { sessionId?: unknown };
        const sessionId = typeof attach.sessionId === "string" ? attach.sessionId : null;
        if (sessionId !== null) {
          try {
            await callCDP(wsUrl, "Page.stopLoading", {}, sessionId).catch(() => {});
            if (clearHttpCache) {
              await callCDP(wsUrl, "Network.enable", {}, sessionId).catch(() => {});
              await callCDP(wsUrl, "Network.clearBrowserCache", {}, sessionId).catch(() => {});
            }
            if (clearCookies) {
              await callCDP(wsUrl, "Network.clearBrowserCookies", {}, sessionId).catch(() => {});
            }
            if (origin) {
              await callCDP(wsUrl, "Storage.clearDataForOrigin", { origin, storageTypes }, sessionId).catch(() => {});
            }
          } finally {
            await callCDP(wsUrl, "Target.detachFromTarget", { sessionId }).catch(() => {});
          }
        }
      } catch (err) {
        logger.warn("[NativeContextConfigClient] target session cleanup warning:", getErrorMessage(err));
      } finally {
        if (createdTempTarget && targetId) {
          await this.closeTarget(targetId).catch(() => {});
        }
      }
    }
    return { ok: true, origin: origin || null, storageTypes };
  }

  _resolveFingerprint(profile: ProfileData): ProfileData {
    if (profile.fingerprint && Object.keys(profile.fingerprint).length > 0) {
      const parsedFingerprint = typeof profile.fingerprint === "string" ? JSON.parse(profile.fingerprint) : profile.fingerprint;
      if (!isPlainObject(parsedFingerprint)) {
        throw new Error(`Profile ${profile.id} fingerprint config must be an object`);
      }
      const fingerprint = parsedFingerprint;
      if (profile.user_agent && !fingerprint?.navigator?.userAgent) {
        return { ...fingerprint, navigator: { ...(fingerprint.navigator || {}), userAgent: profile.user_agent } };
      }
      return fingerprint;
    }
    throw new Error(`Profile ${profile.id} does not have a fingerprint config`);
  }

  _resolveProxy(profile: ProfileData, override?: ProfileData): ProxyConfig | null {
    const source = isPlainObject(override) ? override : isPlainObject(profile?.proxy) ? profile.proxy : profile;
    const host = String(source?.host || source?.proxyHost || source?.proxy_host || "").trim();
    const port = Number(source?.port || source?.proxyPort || source?.proxy_port || 0);
    if (!host || !Number.isFinite(port) || port <= 0) return null;

    const rawType = String(source?.type || source?.proxyType || source?.proxy_type || "http")
      .trim()
      .toLowerCase();

    const type = ["socks5", "socks4", "https"].includes(rawType) ? rawType : "http";
    const username = source?.username || source?.proxyUsername || source?.proxy_username;
    const password = source?.password || source?.proxyPassword || source?.proxy_password;

    return {
      host,
      port,
      type,
      password: typeof password === "string" ? password : null,
      username: typeof username === "string" ? username : null,
    };
  }

  _buildProxyString(proxy: ProxyConfig): string {
    const auth = proxy.username ? `${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password || "")}@` : "";
    return `${proxy.type}://${auth}${proxy.host}:${proxy.port}`;
  }
}

