import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { logMcpAction } from './security/mcpAudit.js';
import { createMcpAdminTools } from './mcp.registry.js';
import { McpError, wrapToMcpError } from './mcp.errors.js';
import { hasPermission } from '../../common/permissions.js';
import { mcpRateLimiter } from './security/mcpRateLimiter.js';
import { createBrowserMcpTools } from './tools/browser.tools.js';

import type { McpAdminToolsOptions } from './mcp.registry.js';
import type { McpToolArguments, McpToolDefinition, McpToolExtra } from './mcp.interface.js';
import type { McpBrowserToolInvoker, McpGlobalState, McpSessionContext } from './mcp.interface.js';

export type McpToolsetMode = 'all' | 'admin' | 'browser';

export interface CreateMcpServerOptions {
  adminToolsOptions?: McpAdminToolsOptions | undefined;
  defaultSessionContext?: (() => McpSessionContext | undefined) | McpSessionContext | undefined;
  enrichAuthStatus?: ((sessionContext: McpSessionContext) => Promise<Record<string, unknown> | null>) | undefined;
  invokeBrowserTool?: McpBrowserToolInvoker | undefined;
  toolset?: McpToolsetMode | undefined;
}


export function parseMcpToolsetMode(raw: unknown): McpToolsetMode {
  const normalized = String(raw || 'all').trim().toLowerCase();
  if (normalized === 'browser' || normalized === 'admin' || normalized === 'all') {
    return normalized;
  }
  return 'all';
}


function resolveToolsForToolset(options: CreateMcpServerOptions): McpToolDefinition[] {
  const toolset = options.toolset ?? 'all';
  const adminTools = createMcpAdminTools(options.adminToolsOptions);
  if (toolset === 'admin') return adminTools;

  const browserTools = options.invokeBrowserTool
    ? createBrowserMcpTools({
        enrichAuthStatus: options.enrichAuthStatus,
        invokeBrowserTool: options.invokeBrowserTool,
      })
    : [];

  if (toolset === 'browser') return browserTools;
  return [...browserTools, ...adminTools];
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
 * Unified Core MCP server factory supporting selectable toolsets:
 * - `browser`: 8 canonical `browser_*` tools backed by `invokeBrowserTool`
 * - `admin`: profile/group/proxy management tools calling the local API
 * - `all`: combined (default)
 */
export function createMcpServer(options: CreateMcpServerOptions = {}): McpServer {
  const toolset = options.toolset ?? 'all';
  const tools = resolveToolsForToolset(options);

  const server = new McpServer({
    name: toolset === 'browser' ? 'BotZVN Browser' : 'BotZVN Manager',
    version: '1.0.0',
  });

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.schema,
      },
      async (args: McpToolArguments, extra: McpToolExtra) => {
        const sessionContext = getSessionContext(extra, options.defaultSessionContext);

        try {
          mcpRateLimiter.checkLimit(sessionContext.userId);
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : 'Rate limit exceeded';
          logMcpAction({ action: 'tool_call_rate_limited', sessionContext, status: 'denied', toolName: tool.name });
          throw new McpError(-32005, message);
        }

        if (!hasPermission(sessionContext.permissions || [], tool.permission)) {
          logMcpAction({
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
          logMcpAction({ action: 'tool_call', sessionContext, status: 'success', toolName: tool.name });
          return result;
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);

          logMcpAction({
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

  return server;
}
