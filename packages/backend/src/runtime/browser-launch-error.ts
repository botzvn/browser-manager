import { AppError } from "../errors.js";

interface ExitCodeDetails {
  publicMessage: string;
  status: number;
}

export interface BrowserEarlyExitError extends Error {
  code: string;
  publicMessage: string | null;
  retryable: boolean;
  status: number;
}

interface BrowserEarlyExitOptions {
  exitCode?: number | string | null;
  logPath?: string | null;
  signalCode?: string | null;
}

const EXIT_CODE_DETAILS: Readonly<Record<string, ExitCodeDetails>> = Object.freeze({
  20: { status: 422, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-20)" },
  21: { status: 409, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-21)" },
  22: { status: 422, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-22)" },
  23: { status: 422, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-23)" },
  24: { status: 422, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-24)" },
  25: { status: 422, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-25)" },
  26: { status: 422, publicMessage: "Failed to start browser. Please contact support. (Code: 0x20-26)" },
  27: {
    publicMessage: "Concurrent browser limit reached. Stop another profile before starting this one. (Code: 0x20-27)",
    status: 429,
  },
});


export function createBrowserEarlyExitError({ exitCode, logPath, signalCode }: BrowserEarlyExitOptions = {}): BrowserEarlyExitError {
  const details = exitCode === null || exitCode === undefined ? undefined : EXIT_CODE_DETAILS[String(exitCode)];
  const status = details?.status || 422;
  const code = details ? `ERR_0X20_${exitCode}` : "ERR_0X20_99";
  const publicMessage = details?.publicMessage || "Failed to start browser. Please contact support. (Code: 0x20-99)";
  const logSuffix = logPath ? `, log=${logPath}` : "";

  return new AppError(`BotZVN exited before CDP was ready (exit=${exitCode}, signal=${signalCode || "none"}${logSuffix})`, status, code, {
    publicMessage,
    retryable: false,
  });
}
