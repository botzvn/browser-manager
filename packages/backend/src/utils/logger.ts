import { pino } from "pino";

import { config } from "../config.js";

import type { Logger, LoggerOptions } from "pino";

const transport = config.isDev ? { target: "pino-pretty", options: { colorize: true } } : undefined;

const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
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


function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}


/**
 * Recursively traverses a logging object to redact sensitive keys while protecting against circular references.
 */
export function redactObject<T>(obj: T, visited: WeakSet<object> = new WeakSet<object>()): T {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === "object") {
    if (visited.has(obj)) return "[Circular]" as T;

    if (Array.isArray(obj)) {
      visited.add(obj);
      return obj.map((item) => redactObject(item, visited)) as T;
    }

    if (isPlainObject(obj)) {
      visited.add(obj);
      const redacted: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(obj)) {
        const lowerKey = key.toLowerCase();
        redacted[key] = SENSITIVE_KEYS.has(lowerKey) ? "[REDACTED]" : redactObject(value, visited);
      }
      return redacted as T;
    }
  }

  return obj;
}

const loggerOptions: LoggerOptions = {
  level: config.logLevel || "info",
  formatters: {
    log(object: Record<string, unknown>) {
      return redactObject(object);
    },
  },
};

if (transport) loggerOptions.transport = transport;

export const rawLogger = pino(loggerOptions);


/**
 * Creates a scoped logger for a specific module.
 */
export function logger(moduleName: string): Logger {
  return rawLogger.child({ module: moduleName });
}
