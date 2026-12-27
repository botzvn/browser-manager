import { logger as getLogger } from '../../utils/logger.js';

import type { Knex } from 'knex';
import type { DatabaseManagerLike } from '../../database.interface.js';
import type { SettingsCache, SettingsDictionary, SettingsRow } from './settings.interface.js';

const logger = getLogger('core');

export class SettingsRepository {
  declare _cache: Map<string, string>;
  declare _databaseManager: Partial<Pick<DatabaseManagerLike, 'db'>>;

  constructor(databaseManager: Partial<Pick<DatabaseManagerLike, 'db'>>) {
    this._databaseManager = databaseManager;
    this._cache = new Map();
  }

  get db(): Knex | null | undefined {
    return this._databaseManager.db;
  }

  async load(): Promise<this> {
    try {
      if (!this.db) return this;

      const rows = await this.db<SettingsRow>('settings');
      for (const row of rows) {
        this._cache.set(row.key, row.value);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error('[SettingsRepository] Failed to load settings:', message);
    }

    return this;
  }

  async get(key: string, defaultValue: unknown = null): Promise<unknown> {
    if (this._cache.has(key)) return this._cache.get(key);

    try {
      if (!this.db) return defaultValue;

      const row = await this.db<SettingsRow>('settings').where({ key }).first();
      if (row) {
        this._cache.set(key, row.value);

        return row.value;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`[SettingsRepository] Failed to get setting ${key}:`, message);
    }

    return defaultValue;
  }

  async set(key: string, value: unknown): Promise<void> {
    const now = new Date().toISOString();
    const stringValue = String(value);

    try {
      if (!this.db) throw new Error('Database not initialized');

      const existing = await this.db('settings').where({ key }).first();
      if (existing) {
        await this.db('settings').where({ key }).update({
          updated_at: now,
          value: stringValue,
        });
      } else {
        await this.db('settings').insert({
          key,
          created_at: now,
          updated_at: now,
          value: stringValue,
        });
      }

      this._cache.set(key, stringValue);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`[SettingsRepository] Failed to set setting ${key}:`, message);
    }
  }

  async setMany(settings: SettingsDictionary): Promise<void> {
    for (const [key, value] of Object.entries(settings)) {
      await this.set(key, value);
    }
  }

  getAllCached(): SettingsCache {
    return Object.fromEntries(this._cache.entries());
  }
}
