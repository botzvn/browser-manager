import * as React from 'react';
import * as ReactDOM from 'react-dom';

import * as Sonner from 'sonner';
import * as ReactDOMClient from 'react-dom/client';
import * as ReactRouterDOM from 'react-router-dom';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import * as ReactJsxDevRuntime from 'react/jsx-dev-runtime';
import { getInstance, init, loadRemote, registerRemotes } from '@module-federation/runtime';

import { registry } from './registry';

const SUPPORTED_CORE_API_VERSION = '1';
const SIDECAR_REMOTE_NAME = 'botzvn_sidecar';

export interface ActiveSidecarMeta {
  apiPrefixes: string[];
  capabilities?: string[];
  coreApiVersion: string;
  devMode?: boolean;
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
let activeSidecarFeatures: ReadonlySet<string> = new Set();
let activeSidecarRequiresAuth = false;
let lastLoadError: string | null = null;
let inFlightLoad: Promise<boolean> | null = null;


export function getLastSidecarLoadError(): string | null {
  return lastLoadError;
}


export function hasActiveSidecarFeature(feature: string): boolean {
  return activeSidecarFeatures.has(feature);
}


export function doesActiveSidecarRequireAuth(): boolean {
  return activeSidecarRequiresAuth;
}


function ensureHostRuntimeInitialized(): void {
  if (getInstance()) return;

  init({
    name: 'botzvn_host',
    remotes: [],
    shared: {
      react: {
        lib: () => React,
        shareConfig: { eager: true, requiredVersion: '^19.0.0', singleton: true, strictVersion: false },
        version: React.version || '19.2.4',
      },
      'react/jsx-runtime': {
        lib: () => ReactJsxRuntime,
        shareConfig: { eager: true, requiredVersion: '^19.0.0', singleton: true, strictVersion: false },
        version: React.version || '19.2.4',
      },
      'react/jsx-dev-runtime': {
        lib: () => ReactJsxDevRuntime,
        shareConfig: { eager: true, requiredVersion: '^19.0.0', singleton: true, strictVersion: false },
        version: React.version || '19.2.4',
      },
      'react-dom': {
        lib: () => ReactDOM,
        shareConfig: { eager: true, requiredVersion: '^19.0.0', singleton: true, strictVersion: false },
        version: React.version || '19.2.4',
      },
      'react-dom/client': {
        lib: () => ReactDOMClient,
        shareConfig: { eager: true, requiredVersion: '^19.0.0', singleton: true, strictVersion: false },
        version: React.version || '19.2.4',
      },
      'react-router-dom': {
        lib: () => ReactRouterDOM,
        shareConfig: { eager: true, requiredVersion: '^7.0.0', singleton: true, strictVersion: false },
        version: '7.13.2',
      },
      sonner: {
        lib: () => Sonner,
        shareConfig: { eager: true, requiredVersion: '^2.0.0', singleton: true, strictVersion: false },
        version: '2.0.7',
      },
    },
  });
}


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

    const devRemoteUrl = String(import.meta.env?.VITE_SIDECAR_REMOTE_URL || '').trim();
    const active = payload?.active;
    activeSidecarFeatures = new Set(active && payload.status === 'ready' ? (active.enabledFeatures ?? []) : []);
    activeSidecarRequiresAuth = Boolean(active?.capabilities?.includes('auth'));
    if (!active || payload.status !== 'ready' || (!active.uiEntry && !devRemoteUrl)) {
      return false;
    }

    if (active.coreApiVersion !== SUPPORTED_CORE_API_VERSION) {
      console.warn(
        `[SidecarRemote] Skipping ${active.id}@${active.version}: coreApiVersion=${active.coreApiVersion} (expected ${SUPPORTED_CORE_API_VERSION}).`,
      );

      return false;
    }

    const remoteEntryUrl = devRemoteUrl || resolveRemoteEntryUrl(active.uiEntry!, `${active.id}@${active.variant}@${active.version}`);
    const bundleKey = devRemoteUrl ? `dev@${devRemoteUrl}` : `${active.id}@${active.variant}@${active.version}`;
    if (loadedBundleKey === bundleKey) {
      return true;
    }

    try {
      ensureHostRuntimeInitialized();

      registerRemotes(
        [
          {
            entry: remoteEntryUrl,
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

      await register({ registry, sidecar: devRemoteUrl ? { ...active, devMode: true } : active });
      loadedBundleKey = bundleKey;
      lastLoadError = null;

      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      lastLoadError = message;
      console.warn(`[SidecarRemote] Failed to load sidecar UI remote (${bundleKey}):`, message);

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
