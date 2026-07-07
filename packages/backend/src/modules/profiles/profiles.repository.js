import path from "node:path";
import crypto from "node:crypto";

import { config } from "../../config.js";
import { safeJson, setIfPresent } from "../../utils/common.js";
import {
  computeCreateFingerprint,
  computeUpdateFingerprint,
  mapOldPerformanceMode,
  normalizeMemoryMode,
  normalizeRenderingMode,
  normalizeRenderingStrategy,
  normalizeResourceSavingMode,
  stripChromiumManagedFingerprintFields,
} from "./profiles.service.js";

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

export class ProfilesRepository {
  constructor(databaseManager) {
    this._databaseManager = databaseManager;
  }

  get db() {
    return this._databaseManager.db;
  }

  async load() {
    return this;
  }

  #applyAccessFilter(query, accessContext) {
    if (accessContext.mode === "guest") {
      query.andWhere({ profile_scope: "guest" });
    } else {
      query.andWhere((b) => {
        const applyWorkspaceFilter = (workspaceQuery) => {
          workspaceQuery.where({ profile_scope: "workspace" });
          const hasAccessAll = hasPermission(accessContext.permissions, "profiles:access_all");
          if (!hasAccessAll && accessContext.userId) {
            workspaceQuery.andWhere({ owner_user_id: accessContext.userId });
          }
        };

        if (accessContext.includeGuestProfiles === true) {
          b.where({ profile_scope: "guest" }).orWhere(applyWorkspaceFilter);
        } else {
          applyWorkspaceFilter(b);
        }
      });
    }
    return query;
  }

  #applyFilters(query, options) {
    if (options.search) {
      const s = `%${String(options.search).toLowerCase()}%`;
      query.andWhere((b) => b.whereRaw("lower(name) like ?", [s]).orWhereRaw("lower(notes) like ?", [s]).orWhereRaw("lower(tags) like ?", [s]));
    }
    if (options.groupId) {
      if (options.groupId === "uncategorized") {
        query.andWhere((b) => b.whereNull("group_id").orWhere("group_id", ""));
      } else {
        query.andWhere("group_id", options.groupId);
      }
    }
    if (options.status) query.andWhere("status", options.status);
    return query;
  }

  async list(accessContext, options = {}) {
    let query = this.db("profiles").where({ is_deleted: 0 });
    query = this.#applyAccessFilter(query, accessContext);
    query = this.#applyFilters(query, options);
    if (Number.isFinite(Number(options.limit))) query.limit(Number(options.limit));
    if (Number.isFinite(Number(options.offset))) query.offset(Number(options.offset));
    const rows = await query.orderBy("created_at", "desc");
    return rows.map((row) => this.mapRow(row));
  }

  async count(accessContext, options = {}) {
    let query = this.db("profiles").where({ is_deleted: 0 });
    query = this.#applyAccessFilter(query, accessContext);
    query = this.#applyFilters(query, options);
    const row = await query.count({ total: "*" }).first();
    return Number(row?.total || 0);
  }

  async get(accessContext, id, { includeDeleted = false } = {}) {
    if (!id) return null;
    let query = this.db("profiles").where({ id });
    query = this.#applyAccessFilter(query, accessContext);
    if (!includeDeleted) query.andWhere({ is_deleted: 0 });
    const row = await query.first();
    return row ? this.mapRow(row) : null;
  }

  async listTrash(accessContext, options = {}) {
    let query = this.db("profiles").where({ is_deleted: 1 });
    query = this.#applyAccessFilter(query, accessContext);
    if (options.search) {
      const s = `%${String(options.search).toLowerCase()}%`;
      query.andWhere((b) => b.whereRaw("lower(name) like ?", [s]).orWhereRaw("lower(notes) like ?", [s]).orWhereRaw("lower(tags) like ?", [s]));
    }
    const rows = await query.orderBy("updated_at", "desc");
    return rows.map((row) => this.mapRow(row));
  }

  async tags(accessContext) {
    let query = this.db("profiles").select("tags").where({ is_deleted: 0 }).whereNotNull("tags");
    query = this.#applyAccessFilter(query, accessContext);
    const rows = await query;
    const tags = new Set();
    for (const row of rows) {
      String(row.tags || "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .forEach((item) => tags.add(item));
    }
    return [...tags].sort();
  }

  async create(accessContext, input = {}) {
    const id = input.id || crypto.randomUUID();

    await this.db.transaction(async (trx) => {
      let existQuery = trx("profiles").where({ id });
      if (accessContext.mode === "guest") {
        existQuery.andWhere({ profile_scope: "guest" });
      } else {
        existQuery.andWhere({ profile_scope: "workspace" });
        const hasAccessAll = hasPermission(accessContext.permissions, "profiles:access_all");
        if (!hasAccessAll && accessContext.userId) {
          existQuery.andWhere({ owner_user_id: accessContext.userId });
        }
      }
      const existing = await existQuery.first();
      if (existing) {
        throw new Error(`Profile already exists: ${id}`);
      }

      const now = new Date().toISOString();
      const os = input.os || "linux";

      const fingerprint = computeCreateFingerprint({ ...input, os }, config.defaultWidth, config.defaultHeight);
      const botzvnConfigPath = input.botzvnConfigPath || null;

      const profileScope = accessContext.mode === "authenticated" ? "workspace" : "guest";
      const ownerUserId = accessContext.mode === "authenticated" ? accessContext.userId : null;

      let defaultResourceSavingMode = "light";
      let defaultRenderingStrategy = "adaptive";
      try {
        const rsModeSetting = await trx("settings").where({ key: "default_resource_saving_mode" }).first();
        if (rsModeSetting) defaultResourceSavingMode = rsModeSetting.value;
        const rsStratSetting = await trx("settings").where({ key: "default_rendering_strategy" }).first();
        if (rsStratSetting) defaultRenderingStrategy = rsStratSetting.value;
      } catch (err) {
        /* Ignore settings query error (e.g. table doesn't exist yet before migration) */
      }

      const row = {
        id,
        name: input.name || id,
        os,
        browser_type: input.browserType || "botzvn",
        proxy_type: input.proxy?.type || null,
        proxy_host: input.proxy?.host || null,
        proxy_port: input.proxy?.port || null,
        proxy_username: input.proxy?.username || null,
        proxy_password: input.proxy?.password || null,
        proxy_reset_url: input.proxyResetUrl || null,
        platform_url: input.platformUrl || "",
        platform_tabs: input.platformTabs || null,
        platform_username: input.platformUsername || null,
        platform_password: input.platformPassword || null,
        platform_2fa: input.platform2fa || null,
        fingerprint: JSON.stringify(fingerprint),
        cookies: JSON.stringify(Array.isArray(input.cookies) ? input.cookies : []),
        startup_args: JSON.stringify(input.startupArgs || []),
        resource_saving_mode: input.resourceSavingMode !== undefined && input.resourceSavingMode !== null ? normalizeResourceSavingMode(input.resourceSavingMode) : defaultResourceSavingMode,
        rendering_mode: normalizeRenderingMode(input.renderingMode),
        rendering_strategy: normalizeRenderingStrategy(input.renderingStrategy || defaultRenderingStrategy),
        memory_mode: normalizeMemoryMode(input.memoryMode),
        notes: input.notes || "",
        tags: input.tags || "",
        status: "stopped",
        user_agent: input.userAgent || fingerprint.navigator?.userAgent || null,
        is_deleted: 0,
        group_id: input.groupId || null,
        user_data_dir: input.userDataDir || path.join(config.profilesDir, id),
        botzvn_config_path: botzvnConfigPath,
        botzvn_token: input.botzvnToken || null,
        profile_scope: profileScope,
        owner_user_id: ownerUserId,
        cloud_synced: 0,
        created_at: now,
        updated_at: now,
      };

      await trx("profiles").insert(row);
    });

    return await this.get(accessContext, id);
  }

  async update(accessContext, id, patch = {}) {
    const existing = await this.get(accessContext, id);
    if (!existing) return null;

    const normalizedPatch = { ...patch };
    delete normalizedPatch.profileScope;
    delete normalizedPatch.ownerUserId;

    const nextFingerprint = computeUpdateFingerprint(existing, normalizedPatch, config.defaultWidth, config.defaultHeight);

    const update = { updated_at: new Date().toISOString() };
    setIfPresent(update, "name", normalizedPatch.name);
    setIfPresent(update, "os", normalizedPatch.os);
    setIfPresent(update, "browser_type", normalizedPatch.browserType);
    setIfPresent(update, "proxy_type", normalizedPatch.proxy?.type);
    setIfPresent(update, "proxy_host", normalizedPatch.proxy?.host);
    setIfPresent(update, "proxy_port", normalizedPatch.proxy?.port);
    setIfPresent(update, "proxy_username", normalizedPatch.proxy?.username);
    setIfPresent(update, "proxy_password", normalizedPatch.proxy?.password);
    setIfPresent(update, "proxy_reset_url", normalizedPatch.proxyResetUrl);
    setIfPresent(update, "platform_url", normalizedPatch.platformUrl);
    setIfPresent(update, "platform_tabs", normalizedPatch.platformTabs);
    setIfPresent(update, "platform_username", normalizedPatch.platformUsername);
    setIfPresent(update, "platform_password", normalizedPatch.platformPassword);
    setIfPresent(update, "platform_2fa", normalizedPatch.platform2fa);
    setIfPresent(update, "notes", normalizedPatch.notes);
    setIfPresent(update, "tags", normalizedPatch.tags);
    setIfPresent(update, "group_id", normalizedPatch.groupId);
    setIfPresent(update, "user_agent", normalizedPatch.userAgent || nextFingerprint?.navigator?.userAgent);
    setIfPresent(update, "user_data_dir", normalizedPatch.userDataDir);
    setIfPresent(update, "botzvn_config_path", normalizedPatch.botzvnConfigPath);
    setIfPresent(update, "botzvn_token", normalizedPatch.botzvnToken);
    if (normalizedPatch.resourceSavingMode !== undefined) {
      update.resource_saving_mode = normalizeResourceSavingMode(normalizedPatch.resourceSavingMode);
    }
    if (normalizedPatch.renderingMode !== undefined) {
      update.rendering_mode = normalizeRenderingMode(normalizedPatch.renderingMode);
    }
    if (normalizedPatch.renderingStrategy !== undefined) {
      update.rendering_strategy = normalizeRenderingStrategy(normalizedPatch.renderingStrategy);
    }
    if (normalizedPatch.memoryMode !== undefined) {
      update.memory_mode = normalizeMemoryMode(normalizedPatch.memoryMode);
    }

    if (nextFingerprint) update.fingerprint = JSON.stringify(nextFingerprint);
    if (normalizedPatch.cookies) update.cookies = JSON.stringify(normalizedPatch.cookies);
    const nextStartupArgs = normalizedPatch.startupArgs;
    if (Array.isArray(nextStartupArgs)) {
      update.startup_args = JSON.stringify(nextStartupArgs);
    }

    await this.db("profiles").where({ id }).update(update);
    return await this.get(accessContext, id);
  }

  async updateStatus(accessContext, id, status) {
    await this.db("profiles").where({ id }).update({ status, updated_at: new Date().toISOString() });
  }

  async delete(accessContext, id) {
    const existing = await this.get(accessContext, id);
    if (!existing) return false;
    const changes = await this.db("profiles").where({ id, is_deleted: 0 }).update({ status: "stopped", is_deleted: 1, updated_at: new Date().toISOString() });
    return changes > 0;
  }

  async restore(accessContext, id) {
    const existing = await this.get(accessContext, id, { includeDeleted: true });
    if (!existing) return false;

    let changes = 0;
    await this.db.transaction(async (trx) => {
      changes = await trx("profiles").where({ id, is_deleted: 1 }).update({ is_deleted: 0, updated_at: new Date().toISOString() });
    });

    return changes > 0;
  }

  async forceDelete(accessContext, id) {
    const existing = await this.get(accessContext, id, { includeDeleted: true });
    if (!existing) return false;
    const changes = await this.db("profiles").where({ id }).delete();
    return changes > 0;
  }

  mapRow(row) {
    const fingerprint = stripChromiumManagedFingerprintFields(safeJson(row.fingerprint, {}));
    const cookies = safeJson(row.cookies, []);
    const launchArgs = safeJson(row.startupArgs, []);
    const screen = {
      width: fingerprint.screen?.width || config.defaultWidth,
      height: fingerprint.screen?.height || config.defaultHeight,
    };
    return {
      id: row.id,
      name: row.name,
      os: row.os,
      browserType: row.browserType,
      proxyType: row.proxyType,
      proxyHost: row.proxyHost,
      proxyPort: row.proxyPort,
      proxyUsername: row.proxyUsername,
      proxyPassword: row.proxyPassword,
      proxyResetUrl: row.proxyResetUrl,
      platformUrl: row.platformUrl,
      platformTabs: row.platformTabs,
      platformUsername: row.platformUsername,
      platformPassword: row.platformPassword,
      platform2fa: row.platform2fa,
      fingerprint,
      cookies,
      startupArgs: launchArgs,
      resourceSavingMode: row.resourceSavingMode ? normalizeResourceSavingMode(row.resourceSavingMode) : mapOldPerformanceMode(row.performanceMode),
      renderingMode: normalizeRenderingMode(row.renderingMode),
      renderingStrategy: normalizeRenderingStrategy(row.renderingStrategy),
      memoryMode: normalizeMemoryMode(row.memoryMode),
      notes: row.notes || "",
      tags: row.tags || "",
      status: row.status,
      userAgent: row.userAgent,
      groupId: row.groupId,
      isDeleted: Boolean(row.isDeleted),
      userDataDir: row.userDataDir || path.join(config.profilesDir, row.id),
      screen,
      url: row.platformUrl || "",
      proxy: row.proxyHost
        ? {
            type: row.proxyType || "http",
            host: row.proxyHost,
            port: row.proxyPort,
            username: row.proxyUsername,
            password: row.proxyPassword,
          }
        : null,
      launchArgs,
      botzvnConfigPath: row.botzvnConfigPath || null,
      botzvnToken: row.botzvnToken || null,
      profileScope: row.profileScope || "guest",
      ownerUserId: row.ownerUserId || null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
