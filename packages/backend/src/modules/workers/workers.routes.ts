import express from 'express';

import { asyncHandler } from '../../utils/http.js';
import { toPublicWorker } from './workers.repository.js';
import { probeBrowserWorker, validateWorkerUrl } from './workers.service.js';

import type { SidecarHost } from '../sidecar/sidecar-host.js';
import type { Request, RequestHandler, Router } from 'express';
import type { WorkerPoolPolicy } from './workers.interface.js';
import type { WorkersRepository } from './workers.repository.js';
import type { WorkerRuntimeClient } from '../../runtime/worker-runtime-client.js';

export interface CreateWorkerRoutesOptions {
  authMiddleware?: RequestHandler | undefined;
  resolvePolicy?: (() => Promise<WorkerPoolPolicy>) | undefined;
  runtimeManager: WorkerRuntimeClient;
  sidecarHost?: SidecarHost | undefined;
  workersRepository: WorkersRepository;
}


function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  if (!remoteAddress) return false;

  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
}


function hasValidInternalModuleToken(req: Request, sidecarHost?: SidecarHost): boolean {
  if (!sidecarHost) return false;
  const socket = req.socket as { remoteAddress?: string } | undefined;
  if (!isLoopbackAddress(socket?.remoteAddress)) return false;

  const headers = (req.headers ?? {}) as Record<string, string | string[] | undefined>;
  const raw = headers['x-botzvn-module-token'];
  const token = typeof raw === 'string' ? raw.trim() : '';

  return Boolean(token && sidecarHost.verifyModuleToken(token));
}


function readParamId(req: Request): string {
  const params = (req.params ?? {}) as Record<string, string | undefined>;

  return typeof params.id === 'string' ? params.id : '';
}


function readLabels(raw: unknown): Record<string, boolean | number | string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, boolean | number | string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    }
  }

  return out;
}


async function syncRuntimeDefault(
  workersRepository: WorkersRepository,
  runtimeManager: WorkerRuntimeClient,
): Promise<void> {
  const defaultWorker = await workersRepository.getDefaultWithSecret();
  if (defaultWorker) {
    runtimeManager.configure({
      source: defaultWorker.source === 'env' ? 'env' : 'settings',
      token: defaultWorker.token,
      workerUrl: defaultWorker.url,
    });

    await runtimeManager.reconcile();
  } else {
    runtimeManager.configure({ source: 'none', token: '', workerUrl: '' });
    await runtimeManager.cleanupAll();
  }
}


export function createWorkerRoutes(options: CreateWorkerRoutesOptions): Router {
  const { authMiddleware, resolvePolicy, runtimeManager, sidecarHost, workersRepository } = options;
  const router = express.Router();

  const getEffectivePolicy = async (): Promise<WorkerPoolPolicy> => {
    if (!resolvePolicy) {
      return { maxWorkers: 1, poolActive: false };
    }

    try {
      const policy = await resolvePolicy();

      return {
        maxWorkers: Math.max(1, Math.trunc(policy.maxWorkers || 1)),
        poolActive: Boolean(policy.poolActive),
      };
    } catch {
      return { maxWorkers: 1, poolActive: false };
    }
  };

  // Loopback-only sidecar internal endpoints (must never be exposed to user JWTs).
  router.get(
    '/workers/internal/list',
    asyncHandler(async (req, res) => {
      if (!hasValidInternalModuleToken(req, sidecarHost)) {
        res.status(403).json({ error: { code: 'FORBIDDEN_INTERNAL_ROUTE', message: 'Internal access denied.' } });
        return;
      }

      const workers = await workersRepository.listWithSecrets();
      res.json({ workers });
    }),
  );

  router.post(
    '/workers/internal/register',
    asyncHandler(async (req, res) => {
      if (!hasValidInternalModuleToken(req, sidecarHost)) {
        res.status(403).json({ error: { code: 'FORBIDDEN_INTERNAL_ROUTE', message: 'Internal access denied.' } });
        return;
      }

      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
      const rawUrl = typeof body.url === 'string' ? body.url : '';
      const check = validateWorkerUrl(rawUrl);
      if (!check.ok) {
        res.status(400).json({ error: { code: 'INVALID_WORKER_URL', message: check.error } });
        return;
      }

      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined;
      const existing = id ? await workersRepository.getWithSecret(id) : null;
      if (!existing) {
        const policy = await getEffectivePolicy();
        const currentCount = await workersRepository.count();
        if (currentCount >= policy.maxWorkers) {
          res.status(403).json({
            error: {
              code: 'WORKER_LIMIT_REACHED',
              message: `Worker limit reached (${currentCount}/${policy.maxWorkers}). Upgrade to add more workers.`,
            },
          });

          return;
        }
      }

      const saved = await workersRepository.upsert({
        id,
        isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
        labels: readLabels(body.labels),
        maxSessions: typeof body.maxSessions === 'number' && Number.isFinite(body.maxSessions) ? body.maxSessions : 5,
        name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : id || 'Joined Worker',
        source: 'join',
        token: typeof body.token === 'string' ? body.token.trim() : undefined,
        url: check.url,
      });

      await syncRuntimeDefault(workersRepository, runtimeManager);

      res.status(existing ? 200 : 201).json({ worker: toPublicWorker(saved) });
    }),
  );

  // User-facing CRUD routes protected by session middleware.
  const publicRouter = express.Router();
  if (authMiddleware) {
    publicRouter.use(authMiddleware);
  }

  publicRouter.get(
    '/',
    asyncHandler(async (_req, res) => {
      const [workers, policy] = await Promise.all([workersRepository.listPublic(), getEffectivePolicy()]);

      res.json({
        canAddMore: workers.length < policy.maxWorkers,
        maxWorkers: policy.maxWorkers,
        poolActive: policy.poolActive,
        workers,
      });
    }),
  );

  publicRouter.post(
    '/test',
    asyncHandler(async (req, res) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
      const rawUrl = typeof body.workerUrl === 'string' ? body.workerUrl : typeof body.url === 'string' ? body.url : '';

      const rawToken =
        typeof body.workerToken === 'string'
          ? body.workerToken
          : typeof body.token === 'string'
            ? body.token
            : '';

      const result = await probeBrowserWorker(rawUrl, rawToken);
      res.json(result);
    }),
  );

  publicRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
      const rawUrl = typeof body.url === 'string' ? body.url : typeof body.workerUrl === 'string' ? body.workerUrl : '';
      const check = validateWorkerUrl(rawUrl);
      if (!check.ok) {
        res.status(400).json({ error: { code: 'INVALID_WORKER_URL', message: check.error } });
        return;
      }

      const policy = await getEffectivePolicy();
      const currentCount = await workersRepository.count();
      if (currentCount >= policy.maxWorkers) {
        res.status(403).json({
          error: {
            code: 'WORKER_LIMIT_REACHED',
            message: `Worker limit reached (${currentCount}/${policy.maxWorkers}). Upgrade to add more workers.`,
          },
        });

        return;
      }

      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Browser Worker';

      const rawToken =
        typeof body.token === 'string'
          ? body.token
          : typeof body.workerToken === 'string'
            ? body.workerToken
            : undefined;

      const maxSessions =
        typeof body.maxSessions === 'number' && Number.isFinite(body.maxSessions) ? body.maxSessions : 5;

      const created = await workersRepository.create({
        isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
        labels: readLabels(body.labels),
        maxSessions,
        name,
        source: 'ui',
        token: rawToken,
        url: check.url,
      });

      await syncRuntimeDefault(workersRepository, runtimeManager);

      res.status(201).json({ worker: toPublicWorker(created) });
    }),
  );

  publicRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;
      const rawUrl = typeof body.url === 'string' ? body.url : typeof body.workerUrl === 'string' ? body.workerUrl : undefined;

      let validatedUrl: string | undefined;
      if (rawUrl !== undefined) {
        const check = validateWorkerUrl(rawUrl);
        if (!check.ok) {
          res.status(400).json({ error: { code: 'INVALID_WORKER_URL', message: check.error } });
          return;
        }
        validatedUrl = check.url;
      }

      const rawToken =
        typeof body.token === 'string'
          ? body.token
          : typeof body.workerToken === 'string'
            ? body.workerToken
            : undefined;

      const workerId = readParamId(req);
      const updated = await workersRepository.update(workerId, {
        clearToken: body.clearToken === true,
        isDefault: typeof body.isDefault === 'boolean' ? body.isDefault : undefined,
        labels: readLabels(body.labels),
        maxSessions:
          typeof body.maxSessions === 'number' && Number.isFinite(body.maxSessions) ? body.maxSessions : undefined,
        name: typeof body.name === 'string' ? body.name : undefined,
        source: 'ui',
        token: rawToken,
        url: validatedUrl,
      });

      if (!updated) {
        res.status(404).json({ error: { code: 'WORKER_NOT_FOUND', message: 'Worker not found.' } });
        return;
      }

      await syncRuntimeDefault(workersRepository, runtimeManager);

      res.json({ worker: toPublicWorker(updated) });
    }),
  );

  publicRouter.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const workerId = readParamId(req);
      const deleted = await workersRepository.delete(workerId);
      if (!deleted) {
        res.status(404).json({ error: { code: 'WORKER_NOT_FOUND', message: 'Worker not found.' } });
        return;
      }

      await syncRuntimeDefault(workersRepository, runtimeManager);

      res.json({ deleted: true, id: workerId });
    }),
  );

  publicRouter.post(
    '/:id/test',
    asyncHandler(async (req, res) => {
      const worker = await workersRepository.getWithSecret(readParamId(req));
      if (!worker) {
        res.status(404).json({ error: { code: 'WORKER_NOT_FOUND', message: 'Worker not found.' } });
        return;
      }

      const body = (typeof req.body === 'object' && req.body !== null ? req.body : {}) as Record<string, unknown>;

      const overrideUrl =
        typeof body.url === 'string' && body.url.trim()
          ? body.url.trim()
          : typeof body.workerUrl === 'string' && body.workerUrl.trim()
            ? body.workerUrl.trim()
            : worker.url;

      const overrideToken =
        typeof body.token === 'string' && body.token.trim()
          ? body.token.trim()
          : typeof body.workerToken === 'string' && body.workerToken.trim()
            ? body.workerToken.trim()
            : worker.token;

      const result = await probeBrowserWorker(overrideUrl, overrideToken);
      res.json(result);
    }),
  );

  router.use('/workers', publicRouter);

  return router;
}
