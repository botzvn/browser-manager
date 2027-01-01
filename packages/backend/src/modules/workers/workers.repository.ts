import { randomUUID } from 'node:crypto';

import { AppError } from '../../errors.js';

import type { Knex } from 'knex';
import type { DatabaseManagerLike } from '../../database.interface.js';
import type { BrowserWorkerRow, BrowserWorkerSource, BrowserWorkerWithSecret } from './workers.interface.js';
import type { CreateBrowserWorkerInput, PublicBrowserWorker, UpdateBrowserWorkerInput } from './workers.interface.js';


function parseLabels(raw: unknown): Record<string, boolean | number | string> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, boolean | number | string>)
      : {};
  } catch {
    return {};
  }
}


function normalizeSource(raw: unknown): BrowserWorkerSource {
  if (raw === 'env' || raw === 'join' || raw === 'settings' || raw === 'ui') {
    return raw;
  }

  return 'ui';
}


function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();

    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}


function toWithSecret(row: BrowserWorkerRow): BrowserWorkerWithSecret {
  return {
    createdAt: row.createdAt,
    id: row.id,
    isDefault: Boolean(Number(row.isDefault)),
    labels: parseLabels(row.labelsJson),
    maxSessions: Math.max(1, Number(row.maxSessions || 5)),
    name: row.name,
    source: normalizeSource(row.source),
    token: row.token ? String(row.token) : '',
    updatedAt: row.updatedAt,
    url: row.url,
  };
}


export function toPublicWorker(worker: BrowserWorkerWithSecret): PublicBrowserWorker {
  return {
    createdAt: worker.createdAt,
    hasToken: Boolean(worker.token),
    id: worker.id,
    isDefault: worker.isDefault,
    labels: worker.labels,
    maxSessions: worker.maxSessions,
    name: worker.name,
    placement: isLoopbackUrl(worker.url) ? 'loopback' : 'remote',
    source: worker.source,
    updatedAt: worker.updatedAt,
    url: worker.url,
  };
}


export class WorkersRepository {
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

  async count(): Promise<number> {
    const row = (await this.db('browser_workers').count({ count: '*' }).first()) as
      | { count?: number | string; 'count(*)'?: number | string }
      | undefined;

    return Number(row?.count ?? row?.['count(*)'] ?? 0);
  }

  async listWithSecrets(): Promise<BrowserWorkerWithSecret[]> {
    const rows = (await this.db('browser_workers')
      .orderBy('is_default', 'desc')
      .orderBy('created_at', 'asc')) as BrowserWorkerRow[];

    return rows.map(toWithSecret);
  }

  async listPublic(): Promise<PublicBrowserWorker[]> {
    const rows = await this.listWithSecrets();

    return rows.map(toPublicWorker);
  }

  async getWithSecret(id: string): Promise<BrowserWorkerWithSecret | null> {
    const row = (await this.db('browser_workers').where({ id }).first()) as BrowserWorkerRow | undefined;

    return row ? toWithSecret(row) : null;
  }

  async getPublic(id: string): Promise<PublicBrowserWorker | null> {
    const worker = await this.getWithSecret(id);

    return worker ? toPublicWorker(worker) : null;
  }

  async getDefaultWithSecret(): Promise<BrowserWorkerWithSecret | null> {
    const row = (await this.db('browser_workers')
      .orderBy('is_default', 'desc')
      .orderBy('created_at', 'asc')
      .first()) as BrowserWorkerRow | undefined;

    return row ? toWithSecret(row) : null;
  }

  async create(input: CreateBrowserWorkerInput): Promise<BrowserWorkerWithSecret> {
    const id = input.id?.trim() || `w-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const existingCount = await this.count();
    const shouldBeDefault = input.isDefault === true || existingCount === 0;

    if (shouldBeDefault) {
      await this.db('browser_workers').update({ is_default: 0 });
    }

    await this.db('browser_workers').insert({
      created_at: now,
      id,
      is_default: shouldBeDefault ? 1 : 0,
      labels_json: JSON.stringify(input.labels ?? {}),
      max_sessions: Math.max(1, Math.min(100, Math.trunc(input.maxSessions ?? 5))),
      name: input.name.trim(),
      source: input.source ?? 'ui',
      token: input.token?.trim() || null,
      updated_at: now,
      url: input.url.trim().replace(/\/+$/u, ''),
    });

    const created = await this.getWithSecret(id);
    if (!created) {
      throw new AppError('Failed to create browser worker', 500, 'WORKER_CREATE_FAILED');
    }

    return created;
  }

  async update(id: string, input: UpdateBrowserWorkerInput): Promise<BrowserWorkerWithSecret | null> {
    const existing = await this.getWithSecret(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    const updates: Record<string, unknown> = { updated_at: now };

    if (input.name !== undefined) updates.name = input.name.trim();
    if (input.url !== undefined) updates.url = input.url.trim().replace(/\/+$/u, '');
    if (input.maxSessions !== undefined) {
      updates.max_sessions = Math.max(1, Math.min(100, Math.trunc(input.maxSessions)));
    }
    if (input.labels !== undefined) updates.labels_json = JSON.stringify(input.labels);
    if (input.source !== undefined) updates.source = input.source;

    if (input.clearToken) {
      updates.token = null;
    } else if (input.token !== undefined && input.token.trim()) {
      updates.token = input.token.trim();
    }

    if (input.isDefault === true) {
      await this.db('browser_workers').update({ is_default: 0 });
      updates.is_default = 1;
    } else if (input.isDefault === false) {
      updates.is_default = 0;
    }

    await this.db('browser_workers').where({ id }).update(updates);

    return this.getWithSecret(id);
  }

  async upsert(input: CreateBrowserWorkerInput): Promise<BrowserWorkerWithSecret> {
    const id = input.id?.trim();
    if (id) {
      const existing = await this.getWithSecret(id);
      if (existing) {
        const updated = await this.update(id, {
          isDefault: input.isDefault,
          labels: input.labels,
          maxSessions: input.maxSessions,
          name: input.name,
          source: input.source,
          token: input.token,
          url: input.url,
        });

        if (updated) return updated;
      }
    }

    return this.create(input);
  }

  async delete(id: string): Promise<boolean> {
    const existing = await this.getWithSecret(id);
    if (!existing) return false;

    const deleted = await this.db('browser_workers').where({ id }).delete();
    if (deleted > 0 && existing.isDefault) {
      const next = (await this.db('browser_workers').orderBy('created_at', 'asc').first()) as
        | BrowserWorkerRow
        | undefined;

      if (next) {
        await this.db('browser_workers').where({ id: next.id }).update({ is_default: 1 });
      }
    }

    return deleted > 0;
  }
}
