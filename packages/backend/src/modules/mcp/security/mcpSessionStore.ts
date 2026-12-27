import { randomUUID } from 'node:crypto';

import type { McpSession, McpSessionOptions } from '../mcp.interface.js';

export interface McpSessionStoreOptions {
  idleTtlMs?: number | undefined;
  maxAgeMs?: number | undefined;
  maxSessions?: number | undefined;
}


function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export class McpSessionStore {
  private sessions: Map<string, McpSession>;
  private cleanupInterval: NodeJS.Timeout | null;
  private idleTtlMs: number;
  private maxAgeMs: number;
  private maxSessions: number;

  constructor(options: McpSessionStoreOptions = {}) {
    this.sessions = new Map();
    this.cleanupInterval = null;
    this.idleTtlMs = options.idleTtlMs ?? parsePositiveInt(process.env['MCP_SESSION_IDLE_TTL_MS'], 15 * 60 * 1000);
    this.maxAgeMs = options.maxAgeMs ?? parsePositiveInt(process.env['MCP_SESSION_MAX_AGE_MS'], 8 * 60 * 60 * 1000);
    this.maxSessions = options.maxSessions ?? parsePositiveInt(process.env['MCP_MAX_SESSIONS'], 32);

    this.startCleanupTask();
  }

  startCleanupTask(): void {
    this.cleanupInterval = setInterval(() => {
      this.closeExpiredSessions();
    }, 60 * 1000);

    this.cleanupInterval.unref();
  }

  createSession(options: McpSessionOptions): McpSession {
    if (this.sessions.size >= this.maxSessions) {
      throw new Error('Max MCP sessions reached');
    }

    const id = randomUUID();
    const now = Date.now();

    const session: McpSession = {
      id,
      clientInfo: options.clientInfo,
      createdAt: now,
      credentialFingerprint: options.credentialFingerprint,
      expiresAt: now + this.maxAgeMs,
      lastSeenAt: now,
      permissionsHash: options.permissionsHash,
      permissionsVersion: options.permissionsVersion,
      remoteIp: options.remoteIp,
      server: options.server,
      tenantId: options.tenantId,
      transport: options.transport,
      userId: options.userId,
    };

    this.sessions.set(id, session);
    return session;
  }

  getSession(id: string): McpSession | undefined {
    return this.sessions.get(id);
  }

  touchSession(id: string): void {
    const session = this.sessions.get(id);
    if (session) {
      session.lastSeenAt = Date.now();
    }
  }

  deleteSession(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;

    this._closeSession(session);
    this.sessions.delete(id);
    return true;
  }

  closeExpiredSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      const isIdleExpired = now - session.lastSeenAt > this.idleTtlMs;
      const isAbsoluteExpired = now > session.expiresAt;

      if (isIdleExpired || isAbsoluteExpired) {
        this._closeSession(session);
        this.sessions.delete(id);
      }
    }
  }

  closeAllSessions(): void {
    for (const [, session] of this.sessions.entries()) {
      this._closeSession(session);
    }
    this.sessions.clear();
  }

  _closeSession(session: McpSession): void {
    try {
      if (session.transport && typeof session.transport.close === 'function') {
        session.transport.close();
      }
    } catch (err) {
      console.error(`Error closing transport for session ${session.id}:`, err);
    }

    try {
      if (session.server && typeof session.server.close === 'function') {
        session.server.close();
      }
    } catch (err) {
      console.error(`Error closing server for session ${session.id}:`, err);
    }
  }

  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.closeAllSessions();
  }
}

export const mcpSessionStore = new McpSessionStore();
