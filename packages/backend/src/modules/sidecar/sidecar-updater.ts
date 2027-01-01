import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { execFile } from 'node:child_process';

import { logger as getLogger } from '../../utils/logger.js';
import { computeFileSha256, parseSidecarManifest } from './sidecar-manifest.js';

import type { SidecarHost } from './sidecar-host.js';
import type { ReleaseManifestEntry, SidecarUpdatePhase } from './sidecar.types.js';
import type { SidecarUpdaterOptions, SidecarUpdateStatus } from './sidecar.types.js';

const execFileAsync = promisify(execFile);
const logger = getLogger('sidecar-updater');

const DEFAULT_VARIANT = 'pro-automation';
const DEFAULT_AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const INITIAL_AUTO_CHECK_DELAY_MS = 10_000;
const DEFAULT_MAX_RETAINED_VERSIONS = 2;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const SAFE_SEGMENT_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;


function resolveCurrentPlatform(): string {
  return `${process.platform}-${process.arch}`;
}


export function compareSemver(a: string, b: string): number {
  const parse = (raw: string): number[] => {
    const cleaned = raw.trim().replace(/^v/i, '').split(/[+-]/u)[0] || '0.0.0';
    return cleaned.split('.').map((part) => {
      const n = Number.parseInt(part, 10);
      return Number.isFinite(n) ? n : 0;
    });
  };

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


function normalizeReleaseEntry(raw: unknown): ReleaseManifestEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  const row = raw as Record<string, unknown>;

  const target = row.target === 'core' ? 'core' : row.target === 'sidecar' ? 'sidecar' : null;
  if (!target) return null;

  const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : '';
  const version = typeof row.version === 'string' && row.version.trim() ? row.version.trim() : '';
  const downloadUrl = typeof row.downloadUrl === 'string' && row.downloadUrl.trim() ? row.downloadUrl.trim() : '';
  const sha256 = typeof row.sha256 === 'string' ? row.sha256.trim().toLowerCase() : '';

  if (!id || !version || !downloadUrl || !SHA256_HEX_RE.test(sha256)) return null;
  if (!/^https?:\/\//i.test(downloadUrl)) return null;

  const entry: ReleaseManifestEntry = {
    downloadUrl,
    id,
    sha256,
    target,
    version,
  };

  if (typeof row.variant === 'string' && row.variant.trim()) entry.variant = row.variant.trim();
  if (typeof row.platform === 'string' && row.platform.trim()) entry.platform = row.platform.trim().toLowerCase();
  if (typeof row.coreApiVersion === 'string' && row.coreApiVersion.trim())
    entry.coreApiVersion = row.coreApiVersion.trim();
  if (typeof row.releaseNotes === 'string' && row.releaseNotes.trim()) entry.releaseNotes = row.releaseNotes.trim();
  if (typeof row.sizeBytes === 'number' && Number.isFinite(row.sizeBytes) && row.sizeBytes > 0)
    entry.sizeBytes = row.sizeBytes;
  if (typeof row.isMandatory === 'boolean') entry.isMandatory = row.isMandatory;

  return entry;
}


function extractManifestEntries(payload: unknown): ReleaseManifestEntry[] {
  const rawList = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).releases)
      ? ((payload as Record<string, unknown>).releases as unknown[])
      : [payload];

  return rawList.map(normalizeReleaseEntry).filter((entry): entry is ReleaseManifestEntry => entry !== null);
}


async function validateTarballEntries(archivePath: string): Promise<string[]> {
  const { stdout } = await execFileAsync('tar', ['-tzf', archivePath], { maxBuffer: 8 * 1024 * 1024 });

  const entries = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  for (const entry of entries) {
    if (entry.startsWith('/') || /^[a-zA-Z]:/u.test(entry) || entry.split(/[\\/]/u).includes('..')) {
      throw new Error(`Unsafe archive entry rejected: "${entry}".`);
    }
  }

  return entries;
}


function findExtractedBundleDir(extractRoot: string): string {
  const directManifest = path.join(extractRoot, 'manifest.json');
  if (fs.existsSync(directManifest)) return extractRoot;

  const children = fs.readdirSync(extractRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
  for (const child of children) {
    const candidate = path.join(extractRoot, child.name);
    if (fs.existsSync(path.join(candidate, 'manifest.json'))) {
      return candidate;
    }
  }

  throw new Error('Extracted sidecar bundle is missing manifest.json.');
}

/**
 * Manages background download, SHA-256 verification, safe A/B extraction,
 * atomic activation, rollback, and retention pruning for the single-slot sidecar.
 * Uses the unified `ReleaseManifestEntry` schema shared with future Core updates.
 */
export class SidecarUpdater {
  readonly #autoCheckIntervalMs: number;
  readonly #autoStage: boolean;
  readonly #manifestUrl: string;
  readonly #maxRetainedVersions: number;
  readonly #platform: string;
  readonly #sidecarHost: SidecarHost;
  readonly #stagingDir: string;
  readonly #variant: string;
  readonly #variantsDir: string;

  #abortController: AbortController | null = null;
  #autoCheckTimer: NodeJS.Timeout | null = null;
  #available: ReleaseManifestEntry | null = null;
  #bytesDownloaded = 0;
  #bytesTotal = 0;
  #error: string | null = null;
  #initialCheckTimer: NodeJS.Timeout | null = null;
  #inFlight: Promise<SidecarUpdateStatus> | null = null;
  #lastCheckedAt: string | null = null;
  #phase: SidecarUpdatePhase = 'idle';
  #stagedBundleDir: string | null = null;
  #stagedVersion: string | null = null;

  constructor(options: SidecarUpdaterOptions) {
    this.#sidecarHost = options.sidecarHost;
    this.#variant = options.variant?.trim() || DEFAULT_VARIANT;
    this.#platform = (options.platform?.trim() || resolveCurrentPlatform()).toLowerCase();
    this.#manifestUrl = options.manifestUrl?.trim() || '';
    this.#autoStage = options.autoStage ?? true;
    this.#autoCheckIntervalMs = options.autoCheckIntervalMs ?? DEFAULT_AUTO_CHECK_INTERVAL_MS;
    this.#maxRetainedVersions = Math.max(2, options.maxRetainedVersions ?? DEFAULT_MAX_RETAINED_VERSIONS);
    this.#stagingDir = path.join(options.dataDir, 'modules', 'staging');
    this.#variantsDir = path.join(options.dataDir, 'modules', 'variants');
  }

  #resolveCurrentVersion(): string | null {
    return this.#sidecarHost.activeManifest?.version ?? this.#sidecarHost.getInfo().installed?.version ?? null;
  }

  #clearStaleUpdateIfSuperseded(): void {
    const currentVersion = this.#resolveCurrentVersion();
    if (!currentVersion) return;

    const trackedVersion = this.#stagedVersion ?? this.#available?.version ?? null;
    if (!trackedVersion || compareSemver(trackedVersion, currentVersion) > 0) return;

    this.#available = null;
    this.#stagedBundleDir = null;
    this.#stagedVersion = null;
    this.#bytesDownloaded = 0;
    this.#bytesTotal = 0;
    this.#error = null;
    if (this.#phase !== 'downloading' && this.#phase !== 'verifying' && this.#phase !== 'extracting' && this.#phase !== 'applying') {
      this.#phase = 'idle';
    }
  }

  getStatus(): SidecarUpdateStatus {
    this.#clearStaleUpdateIfSuperseded();
    const activeVersion = this.#sidecarHost.activeManifest?.version ?? null;

    const progress =
      this.#phase === 'ready'
        ? 100
        : this.#bytesTotal > 0
          ? Math.min(99, Math.round((this.#bytesDownloaded / this.#bytesTotal) * 100))
          : 0;

    return {
      activeVersion,
      progress,
      available: this.#available,
      bytesDownloaded: this.#bytesDownloaded,
      bytesTotal: this.#bytesTotal,
      error: this.#error,
      lastCheckedAt: this.#lastCheckedAt,
      manifestConfigured: Boolean(this.#manifestUrl),
      phase: this.#phase,
      releaseNotes: this.#available?.releaseNotes ?? null,
      stagedVersion: this.#stagedVersion,
      target: 'sidecar',
      variant: this.#variant,
    };
  }

  startAutoCheck(): void {
    if (!this.#manifestUrl || this.#autoCheckTimer || this.#initialCheckTimer) return;

    this.#initialCheckTimer = setTimeout(() => {
      this.#initialCheckTimer = null;
      void this.#runAutoCheck();
    }, INITIAL_AUTO_CHECK_DELAY_MS);

    this.#initialCheckTimer.unref?.();

    this.#autoCheckTimer = setInterval(() => {
      void this.#runAutoCheck();
    }, this.#autoCheckIntervalMs);

    this.#autoCheckTimer.unref?.();
  }

  stopAutoCheck(): void {
    if (this.#initialCheckTimer) {
      clearTimeout(this.#initialCheckTimer);
      this.#initialCheckTimer = null;
    }
    if (this.#autoCheckTimer) {
      clearInterval(this.#autoCheckTimer);
      this.#autoCheckTimer = null;
    }
    this.cancel();
  }

  async #runAutoCheck(): Promise<void> {
    if (this.#inFlight || this.#phase === 'downloading' || this.#phase === 'applying' || this.#phase === 'ready') {
      return;
    }

    try {
      const status = await this.check();
      if (this.#autoStage && status.available && status.phase === 'idle') {
        void this.start();
      }
    } catch (error) {
      logger.warn(
        `[SidecarUpdater] Background check failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async check(manifestUrlOverride?: string): Promise<SidecarUpdateStatus> {
    const url = manifestUrlOverride?.trim() || this.#manifestUrl;
    if (!url) {
      return this.getStatus();
    }

    const previousPhase = this.#phase;
    if (previousPhase === 'idle' || previousPhase === 'error' || previousPhase === 'rolled_back') {
      this.#phase = 'checking';
      this.#error = null;
    }

    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15_000),
        headers: { Accept: 'application/json' },
      });

      if (!res.ok) {
        throw new Error(`Release manifest request failed (HTTP ${res.status}).`);
      }

      const payload = await res.json();
      const entries = extractManifestEntries(payload);
      this.#lastCheckedAt = new Date().toISOString();

      const matching = entries
        .filter((entry) => {
          if (entry.target !== 'sidecar') return false;
          if (entry.variant && entry.variant !== this.#variant) return false;
          if (entry.platform && entry.platform !== this.#platform) return false;
          return true;
        })
        .sort((a, b) => compareSemver(b.version, a.version));

      const candidate = matching[0] ?? null;
      const currentVersion = this.#resolveCurrentVersion();

      if (candidate && (!currentVersion || compareSemver(candidate.version, currentVersion) > 0)) {
        if (
          this.#stagedVersion === candidate.version &&
          this.#stagedBundleDir &&
          fs.existsSync(this.#stagedBundleDir)
        ) {
          this.#available = candidate;
          this.#phase = 'ready';
        } else {
          this.#available = candidate;
          if (previousPhase === 'idle' || previousPhase === 'error' || previousPhase === 'rolled_back') {
            this.#phase = 'idle';
          }
        }
      } else {
        this.#available = null;
        this.#stagedBundleDir = null;
        this.#stagedVersion = null;
        if (previousPhase === 'idle' || previousPhase === 'error' || previousPhase === 'rolled_back' || previousPhase === 'ready') {
          this.#phase = 'idle';
        }
      }

      return this.getStatus();
    } catch (error) {
      this.#error = error instanceof Error ? error.message : String(error);
      this.#phase = 'error';

      return this.getStatus();
    }
  }

  async start(entryOverride?: ReleaseManifestEntry): Promise<SidecarUpdateStatus> {
    if (this.#inFlight) return this.#inFlight;

    const entry = entryOverride ? normalizeReleaseEntry(entryOverride) : this.#available;
    if (!entry) {
      throw new Error(
        'No sidecar update is available to download. Run check first or provide a release manifest entry.',
      );
    }

    if (!SAFE_SEGMENT_RE.test(entry.version) || !SAFE_SEGMENT_RE.test(entry.variant ?? this.#variant)) {
      throw new Error('Invalid sidecar version or variant name.');
    }

    this.#available = entry;
    this.#error = null;
    this.#bytesDownloaded = 0;
    this.#bytesTotal = entry.sizeBytes ?? 0;
    this.#phase = 'downloading';
    this.#abortController = new AbortController();

    const task = this.#downloadAndStage(entry, this.#abortController.signal);
    this.#inFlight = task;

    try {
      return await task;
    } finally {
      if (this.#inFlight === task) {
        this.#inFlight = null;
        this.#abortController = null;
      }
    }
  }

  cancel(): SidecarUpdateStatus {
    if (this.#abortController) {
      this.#abortController.abort();
      this.#abortController = null;
    }
    if (this.#phase === 'downloading' || this.#phase === 'verifying' || this.#phase === 'extracting') {
      this.#phase = 'idle';
      this.#bytesDownloaded = 0;
      this.#error = null;
    }

    return this.getStatus();
  }

  async #downloadAndStage(entry: ReleaseManifestEntry, signal: AbortSignal): Promise<SidecarUpdateStatus> {
    const variant = entry.variant ?? this.#variant;
    const safeName = `${variant}-${entry.version}`;
    const partPath = path.join(this.#stagingDir, `${safeName}.tar.gz.part`);
    const archivePath = path.join(this.#stagingDir, `${safeName}.tar.gz`);
    const tempExtractDir = path.join(this.#stagingDir, `${safeName}-extract`);
    const targetDir = path.join(this.#variantsDir, safeName);

    fs.mkdirSync(this.#stagingDir, { recursive: true });
    fs.mkdirSync(this.#variantsDir, { recursive: true });
    fs.rmSync(partPath, { force: true });
    fs.rmSync(tempExtractDir, { force: true, recursive: true });

    try {
      const res = await fetch(entry.downloadUrl, { signal });
      if (!res.ok || !res.body) {
        throw new Error(`Failed to download sidecar bundle (HTTP ${res.status}).`);
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > 0) this.#bytesTotal = contentLength;

      const writeStream = fs.createWriteStream(partPath);
      const nodeStream = Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream);

      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          nodeStream.destroy(new Error('Download cancelled.'));
          writeStream.destroy();
          reject(new Error('Download cancelled.'));
        };

        signal.addEventListener('abort', onAbort, { once: true });

        nodeStream.on('data', (chunk: Buffer) => {
          this.#bytesDownloaded += chunk.length;
        });

        nodeStream.on('error', (err) => {
          signal.removeEventListener('abort', onAbort);
          writeStream.destroy();
          reject(err);
        });

        writeStream.on('error', (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        });

        writeStream.on('finish', () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        });

        nodeStream.pipe(writeStream);
      });

      this.#phase = 'verifying';
      const actualSha = await computeFileSha256(partPath);
      if (actualSha !== entry.sha256.toLowerCase()) {
        throw new Error(
          `SHA-256 mismatch (expected ${entry.sha256.slice(0, 12)}..., got ${actualSha.slice(0, 12)}...).`,
        );
      }

      fs.renameSync(partPath, archivePath);

      this.#phase = 'extracting';
      await validateTarballEntries(archivePath);
      fs.mkdirSync(tempExtractDir, { recursive: true });
      await execFileAsync('tar', ['-xzf', archivePath, '-C', tempExtractDir]);

      const extractedRoot = findExtractedBundleDir(tempExtractDir);
      const rawManifest = JSON.parse(fs.readFileSync(path.join(extractedRoot, 'manifest.json'), 'utf8'));
      const manifest = parseSidecarManifest(rawManifest);

      if (manifest.variant !== variant) {
        throw new Error(`Bundle variant mismatch (expected "${variant}", got "${manifest.variant}").`);
      }

      fs.rmSync(targetDir, { force: true, recursive: true });
      fs.renameSync(extractedRoot, targetDir);
      fs.rmSync(tempExtractDir, { force: true, recursive: true });
      fs.rmSync(archivePath, { force: true });

      this.#stagedBundleDir = targetDir;
      this.#stagedVersion = manifest.version;
      this.#phase = 'ready';

      return this.getStatus();
    } catch (error) {
      fs.rmSync(partPath, { force: true });
      fs.rmSync(archivePath, { force: true });
      fs.rmSync(tempExtractDir, { force: true, recursive: true });

      if (signal.aborted) {
        this.#phase = 'idle';
        this.#bytesDownloaded = 0;
        this.#error = null;

        return this.getStatus();
      }

      this.#error = error instanceof Error ? error.message : String(error);
      this.#phase = 'error';
      logger.warn(`[SidecarUpdater] Stage failed: ${this.#error}`);

      return this.getStatus();
    }
  }

  async activate(): Promise<SidecarUpdateStatus> {
    if (!this.#stagedBundleDir || !fs.existsSync(this.#stagedBundleDir)) {
      throw new Error('No staged sidecar bundle is ready to activate.');
    }

    const nextBundleDir = this.#stagedBundleDir;
    const previousBundleDir = this.#sidecarHost.activeBundleDir;
    const nextVersion = this.#stagedVersion;
    const currentVersion = this.#resolveCurrentVersion();

    if (nextVersion && currentVersion && compareSemver(nextVersion, currentVersion) <= 0) {
      this.#clearStaleUpdateIfSuperseded();
      throw new Error(
        `Refusing to downgrade Pro module from v${currentVersion} to v${nextVersion}.`,
      );
    }

    this.#phase = 'applying';
    this.#error = null;

    try {
      await this.#sidecarHost.activateBundle(nextBundleDir);
      this.#stagedBundleDir = null;
      this.#stagedVersion = null;
      this.#available = null;
      this.#bytesDownloaded = 0;
      this.#bytesTotal = 0;
      this.#phase = 'idle';
      this.#pruneOldVariants(nextBundleDir, previousBundleDir);

      logger.info(`[SidecarUpdater] Activated sidecar ${this.#variant}@${nextVersion ?? 'unknown'}.`);

      return this.getStatus();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      logger.error(`[SidecarUpdater] Activation failed for ${nextVersion ?? nextBundleDir}: ${reason}`);

      if (previousBundleDir && previousBundleDir !== nextBundleDir && fs.existsSync(previousBundleDir)) {
        try {
          await this.#sidecarHost.activateBundle(previousBundleDir);
          this.#error = `Activation failed (${reason}); rolled back to previous version.`;
          this.#phase = 'rolled_back';
        } catch (rollbackError) {
          this.#error = `Activation failed (${reason}); rollback also failed: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`;
          this.#phase = 'error';
        }
      } else {
        this.#error = reason;
        this.#phase = 'error';
      }

      this.#stagedBundleDir = null;
      this.#stagedVersion = null;

      return this.getStatus();
    }
  }

  clearDownloadedBundles(): number {
    this.cancel();
    this.#stagedBundleDir = null;
    this.#stagedVersion = null;
    this.#available = null;
    this.#bytesDownloaded = 0;
    this.#bytesTotal = 0;
    this.#error = null;
    this.#phase = 'idle';

    let removedVariantCount = 0;

    if (fs.existsSync(this.#variantsDir)) {
      for (const entry of fs.readdirSync(this.#variantsDir)) {
        fs.rmSync(path.join(this.#variantsDir, entry), { force: true, recursive: true });
        removedVariantCount += 1;
      }
    }

    if (fs.existsSync(this.#stagingDir)) {
      for (const entry of fs.readdirSync(this.#stagingDir)) {
        fs.rmSync(path.join(this.#stagingDir, entry), { force: true, recursive: true });
      }
    }

    return removedVariantCount;
  }

  #pruneOldVariants(activeDir: string, previousDir: string | null): void {
    if (!fs.existsSync(this.#variantsDir)) return;

    const keep = new Set<string>([path.resolve(activeDir)]);
    if (previousDir) keep.add(path.resolve(previousDir));

    const candidates = fs
      .readdirSync(this.#variantsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const full = path.resolve(this.#variantsDir, d.name);
        return { full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const item of candidates) {
      if (keep.size >= this.#maxRetainedVersions) break;
      keep.add(item.full);
    }

    for (const item of candidates) {
      if (!keep.has(item.full)) {
        fs.rmSync(item.full, { force: true, recursive: true });
      }
    }
  }
}
