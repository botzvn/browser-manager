import { Router } from "express";
import { timingSafeEqual } from "node:crypto";

import { config } from "../../config.js";
import { AppError, AuthError } from "../../errors.js";
import { runtimeManager as defaultRuntimeManager } from "../../context.js";
import groupRoutes from "../groups/groups.routes.js";
import proxyRoutes from "../proxy/proxy.routes.js";
import { createProfileRoutes } from "../profiles/profiles.routes.js";

const INSECURE_PLACEHOLDER_KEYS = new Set(["change_me_external_api_key", "YOUR_API_KEY"]);

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right) return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function requireApiKey(req, _res, next) {
  const apiKey = req.headers["x-api-key"];

  if (!apiKey) {
    return next(new AuthError("Missing External API Key. Provide it via X-API-Key header."));
  }

  if (!config.externalApiKey || INSECURE_PLACEHOLDER_KEYS.has(config.externalApiKey)) {
    return next(new AppError("External API is not configured", 503, "EXTERNAL_API_NOT_CONFIGURED"));
  }

  if (!safeEqual(apiKey, config.externalApiKey)) {
    return next(new AuthError("Invalid API key"));
  }

  req.apiKeyPermissions = ["*"];
  req.apiKeyName = "External API Key";
  return next();
}

function establishExternalContext(req, _res, next) {
  const ownerId = req.externalApiOwnerId || null;
  const permissions = new Set(req.apiKeyPermissions || ["*"]);

  req.profileAccessContext = {
    mode: ownerId ? "authenticated" : "guest",
    channel: "external_api",
    principalId: ownerId,
    userId: ownerId,
    permissions,
    includeGuestProfiles: true,
  };
  req.profileLaunchContext = {
    mode: "external_api",
    channel: "external_api",
    userId: ownerId,
    apiKeyName: req.apiKeyName,
  };

  // Activity logging and other shared hooks can attribute external mutations to
  // the local workspace owner without requiring a browser session cookie.
  if (ownerId && !req.user) req.user = { id: ownerId, role: "owner" };
  next();
}

/**
 * External API authentication adapter.
 *
 * Business handlers are deliberately shared with /api/v1. This keeps request
 * bodies, response shapes, validation, permissions, activity logging and future
 * profile/group/proxy features in lockstep across both API surfaces.
 */
export function createExternalApiRoutes({ profilesRepository, runtimeManager = defaultRuntimeManager } = {}) {
  const router = Router();

  router.use(requireApiKey, establishExternalContext);
  router.use("/profiles", createProfileRoutes({ profilesRepository, runtimeManager }));
  router.use("/groups", groupRoutes);
  router.use("/proxy", proxyRoutes);

  return router;
}
