import jwt from "jsonwebtoken";

import config from "../common/config.js";
import { AuthError } from "../common/errors.js";

type HeaderValue = string | string[] | undefined;

interface AuthRequest {
  cookies?: Record<string, string | undefined>;
  headers: Record<string, HeaderValue>;
  user?: unknown;
}

type NextFunction = (error?: unknown) => void;

type AuthConfig = typeof config & {
  jwtSecret?: string;
};


/**
 * Express middleware that verifies a JWT Bearer token.
 * On success, sets `req.user` to the decoded payload and calls `next()`.
 * On failure, calls `next(AuthError)`.
 */
export async function requireAuth(req: AuthRequest, _res: unknown, next: NextFunction): Promise<void> {
  try {
    const rawAuthHeader = req.headers?.authorization;
    const authHeader = typeof rawAuthHeader === "string" ? rawAuthHeader : "";
    const cookieToken = req.cookies?.token;

    let token: string | null = null;
    if (authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    } else if (cookieToken) {
      token = cookieToken;
    }

    if (!token) {
      return next(new AuthError("Missing or invalid authorization token"));
    }

    let payload: unknown;
    try {
      const jwtSecret = (config as AuthConfig).jwtSecret;
      payload = jwt.verify(token, jwtSecret ?? "");
    } catch {
      return next(new AuthError("Token expired or invalid"));
    }

    req.user = payload;
    next();
  } catch (error) {
    next(error);
  }
}
