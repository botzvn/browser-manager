import { request } from "@/lib/request";
import type { ExtensionData } from "../extensions/api";
import type { CreateProfilePayload, ProfileData, ProxyCheckResult } from "./types";

export type { CreateProfilePayload, ProfileData } from "./types";

type ManagerProfile = {
  id: string;
  name: string;
  os?: string;
  browser?: { type?: string };
  proxy?: {
    type?: string | null;
    host?: string | null;
    port?: number | null;
    username?: string | null;
    password?: string | null;
    resetUrl?: string | null;
  };
  platform?: {
    url?: string | null;
    tabs?: string | null;
    username?: string | null;
    password?: string | null;
    twoFactor?: string | null;
  };
  fingerprint?: Record<string, any>;
  cookies?: any[];
  settings?: {
    startupArgs?: string[];
    resourceSavingMode?: ProfileData["resource_saving_mode"];
    renderingMode?: ProfileData["rendering_mode"];
    renderingStrategy?: ProfileData["rendering_strategy"];
    memoryMode?: ProfileData["memory_mode"];
  };
  metadata?: {
    notes?: string;
    tags?: string;
    status?: "running" | "stopped";
    createdAt?: string | null;
    updatedAt?: string | null;
  };
  group?: { id?: string; name?: string | null; color?: string | null } | null;
  runtime?: {
    status: "running" | "stopped";
    display?: string;
    cdpPort?: number;
    cdpUrl?: string;
    viewer?: { active: boolean; wsPath?: string; viewerCount?: number };
  };
};

type ProfilesResponse =
  | ManagerProfile[]
  | {
      profiles?: ManagerProfile[];
      data?: ManagerProfile[];
      total?: number;
      pagination?: { total?: number };
    };

function toProfileData(profile: ManagerProfile): ProfileData {
  const proxy = profile.proxy || {};
  const platform = profile.platform || {};
  const settings = profile.settings || {};
  const metadata = profile.metadata || {};
  return {
    id: profile.id,
    name: profile.name,
    os: profile.os || "linux",
    browser_type: profile.browser?.type || "botzvn",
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
      screen: profile.fingerprint?.screen,
      display: profile.runtime?.display,
      cdpPort: profile.runtime?.cdpPort,
      viewer: profile.runtime?.viewer,
    },
    cookies: profile.cookies ?? [],
    startup_args: settings.startupArgs ?? [],
    resource_saving_mode: settings.resourceSavingMode ?? "off",
    performance_mode: settings.resourceSavingMode ?? "off",
    rendering_mode: settings.renderingMode ?? "inherit",
    rendering_strategy: settings.renderingStrategy ?? "adaptive",
    memory_mode: settings.memoryMode ?? "inherit",
    notes: metadata.notes || (profile.runtime?.display ? `DISPLAY ${profile.runtime.display}` : ""),
    tags: metadata.tags || (profile.runtime?.viewer?.active ? "viewer" : ""),
    status: profile.runtime?.status === "running" || metadata.status === "running" ? "running" : "stopped",
    wsEndpoint: profile.runtime?.cdpUrl,
    updated_at: metadata.updatedAt ?? metadata.createdAt ?? new Date().toISOString(),
    group_id: profile.group?.id ?? undefined,
    group_name: profile.group?.name || "All",
    group_color: profile.group?.color || "#1c92d2",
    user_agent: profile.fingerprint?.navigator?.userAgent,
  };
}

function toManagerPayload(payload: Partial<CreateProfilePayload>) {
  const fingerprint = payload.fingerprint as Record<string, any> | undefined;
  return {
    name: payload.name,
    os: payload.os,
    browser: { type: payload.browser_type },
    proxy: {
      type: payload.proxy_type,
      host: payload.proxy_host,
      port: payload.proxy_port,
      username: payload.proxy_username,
      password: payload.proxy_password,
      resetUrl: payload.proxy_reset_url,
    },
    platform: {
      url: payload.platform_url,
      tabs: payload.platform_tabs,
      username: payload.platform_username,
      password: payload.platform_password,
      twoFactor: payload.platform_2fa,
    },
    fingerprint,
    cookies: payload.cookies,
    group: payload.group_id ? { id: payload.group_id } : null,
    settings: {
      startupArgs: payload.startup_args ?? [],
      resourceSavingMode: payload.resource_saving_mode ?? payload.performance_mode ?? "off",
      renderingMode: payload.rendering_mode ?? "inherit",
      renderingStrategy: payload.rendering_strategy ?? "adaptive",
      memoryMode: payload.memory_mode ?? "inherit",
    },
    metadata: { notes: payload.notes, tags: payload.tags },
  };
}

export async function fetchProfiles(search?: string, groupIds?: string[]) {
  const params = new URLSearchParams();
  if (search?.trim()) params.set("search", search.trim());

  const hasFilter = groupIds && groupIds.length > 0 && !groupIds.includes("all");
  if (hasFilter && groupIds.length === 1 && groupIds[0] !== "uncategorized") {
    params.set("groupId", groupIds[0]);
  }

  const response = await request<ProfilesResponse>(`/profiles${params.size ? `?${params.toString()}` : ""}`);
  const raw = Array.isArray(response) ? response : response.profiles || response.data || [];
  const profiles = raw.map(toProfileData);
  const q = search?.trim().toLowerCase();
  const filtered = q ? profiles.filter((p) => [p.name, p.id, p.platform_url, p.notes, p.tags].join(" ").toLowerCase().includes(q)) : profiles;

  const grouped = hasFilter ? filtered.filter((p) => groupIds.some((gid) => (gid === "uncategorized" ? !p.group_id : p.group_id === gid))) : filtered;

  const total = Array.isArray(response) ? grouped.length : (response.total ?? response.pagination?.total ?? grouped.length);
  return { profiles: grouped, total };
}

export async function getProfile(id: string) {
  return toProfileData(await request<ManagerProfile>(`/profiles/${id}`));
}

export async function createProfile(payload: CreateProfilePayload) {
  return toProfileData(
    await request<ManagerProfile>("/profiles", {
      method: "POST",
      body: JSON.stringify(toManagerPayload(payload)),
    }),
  );
}

export async function updateProfile(id: string, payload: Partial<CreateProfilePayload>) {
  return toProfileData(
    await request<ManagerProfile>(`/profiles/${id}`, {
      method: "PUT",
      body: JSON.stringify(toManagerPayload(payload)),
    }),
  );
}

export async function deleteProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}`, { method: "DELETE" });
  return { message: "Profile deleted" };
}

export async function clearProfileData(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/clear-data`, { method: "POST" });
  return { message: "Profile data cleared" };
}

export async function fetchTrashProfiles() {
  const response = await request<ProfilesResponse>("/profiles/trash");
  const raw = Array.isArray(response) ? response : response.profiles || response.data || [];
  return {
    profiles: raw.map(toProfileData),
    total: Array.isArray(response) ? raw.length : (response.total ?? raw.length),
  };
}

export async function restoreProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/restore`, { method: "POST" });
  return { message: "Profile restored", id };
}

export async function forceDeleteProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/force`, { method: "DELETE" });
  return { message: "Profile deleted permanently" };
}

export async function fetchAllTags(): Promise<string[]> {
  return request<string[]>("/profiles/tags");
}

export async function startProfile(id: string) {
  const runtime = await request<{ cdpUrl?: string; cdpPort?: number }>(`/profiles/${id}/start`, {
    method: "POST",
    maxRetries: 0,
    timeoutMs: 60_000,
  });
  return {
    message: "Browser launched",
    pid: -1,
    wsEndpoint: runtime.cdpUrl || (runtime.cdpPort ? `/api/profiles/${id}/cdp` : ""),
  };
}

export async function stopProfile(id: string) {
  await request<{ ok: boolean }>(`/profiles/${id}/stop`, { method: "POST" });
  return { message: "Browser stopped" };
}

export async function getProfileStatus(id: string) {
  const runtime = await request<ManagerProfile["runtime"]>(`/profiles/${id}/status`);
  return {
    status: runtime?.status === "running" ? "running" : "stopped",
    pid: -1,
    wsEndpoint: runtime?.cdpUrl,
  };
}

export async function getProfilesStatus(ids: string[]) {
  const runtimes = await request<Record<string, ManagerProfile["runtime"]>>("/profiles/status", {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
  const results: Record<string, { status: "running" | "stopped"; pid: number; wsEndpoint?: string }> = {};
  for (const id of ids) {
    const runtime = runtimes[id];
    results[id] = {
      status: runtime?.status === "running" ? "running" : "stopped",
      pid: -1,
      wsEndpoint: runtime?.cdpUrl,
    };
  }
  return results;
}

export async function checkProxy(params?: { type?: string; host: string; port: number; username?: string; password?: string }): Promise<ProxyCheckResult> {
  if (!params || !params.host || !params.port) {
    return { ok: false, error: "Missing proxy host or port" };
  }
  try {
    return await request<ProxyCheckResult>("/proxy/check", {
      method: "POST",
      body: JSON.stringify({
        type: params.type || "http",
        host: params.host,
        port: params.port,
        username: params.username || "",
        password: params.password || "",
      }),
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function startProfileViewer(id: string) {
  return request<{ wsPath: string }>(`/profiles/${id}/view/start`, { method: "POST" });
}

export async function stopProfileViewer(id: string) {
  return request<{ ok: boolean }>(`/profiles/${id}/view/stop`, { method: "POST" });
}

export async function getProfileExtensions(profileId: string): Promise<ExtensionData[]> {
  return request<ExtensionData[]>(`/extensions/profile/${profileId}`);
}

export async function setProfileExtensions(profileId: string, extensionIds: string[]): Promise<ExtensionData[]> {
  return request<ExtensionData[]>(`/extensions/profile/${profileId}`, {
    method: "POST",
    body: JSON.stringify({ extensionIds }),
  });
}

export async function removeProfileExtension() {
  return undefined;
}
