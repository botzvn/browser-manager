import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';

import { mcpApiKeyRepository } from '../repositories/mcpApiKey.repository.js';

import type { McpApiKeyRepository } from '../repositories/mcpApiKey.repository.js';
import type { ListMcpApiKeysInput, McpApiKeyListItem, McpApiKeyRow } from '../mcp.interface.js';
import type { CreateMcpApiKeyInput, CreateMcpApiKeyResult, GeneratedKeyParts } from '../mcp.interface.js';
import type { RevokeMcpApiKeyInput, RotateMcpApiKeyInput, VerifiedKeyPayload } from '../mcp.interface.js';

const KEY_PREFIX = 'bzmcp_';
const DEFAULT_CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 1_000;

interface CachedKeyEntry {
  cachedAt: number;
  record: McpApiKeyRow | null;
}

export interface McpApiKeyServiceOptions {
  cacheTtlMs?: number | undefined;
  getSecret?: (() => string | undefined) | undefined;
  repo?: McpApiKeyRepository | undefined;
}


function generateKeyParts(): GeneratedKeyParts {
  const publicPrefix = crypto.randomBytes(9).toString('hex');
  const secretPart = crypto.randomBytes(32).toString('base64url');
  const plaintextKey = `${KEY_PREFIX}${publicPrefix}_${secretPart}`;
  return { plaintextKey, publicPrefix };
}


function parsePermissions(raw: string | string[]): string[] {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export class McpApiKeyService {
  private readonly cache = new Map<string, CachedKeyEntry>();
  private readonly cacheTtlMs: number;
  private getSecretFn: () => string | undefined;
  private readonly repo: McpApiKeyRepository;

  constructor(options: McpApiKeyServiceOptions = {}) {
    this.repo = options.repo ?? mcpApiKeyRepository;
    this.cacheTtlMs = Math.max(0, options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS);
    this.getSecretFn = options.getSecret ?? (() => process.env['MCP_API_KEY_SECRET']);
  }

  configureSecretProvider(getSecret: () => string | undefined): void {
    this.getSecretFn = getSecret;
  }

  invalidatePrefix(prefix?: string | null): void {
    if (!prefix) return;
    this.cache.delete(prefix);
  }

  clearCache(): void {
    this.cache.clear();
  }

  private hashKey(plaintextKey: string): string {
    const secret = this.getSecretFn()?.trim();
    if (!secret) {
      throw new Error('MCP_API_KEY_SECRET is not configured');
    }

    return crypto.createHmac('sha256', secret).update(plaintextKey).digest('hex');
  }

  private setCache(prefix: string, record: McpApiKeyRow | null): void {
    if (this.cacheTtlMs <= 0) return;
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(prefix, { cachedAt: Date.now(), record });
  }

  private async getRecordByPrefix(prefix: string): Promise<McpApiKeyRow | null> {
    if (this.cacheTtlMs > 0) {
      const cached = this.cache.get(prefix);
      if (cached && Date.now() - cached.cachedAt < this.cacheTtlMs) {
        return cached.record;
      }
      if (cached) {
        this.cache.delete(prefix);
      }
    }

    const record = await this.repo.findByPrefix(prefix);
    this.setCache(prefix, record);
    return record;
  }

  async createKey({
    allowedPermissions,
    expiresAt,
    name,
    ownerUserId,
  }: CreateMcpApiKeyInput): Promise<CreateMcpApiKeyResult> {
    const { plaintextKey, publicPrefix } = generateKeyParts();
    const keyHash = this.hashKey(plaintextKey);
    const expires = expiresAt || new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

    const newKey = await this.repo.insert({
      name,
      allowed_permissions: allowedPermissions || [],
      expires_at: expires,
      id: uuidv4(),
      key_hash: keyHash,
      key_prefix: publicPrefix,
      owner_user_id: ownerUserId,
    });

    if (newKey) {
      this.setCache(publicPrefix, newKey);
    }

    return {
      plaintextKey,
      key: newKey,
    };
  }

  async listKeys({ ownerUserId }: ListMcpApiKeysInput): Promise<McpApiKeyListItem[]> {
    const keys = await this.repo.findByOwner(ownerUserId);

    return keys.map((key) => ({
      ...key,
      allowed_permissions: parsePermissions(key.allowed_permissions),
    }));
  }

  async revokeKey({ keyId, ownerUserId }: RevokeMcpApiKeyInput): Promise<void> {
    const revoked = await this.repo.revokeKey(keyId, ownerUserId);
    this.invalidatePrefix(revoked?.key_prefix);
  }

  async rotateKey({ keyId, ownerUserId }: RotateMcpApiKeyInput): Promise<CreateMcpApiKeyResult> {
    const existingKey = await this.repo.findById(keyId);
    if (!existingKey || existingKey.owner_user_id !== ownerUserId) {
      throw new Error('Key not found or unauthorized');
    }

    const { plaintextKey, publicPrefix } = generateKeyParts();
    const newHash = this.hashKey(plaintextKey);
    const updatedKey = await this.repo.rotateKey(keyId, ownerUserId, publicPrefix, newHash);

    this.invalidatePrefix(existingKey.key_prefix);
    if (updatedKey) {
      this.setCache(publicPrefix, updatedKey);
    }

    return {
      plaintextKey,
      key: updatedKey,
    };
  }

  async deleteKey({ keyId, ownerUserId }: RevokeMcpApiKeyInput): Promise<void> {
    const deleted = await this.repo.deleteKey(keyId, ownerUserId);
    this.invalidatePrefix(deleted?.key_prefix);
  }

  async verifyKey(plaintextKey: string): Promise<VerifiedKeyPayload | null> {
    if (!plaintextKey.startsWith(KEY_PREFIX)) {
      return null;
    }

    const rest = plaintextKey.slice(KEY_PREFIX.length);
    const sepIndex = rest.indexOf('_');
    if (sepIndex <= 0 || sepIndex === rest.length - 1) {
      return null;
    }

    const prefix = rest.slice(0, sepIndex);

    const keyRecord = await this.getRecordByPrefix(prefix);
    if (!keyRecord) {
      return null;
    }

    const expectedBuf = Buffer.from(keyRecord.key_hash, 'hex');
    const actualBuf = Buffer.from(this.hashKey(plaintextKey), 'hex');

    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return null;
    }

    if (keyRecord.revoked_at) {
      return null;
    }

    if (keyRecord.expires_at && new Date(keyRecord.expires_at) < new Date()) {
      return null;
    }

    return {
      allowedPermissions: parsePermissions(keyRecord.allowed_permissions),
      expiresAt: keyRecord.expires_at,
      fingerprint: crypto.createHash('sha256').update(`${keyRecord.id}:${keyRecord.version}`).digest('hex'),
      keyId: keyRecord.id,
      keyPrefix: keyRecord.key_prefix,
      ownerUserId: keyRecord.owner_user_id,
      version: keyRecord.version,
    };
  }

  async touchLastUsed(keyId: string): Promise<void> {
    await this.repo.touchLastUsed(keyId);
  }
}

export const mcpApiKeyService = new McpApiKeyService();
