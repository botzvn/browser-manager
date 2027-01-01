import type { McpSessionContext } from '../mcp.interface.js';

export interface LogMcpActionInput {
  action: string;
  extra?: Record<string, unknown> | undefined;
  profileId?: string | null | undefined;
  serverId?: string | null | undefined;
  sessionContext?: McpSessionContext | null | undefined;
  status?: string | null | undefined;
  toolName?: string | null | undefined;
}


function resolveActorType(sessionContext?: McpSessionContext | null): 'agent' | 'human' {
  const source = typeof sessionContext?.['credentialSource'] === 'string' ? sessionContext['credentialSource'] : '';
  if (source === 'mcp_api_key' || source === 'loopback_local' || source === 'standalone_token' || source === 'api_key') {
    return 'agent';
  }
  const clientName = typeof sessionContext?.['clientName'] === 'string' ? sessionContext['clientName'].toLowerCase() : '';
  if (clientName.includes('mcp') || clientName.includes('agent') || clientName.includes('cli') || clientName.includes('codex')) {
    return 'agent';
  }
  return 'human';
}


/**
 * Writes structured MCP audit events to stderr so stdio JSON-RPC framing on stdout is never corrupted.
 */
export function logMcpAction(input: LogMcpActionInput): void {
  const { action, extra, profileId, serverId, sessionContext, status, toolName } = input;

  const logEntry = {
    action,
    status,
    toolName,
    actorType: resolveActorType(sessionContext),
    clientName: typeof sessionContext?.['clientName'] === 'string' ? sessionContext['clientName'] : undefined,
    credentialSource:
      typeof sessionContext?.['credentialSource'] === 'string' ? sessionContext['credentialSource'] : undefined,
    mcpSessionId: typeof sessionContext?.['mcpSessionId'] === 'string' ? sessionContext['mcpSessionId'] : undefined,
    module: 'MCP',
    profileId: profileId ?? undefined,
    serverId: serverId ?? undefined,
    tenantId: sessionContext?.tenantId,
    tier: sessionContext?.tier,
    timestamp: new Date().toISOString(),
    userId: sessionContext?.userId,
    ...extra,
  };

  process.stderr.write(`${JSON.stringify(logEntry)}\n`);
}
