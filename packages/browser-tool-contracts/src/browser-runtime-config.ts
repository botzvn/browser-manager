export const BROWSER_RUNTIME_LIMITS = {
  ACTION_TIMEOUT_MAX_MS: 60_000,
  ACTION_TIMEOUT_MIN_MS: 200,
  ACTIONS_BATCH_MAX: 60,
  MAX_CHARS_CEILING: 250_000,
  MAX_CHARS_MIN: 500,
  NAVIGATE_TIMEOUT_MAX_MS: 120_000,
  NAVIGATE_TIMEOUT_MIN_MS: 1_000,
  READ_MAX_CHARS_MIN: 200,
  RUN_CODE_MAX_CHARS: 120_000,
  RUN_TIMEOUT_ENV_MAX_MS: 300_000,
  RUN_TIMEOUT_ENV_MIN_MS: 5_000,
  RUN_TIMEOUT_MAX_MS: 180_000,
  RUN_TIMEOUT_MIN_MS: 500,
  TRACE_SNAPSHOT_MAX_CHARS: 500_000,
  TRACE_SNAPSHOT_MIN_CHARS: 1_000,
} as const;

export const BROWSER_RUNTIME_DEFAULTS = {
  actObserveDefaultMaxChars: 6_000,
  actionTimeoutMs: 15_000,
  navigateSettleTimeoutMs: 10_000,
  navigateTimeoutMs: 30_000,
  observeDefaultMaxChars: 8_000,
  postActionSettleTimeoutMs: 8_000,
  runBridgeSettleTimeoutMs: 8_000,
  runDefaultTimeoutMs: 45_000,
  runMaxStackBytes: 512 * 1024,
  runMemoryLimitBytes: 64 * 1024 * 1024,
  traceMaxSnapshotChars: 120_000,
} as const;

export interface BrowserConfigSpec {
  defaultValue: number | string | null;
  description: string;
  envVar: string;
  key: string;
  max?: number | undefined;
  min?: number | undefined;
  unit?: string | undefined;
}

export const BROWSER_CONFIG_SPECS: readonly BrowserConfigSpec[] = [
  {
    defaultValue: BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_MAX_MS,
    description: 'Upper ceiling for per-call browser_run execution timeout.',
    envVar: 'BOTZVN_BROWSER_RUN_MAX_TIMEOUT_MS',
    key: 'runMaxTimeoutMs',
    max: BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_ENV_MAX_MS,
    min: BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_ENV_MIN_MS,
    unit: 'ms',
  },
  {
    defaultValue: null,
    description: 'Optional directory where canonical traces and ARIA snapshots are persisted.',
    envVar: 'BOTZVN_TRACE_DIR',
    key: 'traceDir',
  },
  {
    defaultValue: null,
    description: 'Default browser profile ID when a caller omits profileId.',
    envVar: 'BOTZVN_DEFAULT_PROFILE_ID',
    key: 'defaultProfileId',
  },
];

export interface ResolvedBrowserRuntimeConfig {
  defaultProfileId?: string | undefined;
  runMaxTimeoutMs: number;
  traceDir?: string | undefined;
}


function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;

  return Math.max(min, Math.min(max, Math.floor(parsed)));
}


export function resolveBrowserRuntimeConfig(env: NodeJS.ProcessEnv = process.env): ResolvedBrowserRuntimeConfig {
  const traceDir = env['BOTZVN_TRACE_DIR']?.trim() || undefined;
  const defaultProfileId = env['BOTZVN_DEFAULT_PROFILE_ID']?.trim() || undefined;

  return {
    defaultProfileId,
    traceDir,
    runMaxTimeoutMs: clampInt(
      env['BOTZVN_BROWSER_RUN_MAX_TIMEOUT_MS'],
      BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_MAX_MS,
      BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_ENV_MIN_MS,
      BROWSER_RUNTIME_LIMITS.RUN_TIMEOUT_ENV_MAX_MS,
    ),
  };
}
