import express from 'express';

import { requireAuth as defaultRequireAuth } from '../../middleware/auth.js';
import { mcpApiKeyService as defaultMcpApiKeyService } from './services/mcpApiKey.service.js';

import type { McpApiKeyService } from './services/mcpApiKey.service.js';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { CreateMcpApiKeyRequestBody, McpApiKeyAuthRequest } from './mcp.interface.js';

export interface McpApiKeyRouterOptions {
  authMiddleware?: RequestHandler | undefined;
  getOwnerUserId?: ((req: McpApiKeyAuthRequest) => string | undefined) | undefined;
  service?: McpApiKeyService | undefined;
}


function parsePermissions(raw: string | string[]): string[] {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}


/**
 * Core router for managing local `mcp_api_keys` (list, create, rotate, revoke).
 * No paid tier or Central entitlement gate is enforced — any authenticated local owner
 * can issue scoped, expiring keys for different harnesses.
 */
export function createMcpApiKeyRouter(options: McpApiKeyRouterOptions = {}): Router {
  const router: Router = express.Router();
  const service = options.service ?? defaultMcpApiKeyService;
  const authMiddleware = options.authMiddleware ?? (defaultRequireAuth as unknown as RequestHandler);

  const resolveOwnerId = (req: McpApiKeyAuthRequest): string | undefined => {
    const configuredOwner = options.getOwnerUserId?.(req);
    if (configuredOwner !== undefined) return configuredOwner;
    return req.user?.id;
  };

  function ensureOwner(req: Request, res: Response): string | null {
    const authReq = req as McpApiKeyAuthRequest;
    const ownerId = resolveOwnerId(authReq);
    if (!ownerId || !authReq.user?.id || authReq.user.id !== ownerId) {
      res.status(403).json({ error: 'Only workspace owner can manage MCP API keys' });
      return null;
    }

    return ownerId;
  }

  router.use(authMiddleware);

  router.get('/keys', async (req: Request, res: Response) => {
    try {
      const ownerUserId = ensureOwner(req, res);
      if (!ownerUserId) return;

      const keys = await service.listKeys({ ownerUserId });
      const safeKeys = keys.map(({ key_hash: _keyHash, ...safe }) => safe);
      res.json({ keys: safeKeys });
    } catch (error) {
      console.error('Failed to list MCP API keys:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/keys', async (req: Request, res: Response) => {
    try {
      const ownerUserId = ensureOwner(req, res);
      if (!ownerUserId) return;

      const { allowedPermissions, expiresAt, name } = (req.body ?? {}) as CreateMcpApiKeyRequestBody;

      if (!name || typeof name !== 'string' || name.length > 100) {
        res.status(400).json({ error: 'Invalid name' });
        return;
      }

      if (allowedPermissions && !Array.isArray(allowedPermissions)) {
        res.status(400).json({ error: 'Invalid allowedPermissions format' });
        return;
      }

      const result = await service.createKey({
        allowedPermissions,
        expiresAt,
        name,
        ownerUserId,
      });

      if (!result.key) {
        res.status(500).json({ error: 'Failed to create key' });
        return;
      }

      res.json({
        plaintextKey: result.plaintextKey,
        key: {
          allowed_permissions: parsePermissions(result.key.allowed_permissions),
          created_at: result.key.created_at,
          expires_at: result.key.expires_at,
          id: result.key.id,
          key_prefix: result.key.key_prefix,
          name: result.key.name,
          version: result.key.version,
        },
      });
    } catch (error) {
      console.error('Failed to create MCP API key:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.post('/keys/:id/rotate', async (req: Request, res: Response) => {
    try {
      const ownerUserId = ensureOwner(req, res);
      if (!ownerUserId) return;

      const params = (req as unknown as { params?: Record<string, string | string[]> }).params;
      const rawId = params?.['id'];
      const keyId = Array.isArray(rawId) ? rawId[0] : rawId;
      if (!keyId) {
        res.status(400).json({ error: 'Missing key id' });
        return;
      }

      const result = await service.rotateKey({ keyId, ownerUserId });
      if (!result.key) {
        res.status(500).json({ error: 'Failed to rotate key' });
        return;
      }

      res.json({
        plaintextKey: result.plaintextKey,
        key: {
          id: result.key.id,
          key_prefix: result.key.key_prefix,
          name: result.key.name,
          updated_at: result.key.updated_at,
          version: result.key.version,
        },
      });
    } catch (error: unknown) {
      console.error('Failed to rotate MCP API key:', error);
      if (error instanceof Error && error.message === 'Key not found or unauthorized') {
        res.status(404).json({ error: error.message });
        return;
      }

      res.status(500).json({ error: 'Internal server error' });
    }
  });

  router.delete('/keys/:id', async (req: Request, res: Response) => {
    try {
      const ownerUserId = ensureOwner(req, res);
      if (!ownerUserId) return;

      const params = (req as unknown as { params?: Record<string, string | string[]> }).params;
      const rawId = params?.['id'];
      const keyId = Array.isArray(rawId) ? rawId[0] : rawId;
      if (!keyId) {
        res.status(400).json({ error: 'Missing key id' });
        return;
      }

      await service.revokeKey({ keyId, ownerUserId });
      res.json({ success: true });
    } catch (error) {
      console.error('Failed to revoke MCP API key:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return router;
}

export default createMcpApiKeyRouter();
