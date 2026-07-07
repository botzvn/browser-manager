import { logger as getLogger } from "../../utils/logger.js";

const logger = getLogger("core");
export class SettingsRepository {
  constructor(databaseManager) {
    this._databaseManager = databaseManager;
    this._cache = new Map();
  }

  get db() {
    return this._databaseManager.db;
  }

  async load() {
    try {
      if (!this.db) return this;
      const rows = await this.db("settings");
      for (const row of rows) {
        this._cache.set(row.key, row.value);
      }
    } catch (err) {
      logger.error("[SettingsRepository] Failed to load settings:", err.message);
    }
    return this;
  }

  async get(key, defaultValue = null) {
    if (this._cache.has(key)) {
      return this._cache.get(key);
    }
    try {
      if (!this.db) return defaultValue;
      const row = await this.db("settings").where({ key }).first();
      if (row) {
        this._cache.set(key, row.value);
        return row.value;
      }
    } catch (err) {
      logger.warn(`[SettingsRepository] Failed to get setting ${key}:`, err.message);
    }
    return defaultValue;
  }

  async set(key, value) {
    const stringValue = String(value);
    const now = new Date().toISOString();
    try {
      if (!this.db) throw new Error("Database not initialized");
      const existing = await this.db("settings").where({ key }).first();
      if (existing) {
        await this.db("settings").where({ key }).update({ value: stringValue, updated_at: now });
      } else {
        await this.db("settings").insert({
          key,
          value: stringValue,
          created_at: now,
          updated_at: now,
        });
      }
      this._cache.set(key, stringValue);
    } catch (err) {
      logger.error(`[SettingsRepository] Failed to set setting ${key}:`, err.message);
    }
  }

  async setMany(settings) {
    for (const [key, value] of Object.entries(settings)) {
      await this.set(key, value);
    }
  }

  getAllCached() {
    return Object.fromEntries(this._cache.entries());
  }
}
