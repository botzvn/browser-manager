import crypto from 'node:crypto';

import { AppError } from '../../errors.js';

import type { Knex } from 'knex';
import type { DatabaseManagerLike } from '../../database.interface.js';
import type { ProxyInput, ProxyRecord, ProxyRow, ProxyUpdateInput } from './proxy.interface.js';

export type { ProxyInput, ProxyRecord, ProxyUpdateInput };

const INSERT_CHUNK_SIZE = 100;

export class ProxiesRepository {
  declare _databaseManager: Pick<DatabaseManagerLike, 'db'>;

  constructor(databaseManager: Pick<DatabaseManagerLike, 'db'>) {
    this._databaseManager = databaseManager;
  }

  get db(): Knex {
    if (!this._databaseManager.db) {
      throw new AppError('Database not initialized', 500, 'DATABASE_NOT_INITIALIZED');
    }

    return this._databaseManager.db;
  }

  async list(_options?: Record<string, unknown>): Promise<ProxyRecord[]> {
    const rows = (await this.db('proxies').where({ is_deleted: 0 }).orderBy('created_at', 'desc')) as ProxyRow[];
    return rows.map((row) => this.mapRow(row));
  }

  async get(id: string): Promise<ProxyRecord | null> {
    const row = await this.db('proxies').where({ id, is_deleted: 0 }).first<ProxyRow | undefined>();
    return row ? this.mapRow(row) : null;
  }

  async getByIds(ids: string[]): Promise<ProxyRecord[]> {
    if (!ids || ids.length === 0) return [];

    const rows = (await this.db('proxies').whereIn('id', ids).where({ is_deleted: 0 })) as ProxyRow[];
    return rows.map((row) => this.mapRow(row));
  }

  async createMany(proxies: ProxyInput[]): Promise<ProxyRecord[]> {
    if (proxies.length === 0) return [];

    const now = new Date().toISOString();
    const rows: Array<Record<string, unknown>> = [];
    const inserted: ProxyRecord[] = [];

    for (const proxy of proxies) {
      const id = proxy.id || crypto.randomUUID();

      const row = {
        id,
        cloud_synced: 0,
        country_code: proxy.countryCode ?? null,
        created_at: now,
        host: proxy.host,
        is_deleted: 0,
        latency: proxy.latency !== undefined ? proxy.latency : null,
        name: proxy.name || `${proxy.host}:${proxy.port}`,
        password: proxy.password ?? null,
        port: Number(proxy.port),
        status: proxy.status || 'ACTIVE',
        type: proxy.type || 'http',
        updated_at: now,
        username: proxy.username ?? null,
      };

      rows.push(row);

      inserted.push(
        this.mapRow({
          ...proxy,
          id,
          countryCode: proxy.countryCode ?? null,
          createdAt: now,
          name: row.name,
          port: row.port,
          status: row.status,
          type: row.type,
        }),
      );
    }

    const insertChunks = async (targetDb: Knex): Promise<void> => {
      for (let i = 0; i < rows.length; i += INSERT_CHUNK_SIZE) {
        await targetDb('proxies').insert(rows.slice(i, i + INSERT_CHUNK_SIZE));
      }
    };

    if (typeof this.db.transaction === 'function') {
      await this.db.transaction(async (trx) => insertChunks(trx));
    } else {
      await insertChunks(this.db);
    }

    return inserted;
  }

  async update(id: string, patch: ProxyUpdateInput): Promise<boolean> {
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) update.name = patch.name;
    if (patch.type !== undefined) update.type = patch.type;
    if (patch.host !== undefined) update.host = patch.host;
    if (patch.port !== undefined) update.port = Number(patch.port);
    if (patch.username !== undefined) update.username = patch.username ?? null;
    if (patch.password !== undefined) update.password = patch.password ?? null;
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.countryCode !== undefined) update.country_code = patch.countryCode ?? null;
    if (patch.latency !== undefined) update.latency = patch.latency !== null ? Number(patch.latency) : null;

    const changes = await this.db('proxies').where({ id, is_deleted: 0 }).update(update);

    return changes > 0;
  }

  async delete(id: string): Promise<boolean> {
    const changes = await this.db('proxies')
      .where({ id, is_deleted: 0 })
      .update({ is_deleted: 1, updated_at: new Date().toISOString() });

    return changes > 0;
  }

  mapRow(row: ProxyRow): ProxyRecord {
    return {
      countryCode: row.countryCode || undefined,
      createdAt: row.createdAt,
      host: row.host,
      id: row.id,
      latency: row.latency !== null && row.latency !== undefined ? Number(row.latency) : undefined,
      name: row.name,
      password: row.password || undefined,
      port: Number(row.port),
      status: row.status,
      type: row.type,
      username: row.username || undefined,
    };
  }
}
