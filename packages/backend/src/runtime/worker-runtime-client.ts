import { AppError } from '../errors.js';
import { logger as getLogger } from '../utils/logger.js';
import { probeBrowserWorker } from '../modules/workers/workers.service.js';
import { stripChromiumManagedFingerprintFields } from '../modules/profiles/profiles.service.js';
import { isBlockMediaMode, normalizeBlockedUrls } from '../modules/profiles/profiles.service.js';
import { normalizeMediaSavingMode, normalizeMemoryMode } from '../modules/profiles/profiles.service.js';
import { normalizeRenderingMode, normalizeRenderingStrategy } from '../modules/profiles/profiles.service.js';
import { normalizeResourceSavingMode, normalizeTimerThrottlingMode } from '../modules/profiles/profiles.service.js';

import type { ProfileData } from '../modules/profiles/profiles.interface.js';
import type { WorkerHealthResult } from '../modules/workers/workers.interface.js';

const logger = getLogger('core');


function buildBotzvnProxyUrl(profile: WorkerProfileInput): string | null {
  const proxy = profile.proxy && typeof profile.proxy === 'object' ? (profile.proxy as Record<string, unknown>) : null;
  const host = String(proxy?.host || profile.proxyHost || profile.proxy_host || '').trim();
  const port = Number(proxy?.port || profile.proxyPort || profile.proxy_port || 0);
  if (!host || !Number.isFinite(port) || port <= 0) return null;

  const rawType = String(proxy?.type || profile.proxyType || profile.proxy_type || 'http')
    .trim()
    .toLowerCase();

  const scheme = ['socks5', 'socks4', 'https'].includes(rawType) ? rawType : 'http';
  const username = proxy?.username || profile.proxyUsername || profile.proxy_username;
  const password = proxy?.password || profile.proxyPassword || profile.proxy_password;

  const auth = username
    ? [username, password]
        .filter(Boolean)
        .map((value) => encodeURIComponent(String(value)))
        .join(':') + '@'
    : '';

  return `${scheme}://${auth}${host}:${port}`;
}


export function buildBotzvnConfigFromProfile(profile: WorkerProfileInput): string | null {
  const fingerprint =
    profile.fingerprint && typeof profile.fingerprint === 'object' && !Array.isArray(profile.fingerprint)
      ? (profile.fingerprint as ProfileData)
      : null;

  if (!fingerprint || Object.keys(fingerprint).length === 0) return null;

  const configPayload = stripChromiumManagedFingerprintFields(fingerprint);
  const proxy = buildBotzvnProxyUrl(profile);
  if (proxy) configPayload.proxy = proxy;

  return JSON.stringify(configPayload);
}


function buildBotzvnRuntimeConfig(profile: WorkerProfileInput): string {
  const settings =
    profile.settings && typeof profile.settings === 'object' && !Array.isArray(profile.settings)
      ? (profile.settings as Record<string, unknown>)
      : {};

  const mediaSavingMode = normalizeMediaSavingMode(profile.mediaSavingMode ?? settings.mediaSavingMode);
  const resourceSaving: Record<string, unknown> = { mediaSavingMode };

  if (isBlockMediaMode(mediaSavingMode)) {
    resourceSaving.mediaSavingMode = 'block-media';
    const customPatterns = normalizeBlockedUrls(profile.blockedUrls ?? settings.blockedUrls);
    if (customPatterns.length > 0 && mediaSavingMode !== 'block-media-default') {
      resourceSaving.blockedUrls = [...new Set(customPatterns)];
    }
  }

  return JSON.stringify({ resource_saving: resourceSaving });
}


function buildProfileLaunchArgs(profile: WorkerProfileInput): string[] {
  const args: string[] = [];

  const settings =
    profile.settings && typeof profile.settings === 'object' && !Array.isArray(profile.settings)
      ? (profile.settings as Record<string, unknown>)
      : {};

  const resourceSavingMode = normalizeResourceSavingMode(profile.resourceSavingMode ?? settings.resourceSavingMode);
  args.push(`--botzvn-resource-saving-mode=${resourceSavingMode}`);

  const renderingMode = normalizeRenderingMode(profile.renderingMode ?? settings.renderingMode);
  if (renderingMode !== 'inherit') args.push(`--botzvn-rendering-mode=${renderingMode}`);

  args.push(
    `--botzvn-rendering-strategy=${normalizeRenderingStrategy(profile.renderingStrategy ?? settings.renderingStrategy)}`,
  );

  const memoryMode = normalizeMemoryMode(profile.memoryMode ?? settings.memoryMode);
  args.push(`--botzvn-memory-mode=${memoryMode === 'inherit' ? 'off' : memoryMode}`);

  const mediaSavingMode = normalizeMediaSavingMode(profile.mediaSavingMode ?? settings.mediaSavingMode);
  if (mediaSavingMode === 'block-autoplay' || isBlockMediaMode(mediaSavingMode)) {
    args.push('--autoplay-policy=user-gesture-required');
  }

  const timerThrottlingMode = normalizeTimerThrottlingMode(profile.timerThrottlingMode ?? settings.timerThrottlingMode);
  if (timerThrottlingMode !== 'off') args.push(`--botzvn-timer-throttling=${timerThrottlingMode}`);

  const rawStartup = Array.isArray(profile.launchArgs)
    ? profile.launchArgs
    : Array.isArray(settings.startupArgs)
      ? settings.startupArgs
      : [];

  for (const item of rawStartup) {
    if (typeof item === 'string' && item.trim().startsWith('--')) {
      args.push(item.trim());
    }
  }

  return args;
}

export interface WorkerViewerInfo {
  active: boolean;
  height?: number | undefined;
  profileId?: string | undefined;
  viewerCount?: number | undefined;
  vncPort?: number | undefined;
  width?: number | undefined;
  wsPath?: string | undefined;
}

export interface WorkerRuntimeRecord {
  cdpPort?: number | undefined;
  cdpUrl?: string | undefined;
  contextId?: string | null | undefined;
  display?: number | null | undefined;
  height?: number | undefined;
  profileId: string;
  status: 'running' | 'stopped';
  viewer: WorkerViewerInfo;
  width?: number | undefined;
}

export interface WorkerProfileInput {
  id: string;
  name?: string | undefined;
  [key: string]: unknown;
}

export interface WorkerStartOptions {
  context?: unknown;
  contextId?: string | undefined;
  height?: number | undefined;
  launchContext?: Record<string, unknown> | undefined;
  preferDisplay?: boolean | undefined;
  width?: number | undefined;
}

export interface WorkerRuntimeClientOptions {
  token?: string | undefined;
  workerUrl?: string | undefined;
}

export type RuntimeTokenHook = (
  profile: { id: string; userDataDir: string },
  launchContext?: Record<string, unknown>,
) => Promise<unknown>;

export interface ResolvedWorkerEndpoint {
  id: string;
  token: string;
  url: string;
}

export type WorkerEndpointResolver = (profileId?: string) => Promise<ResolvedWorkerEndpoint | null>;

export class WorkerRuntimeClient {
  readonly running = new Map<string, WorkerRuntimeRecord>();
  private readonly contextWorkerMap = new Map<string, ResolvedWorkerEndpoint>();
  private readonly profileWorkerMap = new Map<string, ResolvedWorkerEndpoint>();
  private token: string;
  private workerUrl: string;
  configSource: 'env' | 'none' | 'settings' = 'none';
  _resolveTokenHook: RuntimeTokenHook | null = null;
  _resolveWorkerHook: WorkerEndpointResolver | null = null;

  constructor(options: WorkerRuntimeClientOptions = {}) {
    this.workerUrl = (options.workerUrl || '').trim().replace(/\/+$/, '');
    this.token = (options.token || '').trim();
    this.configSource = this.workerUrl ? 'env' : 'none';
  }

  getWorkerUrl(): string {
    return this.workerUrl;
  }

  hasToken(): boolean {
    return Boolean(this.token);
  }

  configure(options: { source?: 'env' | 'none' | 'settings'; token?: string; workerUrl: string }): void {
    this.workerUrl = options.workerUrl.trim().replace(/\/+$/, '');
    if (options.token !== undefined) {
      this.token = options.token.trim();
    }
    this.configSource = this.workerUrl ? (options.source ?? 'settings') : 'none';
  }

  async testConnection(overrideUrl?: string, overrideToken?: string): Promise<WorkerHealthResult> {
    const targetUrl = (overrideUrl !== undefined ? overrideUrl : this.workerUrl).trim().replace(/\/+$/, '');
    const targetToken = (overrideToken !== undefined ? overrideToken : this.token).trim();

    if (!targetUrl) {
      return { error: 'Worker URL is empty', healthOk: false, ok: false, readyOk: false, workerUrl: '' };
    }

    return probeBrowserWorker(targetUrl, targetToken);
  }

  private async resolveEndpoint(profileId?: string): Promise<ResolvedWorkerEndpoint> {
    if (profileId) {
      const bound = this.profileWorkerMap.get(profileId);
      if (bound?.url) return bound;
    }

    if (this._resolveWorkerHook) {
      const resolved = await this._resolveWorkerHook(profileId);
      if (resolved?.url) {
        return {
          id: resolved.id,
          token: resolved.token || '',
          url: resolved.url.trim().replace(/\/+$/, ''),
        };
      }
    }

    const url = this.requireWorkerUrl();

    return { id: 'default', token: this.token, url };
  }

  private buildHeaders(token: string): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    return headers;
  }

  isConfigured(): boolean {
    return Boolean(this.workerUrl);
  }

  getAuthHeaders(): Record<string, string> {
    return this.buildHeaders(this.token);
  }

  private requireWorkerUrl(): string {
    if (!this.workerUrl) {
      throw new AppError(
        'Browser worker is not configured. Open Workers in the sidebar or set BOTZVN_WORKER_URL.',
        503,
        'WORKER_NOT_CONFIGURED',
      );
    }
    return this.workerUrl;
  }

  private async requestJson<T>(
    method: string,
    pathname: string,
    body?: unknown,
    endpoint?: ResolvedWorkerEndpoint,
  ): Promise<T> {
    const target = endpoint ?? { id: 'default', token: this.token, url: this.requireWorkerUrl() };

    const res = await fetch(`${target.url}${pathname}`, {
      method,
      headers: this.buildHeaders(target.token),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const message = typeof data.error === 'string' ? data.error : `Worker returned HTTP ${res.status}`;
      const code = typeof data.code === 'string' ? data.code : 'WORKER_REQUEST_FAILED';
      throw new AppError(message, res.status, code);
    }

    return data as T;
  }

  get(profileId: string): WorkerRuntimeRecord | null {
    return this.running.get(profileId) ?? null;
  }

  getViewer(profileId: string): WorkerViewerInfo | null {
    const runtime = this.running.get(profileId);
    return runtime?.viewer?.active ? runtime.viewer : null;
  }

  hasActiveContexts(profileId: string): boolean {
    return this.running.has(profileId);
  }

  publicRuntime(runtime: WorkerRuntimeRecord | null | undefined): Record<string, unknown> {
    if (!runtime || runtime.status !== 'running') {
      return {
        status: 'stopped',
        viewer: { active: false },
      };
    }

    return {
      cdpPort: runtime.cdpPort ?? null,
      cdpUrl: runtime.cdpUrl ?? null,
      contextId: runtime.contextId ?? null,
      display: runtime.display ?? null,
      height: runtime.height ?? null,
      profileId: runtime.profileId,
      status: 'running',
      viewer: runtime.viewer?.active ? runtime.viewer : { active: false },
      width: runtime.width ?? null,
    };
  }

  async start(profile: WorkerProfileInput, options: WorkerStartOptions = {}): Promise<Record<string, unknown>> {
    const endpoint = await this.resolveEndpoint(profile.id);
    const launchContext = { ...(options.launchContext ?? {}) };

    if (!launchContext.botzvnToken && !launchContext.launchGrant && this._resolveTokenHook) {
      const hookContext = endpoint.id ? { ...launchContext, workerId: endpoint.id } : launchContext;
      const resolved = await this._resolveTokenHook({ id: profile.id, userDataDir: '' }, hookContext);
      if (typeof resolved === 'string' && resolved.trim()) {
        launchContext.botzvnToken = resolved.trim();
      } else if (resolved && typeof resolved === 'object') {
        const record = resolved as Record<string, unknown>;
        if (typeof record.token === 'string' && record.token.trim()) {
          launchContext.botzvnToken = record.token.trim();
        }
        for (const field of ['botzvnToken', 'launchGrant', 'authCert', 'authUrl', 'revocationBundle'] as const) {
          if (!launchContext[field] && typeof record[field] === 'string' && (record[field] as string).trim()) {
            launchContext[field] = (record[field] as string).trim();
          }
        }
      }
    }

    if (!launchContext.botzvnConfig) {
      const profileConfig = buildBotzvnConfigFromProfile(profile);
      if (profileConfig) launchContext.botzvnConfig = profileConfig;
    }

    if (!launchContext.botzvnRuntimeConfig) {
      launchContext.botzvnRuntimeConfig = buildBotzvnRuntimeConfig(profile);
    }

    const profileLaunchArgs = buildProfileLaunchArgs(profile);
    if (profileLaunchArgs.length > 0) {
      const existingArgs = Array.isArray(launchContext.launchArgs) ? (launchContext.launchArgs as string[]) : [];
      const merged = [...existingArgs];
      for (const arg of profileLaunchArgs) {
        if (!merged.includes(arg)) merged.push(arg);
      }
      launchContext.launchArgs = merged;
    }

    const settings =
      profile.settings && typeof profile.settings === 'object' && !Array.isArray(profile.settings)
        ? (profile.settings as Record<string, unknown>)
        : {};

    const resourceSavingMode = normalizeResourceSavingMode(profile.resourceSavingMode ?? settings.resourceSavingMode);
    if (resourceSavingMode !== 'off') {
      const existingExtra =
        launchContext.extraEnv && typeof launchContext.extraEnv === 'object'
          ? (launchContext.extraEnv as Record<string, string>)
          : {};

      launchContext.extraEnv = { ...existingExtra, BOTZVN_RESOURCE_SAVING_MODE: resourceSavingMode };
    }

    const fingerprint =
      profile.fingerprint && typeof profile.fingerprint === 'object' && !Array.isArray(profile.fingerprint)
        ? (profile.fingerprint as Record<string, unknown>)
        : null;

    if (!launchContext.displaySize && fingerprint?.screen && typeof fingerprint.screen === 'object') {
      const screen = fingerprint.screen as Record<string, unknown>;
      const width = Number(screen.width);
      const height = Number(screen.height);
      if (Number.isFinite(width) && width >= 320 && Number.isFinite(height) && height >= 240) {
        launchContext.displaySize = { height: Math.trunc(height), width: Math.trunc(width) };
      }
    }

    const timezoneValue =
      fingerprint?.timezone && typeof fingerprint.timezone === 'object'
        ? (fingerprint.timezone as Record<string, unknown>).value
        : undefined;

    if (typeof timezoneValue === 'string' && timezoneValue.trim()) {
      const existingExtra =
        launchContext.extraEnv && typeof launchContext.extraEnv === 'object'
          ? (launchContext.extraEnv as Record<string, string>)
          : {};

      launchContext.extraEnv = { ...existingExtra, TZ: timezoneValue.trim() };
    }

    const payload = await this.requestJson<WorkerRuntimeRecord>(
      'POST',
      `/v1/profiles/${encodeURIComponent(profile.id)}/start`,
      {
        ...(options.width ? { width: options.width } : {}),
        ...(options.height ? { height: options.height } : {}),
        ...(options.preferDisplay !== undefined ? { preferDisplay: options.preferDisplay } : {}),
        ...(Object.keys(launchContext).length > 0 ? { launchContext } : {}),
      },
      endpoint,
    );

    const record: WorkerRuntimeRecord = {
      ...payload,
      profileId: profile.id,
      status: 'running',
      viewer: payload.viewer ?? { active: false },
    };

    this.profileWorkerMap.set(profile.id, endpoint);
    this.running.set(profile.id, record);
    return this.publicRuntime(record);
  }

  async stop(profileId: string): Promise<{ ok: true; profileId: string }> {
    const endpoint = await this.resolveEndpoint(profileId);
    await this.requestJson('POST', `/v1/profiles/${encodeURIComponent(profileId)}/stop`, undefined, endpoint);
    this.running.delete(profileId);
    this.profileWorkerMap.delete(profileId);
    return { ok: true, profileId };
  }

  async startViewer(
    profileId: string,
    _contextId?: string | null,
    options?: { height?: number; width?: number },
  ): Promise<WorkerViewerInfo> {
    const endpoint = await this.resolveEndpoint(profileId);

    const viewer = await this.requestJson<WorkerViewerInfo>(
      'POST',
      `/v1/profiles/${encodeURIComponent(profileId)}/view/start`,
      options,
      endpoint,
    );

    const existing = this.running.get(profileId);
    if (existing) {
      this.running.set(profileId, {
        ...existing,
        viewer: {
          ...viewer,
          active: true,
          wsPath: `/api/v1/profiles/${encodeURIComponent(profileId)}/vnc`,
        },
      });
    }

    return {
      ...viewer,
      active: true,
      wsPath: `/api/v1/profiles/${encodeURIComponent(profileId)}/vnc`,
    };
  }

  async stopViewer(profileId: string): Promise<{ ok: true; profileId: string }> {
    const endpoint = await this.resolveEndpoint(profileId);
    await this.requestJson('POST', `/v1/profiles/${encodeURIComponent(profileId)}/view/stop`, undefined, endpoint);
    const existing = this.running.get(profileId);
    if (existing) {
      this.running.set(profileId, {
        ...existing,
        viewer: { active: false },
      });
    }
    return { ok: true, profileId };
  }

  async reconcile(): Promise<void> {
    if (!this.isConfigured()) return;

    try {
      const data = await this.requestJson<{ profiles?: Array<{ id: string; status: string }> }>('GET', '/v1/profiles');
      const next = new Map<string, WorkerRuntimeRecord>();
      for (const item of data.profiles ?? []) {
        if (item.status === 'running') {
          next.set(item.id, {
            profileId: item.id,
            status: 'running',
            viewer: { active: false },
          });
        }
      }

      this.running.clear();
      for (const [id, record] of next) {
        this.running.set(id, record);
      }
    } catch (err) {
      logger.warn(`[WorkerRuntimeClient] Could not reconcile worker state: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async cleanupAll(): Promise<void> {
    this.running.clear();
    this.profileWorkerMap.clear();
  }

  async getProfileCdpJson(profileId: string, subpath: string): Promise<unknown> {
    const endpoint = await this.resolveEndpoint(profileId);
    const normalizedPath = subpath.startsWith('/') ? subpath : `/${subpath}`;

    return this.requestJson<unknown>('GET', `/v1/profiles/${encodeURIComponent(profileId)}/cdp${normalizedPath}`, undefined, endpoint);
  }

  async getProfileCookies(profileId: string): Promise<Array<Record<string, unknown>>> {
    const endpoint = await this.resolveEndpoint(profileId);
    const data = await this.requestJson<{ cookies?: Array<Record<string, unknown>> }>(
      'GET',
      `/v1/profiles/${encodeURIComponent(profileId)}/cookies`,
      undefined,
      endpoint,
    );

    if (!Array.isArray(data?.cookies)) {
      throw new AppError('Worker returned an invalid cookie collection.', 502, 'BROWSER_COOKIE_READ_FAILED');
    }

    return data.cookies;
  }

  async setProfileCookies(
    profileId: string,
    cookies: Array<Record<string, unknown>>,
  ): Promise<{ count: number; requestedCount: number }> {
    if (!Array.isArray(cookies)) {
      throw new AppError('Cookies must be an array.', 400, 'INVALID_COOKIES');
    }

    const endpoint = await this.resolveEndpoint(profileId);
    return this.requestJson<{ count: number; requestedCount: number }>(
      'POST',
      `/v1/profiles/${encodeURIComponent(profileId)}/cookies`,
      { cookies },
      endpoint,
    );
  }

  async mirrorProfileInput(
    profileId: string,
    payload: { action: 'enter' | 'text'; backspaceCount?: number; subProfileIds: string[]; text?: string },
  ): Promise<{ applied: string[]; failed: string[] }> {
    const endpoint = await this.resolveEndpoint(profileId);
    return this.requestJson<{ applied: string[]; failed: string[] }>(
      'POST',
      `/v1/profiles/${encodeURIComponent(profileId)}/input/mirror`,
      payload,
      endpoint,
    );
  }

  bindContextWorker(contextId: string, endpoint: ResolvedWorkerEndpoint): void {
    if (!contextId || !endpoint?.url) return;

    this.contextWorkerMap.set(contextId, {
      id: endpoint.id,
      token: endpoint.token || '',
      url: endpoint.url.trim().replace(/\/+$/, ''),
    });
  }

  unbindContextWorker(contextId: string): void {
    this.contextWorkerMap.delete(contextId);
  }

  async resolveWorkerForStream(options: {
    contextId?: string | undefined;
    profileId?: string | undefined;
  }): Promise<ResolvedWorkerEndpoint | null> {
    if (options.contextId) {
      const boundCtx = this.contextWorkerMap.get(options.contextId);
      if (boundCtx?.url) return boundCtx;
    }

    if (options.profileId) {
      const boundProfile = this.profileWorkerMap.get(options.profileId);
      if (boundProfile?.url) return boundProfile;
    }

    if (this._resolveWorkerHook) {
      const resolved = await this._resolveWorkerHook(options.profileId).catch(() => null);
      if (resolved?.url) {
        return {
          id: resolved.id,
          token: resolved.token || '',
          url: resolved.url.trim().replace(/\/+$/, ''),
        };
      }
    }

    if (this.workerUrl) {
      return { id: 'default', token: this.token, url: this.workerUrl };
    }

    return null;
  }

  buildWorkerWsUrl(profileId: string, channel: 'clipboard' | 'vnc'): string {
    const bound = this.profileWorkerMap.get(profileId);
    const baseUrl = bound?.url || this.requireWorkerUrl();
    const wsBase = baseUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/v1/profiles/${encodeURIComponent(profileId)}/${channel}`;
  }
}
