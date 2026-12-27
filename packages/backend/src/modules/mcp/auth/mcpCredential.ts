import { mcpApiKeyService } from '../services/mcpApiKey.service.js';

import type { McpApiKeyService } from '../services/mcpApiKey.service.js';
import type { McpCredentialRequest, VerifyMcpCredentialResult } from '../mcp.interface.js';

const TOUCH_DEBOUNCE_MS = 300_000;


export function createMcpCredentialVerifier(service: McpApiKeyService = mcpApiKeyService) {
  const touchCache = new Map<string, number>();

  function shouldTouch(keyId: string): boolean {
    const now = Date.now();
    const lastTouch = touchCache.get(keyId);
    if (!lastTouch || now - lastTouch > TOUCH_DEBOUNCE_MS) {
      touchCache.set(keyId, now);
      return true;
    }

    return false;
  }

  return async function verifyMcpCredential(
    req: McpCredentialRequest,
    currentOwnerId?: string,
  ): Promise<VerifyMcpCredentialResult> {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return { error: 'Missing Authorization header' };
    }

    if (Array.isArray(authHeader)) {
      return { error: 'Multiple Authorization headers' };
    }

    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer') {
      return { error: 'Invalid Authorization scheme' };
    }

    const token = parts[1];
    if (!token) {
      return { error: 'Invalid Authorization token' };
    }

    const verified = await service.verifyKey(token);
    if (!verified) {
      return { error: 'Invalid, expired or revoked MCP API key' };
    }

    if (currentOwnerId && verified.ownerUserId !== currentOwnerId) {
      return { error: 'Key owner mismatch' };
    }

    if (shouldTouch(verified.keyId)) {
      service.touchLastUsed(verified.keyId).catch((err: unknown) => {
        console.error('Failed to update last_used_at for MCP API Key:', err);
      });
    }

    return { verified };
  };
}

export const verifyMcpCredential = createMcpCredentialVerifier(mcpApiKeyService);
