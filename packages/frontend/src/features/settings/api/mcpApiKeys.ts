import { request } from "@botzvn/frontend/lib/request";

export interface McpApiKey {
  id: string;
  name: string;
  key_prefix: string;
  allowed_permissions: string[];
  version: number;
  expires_at: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateMcpApiKeyPayload {
  name: string;
  allowedPermissions?: string[];
  expiresAt?: string;
}

export interface McpApiKeyResponse {
  key: McpApiKey;
  plaintextKey?: string; // Only returned on create/rotate
}


export const getMcpApiKeys = () => {
  return request<{ keys: McpApiKey[] }>("/mcp/keys");
};


export const createMcpApiKey = (payload: CreateMcpApiKeyPayload) => {
  return request<McpApiKeyResponse>("/mcp/keys", {
    method: "POST",
    body: JSON.stringify(payload),
  });
};


export const rotateMcpApiKey = (id: string) => {
  return request<McpApiKeyResponse>(`/mcp/keys/${id}/rotate`, {
    method: "POST",
  });
};


export const revokeMcpApiKey = (id: string) => {
  return request<{ success: boolean }>(`/mcp/keys/${id}`, {
    method: "DELETE",
  });
};
