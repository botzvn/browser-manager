import type { z } from 'zod';
import type { Request } from 'express';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export interface ApiErrorPayload {
  error?: string | { message?: string | undefined } | undefined;
}

export interface ApiRequestOptions {
  body?: unknown;
  method?: string | undefined;
  query?: Record<string, unknown> | undefined;
  token?: string | undefined;
}

export interface ApiResponsePayload<T = unknown> extends ApiErrorPayload {
  data?: T | undefined;
  pagination?: unknown;
}

export interface CreateMcpApiKeyData {
  allowed_permissions: string | string[];
  expires_at?: string | null | undefined;
  id: string;
  key_hash: string;
  key_prefix: string;
  name: string;
  owner_user_id: string;
}

export interface CreateMcpApiKeyInput {
  allowedPermissions?: string[] | undefined;
  expiresAt?: string | null | undefined;
  name: string;
  ownerUserId: string;
}

export interface CreateMcpApiKeyRequestBody {
  allowedPermissions?: string[] | undefined;
  expiresAt?: string | null | undefined;
  name?: unknown;
}

export interface CreateMcpApiKeyResult {
  key: McpApiKeyRow | null;
  plaintextKey: string;
}

export interface GeneratedKeyParts {
  plaintextKey: string;
  publicPrefix: string;
}

export interface ListMcpApiKeysInput {
  ownerUserId: string;
}

export interface McpApiKeyAuthRequest extends Request {
  user?: McpApiKeyAuthUser | undefined;
}

export interface McpApiKeyAuthUser {
  [key: string]: unknown;
  id: string;
}

export interface McpApiKeyListItem extends Omit<McpApiKeyRow, 'allowed_permissions'> {
  allowed_permissions: string[];
}

export interface McpApiKeyRow {
  allowed_permissions: string;
  created_at: string;
  expires_at: string | null;
  id: string;
  key_hash: string;
  key_prefix: string;
  last_used_at?: string | null | undefined;
  name: string;
  owner_user_id: string;
  revoked_at?: string | null | undefined;
  updated_at: string;
  version: number;
}

export interface McpAuthenticatedRequest extends Request {
  auth?: McpRequestAuth | undefined;
}

export interface McpBrowserInvocationContext {
  clientName: string;
  defaultSessionId: string;
}

export type McpBrowserToolInvoker = (
  toolName: string,
  args: Record<string, unknown>,
  context: McpBrowserInvocationContext,
) => Promise<unknown>;

export interface McpClosableResource {
  close?: (() => unknown) | undefined;
}

export interface McpCredentialRequest {
  headers: {
    authorization?: string | string[] | undefined;
  };
}

export interface McpErrorLike {
  code?: string | number | undefined;
  message?: string | undefined;
  status?: number | undefined;
  statusCode?: number | undefined;
}

export interface McpGlobalState {
  MCP_SESSION_CONTEXT?: McpSessionContext | undefined;
}

export interface McpHttpSessionEntry {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
}

export interface McpRequestAuth {
  credentialSource?: string | undefined;
  permissions: string[];
  subscriptionStatus?: string | undefined;
  tenantId: string;
  tier?: string | undefined;
  token: string;
  userId: string;
}

export interface McpSession extends McpSessionOptions {
  createdAt: number;
  expiresAt: number;
  id: string;
  lastSeenAt: number;
}

export interface McpSessionContext {
  [key: string]: unknown;
  permissions?: string[] | undefined;
  tenantId?: string | undefined;
  tier?: string | undefined;
  userId?: string | undefined;
}

export interface McpSessionOptions {
  clientInfo?: Record<string, unknown> | undefined;
  credentialFingerprint?: string | undefined;
  permissionsHash?: string | undefined;
  permissionsVersion?: number | string | undefined;
  remoteIp?: string | undefined;
  server: McpClosableResource;
  tenantId?: string | undefined;
  transport: McpClosableResource;
  userId?: string | undefined;
}

export interface McpStdioInitializeMessage {
  method?: string | undefined;
  params?:
    | {
        capabilities?:
          | {
              authorization?:
                | {
                    token?: string | undefined;
                  }
                | undefined;
            }
          | undefined;
        clientInfo?: Record<string, unknown> | undefined;
      }
    | undefined;
}

export interface McpToolArguments {
  [key: string]: unknown;
  browser_type?: string | undefined;
  context?: string | undefined;
  group_id?: string | undefined;
  id?: string | undefined;
  limit?: number | undefined;
  name?: string | undefined;
  notes?: string | undefined;
  os?: 'win' | 'mac' | 'linux' | undefined;
  page?: number | undefined;
  search?: string | undefined;
  status?: string | undefined;
  tags?: string | undefined;
}

export interface McpToolContentItem {
  text: string;
  type: 'text';
}

export interface McpToolDefinition {
  description: string;
  name: string;
  permission: string;
  schema: Record<string, z.ZodTypeAny>;
  handler: (args: McpToolArguments, sessionContext: McpSessionContext) => Promise<McpToolResult>;
}

export interface McpToolExtra {
  requestId?: unknown;
  sessionContext?: McpSessionContext | undefined;
}

export interface McpToolResult {
  [key: string]: unknown;
  content: McpToolContentItem[];
}

export interface RateLimitBucket {
  lastRefill: number;
  tokens: number;
}

export interface RawProfileInput {
  browserType?: string | null | undefined;
  createdAt?: string | Date | undefined;
  groupColor?: string | null | undefined;
  groupId?: string | null | undefined;
  groupName?: string | null | undefined;
  id: string;
  name: string;
  notes?: string | null | undefined;
  os: string;
  proxyHost?: string | null | undefined;
  proxyPort?: number | string | null | undefined;
  proxyType?: string | null | undefined;
  status?: string | null | undefined;
  tags?: string[] | string | null | undefined;
  updatedAt?: string | Date | undefined;
  userAgent?: string | null | undefined;
}

export interface RawProxyInput {
  country_code?: string | null | undefined;
  countryCode?: string | null | undefined;
  host: string;
  id: string;
  latency?: number | null | undefined;
  name: string;
  password?: string | null | undefined;
  port: number | string;
  status?: string | undefined;
  type: string;
  username?: string | null | undefined;
}

export interface RawRuntimeInput {
  display?: string | null | undefined;
  profile_id?: string | undefined;
  profileId?: string | undefined;
  status?: string | null | undefined;
  viewer?:
    | {
        active?: boolean | undefined;
        viewerCount?: number | undefined;
      }
    | null
    | undefined;
  viewer_active?: boolean | null | undefined;
}

export interface RevokeMcpApiKeyInput {
  keyId: string;
  ownerUserId: string;
}

export type RotateMcpApiKeyInput = RevokeMcpApiKeyInput;

export interface SafeProfile {
  browser: { type: string };
  fingerprint: { navigator: { userAgent: string | null } };
  group: {
    color: string | null;
    id: string;
    name: string | null;
  } | null;
  id: string;
  metadata: {
    createdAt?: string | Date | undefined;
    notes: string | null;
    status: string;
    tags: string[] | string | null;
    updatedAt?: string | Date | undefined;
  };
  name: string;
  os: string;
  proxy: {
    host: string | null;
    port: number | string | null;
    type: string | null;
  };
}

export interface SafeProxy {
  countryCode?: string | undefined;
  host: string;
  id: string;
  latency?: number | undefined;
  name: string;
  password?: string | undefined;
  port: number | string;
  status?: string | undefined;
  type: string;
  username?: string | undefined;
}

export interface SafeRuntime {
  display: string | null;
  profileId: string;
  status: string;
  viewerActive: boolean;
  viewerCount: number;
}

export interface VerifiedKeyPayload {
  allowedPermissions: string[];
  expiresAt: string | null;
  fingerprint: string;
  keyId: string;
  keyPrefix: string;
  ownerUserId: string;
  version: number;
}

export interface VerifyMcpCredentialResult {
  error?: string | undefined;
  verified?: VerifiedKeyPayload | undefined;
}
