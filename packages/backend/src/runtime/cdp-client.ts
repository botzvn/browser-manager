import WebSocket from "ws";

interface CdpVersionResponse {
  webSocketDebuggerUrl?: unknown;
}

interface CdpMessage {
  error?: { message?: string };
  id?: number;
  result?: Record<string, unknown>;
}


export async function getBrowserWebSocketUrl(cdpPort: number): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`CDP version endpoint returned HTTP ${response.status}`);
    }
    const version = (await response.json()) as CdpVersionResponse;
    if (typeof version.webSocketDebuggerUrl !== "string" || !version.webSocketDebuggerUrl) {
      throw new Error("CDP version response has no browser WebSocket URL");
    }
    return version.webSocketDebuggerUrl;
  } finally {
    clearTimeout(timeoutId);
  }
}


const RUNTIME_TOKEN_EXPIRED_PATTERN = /BOTZVN_TOKEN expired or revoked/iu;
const TOKEN_GATED_CDP_METHODS = new Set(["Botzvn.createBrowserContext", "Target.createTarget"]);
const LONG_LIFECYCLE_CDP_METHODS = new Set(["Botzvn.createBrowserContext", "Target.createTarget"]);
const DEFAULT_CDP_TIMEOUT_MS = 10_000;
const LONG_LIFECYCLE_CDP_TIMEOUT_MS = 25_000;

export type RuntimeTokenRefreshHook = () => Promise<boolean>;

export interface CallCdpOptions {
  timeoutMs?: number;
}

let runtimeTokenRefreshHook: RuntimeTokenRefreshHook | null = null;


export function registerCdpRuntimeTokenRefreshHook(hook: RuntimeTokenRefreshHook | null): void {
  runtimeTokenRefreshHook = hook;
}


export function isRuntimeTokenExpiredCdpError(message: unknown): boolean {
  return typeof message === "string" && RUNTIME_TOKEN_EXPIRED_PATTERN.test(message);
}


export function isTokenGatedCdpMethod(method: unknown): boolean {
  return typeof method === "string" && TOKEN_GATED_CDP_METHODS.has(method);
}


function resolveCdpTimeoutMs(method: string, options?: CallCdpOptions): number {
  const candidate = options?.timeoutMs;
  if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
    return candidate;
  }
  return LONG_LIFECYCLE_CDP_METHODS.has(method) ? LONG_LIFECYCLE_CDP_TIMEOUT_MS : DEFAULT_CDP_TIMEOUT_MS;
}


function createCdpTimeoutError(method: string, timeoutMs: number): Error {
  return Object.assign(new Error(`CDP ${method} timed out`), {
    timeoutMs,
    cdpMethod: method,
    code: "CDP_COMMAND_TIMEOUT",
    retryable: true,
  });
}


function callCDPOnce(
  wsUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  _sessionId?: string,
  options?: CallCdpOptions,
): Promise<Record<string, unknown>> {
  const timeoutMs = resolveCdpTimeoutMs(method, options);
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = 1;
    let settled = false;
    const timeout = setTimeout(() => finish(createCdpTimeoutError(method, timeoutMs)), timeoutMs);

    const finish = (error: Error | null, result: Record<string, unknown> = {}) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        ws.close();
      } catch {
        // Ignore socket close failures while settling the request.
      }
      if (error) reject(error);
      else resolve(result);
    };

    ws.once("open", () => ws.send(JSON.stringify({ id, method, params })));

    ws.on("message", (data) => {
      let message: CdpMessage;
      try {
        message = JSON.parse(data.toString()) as CdpMessage;
      } catch {
        return;
      }
      if (message.id !== id) return;
      finish(
        message.error
          ? new Error(`CDP ${method} failed: ${message.error.message || JSON.stringify(message.error)}`)
          : null,
        message.result || {},
      );
    });

    ws.once("error", (error) => finish(error));

    ws.once("close", () => {
      if (!settled) finish(new Error(`CDP ${method} socket closed before a response`));
    });
  });
}


export async function callCDP(
  wsUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  sessionId?: string,
  options?: CallCdpOptions,
): Promise<Record<string, unknown>> {
  try {
    return await callCDPOnce(wsUrl, method, params, sessionId, options);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      !runtimeTokenRefreshHook ||
      !isTokenGatedCdpMethod(method) ||
      !isRuntimeTokenExpiredCdpError(errorMessage)
    ) {
      throw error;
    }

    const refreshed = await runtimeTokenRefreshHook().catch(() => false);
    if (!refreshed) {
      throw error;
    }

    return callCDPOnce(wsUrl, method, params, sessionId, options);
  }
}
