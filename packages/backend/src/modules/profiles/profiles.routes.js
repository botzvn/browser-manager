import { Router } from "express";
import { promises as fs } from "node:fs";

import { config } from "../../config.js";
import { ForbiddenError } from "../../errors.js";
import { asyncHandler } from "../../utils/http.js";
import { logger as getLogger } from "../../utils/logger.js";
import { parseProfileInput, presentProfile } from "./profiles.contract.js";
import { profilesRepository as defaultProfilesRepository, runtimeManager as defaultRuntimeManager, logProfileActivity, resolveSessionContext } from "../../context.js";

const logger = getLogger("core");

function getPublicHost(req) {
  return req.get("x-forwarded-host") || req.get("host");
}

function getPublicScheme(req) {
  const proto = req.get("x-forwarded-proto") || req.protocol;
  return proto === "https" ? "wss" : "ws";
}

function getPublicHttpScheme(req) {
  const proto = req.get("x-forwarded-proto") || req.protocol;
  return proto === "https" ? "https" : "http";
}

async function fetchCdpJson(runtimeManager, profileId, path) {
  const runtime = runtimeManager.get(profileId);
  if (!runtime) {
    const error = new Error("Profile is not running");
    error.statusCode = 404;
    throw error;
  }
  const res = await fetch(`http://127.0.0.1:${runtime.cdpPort}${path}`);
  if (!res.ok) throw new Error(`CDP returned HTTP ${res.status}`);
  return res.json();
}

function getAccessContext(req) {
  const sessionCtx = resolveSessionContext(req);
  return {
    mode: req.profileAccessContext?.mode || "guest",
    userId: req.profileAccessContext?.userId || null,
    permissions: req.profileAccessContext?.permissions || new Set(),
    includeGuestProfiles: req.profileAccessContext?.includeGuestProfiles === true,
    maxProfiles: sessionCtx.limits.maxProfiles,
  };
}

function getLaunchContext(req) {
  if (req.profileLaunchContext) return req.profileLaunchContext;
  const accessContext = getAccessContext(req);
  return {
    mode: accessContext.mode === "guest" ? "guest" : "authenticated",
    channel: "rest",
    userId: accessContext.userId,
  };
}

function hasPermission(permissionsSet, required) {
  if (!permissionsSet) return false;
  if (permissionsSet.has("*") || permissionsSet.has(required)) return true;
  const parts = required.split(":");
  for (let i = 1; i < parts.length; i++) {
    const wildcard = parts.slice(0, i).join(":") + ":*";
    if (permissionsSet.has(wildcard)) return true;
  }
  return false;
}

function enforcePermission(req, permission) {
  const ctx = getAccessContext(req);
  if (ctx.mode === "guest") return;
  if (hasPermission(ctx.permissions, permission)) return;
  throw new ForbiddenError(`Missing permission: ${permission}`);
}

export function createProfileRoutes({ profilesRepository = defaultProfilesRepository, runtimeManager = defaultRuntimeManager } = {}) {
  const router = Router();
  const getProfilesRepository = () => profilesRepository;

  router.get("/:id/cdp", (req, res) => {
    const runtime = runtimeManager.get(req.params.id);
    if (!runtime) return res.status(404).json({ error: "Profile is not running" });
    return res.json({
      cdpUrl: `/api/v1/profiles/${req.params.id}/cdp`,
      usage: `playwright.chromium.connectOverCDP('${getPublicHttpScheme(req)}://${getPublicHost(req)}/api/v1/profiles/${req.params.id}/cdp')`,
    });
  });

  router.get("/:id/cdp/json/version", async (req, res, next) => {
    try {
      const data = await fetchCdpJson(runtimeManager, req.params.id, "/json/version");
      const wsUrl = new URL(data.webSocketDebuggerUrl);
      data.webSocketDebuggerUrl = `${getPublicScheme(req)}://${getPublicHost(req)}/api/v1/profiles/${req.params.id}/cdp${wsUrl.pathname}`;
      res.json(data);
    } catch (error) {
      next(error);
    }
  });

  router.get(["/:id/cdp/json", "/:id/cdp/json/list"], async (req, res, next) => {
    try {
      const data = await fetchCdpJson(runtimeManager, req.params.id, "/json/list");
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
  });

  router.get(
    "/webgl-options",
    asyncHandler(async (req, res) => {
      const platform = req.query.platform || "windows";
      const all = req.query.all === "true";
      // X-API-Key authenticates /open-api and is not a browser entitlement token.
      let token = req.profileLaunchContext?.mode === "external_api" ? null : req.headers["x-api-key"] || req.query.apiKey;
      let launchEntitlement = null;
      if (!token && runtimeManager && typeof runtimeManager._resolveTokenHook === "function") {
        launchEntitlement = await runtimeManager._resolveTokenHook({}, getLaunchContext(req));
        token = launchEntitlement && typeof launchEntitlement === "object" ? launchEntitlement.token : launchEntitlement;
      }
      if (!token) {
        token = config.apiKey;
      }

      const targetUrl = new URL("/webgl-options", config.webglApiUrl);
      targetUrl.searchParams.set("platform", platform);
      if (all) {
        targetUrl.searchParams.set("all", "true");
      }
      try {
        const requestOptions = { headers: {} };
        if (token) {
          requestOptions.headers.Authorization = `Bearer ${token}`;
        }
        let response = await fetch(targetUrl.toString(), requestOptions);
        if (response.status === 401 && token && launchEntitlement?.refreshable === true && runtimeManager && typeof runtimeManager._refreshTokenHook === "function") {
          const refreshedToken = await runtimeManager._refreshTokenHook({}, token, getLaunchContext(req), launchEntitlement);
          if (refreshedToken) {
            response = await fetch(targetUrl.toString(), {
              headers: { Authorization: `Bearer ${refreshedToken}` },
            });
          }
        }
        if (!response.ok) {
          throw new Error(`WebGL API worker returned status ${response.status}`);
        }
        const data = await response.json();
        res.json(data);
      } catch (error) {
        logger.error("Failed to fetch WebGL options from worker:", error);
        res.status(502).json({
          options: [],
          tier: "free",
          lockedCount: 0,
          totalCount: 0,
          error: "Failed to fetch options from WebGL service",
        });
      }
    }),
  );

  function enrichProfile(profile) {
    return presentProfile(profile, runtimeManager.publicRuntime(runtimeManager.get(profile.id)));
  }

  function clampNumber(value, min, max, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(parsed)));
  }

  function applyCreatePolicy(input, accessContext) {
    const hasResourceSaving = accessContext.mode === "guest" || hasPermission(accessContext.permissions, "profiles:resource_saving");
    if (hasResourceSaving || !input) return;
    input.resourceSavingMode = "light";
    input.renderingMode = "inherit";
    input.renderingStrategy = "adaptive";
    input.memoryMode = "inherit";
    input.startupArgs = [];
  }

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const limit = clampNumber(req.query.limit, 1, 500, 100);
      const page = clampNumber(req.query.page, 1, 100000, 1);
      const offset = (page - 1) * limit;
      const filters = {
        search: req.query.search,
        status: req.query.status,
        groupId: req.query.groupId,
        limit,
        offset,
      };
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:view");
      const [profiles, total] = await Promise.all([getProfilesRepository().list(accessContext, filters), getProfilesRepository().count(accessContext, filters)]);
      res.json({
        success: true,
        data: profiles.map((profile) => enrichProfile(profile)),
        pagination: { total, page, limit },
      });
    }),
  );

  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:create");
      const input = parseProfileInput(req.body || {});
      applyCreatePolicy(input, accessContext);
      const profile = await getProfilesRepository().create(accessContext, input);
      await logProfileActivity({
        req,
        action: "profile:create",
        profileId: profile.id,
        profileName: profile.name,
      });
      res.status(201).json(enrichProfile(profile));
    }),
  );

  router.post(
    "/create-and-start",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:create");
      enforcePermission(req, "browser:start");
      const context = req.query.context || req.body?.context || null;
      const input = parseProfileInput(req.body || {});
      applyCreatePolicy(input, accessContext);
      const profile = await getProfilesRepository().create(accessContext, input);
      try {
        const runtime = await runtimeManager.start(profile, {
          context,
          launchContext: getLaunchContext(req),
        });
        await getProfilesRepository().updateStatus(accessContext, profile.id, "running");
        await logProfileActivity({
          req,
          action: "profile:create_and_start",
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
    "/tags",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:view");
      res.json(await getProfilesRepository().tags(accessContext));
    }),
  );

  router.get(
    "/trash",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:view");
      const profiles = await getProfilesRepository().listTrash(accessContext, {
        search: req.query.search,
      });
      res.json({ total: profiles.length, success: true, data: profiles.map(enrichProfile) });
    }),
  );

  router.post(
    "/status",
    asyncHandler(async (req, res) => {
      const { ids } = req.body || {};
      if (!Array.isArray(ids)) {
        return res.status(400).json({ error: "ids must be an array" });
      }
      const accessContext = getAccessContext(req);
      let query = getProfilesRepository().db("profiles").whereIn("id", ids).andWhere({ is_deleted: 0 });
      if (accessContext.mode === "guest") {
        query.andWhere({ profile_scope: "guest" });
      } else {
        query.andWhere(function () {
          this.where({ profile_scope: "guest" }).orWhere(function () {
            this.where({ profile_scope: "workspace" });
            const hasAccessAll = hasPermission(accessContext.permissions, "profiles:access_all");
            if (!hasAccessAll && accessContext.userId) {
              this.andWhere({ owner_user_id: accessContext.userId });
            }
          });
        });
      }
      const profiles = await query;
      const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
      const results = {};
      for (const id of ids) {
        if (!profileMap.has(id)) {
          results[id] = { status: "stopped" };
          continue;
        }
        results[id] = runtimeManager.publicRuntime(runtimeManager.get(id));
      }
      res.json(results);
    }),
  );

  router.post(
    "/:id/restore",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:create");
      const profile = await getProfilesRepository().get(accessContext, req.params.id, {
        includeDeleted: true,
      });
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      const restored = await getProfilesRepository().restore(accessContext, req.params.id);
      if (!restored) return res.status(404).json({ error: "Profile not found" });
      await logProfileActivity({
        req,
        action: "profile:restore",
        profileId: req.params.id,
        profileName: profile.name,
      });
      return res.json({ ok: true });
    }),
  );

  router.delete(
    "/:id/force",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:delete");
      const profile = await getProfilesRepository().get(accessContext, req.params.id, {
        includeDeleted: true,
      });
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      if (runtimeManager.get(req.params.id)) await runtimeManager.stop(req.params.id);
      const deleted = await getProfilesRepository().forceDelete(accessContext, req.params.id);
      if (!deleted) return res.status(404).json({ error: "Profile not found" });
      if (profile.userDataDir) {
        await fs.rm(profile.userDataDir, { recursive: true, force: true }).catch(() => {});
      }
      await logProfileActivity({
        req,
        action: "profile:force_delete",
        profileId: req.params.id,
        profileName: profile.name,
      });
      return res.json({ ok: true });
    }),
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:view");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      return res.json(enrichProfile(profile));
    }),
  );

  router.put(
    "/:id",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:update");
      const hasResourceSaving = accessContext.mode === "guest" || hasPermission(accessContext.permissions, "profiles:resource_saving");
      const input = parseProfileInput(req.body || {});
      if (!hasResourceSaving) {
        delete input.resourceSavingMode;
        delete input.renderingMode;
        delete input.renderingStrategy;
        delete input.memoryMode;
        delete input.startupArgs;
      }
      const profile = await getProfilesRepository().update(accessContext, req.params.id, input);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      await logProfileActivity({
        req,
        action: "profile:update",
        profileId: profile.id,
        profileName: profile.name,
      });
      return res.json(enrichProfile(profile));
    }),
  );

  router.post(
    "/:id/clear-data",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:update");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });

      if (runtimeManager.get(req.params.id)) {
        return res.status(400).json({ error: "Cannot clear data while profile is running" });
      }

      if (profile.userDataDir) {
        await fs.rm(profile.userDataDir, { recursive: true, force: true }).catch(() => {});
      }

      await getProfilesRepository().db("profiles").where({ id: req.params.id }).update({
        cookies: "[]",
        updated_at: new Date().toISOString(),
      });

      await logProfileActivity({
        req,
        action: "profile:clear_data",
        profileId: req.params.id,
        profileName: profile.name,
      });
      return res.json({ ok: true });
    }),
  );

  router.delete(
    "/:id",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:delete");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      if (runtimeManager.get(req.params.id)) await runtimeManager.stop(req.params.id);
      const deleted = await getProfilesRepository().delete(accessContext, req.params.id);
      if (!deleted) return res.status(404).json({ error: "Profile not found" });
      await logProfileActivity({
        req,
        action: "profile:delete",
        profileId: req.params.id,
        profileName: profile.name,
      });
      return res.json({ ok: true });
    }),
  );

  router.post(
    "/:id/start",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "browser:start");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });

      /*
       * Note: The maxProfiles limit check has been intentionally removed from the backend.
       * Profile running limits are now enforced at the C++ level via tokens.
       */

      const context = req.query.context || req.body?.context || null;
      const runtime = await runtimeManager.start(profile, {
        context,
        launchContext: getLaunchContext(req),
      });
      await getProfilesRepository().updateStatus(accessContext, req.params.id, "running");
      await logProfileActivity({
        req,
        action: "profile:start",
        profileId: profile.id,
        profileName: profile.name,
      });
      return res.json(runtime);
    }),
  );

  router.post(
    "/:id/stop",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "browser:stop");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      const result = await runtimeManager.stop(req.params.id);
      await getProfilesRepository().updateStatus(accessContext, req.params.id, "stopped");
      await logProfileActivity({
        req,
        action: "profile:stop",
        profileId: profile.id,
        profileName: profile.name,
      });
      return res.json(result);
    }),
  );

  router.get(
    "/:id/status",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:view");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      res.json(runtimeManager.publicRuntime(runtimeManager.get(req.params.id)));
    }),
  );

  router.post(
    "/:id/view/start",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "browser:start");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      const viewer = await runtimeManager.startViewer(req.params.id);
      res.json({ ...viewer, wsPath: `/api/profiles/${req.params.id}/vnc` });
    }),
  );

  router.post(
    "/:id/view/stop",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "browser:stop");
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) return res.status(404).json({ error: "Profile not found" });
      res.json(await runtimeManager.stopViewer(req.params.id));
    }),
  );

  router.get("/:id/view/status", (req, res) => {
    const accessContext = getAccessContext(req);
    enforcePermission(req, "profiles:view");
    const runtime = runtimeManager.get(req.params.id);
    res.json(runtimeManager.publicRuntime(runtime).viewer || { active: false });
  });

  router.post(
    "/:id/transfer-owner",
    asyncHandler(async (req, res) => {
      const accessContext = getAccessContext(req);
      enforcePermission(req, "profiles:transfer_owner");
      const { newOwnerId } = req.body || {};
      if (!newOwnerId) {
        return res.status(400).json({ error: "newOwnerId is required" });
      }
      const usersTableExists = await getProfilesRepository().db.schema.hasTable("users");
      if (usersTableExists) {
        const targetUser = await getProfilesRepository().db("users").where({ id: newOwnerId, is_suspended: 0 }).first();
        if (!targetUser) {
          return res.status(404).json({ error: "Target user not found or is suspended" });
        }
      }
      const profile = await getProfilesRepository().get(accessContext, req.params.id);
      if (!profile) {
        return res.status(404).json({ error: "Profile not found" });
      }
      const previousOwnerId = profile.ownerUserId;
      await getProfilesRepository().db("profiles").where({ id: req.params.id }).update({
        owner_user_id: newOwnerId,
        profile_scope: "workspace",
        updated_at: new Date().toISOString(),
      });
      await logProfileActivity({
        req,
        action: "profile:transfer_owner",
        profileId: req.params.id,
        profileName: profile.name,
        details: {
          previous_owner: previousOwnerId,
          new_owner: newOwnerId,
        },
      });
      return res.json({ ok: true });
    }),
  );

  return router;
}

export default createProfileRoutes;
