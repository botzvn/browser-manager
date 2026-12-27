import { Router } from 'express';

import { AppError } from '../../errors.js';
import { asyncHandler as baseAsyncHandler } from '../../utils/http.js';
import { buildNativeTargetRecord } from '../../runtime/runtime-context-manager.js';

import type { ProfileRecord } from '../profiles/profiles.interface.js';
import type { RuntimeHostManager } from '../../runtime/runtime-host-manager.js';
import type { RuntimeProfile } from '../../runtime/runtime-host-manager.interface.js';
import type { ContextHost, DynamicRecord, HandlerResult } from './runtime.interface.js';
import type { ViewerCursorConfigEvent, ViewerCursorEvent } from '../../runtime/viewer-cursor-hub.js';
import type { HostManagerLeaseAccess, HostManagerRecord, NextFunction } from './runtime.interface.js';
import type { RuntimeRequest, RuntimeResponse, RuntimeRouteDependencies } from './runtime.interface.js';


const asyncHandler = (handler: (req: RuntimeRequest, res: RuntimeResponse, next: NextFunction) => HandlerResult) =>
  baseAsyncHandler<RuntimeRequest, RuntimeResponse>(handler);


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}


function readRecord(value: unknown): DynamicRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as DynamicRecord) : {};
}


function readOptionalRecord(value: unknown): DynamicRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as DynamicRecord) : undefined;
}


function getHostLeaseCount(hostManager: RuntimeHostManager, hostId: string): number {
  return (hostManager as unknown as HostManagerLeaseAccess).leaseManager.getCount(hostId);
}


function asContextHost(host: unknown): ContextHost {
  return host as ContextHost;
}


function asRuntimeProfile(profile: ProfileRecord | RuntimeProfile): RuntimeProfile {
  return profile as unknown as RuntimeProfile;
}


function buildMultiSlotRuntimeProfile(profile: ProfileRecord | RuntimeProfile): RuntimeProfile {
  const existingConfig =
    profile && typeof profile === 'object' && 'concurrencyConfig' in profile && profile.concurrencyConfig && typeof profile.concurrencyConfig === 'object'
      ? (profile.concurrencyConfig as DynamicRecord)
      : {};

  const isolation = typeof existingConfig.contextIsolation === 'string' ? existingConfig.contextIsolation : 'shared';
  const preset = isolation !== 'shared' ? 'multi_context_multi_slot' : 'multi_window_multi_slot';

  return {
    ...asRuntimeProfile(profile),
    concurrencyConfig: {
      ...existingConfig,
      preset,
      slotMode: 'multi_slot',
      windowMode: 'separate_windows',
    },
  };
}


function getPublicHost(req: RuntimeRequest): string {
  return req.get('x-forwarded-host') || req.get('host') || '';
}


function getPublicScheme(req: RuntimeRequest): 'ws' | 'wss' {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  return proto === 'https' ? 'wss' : 'ws';
}


function getPublicHttpScheme(req: RuntimeRequest): 'http' | 'https' {
  const proto = req.get('x-forwarded-proto') || req.protocol;
  return proto === 'https' ? 'https' : 'http';
}


function getRuntimeLaunchContext(req: RuntimeRequest): DynamicRecord {
  if (req.profileLaunchContext) return req.profileLaunchContext;

  const access = req.profileAccessContext;
  if (!access || access.mode === 'guest') {
    return { channel: 'rest', mode: 'guest' };
  }

  return {
    channel: 'rest',
    mode: 'authenticated',
    userId: access.userId ?? null,
  };
}


export function createRuntimeRoutes({
  contextManager,
  getProfileById,
  hostManager,
  runtimeManager = null,
  scheduler = null,
  viewerCursorHub = null,
}: RuntimeRouteDependencies): Router {
  const router = Router();
  const testControlEnabled = process.env.BOTZVN_TEST_CONTROL === '1';

  const requireTestControl = (res: RuntimeResponse): boolean => {
    if (!testControlEnabled) {
      res.status(404).end();
      return false;
    }
    return true;
  };

  const syncRuntimeManagerWithContext = (
    profile: ProfileRecord | RuntimeProfile,
    host: HostManagerRecord | null | undefined,
    context: DynamicRecord | null | undefined,
  ): void => {
    if (!runtimeManager || !host || !context || context.state !== 'active') return;
    const profileId = String(profile?.id || context.profileId || '');
    if (!profileId) return;

    const existing = runtimeManager.running?.get?.(profileId);
    if (existing) {
      existing.profile = asRuntimeProfile(profile);
      runtimeManager.get?.(profileId);
      return;
    }

    runtimeManager.running?.set?.(profileId, {
      _nativeMode: true,
      browserContextId: typeof context.browserContextId === 'string' ? context.browserContextId : null,
      cdpPort: host.cdpPort,
      contextId: String(context.id || ''),
      display: host.display,
      hostId: host.id,
      nativeFingerprint: Boolean(context.nativeFingerprint),
      profile: asRuntimeProfile(profile),
      runtimeDisplay: host.runtimeDisplay,
    });
  };

  const ensureHostDisplaySlotCapacity = async (
    currentHost: HostManagerRecord | null | undefined,
    profile: ProfileRecord | RuntimeProfile,
    launchContext: DynamicRecord,
    targetContextId: string | null = null,
  ): Promise<HostManagerRecord | null | undefined> => {
    if (!currentHost?.displaySlots) return currentHost;

    // 1. Prune any stale slot assignments belonging to contexts known to be non-active.
    if (currentHost.displaySlots.assignments instanceof Map) {
      for (const assignedKey of [...currentHost.displaySlots.assignments.keys()]) {
        if (currentHost.displaySlots.windowAssignments?.has?.(assignedKey)) continue;
        const knownCtx = contextManager.get?.(assignedKey);
        if (knownCtx && (knownCtx.state !== 'active' || knownCtx.hostId !== currentHost.id)) {
          hostManager.releaseContextDisplaySlot?.(assignedKey);
        }
      }
    }

    const hasFreeSlot = (hostToCheck: HostManagerRecord | null | undefined): boolean => {
      const slots = hostToCheck?.displaySlots;
      if (!slots || !(slots.assignments instanceof Map)) return true;
      if (targetContextId && slots.assignments.has(targetContextId)) return true;
      const usedIndices = new Set([...slots.assignments.values()].map((slot) => slot.index));
      return usedIndices.size < slots.capacity;
    };

    if (hasFreeSlot(currentHost)) return currentHost;

    const currentHostId = currentHost.id;
    const allContexts =
      contextManager.contexts instanceof Map ? [...contextManager.contexts.values()] : [];

    const activeHostContexts = allContexts.filter(
      (c) => c.hostId === currentHostId && c.state === 'active',
    );

    const hasBusyAutomationSession = activeHostContexts.some(
      (c) => (c.sessionTargetBindings?.size || 0) > 0,
    );

    const hasConnectedViewer = activeHostContexts.some(
      (c) => Number(hostManager.getContextViewer?.(c.id)?.viewerCount || 0) > 0,
    );

    // 2. If the host was started with single-slot capacity (1) and no active agent run or
    //    live VNC viewer is attached, upgrade the host to multi-slot (4) and remount active contexts.
    if (
      (currentHost.displaySlots.capacity ?? 1) < 4 &&
      !hasBusyAutomationSession &&
      !hasConnectedViewer &&
      typeof hostManager.stopHost === 'function' &&
      typeof hostManager.startHost === 'function'
    ) {
      const previouslyActiveIds = activeHostContexts
        .filter((c) => c.storageMode === 'persistent' && c.id !== targetContextId)
        .map((c) => c.id);

      await hostManager.stopHost(currentHost.id, 'display_slot_capacity_upgrade');
      const upgradedProfile = buildMultiSlotRuntimeProfile(profile);

      const publicHost = await hostManager.startHost({
        launchContext,
        profile: upgradedProfile,
      });

      const upgradedHost = hostManager.get(publicHost.id);
      if (upgradedHost && typeof contextManager.restartContext === 'function') {
        for (const activeId of previouslyActiveIds) {
          const remounted = await contextManager
            .restartContext(activeId, asContextHost(upgradedHost), profile, {})
            .catch(() => null);

          if (remounted) {
            syncRuntimeManagerWithContext(profile, upgradedHost, remounted);
          }
        }
      }
      if (upgradedHost && hasFreeSlot(upgradedHost)) {
        return upgradedHost;
      }
      if (upgradedHost) currentHost = upgradedHost;
    }

    // 3. Fallback: reclaim a display slot by stopping the oldest idle active context on the host.
    if (!hasFreeSlot(currentHost) && typeof contextManager.stopContext === 'function') {
      const reclaimCandidates = (
        contextManager.contexts instanceof Map ? [...contextManager.contexts.values()] : []
      )
        .filter(
          (c) =>
            c.hostId === currentHost?.id &&
            c.state === 'active' &&
            c.id !== targetContextId &&
            (c.sessionTargetBindings?.size || 0) === 0,
        )
        .sort((left, right) => {
          const leftViewer = Number(hostManager.getContextViewer?.(left.id)?.viewerCount || 0);
          const rightViewer = Number(hostManager.getContextViewer?.(right.id)?.viewerCount || 0);
          if (leftViewer !== rightViewer) return leftViewer - rightViewer;
          const leftTime = Date.parse(String(left.activatedAt || left.createdAt || '0')) || 0;
          const rightTime = Date.parse(String(right.activatedAt || right.createdAt || '0')) || 0;
          return leftTime - rightTime;
        });

      const candidate = reclaimCandidates[0];
      if (candidate) {
        await contextManager.stopContext(candidate.id, 'display_slot_reclaimed');
      }
    }

    return currentHost;
  };

  /* -----------------------------------------------------------------------
   * Hosts
   * --------------------------------------------------------------------- */

  router.post(
    '/runtime-hosts',
    asyncHandler(async (req, res) => {
      const profileId = readString(req.body.profileId);
      if (!profileId) throw new AppError('profileId is required', 400, 'MISSING_PROFILE_ID');

      const profile = await getProfileById(profileId, req);
      if (!profile) throw new AppError('Profile not found', 404, 'PROFILE_NOT_FOUND');

      const host = await hostManager.startHost({
        launchContext: getRuntimeLaunchContext(req),
        profile: asRuntimeProfile(profile),
      });

      return res.status(201).json(host);
    }),
  );

  router.get(
    '/runtime-hosts',
    asyncHandler(async (_req, res) => {
      return res.json(hostManager.list());
    }),
  );

  router.get(
    '/runtime-hosts/:hostId',
    asyncHandler(async (req, res) => {
      const host = hostManager.get(req.params.hostId);
      if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

      return res.json(hostManager.publicHost(host));
    }),
  );

  router.delete(
    '/runtime-hosts/:hostId',
    asyncHandler(async (req, res) => {
      const host = hostManager.get(req.params.hostId);
      if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

      await hostManager.stopHost(req.params.hostId, 'api_stop');

      return res.json({ ok: true });
    }),
  );

  /* -----------------------------------------------------------------------
   * Contexts under a host
   * --------------------------------------------------------------------- */

  router.post(
    '/runtime-hosts/:hostId/contexts',
    asyncHandler(async (req, res) => {
      let host = hostManager.get(req.params.hostId);
      if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');
      if (host.status !== 'ready') throw new AppError('Host is not ready', 409, 'HOST_NOT_READY');

      const profileId = readString(req.body.profileId);
      const storageMode = readString(req.body.storageMode, 'persistent');
      const interactionMode = readString(req.body.interactionMode, 'automation');
      const override = readRecord(req.body.override);

      if (!['', 'persistent', 'ephemeral'].includes(storageMode)) {
        throw new AppError('storageMode must be "persistent" or "ephemeral"', 400, 'INVALID_STORAGE_MODE');
      }

      const profile = profileId ? await getProfileById(profileId, req) : host._profile;
      if (!profile) throw new AppError('Profile not found', 404, 'PROFILE_NOT_FOUND');

      const launchContext = getRuntimeLaunchContext(req);
      host = (await ensureHostDisplaySlotCapacity(host, profile, launchContext, null)) ?? host;
      if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

      let ctx;
      try {
        ctx = await contextManager.createContext(asContextHost(host), {
          interactionMode,
          override,
          profile,
          storageMode,
          leaseOwner: req.ip,
        });
      } catch (err) {
        if (
          /already bound to another identity/i.test(getErrorMessage(err)) &&
          getHostLeaseCount(hostManager, host.id) === 0
        ) {
          await hostManager.stopHost(host.id, 'identity_mismatch_recycle');

          const publicHost = await hostManager.startHost({
            launchContext,
            profile: asRuntimeProfile(profile),
          });

          host = hostManager.get(publicHost.id);
          if (!host) throw new AppError('Host could not be recovered after restart', 502, 'HOST_NOT_FOUND');

          ctx = await contextManager.createContext(asContextHost(host), {
            interactionMode,
            override,
            profile,
            storageMode,
            leaseOwner: req.ip,
          });
        } else {
          throw err;
        }
      }

      syncRuntimeManagerWithContext(profile, host, ctx);

      return res.status(201).json(ctx);
    }),
  );

  router.get(
    '/runtime-hosts/:hostId/contexts',
    asyncHandler(async (req, res) => {
      const host = hostManager.get(req.params.hostId);
      if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

      const list = contextManager.listAllByProfile
        ? await contextManager.listAllByProfile(host.profileId)
        : contextManager.listByProfile(host.profileId).filter((c: DynamicRecord) => c.state !== 'disposed');

      return res.json(list);
    }),
  );

  router.get(
    '/runtime-profiles/:profileId/contexts',
    asyncHandler(async (req, res) => {
      const list = contextManager.listAllByProfile
        ? await contextManager.listAllByProfile(req.params.profileId)
        : contextManager.listByProfile(req.params.profileId).filter((c: DynamicRecord) => c.state !== 'disposed');

      return res.json(list);
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/interactive/open',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      const opened = await contextManager.openInteractive(req.params.contextId, hostManager);

      return res.json({
        ...opened,
        viewer: {
          active: true,
          displaySlot: opened.displaySlot,
          targetId: opened.interactiveTargetId,
          transport: 'native_vnc',
          windowId: opened.interactiveWindowId,
          wsPath: `/api/v1/runtime-contexts/${req.params.contextId}/vnc`,
        },
      });
    }),
  );

  /* -----------------------------------------------------------------------
   * Individual contexts
   * --------------------------------------------------------------------- */

  router.get(
    '/runtime-contexts/:contextId',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      return res.json(contextManager.publicContext(ctx));
    }),
  );

  (router as unknown as { patch(path: string, handler: unknown): unknown }).patch(
    '/runtime-contexts/:contextId',
    asyncHandler(async (req, res) => {
      const rawName = req.body?.name;
      if (rawName !== undefined && rawName !== null && typeof rawName !== 'string') {
        throw new AppError('Session name must be a string or null', 400, 'INVALID_CONTEXT_NAME');
      }

      const trimmedName = typeof rawName === 'string' ? rawName.trim() : null;
      if (trimmedName && trimmedName.length > 128) {
        throw new AppError('Session name must be 128 characters or fewer', 400, 'INVALID_CONTEXT_NAME');
      }

      if (typeof contextManager.renameContext !== 'function') {
        throw new AppError('Renaming session is not supported by runtime context manager', 501, 'NOT_IMPLEMENTED');
      }

      const updated = await contextManager.renameContext(req.params.contextId, trimmedName);

      if (!updated) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      return res.json(updated);
    }),
  );

  router.get(
    '/runtime-contexts/:contextId/status',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) return res.json({ state: 'disposed' });

      return res.json({
        activatedAt: ctx.activatedAt,
        hostId: ctx.hostId,
        id: ctx.id,
        state: ctx.state,
      });
    }),
  );

  router.get(
    '/runtime-contexts/:contextId/viewer-cursor',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx || ctx.state !== 'active') throw new AppError('Context is not running', 404, 'CONTEXT_NOT_RUNNING');
      if (!viewerCursorHub) throw new AppError('Viewer cursor bridge is unavailable', 503, 'VIEWER_CURSOR_UNAVAILABLE');

      if (req.query?.format === 'json') {
        const state = viewerCursorHub.getState
          ? viewerCursorHub.getState(ctx.id)
          : { cursor: null, enabled: false, runtimeContextId: ctx.id };

        return res.json(state);
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      const initialState = viewerCursorHub.getState
        ? viewerCursorHub.getState(ctx.id)
        : { cursor: null, enabled: false, runtimeContextId: ctx.id };

      res.write(
        `event: config\ndata: ${JSON.stringify({ enabled: Boolean(initialState.enabled), runtimeContextId: ctx.id })}\n\n`,
      );

      if (initialState.enabled && initialState.cursor) {
        res.write(`event: cursor\ndata: ${JSON.stringify(initialState.cursor)}\n\n`);
      }

      const unsubscribeCursor = viewerCursorHub.subscribe(ctx.id, (event: ViewerCursorEvent) => {
        res.write(`event: cursor\ndata: ${JSON.stringify(event)}\n\n`);
      });

      const unsubscribeConfig = viewerCursorHub.subscribeConfig
        ? viewerCursorHub.subscribeConfig(ctx.id, (configEvent: ViewerCursorConfigEvent) => {
            res.write(`event: config\ndata: ${JSON.stringify(configEvent)}\n\n`);
          })
        : () => {};

      req.once('close', () => {
        unsubscribeCursor();
        unsubscribeConfig();
      });

      return res;
    }),
  );

  const handleSetViewerCursorConfig = asyncHandler(async (req, res) => {
    const ctx = contextManager.getOrRehydrate
      ? await contextManager.getOrRehydrate(req.params.contextId)
      : contextManager.get(req.params.contextId);

    if (!ctx || ctx.state !== 'active') throw new AppError('Context is not running', 404, 'CONTEXT_NOT_RUNNING');
    if (!viewerCursorHub?.setEnabled) {
      throw new AppError('Viewer cursor bridge is unavailable', 503, 'VIEWER_CURSOR_UNAVAILABLE');
    }

    const enabled = Boolean(req.body?.enabled);
    viewerCursorHub.setEnabled(ctx.id, enabled);

    const state = viewerCursorHub.getState
      ? viewerCursorHub.getState(ctx.id)
      : { cursor: null, enabled, runtimeContextId: ctx.id };

    return res.json(state);
  });

  (router as unknown as { patch(path: string, handler: unknown): unknown }).patch(
    '/runtime-contexts/:contextId/viewer-cursor',
    handleSetViewerCursorConfig,
  );

  router.post('/runtime-contexts/:contextId/viewer-cursor', handleSetViewerCursorConfig);

  router.get(
    '/runtime-contexts/:contextId/cdp',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx || ctx.state !== 'active') throw new AppError('Context is not running', 404, 'CONTEXT_NOT_RUNNING');

      const hostStr = getPublicHost(req);
      const httpScheme = getPublicHttpScheme(req);
      const scheme = getPublicScheme(req);
      const cdpUrl = `/api/v1/runtime-contexts/${ctx.id}/cdp`;
      const webSocketDebuggerUrl = `${scheme}://${hostStr}/api/v1/runtime-contexts/${ctx.id}/cdp/devtools/browser`;

      return res.json({
        cdpUrl,
        webSocketDebuggerUrl,
        usage: `playwright.chromium.connectOverCDP('${httpScheme}://${hostStr}${cdpUrl}')`,
        connection: {
          endpoint: cdpUrl,
          transport: 'cdp',
          wsEndpoint: webSocketDebuggerUrl,
        },
      });
    }),
  );

  router.get(
    '/runtime-contexts/:contextId/cdp/json/version',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx || ctx.state !== 'active') throw new AppError('Context is not running', 404, 'CONTEXT_NOT_RUNNING');

      const runtimeHost = hostManager.get(ctx.hostId);
      if (!runtimeHost) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

      const resCdp = await fetch(`http://127.0.0.1:${runtimeHost.cdpPort}/json/version`);
      if (!resCdp.ok) throw new AppError(`CDP returned HTTP ${resCdp.status}`, 500, 'CDP_ERROR');

      const data = await resCdp.json();
      const hostStr = getPublicHost(req);
      const scheme = getPublicScheme(req);

      (data as DynamicRecord).webSocketDebuggerUrl = `${scheme}://${hostStr}/api/v1/runtime-contexts/${ctx.id}/cdp/devtools/browser`;

      return res.json(data);
    }),
  );

  router.get(
    ['/runtime-contexts/:contextId/cdp/json', '/runtime-contexts/:contextId/cdp/json/list'] as unknown as string,
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx || ctx.state !== 'active') throw new AppError('Context is not running', 404, 'CONTEXT_NOT_RUNNING');

      const runtimeHost = hostManager.get(ctx.hostId);
      if (!runtimeHost) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

      const rawTargets = await contextManager.listPageTargets(ctx.id, hostManager);
      const hostStr = getPublicHost(req);
      const scheme = getPublicScheme(req);

      const targets = rawTargets.map((target: DynamicRecord) => ({
        description: target.description || '',
        devtoolsFrontendUrl: `/devtools/inspector.html?ws=${hostStr}/api/v1/runtime-contexts/${ctx.id}/cdp/devtools/page/${target.targetId}`,
        id: target.targetId,
        title: target.title || '',
        type: target.type,
        url: target.url || '',
        webSocketDebuggerUrl: `${scheme}://${hostStr}/api/v1/runtime-contexts/${ctx.id}/cdp/devtools/page/${target.targetId}`,
      }));

      return res.json(targets);
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/rotate',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const profileId = readString(req.body.profileId);
      const storageMode = readString(req.body.storageMode, 'persistent');
      const interactionMode = readString(req.body.interactionMode, 'automation');
      const override = readRecord(req.body.override);
      const policy = readString(req.body.policy, 'immediate');

      const profile = profileId ? await getProfileById(profileId, req) : host._profile;
      if (!profile) throw new AppError('Profile not found', 404, 'PROFILE_NOT_FOUND');

      const activeHost =
        (await ensureHostDisplaySlotCapacity(host, profile, getRuntimeLaunchContext(req), req.params.contextId)) ??
        host;

      const next = await contextManager.rotateContext(
        req.params.contextId,
        asContextHost(activeHost),
        {
          interactionMode,
          override,
          profile,
          storageMode,
          leaseOwner: req.ip,
        },
        policy,
      );

      syncRuntimeManagerWithContext(profile, activeHost, next);

      return res.json(next);
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/clear-origin-data',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      const origin = readString(req.body.origin);
      const storageTypes = readString(req.body.storageTypes, 'all');
      const clearCookies = req.body.clearCookies === undefined ? true : Boolean(req.body.clearCookies);
      const clearHttpCache = req.body.clearHttpCache === undefined ? true : Boolean(req.body.clearHttpCache);

      const result = await contextManager.clearOriginData(req.params.contextId, hostManager, {
        clearCookies,
        clearHttpCache,
        origin,
        storageTypes,
      });

      return res.json(result);
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/drain',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      await contextManager.drainContext(req.params.contextId, 'api_drain');

      return res.json({ ok: true, state: 'draining' });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/stop',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      if (typeof contextManager.stopContext === 'function') {
        await contextManager.stopContext(req.params.contextId, 'api_stop');
        return res.json({ ok: true, state: ctx.storageMode === 'persistent' ? 'stopped' : 'disposed' });
      }

      await contextManager.disposeContext(req.params.contextId, 'api_stop');

      return res.json({ ok: true, state: 'disposed' });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/start',
    asyncHandler(async (req, res) => {
      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(req.params.contextId)
        : contextManager.get(req.params.contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (!ctx.profileId) throw new AppError('Context has no associated profile', 400, 'NO_PROFILE');

      if (typeof contextManager.restartContext !== 'function') {
        throw new AppError('Restart context is not supported on this backend version.', 501, 'NOT_IMPLEMENTED');
      }

      const profile = await getProfileById(ctx.profileId, req);
      if (!profile) throw new AppError('Profile not found', 404, 'PROFILE_NOT_FOUND');

      let host = hostManager.getByProfile(ctx.profileId);
      if (ctx.state === 'active' && host && host.id === ctx.hostId && host.status === 'ready') {
        const publicActive = contextManager.publicContext ? contextManager.publicContext(ctx) : ctx;
        syncRuntimeManagerWithContext(profile, host, publicActive);
        return res.json(publicActive);
      }

      const override = readRecord(req.body.override);
      const bodyLaunchContext = readOptionalRecord(req.body.launchContext);
      const launchContext = bodyLaunchContext || getRuntimeLaunchContext(req);

      if (!host) {
        if (scheduler) {
          const acquiredHost = await scheduler.acquireHost(profile, launchContext);
          host = hostManager.get(acquiredHost.id) ?? (acquiredHost as unknown as HostManagerRecord);
          scheduler.maintainPrewarm(profile, launchContext).catch(() => {});
        } else {
          const publicHost = await hostManager.startHost({
            launchContext,
            profile: asRuntimeProfile(profile),
          });

          host = hostManager.get(publicHost.id);
        }
      }

      host = (await ensureHostDisplaySlotCapacity(host, profile, launchContext, req.params.contextId)) ?? host;

      let restarted;
      try {
        restarted = await contextManager.restartContext(req.params.contextId, asContextHost(host), profile, override);
      } catch (err) {
        if (/already bound to another identity/i.test(getErrorMessage(err)) && host) {
          await hostManager.stopHost(host.id, 'identity_mismatch_recycle');

          const publicHost = await hostManager.startHost({
            launchContext,
            profile: asRuntimeProfile(profile),
          });

          host = hostManager.get(publicHost.id);
          try {
            restarted = await contextManager.restartContext(
              req.params.contextId,
              asContextHost(host),
              profile,
              override,
            );
          } catch (retryErr) {
            if (host && getHostLeaseCount(hostManager, host.id) === 0) {
              await hostManager.stopHost(host.id, 'context_restart_failed').catch(() => {});
            }
            throw retryErr;
          }
        } else {
          if (host && getHostLeaseCount(hostManager, host.id) === 0) {
            await hostManager.stopHost(host.id, 'context_restart_failed').catch(() => {});
          }
          throw err;
        }
      }

      syncRuntimeManagerWithContext(profile, host, restarted);

      return res.json(restarted);
    }),
  );

  router.delete(
    '/runtime-contexts/:contextId',
    asyncHandler(async (req, res) => {
      await contextManager.disposeContext(req.params.contextId, 'api_dispose');

      return res.json({ ok: true });
    }),
  );

  /* -----------------------------------------------------------------------
   * Pool scheduler observability (Phase 6)
   * --------------------------------------------------------------------- */

  router.get(
    '/runtime-pool/snapshot',
    asyncHandler(async (_req, res) => {
      if (!scheduler) return res.json({ enabled: false });
      return res.json({ enabled: true, ...scheduler.snapshot() });
    }),
  );

  /* -----------------------------------------------------------------------
   * Clean Browser CDP integration (Phase 1 & 2)
   * --------------------------------------------------------------------- */

  function requireRuntimeManager(res: RuntimeResponse): boolean {
    if (!runtimeManager) {
      res.status(501).json({
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'ProfileRuntimeManager is not available in this deployment',
        },
      });

      return false;
    }
    return true;
  }

  function getPublicOrigin(req: RuntimeRequest): string {
    const host = getPublicHost(req);
    const scheme = getPublicHttpScheme(req);

    return `${scheme}://${host}`;
  }

  router.get(
    '/runtime-contexts/:contextId/clean-browser-binding',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;
      if (!runtimeManager) return;

      const { contextId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      const publicOrigin = getPublicOrigin(req);
      const binding = await runtimeManager.createCleanBrowserBindingForContext(contextId, { publicOrigin });

      return res.json({ binding });
    }),
  );

  router.get(
    '/runtime-contexts/:contextId/clean-browser/targets',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;

      const { contextId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      const rawTargets = await contextManager.listPageTargets(contextId, hostManager);
      const targets = rawTargets.map((target: DynamicRecord) => buildNativeTargetRecord(ctx, target));

      return res.json({ revision: ctx.nativeRevision || 0, targets });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/clean-browser/targets',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;

      const { contextId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      const { revision, ...target } = await contextManager.createAgentTarget(contextId, hostManager);

      return res.status(201).json({ revision, target });
    }),
  );

  router.delete(
    '/runtime-contexts/:contextId/clean-browser/targets/:targetId',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;

      const { contextId, targetId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      await contextManager.closeAgentTarget(contextId, targetId, hostManager);

      return res.json({ ok: true, revision: ctx.nativeRevision || 0, targetId });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/clean-browser/targets/:targetId/claim',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;

      const { contextId, targetId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      if (typeof contextManager.claimTarget !== 'function') {
        throw new AppError('claimTarget is not yet implemented on this backend version', 501, 'NOT_IMPLEMENTED');
      }

      const { revision, ...target } = await contextManager.claimTarget(contextId, targetId, hostManager);

      return res.json({ revision, target });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/clean-browser/targets/:targetId/primary',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;

      const { contextId, targetId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      if (typeof contextManager.setPrimaryTarget !== 'function') {
        throw new AppError('setPrimaryTarget is not yet implemented on this backend version', 501, 'NOT_IMPLEMENTED');
      }

      const result = await contextManager.setPrimaryTarget(contextId, targetId, hostManager);

      return res.json(result);
    }),
  );

  /* -----------------------------------------------------------------------
   * Test controls
   * --------------------------------------------------------------------- */

  router.post(
    '/runtime-contexts/:contextId/test-control/fail-primary',
    asyncHandler(async (req, res) => {
      if (!requireTestControl(res)) return;

      const ctx = contextManager.get(req.params.contextId);
      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');

      const result = await contextManager.replacePrimaryTarget(
        req.params.contextId,
        {
          failedTargetId: readString(req.body?.failedTargetId) || readString(ctx.interactiveTargetId),
          reason: readString(req.body?.reason, 'renderer_detached'),
        },
        hostManager,
      );

      return res.json(result);
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/test-control/viewer-selection',
    asyncHandler(async (req, res) => {
      if (!requireTestControl(res)) return;
      if (!('targetId' in (req.body ?? {}))) throw new AppError('targetId is required', 400, 'TARGET_ID_REQUIRED');

      return res.json(
        await contextManager.setViewerTarget(req.params.contextId, readString(req.body.targetId), hostManager),
      );
    }),
  );

  router.get(
    '/runtime-contexts/:contextId/test-control/metrics',
    asyncHandler(async (req, res) => {
      if (!requireTestControl(res)) return;
      return res.json(await contextManager.getRuntimeMetrics(req.params.contextId, hostManager));
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/test-control/restore-barrier',
    asyncHandler(async (req, res) => {
      if (!requireTestControl(res)) return;

      contextManager.enableRestoreBarrier(req.params.contextId);

      return res.status(201).json({ armed: true, contextId: req.params.contextId });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/test-control/restore-barrier/release',
    asyncHandler(async (req, res) => {
      if (!requireTestControl(res)) return;

      await contextManager.releaseRestoreBarrier(req.params.contextId);

      return res.json({ contextId: req.params.contextId, released: true });
    }),
  );

  router.post(
    '/runtime-contexts/:contextId/test-control/session-restore',
    asyncHandler(async (req, res) => {
      if (!requireTestControl(res)) return;
      return res.status(202).json(await contextManager.beginTestSessionRestore(req.params.contextId, hostManager));
    }),
  );

  /* -----------------------------------------------------------------------
   * Phase 2 — SSE native event stream
   * --------------------------------------------------------------------- */

  router.get(
    '/runtime-contexts/:contextId/clean-browser/events',
    asyncHandler(async (req, res) => {
      if (!requireRuntimeManager(res)) return;

      const { contextId } = req.params;

      const ctx = contextManager.getOrRehydrate
        ? await contextManager.getOrRehydrate(contextId)
        : contextManager.get(contextId);

      if (!ctx) throw new AppError('Context not found', 404, 'CONTEXT_NOT_FOUND');
      if (ctx.state !== 'active') throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');

      if (typeof contextManager.subscribeNativeEvents !== 'function') {
        return res.status(501).json({
          error: {
            code: 'NOT_IMPLEMENTED',
            message:
              'Native event streaming is not yet implemented. Implement contextManager.subscribeNativeEvents() in Phase 2.',
          },
        });
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      let streamClosed = false;
      let unsubscribe = () => {};

      const sendEvent = (type: string, data: unknown): void => {
        res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const heartbeat = setInterval(() => {
        res.write(': heartbeat\n\n');
      }, 15_000);

      const closeStream = () => {
        if (streamClosed) return;
        streamClosed = true;
        clearInterval(heartbeat);
        unsubscribe();
      };

      unsubscribe = contextManager.subscribeNativeEvents(
        contextId,
        (event: DynamicRecord) => {
          const eventType = readString(event.event, 'unknown');
          sendEvent(eventType, event);
          if (eventType === 'context_disposed') {
            closeStream();
            res.end();
          }
        },
        { kind: 'sse' },
      );

      try {
        const rawTargets = await contextManager.listPageTargets(contextId, hostManager);
        const targets = rawTargets.map((target: DynamicRecord) => buildNativeTargetRecord(ctx, target));

        sendEvent('bootstrap', {
          targets,
          event: 'bootstrap',
          revision: ctx.nativeRevision || 0,
        });
      } catch (err) {
        sendEvent('error', { event: 'error', message: getErrorMessage(err) });
      }

      req.on('close', closeStream);
      res.on('close', closeStream);

      return res;
    }),
  );

  return router;
}
