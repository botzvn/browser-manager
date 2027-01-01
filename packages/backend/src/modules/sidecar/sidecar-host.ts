import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

import { logger as getLogger } from '../../utils/logger.js';
import { computeFileSha256, parseSidecarManifest } from './sidecar-manifest.js';
import { resolveBundleBinaryPath, resolveBundleUiDir } from './sidecar-manifest.js';

import type { Socket } from 'node:net';
import type { ChildProcess } from 'node:child_process';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { SidecarActivePointer, SidecarHostOptions, SidecarInfo } from './sidecar.types.js';
import type { SidecarManifest, SidecarRegistryPayload, SidecarStatus } from './sidecar.types.js';

const logger = getLogger('sidecar');

const DEFAULT_HEALTH_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESTARTS = 3;
const DEFAULT_RESTART_WINDOW_MS = 60_000;
const STOP_TIMEOUT_MS = 5_000;


function writeJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tempPath, filePath);
}


function pathMatchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}


/**
 * Supervises at most one active sidecar process (a variant-grouped bundle such as
 * `pro-automation` or `pro-full`) over a Unix Domain Socket, keeping Core OSS free
 * of proprietary code while avoiding multi-process sprawl.
 */
export class SidecarHost {
  readonly #bunRuntimePath: string | null;
  readonly #bunRuntimeSha256: string | null;
  readonly #coreApiUrl: string;
  readonly #healthTimeoutMs: number;
  readonly #maxRestarts: number;
  readonly #modulesDataDir: string;
  readonly #modulesDir: string;
  readonly #pointerPath: string;
  readonly #restartWindowMs: number;
  readonly #socketPath: string;
  readonly #verifyBunRuntime?: (bunPath: string, manifest: SidecarManifest) => boolean;
  readonly #verifySignature?: (manifest: SidecarManifest, binPath: string) => boolean;

  #activeBundleDir: string | null = null;
  #activeManifest: SidecarManifest | null = null;
  #child: ChildProcess | null = null;
  #lastError: string | null = null;
  #moduleToken: string | null = null;
  #restartTimestamps: number[] = [];
  #startedAt: string | null = null;
  #status: SidecarStatus = 'idle';
  #stopping = false;

  constructor(options: SidecarHostOptions) {
    const envBunPath = process.env.BOTZVN_BUN_RUNTIME_PATH?.trim() || '';
    const envBunSha = process.env.BOTZVN_BUN_RUNTIME_SHA256?.trim().toLowerCase() || '';
    this.#bunRuntimePath = options.bunRuntimePath?.trim() || envBunPath || null;
    this.#bunRuntimeSha256 = options.bunRuntimeSha256?.trim().toLowerCase() || envBunSha || null;
    this.#coreApiUrl = options.coreApiUrl.replace(/\/+$/u, '');
    this.#modulesDir = path.join(options.dataDir, 'modules');
    this.#modulesDataDir = path.join(options.dataDir, 'modules-data');
    this.#pointerPath = path.join(this.#modulesDir, 'active.json');
    this.#socketPath = path.join(options.runtimeDir, 'modules', 'active.sock');
    this.#healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    this.#maxRestarts = options.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    this.#restartWindowMs = options.restartWindowMs ?? DEFAULT_RESTART_WINDOW_MS;
    if (options.verifyBunRuntime) {
      this.#verifyBunRuntime = options.verifyBunRuntime;
    }
    if (options.verifySignature) {
      this.#verifySignature = options.verifySignature;
    }
  }

  get socketPath(): string {
    return this.#socketPath;
  }

  get activeBundleDir(): string | null {
    return this.#activeBundleDir;
  }

  get activeManifest(): SidecarManifest | null {
    return this.#activeManifest;
  }

  getUiDir(): string | null {
    if (!this.#activeBundleDir || !this.#activeManifest) return null;
    return resolveBundleUiDir(this.#activeBundleDir, this.#activeManifest);
  }

  getInfo(): SidecarRegistryPayload {
    if (!this.#activeManifest) {
      return { active: null, slot: 'single', status: this.#status };
    }

    const active: SidecarInfo = {
      apiPrefixes: [...this.#activeManifest.apiPrefixes],
      coreApiVersion: this.#activeManifest.coreApiVersion,
      enabledFeatures: [...this.#activeManifest.enabledFeatures],
      id: this.#activeManifest.id,
      lastError: this.#lastError,
      navItems: this.#activeManifest.navItems.map((item) => ({ ...item })),
      pid: this.#child?.pid ?? null,
      restartCount: this.#restartTimestamps.length,
      startedAt: this.#startedAt,
      status: this.#status,
      uiEntry: this.#activeManifest.uiEntry
        ? `/api/v1/modules/active/ui/${this.#activeManifest.uiEntry.replace(/^\/+/u, '')}`
        : null,
      variant: this.#activeManifest.variant,
      version: this.#activeManifest.version,
    };

    return { active, slot: 'single', status: this.#status };
  }

  matchesHttpPath(rawUrlOrPath: string): boolean {
    if (!this.#activeManifest) return false;
    const pathname = rawUrlOrPath.split('?')[0] || '';

    return this.#activeManifest.apiPrefixes.some((prefix) => pathMatchesPrefix(pathname, prefix));
  }

  async loadActive(): Promise<boolean> {
    if (!fs.existsSync(this.#pointerPath)) {
      this.#status = 'idle';

      return false;
    }

    try {
      const pointer = JSON.parse(fs.readFileSync(this.#pointerPath, 'utf8')) as Partial<SidecarActivePointer>;
      if (!pointer.bundleDir || typeof pointer.bundleDir !== 'string') {
        throw new Error('active.json is missing bundleDir.');
      }

      const bundleDir = path.resolve(pointer.bundleDir);
      const manifest = await this.#loadAndVerifyBundle(bundleDir);
      await this.#startProcess(bundleDir, manifest);

      return true;
    } catch (error) {
      this.#lastError = error instanceof Error ? error.message : String(error);
      this.#status = 'error';
      logger.error(`[SidecarHost] Failed to load active sidecar: ${this.#lastError}`);

      return false;
    }
  }

  /**
   * Validates a variant bundle directory, stops any currently running sidecar in the
   * single slot, updates `active.json`, and boots the new variant.
   */
  async activateBundle(bundleDir: string): Promise<SidecarRegistryPayload> {
    const resolvedDir = path.resolve(bundleDir);
    const manifest = await this.#loadAndVerifyBundle(resolvedDir);

    await this.stop();
    this.#restartTimestamps = [];

    const pointer: SidecarActivePointer = {
      activatedAt: new Date().toISOString(),
      bundleDir: resolvedDir,
      id: manifest.id,
      variant: manifest.variant,
      version: manifest.version,
    };

    writeJsonAtomic(this.#pointerPath, pointer);

    await this.#startProcess(resolvedDir, manifest);

    return this.getInfo();
  }

  async reload(): Promise<SidecarRegistryPayload> {
    await this.stop();
    this.#restartTimestamps = [];
    await this.loadActive();

    return this.getInfo();
  }

  async deactivate(): Promise<SidecarRegistryPayload> {
    await this.stop();
    this.#activeBundleDir = null;
    this.#activeManifest = null;
    this.#lastError = null;
    this.#status = 'idle';
    fs.rmSync(this.#pointerPath, { force: true });

    return this.getInfo();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    this.#child = null;
    this.#moduleToken = null;
    this.#startedAt = null;

    if (child && child.exitCode === null && !child.signalCode) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // Process may have exited concurrently.
          }
          resolve();
        }, STOP_TIMEOUT_MS);

        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });

        try {
          child.kill('SIGTERM');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    fs.rmSync(this.#socketPath, { force: true });
    if (this.#activeManifest) {
      this.#status = 'stopped';
    } else {
      this.#status = 'idle';
    }
    this.#stopping = false;
  }

  createProxyMiddleware(): RequestHandler {
    return (req: Request, res: Response, next: NextFunction): void => {
      const rawUrl = String(req.originalUrl || req.url || '');
      if (!this.matchesHttpPath(rawUrl)) {
        next();

        return;
      }

      if (this.#status !== 'ready' || !this.#moduleToken) {
        res.status(503).json({
          error: {
            code: 'SIDECAR_UNAVAILABLE',
            message: 'The installed module sidecar is not ready yet.',
            retryable: true,
          },
        });

        return;
      }

      this.#forwardHttp(req, res);
    };
  }

  handleUpgrade(req: { headers?: http.IncomingHttpHeaders; method?: string; url?: string }, socket: Socket, head: Buffer): boolean {
    const rawUrl = req.url || '/';
    if (!this.matchesHttpPath(rawUrl)) return false;

    if (this.#status !== 'ready' || !this.#moduleToken) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
      socket.destroy();

      return true;
    }

    const upstream = net.createConnection(this.#socketPath);

    upstream.once('connect', () => {
      const headers = { ...(req.headers || {}), 'x-botzvn-module-token': this.#moduleToken! };
      const lines = [`${req.method || 'GET'} ${rawUrl} HTTP/1.1`];
      for (const [key, value] of Object.entries(headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) lines.push(`${key}: ${item}`);
        } else {
          lines.push(`${key}: ${value}`);
        }
      }
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head && head.length > 0) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });

    upstream.on('error', () => {
      if (!socket.destroyed) socket.destroy();
    });

    socket.on('error', () => {
      if (!upstream.destroyed) upstream.destroy();
    });

    return true;
  }

  async #loadAndVerifyBundle(bundleDir: string): Promise<SidecarManifest> {
    const manifestPath = path.join(bundleDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Sidecar manifest not found at ${manifestPath}.`);
    }

    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as unknown;
    const manifest = parseSidecarManifest(raw);
    const binPath = resolveBundleBinaryPath(bundleDir, manifest);
    if (!fs.existsSync(binPath)) {
      throw new Error(`Sidecar binary not found at ${binPath}.`);
    }

    if (manifest.sha256) {
      const actualHash = await computeFileSha256(binPath);
      if (actualHash !== manifest.sha256) {
        throw new Error(`Sidecar binary checksum mismatch (expected ${manifest.sha256}, got ${actualHash}).`);
      }
    }

    if (this.#verifySignature && !this.#verifySignature(manifest, binPath)) {
      throw new Error(`Sidecar bundle signature verification failed for ${manifest.id}@${manifest.version}.`);
    }

    if (manifest.runtime === 'bun-aot-program') {
      await this.#resolveAndVerifyBunRuntime(manifest);
    }

    return manifest;
  }

  async #resolveAndVerifyBunRuntime(manifest: SidecarManifest): Promise<string> {
    const bunPath = this.#bunRuntimePath;
    if (!bunPath || !path.isAbsolute(bunPath)) {
      throw new Error(
        `Shared Bun runtime path must be configured as an absolute path (BOTZVN_BUN_RUNTIME_PATH) for ${manifest.id}@${manifest.version}.`,
      );
    }

    if (!fs.existsSync(bunPath)) {
      throw new Error(`Shared Bun runtime binary not found at ${bunPath}.`);
    }

    if (this.#bunRuntimeSha256) {
      const actualHash = await computeFileSha256(bunPath);
      if (actualHash !== this.#bunRuntimeSha256) {
        throw new Error(
          `Shared Bun runtime checksum mismatch (expected ${this.#bunRuntimeSha256}, got ${actualHash}).`,
        );
      }
    }

    if (this.#verifyBunRuntime && !this.#verifyBunRuntime(bunPath, manifest)) {
      throw new Error(`Shared Bun runtime verification failed for ${manifest.id}@${manifest.version}.`);
    }

    if (manifest.bunVersion) {
      const actualVersion = execFileSync(bunPath, ['--version'], { encoding: 'utf8' }).trim();
      if (actualVersion !== manifest.bunVersion) {
        throw new Error(
          `Shared Bun runtime version mismatch for ${manifest.id}@${manifest.version} (expected ${manifest.bunVersion}, got ${actualVersion}).`,
        );
      }
    }

    return bunPath;
  }

  async #startProcess(bundleDir: string, manifest: SidecarManifest): Promise<void> {
    const binPath = resolveBundleBinaryPath(bundleDir, manifest);
    const moduleDataDir = path.join(this.#modulesDataDir, manifest.id);
    fs.mkdirSync(path.dirname(this.#socketPath), { recursive: true });
    fs.mkdirSync(moduleDataDir, { recursive: true });
    fs.rmSync(this.#socketPath, { force: true });

    const moduleToken = randomBytes(32).toString('hex');
    this.#activeBundleDir = bundleDir;
    this.#activeManifest = manifest;
    this.#moduleToken = moduleToken;
    this.#lastError = null;
    this.#status = 'starting';

    const isSharedRuntime = manifest.runtime === 'bun-aot-program';
    const command = isSharedRuntime ? await this.#resolveAndVerifyBunRuntime(manifest) : binPath;
    const args = isSharedRuntime ? ['--aot-program-file', binPath] : [];

    const child = spawn(command, args, {
      cwd: bundleDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        BOTZVN_CORE_API_URL: this.#coreApiUrl,
        BOTZVN_MODULE_DATA_DIR: moduleDataDir,
        BOTZVN_MODULE_ENABLED_FEATURES: manifest.enabledFeatures.join(','),
        BOTZVN_MODULE_ID: manifest.id,
        BOTZVN_MODULE_SOCKET: this.#socketPath,
        BOTZVN_MODULE_TOKEN: moduleToken,
        BOTZVN_MODULE_VARIANT: manifest.variant,
        BOTZVN_SIDECAR_BUNDLE_DIR: bundleDir,
      },
    });

    this.#child = child;
    this.#startedAt = new Date().toISOString();

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const line = chunk.toString().trim();
      if (line) logger.info(`[sidecar:${manifest.variant}] ${line}`);
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const line = chunk.toString().trim();
      if (line) logger.warn(`[sidecar:${manifest.variant}] ${line}`);
    });

    child.once('exit', (code, signal) => {
      if (this.#child !== child) return;
      this.#child = null;
      this.#moduleToken = null;
      if (this.#stopping) return;

      this.#lastError = `Sidecar exited unexpectedly (code=${code ?? 'none'}, signal=${signal ?? 'none'}).`;
      this.#status = 'degraded';
      logger.warn(`[SidecarHost] ${this.#lastError}`);
      this.#scheduleRestart(bundleDir, manifest);
    });

    try {
      await this.#waitForHealth(manifest.healthPath, child);
      if (this.#child === child) {
        this.#status = 'ready';
        logger.info(`[SidecarHost] Ready id=${manifest.id} variant=${manifest.variant} version=${manifest.version}`);
      }
    } catch (error) {
      this.#lastError = error instanceof Error ? error.message : String(error);
      this.#status = 'error';
      await this.stop();
      this.#status = 'error';
      throw error;
    }
  }

  #scheduleRestart(bundleDir: string, manifest: SidecarManifest): void {
    const now = Date.now();
    this.#restartTimestamps = this.#restartTimestamps.filter((ts) => now - ts < this.#restartWindowMs);
    if (this.#restartTimestamps.length >= this.#maxRestarts) {
      this.#status = 'error';
      logger.error(`[SidecarHost] Restart limit (${this.#maxRestarts}) reached for ${manifest.id}@${manifest.version}.`);

      return;
    }

    const attempt = this.#restartTimestamps.length + 1;
    this.#restartTimestamps.push(now);
    const delayMs = Math.min(5_000, 500 * 2 ** (attempt - 1));

    setTimeout(() => {
      if (this.#stopping || this.#child || this.#activeManifest?.id !== manifest.id) return;
      void this.#startProcess(bundleDir, manifest).catch((error) => {
        logger.error(`[SidecarHost] Restart attempt ${attempt} failed:`, error instanceof Error ? error.message : String(error));
      });
    }, delayMs).unref?.();
  }

  async #waitForHealth(healthPath: string, child: ChildProcess): Promise<void> {
    const deadline = Date.now() + this.#healthTimeoutMs;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode) {
        throw new Error(`Sidecar exited before health check passed (code=${child.exitCode ?? 'none'}).`);
      }

      const healthy = await new Promise<boolean>((resolve) => {
        const req = http.request(
          {
            method: 'GET',
            path: healthPath,
            socketPath: this.#socketPath,
            timeout: 1_000,
          },
          (res) => {
            res.resume();
            resolve((res.statusCode ?? 500) >= 200 && (res.statusCode ?? 500) < 300);
          },
        );
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });
        req.end();
      });

      if (healthy) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error(`Sidecar health check timed out after ${this.#healthTimeoutMs}ms (${healthPath}).`);
  }

  #forwardHttp(req: Request, res: Response): void {
    const incoming = req as unknown as http.IncomingMessage;
    const outgoing = res as unknown as http.ServerResponse;
    const headers: http.OutgoingHttpHeaders = { ...incoming.headers };
    delete headers.host;
    delete headers.connection;
    headers['x-botzvn-module-token'] = this.#moduleToken!;
    if (this.#activeManifest) {
      headers['x-botzvn-module-variant'] = this.#activeManifest.variant;
    }

    const proxyReq = http.request(
      {
        headers,
        method: incoming.method || 'GET',
        path: String(req.originalUrl || incoming.url || '/'),
        socketPath: this.#socketPath,
      },
      (proxyRes) => {
        outgoing.statusCode = proxyRes.statusCode ?? 502;
        for (const [key, value] of Object.entries(proxyRes.headers)) {
          if (value !== undefined && key.toLowerCase() !== 'transfer-encoding') {
            outgoing.setHeader(key, value);
          }
        }
        proxyRes.pipe(outgoing);
      },
    );

    proxyReq.on('error', (error) => {
      if (!outgoing.headersSent) {
        res.status(502).json({
          error: {
            code: 'SIDECAR_PROXY_ERROR',
            message: `Failed to forward request to module sidecar: ${error.message}`,
            retryable: true,
          },
        });
      } else {
        outgoing.destroy(error);
      }
    });

    incoming.pipe(proxyReq);
  }
}
