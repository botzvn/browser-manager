import { Router } from 'express';
import { randomUUID, timingSafeEqual } from 'node:crypto';

import { verifyMcpCredential } from './auth/mcpCredential.js';
import { createMcpServer, parseMcpToolsetMode } from './mcp.server.js';

import type { McpAdminToolsOptions } from './mcp.registry.js';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpAuthenticatedRequest, McpBrowserToolInvoker } from './mcp.interface.js';
import type { McpHttpSessionEntry, McpRequestAuth, McpSessionContext } from './mcp.interface.js';

const MAX_MCP_SESSIONS = 50;
const MCP_SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

interface BoundedMcpSessionEntry extends McpHttpSessionEntry {
  lastAccessedAt: number;
  sessionContext: McpSessionContext;
}

export interface McpRouterOptions {
  adminToolsOptions?: McpAdminToolsOptions | undefined;
  apiKey?: string | undefined;
  authMiddleware?: RequestHandler | undefined;
  credentialVerifier?: typeof verifyMcpCredential | undefined;
  enrichAuthStatus?: ((sessionContext: McpSessionContext) => Promise<Record<string, unknown> | null>) | undefined;
  getAuthStatus?: ((req: Request, res: Response) => Promise<void> | void) | undefined;
  invokeBrowserTool?: McpBrowserToolInvoker | undefined;
  onSessionClose?: ((sessionId: string) => Promise<void> | void) | undefined;
}


function safeEqual(left?: string | null, right?: string | null): boolean {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}


function extractHostname(hostHeader?: string): string {
  if (!hostHeader) return '';
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    return close > 0 ? trimmed.slice(0, close + 1) : trimmed;
  }
  const colon = trimmed.indexOf(':');
  return colon > 0 ? trimmed.slice(0, colon) : trimmed;
}


interface McpHttpReq {
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
  method?: string;
  query?: Record<string, unknown>;
}

interface McpHttpRes {
  headersSent?: boolean;
  end?(): void;
  json(body: unknown): McpHttpRes;
  sendStatus?(code: number): McpHttpRes;
  setHeader(name: string, value: string): void;
  status(code: number): McpHttpRes;
}


function readHeader(req: McpHttpReq, name: string): string | undefined {
  const raw = req.headers[name] ?? req.headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  return undefined;
}


function isLocalRequest(req: Request): boolean {
  const httpReq = req as unknown as McpHttpReq;
  const host = extractHostname(readHeader(httpReq, 'host'));
  if (host && !LOOPBACK_HOSTS.has(host)) return false;

  const originHeader = readHeader(httpReq, 'origin');
  if (originHeader) {
    try {
      const originHost = new URL(originHeader).hostname.toLowerCase();
      if (!LOOPBACK_HOSTS.has(originHost)) return false;
    } catch {
      return false;
    }
  }

  return true;
}


function createDefaultMcpAuthMiddleware(options: {
  apiKey?: string | undefined;
  credentialVerifier?: typeof verifyMcpCredential | undefined;
}): RequestHandler {
  const verifier = options.credentialVerifier ?? verifyMcpCredential;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const authMode = (process.env['BOTZVN_MCP_AUTH_MODE'] || 'local').trim().toLowerCase();

    if (authMode === 'loopback-local') {
      if (!isLocalRequest(req)) {
        res.status(403).json({ error: 'loopback-local mode accepts localhost Host/Origin only' });
        return;
      }

      (req as McpAuthenticatedRequest).auth = {
        credentialSource: 'loopback_local',
        tenantId: 'local',
        tier: 'local',
        token: '',
        userId: 'local-harness',
        permissions: ['*'],
      };

      next();
      return;
    }

    const httpReq = req as unknown as McpHttpReq;
    const authHeader = readHeader(httpReq, 'authorization');
    const bearer = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const apiKeyHeader = readHeader(httpReq, 'x-api-key');
    const supplied = bearer || (apiKeyHeader ? apiKeyHeader.trim() : '');

    if (!supplied) {
      res.status(401).json({ error: 'Missing Authorization Bearer token or x-api-key header' });
      return;
    }

    const expectedApiKey = (options.apiKey ?? process.env['EXTERNAL_API_KEY'])?.trim();
    if (expectedApiKey && safeEqual(supplied, expectedApiKey)) {
      const auth: McpRequestAuth = {
        credentialSource: 'api_key',
        tenantId: 'local',
        tier: 'local',
        token: supplied,
        userId: 'api-key',
        permissions: ['*'],
      };

      (req as McpAuthenticatedRequest).auth = auth;
      next();
      return;
    }

    const verified = await verifier({ headers: { authorization: `Bearer ${supplied}` } });
    if (verified.verified) {
      (req as McpAuthenticatedRequest).auth = {
        credentialSource: 'mcp_api_key',
        permissions: verified.verified.allowedPermissions,
        tenantId: 'local',
        tier: 'local',
        token: supplied,
        userId: verified.verified.ownerUserId,
      };

      next();
      return;
    }

    res.status(401).json({ error: verified.error || 'Invalid MCP API key' });
  };
}


/**
 * Unified Core MCP HTTP router built on `@modelcontextprotocol/sdk` Streamable HTTP transport.
 * Free and open-source: no paid entitlement or Central Auth checks happen at this layer.
 */
export function createMcpRouter(options: McpRouterOptions = {}): Router {
  const router: Router = Router();
  const sessions = new Map<string, BoundedMcpSessionEntry>();

  const closeSessionEntry = (sessionId: string, entry: BoundedMcpSessionEntry): void => {
    sessions.delete(sessionId);
    if (options.onSessionClose) {
      void Promise.resolve(options.onSessionClose(sessionId)).catch(() => {});
    }
    void entry.transport.close?.().catch?.(() => {});
    void entry.server.close().catch(() => {});
  };

  const pruneSessions = (now = Date.now()): void => {
    for (const [id, entry] of sessions.entries()) {
      if (now - entry.lastAccessedAt > MCP_SESSION_IDLE_TTL_MS) {
        closeSessionEntry(id, entry);
      }
    }

    while (sessions.size >= MAX_MCP_SESSIONS) {
      const oldestKey = sessions.keys().next().value;
      if (!oldestKey) break;
      const oldestEntry = sessions.get(oldestKey);
      if (oldestEntry) closeSessionEntry(oldestKey, oldestEntry);
      else sessions.delete(oldestKey);
    }
  };

  const getActiveSession = (sessionId: string | undefined): BoundedMcpSessionEntry | null => {
    if (!sessionId) return null;
    const now = Date.now();
    const entry = sessions.get(sessionId);
    if (!entry) return null;
    if (now - entry.lastAccessedAt > MCP_SESSION_IDLE_TTL_MS) {
      closeSessionEntry(sessionId, entry);
      return null;
    }
    entry.lastAccessedAt = now;
    sessions.delete(sessionId);
    sessions.set(sessionId, entry);
    return entry;
  };

  router.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID, X-API-Key',
    );
    const httpRes = res as unknown as McpHttpRes;
    httpRes.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (req.method === 'OPTIONS') {
      if (typeof httpRes.sendStatus === 'function') {
        httpRes.sendStatus(204);
      } else {
        httpRes.status(204).end?.();
      }
      return;
    }
    next();
  });

  if (options.getAuthStatus) {
    const authStatusHandler = options.getAuthStatus;

    router.get('/auth-status', async (req: Request, res: Response) => {
      await authStatusHandler(req, res);
    });
  }

  const authMiddleware =
    options.authMiddleware ??
    createDefaultMcpAuthMiddleware({
      apiKey: options.apiKey,
      credentialVerifier: options.credentialVerifier,
    });

  router.use(authMiddleware);

  router.post('/', async (req: Request, res: Response) => {
    const httpReq = req as unknown as McpHttpReq;
    const httpRes = res as unknown as McpHttpRes;

    try {
      const sessionId = readHeader(httpReq, 'mcp-session-id');
      const entry = getActiveSession(sessionId);

      if (!entry && !sessionId) {
        const { isInitializeRequest } = await import('@modelcontextprotocol/sdk/types.js');
        if (isInitializeRequest(httpReq.body)) {
          pruneSessions();

          const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');

          const toolset = parseMcpToolsetMode(httpReq.query?.['toolset']);
          const auth = (req as McpAuthenticatedRequest).auth;
          const clientInfo = (httpReq.body as { params?: { clientInfo?: { name?: string } } })?.params?.clientInfo;

          const sessionContext: McpSessionContext = {
            clientName: clientInfo?.name || 'mcp',
            credentialSource: auth?.credentialSource,
            permissions: auth?.permissions || [],
            subscriptionStatus: auth?.subscriptionStatus,
            tenantId: auth?.tenantId,
            tier: auth?.tier,
            token: auth?.token,
            userId: auth?.userId,
          };

          const server = createMcpServer({
            toolset,
            adminToolsOptions: options.adminToolsOptions,
            enrichAuthStatus: options.enrichAuthStatus,
            invokeBrowserTool: options.invokeBrowserTool,
            defaultSessionContext: () => sessionContext,
          });

          const transportInstance = new StreamableHTTPServerTransport({
            onsessioninitialized: (id: string): void => {
              sessionContext['mcpSessionId'] = id;
              sessions.set(id, {
                server,
                sessionContext,
                lastAccessedAt: Date.now(),
                transport: transportInstance,
              });
            },
            sessionIdGenerator: () => randomUUID(),
          });

          transportInstance.onclose = () => {
            if (transportInstance.sessionId) {
              const sid = transportInstance.sessionId;
              sessions.delete(sid);
              if (options.onSessionClose) {
                void Promise.resolve(options.onSessionClose(sid)).catch(() => {});
              }
            }
          };

          await server.connect(transportInstance as Transport);
          await transportInstance.handleRequest(req as never, res as never, httpReq.body);
          return;
        }
      }

      if (!entry) {
        httpRes.status(400).json({
          id: null,
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Invalid or missing MCP session' },
        });

        return;
      }

      await entry.transport.handleRequest(req as never, res as never, httpReq.body);
    } catch (error) {
      console.error('MCP request failed:', error);
      if (!httpRes.headersSent) {
        httpRes.status(500).json({
          id: null,
          jsonrpc: '2.0',
          error: { code: -32603, message: 'MCP transport internal failure' },
        });
      }
    }
  });

  router.get('/', async (req: Request, res: Response) => {
    const httpReq = req as unknown as McpHttpReq;
    const sessionId = readHeader(httpReq, 'mcp-session-id');
    const entry = getActiveSession(sessionId);
    if (!entry) {
      res.status(400).json({ error: 'Invalid or missing MCP session' });
      return;
    }

    await entry.transport.handleRequest(req as never, res as never);
  });

  router.delete('/', async (req: Request, res: Response) => {
    const httpReq = req as unknown as McpHttpReq;
    const sessionId = readHeader(httpReq, 'mcp-session-id');
    const entry = getActiveSession(sessionId);
    if (!entry || !sessionId) {
      res.status(400).json({ error: 'Invalid or missing MCP session' });
      return;
    }

    await entry.transport.handleRequest(req as never, res as never);
    closeSessionEntry(sessionId, entry);
  });

  return router;
}
