import { getErrorMessage } from './errors.js';
import { databaseManager } from './database.js';
import { CdpWsBridge } from './proxy/cdp-proxy.js';
import { VncWsBridge } from './proxy/ws-bridge.js';
import { logger as getLogger } from './utils/logger.js';
import { ViewerCursorHub } from './runtime/viewer-cursor-hub.js';
import { ClipboardWsBridge } from './proxy/clipboard-ws-bridge.js';
import { RuntimeCdpRouter } from './runtime/runtime-cdp-router.js';
import { ConfigApiService } from './services/config-api.service.js';
import { RuntimeHostManager } from './runtime/runtime-host-manager.js';
import { GroupsRepository } from './modules/groups/groups.repository.js';
import { RuntimeLeaseManager } from './runtime/runtime-lease-manager.js';
import { ProxiesRepository } from './modules/proxy/proxies.repository.js';
import { RuntimeHostScheduler } from './runtime/runtime-host-scheduler.js';
import { registerCdpRuntimeTokenRefreshHook } from './runtime/cdp-client.js';
import { RuntimeContextManager } from './runtime/runtime-context-manager.js';
import { ProfilesRepository } from './modules/profiles/profiles.repository.js';
import { SettingsRepository } from './modules/settings/settings.repository.js';
import { preparePersistentProfileStorageForRemount, ProfileRuntimeManager } from './runtime/profile-runtime-manager.js';

import type { RuntimeTokenRefreshHook } from './runtime/cdp-client.js';
import type { ProfileActivityLogger, SessionContextResolver } from './context.interface.js';
import type { ContextWindowDimensions, ExtendedPluginOptions } from './context.interface.js';

const logger = getLogger('core');

export const leaseManager = new RuntimeLeaseManager();

export const contextManager = new RuntimeContextManager({
  leaseManager,
  persistentStorageRemountPreparer: preparePersistentProfileStorageForRemount,
});

export const hostManager = new RuntimeHostManager({ leaseManager, contextManager });


function resolveContextWindow(contextId: string): ContextWindowDimensions | null {
  const viewer = hostManager.getContextViewer(contextId);
  if (viewer?.slot && viewer.slot.width > 0 && viewer.slot.height > 0) {
    return { windowHeight: viewer.slot.height, windowWidth: viewer.slot.width };
  }

  const ctx = contextManager.get(contextId);
  const displaySlot = ctx?.displaySlot;
  if (displaySlot && displaySlot.width > 0 && displaySlot.height > 0) {
    return { windowHeight: displaySlot.height, windowWidth: displaySlot.width };
  }

  const host = ctx?.hostId ? hostManager.get(ctx.hostId) : null;
  const physical = host?.runtimeDisplay?.physical;
  if (physical && physical.width > 0 && physical.height > 0) {
    return { windowHeight: physical.height, windowWidth: physical.width };
  }

  return null;
}

export const viewerCursorHub = new ViewerCursorHub({ resolveContextWindow });

export const runtimeCdpRouter = new RuntimeCdpRouter({
  contextManager,
  hostManager,
  viewerCursorHub,
});

export const scheduler = new RuntimeHostScheduler({
  contextManager,
  hostManager,
  leaseManager,
});

export const runtimeManager = new ProfileRuntimeManager({
  contextManager,
  hostManager,
  scheduler,
});

hostManager.registerExternalProcessTracker(() => runtimeManager.getTrackedDedicatedResources());

// Wire Phase 6 auto-drain hook: when a context is disposed the scheduler checks
// whether its host was saturated and has no remaining contexts; if so it stops
// the host automatically.
contextManager._onContextDisposed = (ctx) => {
  scheduler.onContextDisposed(ctx);

  hostManager
    .stopContextViewer(ctx.id)
    .catch((err: unknown) => logger.warn(`[context] failed to stop context viewer ${ctx.id}: ${getErrorMessage(err)}`));

  hostManager.releaseContextDisplaySlot(ctx.id);
  if (ctx.hostId && leaseManager.getCount(ctx.hostId) === 0) {
    hostManager
      .stopHost(ctx.hostId, 'context_disposed_empty_host')
      .catch((err: unknown) =>
        logger.warn(`[context] failed to stop empty host ${ctx.hostId}: ${getErrorMessage(err)}`),
      );
  }
};

contextManager._onContextStopped = async (ctx) => {
  await hostManager
    .stopContextViewer(ctx.id)
    .catch((err: unknown) => logger.warn(`[context] failed to stop context viewer ${ctx.id}: ${getErrorMessage(err)}`));

  hostManager.releaseContextDisplaySlot(ctx.id);
  if (ctx.hostId && leaseManager.getCount(ctx.hostId) === 0) {
    await hostManager
      .stopHost(ctx.hostId, 'context_stopped_empty_host')
      .catch((err: unknown) =>
        logger.warn(`[context] failed to stop empty host ${ctx.hostId}: ${getErrorMessage(err)}`),
      );
  }
};

export const vncBridge = new VncWsBridge(runtimeManager, { contextManager, hostManager });
export const cdpBridge = new CdpWsBridge(runtimeManager);
export const clipboardBridge = new ClipboardWsBridge(runtimeManager);

export let profilesRepository!: ProfilesRepository;
export let groupsRepository!: GroupsRepository;
export let proxiesRepository!: ProxiesRepository;
export let settingsRepository!: SettingsRepository;
export let configApiService!: ConfigApiService;


export async function initContext(): Promise<void> {
  await databaseManager.init();

  profilesRepository = new ProfilesRepository(databaseManager);
  groupsRepository = new GroupsRepository(databaseManager);
  proxiesRepository = new ProxiesRepository(databaseManager);
  settingsRepository = new SettingsRepository(databaseManager);
  configApiService = new ConfigApiService();

  await settingsRepository.load();

  if (databaseManager.db) {
    contextManager.db = databaseManager.db.bind(databaseManager);
    hostManager.db = databaseManager.db.bind(databaseManager);
  }

  await hostManager.reconcile().catch((err: unknown) => {
    logger.error('[initContext] HostManager reconciliation error:', err);
  });

  await contextManager.reconcile(hostManager).catch((err: unknown) => {
    logger.error('[initContext] ContextManager reconciliation error:', err);
  });

  await hostManager.pruneEmptyHosts('recovery_no_active_contexts').catch((err: unknown) => {
    logger.error('[initContext] Empty host pruning error:', err);
  });

  await runtimeManager.restoreNativeRuntimes(profilesRepository).catch((err: unknown) => {
    logger.error('[initContext] Native runtime recovery error:', err);
  });

  await runtimeManager.reconcile().catch((err: unknown) => {
    logger.error('[initContext] Reconciliation error:', err);
  });
}


/**
 * Session context resolver — overridable by extension bootstrap.
 * Core default: guest mode with no profile limits.
 */
export let resolveSessionContext: SessionContextResolver = (_req) => ({
  profileNamespace: 'guest',
  limits: { maxProfiles: null },
});


/**
 * Activity logger — overridable by extension bootstrap.
 * Core default: no-op.
 */
export let logProfileActivity: ProfileActivityLogger = async (_opts) => {};


export function setExtendedPlugins({
  logProfileActivity: lpa,
  resolveSessionContext: rsc,
}: ExtendedPluginOptions = {}): void {
  if (rsc) resolveSessionContext = rsc;
  if (lpa) logProfileActivity = lpa;
}


export function registerRuntimeTokenRefreshHook(hook: RuntimeTokenRefreshHook | null): void {
  registerCdpRuntimeTokenRefreshHook(hook);
  runtimeCdpRouter.setRuntimeTokenRefreshHook(hook);
}
