import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = path.join(rootDir, 'apps/api');
const coreDir = path.join(rootDir, 'packages/backend');
const contractsDir = path.join(rootDir, 'packages/browser-tool-contracts');

const watchRoots = [
  path.join(apiDir, 'src'),
  path.join(coreDir, 'src'),
  path.join(coreDir, 'package.json'),
  path.join(contractsDir, 'src'),
  path.join(contractsDir, 'package.json'),
];

const ignoredDirs = new Set(['node_modules', 'dist', 'coverage', '.git', 'tests', '__tests__']);
const watchExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.json']);
const envFile = path.join(apiDir, '.env');
const envArgs = fs.existsSync(envFile) ? [`--env-file=${envFile}`] : [];

let child = null;
let restartTimer = null;
let building = false;
let pendingBuild = false;
let shuttingDown = false;


function snapshotMtimes(targetPath, acc = new Map()) {
  if (!fs.existsSync(targetPath)) return acc;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    acc.set(targetPath, stat.mtimeMs);
    return acc;
  }

  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (ignoredDirs.has(entry.name)) continue;
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      snapshotMtimes(full, acc);
    } else if (watchExts.has(path.extname(entry.name))) {
      acc.set(full, fs.statSync(full).mtimeMs);
    }
  }
  return acc;
}


function runBuild() {
  return new Promise((resolve) => {
    const cmd = spawn(
      'sh',
      ['-c', 'pnpm --filter @botzvn/browser-tool-contracts build && pnpm --filter @botzvn/backend build'],
      { cwd: rootDir, stdio: 'inherit' },
    );

    cmd.on('exit', (code) => resolve(code === 0));
  });
}


function startServer() {
  if (shuttingDown) return;
  console.log('[dev:api] starting apps/api/src/server.js');

  child = spawn(process.execPath, [...envArgs, 'src/server.js'], {
    cwd: apiDir,
    env: process.env,
    stdio: 'inherit',
  });

  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.log(`[dev:api] server exited (${code ?? 'signal'})`);
    }
    child = null;
  });
}


async function stopServer() {
  if (!child) return;
  const proc = child;

  await new Promise((resolve) => {
    proc.once('exit', () => resolve());
    proc.kill('SIGTERM');
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
      resolve();
    }, 5_000).unref();
  });
}


async function rebuildAndRestart() {
  if (building) {
    pendingBuild = true;
    return;
  }

  building = true;
  try {
    const ok = await runBuild();
    if (!ok) {
      console.error('[dev:api] build failed; waiting for next change...');
      return;
    }
    await stopServer();
    startServer();
  } finally {
    building = false;
    if (pendingBuild) {
      pendingBuild = false;
      void rebuildAndRestart();
    }
  }
}


function scheduleRestart() {
  if (restartTimer) clearTimeout(restartTimer);

  restartTimer = setTimeout(() => {
    void rebuildAndRestart();
  }, 200);
}


function shutdown() {
  shuttingDown = true;
  if (restartTimer) clearTimeout(restartTimer);
  void stopServer().finally(() => process.exit(0));
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

let lastSnapshot = new Map();
for (const root of watchRoots) {
  snapshotMtimes(root, lastSnapshot);
}

setInterval(() => {
  const nextSnapshot = new Map();
  for (const root of watchRoots) {
    snapshotMtimes(root, nextSnapshot);
  }

  let changed = nextSnapshot.size !== lastSnapshot.size;
  if (!changed) {
    for (const [file, mtime] of nextSnapshot.entries()) {
      if (lastSnapshot.get(file) !== mtime) {
        changed = true;
        break;
      }
    }
  }

  if (changed) {
    lastSnapshot = nextSnapshot;
    scheduleRestart();
  }
}, 600).unref();

void rebuildAndRestart();
