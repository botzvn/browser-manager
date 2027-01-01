import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { logMcpAction } from './security/mcpAudit.js';
import { McpError, wrapToMcpError } from './mcp.errors.js';
import { hasPermission } from '../../common/permissions.js';
import { mcpRateLimiter } from './security/mcpRateLimiter.js';
import { createBrowserMcpTools } from './tools/browser.tools.js';

import type { McpToolArguments, McpToolDefinition, McpToolExtra } from './mcp.interface.js';
import type { McpBrowserToolInvoker, McpGlobalState, McpSessionContext } from './mcp.interface.js';

export interface CreateMcpServerOptions {
  defaultSessionContext?: (() => McpSessionContext | undefined) | McpSessionContext | undefined;
  enrichAuthStatus?: ((sessionContext: McpSessionContext) => Promise<Record<string, unknown> | null>) | undefined;
  invokeBrowserTool?: McpBrowserToolInvoker | undefined;
}


/**
 * Evaluates tool authorization while bridging existing DB `mcp_api_keys` rows
 * that only carry `browser:start` (remove once all stored keys migrate to granular scopes).
 */
export function hasToolPermission(permissions: readonly string[] | undefined, required: string): boolean {
  const perms = permissions || [];
  if (hasPermission(perms, required)) return true;
  if (required.startsWith('browser:') && hasPermission(perms, 'browser:start')) return true;
  return false;
}


/**
 * Strips non-essential JSON Schema boilerplate (`$schema`) to keep MCP `tools/list` lean.
 */
export function stripSchemaBoilerplate(schema: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = schema;
  return rest;
}


function resolveBrowserTools(options: CreateMcpServerOptions): McpToolDefinition[] {
  if (!options.invokeBrowserTool) return [];

  return createBrowserMcpTools({
    enrichAuthStatus: options.enrichAuthStatus,
    invokeBrowserTool: options.invokeBrowserTool,
  });
}


function getSessionContext(
  extra: McpToolExtra | undefined,
  fallback: CreateMcpServerOptions['defaultSessionContext'],
): McpSessionContext {
  const resolvedFallback = typeof fallback === 'function' ? fallback() : fallback;
  const sessionContext =
    extra?.sessionContext || resolvedFallback || (globalThis as McpGlobalState).MCP_SESSION_CONTEXT;
  if (!sessionContext) throw new McpError(-32002, 'Unauthorized: No session context');

  return sessionContext;
}


/**
 * Unified Core MCP server exposing the 8 canonical `browser_*` tools backed by `invokeBrowserTool`.
 */
export function createMcpServer(options: CreateMcpServerOptions = {}): McpServer {
  const tools = resolveBrowserTools(options);

  const server = new McpServer({
    name: 'BotZVN Browser',
    version: '1.0.0',
  });

  const wireTools = tools.map((tool) => ({
    description: tool.description,
    inputSchema: stripSchemaBoilerplate(z.toJSONSchema(z.object(tool.schema)) as Record<string, unknown>),
    name: tool.name,
    permission: tool.permission,
  }));

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.schema,
      },
      async (args: McpToolArguments, extra: McpToolExtra) => {
        const sessionContext = getSessionContext(extra, options.defaultSessionContext);
        const profileId = typeof args['profileId'] === 'string' ? args['profileId'] : undefined;
        const serverId = typeof args['serverId'] === 'string' ? args['serverId'] : undefined;

        try {
          mcpRateLimiter.checkLimit(sessionContext.userId);
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : 'Rate limit exceeded';

          logMcpAction({
            profileId,
            serverId,
            sessionContext,
            action: 'tool_call_rate_limited',
            status: 'denied',
            toolName: tool.name,
          });

          throw new McpError(-32005, message);
        }

        if (!hasToolPermission(sessionContext.permissions, tool.permission)) {
          logMcpAction({
            profileId,
            serverId,
            sessionContext,
            action: 'tool_call',
            status: 'denied',
            toolName: tool.name,
            extra: { missingPermission: tool.permission },
          });

          throw new McpError(-32003, `Missing permission: ${tool.permission}`);
        }

        try {
          const result = await tool.handler(args, sessionContext);

          logMcpAction({
            profileId,
            serverId,
            sessionContext,
            action: 'tool_call',
            status: 'success',
            toolName: tool.name,
          });

          return result;
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);

          logMcpAction({
            profileId,
            serverId,
            sessionContext,
            action: 'tool_call',
            status: 'error',
            toolName: tool.name,
            extra: { error: message },
          });

          throw wrapToMcpError(error);
        }
      },
    );
  }

  server.server.setRequestHandler(ListToolsRequestSchema, async () => {
    const resolvedFallback =
      typeof options.defaultSessionContext === 'function'
        ? options.defaultSessionContext()
        : options.defaultSessionContext;

    const sessionContext = resolvedFallback || (globalThis as McpGlobalState).MCP_SESSION_CONTEXT;
    const permissions = sessionContext?.permissions;

    const visibleTools = permissions
      ? wireTools.filter((tool) => hasToolPermission(permissions, tool.permission))
      : wireTools;

    return {
      tools: visibleTools.map(({ description, inputSchema, name }) => ({
        description,
        inputSchema,
        name,
      })),
    };
  });

  return server;
}
