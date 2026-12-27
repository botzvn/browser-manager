const REFRESHABLE_LAUNCH_AUTH_CODES = new Set(["ERR_0X20_20", "ERR_0X20_24"]);

interface LaunchAuthError {
  code?: unknown;
}

interface LaunchAuthRetryOptions {
  hasRefreshHook?: boolean;
  refreshable?: boolean;
}

export function shouldRefreshLaunchEntitlement(
  error: LaunchAuthError | null | undefined,
  { hasRefreshHook, refreshable }: LaunchAuthRetryOptions = {},
): boolean {
  return (
    typeof error?.code === "string" &&
    REFRESHABLE_LAUNCH_AUTH_CODES.has(error.code) &&
    hasRefreshHook === true &&
    refreshable === true
  );
}
