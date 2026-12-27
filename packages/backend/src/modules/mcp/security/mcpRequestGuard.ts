import type { NextFunction, Request, Response } from 'express';

export interface McpRequestGuardOptions {
  allowedHosts?: string[] | undefined;
  allowedOrigins?: string[] | undefined;
  maxBodyBytes?: number | undefined;
}


function parseCsvEnv(value: string | undefined): string[] {
  if (!value) return [];

  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}


interface McpGuardRequest {
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}


export function createMcpRequestGuard(options: McpRequestGuardOptions = {}) {
  const allowedHosts = options.allowedHosts ?? parseCsvEnv(process.env['MCP_ALLOWED_HOSTS']);
  const allowedOrigins = options.allowedOrigins ?? parseCsvEnv(process.env['MCP_ALLOWED_ORIGINS']);
  const maxBodyBytes = options.maxBodyBytes ?? 5 * 1024 * 1024;

  return function mcpRequestGuard(req: Request, res: Response, next: NextFunction): void | Response {
    const httpReq = req as unknown as McpGuardRequest;
    if (!httpReq || !httpReq.headers) return next();

    const host = typeof httpReq.headers['host'] === 'string' ? httpReq.headers['host'] : undefined;
    if (allowedHosts.length > 0 && host && !allowedHosts.includes(host)) {
      return res.status(403).json({ error: 'Host not allowed' });
    }

    const origin = typeof httpReq.headers['origin'] === 'string' ? httpReq.headers['origin'] : undefined;
    if (origin && allowedOrigins.length > 0 && !allowedOrigins.includes(origin)) {
      return res.status(403).json({ error: 'Origin not allowed' });
    }

    if (httpReq.body && JSON.stringify(httpReq.body).length > maxBodyBytes) {
      return res.status(413).json({ error: 'Payload too large' });
    }

    return next();
  };
}

export const mcpRequestGuard = createMcpRequestGuard();
