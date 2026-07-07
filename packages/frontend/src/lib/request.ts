import i18n from "./i18n";

export const API_BASE = import.meta.env?.VITE_API_URL || "/api/v1";
export const AUTH_API_BASE = (import.meta.env?.VITE_AUTH_API_URL || "http://localhost:9000").replace(/\/+$/, "");

const RETRYABLE_STATUS_CODES = [408, 425, 429, 502, 503, 504];
const AUTH_ROUTES = ["/auth/login", "/auth/google", "/auth/register", "/auth/logout"];

type RequestConfig = {
  getToken?: () => string | null | undefined;
  getServerId?: () => string | null | undefined;
};

let globalConfig: RequestConfig = {};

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

  if (status === 0)
    return i18n.t("errors.network_error", {
      defaultValue: "Unable to connect to the server.",
    }) as string;
  if (status >= 500) return i18n.t("errors.server_error", { defaultValue: "Internal server error." }) as string;
  if (status >= 400) return i18n.t("errors.request_failed", { defaultValue: "Request failed." }) as string;

  return i18n.t("errors.unexpected", { defaultValue: "An unexpected error occurred." }) as string;
}

export class ApiError extends Error {
  status: number;
  data: any;
  rawMessage: string;
  code: string;
  retryable: boolean;

  constructor(message: string, status: number, data?: any, code = "REQUEST_ERROR") {
    const isGeneric = !message || message === "Request failed" || message === "Internal Server Error" || message.startsWith("HTTP ");

    let friendly = message;
    const translationKey = `errors.${code}`;
    const translated = i18n.t(translationKey);
    if ((translated && translated !== translationKey) || isGeneric) {
      friendly = toFriendlyMessage(code, status);
    }

    super(friendly);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
    this.code = code;

    let retryable = status === 0 || RETRYABLE_STATUS_CODES.includes(status);
    if (typeof data?.error?.retryable === "boolean") {
      retryable = data.error.retryable;
    }

    this.retryable = retryable;
    this.rawMessage = import.meta.env?.DEV ? message : "";
  }

  get isTransient(): boolean {
    return this.retryable;
  }

  get isAuthError(): boolean {
    return this.status === 401;
  }

  get requiresCentralReauth(): boolean {
    return this.code === "CENTRAL_REAUTH_REQUIRED";
  }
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
    timeoutMs?: number;
  },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? MAX_RETRIES;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let lastError: ApiError | Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await _doRequest<T>(path, options, timeoutMs);
    } catch (err: any) {
      lastError = err;

      const isRetryable = err instanceof ApiError ? err.isTransient : err instanceof TypeError;

      if (!isRetryable || attempt >= maxRetries) {
        throw err;
      }

      const retryAfter = err instanceof ApiError ? err.data?._retryAfter : null;
      const delay = getRetryDelay(attempt, retryAfter);

      if (import.meta.env?.DEV) {
        console.warn(`[Request] Retrying ${path} (attempt ${attempt + 1}/${maxRetries}) after ${delay}ms`, { status: err instanceof ApiError ? err.status : "network", code: err.code });
      }
      await sleep(delay);
    }
  }

  throw lastError!;
}

async function _doRequest<T>(path: string, options: RequestInit | undefined, timeoutMs: number): Promise<T> {
  const token = globalConfig.getToken?.();
  const currentServerId = globalConfig.getServerId?.();

  const headers = new Headers(options?.headers || {});

  if (!headers.has("Content-Type")) {
    if (!(options?.body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
    }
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
      headers,
      body,
      signal: controller.signal,
      credentials: "include",
    });
  } catch (err: any) {
    clearTimeout(timeoutId);

    if (err.name === "AbortError") {
      throw new ApiError("timeout", 0, undefined, "NETWORK_TIMEOUT");
    }
    if (err instanceof TypeError) {
      throw new ApiError(err.message || "network error", 0, undefined, "NETWORK_ERROR");
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  let data: any = {};
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text.slice(0, 200) };
    }
  }

  if (!res.ok) {
    let rawErrorMessage = "";
    if (data?.error) {
      if (typeof data.error === "string") {
        rawErrorMessage = data.error;
      } else if (typeof data.error === "object") {
        rawErrorMessage = data.error.message || data.error.detail || "";
      }
    } else if (typeof data?.message === "string") {
      rawErrorMessage = data.message;
    }

    if (!rawErrorMessage) {
      rawErrorMessage = `HTTP ${res.status}`;
    }

    const errorCode = typeof data?.error?.code === "string" ? data.error.code : "REQUEST_ERROR";

    if (import.meta.env?.DEV) {
      console.warn("[Request] Request failed.", {
        path,
        status: res.status,
        code: errorCode,
      });
    }

    let isRetryable = undefined;
    if (typeof data?.error?.retryable === "boolean") {
      isRetryable = data.error.retryable;
    }

    const errorData = {
      error: {
        code: errorCode,
        retryable: isRetryable,
      },
      _retryAfter: res.headers.get("Retry-After"),
    };

    const apiError = new ApiError(rawErrorMessage, res.status, errorData, errorCode);

    if (typeof window !== "undefined") {
      if (apiError.requiresCentralReauth) {
        window.dispatchEvent(
          new CustomEvent("botzvn:central-reauth-required", {
            detail: { path, code: apiError.code },
          }),
        );
      } else if (apiError.isAuthError && !!token && !AUTH_ROUTES.some((authPath) => path.startsWith(authPath))) {
        window.dispatchEvent(
          new CustomEvent("botzvn:web-session-invalid", {
            detail: { path, code: apiError.code },
          }),
        );
      }
    }
    throw apiError;
  }

  return data as T;
}

export function getErrorMessage(err: any): string {
  if (err && err.name === "ApiError") {
    const code = err.code || err.data?.error?.code || err.data?.code;
    if (code) {
      const translationKey = `errors.${code}`;
      const translated = i18n.t(translationKey);
      if (translated && translated !== translationKey) {
        return translated as string;
      }
    }
  }
  return err?.message || String(err);
}
