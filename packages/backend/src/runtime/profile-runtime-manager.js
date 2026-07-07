import WebSocket from "ws";
import path from "node:path";
import fs from "node:fs/promises";
import { stripStaticLicenseTokenPrefix } from "@botzvn/utils";
import { stripChromiumManagedFingerprintFields } from "@botzvn/backend/modules/profiles/profiles.service";

import { config } from "../config.js";
import { AppError } from "../errors.js";
import { logger as getLogger } from "../utils/logger.js";
import { Allocator } from "./allocator.js";
import { ensureDir, pathExists } from "../utils/fs.js";
import { isPortOpen, waitForPort } from "./port-utils.js";
import { assertExecutable, spawnLogged, stopProcessTree } from "./process-utils.js";
import { normalizeMemoryMode, normalizeRenderingMode, normalizeRenderingStrategy, normalizeResourceSavingMode } from "../modules/profiles/profiles.service.js";

const logger = getLogger("core");

function buildBotzvnProxyUrl(profile) {
  const host = String(profile?.proxy?.host || profile?.proxyHost || profile?.proxy_host || "").trim();
  const port = Number(profile?.proxy?.port || profile?.proxyPort || profile?.proxy_port || 0);
  if (!host || !Number.isFinite(port) || port <= 0) return null;

  const rawType = String(profile?.proxy?.type || profile?.proxyType || profile?.proxy_type || "http")
    .trim()
    .toLowerCase();
  const scheme = ["socks5", "socks4", "https"].includes(rawType) ? rawType : "http";

  const username = profile?.proxy?.username || profile?.proxyUsername || profile?.proxy_username;
  const password = profile?.proxy?.password || profile?.proxyPassword || profile?.proxy_password;

  const auth = username ? [username, password].filter(Boolean).map(encodeURIComponent).join(":") + "@" : "";

  return `${scheme}://${auth}${host}:${port}`;
}

function buildResourceSavingArgs(profile) {
  const args = [];
  const resourceSavingMode = normalizeResourceSavingMode(profile.resourceSavingMode);
  args.push(`--botzvn-resource-saving-mode=${resourceSavingMode}`);

  const renderingMode = normalizeRenderingMode(profile.renderingMode);
  if (renderingMode !== "inherit") {
    args.push(`--botzvn-rendering-mode=${renderingMode}`);
  }

  const renderingStrategy = normalizeRenderingStrategy(profile.renderingStrategy);
  args.push(`--botzvn-rendering-strategy=${renderingStrategy}`);

  const memoryMode = normalizeMemoryMode(profile.memoryMode);
  if (memoryMode !== "inherit") {
    args.push(`--botzvn-memory-mode=${memoryMode}`);
  }

  return args;
}

export class ProfileRuntimeManager {
  constructor() {
    this.running = new Map();
    this.locks = new Map();
    this.displayAllocator = new Allocator(config.displayBase, config.displayMax, "display");
    this.cdpAllocator = new Allocator(config.cdpPortBase, config.cdpPortMax, "CDP port");
    this.vncAllocator = new Allocator(config.vncPortBase, config.vncPortMax, "VNC port");
    this._resolveTokenHook = null;
    this._refreshTokenHook = null;
  }

  registerTokenHook(fn) {
    this._resolveTokenHook = fn;
  }

  registerTokenRefreshHook(fn) {
    this._refreshTokenHook = fn;
  }

  async withProfileLock(profileId, fn) {
    const previous = this.locks.get(profileId) || Promise.resolve();

    let release;
    const current = new Promise((resolve) => {
      release = resolve;
    });

    const next = previous.then(() => current);
    this.locks.set(profileId, next);

    await previous;

    try {
      return await fn();
    } finally {
      release();

      if (this.locks.get(profileId) === next) {
        this.locks.delete(profileId);
      }
    }
  }

  get(profileId) {
    return this.running.get(profileId) || null;
  }

  list() {
    return [...this.running.values()].map((runtime) => this.publicRuntime(runtime));
  }

  publicRuntime(runtime) {
    if (!runtime) return { status: "stopped" };

    const { profile, display, cdpPort, viewer, context } = runtime;
    let viewerState = { active: false, viewerCount: 0 };
    const contextParam = context ? `?context=${encodeURIComponent(context)}` : "";

    if (viewer) {
      viewerState = {
        active: true,
        viewerCount: viewer.viewerCount,
        vncPort: viewer.vncPort,
        wsPath: `/api/profiles/${profile.id}/vnc`,
      };
    }

    return {
      status: "running",
      profileId: profile.id,
      display: `:${display}`,
      cdpPort,
      cdpUrl: `/api/profiles/${profile.id}/cdp${contextParam}`,
      viewer: viewerState,
    };
  }

  async start(profile, { context = null, launchContext = { mode: "guest" } } = {}) {
    return this.withProfileLock(profile.id, async () => {
      if (this.running.has(profile.id)) {
        throw new AppError("Profile is already running", 409, "PROFILE_ALREADY_RUNNING");
      }

      if (process.platform !== "linux") {
        throw new AppError("Execution environment must be Linux. Please run the system via Docker.", 400, "OS_NOT_LINUX");
      }

      if (this.shouldUseConfigFile(profile) && !(await pathExists(profile.botzvnConfigPath))) {
        throw new AppError(`BOTZVN config not found: ${profile.botzvnConfigPath}`, 400, "CONFIG_NOT_FOUND");
      }

      assertExecutable(config.botzvnPath, "BotZVN binary");

      let display;
      let cdpPort;
      let runtime;
      let attempts = 0;
      const maxAttempts = 10;

      while (attempts < maxAttempts) {
        display = await this.allocateDisplay();
        cdpPort = await this.cdpAllocator.allocatePort();
        runtime = {
          profile,
          display,
          cdpPort,
          context,
          launchContext,
          launchEntitlement: null,
          xvfb: null,
          browser: null,
          viewer: null,
        };

        try {
          await this.cleanProfileLocks(profile.userDataDir);
          await ensureDir(profile.userDataDir);
          await ensureDir(config.logsDir);
          await this.startXvfb(runtime);
          break;
        } catch (error) {
          if (error.code === "DISPLAY_IN_USE") {
            attempts += 1;
            this.cdpAllocator.release(cdpPort);
            continue;
          }
          await this.stopRuntime(runtime);
          this.displayAllocator.release(display);
          this.cdpAllocator.release(cdpPort);
          throw error;
        }
      }

      if (attempts >= maxAttempts) {
        throw new AppError("Failed to allocate an available display after several attempts", 500, "NO_DISPLAY_AVAILABLE");
      }

      try {
        await this.startBrowserWithAuthRetry(runtime);
        this.running.set(profile.id, runtime);

        // Set up cookie sync (DB -> Browser on startup, and periodic sync)
        setTimeout(async () => {
          await this.syncCookiesToBrowser(runtime);

          runtime.cookieSyncInterval = setInterval(async () => {
            if (!this.running.has(profile.id)) {
              clearInterval(runtime.cookieSyncInterval);
              return;
            }
            await this.syncCookiesFromBrowser(runtime);
          }, 120_000);
        }, 2000);

        return this.publicRuntime(runtime);
      } catch (error) {
        await this.stopRuntime(runtime);
        this.displayAllocator.release(display);
        this.cdpAllocator.release(cdpPort);
        throw error;
      }
    });
  }

  async waitForBrowserReady(runtime) {
    try {
      const timeoutMs = config.browserCdpTimeoutMs;
      const startedAt = Date.now();

      while (Date.now() - startedAt < timeoutMs) {
        if (runtime.browser?.exitCode !== null || runtime.browser?.signalCode) {
          throw Object.assign(new Error("Browser process exited before CDP was ready"), {
            code: "BROWSER_PROCESS_EXITED",
          });
        }

        try {
          const response = await fetch(`http://127.0.0.1:${runtime.cdpPort}/json/version`);
          if (response.ok) {
            await response.json();
            return;
          }
        } catch {
          // CDP is not ready yet.
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
      }

      throw Object.assign(new Error("Browser CDP startup timed out"), {
        code: "BROWSER_START_TIMEOUT",
      });
    } catch (error) {
      const { exitCode, signalCode } = runtime.browser || {};
      const browserExited = error?.code === "BROWSER_PROCESS_EXITED" || exitCode !== null || Boolean(signalCode);

      let appError;
      if (browserExited) {
        let code = "ERR_0X20_99";
        let status = 422;
        let publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-99)";

        if (exitCode === 20) {
          code = "ERR_0X20_20";
          status = 422;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-20)";
        } else if (exitCode === 21) {
          code = "ERR_0X20_21";
          status = 409;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-21)";
        } else if (exitCode === 22) {
          code = "ERR_0X20_22";
          status = 422;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-22)";
        } else if (exitCode === 23) {
          code = "ERR_0X20_23";
          status = 422;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-23)";
        } else if (exitCode === 24) {
          code = "ERR_0X20_24";
          status = 422;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-24)";
        } else if (exitCode === 25) {
          code = "ERR_0X20_25";
          status = 422;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-25)";
        } else if (exitCode === 26) {
          code = "ERR_0X20_26";
          status = 422;
          publicMessage = "Failed to start browser. Please contact support. (Code: 0x20-26)";
        } else if (exitCode === 27) {
          code = "ERR_0X20_27";
          status = 429;
          publicMessage = "Concurrent browser limit reached. Stop another profile before starting this one. (Code: 0x20-27)";
        }

        appError = new AppError(`BotZVN exited before CDP was ready (exit=${exitCode}, signal=${signalCode || "none"}, log=${runtime.browserLogPath})`, status, code, {
          retryable: false,
          publicMessage,
        });
      } else {
        appError = new AppError(`BotZVN CDP startup timed out at 127.0.0.1:${runtime.cdpPort} (log=${runtime.browserLogPath})`, 504, "ERR_0X20_98", {
          retryable: true,
          publicMessage: "Browser startup timed out. (Code: 0x20-98)",
        });
      }
      appError.cause = error;
      throw appError;
    }
  }

  async startBrowserWithAuthRetry(runtime) {
    await this.startBrowser(runtime);
    try {
      await this.waitForBrowserReady(runtime);
    } catch (error) {
      if (error?.code !== "ERR_0X20_20" || !this._refreshTokenHook || !runtime.launchEntitlement?.refreshable) {
        throw error;
      }

      const failedToken = runtime.botzvnToken;
      await stopProcessTree(runtime.browser, "botzvn", 5000);
      runtime.browser = null;

      const refreshedToken = await this._refreshTokenHook(runtime.profile, failedToken, runtime.launchContext, runtime.launchEntitlement);
      if (!refreshedToken) throw error;

      await this.cleanProfileLocks(runtime.profile.userDataDir);
      await this.startBrowser(runtime);
      await this.waitForBrowserReady(runtime);
    }
  }

  async stop(profileId) {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);

      if (!runtime) {
        throw new AppError("Profile is not running", 404, "PROFILE_NOT_RUNNING");
      }

      if (runtime.cookieSyncInterval) {
        clearInterval(runtime.cookieSyncInterval);
      }

      try {
        await this.syncCookiesFromBrowser(runtime);
      } catch (err) {
        logger.error(`[ProfileRuntimeManager] Failed to sync cookies on stop for profile ${profileId}:`, err);
      }

      await this.stopRuntime(runtime);

      await this.clearSessionState(runtime.profile.userDataDir);

      this.running.delete(profileId);
      this.displayAllocator.release(runtime.display);
      this.cdpAllocator.release(runtime.cdpPort);

      return { ok: true };
    });
  }

  /*
   * Starts the VNC viewer (x11vnc) for the specified profile.
   * If the viewer is already active, resets its idle termination timer.
   * Initializes the connection counter to zero.
   */
  async startViewer(profileId) {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);

      if (!runtime) {
        throw new AppError("Profile is not running", 404, "PROFILE_NOT_RUNNING");
      }

      if (runtime.viewer) {
        if (runtime.viewer.idleTimer) {
          clearTimeout(runtime.viewer.idleTimer);
          runtime.viewer.idleTimer = null;
        }

        return this.publicRuntime(runtime).viewer;
      }

      const vncPort = await this.vncAllocator.allocatePort();
      const logPath = path.join(config.logsDir, `${profileId}.x11vnc.log`);
      const args = ["-display", `:${runtime.display}`, "-rfbport", String(vncPort), "-localhost", "-shared", "-forever", "-nopw", "-noxdamage", "-repeat", "-noprimary"];

      const x11vnc = await spawnLogged("x11vnc", args, { env: process.env, logPath });

      runtime.viewer = { vncPort, x11vnc, viewerCount: 0, idleTimer: null };

      try {
        await waitForPort(vncPort, 10000);
      } catch (error) {
        await this.stopViewerNow(runtime);

        const appError = new AppError("Failed to start VNC viewer", 500, "VNC_START_FAILED");
        appError.cause = error;
        throw appError;
      }

      return this.publicRuntime(runtime).viewer;
    });
  }

  /*
   * Terminates VNC viewer session.
   * Deprecated in favor of automatic WebSocket connection tracking, returns success.
   */
  async stopViewer(profileId) {
    return { ok: true };
  }

  /*
   * Increments the count of active WebSocket connections for a profile VNC viewer.
   * Resets any pending idle timers to keep the VNC process alive.
   */
  async incrementViewerCount(profileId) {
    const runtime = this.running.get(profileId);
    if (!runtime || !runtime.viewer) return;
    runtime.viewer.viewerCount = (runtime.viewer.viewerCount || 0) + 1;
    if (runtime.viewer.idleTimer) {
      clearTimeout(runtime.viewer.idleTimer);
      runtime.viewer.idleTimer = null;
    }
  }

  /*
   * Decrements the count of active WebSocket connections for a profile VNC viewer.
   * If connections drop to zero, schedules a lazy VNC process shutdown.
   */
  async decrementViewerCount(profileId) {
    const runtime = this.running.get(profileId);
    if (!runtime || !runtime.viewer) return;
    runtime.viewer.viewerCount = Math.max(0, (runtime.viewer.viewerCount || 0) - 1);
    if (runtime.viewer.viewerCount === 0) {
      if (runtime.viewer.idleTimer) {
        clearTimeout(runtime.viewer.idleTimer);
      }
      runtime.viewer.idleTimer = setTimeout(() => {
        this.withProfileLock(profileId, async () => {
          const latest = this.running.get(profileId);
          if (latest?.viewer?.viewerCount === 0) {
            await this.stopViewerNow(latest);
          }
        }).catch(logger.error);
      }, config.viewIdleMs);
    }
  }

  /*
   * Stops the VNC process immediately and releases its port.
   */
  async stopViewerNow(runtime) {
    if (!runtime.viewer) return;

    clearTimeout(runtime.viewer.idleTimer);
    await stopProcessTree(runtime.viewer.x11vnc, "x11vnc", 3000);
    this.vncAllocator.release(runtime.viewer.vncPort);

    runtime.viewer = null;
  }

  async startXvfb(runtime) {
    const { width, height } = runtime.profile.screen;
    const logPath = path.join(config.logsDir, `${runtime.profile.id}.xvfb.log`);
    const lockPath = `/tmp/.X${runtime.display}-lock`;
    const socketPath = `/tmp/.X11-unix/X${runtime.display}`;

    let lockPid = null;
    try {
      lockPid = Number((await fs.readFile(lockPath, "utf8")).trim()) || null;
    } catch {}

    let displayProcessAlive = false;
    if (lockPid) {
      try {
        process.kill(lockPid, 0);
        const commandLine = await fs.readFile(`/proc/${lockPid}/cmdline`, "utf8");
        displayProcessAlive = commandLine.includes("Xvfb") && commandLine.includes(`:${runtime.display}`);
      } catch {}
    }

    if (displayProcessAlive) {
      throw new AppError(`Display :${runtime.display} is already in use by process ${lockPid}`, 500, "DISPLAY_IN_USE");
    }

    await fs.rm(lockPath, { force: true });
    await fs.rm(socketPath, { force: true });

    runtime.xvfb = await spawnLogged("Xvfb", [`:${runtime.display}`, "-screen", "0", `${width}x${height}x24`, "-nolisten", "tcp", "-ac"], { env: process.env, logPath });

    await new Promise((resolve) => setTimeout(resolve, 500));

    if (runtime.xvfb.exitCode !== null) {
      let tailMsg = "";
      try {
        const logContent = await fs.readFile(logPath, "utf8");
        const lines = logContent.trim().split("\n");
        tailMsg = " Log tail:\n" + lines.slice(-5).join("\n");
      } catch {}
      throw new AppError(`Xvfb failed on :${runtime.display} for ${runtime.profile.id} (exit code ${runtime.xvfb.exitCode}).${tailMsg}`, 500, "XVFB_CRASHED");
    }

    const { execFile } = await import("node:child_process");
    await new Promise((resolve) => {
      execFile("setxkbmap", ["-display", `:${runtime.display}`, "-layout", "us"], { env: process.env }, () => resolve());
    });
    execFile("xset", ["-display", `:${runtime.display}`, "r", "off"], { env: process.env }, () => {});
  }

  async isDisplayInUse(display) {
    if (process.platform !== "linux") {
      return false;
    }

    const lockPath = `/tmp/.X${display}-lock`;
    const socketPath = `/tmp/.X11-unix/X${display}`;

    let lockPid = null;
    try {
      lockPid = Number((await fs.readFile(lockPath, "utf8")).trim()) || null;
    } catch {}

    if (!lockPid) {
      try {
        await fs.access(socketPath);
        return true;
      } catch {
        return false;
      }
    }

    try {
      process.kill(lockPid, 0);
      let cmdline = "";
      try {
        cmdline = await fs.readFile(`/proc/${lockPid}/cmdline`, "utf8");
      } catch {}

      if (cmdline) {
        return cmdline.includes("Xvfb") && cmdline.includes(`:${display}`);
      }
      return true;
    } catch {
      return false;
    }
  }

  async allocateDisplay() {
    for (let display = config.displayBase; display <= config.displayMax; display += 1) {
      if (this.displayAllocator.used.has(display)) continue;

      if (await this.isDisplayInUse(display)) {
        this.displayAllocator.reserve(display);
        continue;
      }

      this.displayAllocator.reserve(display);
      return display;
    }
    throw new Error(`No free display in range ${config.displayBase}-${config.displayMax}`);
  }

  async reconcile() {
    logger.info("[ProfileRuntimeManager] Reconciling displays and ports at startup...");

    const displayPromises = [];
    for (let display = config.displayBase; display <= config.displayMax; display += 1) {
      displayPromises.push(
        this.isDisplayInUse(display).then((inUse) => {
          if (inUse) {
            logger.info(`[ProfileRuntimeManager] Reserving display :${display} (in use by stale process)`);
            this.displayAllocator.reserve(display);
          }
        }),
      );
    }

    const cdpPromises = [];
    for (let port = config.cdpPortBase; port <= config.cdpPortMax; port += 1) {
      cdpPromises.push(
        isPortOpen(port).then((inUse) => {
          if (inUse) {
            logger.info(`[ProfileRuntimeManager] Reserving CDP port ${port} (already in use)`);
            this.cdpAllocator.reserve(port);
          }
        }),
      );
    }

    const vncPromises = [];
    for (let port = config.vncPortBase; port <= config.vncPortMax; port += 1) {
      vncPromises.push(
        isPortOpen(port).then((inUse) => {
          if (inUse) {
            logger.info(`[ProfileRuntimeManager] Reserving VNC port ${port} (already in use)`);
            this.vncAllocator.reserve(port);
          }
        }),
      );
    }

    await Promise.all([Promise.all(displayPromises), Promise.all(cdpPromises), Promise.all(vncPromises)]);

    logger.info("[ProfileRuntimeManager] Startup reconciliation completed.");
  }

  async startBrowser(runtime) {
    const profile = runtime.profile;
    const rawConfig = await this.resolveBotzvnConfig(profile);
    const parsedConfig = JSON.parse(rawConfig);

    const resolvedEntitlement = this._resolveTokenHook ? await this._resolveTokenHook(profile, runtime.launchContext) : { token: config.apiKey, source: "default_guest", refreshable: false };
    const entitlement =
      resolvedEntitlement && typeof resolvedEntitlement === "object"
        ? resolvedEntitlement
        : {
            token: resolvedEntitlement,
            source: "legacy",
            refreshable: Boolean(this._refreshTokenHook),
          };
    const token = stripStaticLicenseTokenPrefix(entitlement.token);

    if (!token) {
      throw new AppError("BOTZVN_TOKEN is required. Configure a license key or set DEFAULT_BOTZVN_TOKEN env.", 400, "TOKEN_MISSING");
    }
    runtime.botzvnToken = token;
    runtime.launchEntitlement = {
      source: entitlement.source || "unknown",
      refreshable: entitlement.refreshable === true,
    };

    const logPath = path.join(config.logsDir, `${profile.id}.botzvn.log`);
    runtime.browserLogPath = logPath;

    const extensionsToLoad = [];
    try {
      const { databaseManager } = await import("../database.js");
      const profileRow = await databaseManager.db("profiles").where({ id: profile.id }).first();

      const rows = await databaseManager
        .db("profile_extensions as pe")
        .join("extensions as e", "e.id", "pe.extension_id")
        .where("pe.profile_id", profile.id)
        .where("e.is_active", 1)
        .select("e.id", "e.extension_path");

      const { default: AdmZip } = await import("adm-zip");

      for (const row of rows) {
        if (!row.extensionPath) continue;

        const zipPath = path.isAbsolute(row.extensionPath) ? row.extensionPath : path.join(config.dataDir, row.extensionPath);

        let zipBuffer;
        try {
          const rawBuffer = await fs.readFile(zipPath);
          const pkSignature = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
          const zipStart = rawBuffer.indexOf(pkSignature);
          zipBuffer = zipStart > 0 ? rawBuffer.subarray(zipStart) : rawBuffer;
        } catch {
          logger.warn(`[ProfileRuntimeManager] Extension zip not found or unreadable: ${zipPath}`);
          continue;
        }

        /**
         * Recursively searches for the directory containing manifest.json.
         */
        const findManifestDir = async (dir) => {
          try {
            const files = await fs.readdir(dir, { withFileTypes: true });
            if (files.some((f) => f.isFile() && f.name === "manifest.json")) {
              return dir;
            }
            for (const file of files) {
              if (file.isDirectory()) {
                const sub = path.join(dir, file.name);
                const found = await findManifestDir(sub);
                if (found) return found;
              }
            }
          } catch {
            return null;
          }
          return null;
        };

        const extFolder = path.dirname(zipPath);
        const unpackedDir = path.join(extFolder, "unpacked");

        let manifestDir = await findManifestDir(unpackedDir);
        if (!manifestDir) {
          logger.info(`[ProfileRuntimeManager] Unpacking extension ${row.id} to ${unpackedDir}`);
          await fs.mkdir(unpackedDir, { recursive: true });
          const zip = new AdmZip(zipBuffer);
          zip.extractAllTo(unpackedDir, true);
          manifestDir = await findManifestDir(unpackedDir);
        }

        if (manifestDir) {
          extensionsToLoad.push(manifestDir);
        } else {
          logger.warn(`[ProfileRuntimeManager] No manifest.json found in unpacked extension ${row.id}`);
        }
      }
    } catch (dbErr) {
      logger.error("[ProfileRuntimeManager] Failed to load extensions:", dbErr);
    }

    const args = [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-blink-features=AutomationControlled",
      "--disable-crash-reporter",
      "--disable-session-crashed-bubble",
      "--disable-search-engine-choice-screen",
      "--disable-sync",
      "--password-store=basic",
      "--use-mock-keychain",
      "--enable-features=OverlayScrollbar,OverlayScrollbarFlashAfterAnyScrollUpdate,OverlayScrollbarFlashWhenMouseEnter,WebShare",
      "--botzvn-cdp-navigation-as-address-bar",
      "--ozone-platform=x11",
      "--ignore-gpu-blocklist",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--enable-unsafe-webgpu",
      `--user-data-dir=${profile.userDataDir}`,
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${runtime.cdpPort}`,
      `--window-size=${profile.screen.width},${profile.screen.height}`,
      "--start-maximized",
      "--force-visible",
      "--no-pings",
      `--botzvn-sync-port=${config.syncPort || 49221}`,
      `--botzvn-profile-id=${profile.id}`,
      ...buildResourceSavingArgs(profile),
      ...profile.launchArgs,
    ];

    if (extensionsToLoad.length > 0) {
      args.push(`--load-extension=${extensionsToLoad.join(",")}`);
    }

    args.push("chrome://newtab");

    logger.info("[ProfileRuntimeManager] Starting browser with command: %s %s", config.botzvnPath, args.join(" "));
    runtime.browser = await spawnLogged(config.botzvnPath, args, {
      env: {
        ...process.env,
        DISPLAY: `:${runtime.display}`,
        BOTZVN_CONFIG: rawConfig,
        BOTZVN_TOKEN: token,
        ...getBrowserPerformanceEnv(profile.resourceSavingMode),
        TZ: parsedConfig?.timezone?.value || config.tz,
      },
      logPath,
    });
  }

  shouldUseConfigFile(profile) {
    return Boolean(profile.botzvnConfigPath && profile.botzvnConfigPath !== config.defaultConfigFile);
  }

  async resolveBotzvnConfig(profile) {
    const proxy = buildBotzvnProxyUrl(profile);

    if (profile.botzvnConfigPath && (await pathExists(profile.botzvnConfigPath))) {
      const rawConfig = await fs.readFile(profile.botzvnConfigPath, "utf8");
      const parsedConfig = JSON.parse(rawConfig);
      if (proxy) parsedConfig.proxy = proxy;
      return JSON.stringify(parsedConfig);
    }

    if (profile.fingerprint && Object.keys(profile.fingerprint).length > 0) {
      const config = stripChromiumManagedFingerprintFields(profile.fingerprint);
      if (proxy) config.proxy = proxy;
      return JSON.stringify(config);
    }

    throw new AppError("Profile does not have a BotZVN fingerprint config", 400, "FINGERPRINT_MISSING");
  }

  async stopRuntime(runtime) {
    await this.stopViewerNow(runtime);

    try {
      await fetch(`http://127.0.0.1:${runtime.cdpPort}/json/version`)
        .then((res) => res.json())
        .then((data) => {
          if (data.webSocketDebuggerUrl) {
            // CDP graceful Browser.close is intentionally deferred to keep
            // dependencies small in the first pass. SIGTERM handles cleanup.
          }
        });
    } catch {
      // CDP may already be down.
    }

    await stopProcessTree(runtime.browser, "botzvn", 5000);
    await stopProcessTree(runtime.xvfb, "Xvfb", 3000);
  }

  async cleanProfileLocks(userDataDir) {
    await ensureDir(userDataDir);
    for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
      await fs.rm(path.join(userDataDir, name), { force: true, recursive: true });
    }
  }

  async clearSessionState(userDataDir) {
    const prefPath = path.join(userDataDir, "Default", "Preferences");
    try {
      const exists = await pathExists(prefPath);
      if (exists) {
        const data = await fs.readFile(prefPath, "utf8");
        const prefs = JSON.parse(data);
        if (!prefs.profile) prefs.profile = {};
        prefs.profile.exit_type = "Normal";
        prefs.profile.exited_cleanly = true;
        if (!prefs.session) prefs.session = {};
        prefs.session.restore_on_startup = 5;
        await fs.writeFile(prefPath, JSON.stringify(prefs));
      }

      const sessionsDir = path.join(userDataDir, "Default", "Sessions");
      try {
        const sessionFiles = await fs.readdir(sessionsDir);
        await Promise.all(sessionFiles.filter((f) => f.startsWith("Session_") || f.startsWith("Tabs_")).map((f) => fs.rm(path.join(sessionsDir, f), { force: true })));
      } catch {
        // Sessions dir may not exist on first run
      }
    } catch (err) {
      logger.warn(`[ProfileRuntimeManager] Failed to clear session state for ${userDataDir}:`, err.message);
    }
  }

  async syncCookiesToBrowser(runtime) {
    const profile = runtime.profile;
    try {
      const { databaseManager } = await import("../database.js");
      const row = await databaseManager.db("profiles").where({ id: profile.id }).first();
      if (!row || !row.cookies) return;

      let cookies = [];
      try {
        cookies = typeof row.cookies === "string" ? JSON.parse(row.cookies) : row.cookies;
      } catch (err) {
        logger.error(`[ProfileRuntimeManager] Failed to parse cookies for profile ${profile.id}:`, err);
        return;
      }

      if (!Array.isArray(cookies)) return;

      const wsUrl = await getPageWebSocketUrl(runtime.cdpPort);

      if (cookies.length === 0) {
        await callCDP(wsUrl, "Network.clearBrowserCookies");
        logger.info(`[ProfileRuntimeManager] Cleared all cookies for profile ${profile.id} (DB is empty)`);
        return;
      }

      await callCDP(wsUrl, "Network.setCookies", { cookies });
      logger.info(`[ProfileRuntimeManager] Successfully injected/merged ${cookies.length} cookies to profile ${profile.id}`);
    } catch (err) {
      logger.error(`[ProfileRuntimeManager] Failed to sync cookies to browser for profile ${profile.id}:`, err);
    }
  }

  async syncCookiesFromBrowser(runtime) {
    const profile = runtime.profile;
    try {
      const wsUrl = await getPageWebSocketUrl(runtime.cdpPort);
      const result = await callCDP(wsUrl, "Network.getAllCookies");
      const cookies = result?.cookies;
      if (!Array.isArray(cookies)) return;

      const { databaseManager } = await import("../database.js");
      await databaseManager
        .db("profiles")
        .where({ id: profile.id })
        .update({
          cookies: JSON.stringify(cookies),
          updated_at: new Date().toISOString(),
        });
      logger.info(`[ProfileRuntimeManager] Successfully extracted and saved ${cookies.length} cookies from profile ${profile.id}`);
    } catch (err) {
      logger.error(`[ProfileRuntimeManager] Failed to sync cookies from browser for profile ${profile.id}:`, err);
    }
  }

  async cleanupAll() {
    await Promise.allSettled([...this.running.keys()].map((profileId) => this.stop(profileId)));
  }
}
export function getBrowserPerformanceEnv(value) {
  const resourceSavingMode = normalizeResourceSavingMode(value);
  const env = {};
  if (resourceSavingMode !== "off") {
    env.BOTZVN_RESOURCE_SAVING_MODE = resourceSavingMode;
  }
  return env;
}
