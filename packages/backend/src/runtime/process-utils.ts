import * as fs from "node:fs";
import { spawn } from "node:child_process";

import { ensureDir } from "../utils/fs.js";

import type { ChildProcess } from "node:child_process";

const PROCESS_GROUP_STATE_POLL_MS = 10;

type ProcessGroupStatePredicate = (states: string[]) => boolean;


async function readProcessGroupStates(processGroupId: number): Promise<string[]> {
  if (process.platform !== "linux") {
    throw new Error("Process-group quiescing requires Linux /proc state");
  }

  const entries = await fs.promises.readdir("/proc", { withFileTypes: true });

  const states = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && /^\d+$/u.test(entry.name))
      .map(async (entry) => {
        try {
          const stat = await fs.promises.readFile(`/proc/${entry.name}/stat`, "utf8");
          const commandEnd = stat.lastIndexOf(")");
          if (commandEnd < 0) return null;
          const fields = stat.slice(commandEnd + 2).trim().split(/\s+/u);
          return Number(fields[2]) === processGroupId ? fields[0] : null;
        } catch {
          return null;
        }
      }),
  );

  return states.filter((state): state is string => Boolean(state));
}


async function waitForProcessGroupState(
  processGroupId: number,
  predicate: ProcessGroupStatePredicate,
  timeoutMs: number,
  { allowMissing = false }: { allowMissing?: boolean } = {},
): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const states = await readProcessGroupStates(processGroupId);
    if (states.length === 0 ? allowMissing : predicate(states)) return states;
    await new Promise((resolve) => setTimeout(resolve, PROCESS_GROUP_STATE_POLL_MS));
  }
  throw new Error(`Timed out waiting for process group ${processGroupId} state transition`);
}


export async function spawnLogged(
  command: string,
  args: string[],
  { cwd, env, logPath }: { cwd?: string; env?: NodeJS.ProcessEnv; logPath: string },
): Promise<ChildProcess> {
  await ensureDir(logPath.substring(0, logPath.lastIndexOf("/")));
  const log = fs.openSync(logPath, "a");

  const spawnOptions = {
    detached: true,
    stdio: ["ignore", log, log] as ["ignore", number, number],
  };

  if (cwd !== undefined) Object.assign(spawnOptions, { cwd });
  if (env !== undefined) Object.assign(spawnOptions, { env });

  const child = spawn(command, args, spawnOptions);

  child.once("exit", () => {
    try {
      fs.closeSync(log);
    } catch {
      // Ignore close races.
    }
  });

  return child;
}


export async function waitForProcessExit(child: ChildProcess | null | undefined, timeoutMs = 5000): Promise<boolean> {
  if (!child || child.exitCode !== null || child.signalCode) return true;
  const pid = child.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid)) return true;

  if (typeof child.once !== "function") {
    await new Promise<void>((resolve) => {
      const deadline = Date.now() + timeoutMs;
      const poll = () => {
        try {
          process.kill(pid, 0);
        } catch {
          resolve();
          return;
        }
        if (Date.now() >= deadline) {
          resolve();
          return;
        }
        setTimeout(poll, 100);
      };
      poll();
    });
  } else {
    await new Promise<void>((resolve) => {
      const onExit = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        child.removeListener?.("exit", onExit);
        resolve();
      }, timeoutMs);
      child.once("exit", onExit);
    });
  }

  if (child.exitCode !== null || child.signalCode) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}


export async function stopProcessTree(child: ChildProcess | null | undefined, _name: string, timeoutMs = 5000): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const pid = child.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid)) return;

  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
  }

  const exited = await waitForProcessExit(child, timeoutMs);
  if (!exited) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // The process is already gone.
      }
    }
  }
}


export async function pauseProcessTree(child: ChildProcess | null | undefined, timeoutMs = 2000): Promise<void> {
  if (!child || child.exitCode !== null || child.signalCode) {
    throw new Error("Cannot pause an unavailable process tree");
  }

  const processGroupId = child.pid;
  if (typeof processGroupId !== "number" || !Number.isInteger(processGroupId)) {
    throw new Error("Cannot pause an unavailable process tree");
  }
  try {
    process.kill(-processGroupId, "SIGSTOP");
    await waitForProcessGroupState(processGroupId, (states) => states.every((state) => state === "T" || state === "t"), timeoutMs);
  } catch (error) {
    await resumeProcessTree(child, timeoutMs).catch(() => {});
    throw error;
  }
}


export async function resumeProcessTree(child: ChildProcess | null | undefined, timeoutMs = 2000): Promise<void> {
  if (!child) return;

  const processGroupId = child.pid;
  if (typeof processGroupId !== "number" || !Number.isInteger(processGroupId)) return;
  try {
    process.kill(-processGroupId, "SIGCONT");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") return;
    throw error;
  }

  await waitForProcessGroupState(
    processGroupId,
    (states) => states.some((state) => state !== "T" && state !== "t"),
    timeoutMs,
    { allowMissing: true },
  );
}


export function assertExecutable(filePath: string, label: string): void {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
  } catch {
    throw new Error(`${label} is not executable: ${filePath}`);
  }
}
