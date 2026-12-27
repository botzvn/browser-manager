import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";

import { config } from "../config.js";
import { ensureDir } from "../utils/fs.js";

interface ClaimOwner {
  pid?: unknown;
  processStartTime?: unknown;
}

export interface DisplayClaim {
  createdAt: string;
  display: number;
  nonce: string;
  path: string;
  pid: number;
  processStartTime: string | null;
}

interface DisplayClaimOptions {
  isDisplayInUse?: (display: number) => Promise<boolean> | boolean;
}


async function readProcessStartTime(pid: number): Promise<string | null> {
  if (process.platform !== "linux" || !Number.isInteger(pid) || pid <= 1) return null;
  try {
    const stat = await fs.readFile(`/proc/${pid}/stat`, "utf8");

    const fields = stat
      .slice(stat.lastIndexOf(")") + 2)
      .trim()
      .split(/\s+/u);

    return fields[19] || null;
  } catch {
    return null;
  }
}


async function isClaimOwnerAlive(owner: ClaimOwner | null): Promise<boolean> {
  const pid = Number(owner?.pid);
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (!owner?.processStartTime) return true;
  return (await readProcessStartTime(pid)) === owner.processStartTime;
}

export class DisplayClaimRegistry {
  private readonly claimDir: string;

  constructor(claimDir = path.join(config.runtimeDir, "display-claims")) {
    this.claimDir = claimDir;
  }

  claimPath(display: number): string {
    if (!Number.isInteger(display) || display < 0) throw new TypeError("Display must be a non-negative integer");
    return path.join(this.claimDir, `display-${display}.claim`);
  }

  async acquire(display: number, { isDisplayInUse = async () => false }: DisplayClaimOptions = {}): Promise<DisplayClaim | null> {
    await ensureDir(this.claimDir);
    const claimPath = this.claimPath(display);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let handle;
      try {
        handle = await fs.open(claimPath, "wx", 0o600);
      } catch (error: unknown) {
        if (getErrorCode(error) !== "EEXIST") throw error;
        if (!(await this.reclaimIfStale(display, claimPath, isDisplayInUse))) return null;
        continue;
      }

      const claim: DisplayClaim = {
        display,
        nonce: randomUUID(),
        path: claimPath,
        pid: process.pid,
        processStartTime: await readProcessStartTime(process.pid),
        createdAt: new Date().toISOString(),
      };

      try {
        await handle.writeFile(`${JSON.stringify(claim)}\n`, "utf8");
      } finally {
        await handle.close();
      }
      return claim;
    }
    return null;
  }

  async reclaimIfStale(display: number, claimPath: string, isDisplayInUse: (display: number) => Promise<boolean> | boolean): Promise<boolean> {
    let owner: ClaimOwner | null = null;
    let ageMs = 0;
    try {
      owner = JSON.parse(await fs.readFile(claimPath, "utf8")) as ClaimOwner;
    } catch {
      try {
        const stat = await fs.stat(claimPath);
        ageMs = Date.now() - stat.mtimeMs;
      } catch {
        return true;
      }
    }

    if (await isClaimOwnerAlive(owner)) return false;
    if (!owner && ageMs < 5000) return false;
    if (await isDisplayInUse(display)) return false;

    try {
      await fs.unlink(claimPath);
      return true;
    } catch (error: unknown) {
      return getErrorCode(error) === "ENOENT";
    }
  }

  async release(claim: DisplayClaim | null | undefined): Promise<boolean> {
    if (!claim || this.claimPath(claim.display) !== claim.path) return false;
    try {
      const current = JSON.parse(await fs.readFile(claim.path, "utf8")) as { nonce?: unknown };
      if (current.nonce !== claim.nonce) return false;
      await fs.unlink(claim.path);
      return true;
    } catch (error: unknown) {
      if (getErrorCode(error) === "ENOENT") return false;
      throw error;
    }
  }
}

export const displayClaimRegistry = new DisplayClaimRegistry();


function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}
