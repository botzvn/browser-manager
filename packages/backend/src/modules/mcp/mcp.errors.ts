import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';

import type { McpErrorLike } from './mcp.interface.js';


/**
 * Standard McpError class compatible with JSON-RPC error serialization.
 */
export class McpError extends Error {
  code: number;
  data?: unknown;

  constructor(code: number, message: string, data: unknown = undefined) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    if (data !== undefined) {
      this.data = data;
    }
  }
}


/**
 * Maps standard app/domain errors to McpError instances.
 */
export function wrapToMcpError(err: unknown): McpError {
  if (err instanceof McpError) return err;

  const errorObj = typeof err === 'object' && err !== null ? (err as McpErrorLike) : undefined;
  const status = errorObj?.status || errorObj?.statusCode || 500;
  const codeStr = errorObj?.code || '';
  const message = typeof errorObj?.message === 'string' ? errorObj.message : '';

  if (status === 404 || codeStr === 'NOT_FOUND') {
    return new McpError(ErrorCode.InvalidParams, message || 'Resource not found');
  }

  if (status === 401 || codeStr === 'AUTH_ERROR') {
    return new McpError(-32002, message || 'Authentication failed');
  }

  if (status === 403 || codeStr === 'FORBIDDEN') {
    return new McpError(-32003, message || 'Access denied by policy');
  }

  if (status === 400 || codeStr === 'VALIDATION_ERROR') {
    return new McpError(ErrorCode.InvalidParams, message || 'Validation failed');
  }

  return new McpError(ErrorCode.InternalError, message || 'Internal server error');
}
