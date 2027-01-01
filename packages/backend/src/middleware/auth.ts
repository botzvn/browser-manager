import jwt from 'jsonwebtoken';

import config from '../common/config.js';
import { AppError, AuthError } from '../common/errors.js';

import type { RequestHandler } from 'express';
import type { SidecarHost } from '../modules/sidecar/sidecar-host.js';

type HeaderValue = string | string[] | undefined;

interface AuthRequest {
  cookies?: Record<string, string | undefined>;
  headers: Record<string, HeaderValue>;
  ip?: string;
  socket?: { remoteAddress?: string };
  user?: Record<string, unknown>;
}


function isLoopbackRequest(req: AuthRequest): boolean {
  const addr = req.socket?.remoteAddress || req.ip || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

type NextFunction = (error?: unknown) => void;

type AuthConfig = typeof config & {
  jwtSecret?: string;
};

export interface VerifiedSessionUser {
  centralUserId?: string;
  deviceId?: string;
  id: string;
  role: string;
  source: 'local_bypass' | 'sidecar';
  tenantId?: string;
  userId: string;
}


export function parseCookieHeader(rawCookie: HeaderValue): Record<string, string> {
  const value = Array.isArray(rawCookie) ? rawCookie.join('; ') : rawCookie || '';
  const cookies: Record<string, string> = {};
  if (!value) return cookies;

  for (const part of value.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }

  return cookies;
}


export function extractSessionToken(req: {
  cookies?: Record<string, string | undefined>;
  headers?: Record<string, HeaderValue>;
}): string | null {
  const rawAuthHeader = req.headers?.authorization;
  const authHeader = typeof rawAuthHeader === 'string' ? rawAuthHeader : '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  if (req.cookies?.token) {
    return req.cookies.token;
  }

  const parsedCookies = parseCookieHeader(req.headers?.cookie);
  return parsedCookies.token || null;
}


function verifySidecarJwt(token: string, secret: string): VerifiedSessionUser | null {
  if (!secret) return null;
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (!decoded || typeof decoded !== 'object') return null;

    const payload = decoded as Record<string, unknown>;
    if (payload.type !== 'local_user' || typeof payload.userId !== 'string' || !payload.userId.trim()) {
      return null;
    }

    const user: VerifiedSessionUser = {
      id: payload.userId,
      role: typeof payload.role === 'string' && payload.role ? payload.role : 'member',
      source: 'sidecar',
      userId: payload.userId,
    };

    if (typeof payload.centralUserId === 'string') user.centralUserId = payload.centralUserId;
    if (typeof payload.tenantId === 'string') user.tenantId = payload.tenantId;
    if (typeof payload.deviceId === 'string') user.deviceId = payload.deviceId;

    return user;
  } catch {
    return null;
  }
}


export function createSessionMiddleware(options: { sidecarHost?: SidecarHost | undefined } = {}): RequestHandler {
  const { sidecarHost } = options;

  return (req, _res, next) => {
    const authReq = req as unknown as AuthRequest;

    if (!sidecarHost?.hasCapability('auth')) {
      authReq.user = {
        id: 'local-owner',
        role: 'owner',
        source: 'local_bypass',
        userId: 'local-owner',
      } satisfies VerifiedSessionUser;

      next();
      return;
    }

    if (!sidecarHost.isReady()) {
      next(new AppError('Authentication sidecar is not ready.', 503, 'SIDECAR_AUTH_UNAVAILABLE', { retryable: true }));
      return;
    }

    if (isLoopbackRequest(authReq) && sidecarHost.verifyModuleToken(authReq.headers?.['x-botzvn-module-token'])) {
      authReq.user = {
        id: 'sidecar-internal',
        role: 'owner',
        source: 'sidecar',
        userId: 'sidecar-internal',
      } satisfies VerifiedSessionUser;

      next();
      return;
    }

    const token = extractSessionToken(authReq);
    if (!token) {
      next(new AuthError('Authentication required. Please sign in to continue.'));
      return;
    }

    const user = verifySidecarJwt(token, sidecarHost.getSessionSecret());
    if (!user) {
      next(new AuthError('Session expired or invalid. Please sign in again.'));
      return;
    }

    authReq.user = user as unknown as Record<string, unknown>;
    next();
  };
}


export function verifyUpgradeSession(
  req: { headers?: Record<string, HeaderValue> },
  sidecarHost?: SidecarHost | undefined,
): { ok: true; user: VerifiedSessionUser } | { ok: false; status: 401 | 503; reason: string } {
  if (!sidecarHost?.hasCapability('auth')) {
    return {
      ok: true,
      user: {
        id: 'local-owner',
        role: 'owner',
        source: 'local_bypass',
        userId: 'local-owner',
      },
    };
  }

  if (!sidecarHost.isReady()) {
    return { ok: false, reason: 'Service Unavailable', status: 503 };
  }

  const token = extractSessionToken(req);
  if (!token) {
    return { ok: false, reason: 'Unauthorized', status: 401 };
  }

  const user = verifySidecarJwt(token, sidecarHost.getSessionSecret());
  if (!user) {
    return { ok: false, reason: 'Unauthorized', status: 401 };
  }

  return { ok: true, user };
}


/**
 * Express middleware that verifies a JWT Bearer token.
 * Retained for compatibility with legacy Pro monolith routes.
 */
export async function requireAuth(req: AuthRequest, _res: unknown, next: NextFunction): Promise<void> {
  try {
    const token = extractSessionToken(req);
    if (!token) {
      return next(new AuthError('Missing or invalid authorization token'));
    }

    let payload: unknown;
    try {
      const jwtSecret = (config as AuthConfig).jwtSecret;
      payload = jwt.verify(token, jwtSecret ?? '');
    } catch {
      return next(new AuthError('Token expired or invalid'));
    }

    req.user = payload as Record<string, unknown>;
    next();
  } catch (error) {
    next(error);
  }
}
