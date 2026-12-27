import { z } from 'zod';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';

import { McpError } from './mcp.errors.js';
import { presentProxyList } from './presenters/proxy.presenter.js';
import { presentRuntime } from './presenters/runtime.presenter.js';
import { presentProfile, presentProfileList } from './presenters/profile.presenter.js';

import type { RawProfileInput, RawProxyInput, RawRuntimeInput } from './mcp.interface.js';
import type { ApiRequestOptions, ApiResponsePayload, McpToolDefinition } from './mcp.interface.js';

export interface McpAdminToolsOptions {
  apiBaseUrl?: string | undefined;
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  getApiBaseUrl?: (() => string) | undefined;
  getApiKey?: (() => string | undefined) | undefined;
}


function resolveDefaultApiBaseUrl(): string {
  const explicit = process.env['BOTZVN_MCP_UPSTREAM_API_URL']?.trim();
  if (explicit) return explicit.replace(/\/+$/u, '');
  const port = Number(process.env['PORT'] || 8082);
  return `http://127.0.0.1:${port}/api/v1`;
}


export function createMcpAdminTools(options: McpAdminToolsOptions = {}): McpToolDefinition[] {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  async function apiRequest<T = unknown>(
    path: string,
    { body, query, token, method = 'GET' }: ApiRequestOptions = {},
  ): Promise<ApiResponsePayload<T>> {
    const apiKey = (options.getApiKey?.() ?? options.apiKey ?? process.env['EXTERNAL_API_KEY'])?.trim();
    const authToken = token?.trim();

    const apiBaseUrl = (options.getApiBaseUrl?.() ?? options.apiBaseUrl ?? resolveDefaultApiBaseUrl()).replace(
      /\/+$/u,
      '',
    );

    if (!apiKey && !authToken) {
      throw new McpError(ErrorCode.InternalError, 'Upstream API credential is not configured');
    }

    const url = new URL(`${apiBaseUrl}${path}`);
    for (const [key, value] of Object.entries(query || {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    } else if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }

    const init: RequestInit = { headers, method };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }

    const response = await fetchImpl(url, init);
    const payload = (await response.json().catch(() => null)) as ApiResponsePayload<T> | null;
    if (!response.ok) {
      const rawError = payload?.error;
      const errorMessage = typeof rawError === 'object' && rawError !== null ? rawError.message : rawError;
      const message = errorMessage || `BotZVN API returned HTTP ${response.status}`;
      throw new McpError(response.status === 404 ? ErrorCode.InvalidParams : ErrorCode.InternalError, message);
    }

    return payload ?? {};
  }

  return [
    {
      description: 'Get list of browser profiles',
      name: 'profiles_list',
      permission: 'profiles:view',
      schema: {
        group_id: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(20),
        page: z.number().int().min(1).default(1),
        search: z.string().optional(),
        status: z.string().optional(),
      },
      handler: async (args, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<RawProfileInput[]>('/profiles', { query: args, token });

        return {
          content: [
            {
              text: JSON.stringify({
                pagination: payload.pagination,
                profiles: presentProfileList(payload.data || []),
              }),
              type: 'text',
            },
          ],
        };
      },
    },
    {
      description: 'Get details of a browser profile',
      name: 'profiles_get',
      permission: 'profiles:view',
      schema: { id: z.string() },
      handler: async ({ id }, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<RawProfileInput>(`/profiles/${encodeURIComponent(id ?? '')}`, { token });
        return { content: [{ text: JSON.stringify(presentProfile(payload.data)), type: 'text' }] };
      },
    },
    {
      description: 'Create a new browser profile',
      name: 'profiles_create',
      permission: 'profiles:create',
      schema: {
        browser_type: z.string().optional(),
        group_id: z.string().optional(),
        name: z.string().min(1),
        notes: z.string().optional(),
        os: z.enum(['win', 'mac', 'linux']).optional(),
        tags: z.string().optional(),
      },
      handler: async (args, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<RawProfileInput>('/profiles', { body: args, method: 'POST', token });
        return { content: [{ text: JSON.stringify(presentProfile(payload.data)), type: 'text' }] };
      },
    },
    {
      description: 'Start a browser profile',
      name: 'profiles_start',
      permission: 'browser:start',
      schema: { context: z.string().optional(), id: z.string() },
      handler: async ({ context, id }, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;

        const payload = await apiRequest<RawRuntimeInput>(`/profiles/${encodeURIComponent(id ?? '')}/start`, {
          token,
          body: context ? { context } : {},
          method: 'POST',
        });

        return { content: [{ text: JSON.stringify(presentRuntime(payload.data)), type: 'text' }] };
      },
    },
    {
      description: 'Stop a browser profile',
      name: 'profiles_stop',
      permission: 'browser:stop',
      schema: { id: z.string() },
      handler: async ({ id }, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;

        const payload = await apiRequest(`/profiles/${encodeURIComponent(id ?? '')}/stop`, {
          token,
          method: 'POST',
        });

        return {
          content: [{ text: JSON.stringify(payload.data || { stopped: true }), type: 'text' }],
        };
      },
    },
    {
      description: 'Get browser profile status',
      name: 'profiles_status',
      permission: 'profiles:view',
      schema: { id: z.string() },
      handler: async ({ id }, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<RawRuntimeInput>(`/profiles/${encodeURIComponent(id ?? '')}/status`, { token });
        return { content: [{ text: JSON.stringify(presentRuntime(payload.data)), type: 'text' }] };
      },
    },
    {
      description: 'Get list of profile groups',
      name: 'groups_list',
      permission: 'groups:view',
      schema: {},
      handler: async (_args, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<unknown[]>('/groups', { token });
        return { content: [{ text: JSON.stringify(payload.data || []), type: 'text' }] };
      },
    },
    {
      description: 'Get list of proxies with masked credentials',
      name: 'proxies_list',
      permission: 'proxy:view',
      schema: {},
      handler: async (_args, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<RawProxyInput[]>('/proxy', { token });
        return { content: [{ text: JSON.stringify(presentProxyList(payload.data || [])), type: 'text' }] };
      },
    },
    {
      description: 'Get list of running browsers',
      name: 'browsers_active',
      permission: 'browser:start',
      schema: {},
      handler: async (_args, sessionContext) => {
        const token = typeof sessionContext['token'] === 'string' ? sessionContext['token'] : undefined;
        const payload = await apiRequest<RawRuntimeInput[]>('/browsers/active', { token });
        return { content: [{ text: JSON.stringify((payload.data || []).map(presentRuntime)), type: 'text' }] };
      },
    },
  ];
}

export const mcpTools: McpToolDefinition[] = createMcpAdminTools();
