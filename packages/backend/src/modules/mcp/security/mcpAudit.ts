import type { McpSessionContext } from '../mcp.interface.js';

export interface LogMcpActionInput {
  action: string;
  extra?: Record<string, unknown> | undefined;
  sessionContext?: McpSessionContext | null | undefined;
  status?: string | null | undefined;
  toolName?: string | null | undefined;
}


export function logMcpAction(input: LogMcpActionInput): void {
  const { action, extra, sessionContext, status, toolName } = input;

  const logEntry = {
    action,
    status,
    toolName,
    module: 'MCP',
    tenantId: sessionContext?.tenantId,
    tier: sessionContext?.tier,
    timestamp: new Date().toISOString(),
    userId: sessionContext?.userId,
    ...extra,
  };

  process.stdout.write(`${JSON.stringify(logEntry)}\n`);
}
