import fs from 'node:fs';
import dotenv from 'dotenv';
import path from 'node:path';

if (process.env.BOTZVN_DISABLE_DOTENV !== '1') {
  let envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    envPath = path.resolve(process.cwd(), 'apps/api/.env');
  }
  dotenv.config({ path: envPath });
}

const dataDir = path.resolve(process.cwd(), process.env.MANAGER_DATA_DIR!);
const runtimeDir = path.join(dataDir, 'runtime');
const botzvnPath = path.resolve(process.cwd(), process.env.BROWSER_PATH!);


function parseIdleTimeoutMs(rawValue: string | undefined, fallbackMs: number): number {
  if (rawValue === undefined || rawValue.trim() === '') return fallbackMs;

  const parsed = Number(rawValue);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallbackMs;
}

export const config = {
  // App & Environment
  isDev: process.env.NODE_ENV !== 'production',
  logLevel: process.env.LOG_LEVEL,
  port: Number(process.env.PORT),
  apiKey: process.env.EXTERNAL_API_KEY || '',
  externalApiKey: process.env.EXTERNAL_API_KEY,
  tz: process.env.TZ,

  // Database configurations
  databaseClient: process.env.DATABASE_CLIENT,
  databaseUrl: process.env.DATABASE_URL,
  databaseSetupFile: path.join(dataDir, 'database-setup.json'),
  sqliteFile: path.join(dataDir, 'botzvn-manager.db'),

  // Directory & Binary Paths
  dataDir,
  profilesDir: path.join(dataDir, 'profiles'),
  logsDir: path.join(dataDir, 'logs'),
  runtimeDir,
  botzvnPath,
  defaultConfigFile: process.env.CONFIG_FILE,

  // Virtual Display & Screen sizes
  defaultWidth: Number(process.env.SCREEN_WIDTH),
  defaultHeight: Number(process.env.SCREEN_HEIGHT),
  displayBase: Number(process.env.DISPLAY_BASE),
  displayMax: Number(process.env.DISPLAY_MAX),

  // Network Ports configuration
  syncPort: Number(process.env.BOTZVN_SYNC_PORT),
  cdpPortBase: Number(process.env.CDP_PORT_BASE),
  cdpPortMax: Number(process.env.CDP_PORT_MAX),
  vncPortBase: Number(process.env.VNC_PORT_BASE),
  vncPortMax: Number(process.env.VNC_PORT_MAX),

  // Timeouts & Config APIs
  viewIdleMs: Number(process.env.VIEW_IDLE_MS),
  browserCdpTimeoutMs: Number(process.env.BROWSER_CDP_TIMEOUT_MS),
  // CONFIG_API_URL is the unified config worker (webgl + blocked-urls).
  // Falls back to WEBGL_API_URL for backward compat with old containers.
  configApiUrl: process.env.CONFIG_API_URL || process.env.WEBGL_API_URL,

  // Native Runtime Context mode.
  // Each host is scoped to one profile and leases its persistent default
  // BrowserContext to sessions of that profile.
  // Emergency kill switch — set to "1" to force all profiles to dedicated_process
  // regardless of their profile.runtimeMode setting.
  // Normal users do not need this; per-profile mode is configured in the UI.
  disableNativeRuntime: process.env.BOTZVN_DISABLE_NATIVE_RUNTIME_CONTEXTS === '1',

  // Resource limits for native context hosts.
  maxContextsPerHost: Math.max(1, Math.min(Number(process.env.MAX_CONTEXTS_PER_HOST) || 4, 4)),

  // Native Interactive windows share one Xvfb host but occupy isolated,
  // non-overlapping framebuffer slots. Set to max 4 slots per host.
  maxInteractiveSlotsPerHost: Math.max(1, Math.min(Number(process.env.MAX_INTERACTIVE_SLOTS_PER_HOST) || 4, 4)),

  // Pool optimization (Phase 6).
  // Max RSS (bytes) a host process may consume before it is considered saturated.
  // 0 = disabled (RSS guard off).
  maxRssPerHostBytes: Number(process.env.MAX_RSS_PER_HOST_MB || 0) * 1024 * 1024,

  // Minimum number of idle hosts to keep warm per host-family.
  // 0 = no prewarm.
  minIdleHostsPerFamily: Number(process.env.MIN_IDLE_HOSTS_PER_FAMILY) || 0,

  // When a host is drained because it reached capacity, automatically stop it
  // once its last context is disposed.
  autoDrainSaturatedHosts: (process.env.AUTO_DRAIN_SATURATED_HOSTS || 'true') !== 'false',

  // How long (ms) the scheduler waits for a fresh host to become ready before
  // giving up and returning HOST_NOT_AVAILABLE.
  schedulerHostReadyTimeoutMs: Number(process.env.SCHEDULER_HOST_READY_TIMEOUT_MS) || 15_000,

  // Grace window (ms) before stopping an idle automation-launched profile runtime.
  // Interactive agent/draft tests stay warm longer for iterative debugging;
  // scheduled headless runs release browser memory quickly after completion.
  // Set to 0 to disable automatic idle stop.
  automationIdleStopMs: parseIdleTimeoutMs(process.env.BROWSER_AGENT_IDLE_STOP_MS, 180_000),
  scheduledAutomationIdleStopMs: parseIdleTimeoutMs(process.env.BROWSER_SCHEDULED_IDLE_STOP_MS, 60_000),

  // Sidecar / release updater (configured via env; defaults live in .env.core.example / .env.pro.example).
  sidecarManifestUrl: process.env.BOTZVN_SIDECAR_MANIFEST_URL || process.env.BOTZVN_RELEASE_MANIFEST_URL || '',
  sidecarVariant: process.env.BOTZVN_SIDECAR_VARIANT || 'pro-automation',
  sidecarAutoStage: process.env.BOTZVN_SIDECAR_AUTO_STAGE !== 'false',
};

export type AppConfig = typeof config;
