import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { logger as getLogger } from '../../utils/logger.js';
import { computeFileSha256, parseSidecarManifest } from './sidecar-manifest.js';
import { resolveBundleBinaryPath, resolveBundleUiDir } from './sidecar-manifest.js';

import type { Socket } from 'node:net';
import type { ChildProcess } from 'node:child_process';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { SidecarRegistryPayload, SidecarStatus } from './sidecar.types.js';
import type { SidecarActivePointer, SidecarHostOptions } from './sidecar.types.js';
import type { SidecarInfo, SidecarInstalledSummary, SidecarManifest } from './sidecar.types.js';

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


function resolveDefaultBunRuntimePath(): string | null {
  const candidates = [
    path.join(os.homedir(), '.bun', 'bin', 'bun'),
    '/opt/homebrew/bin/bun',
    '/usr/local/bin/bun',
    '/usr/bin/bun',
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}


function loadOrCreateSessionSecret(runtimeDir: string): string {
  const secretPath = path.join(runtimeDir, 'session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(runtimeDir, { recursive: true });
    const generated = randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, `${generated}\n`, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return randomBytes(32).toString('hex');
  }
}


function resolveSocketPath(runtimeDir: string): string {
  const preferred = path.join(runtimeDir, 'modules', 'active.sock');
  // macOS sun_path limit is 104 bytes including the NUL terminator.
  if (Buffer.byteLength(preferred, 'utf8') <= 100) {
    return preferred;
  }

  const hash = createHash('sha256').update(path.resolve(runtimeDir)).digest('hex').slice(0, 12);
  return path.join('/tmp', `botzvn-sc-${hash}.sock`);
}


function compareSimpleVersion(a: string, b: string): number {
  const parse = (raw: string): number[] =>
    raw
      .trim()
      .replace(/^v/i, '')
      .split(/[+-]/u)[0]!
      .split('.')
      .map((part) => {
        const n = Number.parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });

  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length, 3);

  for (let i = 0; i < len; i += 1) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    if (l > r) return 1;
    if (l < r) return -1;
  }

  return 0;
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
  readonly #sessionSecret: string;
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
    this.#socketPath = resolveSocketPath(options.runtimeDir);
    this.#healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    this.#maxRestarts = options.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    this.#restartWindowMs = options.restartWindowMs ?? DEFAULT_RESTART_WINDOW_MS;

    this.#sessionSecret =
      options.sessionSecret?.trim() ||
      process.env.BOTZVN_SESSION_SECRET?.trim() ||
      loadOrCreateSessionSecret(options.runtimeDir);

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

  getSessionSecret(): string {
    return this.#sessionSecret;
  }

  verifyModuleToken(candidate: string | string[] | undefined): boolean {
    if (!this.#moduleToken || typeof candidate !== 'string' || !candidate) return false;
    const expectedBuf = Buffer.from(this.#moduleToken, 'utf8');
    const actualBuf = Buffer.from(candidate, 'utf8');
    if (expectedBuf.length !== actualBuf.length) return false;

    return timingSafeEqual(expectedBuf, actualBuf);
  }

  hasCapability(capability: string): boolean {
    const normalized = capability.trim().toLowerCase();
    return Boolean(this.#activeManifest?.capabilities?.includes(normalized));
  }

  isReady(): boolean {
    return this.#status === 'ready' && Boolean(this.#moduleToken);
  }

  async requestInternalJson<T>(
    method: 'DELETE' | 'GET' | 'POST' | 'PUT',
    requestPath: string,
    body?: unknown,
    timeoutMs = 15_000,
  ): Promise<T> {
    if (!this.isReady() || !this.#moduleToken) {
      throw new Error('Sidecar is not ready.');
    }

    const payload = body === undefined ? undefined : JSON.stringify(body);

    return new Promise<T>((resolve, reject) => {
      const req = http.request(
        {
          method,
          path: requestPath,
          socketPath: this.#socketPath,
          timeout: timeoutMs,
          headers: {
            'x-botzvn-internal': '1',
            'x-botzvn-module-token': this.#moduleToken!,
            ...(payload !== undefined
              ? {
                  'content-length': Buffer.byteLength(payload),
                  'content-type': 'application/json',
                }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let parsed: unknown = null;
            if (raw) {
              try {
                parsed = JSON.parse(raw);
              } catch {
                parsed = { raw };
              }
            }
            const status = res.statusCode ?? 500;
            if (status >= 400) {
              const errRecord = (parsed && typeof parsed === 'object' ? parsed : {}) as {
                code?: string;
                error?: { code?: string; message?: string } | string;
                message?: string;
              };
              const msg =
                typeof errRecord.error === 'string'
                  ? errRecord.error
                  : errRecord.error?.message || errRecord.message || `Sidecar returned HTTP ${status}`;
              const err = Object.assign(new Error(msg), {
                code: (typeof errRecord.error === 'object' ? errRecord.error?.code : undefined) || errRecord.code,
                status,
                statusCode: status,
              });
              reject(err);
              return;
            }
            resolve(parsed as T);
          });
        },
      );
      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy(new Error(`Sidecar internal request timed out (${method} ${requestPath}).`));
      });
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }

  getUiDir(): string | null {
    if (!this.#activeBundleDir || !this.#activeManifest) return null;
    return resolveBundleUiDir(this.#activeBundleDir, this.#activeManifest);
  }

  #readPointer(): Partial<SidecarActivePointer> | null {
    if (!fs.existsSync(this.#pointerPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#pointerPath, 'utf8')) as unknown;

      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Partial<SidecarActivePointer>)
        : null;
    } catch {
      return null;
    }
  }

  #resolveStoredBundleCandidate(): { bundleDir: string; summary: SidecarInstalledSummary } | null {
    const pointer = this.#readPointer();
    if (pointer?.bundleDir && typeof pointer.bundleDir === 'string' && pointer.bundleDir.trim()) {
      const bundleDir = path.resolve(pointer.bundleDir);
      const manifestPath = path.join(bundleDir, 'manifest.json');
      if (fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<SidecarManifest>;

          const variant =
            typeof pointer.variant === 'string' && pointer.variant.trim()
              ? pointer.variant.trim()
              : typeof manifest.variant === 'string' && manifest.variant.trim()
                ? manifest.variant.trim()
                : 'pro-automation';

          const version =
            typeof pointer.version === 'string' && pointer.version.trim()
              ? pointer.version.trim()
              : typeof manifest.version === 'string' && manifest.version.trim()
                ? manifest.version.trim()
                : '0.0.0';

          const id =
            typeof pointer.id === 'string' && pointer.id.trim()
              ? pointer.id.trim()
              : typeof manifest.id === 'string' && manifest.id.trim()
                ? manifest.id.trim()
                : undefined;

          return {
            bundleDir,
            summary: { ...(id ? { id } : {}), variant, version },
          };
        } catch {
          // Fall through to scanning managed variants.
        }
      }
    }

    const variantsRoot = path.join(this.#modulesDir, 'variants');
    if (!fs.existsSync(variantsRoot)) return null;

    let best: { bundleDir: string; summary: SidecarInstalledSummary } | null = null;
    for (const entry of fs.readdirSync(variantsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const bundleDir = path.join(variantsRoot, entry.name);
      const manifestPath = path.join(bundleDir, 'manifest.json');
      if (!fs.existsSync(manifestPath)) continue;

      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<SidecarManifest>;
        if (typeof manifest.variant !== 'string' || typeof manifest.version !== 'string') continue;

        const candidate: { bundleDir: string; summary: SidecarInstalledSummary } = {
          bundleDir,
          summary: {
            ...(typeof manifest.id === 'string' && manifest.id.trim() ? { id: manifest.id.trim() } : {}),
            variant: manifest.variant.trim(),
            version: manifest.version.trim(),
          },
        };

        if (!best || compareSimpleVersion(candidate.summary.version, best.summary.version) > 0) {
          best = candidate;
        }
      } catch {
        // Ignore unreadable variant directories.
      }
    }

    return best;
  }

  getInfo(): SidecarRegistryPayload {
    if (!this.#activeManifest) {
      const candidate = this.#resolveStoredBundleCandidate();

      return {
        active: null,
        installed: candidate?.summary ?? null,
        slot: 'single',
        status: this.#status,
      };
    }

    const active: SidecarInfo = {
      apiPrefixes: [...this.#activeManifest.apiPrefixes],
      capabilities: [...(this.#activeManifest.capabilities ?? [])],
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

    return {
      active,
      installed: {
        id: this.#activeManifest.id,
        variant: this.#activeManifest.variant,
        version: this.#activeManifest.version,
      },
      slot: 'single',
      status: this.#status,
    };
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
      if (pointer.enabled === false) {
        this.#lastError = null;
        this.#status = 'idle';

        return false;
      }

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
   * Re-activates the deactivated pointer in `active.json`, or falls back to the
   * latest valid bundle stored under `modules/variants`.
   */
  async activateInstalled(): Promise<SidecarRegistryPayload> {
    const candidate = this.#resolveStoredBundleCandidate();
    if (!candidate) {
      throw new Error('No installed Pro module package was found to activate.');
    }

    return this.activateBundle(candidate.bundleDir);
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
      enabled: true,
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

  async deactivate(options?: { removeBundle?: boolean }): Promise<SidecarRegistryPayload> {
    const existingPointer = this.#readPointer();
    let candidateBundleDir = this.#activeBundleDir;
    if (!candidateBundleDir && typeof existingPointer?.bundleDir === 'string' && existingPointer.bundleDir.trim()) {
      candidateBundleDir = path.resolve(existingPointer.bundleDir);
    }

    await this.stop();
    this.#activeBundleDir = null;
    this.#activeManifest = null;
    this.#lastError = null;
    this.#status = 'idle';

    if (options?.removeBundle) {
      fs.rmSync(this.#pointerPath, { force: true });
      if (candidateBundleDir) {
        const variantsRoot = path.resolve(this.#modulesDir, 'variants');
        const resolvedBundle = path.resolve(candidateBundleDir);
        // Guard against deleting dev checkouts or arbitrary directories pointed to by active.json.
        if (resolvedBundle.startsWith(`${variantsRoot}${path.sep}`)) {
          fs.rmSync(resolvedBundle, { force: true, recursive: true });
        }
      }
    } else if (existingPointer?.bundleDir && typeof existingPointer.bundleDir === 'string') {
      writeJsonAtomic(this.#pointerPath, {
        ...existingPointer,
        enabled: false,
      });
    }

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

      if (rawUrl.split('?')[0]?.includes('/internal/')) {
        res.status(403).json({
          error: {
            code: 'FORBIDDEN_INTERNAL_ROUTE',
            message: 'Internal sidecar endpoints cannot be called externally.',
          },
        });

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
      const headers: Record<string, string | string[] | undefined> = { ...(req.headers || {}) };
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === 'x-botzvn-internal' || key.toLowerCase() === 'x-botzvn-module-token') {
          delete headers[key];
        }
      }
      headers['x-botzvn-module-token'] = this.#moduleToken!;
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
    const bunPath = this.#bunRuntimePath ?? resolveDefaultBunRuntimePath();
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

      const parse = (raw: string): [number, number, number] => {
        const parts = raw.replace(/^v/i, '').split(/[+-]/u)[0]?.split('.') ?? [];
        return [Number(parts[0] || 0), Number(parts[1] || 0), Number(parts[2] || 0)];
      };

      const [aMaj, aMin, aPatch] = parse(actualVersion);
      const [rMaj, rMin, rPatch] = parse(manifest.bunVersion);
      const compatible =
        aMaj === rMaj && (aMin > rMin || (aMin === rMin && aPatch >= rPatch));
      if (!compatible) {
        throw new Error(
          `Shared Bun runtime version mismatch for ${manifest.id}@${manifest.version} (expected >= ${manifest.bunVersion} on major ${rMaj}, got ${actualVersion}).`,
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
        BOTZVN_SESSION_SECRET: this.#sessionSecret,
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
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === 'x-botzvn-internal' || key.toLowerCase() === 'x-botzvn-module-token') {
        delete headers[key];
      }
    }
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
