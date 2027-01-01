import fs from 'node:fs';
import http from 'node:http';
import { isMainThread } from 'node:worker_threads';

import { config } from './config.js';
import { createApp } from './app.js';
import { AppError } from './errors.js';
import { ensureDir } from './utils/fs.js';
import { databaseManager } from './database.js';
import { logger as getLogger } from './utils/logger.js';
import { verifyUpgradeSession } from './middleware/auth.js';
import { SidecarHost } from './modules/sidecar/sidecar-host.js';
import { SidecarUpdater } from './modules/sidecar/sidecar-updater.js';
import { initContext, registerRuntimeTokenRefreshHook } from './context.js';
import { registerWorkerEndpointResolver, workersRepository } from './context.js';

import type { RuntimeApp } from './app.interface.js';

const logger = getLogger('core');


function checkMandatoryDataMount(): void {
  if (!fs.existsSync('/.dockerenv')) return;

  const fail = (): never => {
    logger.error('\n===============================================================');
    logger.error('FATAL ERROR: MISSING MANDATORY /data MOUNT');
    logger.error('===============================================================');
    logger.error('You have not mounted a storage volume for this Container!');
    logger.error('All configurations, Profiles, and license files will be WIPED');
    logger.error('upon restart. BotZVN Manager refuses to start.');
    logger.error('How to fix (add the -v flag to your docker run command):');
    logger.error(`  docker run -v $(pwd)/botzvn-data:${config.dataDir} <botzvn-core-image>`);
    logger.error('===============================================================\n');
    process.exit(1);
  };

  try {
    if (!fs.existsSync(config.dataDir)) fail();
    const dataStat = fs.statSync(config.dataDir);
    const rootStat = fs.statSync('/');
    if (dataStat.dev === rootStat.dev) fail();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') fail();
    logger.error('Warning: Could not check mount status', error instanceof Error ? error.message : String(error));
  }
}

if (isMainThread) {
  checkMandatoryDataMount();
}

let appInstance: RuntimeApp | null = null;


export async function bootstrapApp(): Promise<RuntimeApp> {
  if (appInstance) return appInstance;

  await initContext();
  await ensureDir(config.dataDir);
  await ensureDir(config.profilesDir);
  await ensureDir(config.logsDir);
  await ensureDir(config.runtimeDir);

  const sidecarHost = new SidecarHost({
    coreApiUrl: `http://127.0.0.1:${config.port}`,
    dataDir: config.dataDir,
    runtimeDir: config.runtimeDir,
  });

  await sidecarHost.loadActive();

  registerRuntimeTokenRefreshHook(async (profile, hookContext) => {
    if (!profile.id || !sidecarHost.hasCapability('entitlement') || !sidecarHost.isReady()) {
      return null;
    }

    const workerId =
      typeof hookContext?.workerId === 'string' && hookContext.workerId.trim()
        ? hookContext.workerId.trim()
        : 'default';

    try {
      const response = await sidecarHost.requestInternalJson<{ launchContext?: Record<string, unknown> | null }>(
        'POST',
        '/api/v1/entitlement/internal/launch-context',
        { profileId: profile.id, workerId },
      );

      return response?.launchContext ?? null;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`[sidecar] Failed to resolve launchContext for profile=${profile.id}, worker=${workerId}:`, message);

      throw new AppError(`Failed to resolve browser launch credentials: ${message}`, 502, 'LAUNCH_CONTEXT_FAILED', {
        publicMessage: `Failed to resolve browser launch credentials: ${message}`,
      });
    }
  });

  registerWorkerEndpointResolver(async (profileId) => {
    const active = sidecarHost.activeManifest;
    const hasPool = Boolean(sidecarHost.isReady() && active?.enabledFeatures?.includes('worker-pool'));

    if (hasPool) {
      try {
        const selected = await sidecarHost.requestInternalJson<{
          worker?: { id: string; token?: string; url: string } | null;
        }>('POST', '/api/v1/worker-pool/internal/select', { profileId });

        if (selected?.worker?.url) {
          const coreRow = await workersRepository.getWithSecret(selected.worker.id);
          if (coreRow) {
            return { id: coreRow.id, token: coreRow.token, url: coreRow.url };
          }

          return {
            id: selected.worker.id,
            token: selected.worker.token || '',
            url: selected.worker.url,
          };
        }
      } catch (error) {
        logger.warn(
          `[sidecar] Worker pool selection failed for profile=${profileId || 'default'}, falling back to default worker:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    const fallback = await workersRepository.getDefaultWithSecret();
    return fallback ? { id: fallback.id, token: fallback.token, url: fallback.url } : null;
  });

  const sidecarUpdater = new SidecarUpdater({
    sidecarHost,
    autoStage: config.sidecarAutoStage,
    dataDir: config.dataDir,
    manifestUrl: config.sidecarManifestUrl,
    variant: config.sidecarVariant,
  });

  sidecarUpdater.startAutoCheck();

  const createdApp = createApp({ sidecarHost, sidecarUpdater });
  const app = createdApp.app as RuntimeApp;

  app.vncBridge = createdApp.vncBridge;
  app.cdpBridge = createdApp.cdpBridge;
  app.clipboardBridge = createdApp.clipboardBridge;
  app.runtimeManager = createdApp.runtimeManager;
  app.sidecarHost = sidecarHost;
  app.sidecarUpdater = sidecarUpdater;

  appInstance = app;
  return appInstance;
}


export async function startServer(): Promise<http.Server> {
  const app = await bootstrapApp();
  const server = http.createServer(app as unknown as http.RequestListener);

  server.on('upgrade', (request, socket, head) => {
    const websocketRequest = request as unknown as { headers?: http.IncomingHttpHeaders; method?: string; url: string };
    if (app.sidecarHost?.handleUpgrade(websocketRequest, socket as never, head)) return;

    const authResult = verifyUpgradeSession(websocketRequest, app.sidecarHost);
    if (!authResult.ok) {
      socket.write(`HTTP/1.1 ${authResult.status} ${authResult.reason}\r\n\r\n`);
      socket.destroy();
      return;
    }

    if (app.vncBridge.handleUpgrade(websocketRequest, socket, head)) return;
    if (app.cdpBridge.handleUpgrade(websocketRequest, socket, head)) return;
    if (app.clipboardBridge.handleUpgrade(websocketRequest, socket, head)) return;

    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
  });

  async function shutdown(): Promise<void> {
    logger.info('Stopping BotZVN manager...');
    appInstance?.sidecarUpdater?.stopAutoCheck();
    if (appInstance?.sidecarHost) {
      await appInstance.sidecarHost.stop();
    }
    if (appInstance?.runtimeManager) {
      await appInstance.runtimeManager.cleanupAll();
    }
    await databaseManager.destroy();
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(config.port, '0.0.0.0', () => {
    logger.info(`BotZVN Manager running at http://0.0.0.0:${config.port}`);
    if (!app.runtimeManager.isConfigured()) {
      logger.warn(
        'Browser worker is not configured. Open Workers in the sidebar or set BOTZVN_WORKER_URL (and BOTZVN_WORKER_TOKEN if required).',
      );
    }
  });

  return server;
}

if (isMainThread && import.meta.url === `file://${process.argv[1]}`) {
  await startServer();
}
