import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

let envPath = path.resolve(process.cwd(), ".env");
if (!fs.existsSync(envPath)) {
  envPath = path.resolve(process.cwd(), "apps/api/.env");
}
dotenv.config({ path: envPath });

const dataDir = path.resolve(process.cwd(), process.env.MANAGER_DATA_DIR);
const runtimeDir = path.join(dataDir, "runtime");
const botzvnPath = path.resolve(process.cwd(), process.env.BROWSER_PATH);

export const config = {
  // App & Environment
  isDev: process.env.NODE_ENV !== "production",
  logLevel: process.env.LOG_LEVEL,
  port: Number(process.env.PORT),
  apiKey: process.env.DEFAULT_BOTZVN_TOKEN,
  externalApiKey: process.env.EXTERNAL_API_KEY,
  tz: process.env.TZ,

  // Database configurations
  databaseClient: process.env.DATABASE_CLIENT,
  databaseUrl: process.env.DATABASE_URL,
  databaseSetupFile: path.join(dataDir, "database-setup.json"),
  sqliteFile: path.join(dataDir, "botzvn-manager.db"),

  // Directory & Binary Paths
  dataDir,
  profilesDir: path.join(dataDir, "profiles"),
  logsDir: path.join(dataDir, "logs"),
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

  // Timeouts & WebGL APIs
  viewIdleMs: Number(process.env.VIEW_IDLE_MS),
  browserCdpTimeoutMs: Number(process.env.BROWSER_CDP_TIMEOUT_MS),
  webglApiUrl: process.env.WEBGL_API_URL,
};
