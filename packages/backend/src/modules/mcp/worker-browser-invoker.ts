import { BrowserRuntimeError } from '@botzvn/browser-tool-contracts';

import type { McpBrowserToolInvoker } from './mcp.interface.js';

export const MCP_TOOL_TO_WORKER_PATH: Record<string, string> = {
  browser_act: 'act',
  browser_media: 'media',
  browser_navigate: 'navigate',
  browser_read: 'read',
  browser_run: 'run',
  browser_session: 'session',
  browser_snapshot: 'snapshot',
  browser_tabs: 'tabs',
};

export interface PrivateWorkerEndpoint {
  id: string;
  token: string;
  url: string;
}

export interface WorkerBrowserInvokerOptions {
  fetchImpl?: typeof fetch | undefined;
  requestTimeoutMs?: number | undefined;
  resolveWorker: (input: {
    profileId?: string | undefined;
    serverId?: string | undefined;
    sessionId: string;
    tool: string;
  }) => Promise<PrivateWorkerEndpoint | null>;
}


/**
 * Builds an `McpBrowserToolInvoker` that forwards canonical `browser_*` calls over HTTP
 * to a private `botzvn-browser-worker` node. Keeps Playwright/QuickJS/anti-detect internals
 * outside the open-source control-plane package.
 */
export function createWorkerBrowserInvoker(options: WorkerBrowserInvokerOptions): McpBrowserToolInvoker {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const requestTimeoutMs = Math.max(2_000, options.requestTimeoutMs ?? 45_000);

  return async (toolName, args, ctx) => {
    const routeSegment = MCP_TOOL_TO_WORKER_PATH[toolName];
    if (!routeSegment) {
      throw new BrowserRuntimeError('API_SCHEMA_VIOLATION', `Unknown browser tool: ${toolName}`);
    }

    const profileId = typeof args['profileId'] === 'string' ? args['profileId'].trim() : undefined;
    const serverId = typeof args['serverId'] === 'string' ? args['serverId'].trim() : undefined;

    const sessionId =
      typeof args['sessionId'] === 'string' && args['sessionId'].trim()
        ? args['sessionId'].trim()
        : ctx.defaultSessionId || 'mcp-default';

    const worker = await options.resolveWorker({ profileId, serverId, sessionId, tool: toolName });
    if (!worker) {
      throw new BrowserRuntimeError(
        'BROWSER_RUNTIME_UNAVAILABLE',
        'No healthy private browser-worker node is available.',
      );
    }

    const endpoint = `${worker.url.replace(/\/+$/u, '')}/v1/browser/${routeSegment}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);

    try {
      const upstream = await fetchImpl(endpoint, {
        body: JSON.stringify({ ...args, sessionId }),
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${worker.token}`,
          'Content-Type': 'application/json',
          'X-Botzvn-Client': ctx.clientName || 'mcp',
          'X-Botzvn-Session': sessionId,
        },
      });

      const text = await upstream.text();
      let payload: unknown = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        payload = { raw: text };
      }

      if (!upstream.ok) {
        const errMessage =
          payload && typeof payload === 'object' && 'error' in payload
            ? String((payload as { error?: unknown }).error)
            : `Worker returned HTTP ${upstream.status}`;

        throw new BrowserRuntimeError('INFRASTRUCTURE_ERROR', errMessage);
      }

      return payload;
    } finally {
      clearTimeout(timer);
    }
  };
}
