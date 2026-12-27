import { toast } from "sonner";

import { ApiError, getErrorMessage } from "./request";


/**
 * Handle API errors in a unified way.
 * - Bypasses authentication errors (401, Central Reauth) because App.tsx listens to these events to show Modals.
 * - Displays a Toast notification for other errors instead of window.alert.
 */
export function handleApiError(err: any, prefix?: string): void {
  const msg = getErrorMessage(err);

  const isCentralReauth =
    (err instanceof ApiError && err.requiresCentralReauth) ||
    (err?.name === "ApiError" && err.requiresCentralReauth) ||
    (typeof err === "string" && (err.includes("CENTRAL_REAUTH_REQUIRED") || err.includes("Connection to BotZVN account has expired"))) ||
    (typeof msg === "string" && (msg.includes("CENTRAL_REAUTH_REQUIRED") || msg.includes("Connection to BotZVN account has expired")));

  const isWebSessionInvalid =
    (err instanceof ApiError && err.isAuthError) ||
    (err?.name === "ApiError" && err.isAuthError) ||
    (typeof err === "string" && (err.includes("session:expired") || err.includes("Phiên làm việc trên thiết bị này đã hết hạn"))) ||
    (typeof msg === "string" && (msg.includes("session:expired") || msg.includes("Phiên làm việc trên thiết bị này đã hết hạn")));

  if (isCentralReauth) {
    console.warn("[handleApiError] Central reauth error detected, triggering reauth event and ignoring toast.");
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("botzvn:central-reauth-required", {
          detail: { code: "CENTRAL_REAUTH_REQUIRED" },
        }),
      );
    }
    return;
  }

  if (isWebSessionInvalid) {
    console.warn("[handleApiError] Web session invalid error detected, triggering session invalid event and ignoring toast.");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("botzvn:web-session-invalid", { detail: { code: "SESSION_EXPIRED" } }));
    }
    return;
  }

  const finalMessage = prefix ? `${prefix}: ${msg}` : msg;

  toast.error(finalMessage, {
    duration: 5000,
  });
}
