import express from 'express';

import { asyncHandler } from '../../utils/http.js';
import { buildBotzvnConfigFromProfile } from '../../runtime/worker-runtime-client.js';
import { stripChromiumManagedFingerprintFields } from '../profiles/profiles.service.js';

import type { Request, RequestHandler, Response, Router } from 'express';
import type { WorkersRepository } from '../workers/workers.repository.js';
import type { ProfilesRepository } from '../profiles/profiles.repository.js';
import type { ProfileAccessContext } from '../profiles/profiles.interface.js';
import type { ResolvedWorkerEndpoint, WorkerRuntimeClient } from '../../runtime/worker-runtime-client.js';

export interface CreateRuntimeProxyRoutesOptions {
  authMiddleware?: RequestHandler | undefined;
  profilesRepository?: ProfilesRepository | undefined;
  runtimeManager: WorkerRuntimeClient;
  workersRepository?: WorkersRepository | undefined;
}


function readParam(req: Request, key: string): string {
  const params = (req.params ?? {}) as Record<string, string | undefined>;

  return typeof params[key] === 'string' ? params[key]! : '';
}


function readBody(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
}


function readHeader(req: Request, name: string): string {
  const getter = (req as unknown as { get?: (key: string) => string | undefined }).get;
  if (typeof getter === 'function') {
    const val = getter.call(req, name);
    if (typeof val === 'string' && val) return val;
  }
  const raw = (req.headers as Record<string, string | string[] | undefined> | undefined)?.[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? '';

  return typeof raw === 'string' ? raw : '';
}


function getPublicHost(req: Request): string {
  return readHeader(req, 'x-forwarded-host') || readHeader(req, 'host') || '';
}


function getPublicHttpScheme(req: Request): string {
  const proto = readHeader(req, 'x-forwarded-proto') || String((req as unknown as { protocol?: string }).protocol || '');
  return proto === 'https' ? 'https' : 'http';
}


function getPublicWsScheme(req: Request): 'ws' | 'wss' {
  return getPublicHttpScheme(req) === 'https' ? 'wss' : 'ws';
}


function buildProfileAccessContext(req: Request): ProfileAccessContext {
  const user = (req as unknown as { user?: { role?: string; source?: string; userId?: string } }).user;
  if (!user || user.source === 'local_bypass') {
    return {
      includeGuestProfiles: true,
      mode: 'guest',
      permissions: new Set(['profiles:access_all']),
      userId: null,
    };
  }

  const role = String(user.role || '').toLowerCase();
  const canAccessAll = role === 'owner' || role === 'admin';

  return {
    includeGuestProfiles: canAccessAll,
    mode: 'workspace',
    permissions: canAccessAll ? new Set(['profiles:access_all']) : new Set(),
    userId: typeof user.userId === 'string' ? user.userId : null,
  };
}


async function resolveTargetWorker(
  runtimeManager: WorkerRuntimeClient,
  workersRepository: WorkersRepository | undefined,
  options?: { contextId?: string | undefined; profileId?: string | undefined },
): Promise<ResolvedWorkerEndpoint | null> {
  const resolvedFromClient = await runtimeManager.resolveWorkerForStream({
    contextId: options?.contextId,
    profileId: options?.profileId,
  });

  if (resolvedFromClient?.url) return resolvedFromClient;

  if (workersRepository) {
    const fallback = await workersRepository.getDefaultWithSecret().catch(() => null);
    if (fallback?.url) {
      return { id: fallback.id, token: fallback.token, url: fallback.url };
    }
  }

  const staticUrl = runtimeManager.getWorkerUrl();
  if (staticUrl) {
    return { id: 'default', token: '', url: staticUrl };
  }

  return null;
}


async function forwardToWorker(
  res: Response,
  worker: ResolvedWorkerEndpoint,
  method: 'DELETE' | 'GET' | 'POST',
  pathname: string,
  body?: Record<string, unknown>,
  transform?: (payload: unknown) => unknown,
): Promise<void> {
  const baseUrl = worker.url.trim().replace(/\/+$/u, '');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (worker.token) headers.Authorization = `Bearer ${worker.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let upstream: globalThis.Response;
  try {
    upstream = await fetch(`${baseUrl}${pathname}`, {
      headers,
      method,
      signal: AbortSignal.timeout(30_000),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    res.status(503).json({
      error: {
        code: 'WORKER_UNREACHABLE',
        message: `Cannot reach browser worker: ${err instanceof Error ? err.message : String(err)}`,
      },
    });

    return;
  }

  const text = await upstream.text();
  try {
    const parsed = JSON.parse(text) as unknown;
    if (transform && upstream.ok) {
      res.status(upstream.status).json(transform(parsed));
      return;
    }
    res.status(upstream.status).json(parsed);
  } catch {
    res.status(upstream.status).json({ error: { code: 'WORKER_BAD_RESPONSE', message: text || 'Invalid worker response.' } });
  }
}


async function resolveLaunchContextForProfile(
  runtimeManager: WorkerRuntimeClient,
  profileId: string,
  workerId: string,
): Promise<Record<string, unknown> | null> {
  if (!runtimeManager._resolveTokenHook || !profileId) return null;
  const resolved = await runtimeManager._resolveTokenHook({ id: profileId, userDataDir: '' }, { workerId });
  if (!resolved || typeof resolved !== 'object') return null;

  return resolved as Record<string, unknown>;
}


async function attachProfileLaunchContext(
  req: Request,
  forwardBody: Record<string, unknown>,
  profileId: string,
  worker: ResolvedWorkerEndpoint,
  runtimeManager: WorkerRuntimeClient,
  profilesRepository: ProfilesRepository | undefined,
): Promise<void> {
  if (!profileId) return;

  const existingCtx =
    forwardBody.launchContext && typeof forwardBody.launchContext === 'object'
      ? { ...(forwardBody.launchContext as Record<string, unknown>) }
      : {};

  if (!existingCtx.botzvnToken && !existingCtx.launchGrant) {
    const resolved = await resolveLaunchContextForProfile(runtimeManager, profileId, worker.id);
    if (resolved) Object.assign(existingCtx, resolved);
  }

  if (!existingCtx.botzvnConfig && profilesRepository) {
    const accessContext = buildProfileAccessContext(req);
    const profile = await profilesRepository.get(accessContext, profileId).catch(() => null);
    if (profile) {
      const cfg = buildBotzvnConfigFromProfile(profile as unknown as Record<string, unknown> & { id: string });
      if (cfg) existingCtx.botzvnConfig = cfg;
    }
  }

  if (Object.keys(existingCtx).length > 0) {
    forwardBody.launchContext = existingCtx;
  }
}


async function fetchContextProfileId(worker: ResolvedWorkerEndpoint, contextId: string): Promise<string> {
  const baseUrl = worker.url.trim().replace(/\/+$/u, '');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (worker.token) headers.Authorization = `Bearer ${worker.token}`;

  try {
    const upstream = await fetch(`${baseUrl}/v1/runtime-contexts/${encodeURIComponent(contextId)}`, {
      headers,
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
    });

    if (!upstream.ok) return '';
    const data = (await upstream.json().catch(() => null)) as { profileId?: unknown } | null;

    return typeof data?.profileId === 'string' ? data.profileId.trim() : '';
  } catch {
    return '';
  }
}


function rewriteCdpWsUrl(req: Request, contextId: string, rawUrl: unknown): unknown {
  if (typeof rawUrl !== 'string' || !rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    return `${getPublicWsScheme(req)}://${getPublicHost(req)}/api/v1/runtime-contexts/${encodeURIComponent(contextId)}/cdp${parsed.pathname}`;
  } catch {
    return rawUrl;
  }
}


/**
 * Pure control-plane HTTP proxy forwarding `/api/v1/runtime-*` requests to the
 * resolved `browser-worker` node. Keeps Chromium/X11/CDP internals outside Core.
 * Mounts auth strictly on `/runtime-*` prefixes so unrelated routes are never intercepted.
 */
export function createRuntimeProxyRoutes(options: CreateRuntimeProxyRoutesOptions): Router {
  const { authMiddleware, profilesRepository, runtimeManager, workersRepository } = options;
  const router = express.Router();

  const requireWorker = async (
    res: Response,
    target?: { contextId?: string | undefined; profileId?: string | undefined },
  ): Promise<ResolvedWorkerEndpoint | null> => {
    const worker = await resolveTargetWorker(runtimeManager, workersRepository, target);
    if (!worker) {
      res.status(503).json({
        error: {
          code: 'WORKER_NOT_CONFIGURED',
          message: 'Browser worker is not configured. Open Workers in the sidebar to connect a worker.',
        },
      });

      return null;
    }

    return worker;
  };

  const poolRouter = express.Router();
  if (authMiddleware) poolRouter.use(authMiddleware);
  poolRouter.get(
    '/snapshot',
    asyncHandler(async (_req, res) => {
      const worker = await resolveTargetWorker(runtimeManager, workersRepository);
      if (!worker) {
        res.json({ enabled: false });
        return;
      }

      await forwardToWorker(res, worker, 'GET', '/v1/runtime-pool/snapshot');
    }),
  );

  const hostsRouter = express.Router();
  if (authMiddleware) hostsRouter.use(authMiddleware);
  hostsRouter.get(
    '/',
    asyncHandler(async (_req, res) => {
      const worker = await resolveTargetWorker(runtimeManager, workersRepository);
      if (!worker) {
        res.json([]);
        return;
      }

      await forwardToWorker(res, worker, 'GET', '/v1/runtime-hosts');
    }),
  );
  hostsRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const body = readBody(req);
      const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : '';
      const worker = await requireWorker(res, { profileId: profileId || undefined });
      if (!worker) return;

      const forwardBody: Record<string, unknown> = { ...body };
      await attachProfileLaunchContext(req, forwardBody, profileId, worker, runtimeManager, profilesRepository);

      await forwardToWorker(res, worker, 'POST', '/v1/runtime-hosts', forwardBody);
    }),
  );

  hostsRouter.get(
    '/:hostId',
    asyncHandler(async (req, res) => {
      const rawHostId = readParam(req, 'hostId');
      const worker = await requireWorker(res, { profileId: rawHostId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'GET', `/v1/runtime-hosts/${encodeURIComponent(rawHostId)}`);
    }),
  );

  hostsRouter.delete(
    '/:hostId',
    asyncHandler(async (req, res) => {
      const rawHostId = readParam(req, 'hostId');
      const worker = await requireWorker(res, { profileId: rawHostId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'DELETE', `/v1/runtime-hosts/${encodeURIComponent(rawHostId)}`);
    }),
  );

  hostsRouter.get(
    '/:hostId/contexts',
    asyncHandler(async (req, res) => {
      const rawHostId = readParam(req, 'hostId');
      const worker = await requireWorker(res, { profileId: rawHostId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'GET', `/v1/runtime-hosts/${encodeURIComponent(rawHostId)}/contexts`);
    }),
  );

  hostsRouter.post(
    '/:hostId/contexts',
    asyncHandler(async (req, res) => {
      const body = readBody(req);
      const rawHostId = readParam(req, 'hostId');
      const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : rawHostId;
      const worker = await requireWorker(res, { profileId });
      if (!worker) return;

      const forwardBody: Record<string, unknown> = { ...body };
      if (profilesRepository && profileId) {
        const accessContext = buildProfileAccessContext(req);
        const profile = await profilesRepository.get(accessContext, profileId).catch(() => null);
        if (profile) {
          const existingOverride =
            forwardBody.override && typeof forwardBody.override === 'object'
              ? { ...(forwardBody.override as Record<string, unknown>) }
              : {};

          const baseFp =
            profile.fingerprint && typeof profile.fingerprint === 'object'
              ? (stripChromiumManagedFingerprintFields(profile.fingerprint as Record<string, unknown>) as Record<
                  string,
                  unknown
                >)
              : null;

          if (baseFp && !existingOverride.fingerprint) {
            existingOverride.fingerprint = baseFp;
          } else if (baseFp && existingOverride.fingerprint && typeof existingOverride.fingerprint === 'object') {
            existingOverride.fingerprint = { ...baseFp, ...(existingOverride.fingerprint as Record<string, unknown>) };
          }

          if (!existingOverride.proxy && profile.proxy && typeof profile.proxy === 'object') {
            existingOverride.proxy = profile.proxy;
          }

          if (Object.keys(existingOverride).length > 0) {
            forwardBody.override = existingOverride;
          }
        }
      }

      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-hosts/${encodeURIComponent(rawHostId)}/contexts`,
        forwardBody,
        (payload) => {
          if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
            const id = (payload as Record<string, unknown>).id;
            if (typeof id === 'string' && id) runtimeManager.bindContextWorker(id, worker);
          }

          return payload;
        },
      );
    }),
  );

  const profilesRouter = express.Router();
  if (authMiddleware) profilesRouter.use(authMiddleware);
  profilesRouter.get(
    '/:profileId/contexts',
    asyncHandler(async (req, res) => {
      const profileId = readParam(req, 'profileId');
      const worker = await resolveTargetWorker(runtimeManager, workersRepository, { profileId });
      if (!worker) {
        res.json([]);
        return;
      }

      await forwardToWorker(
        res,
        worker,
        'GET',
        `/v1/runtime-profiles/${encodeURIComponent(profileId)}/contexts`,
        undefined,
        (payload) => {
          if (Array.isArray(payload)) {
            for (const entry of payload) {
              if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).id === 'string') {
                runtimeManager.bindContextWorker((entry as Record<string, unknown>).id as string, worker);
              }
            }
          }

          return payload;
        },
      );
    }),
  );

  const contextsRouter = express.Router();
  if (authMiddleware) contextsRouter.use(authMiddleware);

  contextsRouter.get(
    '/:contextId',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;

      await forwardToWorker(res, worker, 'GET', `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}`, undefined, (payload) => {
        runtimeManager.bindContextWorker(rawContextId, worker);
        return payload;
      });
    }),
  );

  contextsRouter.delete(
    '/:contextId',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      runtimeManager.unbindContextWorker(rawContextId);
      await forwardToWorker(res, worker, 'DELETE', `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}`);
    }),
  );

  contextsRouter.post(
    '/:contextId/interactive/open',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      const contextId = encodeURIComponent(rawContextId);

      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${contextId}/interactive/open`,
        readBody(req),
        (payload) => {
          runtimeManager.bindContextWorker(rawContextId, worker);
          if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
            const record = payload as Record<string, unknown>;
            const viewer =
              record.viewer && typeof record.viewer === 'object' ? (record.viewer as Record<string, unknown>) : null;

            if (viewer) {
              return {
                ...record,
                viewer: {
                  ...viewer,
                  wsPath: `/api/v1/runtime-contexts/${contextId}/vnc`,
                },
              };
            }
          }

          return payload;
        },
      );
    }),
  );

  contextsRouter.get(
    '/:contextId/cdp',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      const base = `/api/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/cdp`;
      const publicOrigin = `${getPublicHttpScheme(req)}://${getPublicHost(req)}`;
      res.json({
        cdpUrl: base,
        contextId: rawContextId,
        usage: `playwright.chromium.connectOverCDP('${publicOrigin}${base}')`,
        versionUrl: `${base}/json/version`,
      });
    }),
  );

  contextsRouter.get(
    '/:contextId/cdp/json/version',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'GET',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/cdp/json/version`,
        undefined,
        (payload) => {
          if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
            const record = payload as Record<string, unknown>;

            return {
              ...record,
              webSocketDebuggerUrl: rewriteCdpWsUrl(req, rawContextId, record.webSocketDebuggerUrl),
            };
          }

          return payload;
        },
      );
    }),
  );

  const handleCdpList = asyncHandler(async (req, res) => {
    const rawContextId = readParam(req, 'contextId');
    const worker = await requireWorker(res, { contextId: rawContextId });
    if (!worker) return;
    await forwardToWorker(
      res,
      worker,
      'GET',
      `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/cdp/json/list`,
      undefined,
      (payload) => {
        if (Array.isArray(payload)) {
          return payload.map((entry) =>
            entry && typeof entry === 'object'
              ? {
                  ...(entry as Record<string, unknown>),
                  webSocketDebuggerUrl: rewriteCdpWsUrl(
                    req,
                    rawContextId,
                    (entry as Record<string, unknown>).webSocketDebuggerUrl,
                  ),
                }
              : entry,
          );
        }

        return payload;
      },
    );
  });

  contextsRouter.get('/:contextId/cdp/json', handleCdpList);
  contextsRouter.get('/:contextId/cdp/json/list', handleCdpList);

  contextsRouter.get(
    '/:contextId/viewer-cursor',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'GET', `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/viewer-cursor`);
    }),
  );

  contextsRouter.post(
    '/:contextId/viewer-cursor',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/viewer-cursor`,
        readBody(req),
      );
    }),
  );

  contextsRouter.get(
    '/:contextId/metrics',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'GET', `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/metrics`);
    }),
  );

  contextsRouter.get(
    '/:contextId/targets',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'GET', `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/targets`);
    }),
  );

  contextsRouter.post(
    '/:contextId/targets/create',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/targets/create`,
        readBody(req),
      );
    }),
  );

  contextsRouter.post(
    '/:contextId/targets/:targetId/close',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const rawTargetId = readParam(req, 'targetId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/targets/${encodeURIComponent(rawTargetId)}/close`,
        readBody(req),
      );
    }),
  );

  contextsRouter.post(
    '/:contextId/targets/:targetId/claim',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const rawTargetId = readParam(req, 'targetId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/targets/${encodeURIComponent(rawTargetId)}/claim`,
        readBody(req),
      );
    }),
  );

  contextsRouter.post(
    '/:contextId/targets/:targetId/primary',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const rawTargetId = readParam(req, 'targetId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/targets/${encodeURIComponent(rawTargetId)}/primary`,
        readBody(req),
      );
    }),
  );

  contextsRouter.post(
    '/:contextId/viewer-target',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/viewer-target`,
        readBody(req),
      );
    }),
  );

  contextsRouter.get(
    '/:contextId/cookies',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(res, worker, 'GET', `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/cookies`);
    }),
  );

  contextsRouter.post(
    '/:contextId/cookies',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/runtime-contexts/${encodeURIComponent(rawContextId)}/cookies`,
        readBody(req),
      );
    }),
  );

  contextsRouter.post(
    '/:contextId/input/mirror',
    asyncHandler(async (req, res) => {
      const rawContextId = readParam(req, 'contextId');
      const worker = await requireWorker(res, { contextId: rawContextId });
      if (!worker) return;
      await forwardToWorker(
        res,
        worker,
        'POST',
        `/v1/profiles/${encodeURIComponent(rawContextId)}/input/mirror`,
        readBody(req),
      );
    }),
  );

  for (const action of ['start', 'stop', 'drain', 'rotate', 'clear-origin-data'] as const) {
    contextsRouter.post(
      `/:contextId/${action}`,
      asyncHandler(async (req, res) => {
        const rawContextId = readParam(req, 'contextId');
        const worker = await requireWorker(res, { contextId: rawContextId });
        if (!worker) return;
        const contextId = encodeURIComponent(rawContextId);
        const forwardBody: Record<string, unknown> = { ...readBody(req) };

        if (action === 'start' || action === 'rotate') {
          const explicitProfileId = typeof forwardBody.profileId === 'string' ? forwardBody.profileId.trim() : '';
          const profileId = explicitProfileId || (await fetchContextProfileId(worker, rawContextId));
          await attachProfileLaunchContext(req, forwardBody, profileId, worker, runtimeManager, profilesRepository);
        }

        await forwardToWorker(res, worker, 'POST', `/v1/runtime-contexts/${contextId}/${action}`, forwardBody);
      }),
    );
  }

  router.use('/runtime-pool', poolRouter);
  router.use('/runtime-hosts', hostsRouter);
  router.use('/runtime-profiles', profilesRouter);
  router.use('/runtime-contexts', contextsRouter);

  return router;
}
