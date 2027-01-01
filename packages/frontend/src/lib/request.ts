import i18n from "./i18n";
import { handleDatabaseNotReady } from "./database-flag";


function resolveAuthApiBase(): string {
  const configured = String(import.meta.env?.VITE_AUTH_API_URL || "").replace(/\/+$/, "");
  if (!configured || typeof window === "undefined") {
    return configured;
  }

  try {
    const parsed = new URL(configured);
    const isLoopbackTarget =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
    const currentHost = window.location.hostname;
    const isLoopbackCaller =
      !currentHost || currentHost === "localhost" || currentHost === "127.0.0.1" || currentHost === "::1";

    // Rewrite dev loopback Auth URL to the active LAN host when opened from another machine.
    if (isLoopbackTarget && !isLoopbackCaller) {
      parsed.hostname = currentHost;

      return parsed.origin;
    }
  } catch {
    // Keep configured URL as-is if it is relative or malformed.
  }

  return configured;
}

export const API_BASE = import.meta.env?.VITE_API_URL || "/api/v1";
export const AUTH_API_BASE = resolveAuthApiBase();

const RETRYABLE_STATUS_CODES = [408, 425, 429, 502, 503, 504];
const AUTH_ROUTES = ["/auth/login", "/auth/google", "/auth/register", "/auth/logout"];

export interface ErrorPayload {
  [key: string]: unknown;
  _retryAfter?: string | null;
  canForcePublish?: boolean;
  code?: string;
  error?:
    | string
    | {
        [key: string]: unknown;
        code?: string;
        detail?: string;
        message?: string;
        publicMessage?: string;
        retryable?: boolean | undefined;
      };
  message?: string;
  missingCapabilities?: string[];
  overridePolicy?: string;
  requiresSideEffectOverride?: boolean;
  retryable?: boolean;
  staleReasons?: string[];
  unexercisedEmptyInputSteps?: string[];
  unreadyConnectorSteps?: Array<{ connectorId: string; functionInstanceId: string; status: string }>;
  verdictCategory?: string;
}


export function normalizeApiErrorPayload(
  rawData: unknown,
  status: number,
  retryAfter: string | null = null,
): { code: string; data: ErrorPayload; message: string; retryable: boolean | undefined } {
  const data: ErrorPayload =
    rawData && typeof rawData === "object" && !Array.isArray(rawData) ? (rawData as ErrorPayload) : {};

  let rawErrorMessage = "";
  const errorObj = data.error && typeof data.error === "object" && !Array.isArray(data.error) ? data.error : undefined;

  if (typeof data.error === "string") {
    rawErrorMessage = data.error;
  } else if (errorObj) {
    rawErrorMessage =
      (typeof errorObj.message === "string" && errorObj.message) ||
      (typeof errorObj.detail === "string" && errorObj.detail) ||
      "";
  } else if (typeof data.message === "string") {
    rawErrorMessage = data.message;
  }

  if (!rawErrorMessage) {
    rawErrorMessage = `HTTP ${status}`;
  }

  const nestedCode = typeof errorObj?.code === "string" && errorObj.code.trim() ? errorObj.code.trim() : "";
  const topLevelCode = typeof data.code === "string" && data.code.trim() ? data.code.trim() : "";
  const errorCode = nestedCode || topLevelCode || "REQUEST_ERROR";

  const isRetryable =
    typeof errorObj?.retryable === "boolean"
      ? errorObj.retryable
      : typeof data.retryable === "boolean"
        ? data.retryable
        : undefined;

  const errorData: ErrorPayload = {
    ...data,
    _retryAfter: retryAfter,
    code: errorCode,
    ...(errorObj
      ? {
          error: {
            ...errorObj,
            code: errorCode,
            ...(isRetryable !== undefined ? { retryable: isRetryable } : {}),
          },
        }
      : {}),
  };

  return {
    code: errorCode,
    data: errorData,
    message: rawErrorMessage,
    retryable: isRetryable,
  };
}


export function extractApiErrorCode(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;

  const record = err as {
    code?: unknown;
    data?: { code?: unknown; error?: unknown };
  };

  const nestedError =
    record.data?.error && typeof record.data.error === "object" && !Array.isArray(record.data.error)
      ? (record.data.error as { code?: unknown })
      : undefined;

  for (const candidate of [record.code, nestedError?.code, record.data?.code]) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
}

type RequestConfig = {
  getServerId?: () => string | null | undefined;
  getToken?: () => string | null | undefined;
  hasActiveSession?: () => boolean;
};

let globalConfig: RequestConfig = {};


export function getRequestAuthHeaders(baseHeaders?: HeadersInit): Headers {
  const token = globalConfig.getToken?.();
  const currentServerId = globalConfig.getServerId?.();
  const headers = new Headers(baseHeaders || {});

  if (token && token !== "undefined" && token !== "null" && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (currentServerId && !headers.has("X-Server-ID")) {
    headers.set("X-Server-ID", currentServerId);
  }

  return headers;
}


export function setRequestConfig(config: RequestConfig) {
  globalConfig = { ...globalConfig, ...config };
}


function toFriendlyMessage(code: string, status: number): string {
  if (code) {
    const key = `errors.${code}`;
    const translated = i18n.t(key);
    if (translated && translated !== key) {
      return translated as string;
    }
  }

  const statusKey = `errors.status_${status}`;
  const translatedStatus = i18n.t(statusKey);
  if (translatedStatus && translatedStatus !== statusKey) {
    return translatedStatus as string;
  }

  if (status === 0) {
    return i18n.t("errors.network_error", {
      defaultValue: "Unable to connect to the server.",
    }) as string;
  }

  if (status === 502 || status === 503 || status === 504) {
    return i18n.t("errors.status_503", {
      defaultValue: "Backend service is temporarily unavailable or offline.",
    }) as string;
  }

  if (status >= 500) return i18n.t("errors.server_error", { defaultValue: "Internal server error." }) as string;
  if (status >= 400) return i18n.t("errors.request_failed", { defaultValue: "Request failed." }) as string;

  return i18n.t("errors.unexpected", { defaultValue: "An unexpected error occurred." }) as string;
}

export class ApiError extends Error {
  status: number;
  data: ErrorPayload | undefined;
  rawMessage: string;
  code: string;
  retryable: boolean;

  constructor(message: string, status: number, data?: ErrorPayload, code = "REQUEST_ERROR") {
    const isGeneric =
      !message || message === "Request failed" || message === "Internal Server Error" || message.startsWith("HTTP ");

    let friendly = message;
    const translationKey = `errors.${code}`;
    const translated = i18n.t(translationKey);
    if ((translated && translated !== translationKey) || isGeneric) {
      friendly = toFriendlyMessage(code, status);
    }

    super(friendly);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
    this.code = code;

    let retryable = status === 0 && code === "NETWORK_ERROR";
    if (data?.error && typeof data.error === "object" && typeof data.error.retryable === "boolean") {
      retryable = data.error.retryable;
    } else if (typeof data?.retryable === "boolean") {
      retryable = data.retryable;
    }

    this.retryable = retryable;
    this.rawMessage = import.meta.env?.DEV ? message : "";
  }

  get isNetworkError(): boolean {
    return this.status === 0 && this.code === "NETWORK_ERROR";
  }

  get isTransient(): boolean {
    return this.status === 0 || RETRYABLE_STATUS_CODES.includes(this.status);
  }

  get isAuthError(): boolean {
    return this.status === 401;
  }

  get requiresCentralReauth(): boolean {
    return this.code === "CENTRAL_REAUTH_REQUIRED";
  }
}


export function isApiError(err: unknown): err is ApiError {
  return (
    err instanceof ApiError ||
    (err !== null && typeof err === "object" && "status" in err && "code" in err && err instanceof Error)
  );
}

const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1000;


function getRetryDelay(attempt: number, retryAfterHeader?: string | null): number {
  if (retryAfterHeader) {
    const seconds = parseInt(retryAfterHeader, 10);
    if (!isNaN(seconds) && seconds > 0) return seconds * 1000;
  }

  return RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
}


function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const DEFAULT_TIMEOUT_MS = 15_000;


export async function request<T>(
  path: string,
  options?: RequestInit & {
    maxRetries?: number;
    responseType?: "json" | "blob";
    timeoutMs?: number;
  },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? MAX_RETRIES;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let lastError: ApiError | Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await _doRequest<T>(path, options, timeoutMs);
    } catch (err: unknown) {
      lastError = err instanceof Error ? err : new Error(String(err));

      const isNetworkError = err instanceof TypeError || (err instanceof ApiError && err.isNetworkError);

      if (!isNetworkError || attempt >= maxRetries) {
        throw err;
      }

      const retryAfter = err instanceof ApiError ? err.data?._retryAfter : null;
      const delay = getRetryDelay(attempt, retryAfter);

      if (import.meta.env?.DEV) {
        console.warn(`[Request] Retrying ${path} (attempt ${attempt + 1}/${maxRetries}) after ${delay}ms`, {
          code: err instanceof ApiError ? err.code : "NETWORK_ERROR",
          status: err instanceof ApiError ? err.status : "network",
        });
      }
      await sleep(delay);
    }
  }

  throw lastError!;
}


/**
 * Fetch a binary response through the same authenticated/retry-aware request
 * path used by JSON APIs. Kept separate so callers cannot accidentally parse
 * a downloadable trace as JSON.
 */
export async function requestBlob(
  path: string,
  options?: RequestInit & {
    maxRetries?: number;
    timeoutMs?: number;
  },
): Promise<Blob> {
  return request<Blob>(path, {
    ...options,
    responseType: "blob",
  });
}


async function _doRequest<T>(
  path: string,
  options: (RequestInit & { responseType?: "json" | "blob" }) | undefined,
  timeoutMs: number,
): Promise<T> {
  const token = globalConfig.getToken?.();
  const currentServerId = globalConfig.getServerId?.();

  const headers = new Headers(options?.headers || {});

  if (options?.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  if (token && token !== "undefined" && token !== "null" && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (currentServerId && !headers.has("X-Server-ID")) {
    headers.set("X-Server-ID", currentServerId);
  }

  const body = options?.body;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    let url = `${API_BASE}${path}`;

    if (path.startsWith("http")) {
      url = path;
    } else if (
      path.startsWith("/api/auth") ||
      path.startsWith("/api/customers") ||
      path.startsWith("/api/integrity") ||
      path.startsWith("/api/licenses") ||
      path.startsWith("/api/system-roles") ||
      path.startsWith("/api/system-admins") ||
      path.startsWith("/api/v1/auth") ||
      path.startsWith("/api/v1/licenses") ||
      path.startsWith("/api/health")
    ) {
      url = `${AUTH_API_BASE}${path}`;
    }

    res = await fetch(url, {
      ...options,
      body,
      headers,
      credentials: "include",
      signal: controller.signal,
    });
  } catch (err: unknown) {
    clearTimeout(timeoutId);

    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError("timeout", 0, undefined, "NETWORK_TIMEOUT");
    }
    if (err instanceof TypeError) {
      throw new ApiError(err.message || "network error", 0, undefined, "NETWORK_ERROR");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!res.ok) {
    let rawData: unknown = {};
    const text = await res.text();
    if (text) {
      try {
        rawData = JSON.parse(text);
      } catch {
        rawData = { message: text.slice(0, 200) };
      }
    }

    const normalized = normalizeApiErrorPayload(rawData, res.status, res.headers.get("Retry-After"));

    if (import.meta.env?.DEV) {
      console.warn("[Request] Request failed.", {
        path,
        code: normalized.code,
        status: res.status,
      });
    }

    const apiError = new ApiError(normalized.message, res.status, normalized.data, normalized.code);
    handleDatabaseNotReady(normalized.code);

    if (typeof window !== "undefined") {
      const hasSession = Boolean(token) || Boolean(globalConfig.hasActiveSession?.());
      if (apiError.requiresCentralReauth) {
        window.dispatchEvent(
          new CustomEvent("botzvn:central-reauth-required", {
            detail: { code: apiError.code, path },
          }),
        );
      } else if (apiError.isAuthError && hasSession && !AUTH_ROUTES.some((authPath) => path.startsWith(authPath))) {
        window.dispatchEvent(
          new CustomEvent("botzvn:web-session-invalid", {
            detail: { code: apiError.code, path },
          }),
        );
      }
    }
    throw apiError;
  }

  if (options?.responseType === "blob") {
    return (await res.blob()) as T;
  }

  let data: unknown = {};
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 200) };
    }
  }

  return data as T;
}


export function getErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "name" in err && err.name === "ApiError") {
    const apiErr = err as ApiError;
    const nestedError = apiErr.data?.error && typeof apiErr.data.error === "object" ? apiErr.data.error : undefined;
    const code = apiErr.code || nestedError?.code || apiErr.data?.code;
    if (code) {
      const translationKey = `errors.${code}`;
      const translated = i18n.t(translationKey);
      if (translated && translated !== translationKey) {
        return translated as string;
      }
    }
  }

  return err instanceof Error ? err.message : String(err);
}
