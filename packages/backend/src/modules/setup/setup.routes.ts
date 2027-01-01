import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import fs from 'node:fs/promises';
import { performance } from 'node:perf_hooks';

import { config } from '../../config.js';
import { getErrorMessage } from '../../errors.js';
import { asyncHandler } from '../../utils/http.js';
import { databaseManager } from '../../database.js';
import { logger as getLogger } from '../../utils/logger.js';
import { validateWorkerUrl } from '../workers/workers.service.js';
import { normalizeResourceSavingMode } from '../profiles/profiles.service.js';
import { normalizeMemoryMode, normalizeRenderingStrategy } from '../profiles/profiles.service.js';
import { profilesRepository, runtimeManager, settingsRepository, workersRepository } from '../../context.js';

import type { DatabaseSetupInput } from '../../database.interface.js';

interface DiskUsage {
  freeBytes: number;
  totalBytes: number;
  usedBytes: number;
  usedPercent: number;
}

interface StorageDiskUsage extends DiskUsage {
  path: string;
  status: 'critical' | 'normal' | 'warning';
}

const logger = getLogger('setup');


const toMB = (bytes: number): number => Math.round((bytes / 1024 / 1024) * 10) / 10;


function getStorageStatus(usedPercent: number): 'critical' | 'normal' | 'warning' {
  if (usedPercent >= 90) return 'critical';
  if (usedPercent >= 75) return 'warning';
  return 'normal';
}


async function getDiskUsage(dataDir: string): Promise<DiskUsage | null> {
  try {
    const stat = await fs.statfs(dataDir);
    const blockSize = BigInt(stat.bsize || 4096);
    const totalBytes = Number(BigInt(stat.blocks) * blockSize);
    const freeBytes = Number(BigInt(stat.bavail) * blockSize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

    return { freeBytes, totalBytes, usedBytes, usedPercent };
  } catch {
    return null;
  }
}


function getMemoryUsage() {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

  return { freeBytes, totalBytes, usedBytes, usedPercent };
}


async function getProfileStats(): Promise<{ active: number; trash: number }> {
  if (!databaseManager.db || !profilesRepository) return { active: 0, trash: 0 };

  try {
    return await profilesRepository.getCounts();
  } catch (error: unknown) {
    logger.warn(`Failed to fetch profile counts: ${getErrorMessage(error)}`);

    return { active: 0, trash: 0 };
  }
}


function getRecommendedSettings(cores: number, memoryGB: number) {
  let recommendedResourceMode = 'maximum';
  let recommendedRenderingStrategy = 'fixed-frame-rate';
  const recommendedMemoryMode = 'off';

  if (cores >= 2 && memoryGB >= 4) {
    recommendedRenderingStrategy = 'adaptive';
    if (cores >= 8 && memoryGB >= 16) {
      recommendedResourceMode = 'off';
    } else if (cores >= 4 && memoryGB >= 8) {
      recommendedResourceMode = 'light';
    } else {
      recommendedResourceMode = 'balanced';
    }
  }

  return {
    recommendedMemoryMode,
    recommendedRenderingStrategy,
    recommendedResourceMode,
  };
}


async function measureEventLoopDelay(): Promise<number> {
  const start = performance.now();

  return new Promise<number>((resolve) => {
    setImmediate(() => resolve(Math.round((performance.now() - start) * 100) / 100));
  });
}


async function emptyTrashStorage(): Promise<number> {
  if (!databaseManager.db || !profilesRepository) {
    return 0;
  }

  const trashProfiles = await profilesRepository.listTrash();
  if (trashProfiles.length === 0) {
    return 0;
  }

  for (const profile of trashProfiles) {
    if (runtimeManager.get(profile.id)) {
      await runtimeManager.stop(profile.id).catch((error: unknown) => {
        logger.warn(`Failed to stop running trash profile ${profile.id}: ${getErrorMessage(error)}`);
      });
    }
  }

  await Promise.allSettled(
    trashProfiles.map(async (profile) => {
      const userDataDir =
        profile.userDataDir || (config.profilesDir ? path.join(config.profilesDir, profile.id) : null);
      if (!userDataDir) return;

      try {
        await fs.rm(userDataDir, { force: true, recursive: true });
      } catch (error: unknown) {
        logger.warn(
          `Failed to remove disk storage for profile ${profile.id} at ${userDataDir}: ${getErrorMessage(error)}`,
        );
      }
    }),
  );

  const profileIds = trashProfiles.map((profile) => profile.id);
  const deletedCount = await profilesRepository.forceDeleteBatch(profileIds);

  return deletedCount;
}

const router = Router();

router.get(
  "/status",
  asyncHandler(async (_req, res) => {
    const stats = await getProfileStats();
    const disk = await getDiskUsage(config.dataDir);

    res.json({
      disk,
      workerConfigured: runtimeManager.isConfigured(),
      workerSource: runtimeManager.configSource,
      workerUrl: runtimeManager.getWorkerUrl() || null,
      database: databaseManager.publicSetup(),
      ok: true,
      profilesTotal: stats.active,
      runningCount: runtimeManager.running.size,
    });
  }),
);


router.get(
  "/setup/worker",
  asyncHandler(async (_req, res) => {
    const defaultWorker = databaseManager.db ? await workersRepository?.getDefaultWithSecret().catch(() => null) : null;
    if (defaultWorker) {
      res.json({
        configured: true,
        hasToken: Boolean(defaultWorker.token),
        id: defaultWorker.id,
        name: defaultWorker.name,
        ok: true,
        source: defaultWorker.source,
        workerUrl: defaultWorker.url,
      });

      return;
    }

    res.json({
      configured: runtimeManager.isConfigured(),
      hasToken: runtimeManager.hasToken(),
      ok: true,
      source: runtimeManager.configSource,
      workerUrl: runtimeManager.getWorkerUrl(),
    });
  }),
);

router.post(
  "/setup/worker",
  asyncHandler(async (req, res) => {
    const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
    const rawUrl = typeof body.workerUrl === 'string' ? body.workerUrl.trim().replace(/\/+$/, '') : '';
    const clearToken = body.clearToken === true;
    const rawToken = typeof body.workerToken === 'string' ? body.workerToken.trim() : undefined;

    if (rawUrl) {
      const check = validateWorkerUrl(rawUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    if (databaseManager.db && workersRepository) {
      const existing = await workersRepository.getDefaultWithSecret();
      if (!rawUrl) {
        if (existing) await workersRepository.delete(existing.id);
      } else if (existing) {
        await workersRepository.update(existing.id, {
          clearToken,
          isDefault: true,
          source: 'ui',
          token: rawToken,
          url: rawUrl,
        });
      } else {
        await workersRepository.create({
          id: 'default',
          isDefault: true,
          name: 'Primary Worker',
          source: 'ui',
          token: clearToken ? '' : rawToken,
          url: rawUrl,
        });
      }
    }

    const nextToken = clearToken ? '' : rawToken || undefined;

    runtimeManager.configure({
      source: rawUrl ? 'settings' : 'none',
      workerUrl: rawUrl,
      ...(nextToken !== undefined ? { token: nextToken } : {}),
    });

    if (rawUrl) {
      await runtimeManager.reconcile();
    } else {
      await runtimeManager.cleanupAll();
    }

    res.json({
      configured: runtimeManager.isConfigured(),
      hasToken: runtimeManager.hasToken(),
      ok: true,
      source: runtimeManager.configSource,
      workerUrl: runtimeManager.getWorkerUrl(),
    });
  }),
);

router.post(
  "/setup/worker/test",
  asyncHandler(async (req, res) => {
    const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
    const rawUrl = typeof body.workerUrl === 'string' ? body.workerUrl.trim() : undefined;
    const rawToken = typeof body.workerToken === 'string' && body.workerToken.trim() ? body.workerToken.trim() : undefined;

    if (rawUrl) {
      const check = validateWorkerUrl(rawUrl);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
    }

    const result = await runtimeManager.testConnection(rawUrl, rawToken);
    res.json(result);
  }),
);

router.get(
  "/system/storage",
  asyncHandler(async (_req, res) => {
    const diskStat = await getDiskUsage(config.dataDir);
    const disk: StorageDiskUsage | null = diskStat
      ? {
          ...diskStat,
          path: config.dataDir,
          status: getStorageStatus(diskStat.usedPercent),
        }
      : null;

    const { active, trash } = await getProfileStats();

    res.json({
      disk,
      memory: getMemoryUsage(),
      ok: true,
      serverTime: new Date().toISOString(),
      cpu: {
        cores: os.cpus().length,
        loadAvg: os.loadavg(),
      },
      profiles: {
        trash,
        running: runtimeManager.running?.size ?? 0,
        total: active,
      },
    });
  }),
);

router.post(
  "/system/storage/empty-trash",
  asyncHandler(async (_req, res) => {
    const deletedCount = await emptyTrashStorage();
    res.json({ deletedCount, ok: true });
  }),
);

router.get(
  "/setup/status",
  asyncHandler(async (_req, res) => {
    let defaultResourceSavingMode = 'light';
    let defaultRenderingStrategy = 'adaptive';
    let defaultMemoryMode = 'off';
    let defaultRuntimeMode = 'dedicated_process';
    let experimentalMode = false;

    if (settingsRepository) {
      try {
        const resourceSavingModeSetting = await settingsRepository.get('default_resource_saving_mode');
        if (resourceSavingModeSetting) {
          defaultResourceSavingMode = normalizeResourceSavingMode(resourceSavingModeSetting);
        }

        const renderingStrategySetting = await settingsRepository.get('default_rendering_strategy');
        if (renderingStrategySetting) {
          defaultRenderingStrategy = normalizeRenderingStrategy(renderingStrategySetting);
        }

        const memoryModeSetting = await settingsRepository.get('default_memory_mode');
        if (memoryModeSetting) {
          defaultMemoryMode = normalizeMemoryMode(memoryModeSetting);
        }

        const runtimeModeSetting = await settingsRepository.get('default_runtime_mode');
        if (runtimeModeSetting) {
          const stringified = String(runtimeModeSetting);
          if (['native_context', 'dedicated_process'].includes(stringified)) {
            defaultRuntimeMode = stringified;
          }
        }

        const experimentalModeSetting = await settingsRepository.get('experimental_mode');
        if (experimentalModeSetting !== null && experimentalModeSetting !== undefined) {
          experimentalMode = String(experimentalModeSetting) === '1' || String(experimentalModeSetting) === 'true';
        }
      } catch (error: unknown) {
        logger.warn(`Failed to read default settings: ${getErrorMessage(error)}`);
      }
    }

    res.json({
      database: databaseManager.publicSetup(),
      ok: true,
      worker: {
        configured: runtimeManager.isConfigured(),
        hasToken: runtimeManager.hasToken(),
        source: runtimeManager.configSource,
        workerUrl: runtimeManager.getWorkerUrl(),
      },
      defaults: {
        experimentalMode,
        memoryMode: defaultMemoryMode,
        renderingStrategy: defaultRenderingStrategy,
        resourceSavingMode: defaultResourceSavingMode,
        runtimeMode: defaultRuntimeMode,
      },
    });
  }),
);

router.post(
  "/setup/configure",
  asyncHandler(async (req, res) => {
    const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as DatabaseSetupInput;
    const result = await databaseManager.configure(body);
    res.json(result);
  }),
);

router.get(
  "/setup/system-info",
  asyncHandler((_req, res) => {
    const cores = os.cpus().length;
    const memoryGB = Math.round(os.totalmem() / (1024 * 1024 * 1024));
    const recommendations = getRecommendedSettings(cores, memoryGB);

    res.json({
      cores,
      memoryGB,
      arch: os.arch(),
      ok: true,
      platform: os.platform(),
      ...recommendations,
    });
  }),
);

router.post(
  "/setup/settings",
  asyncHandler(async (req, res) => {
    const { experimentalMode, memoryMode, renderingStrategy, resourceSavingMode, runtimeMode } = (req.body ??
      {}) as Record<string, unknown>;

    if (settingsRepository) {
      if (resourceSavingMode) {
        await settingsRepository.set('default_resource_saving_mode', normalizeResourceSavingMode(resourceSavingMode));
      }

      if (renderingStrategy) {
        await settingsRepository.set('default_rendering_strategy', normalizeRenderingStrategy(renderingStrategy));
      }

      if (memoryMode !== undefined) {
        await settingsRepository.set('default_memory_mode', normalizeMemoryMode(memoryMode || 'off'));
      }

      if (runtimeMode) {
        const validModes = ['native_context', 'dedicated_process'];
        if (validModes.includes(String(runtimeMode))) {
          await settingsRepository.set('default_runtime_mode', String(runtimeMode));
        }
      }

      if (experimentalMode !== undefined) {
        const isExp = Boolean(experimentalMode);
        await settingsRepository.set('experimental_mode', isExp ? '1' : '0');
      }
    }

    res.json({ ok: true });
  }),
);

router.get(
  "/system/process-memory",
  asyncHandler(async (_req, res) => {
    const memoryUsage = process.memoryUsage();
    const eventLoopDelayMs = await measureEventLoopDelay();

    res.json({
      nodeVersion: process.version,
      ok: true,
      processRaw: memoryUsage,
      serverTime: new Date().toISOString(),
      uptime: Math.round(process.uptime()),
      process: {
        eventLoopDelayMs,
        arrayBuffers: toMB(memoryUsage.arrayBuffers),
        external: toMB(memoryUsage.external),
        heapTotal: toMB(memoryUsage.heapTotal),
        heapUsed: toMB(memoryUsage.heapUsed),
        rss: toMB(memoryUsage.rss),
      },
    });
  }),
);

export default router;
