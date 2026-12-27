import { Router } from 'express';
import { promises as fs } from 'node:fs';

import { config } from '../../config.js';
import { ForbiddenError } from '../../errors.js';
import { hasPermission } from '../../common/permissions.js';
import { logger as getLogger } from '../../utils/logger.js';
import { asyncHandler as baseAsyncHandler } from '../../utils/http.js';
import { parseProfileInput, presentProfile } from './profiles.contract.js';
import { configApiService, profilesRepository as defaultProfilesRepository } from '../../context.js';
import { runtimeManager as defaultRuntimeManager, logProfileActivity, resolveSessionContext } from '../../context.js';

import type { ProfilesRepository } from './profiles.repository.js';
import type { ProfileData, ProfileRecord } from './profiles.interface.js';
import type { ProfileRuntimeManager } from '../../runtime/profile-runtime-manager.js';

const logger = getLogger('core');

const WEBGL_PLATFORMS: ReadonlySet<string> = new Set(['windows', 'macos', 'linux']);

type DynamicRecord = Record<string, unknown>;
type HandlerResult = void | ProfileResponse | Promise<void | ProfileResponse>;
type NextFunction = (error?: unknown) => void;

interface ProfileRequest {
  body: DynamicRecord;
  headers: DynamicRecord;
  params: Record<string, string> & { id: string };
  profileAccessContext?: AccessContext;
  profileLaunchContext?: DynamicRecord;
  protocol: string;
  query: DynamicRecord;
  get(name: string): string | undefined;
}

interface ProfileResponse {
  json(body: unknown): ProfileResponse;
  status(code: number): ProfileResponse;
}

interface AccessContext {
  includeGuestProfiles: boolean;
  maxProfiles: number;
  mode: string;
  permissions: Set<string>;
  userId: string | null;
}

type RuntimeManagerLike = ProfileRuntimeManager;

interface ProfileRouteDependencies {
  profilesRepository?: unknown;
  runtimeManager?: RuntimeManagerLike;
}


const asyncHandler = (handler: (req: ProfileRequest, res: ProfileResponse, next: NextFunction) => HandlerResult) =>
  baseAsyncHandler<ProfileRequest, ProfileResponse>(handler);


function getPublicHost(req: ProfileRequest): string {
  return req.get('x-forwarded-host') || req.get('host') || '';
}


function getErrorProperty(error: unknown, property: string): unknown {
  return error && typeof error === 'object' ? (error as DynamicRecord)[property] : undefined;
}


function asRecord(value: unknown, message: string): DynamicRecord {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as DynamicRecord;
  throw new Error(message);
}


function asRecordArray(value: unknown, message: string): DynamicRecord[] {
  if (Array.isArray(value) && value.every((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))) {
    return value as DynamicRecord[];
  }

  throw new Error(message);
}


function readString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

type RuntimeStartContext = Exclude<NonNullable<Parameters<ProfileRuntimeManager['start']>[1]>['context'], undefined>;


function readRuntimeContext(value: unknown): RuntimeStartContext {
  return value === null || value === undefined ? null : (value as RuntimeStartContext);
}


function getPublicScheme(req: ProfileRequest): 'ws' | 'wss' {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  return proto === 'https' ? 'wss' : 'ws';
}


function getPublicHttpScheme(req: ProfileRequest): 'http' | 'https' {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  return proto === 'https' ? 'https' : 'http';
}


async function fetchCdpJson(runtimeManager: RuntimeManagerLike, profileId: string, path: string): Promise<unknown> {
  const runtime = runtimeManager.get(profileId);
  if (!runtime) {
    const error = Object.assign(new Error('Profile is not running'), { statusCode: 404 });
    throw error;
  }

  const res = await fetch(`http://127.0.0.1:${runtime.cdpPort}${path}`);
  if (!res.ok) throw new Error(`CDP returned HTTP ${res.status}`);

  return res.json();
}


function getAccessContext(req: ProfileRequest): AccessContext {
  const sessionCtx = resolveSessionContext(req);

  return {
    includeGuestProfiles: req.profileAccessContext?.includeGuestProfiles === true,
    maxProfiles: Number(sessionCtx.limits.maxProfiles),
    mode: req.profileAccessContext?.mode || 'guest',
    permissions: req.profileAccessContext?.permissions || new Set(),
    userId: req.profileAccessContext?.userId || null,
  };
}


function getLaunchContext(req: ProfileRequest): DynamicRecord {
  if (req.profileLaunchContext) return req.profileLaunchContext;

  const accessContext = getAccessContext(req);

  return {
    channel: 'rest',
    mode: accessContext.mode === 'guest' ? 'guest' : 'authenticated',
    userId: accessContext.userId,
  };
}


function enforcePermission(req: ProfileRequest, permission: string): void {
  const ctx = getAccessContext(req);
  if (ctx.mode === 'guest') return;
  if (hasPermission(ctx.permissions, permission)) return;

  throw new ForbiddenError(`Missing permission: ${permission}`);
}


export function createProfileRoutes({
  profilesRepository: configuredProfilesRepository,
  runtimeManager = defaultRuntimeManager,
}: ProfileRouteDependencies = {}): ReturnType<typeof Router> {
  const router = Router();
  const profilesRepository = (configuredProfilesRepository ?? defaultProfilesRepository) as ProfilesRepository;
  const getProfilesRepository = () => profilesRepository;

  const withMountedProfile = async <T>(
    req: ProfileRequest,
    profile: ProfileRecord,
    operation: () => Promise<T>,
  ): Promise<T> => {
    const wasRunning =
      typeof runtimeManager.hasActiveContexts === 'function'
        ? await runtimeManager.hasActiveContexts(profile.id)
        : Boolean(runtimeManager.get(profile.id));

    if (!wasRunning) {
      enforcePermission(req, 'browser:start');
      enforcePermission(req, 'browser:stop');

      await runtimeManager.start(profile, {
        context: readRuntimeContext(req.query.context ?? req.body?.context),
        launchContext: getLaunchContext(req),
      });
    }

    try {
      return await operation();
    } finally {
      if (!wasRunning) await runtimeManager.stop(profile.id);
    }
  };

  router.get('/:id/cdp', (req: ProfileRequest, res: ProfileResponse) => {
    const runtime = runtimeManager.get(req.params.id);
    if (!runtime) return res.status(404).json({ error: 'Profile is not running' });

    const cdpUrl = `/api/v1/profiles/${req.params.id}/cdp`;

    return res.json({
      // Keep cdpUrl and usage for existing consumers. connection is the
      // machine-readable contract for new clients and skills.
      cdpUrl,
      connection: {
        endpoint: cdpUrl,
        transport: 'cdp',
      },
      usage: `playwright.chromium.connectOverCDP('${getPublicHttpScheme(req)}://${getPublicHost(req)}/api/v1/profiles/${req.params.id}/cdp')`,
    });
  });

  router.get('/:id/cdp/json/version', async (req: ProfileRequest, res: ProfileResponse, next: NextFunction) => {
    try {
      const data = asRecord(
        await fetchCdpJson(runtimeManager, req.params.id ?? '', '/json/version'),
        'CDP version response must be an object',
      );

      const webSocketDebuggerUrl = readString(data.webSocketDebuggerUrl);
      if (!webSocketDebuggerUrl) throw new Error('CDP version response is missing webSocketDebuggerUrl');

      const wsUrl = new URL(webSocketDebuggerUrl);
      data.webSocketDebuggerUrl = `${getPublicScheme(req)}://${getPublicHost(req)}/api/v1/profiles/${req.params.id}/cdp${wsUrl.pathname}`;
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  const handleCdpList = async (req: ProfileRequest, res: ProfileResponse, next: NextFunction): Promise<void> => {
    try {
      const data = asRecordArray(
        await fetchCdpJson(runtimeManager, req.params.id ?? '', '/json/list'),
        'CDP target response must be an array',
      );

      const scheme = getPublicScheme(req);
      const host = getPublicHost(req);

      for (const entry of data) {
        if (!entry.webSocketDebuggerUrl) continue;
        const wsUrl = new URL(entry.webSocketDebuggerUrl);
        entry.webSocketDebuggerUrl = `${scheme}://${host}/api/v1/profiles/${req.params.id}/cdp${wsUrl.pathname}`;
      }

      res.json(data);
    } catch (error) {
      next(error);
    }
  };

  router.get('/:id/cdp/json', handleCdpList);
  router.get('/:id/cdp/json/list', handleCdpList);

  router.get(
    '/webgl-options',
    asyncHandler(async (req, res) => {
      const rawPlatform = readString(req.query.platform)?.trim().toLowerCase() ?? '';
      const platform = WEBGL_PLATFORMS.has(rawPlatform) ? rawPlatform : 'windows';
      const all = req.query.all === 'true';
      // X-API-Key authenticates /open-api and is not a browser entitlement token.
      let launchEntitlement: unknown = null;

      let token: string | null =
        req.profileLaunchContext?.mode === 'external_api'
          ? null
          : readString(req.headers['x-api-key']) || readString(req.query.apiKey) || null;

      if (!token && runtimeManager && typeof runtimeManager._resolveTokenHook === 'function') {
        launchEntitlement = await runtimeManager._resolveTokenHook({ id: '', userDataDir: '' }, getLaunchContext(req));

        token =
          launchEntitlement && typeof launchEntitlement === 'object'
            ? readString((launchEntitlement as DynamicRecord).token) || null
            : readString(launchEntitlement) || null;
      }

      if (!token) {
        token = config.apiKey ?? null;
      }

      try {
        const data = await configApiService.fetchOption('webgl-options', { platform, all }, token);
        return res.json(data);
      } catch (error) {
        logger.error('Failed to fetch WebGL options from worker:', error);

        return res.status(502).json({
          error: 'Failed to fetch options from WebGL service',
          lockedCount: 0,
          tier: 'free',
          totalCount: 0,
          options: [],
        });
      }
    }),
  );

  router.get(
    '/config-options',
    asyncHandler(async (req, res) => {
      const type = readString(req.query.type) || 'blocked-urls';
      let launchEntitlement: unknown = null;

      let token: string | null =
        req.profileLaunchContext?.mode === 'external_api'
          ? null
          : readString(req.headers['x-api-key']) || readString(req.query.apiKey) || null;

      if (!token && runtimeManager && typeof runtimeManager._resolveTokenHook === 'function') {
        launchEntitlement = await runtimeManager._resolveTokenHook({ id: '', userDataDir: '' }, getLaunchContext(req));

        token =
          launchEntitlement && typeof launchEntitlement === 'object'
            ? readString((launchEntitlement as DynamicRecord).token) || null
            : readString(launchEntitlement) || null;
      }

      if (!token) {
        token = config.apiKey ?? null;
      }

      const allowedTypes = ['blocked-urls', 'webgl-options'];
      if (!allowedTypes.includes(type)) {
        return res.status(400).json({ error: `Unsupported config type: ${type}` });
      }

      try {
        const data = await configApiService.fetchOption(type, {}, token);
        return res.json(data);
      } catch (error) {
        logger.error(`Failed to fetch config-options (type=${type}) from config-api:`, error);

        return res.status(502).json({
          error: 'Failed to fetch options from config service',
        });
      }
    }),
  );

  function enrichProfile(profile: ProfileData): DynamicRecord {
    return presentProfile(
      profile,
      profile.id ? runtimeManager.publicRuntime(runtimeManager.get(profile.id)) : undefined,
    );
  }

  function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;

    return Math.min(max, Math.max(min, Math.trunc(parsed)));
  }

  function applyCreatePolicy(input: DynamicRecord, accessContext: AccessContext): void {
    const hasResourceSaving =
      accessContext.mode === 'guest' || hasPermission(accessContext.permissions, 'profiles:resource_saving');
    if (hasResourceSaving || !input) return;

    input.resourceSavingMode = 'light';
    input.renderingMode = 'inherit';
    input.renderingStrategy = 'adaptive';
    input.memoryMode = 'off';
    input.runtimeScaleMode = 'off';
    input.runtimeScale = 0.5;
    input.startupArgs = [];
  }

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const limit = clampNumber(req.query.limit, 1, 500, 100);
      const page = clampNumber(req.query.page, 1, 100000, 1);
      const offset = (page - 1) * limit;
      const accessContext = getAccessContext(req);

      const filters = {
        limit,
        offset,
        groupId: req.query.groupId,
        search: req.query.search,
        status: req.query.status,
      };

      enforcePermission(req, 'profiles:view');

      const [profiles, total] = await Promise.all([
        getProfilesRepository().list(accessContext, filters),
        getProfilesRepository().count(accessContext, filters),
      ]);

      res.json({
        data: profiles.map((profile: ProfileData) => enrichProfile(profile)),
        success: true,
        pagination: { total, page, limit },
      });
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:create');

      const input = parseProfileInput(req.body || {});
      applyCreatePolicy(input, accessContext);

      const profile = await getProfilesRepository().create(accessContext, input);
      if (!profile) throw new Error('Profile creation did not return the created profile');

      await logProfileActivity({
        req,
        action: 'profile:create',
        profileId: profile.id,
        profileName: profile.name,
      });

      res.status(201).json(enrichProfile(profile));
    }),
  );

  router.post(
    '/create-and-start',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:create');
      enforcePermission(req, 'browser:start');

      const context = req.query.context || req.body?.context || null;
      const input = parseProfileInput(req.body || {});
      applyCreatePolicy(input, accessContext);

      const profile = await getProfilesRepository().create(accessContext, input);
      if (!profile) throw new Error('Profile creation did not return the created profile');

      try {
        const runtime = await runtimeManager.start(profile, {
          context: readRuntimeContext(context),
          launchContext: getLaunchContext(req),
        });

        await getProfilesRepository().updateStatus(accessContext, profile.id, 'running');

        await logProfileActivity({
          req,
          action: 'profile:create_and_start',
          profileId: profile.id,
          profileName: profile.name,
        });

        return res.status(201).json(presentProfile(profile, runtime));
      } catch (error) {
        await getProfilesRepository()
          .delete(accessContext, profile.id)
          .catch(() => {});

        throw error;
      }
    }),
  );

  router.get(
    '/tags',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:view');
      res.json(await getProfilesRepository().tags(accessContext));
    }),
  );

  router.get(
    '/trash',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:view');

      const hasExplicitLimit = req.query.limit !== undefined;
      const limit = hasExplicitLimit ? clampNumber(req.query.limit, 1, 500, 100) : undefined;
      const page = clampNumber(req.query.page, 1, 100000, 1);
      const offset = limit !== undefined ? (page - 1) * limit : undefined;

      const profiles = await getProfilesRepository().listTrash(accessContext, {
        limit,
        offset,
        search: req.query.search,
      });

      res.json({ total: profiles.length, success: true, data: profiles.map(enrichProfile) });
    }),
  );

  router.post(
    '/status',
    asyncHandler(async (req, res) => {
      const { ids } = req.body || {};
      if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) {
        return res.status(400).json({ error: 'ids must be an array' });
      }

      const uniqueIds = [...new Set(ids)];
      if (uniqueIds.length === 0) return res.json({});

      const accessContext = getAccessContext(req);

      const query = getProfilesRepository()
        .db('profiles')
        .select('id')
        .whereIn('id', uniqueIds)
        .andWhere({ is_deleted: 0 });

      if (accessContext.mode === 'guest') {
        query.andWhere({ profile_scope: 'guest' });
      } else {
        query.andWhere((builder) => {
          const applyWorkspaceFilter = (workspaceBuilder: typeof builder): void => {
            workspaceBuilder.where({ profile_scope: 'workspace' });
            const hasAccessAll = hasPermission(accessContext.permissions, 'profiles:access_all');
            if (!hasAccessAll && accessContext.userId) {
              workspaceBuilder.andWhere({ owner_user_id: accessContext.userId });
            }
          };

          if (accessContext.includeGuestProfiles === true) {
            builder.where({ profile_scope: 'guest' }).orWhere(applyWorkspaceFilter);
          } else {
            applyWorkspaceFilter(builder);
          }
        });
      }

      const profiles = await query;
      const existingIds = new Set(profiles.map((profile: DynamicRecord) => String(profile.id)));
      const results: DynamicRecord = {};

      for (const id of ids) {
        if (!existingIds.has(id)) {
          results[id] = { status: 'stopped' };
          continue;
        }
        results[id] = runtimeManager.publicRuntime(runtimeManager.get(id));
      }

      return res.json(results);
    }),
  );

  router.post(
    '/:id/restore',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:create');

      const profile = await getProfilesRepository().get(accessContext, req.params.id, {
        includeDeleted: true,
      });

      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      const restored = await getProfilesRepository().restore(accessContext, req.params.id);
      if (!restored) return res.status(404).json({ error: 'Profile not found' });

      await logProfileActivity({
        req,
        action: 'profile:restore',
        profileId: req.params.id,
        profileName: profile.name,
      });

      return res.json({ ok: true });
    }),
  );

  router.delete(
    '/:id/force',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:delete');

      const profile = await getProfilesRepository().get(accessContext, req.params.id, {
        includeDeleted: true,
      });

      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      if (runtimeManager.get(req.params.id)) await runtimeManager.stop(req.params.id);

      const deleted = await getProfilesRepository().forceDelete(accessContext, req.params.id);
      if (!deleted) return res.status(404).json({ error: 'Profile not found' });

      if (profile.userDataDir) {
        await fs.rm(profile.userDataDir, { recursive: true, force: true }).catch(() => {});
      }

      await logProfileActivity({
        req,
        action: 'profile:force_delete',
        profileId: req.params.id,
        profileName: profile.name,
      });

      return res.json({ ok: true });
    }),
  );

  router.get(
    '/:id/cookies',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:update');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      const cookies = await withMountedProfile(req, profile, () => runtimeManager.getProfileCookies(req.params.id));

      await logProfileActivity({
        req,
        action: 'profile:get_cookies',
        profileId: profile.id,
        profileName: profile.name,
      });

      return res.json({ cookies });
    }),
  );

  router.put(
    '/:id/cookies',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:update');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      if (!Array.isArray(req.body?.cookies)) {
        return res.status(400).json({ error: 'Cookies must be an array' });
      }

      const cookies = req.body.cookies as DynamicRecord[];

      const result = await withMountedProfile(req, profile, () =>
        runtimeManager.setProfileCookies(req.params.id, cookies),
      );

      await logProfileActivity({
        req,
        action: 'profile:set_cookies',
        profileId: profile.id,
        profileName: profile.name,
      });

      return res.json({ ok: true, count: result.count, requestedCount: result.requestedCount });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:view');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      return res.json(enrichProfile(profile));
    }),
  );

  router.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:update');

      const hasResourceSaving =
        accessContext.mode === 'guest' || hasPermission(accessContext.permissions, 'profiles:resource_saving');
      const input = parseProfileInput(req.body || {});

      if (!hasResourceSaving) {
        delete input.resourceSavingMode;
        delete input.renderingMode;
        delete input.renderingStrategy;
        delete input.memoryMode;
        delete input.runtimeScaleMode;
        delete input.runtimeScale;
        delete input.startupArgs;
      }

      const profile = await getProfilesRepository().update(accessContext, req.params.id, input);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      await logProfileActivity({
        req,
        action: 'profile:update',
        profileId: profile.id,
        profileName: profile.name,
      });

      return res.json(enrichProfile(profile));
    }),
  );

  router.post(
    '/:id/clear-data',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:update');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      const hasActiveContexts =
        typeof runtimeManager.hasActiveContexts === 'function'
          ? await runtimeManager.hasActiveContexts(req.params.id)
          : Boolean(runtimeManager.get(req.params.id));

      if (hasActiveContexts) {
        return res.status(400).json({ error: 'Cannot clear data while profile is running' });
      }

      if (profile.userDataDir) {
        await fs.rm(profile.userDataDir, { recursive: true, force: true }).catch(() => {});
      }

      await getProfilesRepository().db('profiles').where({ id: req.params.id }).update({
        updated_at: new Date().toISOString(),
      });

      await logProfileActivity({
        req,
        action: 'profile:clear_data',
        profileId: req.params.id,
        profileName: profile.name,
      });

      return res.json({ ok: true });
    }),
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:delete');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      if (runtimeManager.get(req.params.id)) await runtimeManager.stop(req.params.id);

      const deleted = await getProfilesRepository().delete(accessContext, req.params.id);
      if (!deleted) return res.status(404).json({ error: 'Profile not found' });

      await logProfileActivity({
        req,
        action: 'profile:delete',
        profileId: req.params.id,
        profileName: profile.name,
      });

      return res.json({ ok: true });
    }),
  );

  router.post(
    '/:id/start',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'browser:start');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      /*
       * Note: The maxProfiles limit check has been intentionally removed from the backend.
       * Profile running limits are now enforced at the C++ level via tokens.
       */

      const context = req.query.context || req.body?.context || null;

      const runtime = await runtimeManager.start(profile, {
        context: readRuntimeContext(context),
        launchContext: getLaunchContext(req),
      });

      await getProfilesRepository().updateStatus(accessContext, req.params.id, 'running');

      await logProfileActivity({
        req,
        action: 'profile:start',
        profileId: profile.id,
        profileName: profile.name,
      });

      return res.json(runtime);
    }),
  );

  router.post(
    '/:id/stop',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'browser:stop');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      let result;
      try {
        result = await runtimeManager.stop(req.params.id);
      } catch (err) {
        // Idempotent stop: if the runtime was already cleaned up (stale-state eviction,
        // crash recovery, etc.) treat it as a successful stop so the DB and UI
        // always reflect the correct stopped state.
        if (getErrorProperty(err, 'code') !== 'PROFILE_NOT_RUNNING') throw err;

        if (
          runtimeManager &&
          runtimeManager._contextManager &&
          typeof runtimeManager._contextManager.stopAllByProfile === 'function'
        ) {
          await runtimeManager._contextManager.stopAllByProfile(req.params.id, 'profile_stop').catch(() => {});
        }
        result = { ok: true };
      }

      await getProfilesRepository().updateStatus(accessContext, req.params.id, 'stopped');

      await logProfileActivity({
        req,
        action: 'profile:stop',
        profileId: profile.id,
        profileName: profile.name,
      });

      return res.json(result);
    }),
  );

  router.get(
    '/:id/status',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:view');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      return res.json(runtimeManager.publicRuntime(runtimeManager.get(req.params.id)));
    }),
  );

  router.post(
    '/:id/view/start',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'browser:start');

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      const requestedContextId =
        readString(req.body?.contextId ?? req.body?.context_id ?? req.query.contextId ?? req.query.context_id)?.trim() ||
        null;

      try {
        const viewer = await runtimeManager.startViewer(req.params.id, requestedContextId);
        await runtimeManager.promoteLaunchOriginToUser?.(req.params.id);

        const runtimeContextId =
          readString((viewer as DynamicRecord)?.runtimeContextId) ||
          runtimeManager.get(req.params.id)?.contextId ||
          null;

        const wsPath =
          readString((viewer as DynamicRecord)?.wsPath) ||
          `/api/v1/profiles/${req.params.id}/vnc`;

        return res.json({ ...viewer, runtimeContextId, wsPath });
      } catch (err) {
        if (getErrorProperty(err, 'code') === 'PROFILE_NOT_RUNNING' || getErrorProperty(err, 'status') === 404) {
          try {
            // Auto-start profile if it is not currently running
            await runtimeManager.start(profile, {
              ...(requestedContextId ? { contextId: requestedContextId } : {}),
              context: readRuntimeContext(req.query.context ?? req.body?.context),
              launchContext: getLaunchContext(req),
            });

            await getProfilesRepository().updateStatus(accessContext, req.params.id, 'running');

            await logProfileActivity({
              req,
              action: 'profile:start',
              profileId: profile.id,
              profileName: profile.name,
            });
          } catch (startErr) {
            // Handle concurrent start race condition
            if (
              getErrorProperty(startErr, 'code') !== 'PROFILE_ALREADY_RUNNING' &&
              getErrorProperty(startErr, 'status') !== 409
            ) {
              throw startErr;
            }
          }

          // Retry starting viewer now that profile is running
          const viewer = await runtimeManager.startViewer(req.params.id, requestedContextId);

          const runtimeContextId =
            readString((viewer as DynamicRecord)?.runtimeContextId) ||
            runtimeManager.get(req.params.id)?.contextId ||
            null;

          const wsPath =
            readString((viewer as DynamicRecord)?.wsPath) ||
            `/api/v1/profiles/${req.params.id}/vnc`;

          return res.json({ ...viewer, runtimeContextId, wsPath });
        }

        throw err;
      }
    }),
  );

  router.post(
    '/:id/view/stop',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'browser:stop');

      const profileExists = await getProfilesRepository().exists(accessContext, req.params.id);
      if (!profileExists) return res.status(404).json({ error: 'Profile not found' });

      return res.json(await runtimeManager.stopViewer(req.params.id));
    }),
  );

  router.get('/:id/view/status', (req: ProfileRequest, res: ProfileResponse) => {
    enforcePermission(req, 'profiles:view');
    const runtime = runtimeManager.get(req.params.id);

    return res.json(runtimeManager.publicRuntime(runtime).viewer || { active: false });
  });

  router.post(
    '/:id/transfer-owner',
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, 'profiles:transfer_owner');

      const { newOwnerId } = req.body || {};
      if (!newOwnerId) {
        return res.status(400).json({ error: 'newOwnerId is required' });
      }

      const usersTableExists = await getProfilesRepository().db.schema.hasTable('users');
      if (usersTableExists) {
        const targetUser = await getProfilesRepository().db('users').where({ id: newOwnerId, is_suspended: 0 }).first();

        if (!targetUser) {
          return res.status(404).json({ error: 'Target user not found or is suspended' });
        }
      }

      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) {
        return res.status(404).json({ error: 'Profile not found' });
      }

      const previousOwnerId = profile.ownerUserId;

      await getProfilesRepository().db('profiles').where({ id: req.params.id }).update({
        owner_user_id: newOwnerId,
        profile_scope: 'workspace',
        updated_at: new Date().toISOString(),
      });

      await logProfileActivity({
        req,
        action: 'profile:transfer_owner',
        profileId: req.params.id,
        profileName: profile.name,
        details: {
          new_owner: newOwnerId,
          previous_owner: previousOwnerId,
        },
      });

      return res.json({ ok: true });
    }),
  );

  return router;
}

export default createProfileRoutes;
