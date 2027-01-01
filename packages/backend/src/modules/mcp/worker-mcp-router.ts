import { z } from 'zod';
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { BROWSER_TOOL_SPECS, BrowserRuntimeError, normalizeToBrowserError } from '@botzvn/browser-tool-contracts';

import { logMcpAction } from './security/mcpAudit.js';
import { stripSchemaBoilerplate } from './mcp.server.js';
import { mcpRateLimiter } from './security/mcpRateLimiter.js';
import { mcpRequestGuard } from './security/mcpRequestGuard.js';
import { createWorkerBrowserInvoker } from './worker-browser-invoker.js';
import { isConfiguredExternalApiKey } from '../../utils/external-api-key.js';

import type { NextFunction, Request, Response } from 'express';
import type { PrivateWorkerEndpoint } from './worker-browser-invoker.js';

export type { PrivateWorkerEndpoint } from './worker-browser-invoker.js';

interface McpHttpRequest {
  body?: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
}

interface McpHttpResponse {
  end?(): void;
  json(body: unknown): McpHttpResponse;
  status(code: number): McpHttpResponse;
}

export interface WorkerMcpRouterOptions {
  apiKey?: string | undefined;
  authenticate?: ((req: Request) => boolean | Promise<boolean>) | undefined;
  fetchImpl?: typeof fetch | undefined;
  requestTimeoutMs?: number | undefined;
  serverName?: string | undefined;
  serverVersion?: string | undefined;
  resolveWorker: (input: {
    profileId?: string | undefined;
    serverId?: string | undefined;
    sessionId: string;
    tool: string;
  }) => Promise<PrivateWorkerEndpoint | null>;
}


function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);

  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}


function readHeader(headers: McpHttpRequest['headers'], name: string): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();

  return '';
}


function defaultAuthenticate(req: McpHttpRequest, expectedApiKey: string): boolean {
  if (!isConfiguredExternalApiKey(expectedApiKey)) return false;
  const authHeader = readHeader(req.headers, 'authorization');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const apiKeyHeader = readHeader(req.headers, 'x-api-key');
  const supplied = bearer || apiKeyHeader;

  return Boolean(supplied && safeStringEqual(supplied, expectedApiKey));
}


function buildToolDefinitions() {
  return BROWSER_TOOL_SPECS.map((spec) => ({
    description: spec.description,
    inputSchema: stripSchemaBoilerplate(z.toJSONSchema(spec.schema) as Record<string, unknown>),
    name: spec.name,
  }));
}


/**
 * Lightweight stateless JSON-RPC 2.0 HTTP router forwarding the 8 canonical `browser_*` tools
 * to a private `botzvn-browser-worker` node via `createWorkerBrowserInvoker`.
 */
export function createWorkerMcpRouter(options: WorkerMcpRouterOptions): Router {
  const router = Router();
  const serverName = options.serverName ?? 'botzvn-browser-mcp';
  const serverVersion = options.serverVersion ?? '1.0.0';
  const expectedApiKey = options.apiKey ?? process.env['EXTERNAL_API_KEY']?.trim() ?? '';
  const toolDefinitions = buildToolDefinitions();
  const toolSpecByName = new Map(BROWSER_TOOL_SPECS.map((spec) => [spec.name, spec]));

  const invokeBrowserTool = createWorkerBrowserInvoker({
    fetchImpl: options.fetchImpl,
    requestTimeoutMs: options.requestTimeoutMs,
    resolveWorker: options.resolveWorker,
  });

  const authenticate =
    options.authenticate ?? ((req: Request) => defaultAuthenticate(req as unknown as McpHttpRequest, expectedApiKey));

  router.use(mcpRequestGuard);

  router.use(async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ok = await authenticate(req);
      if (!ok) {
        (res as unknown as McpHttpResponse)
          .status(401)
          .json({ error: 'Unauthorized: valid MCP Bearer token or x-api-key is required.' });
        return;
      }
      next();
    } catch {
      (res as unknown as McpHttpResponse).status(401).json({ error: 'Unauthorized.' });
    }
  });

  router.get('/tools', (_req: Request, res: Response) => {
    res.json({ tools: toolDefinitions });
  });

  router.post('/', async (req: Request, res: Response) => {
    const httpReq = req as unknown as McpHttpRequest;
    const httpRes = res as unknown as McpHttpResponse;

    const body = (httpReq.body ?? {}) as {
      id?: number | string | null;
      jsonrpc?: string;
      method?: string;
      params?: Record<string, unknown>;
    };

    const id = body.id ?? null;

    if (body.method === 'initialize') {
      httpRes.json({
        id,
        jsonrpc: '2.0',
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: serverName, version: serverVersion },
        },
      });

      return;
    }

    if (body.method === 'notifications/initialized') {
      const out = httpRes.status(202);
      if (typeof out.end === 'function') {
        out.end();
      } else {
        out.json({});
      }
      return;
    }

    if (body.method === 'tools/list') {
      httpRes.json({
        id,
        jsonrpc: '2.0',
        result: { tools: toolDefinitions },
      });

      return;
    }

    if (body.method === 'tools/call') {
      const params = body.params ?? {};
      const toolName = typeof params['name'] === 'string' ? params['name'] : '';
      const spec = toolSpecByName.get(toolName as (typeof BROWSER_TOOL_SPECS)[number]['name']);

      const rawArgs =
        params['arguments'] && typeof params['arguments'] === 'object' && !Array.isArray(params['arguments'])
          ? (params['arguments'] as Record<string, unknown>)
          : {};

      if (!spec) {
        httpRes.json({
          id,
          jsonrpc: '2.0',
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        });

        return;
      }

      const parsed = spec.schema.safeParse(rawArgs);
      if (!parsed.success) {
        const envelope = normalizeToBrowserError(
          new BrowserRuntimeError('API_SCHEMA_VIOLATION', parsed.error.message),
        );

        httpRes.json({
          id,
          jsonrpc: '2.0',
          result: {
            isError: true,
            content: [{ text: JSON.stringify(envelope), type: 'text' }],
          },
        });

        return;
      }

      const args = parsed.data as Record<string, unknown>;
      const headerSession = readHeader(httpReq.headers, 'mcp-session-id');
      const profileId = typeof args['profileId'] === 'string' ? args['profileId'] : undefined;
      const serverId = typeof args['serverId'] === 'string' ? args['serverId'] : undefined;

      const sessionContext = {
        clientName: 'worker-mcp-router',
        credentialSource: 'api_key',
        mcpSessionId: headerSession || 'mcp-default',
        userId: headerSession || 'worker-mcp-router',
      };

      try {
        mcpRateLimiter.checkLimit(sessionContext.userId);
      } catch (rateErr) {
        const message = rateErr instanceof Error ? rateErr.message : 'Rate limit exceeded';

        logMcpAction({
          profileId,
          serverId,
          sessionContext,
          toolName,
          action: 'tool_call_rate_limited',
          status: 'denied',
        });

        httpRes.json({
          id,
          jsonrpc: '2.0',
          error: { code: -32005, message },
        });

        return;
      }

      try {
        const payload = await invokeBrowserTool(toolName, args, {
          clientName: 'worker-mcp-router',
          defaultSessionId: headerSession || 'mcp-default',
        });

        logMcpAction({
          profileId,
          serverId,
          sessionContext,
          toolName,
          action: 'tool_call',
          status: 'success',
        });

        res.json({
          id,
          jsonrpc: '2.0',
          result: {
            isError: false,
            content: [{ text: JSON.stringify(payload), type: 'text' }],
          },
        });
      } catch (err) {
        const envelope = normalizeToBrowserError(err);

        logMcpAction({
          profileId,
          serverId,
          sessionContext,
          toolName,
          action: 'tool_call',
          status: 'error',
          extra: { error: envelope.message },
        });

        res.json({
          id,
          jsonrpc: '2.0',
          result: {
            isError: true,
            content: [{ text: JSON.stringify(envelope), type: 'text' }],
          },
        });
      }
      return;
    }

    res.json({
      id,
      jsonrpc: '2.0',
      error: { code: -32601, message: `Unsupported MCP method: ${String(body.method ?? '')}` },
    });
  });

  return router;
}
