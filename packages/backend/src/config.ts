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

const dataDir = path.resolve(process.cwd(), process.env.MANAGER_DATA_DIR || './data');
const runtimeDir = path.join(dataDir, 'runtime');


function parseIdleTimeoutMs(rawValue: string | undefined, fallbackMs: number): number {
  if (rawValue === undefined || rawValue.trim() === '') return fallbackMs;

  const parsed = Number(rawValue);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallbackMs;
}

export const config = {
  // App & Environment
  isDev: process.env.NODE_ENV !== 'production',
  logLevel: process.env.LOG_LEVEL,
  port: Number(process.env.PORT) || 8082,
  apiKey: process.env.EXTERNAL_API_KEY || '',
  externalApiKey: process.env.EXTERNAL_API_KEY,
  tz: process.env.TZ,

  // Database configurations
  databaseClient: process.env.DATABASE_CLIENT,
  databaseUrl: process.env.DATABASE_URL,
  databaseSetupFile: path.join(dataDir, 'database-setup.json'),
  sqliteFile: path.join(dataDir, 'botzvn-manager.db'),

  // Directory paths
  dataDir,
  profilesDir: path.join(dataDir, 'profiles'),
  logsDir: path.join(dataDir, 'logs'),
  runtimeDir,
  defaultConfigFile: process.env.CONFIG_FILE,

  // Default profile viewport dimensions
  defaultWidth: Number(process.env.SCREEN_WIDTH) || 1366,
  defaultHeight: Number(process.env.SCREEN_HEIGHT) || 768,

  // Execution plane (browser-worker)
  workerUrl: process.env.BOTZVN_WORKER_URL?.trim().replace(/\/+$/, '') || '',
  workerToken: process.env.BOTZVN_WORKER_TOKEN?.trim() || '',

  // Unified config worker (webgl + blocked-urls)
  configApiUrl: process.env.CONFIG_API_URL || process.env.WEBGL_API_URL,

  // Grace window (ms) before stopping an idle automation-launched profile runtime.
  automationIdleStopMs: parseIdleTimeoutMs(process.env.BROWSER_AGENT_IDLE_STOP_MS, 180_000),
  scheduledAutomationIdleStopMs: parseIdleTimeoutMs(process.env.BROWSER_SCHEDULED_IDLE_STOP_MS, 60_000),

  // Sidecar / release updater
  sidecarManifestUrl:
    process.env.BOTZVN_SIDECAR_MANIFEST_URL ||
    process.env.BOTZVN_RELEASE_MANIFEST_URL ||
    'https://github.com/botzvn/browser-manager/releases/latest/download/release.json',
  sidecarVariant: process.env.BOTZVN_SIDECAR_VARIANT || 'pro-automation',
  sidecarAutoStage: process.env.BOTZVN_SIDECAR_AUTO_STAGE !== 'false',
};

export type AppConfig = typeof config;
