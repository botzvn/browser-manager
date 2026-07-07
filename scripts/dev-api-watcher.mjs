import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = path.join(rootDir, "apps/api");

const watchRoots = [
  path.join(apiDir, "src"),
  path.join(rootDir, "packages/backend/src")
];


const watchExtensions = new Set([".cjs", ".js", ".json", ".mjs"]);
const scanIntervalMs = Number(process.env.BOTZVN_DEV_SCAN_INTERVAL_MS || 500);
const restartDebounceMs = Number(process.env.BOTZVN_DEV_RESTART_DEBOUNCE_MS || 150);
const shutdownGraceMs = Number(process.env.BOTZVN_SHUTDOWN_GRACE_MS || 15000);

let child = null;
let childExited = true;
let shuttingDown = false;
let restarting = false;
let restartTimer = null;
let snapshot = scanFiles();

const logPrefix = "[dev:api]";
const entryFile = "src/server.js";

startChild();

const scanTimer = setInterval(() => {
  const nextSnapshot = scanFiles();
  const changedFile = findChangedFile(snapshot, nextSnapshot);
  snapshot = nextSnapshot;

  if (!changedFile) return;
  scheduleRestart(changedFile);
}, scanIntervalMs);

process.on("SIGINT", () => stopParent("SIGINT"));
process.on("SIGTERM", () => stopParent("SIGTERM"));

function startChild() {
  childExited = false;
  child = spawn(process.execPath, ["--unhandled-rejections=warn", entryFile], {
    cwd: apiDir,
    env: process.env,
    stdio: "inherit",
  });

  child.once("exit", (code, signal) => {
    childExited = true;
    if (shuttingDown || restarting) return;

    const reason = signal ? `signal ${signal}` : `exit code ${code}`;
    console.error(`${logPrefix} server stopped with ${reason}. Waiting for the next file change...`);
  });
}

function scheduleRestart(changedFile) {
  if (shuttingDown) return;

  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    restart(changedFile).catch((err) => {
      console.error(`${logPrefix} restart failed:`, err);
    });
  }, restartDebounceMs);
}

async function restart(changedFile) {
  if (restarting || shuttingDown) return;
  restarting = true;

  const relativeFile = path.relative(rootDir, changedFile);
  console.log(`${logPrefix} restarting after ${relativeFile}`);

  await stopChild("SIGTERM");
  if (!shuttingDown) startChild();

  restarting = false;
}

async function stopParent(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(scanTimer);
  clearTimeout(restartTimer);
  await stopChild(signal);
  process.exit(0);
}

function stopChild(signal) {
  return new Promise((resolve) => {
    if (!child || childExited) {
      resolve();
      return;
    }

    const childToStop = child;
    const killTimer = setTimeout(() => {
      if (!childExited) childToStop.kill("SIGKILL");
    }, shutdownGraceMs);
    killTimer.unref();

    childToStop.once("exit", () => {
      clearTimeout(killTimer);
      resolve();
    });
    childToStop.kill(signal);
  });
}

function scanFiles() {
  const files = new Map();

  for (const root of watchRoots) {
    scanDir(root, files);
  }

  return files;
}

function scanDir(dir, files) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanDir(fullPath, files);
      continue;
    }

    if (!entry.isFile() || !watchExtensions.has(path.extname(entry.name))) continue;

    try {
      const stat = fs.statSync(fullPath);
      files.set(fullPath, `${stat.mtimeMs}:${stat.size}`);
    } catch {
      // File may have been moved between readdir and stat; the next scan will catch up.
    }
  }
}

function findChangedFile(previous, next) {
  for (const [file, signature] of next) {
    if (previous.get(file) !== signature) return file;
  }

  for (const file of previous.keys()) {
    if (!next.has(file)) return file;
  }

  return null;
}
