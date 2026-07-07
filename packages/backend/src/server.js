import fs from "node:fs";
import http from "node:http";

import { config } from "./config.js";
import { createApp } from "./app.js";
import { ensureDir } from "./utils/fs.js";
import { initContext } from "./context.js";
import { logger as getLogger } from "./utils/logger.js";

const logger = getLogger("core");

function checkMandatoryDataMount() {
  if (!fs.existsSync("/.dockerenv") || config.isTest) return;

  const fail = () => {
    logger.error("\n===============================================================");
    logger.error("❌ FATAL ERROR: MISSING MANDATORY /data MOUNT ❌");
    logger.error("===============================================================");
    logger.error("You have not mounted a storage volume for this Container!");
    logger.error("All configurations, Profiles, and license files will be WIPED");
    logger.error("upon restart. BotZVN Manager refuses to start.");
    logger.error();
    logger.error("How to fix (add the -v flag to your docker run command):");
    logger.error(`  docker run -v $(pwd)/botzvn-data:${config.dataDir} botzvn/browser-aio:latest`);
    logger.error("===============================================================\n");
    process.exit(1);
  };

  try {
    if (!fs.existsSync(config.dataDir)) {
      fail();
    }
    const dataStat = fs.statSync(config.dataDir);
    const rootStat = fs.statSync("/");
    if (dataStat.dev === rootStat.dev) {
      fail();
    }
  } catch (err) {
    if (err.code === "ENOENT") fail();
    logger.error("Warning: Could not check mount status", err.message);
  }
}

checkMandatoryDataMount();

let appInstance = null;

export async function bootstrapApp() {
  if (appInstance) return appInstance;

  await initContext();
  await ensureDir(config.dataDir);
  await ensureDir(config.profilesDir);
  await ensureDir(config.logsDir);
  await ensureDir(config.runtimeDir);

  const { app, runtimeManager, vncBridge, cdpBridge, clipboardBridge } = createApp();

  app.vncBridge = vncBridge;
  app.cdpBridge = cdpBridge;
  app.clipboardBridge = clipboardBridge;
  app.runtimeManager = runtimeManager;

  appInstance = app;
  return appInstance;
}

export async function startServer() {
  const app = await bootstrapApp();
  const server = http.createServer(app);

  server.on("upgrade", (request, socket, head) => {
    if (app.vncBridge.handleUpgrade(request, socket, head)) return;
    if (app.cdpBridge.handleUpgrade(request, socket, head)) return;
    if (app.clipboardBridge.handleUpgrade(request, socket, head)) return;
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
  });

  async function shutdown() {
    logger.info("Stopping BotZVN manager...");
    if (appInstance && appInstance.runtimeManager) {
      await appInstance.runtimeManager.cleanupAll();
    }
    const { databaseManager } = await import("./database.js");
    await databaseManager.destroy();
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  server.listen(config.port, "0.0.0.0", () => {
    logger.info(`BotZVN Manager running at http://0.0.0.0:${config.port}`);
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await startServer();
}
