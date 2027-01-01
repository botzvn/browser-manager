/**
 * Canonical lifecycle for every embedded/standalone profile viewer.
 * Runtime ownership stays with the backend; UI phases only describe how the
 * viewer is observing or attaching to that runtime.
 */
export const ViewerPhase = {
  LOADING_PROFILE: "loading",
  STARTING_PROFILE: "starting_profile",
  CONNECTING_VIEWER: "connecting",
  STARTING_VNC: "starting_vnc",
  CONNECTED: "connected",
  DISCONNECTED: "disconnected",
  STOPPED: "stopped",
  FAILED: "failed",
} as const;

export type ViewerState = (typeof ViewerPhase)[keyof typeof ViewerPhase];

type ProfileApiError = { code?: string; status?: number; message?: string };


const NON_RETRYABLE_VIEWER_ERROR_CODES: ReadonlySet<string> = new Set([
  "CONFIG_NOT_FOUND",
  "ERR_0X20_21",
  "ERR_0X20_27",
  "OS_NOT_LINUX",
  "TARGET_NOT_FOUND",
  "THREAD_LIMIT_REACHED",
  "VIEWER_HEADLESS_MODE",
]);


export const isProfileNotRunningError = (error: unknown) => {
  const value = error as ProfileApiError;
  return value?.code === "PROFILE_NOT_RUNNING" || (value?.status === 409 && /not running/i.test(value?.message || ""));
};


export const isProfileAlreadyRunningError = (error: unknown) => {
  const value = error as ProfileApiError;
  return value?.code === "PROFILE_ALREADY_RUNNING" || (value?.status === 409 && /already running/i.test(value?.message || ""));
};


export const isNonRetryableViewerError = (error: unknown) => {
  const value = error as ProfileApiError;
  return typeof value?.code === "string" && NON_RETRYABLE_VIEWER_ERROR_CODES.has(value.code);
};
