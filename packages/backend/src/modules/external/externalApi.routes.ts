import { Router } from "express";
import { timingSafeEqual } from "node:crypto";

import { config } from "../../config.js";
import proxyRoutes from "../proxy/proxy.routes.js";
import groupRoutes from "../groups/groups.routes.js";
import { AppError, AuthError } from "../../errors.js";
import { createProfileRoutes } from "../profiles/profiles.routes.js";
import { runtimeManager as defaultRuntimeManager } from "../../context.js";

const INSECURE_PLACEHOLDER_KEYS = new Set(["change_me_external_api_key", "YOUR_API_KEY"]);

type NextFunction = (error?: unknown) => void;

interface ExternalRequest {
  apiKeyName?: string;
  apiKeyPermissions?: string[];
  externalApiOwnerId?: string | null;
  headers: Record<string, string | string[] | undefined>;
  profileAccessContext?: {
    channel: "external_api";
    includeGuestProfiles: true;
    mode: "authenticated" | "guest";
    permissions: Set<string>;
    principalId: string | null;
    userId: string | null;
  };
  profileLaunchContext?: {
    apiKeyName?: string | undefined;
    channel: "external_api";
    mode: "external_api";
    userId: string | null;
  };
  user?: {
    id: string;
    role: string;
  };
}

interface ExternalRouteOptions {
  profilesRepository?: unknown;
  runtimeManager?: typeof defaultRuntimeManager;
}


function safeEqual(left: unknown, right: unknown): boolean {
  if (typeof left !== "string" || typeof right !== "string" || !left || !right) return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}


function requireApiKey(req: ExternalRequest, _res: unknown, next: NextFunction): void {
  const rawApiKey = req.headers["x-api-key"];
  const apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : rawApiKey;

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


function establishExternalContext(req: ExternalRequest, _res: unknown, next: NextFunction): void {
  const ownerId = req.externalApiOwnerId || null;
  const permissions = new Set(req.apiKeyPermissions || ["*"]);

  req.profileAccessContext = {
    permissions,
    channel: "external_api",
    includeGuestProfiles: true,
    mode: ownerId ? "authenticated" : "guest",
    principalId: ownerId,
    userId: ownerId,
  };

  req.profileLaunchContext = {
    mode: "external_api",
    channel: "external_api",
    userId: ownerId,
    apiKeyName: req.apiKeyName,
  };

  // Attribute external mutations to the local workspace owner when available.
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
export function createExternalApiRoutes(options?: ExternalRouteOptions) {
  const profilesRepository = options?.profilesRepository;
  const runtimeManager = options?.runtimeManager ?? defaultRuntimeManager;
  const router = Router();

  router.use(requireApiKey, establishExternalContext);
  router.use("/profiles", createProfileRoutes({ profilesRepository, runtimeManager }));
  router.use("/groups", groupRoutes);
  router.use("/proxy", proxyRoutes);

  return router;
}
