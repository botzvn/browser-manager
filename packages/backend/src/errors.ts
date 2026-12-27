export interface AppErrorOptions {
  cause?: unknown;
  publicMessage?: string | null;
  retryable?: boolean;
}

export class AppError extends Error {
  declare code: string;
  declare publicMessage: string | null;
  declare retryable: boolean;
  declare status: number;

  constructor(message: string, status = 500, code = 'INTERNAL_ERROR', options: AppErrorOptions = {}) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
    this.retryable = options.retryable === true;
    this.publicMessage = options.publicMessage || null;
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(`${resource} not found`, 404, 'NOT_FOUND');
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed') {
    super(message, 400, 'VALIDATION_ERROR');
  }
}

export class AuthError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'AUTH_ERROR');
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflict') {
    super(message, 409, 'CONFLICT');
  }
}


export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
