import { config } from './config.js';
import { databaseManager } from './database.js';
import { CdpWsBridge } from './proxy/cdp-proxy.js';
import { VncWsBridge } from './proxy/ws-bridge.js';
import { logger as getLogger } from './utils/logger.js';
import { ClipboardWsBridge } from './proxy/clipboard-ws-bridge.js';
import { ConfigApiService } from './services/config-api.service.js';
import { GroupsRepository } from './modules/groups/groups.repository.js';
import { WorkerRuntimeClient } from './runtime/worker-runtime-client.js';
import { ProxiesRepository } from './modules/proxy/proxies.repository.js';
import { WorkersRepository } from './modules/workers/workers.repository.js';
import { ProfilesRepository } from './modules/profiles/profiles.repository.js';
import { SettingsRepository } from './modules/settings/settings.repository.js';

import type { RuntimeTokenHook, WorkerEndpointResolver } from './runtime/worker-runtime-client.js';
import type { ExtendedPluginOptions, ProfileActivityLogger, SessionContextResolver } from './context.interface.js';

const logger = getLogger('core');

export const runtimeManager = new WorkerRuntimeClient({
  token: config.workerToken,
  workerUrl: config.workerUrl,
});

export const vncBridge = new VncWsBridge(runtimeManager);
export const cdpBridge = new CdpWsBridge(runtimeManager);
export const clipboardBridge = new ClipboardWsBridge(runtimeManager);

export let profilesRepository!: ProfilesRepository;
export let groupsRepository!: GroupsRepository;
export let proxiesRepository!: ProxiesRepository;
export let workersRepository!: WorkersRepository;
export let settingsRepository!: SettingsRepository;
export let configApiService!: ConfigApiService;


export async function initContext(): Promise<void> {
  await databaseManager.init();

  profilesRepository = new ProfilesRepository(databaseManager);
  groupsRepository = new GroupsRepository(databaseManager);
  proxiesRepository = new ProxiesRepository(databaseManager);
  workersRepository = new WorkersRepository(databaseManager);
  settingsRepository = new SettingsRepository(databaseManager);
  configApiService = new ConfigApiService();

  await settingsRepository.load();

  let defaultWorker = await workersRepository.getDefaultWithSecret();
  if (!defaultWorker) {
    const savedWorkerUrl = String((await settingsRepository.get('browser_worker_url', '')) || '').trim();
    const savedWorkerToken = String((await settingsRepository.get('browser_worker_token', '')) || '').trim();
    if (savedWorkerUrl) {
      defaultWorker = await workersRepository.upsert({
        id: 'default',
        isDefault: true,
        name: 'Primary Worker',
        source: 'settings',
        token: savedWorkerToken,
        url: savedWorkerUrl,
      });
    } else if (config.workerUrl) {
      defaultWorker = await workersRepository.upsert({
        id: 'default',
        isDefault: true,
        name: 'Primary Worker',
        source: 'env',
        token: config.workerToken,
        url: config.workerUrl,
      });
    }
  }

  if (defaultWorker) {
    runtimeManager.configure({
      source: defaultWorker.source === 'env' ? 'env' : 'settings',
      token: defaultWorker.token,
      workerUrl: defaultWorker.url,
    });
  }

  runtimeManager._resolveWorkerHook = async () => {
    const worker = await workersRepository.getDefaultWithSecret();
    return worker ? { id: worker.id, token: worker.token, url: worker.url } : null;
  };

  await runtimeManager.reconcile().catch((err: unknown) => {
    logger.warn('[initContext] Worker reconciliation warning:', err);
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


export function registerRuntimeTokenRefreshHook(hook: RuntimeTokenHook | null): void {
  runtimeManager._resolveTokenHook = hook;
}


export function registerWorkerEndpointResolver(resolver: WorkerEndpointResolver | null): void {
  runtimeManager._resolveWorkerHook = resolver;
}
