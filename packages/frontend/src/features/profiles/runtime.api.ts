import { request } from "@/lib/request";

/* -------------------------------------------------------------------------- */
/*  Types                                                                       */
/* -------------------------------------------------------------------------- */

export type ContextState = "requested" | "validating" | "native_creating" | "active" | "draining" | "stopped" | "disposed" | "validation_failed" | "native_create_failed";

export interface RuntimeHost {
  id: string;
  profileId: string;
  cdpPort: number;
  display: string;
  status: "starting" | "ready" | "draining" | "stopped";
  hostFamilyKey: string;
  activeContextCount: number;
  displayStrategy?: "isolated_slots" | "virtual_monitors";
  runtimeDisplay?: {
    mode: string;
    enabled: boolean;
    scale: number;
    logical: { width: number; height: number };
    physical: { width: number; height: number };
  };
  displaySlots?: {
    capacity: number;
    allocated: number;
    columns: number;
    rows: number;
    slotWidth: number;
    slotHeight: number;
    framebufferWidth: number;
    framebufferHeight: number;
    isolated: boolean;
  } | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface RuntimeContext {
  activeSessionCount?: number;
  id: string;
  hostId: string;
  profileId: string | null;
  browserContextId: string | null;
  state: ContextState;
  fingerprintDigest: string | null;
  proxyDigest: string | null;
  configVersion: number;
  storageMode: "persistent" | "ephemeral";
  interactionMode: "automation" | "interactive";
  interactiveTargetId: string | null;
  interactiveWindowId: string | null;
  displaySlot: { index: number; x: number; y: number; width: number; height: number; monitorName?: string; outputName?: string } | null;
  nativeFingerprint: boolean;
  name: string | null;
  createdAt: string;
  activatedAt: string | null;
  stoppedAt: string | null;
  disposedAt: string | null;
  disposeReason: string | null;
  sessionOwned?: boolean;
}

export type RotatePolicy = "immediate" | "drain" | "force";

/** Identity values compiled by the backend and applied natively to one session Profile. */
export interface RuntimeIdentityOverride {
  fingerprint?: Record<string, unknown>;
  proxy?: {
    type?: string;
    host?: string;
    port?: number;
    username?: string;
    password?: string;
  };
}


/* -------------------------------------------------------------------------- */
/*  Host API                                                                    */
/* -------------------------------------------------------------------------- */

export async function listRuntimeHosts(): Promise<RuntimeHost[]> {
  return request<RuntimeHost[]>("/runtime-hosts");
}


export async function getRuntimeHost(hostId: string): Promise<RuntimeHost> {
  return request<RuntimeHost>(`/runtime-hosts/${hostId}`);
}


export async function startRuntimeHost(profileId: string): Promise<RuntimeHost> {
  return request<RuntimeHost>("/runtime-hosts", {
    body: JSON.stringify({ profileId }),
    method: "POST",
  });
}


export async function stopRuntimeHost(hostId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/runtime-hosts/${hostId}`, {
    method: "DELETE",
  });
}


/* -------------------------------------------------------------------------- */
/*  Context API                                                                 */
/* -------------------------------------------------------------------------- */

export async function listRuntimeContexts(hostId: string): Promise<RuntimeContext[]> {
  return request<RuntimeContext[]>(`/runtime-hosts/${hostId}/contexts`);
}


/** Active contexts grouped by profile are used by the profile → session tree. */
export async function listAllRuntimeContexts(): Promise<RuntimeContext[]> {
  const hosts = await listRuntimeHosts();
  const contexts = await Promise.all(hosts.map((host) => listRuntimeContexts(host.id)));
  return contexts.flat();
}


/** Fetch all non-disposed contexts (including stopped) for a specific profile, regardless of host state. */
export async function listProfileContexts(
  profileId: string,
  options?: { maxRetries?: number; timeoutMs?: number },
): Promise<RuntimeContext[]> {
  return request<RuntimeContext[]>(`/runtime-profiles/${profileId}/contexts`, {
    maxRetries: options?.maxRetries ?? 0,
    timeoutMs: options?.timeoutMs ?? 8000,
  });
}


export async function getRuntimeContext(contextId: string): Promise<RuntimeContext> {
  return request<RuntimeContext>(`/runtime-contexts/${contextId}`);
}


export async function createRuntimeContext(
  hostId: string,
  opts: { profileId?: string; storageMode?: "persistent" | "ephemeral"; interactionMode?: "automation" | "interactive"; override?: RuntimeIdentityOverride },
): Promise<RuntimeContext> {
  return request<RuntimeContext>(`/runtime-hosts/${hostId}/contexts`, {
    method: "POST",
    body: JSON.stringify({ storageMode: "persistent", ...opts }),
  });
}


export async function rotateRuntimeContext(
  contextId: string,
  opts: { profileId?: string; policy?: RotatePolicy; interactionMode?: "automation" | "interactive"; override?: RuntimeIdentityOverride },
): Promise<RuntimeContext> {
  return request<RuntimeContext>(`/runtime-contexts/${contextId}/rotate`, {
    method: "POST",
    body: JSON.stringify({ policy: "immediate", ...opts }),
  });
}


export async function openRuntimeContextViewer(contextId: string): Promise<
  RuntimeContext & {
    viewer: { active: boolean; transport: "native_vnc"; wsPath: string; targetId: string | null; windowId: string | null; displaySlot: RuntimeContext["displaySlot"] };
  }
> {
  return request<
    RuntimeContext & { viewer: { active: boolean; transport: "native_vnc"; wsPath: string; targetId: string | null; windowId: string | null; displaySlot: RuntimeContext["displaySlot"] } }
  >(`/runtime-contexts/${contextId}/interactive/open`, { method: "POST", body: JSON.stringify({}), maxRetries: 0 });
}


export async function drainRuntimeContext(contextId: string): Promise<{ ok: boolean; state: string }> {
  return request<{ ok: boolean; state: string }>(`/runtime-contexts/${contextId}/drain`, {
    body: JSON.stringify({}),
    method: "POST",
  });
}


export async function stopRuntimeContext(contextId: string): Promise<{ ok: boolean; state: string }> {
  return request<{ ok: boolean; state: string }>(`/runtime-contexts/${contextId}/stop`, {
    body: JSON.stringify({}),
    method: "POST",
  });
}


export async function startRuntimeContext(contextId: string, override?: RuntimeIdentityOverride): Promise<RuntimeContext> {
  return request<RuntimeContext>(`/runtime-contexts/${contextId}/start`, {
    body: JSON.stringify({ override: override ?? {} }),
    method: "POST",
  });
}


export async function disposeRuntimeContext(contextId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/runtime-contexts/${contextId}`, {
    method: "DELETE",
  });
}


export async function clearRuntimeContextOriginData(
  contextId: string,
  params?: {
    origin?: string;
    storageTypes?: string;
    clearCookies?: boolean;
    clearHttpCache?: boolean;
  },
): Promise<{ ok: boolean; origin?: string | null; storageTypes?: string }> {
  return request<{ ok: boolean; origin?: string | null; storageTypes?: string }>(
    `/runtime-contexts/${contextId}/clear-origin-data`,
    {
      body: JSON.stringify(params || {}),
      method: "POST",
    },
  );
}

/* -------------------------------------------------------------------------- */
/*  Pool snapshot API (Phase 6)                                                */
/* -------------------------------------------------------------------------- */

export interface PoolFamilyStats {
  ready: number;
  draining: number;
  saturated: number;
  totalContexts: number;
}

export interface PoolSnapshot {
  enabled: boolean;
  totalHosts?: number;
  saturatedHosts?: number;
  prewarmInFlight?: number;
  byFamily?: Record<string, PoolFamilyStats>;
}


export async function getPoolSnapshot(): Promise<PoolSnapshot> {
  return request<PoolSnapshot>("/runtime-pool/snapshot");
}
