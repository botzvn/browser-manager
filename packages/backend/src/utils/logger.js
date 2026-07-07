import pino from "pino";
import { config } from "../config.js";

const transport = config.isDev ? { target: "pino-pretty", options: { colorize: true } } : undefined;

const SENSITIVE_KEYS = new Set([
  "authorization",
  "cookie",
  "cookies",
  "x-api-key",
  "x-service-token",
  "api_key",
  "token",
  "botzvn_token",
  "botzvn_refresh_token",
  "refresh_token",
  "refreshtoken",
  "proxy_password",
  "apikey",
  "licensekey",
  "credential",
  "secret",
  "password",
  "password_hash",
  "twofactorsecret",
  "two_factor_secret",
  "twofactorcode",
  "two_factor_code",
  "otp",
  "code",
]);

function isPlainObject(obj) {
  if (typeof obj !== "object" || obj === null) return false;
  const proto = Object.getPrototypeOf(obj);
  return proto === null || proto === Object.prototype;
}

/**
 * Recursively traverses a logging object to redact sensitive keys.
 * Handles arrays, nested objects, and direct string values. Prevents circular overflows.
 */
export function redactObject(obj, visited = new WeakSet()) {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === "object") {
    if (visited.has(obj)) {
      return "[Circular]";
    }

    if (Array.isArray(obj)) {
      visited.add(obj);
      return obj.map((item) => redactObject(item, visited));
    }

    if (isPlainObject(obj)) {
      visited.add(obj);
      const redacted = {};
      for (const [key, value] of Object.entries(obj)) {
        const lowerKey = key.toLowerCase();
        if (SENSITIVE_KEYS.has(lowerKey)) {
          redacted[key] = "[REDACTED]";
        } else {
          redacted[key] = redactObject(value, visited);
        }
      }
      return redacted;
    }
  }

  return obj;
}

export const rawLogger = pino({
  level: config.logLevel || "info",
  transport,
  formatters: {
    log(object) {
      return redactObject(object);
    },
  },
});

/**
 * Create a scoped logger for a specific module.
 * @param {string} moduleName - Module name (e.g. 'browser', 'auth', 'profiles')
 */
export function logger(moduleName) {
  return rawLogger.child({ module: moduleName });
}
