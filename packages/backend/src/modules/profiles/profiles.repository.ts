import crypto from 'node:crypto';

import { config } from '../../config.js';
import { AppError } from '../../errors.js';
import { readString } from '../../db/database-value.js';
import { hasPermission } from '../../common/permissions.js';
import { createProfilePatch, createProfileValues } from './profiles.schema.js';
import { computeCreateFingerprint, computeUpdateFingerprint } from './profiles.service.js';
import { encodeProfilePatch, encodeProfileRow, mapProfileRow } from './profiles.schema.js';

import type { Knex } from 'knex';
import type { DatabaseManagerLike } from '../../database.interface.js';
import type { ProfileAccessContext, ProfileData } from './profiles.interface.js';
import type { ProfileListOptions, ProfileRecord, ProfileRow } from './profiles.interface.js';

const RUNTIME_MODES: ReadonlySet<string> = new Set(['native_context', 'dedicated_process']);
const NATIVE_DISPLAY_STRATEGIES: ReadonlySet<string> = new Set(['isolated_slots', 'virtual_monitors']);

export class ProfilesRepository {
  declare _databaseManager: Pick<DatabaseManagerLike, 'db'>;

  constructor(databaseManager: Pick<DatabaseManagerLike, 'db'>) {
    this._databaseManager = databaseManager;
  }

  get db(): Knex<ProfileRow> {
    if (!this._databaseManager.db) {
      throw new AppError('Database not initialized', 500, 'DATABASE_NOT_INITIALIZED');
    }

    return this._databaseManager.db;
  }

  async load(): Promise<this> {
    return this;
  }

  #applyAccessFilter<TQuery extends Knex.QueryBuilder>(query: TQuery, accessContext?: ProfileAccessContext): TQuery {
    if (!accessContext) return query;

    if (accessContext.mode === 'guest') {
      query.andWhere({ profile_scope: 'guest' });
    } else {
      query.andWhere((builder) => {
        const applyWorkspaceFilter = (workspaceQuery: Knex.QueryBuilder): void => {
          workspaceQuery.where({ profile_scope: 'workspace' });
          const hasAccessAll = hasPermission(accessContext.permissions, 'profiles:access_all');
          if (!hasAccessAll && accessContext.userId) {
            workspaceQuery.andWhere({ owner_user_id: accessContext.userId });
          }
        };

        if (accessContext.includeGuestProfiles === true) {
          builder.where({ profile_scope: 'guest' }).orWhere(applyWorkspaceFilter);
        } else {
          applyWorkspaceFilter(builder);
        }
      });
    }

    return query;
  }

  #applyFilters<TQuery extends Knex.QueryBuilder>(query: TQuery, options: ProfileListOptions): TQuery {
    if (options.search) {
      const searchPattern = `%${String(options.search).toLowerCase()}%`;

      query.andWhere((builder) =>
        builder
          .whereRaw('lower(name) like ?', [searchPattern])
          .orWhereRaw('lower(notes) like ?', [searchPattern])
          .orWhereRaw('lower(tags) like ?', [searchPattern]),
      );
    }

    if (options.groupId) {
      if (options.groupId === 'uncategorized') {
        query.andWhere((builder) => builder.whereNull('group_id').orWhere('group_id', ''));
      } else {
        query.andWhere('group_id', options.groupId);
      }
    }

    if (options.status) {
      query.andWhere('status', options.status);
    }

    return query;
  }

  async list(accessContext: ProfileAccessContext, options: ProfileListOptions = {}): Promise<ProfileRecord[]> {
    let query = this.db('profiles').where({ is_deleted: 0 });
    query = this.#applyAccessFilter(query, accessContext);
    query = this.#applyFilters(query, options);

    const limit = Number(options.limit);
    if (Number.isFinite(limit)) query.limit(limit);

    const offset = Number(options.offset);
    if (Number.isFinite(offset)) query.offset(offset);

    const rows = await query.orderBy('created_at', 'desc');

    return rows.map(mapProfileRow);
  }

  async count(accessContext: ProfileAccessContext, options: ProfileListOptions = {}): Promise<number> {
    let query = this.db('profiles').where({ is_deleted: 0 });
    query = this.#applyAccessFilter(query, accessContext);
    query = this.#applyFilters(query, options);

    const row = await query.count<{ total?: number | string }>({ total: '*' }).first();

    return Number(row?.total ?? 0);
  }

  async get(
    accessContext: ProfileAccessContext,
    id: string,
    { includeDeleted = false }: { includeDeleted?: boolean } = {},
  ): Promise<ProfileRecord | null> {
    if (!id) return null;

    let query = this.db('profiles').where({ id });
    query = this.#applyAccessFilter(query, accessContext);
    if (!includeDeleted) query.andWhere({ is_deleted: 0 });

    const row = await query.first();

    return row ? mapProfileRow(row) : null;
  }

  async exists(accessContext: ProfileAccessContext, id: string): Promise<boolean> {
    if (!id) return false;

    let query = this.db('profiles').select('id').where({ id, is_deleted: 0 });
    query = this.#applyAccessFilter(query, accessContext);

    const row = await query.first();

    return Boolean(row);
  }

  async listTrash(
    accessContext?: ProfileAccessContext,
    options: Pick<ProfileListOptions, 'limit' | 'offset' | 'search'> = {},
  ): Promise<ProfileRecord[]> {
    let query = this.db('profiles').where({ is_deleted: 1 });
    query = this.#applyAccessFilter(query, accessContext);

    if (options.search) {
      const searchPattern = `%${String(options.search).toLowerCase()}%`;

      query.andWhere((builder) =>
        builder
          .whereRaw('lower(name) like ?', [searchPattern])
          .orWhereRaw('lower(notes) like ?', [searchPattern])
          .orWhereRaw('lower(tags) like ?', [searchPattern]),
      );
    }

    const limit = Number(options.limit);
    if (Number.isFinite(limit) && limit > 0) query.limit(limit);

    const offset = Number(options.offset);
    if (Number.isFinite(offset) && offset >= 0) query.offset(offset);

    const rows = await query.orderBy('updated_at', 'desc');

    return rows.map(mapProfileRow);
  }

  async tags(accessContext: ProfileAccessContext): Promise<string[]> {
    let query = this.db('profiles').select('tags').where({ is_deleted: 0 }).whereNotNull('tags');
    query = this.#applyAccessFilter(query, accessContext);

    const rows = await query;
    const tagSet = new Set<string>();

    for (const row of rows) {
      if (!row.tags) continue;

      const rawTags = String(row.tags).split(',');
      for (const rawTag of rawTags) {
        const trimmedTag = rawTag.trim();
        if (trimmedTag) {
          tagSet.add(trimmedTag);
        }
      }
    }

    return [...tagSet].sort();
  }

  async create(accessContext: ProfileAccessContext, input: ProfileData = {}): Promise<ProfileRecord | null> {
    if (input.runtimeMode !== undefined && !RUNTIME_MODES.has(input.runtimeMode)) {
      throw new AppError(`Invalid runtimeMode: ${input.runtimeMode}`, 400, 'INVALID_RUNTIME_MODE');
    }

    if (input.nativeDisplayStrategy !== undefined && !NATIVE_DISPLAY_STRATEGIES.has(input.nativeDisplayStrategy)) {
      throw new AppError(
        `Invalid nativeDisplayStrategy: ${input.nativeDisplayStrategy}`,
        400,
        'INVALID_NATIVE_DISPLAY_STRATEGY',
      );
    }

    const id = input.id || crypto.randomUUID();

    await this.db.transaction(async (trx) => {
      const existQuery = trx('profiles').where({ id });
      if (accessContext.mode === 'guest') {
        existQuery.andWhere({ profile_scope: 'guest' });
      } else {
        existQuery.andWhere({ profile_scope: 'workspace' });
        const hasAccessAll = hasPermission(accessContext.permissions, 'profiles:access_all');
        if (!hasAccessAll && accessContext.userId) {
          existQuery.andWhere({ owner_user_id: accessContext.userId });
        }
      }

      const existing = await existQuery.first();
      if (existing) {
        throw new Error(`Profile already exists: ${id}`);
      }

      const now = new Date().toISOString();
      const os = input.os || 'linux';
      const fingerprint = computeCreateFingerprint({ ...input, os }, config.defaultWidth, config.defaultHeight);

      let defaultResourceSavingMode = 'light';
      let defaultRenderingStrategy = 'adaptive';
      let defaultMemoryMode = 'off';
      let defaultRuntimeMode = 'dedicated_process';

      try {
        const resourceSavingModeSetting = await trx('settings').where({ key: 'default_resource_saving_mode' }).first();
        if (resourceSavingModeSetting) {
          defaultResourceSavingMode = readString(resourceSavingModeSetting.value, defaultResourceSavingMode);
        }

        const renderingStrategySetting = await trx('settings').where({ key: 'default_rendering_strategy' }).first();
        if (renderingStrategySetting) {
          defaultRenderingStrategy = readString(renderingStrategySetting.value, defaultRenderingStrategy);
        }

        const memoryModeSetting = await trx('settings').where({ key: 'default_memory_mode' }).first();
        if (memoryModeSetting) {
          defaultMemoryMode = readString(memoryModeSetting.value, defaultMemoryMode);
        }

        const runtimeModeSetting = await trx('settings').where({ key: 'default_runtime_mode' }).first();
        if (runtimeModeSetting && RUNTIME_MODES.has(runtimeModeSetting.value)) {
          defaultRuntimeMode = readString(runtimeModeSetting.value, defaultRuntimeMode);
        }
      } catch (_error) {
        /* Ignore settings query error (e.g. table doesn't exist yet before migration) */
      }

      const profile = createProfileValues({
        accessContext,
        fingerprint,
        id,
        input,
        now,
        os,
        defaults: {
          memoryMode: defaultMemoryMode,
          renderingStrategy: defaultRenderingStrategy,
          resourceSavingMode: defaultResourceSavingMode,
          runtimeMode: defaultRuntimeMode,
        },
      });

      await trx('profiles').insert(encodeProfileRow(profile));
    });

    return this.get(accessContext, id);
  }

  async update(
    accessContext: ProfileAccessContext,
    id: string,
    patch: ProfileData = {},
  ): Promise<ProfileRecord | null> {
    const existing = await this.get(accessContext, id);
    if (!existing) return null;

    const normalizedPatch = { ...patch };
    delete normalizedPatch.profileScope;
    delete normalizedPatch.ownerUserId;

    if (normalizedPatch.runtimeMode !== undefined) {
      const runtimeMode = readString(normalizedPatch.runtimeMode);
      if (!RUNTIME_MODES.has(runtimeMode)) {
        throw new AppError(`Invalid runtimeMode: ${runtimeMode}`, 400, 'INVALID_RUNTIME_MODE');
      }

      normalizedPatch.runtimeMode = runtimeMode;
    }

    if (normalizedPatch.nativeDisplayStrategy !== undefined) {
      const nativeDisplayStrategy = readString(normalizedPatch.nativeDisplayStrategy);
      if (!NATIVE_DISPLAY_STRATEGIES.has(nativeDisplayStrategy)) {
        throw new AppError(
          `Invalid nativeDisplayStrategy: ${nativeDisplayStrategy}`,
          400,
          'INVALID_NATIVE_DISPLAY_STRATEGY',
        );
      }

      normalizedPatch.nativeDisplayStrategy = nativeDisplayStrategy;
    }

    const nextFingerprint = computeUpdateFingerprint(
      existing,
      normalizedPatch,
      config.defaultWidth,
      config.defaultHeight,
    );

    const update = createProfilePatch({
      fingerprint: nextFingerprint,
      patch: normalizedPatch,
      updatedAt: new Date().toISOString(),
    });

    await this.db('profiles').where({ id }).update(encodeProfilePatch(update));

    return this.get(accessContext, id);
  }

  async updateStatus(accessContext: ProfileAccessContext, id: string, status: string): Promise<void> {
    await this.db('profiles').where({ id }).update({ status, updated_at: new Date().toISOString() });
  }

  async delete(accessContext: ProfileAccessContext, id: string): Promise<boolean> {
    const existing = await this.get(accessContext, id);
    if (!existing) return false;

    const changes = await this.db('profiles')
      .where({ id, is_deleted: 0 })
      .update({ status: 'stopped', is_deleted: 1, updated_at: new Date().toISOString() });

    return changes > 0;
  }

  async restore(accessContext: ProfileAccessContext, id: string): Promise<boolean> {
    const existing = await this.get(accessContext, id, { includeDeleted: true });
    if (!existing) return false;

    let changes = 0;

    await this.db.transaction(async (trx) => {
      changes = await trx('profiles')
        .where({ id, is_deleted: 1 })
        .update({ is_deleted: 0, updated_at: new Date().toISOString() });
    });

    return changes > 0;
  }

  async forceDelete(accessContext: ProfileAccessContext, id: string): Promise<boolean> {
    const existing = await this.get(accessContext, id, { includeDeleted: true });
    if (!existing) return false;

    const changes = await this.db('profiles').where({ id }).delete();

    return changes > 0;
  }

  async forceDeleteBatch(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    return this.db('profiles').whereIn('id', ids).delete();
  }

  async getCounts(accessContext?: ProfileAccessContext): Promise<{ active: number; trash: number }> {
    let activeQuery = this.db('profiles').where({ is_deleted: 0 });
    let trashQuery = this.db('profiles').where({ is_deleted: 1 });
    if (accessContext) {
      activeQuery = this.#applyAccessFilter(activeQuery, accessContext);
      trashQuery = this.#applyAccessFilter(trashQuery, accessContext);
    }

    const [activeResult, trashResult] = await Promise.all([
      activeQuery.count<{ count: string | number }[]>({ count: '*' }),
      trashQuery.count<{ count: string | number }[]>({ count: '*' }),
    ]);

    const activeCount = Number(activeResult[0]?.count ?? 0);
    const trashCount = Number(trashResult[0]?.count ?? 0);

    return { active: activeCount, trash: trashCount };
  }

  async getForRuntimeRecovery(ids: string[]): Promise<ProfileRecord[]> {
    if (ids.length === 0) return [];

    const rows = await this.db('profiles').whereIn('id', ids).where({ is_deleted: 0 });

    return rows.filter((row) => typeof row.id === 'string').map(mapProfileRow);
  }

  async markRecoveredRunning(ids: string[]): Promise<void> {
    if (ids.length === 0) return;

    await this.db('profiles').whereIn('id', ids).update({ status: 'running', updated_at: new Date().toISOString() });
  }
}
