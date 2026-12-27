import { request } from '@/lib/request';

import type { ExtensionData } from '../extensions/api';
import type { ProfileData, ProxyCheckResult, TimerThrottlingMode } from './types';
import type { ConcurrencyConfig, CreateProfilePayload, MediaSavingMode } from './types';

export type { CreateProfilePayload, ProfileData } from './types';

type ManagerProfile = {
  browser?: { type?: string };
  fingerprint?: Record<string, any>;
  group?: { color?: string | null; id?: string; name?: string | null } | null;
  id: string;
  metadata?: {
    createdAt?: string | null;
    notes?: string;
    status?: 'running' | 'stopped';
    tags?: string;
    updatedAt?: string | null;
  };
  name: string;
  os?: string;
  platform?: {
    password?: string | null;
    tabs?: string | null;
    twoFactor?: string | null;
    url?: string | null;
    username?: string | null;
  };
  proxy?: {
    host?: string | null;
    password?: string | null;
    port?: number | null;
    resetUrl?: string | null;
    type?: string | null;
    username?: string | null;
  };
  runtime?: {
    cdpPort?: number;
    cdpUrl?: string;
    display?: string;
    status: 'running' | 'stopped';
    viewer?: { active: boolean; viewerCount?: number; wsPath?: string };
  };
  settings?: {
    blockedUrls?: string[];
    concurrencyConfig?: ConcurrencyConfig | null;
    mediaSavingMode?: MediaSavingMode;
    memoryMode?: ProfileData['memory_mode'];
    nativeDisplayStrategy?: ProfileData['nativeDisplayStrategy'];
    renderingMode?: ProfileData['rendering_mode'];
    renderingStrategy?: ProfileData['rendering_strategy'];
    resourceSavingMode?: ProfileData['resource_saving_mode'];
    runtimeMode?: ProfileData['runtimeMode'];
    runtimeScale?: ProfileData['runtime_scale'];
    runtimeScaleMode?: ProfileData['runtime_scale_mode'];
    startupArgs?: string[];
    timerThrottlingMode?: TimerThrottlingMode;
  };
};

type ProfilesResponse =
  | ManagerProfile[]
  | {
      data?: ManagerProfile[];
      pagination?: { total?: number };
      profiles?: ManagerProfile[];
      total?: number;
    };


function toProfileData(profile: ManagerProfile): ProfileData {
  const proxy = profile.proxy || {};
  const platform = profile.platform || {};
  const settings = profile.settings || {};
  const metadata = profile.metadata || {};

  return {
    id: profile.id,
    name: profile.name,
    os: profile.os || 'linux',
    browser_type: profile.browser?.type || 'botzvn',
    proxy_type: proxy.type ?? null,
    proxy_host: proxy.host ?? null,
    proxy_port: proxy.port ?? null,
    proxy_username: proxy.username ?? null,
    proxy_password: proxy.password ?? null,
    proxy_reset_url: proxy.resetUrl ?? null,
    platform_url: platform.url ?? null,
    platform_tabs: platform.tabs ?? null,
    platform_username: platform.username ?? null,
    platform_password: platform.password ?? null,
    platform_2fa: platform.twoFactor ?? null,
    fingerprint: {
      ...(profile.fingerprint || {}),
      cdpPort: profile.runtime?.cdpPort,
      display: profile.runtime?.display,
      screen: profile.fingerprint?.screen,
      viewer: profile.runtime?.viewer,
    },
    startup_args: settings.startupArgs ?? [],
    resource_saving_mode: settings.resourceSavingMode ?? 'off',
    performance_mode: settings.resourceSavingMode ?? 'off',
    media_saving_mode: settings.mediaSavingMode ?? 'off',
    blocked_urls: settings.blockedUrls ?? [],
    rendering_mode: settings.renderingMode ?? 'inherit',
    rendering_strategy: settings.renderingStrategy ?? 'adaptive',
    memory_mode: settings.memoryMode ?? 'off',
    runtime_scale_mode: settings.runtimeScaleMode ?? 'off',
    runtime_scale: settings.runtimeScale ?? 0.5,
    timer_throttling_mode: settings.timerThrottlingMode ?? 'off',
    runtimeMode: settings.runtimeMode ?? 'dedicated_process',
    nativeDisplayStrategy: settings.nativeDisplayStrategy ?? 'isolated_slots',
    concurrency_config: settings.concurrencyConfig ?? null,
    notes: metadata.notes || (profile.runtime?.display ? `DISPLAY ${profile.runtime.display}` : ''),
    tags: metadata.tags || (profile.runtime?.viewer?.active ? 'viewer' : ''),
    status: profile.runtime?.status === 'running' || metadata.status === 'running' ? 'running' : 'stopped',
    wsEndpoint: profile.runtime?.cdpUrl,
    updated_at: metadata.updatedAt ?? metadata.createdAt ?? new Date().toISOString(),
    group_id: profile.group?.id ?? undefined,
    group_name: profile.group?.name || 'All',
    group_color: profile.group?.color || '#1c92d2',
    user_agent: profile.fingerprint?.navigator?.userAgent,
  };
}


function toManagerPayload(payload: Partial<CreateProfilePayload>) {
  const fingerprint = payload.fingerprint as Record<string, any> | undefined;

  return {
    fingerprint,
    group: payload.group_id ? { id: payload.group_id } : null,
    name: payload.name,
    os: payload.os,
    browser: { type: payload.browser_type },
    metadata: { notes: payload.notes, tags: payload.tags },
    platform: {
      password: payload.platform_password,
      tabs: payload.platform_tabs,
      twoFactor: payload.platform_2fa,
      url: payload.platform_url,
      username: payload.platform_username,
    },
    proxy: {
      host: payload.proxy_host,
      password: payload.proxy_password,
      port: payload.proxy_port,
      resetUrl: payload.proxy_reset_url,
      type: payload.proxy_type,
      username: payload.proxy_username,
    },
    settings: {
      blockedUrls: payload.blocked_urls ?? [],
      concurrencyConfig: payload.concurrency_config ?? null,
      mediaSavingMode: payload.media_saving_mode ?? 'off',
      memoryMode: payload.memory_mode ?? 'off',
      nativeDisplayStrategy: payload.native_display_strategy ?? 'isolated_slots',
      renderingMode: payload.rendering_mode ?? 'inherit',
      renderingStrategy: payload.rendering_strategy ?? 'adaptive',
      resourceSavingMode: payload.resource_saving_mode ?? payload.performance_mode ?? 'off',
      runtimeMode: payload.runtime_mode ?? 'dedicated_process',
      runtimeScale: payload.runtime_scale ?? 0.5,
      runtimeScaleMode: payload.runtime_scale_mode ?? 'off',
      startupArgs: payload.startup_args ?? [],
      timerThrottlingMode: payload.timer_throttling_mode ?? 'off',
    },
  };
}


export async function fetchProfiles(search?: string, groupIds?: string[]) {
  const params = new URLSearchParams();
  if (search?.trim()) params.set('search', search.trim());

  const hasFilter = groupIds && groupIds.length > 0 && !groupIds.includes('all');
  if (hasFilter && groupIds.length === 1 && groupIds[0] !== 'uncategorized') {
    params.set('groupId', groupIds[0]);
  }

  const response = await request<ProfilesResponse>(`/profiles${params.size ? `?${params.toString()}` : ''}`);
  const raw = Array.isArray(response) ? response : response.profiles || response.data || [];
  const profiles = raw.map(toProfileData);
  const q = search?.trim().toLowerCase();

  const filtered = q
    ? profiles.filter((p) => [p.name, p.id, p.platform_url, p.notes, p.tags].join(' ').toLowerCase().includes(q))
    : profiles;

  const grouped = hasFilter
    ? filtered.filter((p) => groupIds.some((gid) => (gid === 'uncategorized' ? !p.group_id : p.group_id === gid)))
    : filtered;

  const total = Array.isArray(response)
    ? grouped.length
    : (response.total ?? response.pagination?.total ?? grouped.length);

  return { profiles: grouped, total };
}


export async function getProfile(id: string) {
  return toProfileData(await request<ManagerProfile>(`/profiles/${id}`));
}


export async function createProfile(payload: CreateProfilePayload) {
  return toProfileData(
    await request<ManagerProfile>('/profiles', {
      body: JSON.stringify(toManagerPayload(payload)),
      method: 'POST',
    }),
  );
}


export async function updateProfile(id: string, payload: Partial<CreateProfilePayload>) {
  return toProfileData(
    await request<ManagerProfile>(`/profiles/${id}`, {
      body: JSON.stringify(toManagerPayload(payload)),
      method: 'PUT',
    }),
  );
}


export async function deleteProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}`, { method: 'DELETE' });

  return { message: 'Profile deleted' };
}


export async function clearProfileData(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/clear-data`, { method: 'POST' });

  return { message: 'Profile data cleared' };
}


export async function getProfileCookies(id: string) {
  const result = await request<{ cookies: unknown[] }>(`/profiles/${id}/cookies`);
  return result.cookies;
}


export async function setProfileCookies(id: string, cookies: unknown[]) {
  return request<{ count: number; ok: boolean; requestedCount: number }>(`/profiles/${id}/cookies`, {
    body: JSON.stringify({ cookies }),
    method: 'PUT',
  });
}


export async function fetchTrashProfiles() {
  const response = await request<ProfilesResponse>('/profiles/trash');
  const raw = Array.isArray(response) ? response : response.profiles || response.data || [];

  return {
    profiles: raw.map(toProfileData),
    total: Array.isArray(response) ? raw.length : (response.total ?? raw.length),
  };
}


export async function restoreProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/restore`, { method: 'POST' });

  return { message: 'Profile restored', id };
}


export async function forceDeleteProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/force`, { method: 'DELETE' });

  return { message: 'Profile deleted permanently' };
}


export async function fetchAllTags(): Promise<string[]> {
  return request<string[]>('/profiles/tags');
}


export async function startProfile(id: string) {
  const runtime = await request<{ cdpPort?: number; cdpUrl?: string }>(`/profiles/${id}/start`, {
    maxRetries: 0,
    method: 'POST',
    timeoutMs: 60_000,
  });

  return {
    message: 'Browser launched',
    pid: -1,
    wsEndpoint: runtime.cdpUrl || (runtime.cdpPort ? `/api/v1/profiles/${id}/cdp` : ''),
  };
}


export async function stopProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/stop`, { method: 'POST' });

  return { message: 'Browser stopped' };
}


export async function getProfileStatus(id: string) {
  const runtime = await request<ManagerProfile['runtime']>(`/profiles/${id}/status`);

  return {
    pid: -1,
    status: runtime?.status === 'running' ? 'running' : 'stopped',
    wsEndpoint: runtime?.cdpUrl,
  };
}


export async function getProfilesStatus(ids: string[]) {
  const runtimes = await request<Record<string, ManagerProfile['runtime']>>('/profiles/status', {
    body: JSON.stringify({ ids }),
    method: 'POST',
  });

  const results: Record<string, { pid: number; status: 'running' | 'stopped'; wsEndpoint?: string }> = {};
  for (const id of ids) {
    const runtime = runtimes[id];

    results[id] = {
      pid: -1,
      status: runtime?.status === 'running' ? 'running' : 'stopped',
      wsEndpoint: runtime?.cdpUrl,
    };
  }
  return results;
}


export async function checkProxy(params?: {
  host: string;
  password?: string;
  port: number;
  type?: string;
  username?: string;
}): Promise<ProxyCheckResult> {
  if (!params || !params.host || !params.port) {
    return { ok: false, error: 'Missing proxy host or port' };
  }

  try {
    return await request<ProxyCheckResult>('/proxy/check', {
      body: JSON.stringify({
        host: params.host,
        password: params.password || '',
        port: params.port,
        type: params.type || 'http',
        username: params.username || '',
      }),
      method: 'POST',
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}


export async function startProfileViewer(id: string, contextId?: string | null) {
  return request<{ runtimeContextId: string | null; wsPath: string }>(`/profiles/${id}/view/start`, {
    method: 'POST',
    ...(contextId ? { body: JSON.stringify({ contextId }) } : {}),
  });
}


export async function stopProfileViewer(id: string) {
  return request<{ ok: boolean }>(`/profiles/${id}/view/stop`, { method: 'POST' });
}


export async function setProfileViewerCursorEnabled(runtimeContextId: string, enabled: boolean) {
  return request<{ enabled: boolean; runtimeContextId: string }>(
    `/runtime-contexts/${encodeURIComponent(runtimeContextId)}/viewer-cursor`,
    {
      body: JSON.stringify({ enabled }),
      method: 'PATCH',
    },
  );
}


export async function getProfileExtensions(profileId: string): Promise<ExtensionData[]> {
  return request<ExtensionData[]>(`/extensions/profile/${profileId}`);
}


export async function setProfileExtensions(profileId: string, extensionIds: string[]): Promise<ExtensionData[]> {
  return request<ExtensionData[]>(`/extensions/profile/${profileId}`, {
    body: JSON.stringify({ extensionIds }),
    method: 'POST',
  });
}


export async function removeProfileExtension() {
  return undefined;
}


export async function getBlockedUrlOptions(): Promise<{ patterns: string[]; tier: string }> {
  return request<{ patterns: string[]; tier: string }>('/profiles/config-options?type=blocked-urls');
}
