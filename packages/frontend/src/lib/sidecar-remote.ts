import { loadRemote, registerRemotes } from '@module-federation/runtime';

import { registry } from './registry';

const SUPPORTED_CORE_API_VERSION = '1';
const SIDECAR_REMOTE_NAME = 'botzvn_sidecar';

export interface ActiveSidecarMeta {
  apiPrefixes: string[];
  coreApiVersion: string;
  enabledFeatures: string[];
  id: string;
  status: string;
  uiEntry: string | null;
  variant: string;
  version: string;
}

interface SidecarModulesResponse {
  active: ActiveSidecarMeta | null;
  slot: 'single';
  status: string;
}

export interface SidecarRemoteContext {
  registry: typeof registry;
  sidecar: ActiveSidecarMeta;
}

export interface SidecarRemoteModule {
  default?: {
    register?: (ctx: SidecarRemoteContext) => Promise<void> | void;
  };
  register?: (ctx: SidecarRemoteContext) => Promise<void> | void;
}

let loadedBundleKey: string | null = null;
let inFlightLoad: Promise<boolean> | null = null;


function resolveRemoteEntryUrl(rawEntry: string, cacheKey: string): string {
  const base = /^https?:\/\//i.test(rawEntry)
    ? rawEntry
    : `${window.location.origin}${rawEntry.startsWith('/') ? '' : '/'}${rawEntry}`;
  const sep = base.includes('?') ? '&' : '?';

  return `${base}${sep}b=${encodeURIComponent(cacheKey)}`;
}


/**
 * Dynamically loads the single active sidecar UI remote via Module Federation 2.0
 * (`@module-federation/runtime`) when Core reports a ready sidecar with a `uiEntry`.
 * Never blocks or crashes Core OSS when no sidecar is installed.
 */
export async function loadActiveSidecarRemote(): Promise<boolean> {
  if (inFlightLoad) return inFlightLoad;

  const task = (async () => {
    let payload: SidecarModulesResponse;
    try {
      const response = await fetch('/api/v1/modules', { credentials: 'include' });
      if (!response.ok) return false;
      payload = (await response.json()) as SidecarModulesResponse;
    } catch {
      return false;
    }

    const active = payload?.active;
    if (!active || payload.status !== 'ready' || !active.uiEntry) {
      return false;
    }

    if (active.coreApiVersion !== SUPPORTED_CORE_API_VERSION) {
      console.warn(
        `[SidecarRemote] Skipping ${active.id}@${active.version}: coreApiVersion=${active.coreApiVersion} (expected ${SUPPORTED_CORE_API_VERSION}).`,
      );

      return false;
    }

    const bundleKey = `${active.id}@${active.variant}@${active.version}`;
    if (loadedBundleKey === bundleKey) {
      return true;
    }

    try {
      registerRemotes(
        [
          {
            entry: resolveRemoteEntryUrl(active.uiEntry, bundleKey),
            name: SIDECAR_REMOTE_NAME,
            type: 'module',
          },
        ],
        { force: true },
      );

      const mod = await loadRemote<SidecarRemoteModule>(`${SIDECAR_REMOTE_NAME}/plugin`);
      const register = mod?.register ?? mod?.default?.register;
      if (typeof register !== 'function') {
        console.warn(`[SidecarRemote] Remote "${SIDECAR_REMOTE_NAME}/plugin" does not export register().`);

        return false;
      }

      await register({ registry, sidecar: active });
      loadedBundleKey = bundleKey;

      return true;
    } catch (error) {
      console.warn(
        `[SidecarRemote] Failed to load sidecar UI remote (${bundleKey}):`,
        error instanceof Error ? error.message : String(error),
      );

      return false;
    }
  })();

  inFlightLoad = task;
  try {
    return await task;
  } finally {
    if (inFlightLoad === task) {
      inFlightLoad = null;
    }
  }
}
