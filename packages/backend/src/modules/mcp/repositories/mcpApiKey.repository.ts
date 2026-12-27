import { AppError } from '../../../errors.js';
import { databaseManager } from '../../../database.js';

import type { Knex } from 'knex';
import type { DatabaseManagerLike } from '../../../database.interface.js';
import type { CreateMcpApiKeyData, McpApiKeyRow } from '../mcp.interface.js';

const TABLE_NAME = 'mcp_api_keys';


function readString(raw: Record<string, unknown>, snake: string, camel: string, fallback = ''): string {
  const value = raw[snake] ?? raw[camel];
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return fallback;
  return String(value);
}


function readNullableString(raw: Record<string, unknown>, snake: string, camel: string): string | null {
  const value = raw[snake] ?? raw[camel];
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : String(value);
}


function normalizeMcpApiKeyRow(raw: Record<string, unknown> | undefined): McpApiKeyRow | null {
  if (!raw) return null;

  const permissionsRaw = raw['allowed_permissions'] ?? raw['allowedPermissions'] ?? '[]';
  const allowedPermissions = typeof permissionsRaw === 'string' ? permissionsRaw : JSON.stringify(permissionsRaw);

  return {
    allowed_permissions: allowedPermissions,
    created_at: readString(raw, 'created_at', 'createdAt'),
    expires_at: readNullableString(raw, 'expires_at', 'expiresAt'),
    id: readString(raw, 'id', 'id'),
    key_hash: readString(raw, 'key_hash', 'keyHash'),
    key_prefix: readString(raw, 'key_prefix', 'keyPrefix'),
    last_used_at: readNullableString(raw, 'last_used_at', 'lastUsedAt'),
    name: readString(raw, 'name', 'name'),
    owner_user_id: readString(raw, 'owner_user_id', 'ownerUserId'),
    revoked_at: readNullableString(raw, 'revoked_at', 'revokedAt'),
    updated_at: readString(raw, 'updated_at', 'updatedAt'),
    version: Number(raw['version'] ?? 1),
  };
}

export class McpApiKeyRepository {
  private readonly _databaseManager: Pick<DatabaseManagerLike, 'db'>;

  constructor(manager: Pick<DatabaseManagerLike, 'db'> = databaseManager) {
    this._databaseManager = manager;
  }

  get db(): Knex {
    if (!this._databaseManager.db) {
      throw new AppError('Database not initialized', 500, 'DATABASE_NOT_INITIALIZED');
    }

    return this._databaseManager.db;
  }

  private table(): Knex.QueryBuilder {
    return this.db(TABLE_NAME);
  }

  async findById(id: string): Promise<McpApiKeyRow | null> {
    const row = (await this.table().where({ id }).first()) as Record<string, unknown> | undefined;
    return normalizeMcpApiKeyRow(row);
  }

  async insert(data: CreateMcpApiKeyData): Promise<McpApiKeyRow | null> {
    const { allowed_permissions, expires_at, id, key_hash, key_prefix, name, owner_user_id } = data;
    const permissionsStr =
      typeof allowed_permissions === 'string' ? allowed_permissions : JSON.stringify(allowed_permissions);
    const now = this.db.fn.now();

    await this.table().insert({
      id,
      key_hash,
      key_prefix,
      name,
      owner_user_id,
      allowed_permissions: permissionsStr,
      created_at: now,
      expires_at: expires_at ?? null,
      updated_at: now,
      version: 1,
    });

    return this.findById(id);
  }

  async findByOwner(ownerUserId: string): Promise<McpApiKeyRow[]> {
    const rows = (await this.table()
      .where({ owner_user_id: ownerUserId })
      .orderBy('created_at', 'desc')) as Record<string, unknown>[];

    return rows.map((row) => normalizeMcpApiKeyRow(row)).filter((row): row is McpApiKeyRow => row !== null);
  }

  async findByPrefix(keyPrefix: string): Promise<McpApiKeyRow | null> {
    const row = (await this.table().where({ key_prefix: keyPrefix }).first()) as Record<string, unknown> | undefined;
    return normalizeMcpApiKeyRow(row);
  }

  async revokeKey(id: string, ownerUserId: string): Promise<McpApiKeyRow | null> {
    const existing = await this.findById(id);
    if (!existing || existing.owner_user_id !== ownerUserId) return null;

    const now = this.db.fn.now();

    await this.table().where({ id, owner_user_id: ownerUserId }).whereNull('revoked_at').update({
      revoked_at: now,
      updated_at: now,
    });

    return existing;
  }

  async rotateKey(id: string, ownerUserId: string, newPrefix: string, newHash: string): Promise<McpApiKeyRow | null> {
    await this.table().where({ id, owner_user_id: ownerUserId }).increment('version', 1).update({
      key_hash: newHash,
      key_prefix: newPrefix,
      revoked_at: null,
      updated_at: this.db.fn.now(),
    });

    return this.findById(id);
  }

  async touchLastUsed(id: string): Promise<void> {
    await this.table().where({ id }).update({
      last_used_at: this.db.fn.now(),
    });
  }

  async deleteKey(id: string, ownerUserId: string): Promise<McpApiKeyRow | null> {
    const existing = await this.findById(id);
    if (!existing || existing.owner_user_id !== ownerUserId) return null;

    await this.table().where({ id, owner_user_id: ownerUserId }).del();
    return existing;
  }
}

export const mcpApiKeyRepository = new McpApiKeyRepository();
