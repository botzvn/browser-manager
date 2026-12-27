import { BROWSER_TOOL_SPECS } from '@botzvn/browser-tool-contracts';

import type { McpBrowserInvocationContext, McpBrowserToolInvoker } from '../mcp.interface.js';
import type { McpSessionContext, McpToolArguments, McpToolDefinition } from '../mcp.interface.js';

export interface BrowserMcpToolsOptions {
  enrichAuthStatus?: ((sessionContext: McpSessionContext) => Promise<Record<string, unknown> | null>) | undefined;
  invokeBrowserTool: McpBrowserToolInvoker;
}


/**
 * Builds the 8 canonical `browser_*` MCP tools backed by an injectable `invokeBrowserTool`.
 * Pro plugs in `BotzvnBrowserRuntimeHub.invoke(...)`; Core defaults to `createWorkerBrowserInvoker(...)`.
 */
export function createBrowserMcpTools(options: BrowserMcpToolsOptions): McpToolDefinition[] {
  return BROWSER_TOOL_SPECS.map((spec) => ({
    description: spec.description,
    name: spec.name,
    permission: spec.permission,
    schema: spec.schema.shape as unknown as McpToolDefinition['schema'],
    handler: async (args: McpToolArguments, sessionContext: McpSessionContext) => {
      const ctx: McpBrowserInvocationContext = {
        clientName:
          typeof sessionContext['clientName'] === 'string' && sessionContext['clientName'].trim()
            ? sessionContext['clientName']
            : 'mcp',
        defaultSessionId:
          typeof sessionContext['mcpSessionId'] === 'string' && sessionContext['mcpSessionId'].trim()
            ? sessionContext['mcpSessionId']
            : 'mcp-default',
      };

      const base = await options.invokeBrowserTool(spec.name, args as Record<string, unknown>, ctx);
      let payload: unknown = base;

      if (spec.name === 'browser_session' && args['action'] === 'auth_status' && options.enrichAuthStatus) {
        const extra = await options.enrichAuthStatus(sessionContext);
        if (extra && typeof base === 'object' && base !== null) {
          payload = { ...(base as Record<string, unknown>), ...extra };
        } else if (extra) {
          payload = extra;
        }
      }

      return {
        content: [
          {
            text: JSON.stringify(payload),
            type: 'text' as const,
          },
        ],
      };
    },
  }));
}
