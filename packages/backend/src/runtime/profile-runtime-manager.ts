import path from 'node:path';
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { stripStaticLicenseTokenPrefix } from '@botzvn/utils';

import { config } from '../config.js';
import { AppError } from '../errors.js';
import { Allocator } from './allocator.js';
import { ensureDir, pathExists } from '../utils/fs.js';
import { logger as getLogger } from '../utils/logger.js';
import { isPortOpen, waitForPort } from './port-utils.js';
import { callCDP, getBrowserWebSocketUrl } from './cdp-client.js';
import { displayClaimRegistry } from './display-claim-registry.js';
import { buildNativeTargetRecord } from './runtime-context-manager.js';
import { createBrowserEarlyExitError } from './browser-launch-error.js';
import { DedicatedBrowserSession } from './dedicated-browser-session.js';
import { shouldRefreshLaunchEntitlement } from './browser-auth-retry.js';
import { NativeContextConfigClient } from './native-context-config-client.js';
import { spawnLogged, stopProcessTree, waitForProcessExit } from './process-utils.js';
import { buildBrowserLaunchArgs, resolveLaunchOrigin } from './runtime-host-manager.js';
import { assertExecutable, pauseProcessTree, resumeProcessTree } from './process-utils.js';
import { stripChromiumManagedFingerprintFields } from '../modules/profiles/profiles.service.js';
import { isBlockMediaMode, normalizeMediaSavingMode } from '../modules/profiles/profiles.service.js';
import { normalizeMemoryMode, normalizeResourceSavingMode } from '../modules/profiles/profiles.service.js';
import { normalizeRuntimeScale, normalizeRuntimeScaleMode } from '../modules/profiles/profiles.service.js';
import { DEFAULT_CONCURRENCY_SLOT_DIMENSIONS, resolveConcurrencyPolicy } from './runtime-concurrency-policy.js';

import type { DisplayClaim } from './display-claim-registry.js';
import type { ProcessTreeQuiescer, ProfileRepository } from './profile-runtime-manager.interface.js';
import type { RuntimeContextManagerPort, RuntimeDisplay } from './profile-runtime-manager.interface.js';
import type { RuntimeSchedulerPort, SessionTargetBinding } from './profile-runtime-manager.interface.js';
import type { RuntimeHostManagerPort, RuntimeHostReference } from './profile-runtime-manager.interface.js';
import type { ConcurrencySlotDimensions, EffectiveConcurrencyPolicy } from './runtime-concurrency-policy.js';
import type { ProfileRuntimeManagerOptions, RefreshTokenHook } from './profile-runtime-manager.interface.js';
import type { AutomationIdlePolicy, DynamicRecord, LaunchContext } from './profile-runtime-manager.interface.js';
import type { RuntimeInstance, RuntimeLaunchOrigin, RuntimeProfile } from './profile-runtime-manager.interface.js';
import type { ResolveTokenHook, RuntimeConfigRecord, RuntimeContext } from './profile-runtime-manager.interface.js';

const logger = getLogger('core');


function isDynamicRecord(value: unknown): value is DynamicRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}


function hasCompatibleRuntimeHostDisplay(host: RuntimeHostReference, policy: EffectiveConcurrencyPolicy): boolean {
  const physical = host.runtimeDisplay?.physical;
  if (
    physical &&
    physical.width === policy.display.width &&
    physical.height === policy.display.height &&
    host.displaySlots?.capacity === policy.display.capacity
  ) {
    return true;
  }

  const columns = Math.min(policy.display.capacity, Math.ceil(Math.sqrt(policy.display.capacity)));
  const rows = Math.ceil(policy.display.capacity / columns);
  const requiredSlotWidth = policy.display.width / columns;
  const requiredSlotHeight = policy.display.height / rows;

  return Boolean(
    host.displaySlots &&
    host.displaySlots.capacity >= policy.display.capacity &&
    host.displaySlots.slotWidth === requiredSlotWidth &&
    host.displaySlots.slotHeight === requiredSlotHeight,
  );
}
const PERSISTENT_CONTEXT_PREFIX = 'BotzvnContext-';
const PERSISTENT_CONTEXT_LINEAGE_FILE = '.botzvn-lineage.json';
const NON_TRANSFERABLE_PROFILE_ENTRY_NAMES = new Set([
  'Cache',
  'Code Cache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GPUCache',
  'Network Action Predictor',
  'Service Worker',
  'Session Storage',
  'Sessions',
  'Shared Dictionary',
]);
const REMOUNT_RESET_PROFILE_ENTRY_NAMES = new Set(['LOCK', 'SingletonLock', 'SingletonCookie', 'SingletonSocket']);
const LEGACY_SEED_SKIP_ENTRY_NAMES = new Set([
  ...REMOUNT_RESET_PROFILE_ENTRY_NAMES,
  'LOG',
  'LOG.old',
]);
const LEGACY_SEED_MARKER = '.botzvn-legacy-seed.json';
const REVISION_IGNORED_FILE_NAMES = new Set(['LOCK', 'LOG', 'LOG.old', PERSISTENT_CONTEXT_LINEAGE_FILE]);


function persistentContextPath(profile: RuntimeProfile, contextId: string): string {
  if (!profile?.userDataDir)
    throw new AppError('Profile storage directory is unavailable', 409, 'PROFILE_STORAGE_UNAVAILABLE');

  if (!/^[A-Za-z0-9_-]{1,80}$/u.test(contextId))
    throw new AppError('Persistent context ID is invalid', 400, 'PERSISTENT_CONTEXT_ID_INVALID');

  return path.join(profile.userDataDir, `${PERSISTENT_CONTEXT_PREFIX}${contextId}`);
}


/**
 * Discard network runtime state that is bound to the previous browser-process
 * mount while preserving the context owner's durable identity and origin data.
 */
export async function preparePersistentProfileStorageForRemount(
  profile: DynamicRecord,
  contextId: string,
): Promise<{ contextPath: string; removedEntries: string[] }> {
  const contextPath = persistentContextPath(profile as RuntimeProfile, contextId);
  if (!(await pathExists(contextPath))) return { contextPath, removedEntries: [] };

  const removedEntries = [];
  for (const entryName of REMOUNT_RESET_PROFILE_ENTRY_NAMES) {
    const entryPath = path.join(contextPath, entryName);
    if (!(await pathExists(entryPath))) continue;
    await fs.rm(entryPath, { recursive: true, force: true });
    removedEntries.push(entryName);
  }

  if (removedEntries.length > 0) {
    logger.info(
      `[ProfileRuntimeManager] Reset persistent remount runtime state context=${contextId} removed=${removedEntries.join(',')}`,
    );
  }
  return { contextPath, removedEntries };
}


/**
 * Migrate legacy per-profile Chromium `Default/` state into the first Native
 * persistent `BotzvnContext-<id>/` directory before launching the host so
 * existing cookies and site logins survive upgrades from legacy `browser-aio`.
 */
export async function seedPersistentContextFromLegacyDefault(
  profile: RuntimeProfile,
  contextId = `legacy-${createHash('sha256').update(profile.id).digest('hex').slice(0, 32)}`,
): Promise<string | null> {
  if (!profile?.userDataDir) return null;

  const targetPath = persistentContextPath(profile, contextId);
  const stagingPath = path.join(profile.userDataDir, `.botzvn-legacy-seed-${contextId}`);

  const entries = await fs.readdir(profile.userDataDir, { withFileTypes: true }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });

  if (entries.some((entry) => entry.name === `${PERSISTENT_CONTEXT_PREFIX}${contextId}`)) {
    const marker: unknown = JSON.parse(await fs.readFile(path.join(targetPath, LEGACY_SEED_MARKER), 'utf8'));
    if (!isDynamicRecord(marker) || marker.profileId !== profile.id || marker.contextId !== contextId) {
      throw new AppError('Legacy migration destination has a different owner', 409, 'LEGACY_PROFILE_SEED_CONFLICT');
    }
    return contextId;
  }

  if (entries.some((entry) => entry.isDirectory() && entry.name.startsWith(PERSISTENT_CONTEXT_PREFIX))) {
    throw new AppError(
      'Existing native storage has no canonical baseline; select or repair its owner before migration',
      409,
      'LEGACY_PROFILE_SEED_CONFLICT',
    );
  }

  const legacyDefaultDir = path.join(profile.userDataDir, 'Default');

  const defaultStat = await fs.stat(legacyDefaultDir).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });

  if (!defaultStat) return null;
  if (!defaultStat.isDirectory()) return null;
  if ((await fs.readdir(legacyDefaultDir)).length === 0) return null;

  try {
    await fs.rm(stagingPath, { recursive: true, force: true });

    await fs.cp(legacyDefaultDir, stagingPath, {
      recursive: true,
      filter: (sourcePath) => {
        const relativePath = path.relative(legacyDefaultDir, sourcePath);
        if (!relativePath) return true;
        return (
          !NON_TRANSFERABLE_PROFILE_ENTRY_NAMES.has(relativePath) &&
          !LEGACY_SEED_SKIP_ENTRY_NAMES.has(path.basename(sourcePath))
        );
      },
    });

    await fs.writeFile(path.join(stagingPath, LEGACY_SEED_MARKER), JSON.stringify({ contextId, profileId: profile.id }));
    await fs.rename(stagingPath, targetPath);

    logger.info(
      `[ProfileRuntimeManager] Seeded persistent context=${contextId} for profile=${profile.id} from legacy Default storage`,
    );

    return contextId;
  } catch (error) {
    await fs.rm(stagingPath, { recursive: true, force: true }).catch(() => {});

    logger.warn(
      `[ProfileRuntimeManager] Failed to seed persistent context from legacy Default for profile=${profile.id}:`,
      error,
    );

    throw new AppError('Legacy profile migration failed; original storage was preserved', 500, 'LEGACY_PROFILE_SEED_FAILED');
  }
}


export async function assertDedicatedProfileStorageAvailable(
  profile: RuntimeProfile,
  nativeHost?: RuntimeHostReference | null,
): Promise<void> {
  if (nativeHost) {
    throw new AppError(
      'A native runtime is still using this profile; stop it before starting a dedicated process',
      409,
      'PROFILE_RUNTIME_IN_USE',
    );
  }
  if (!profile.userDataDir) return;

  const entries = await fs.readdir(profile.userDataDir).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });

  if (!entries.some((entry) => entry.startsWith(PERSISTENT_CONTEXT_PREFIX))) return;

  const defaultEntries = await fs.readdir(path.join(profile.userDataDir, 'Default')).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });

  if (profile.runtimeMode === 'dedicated_process' && defaultEntries.length > 0) return;

  throw new AppError(
    'Native profile state exists without selected dedicated storage; an explicit storage migration is required',
    409,
    'PROFILE_RUNTIME_MODE_SWITCH_REQUIRES_MIGRATION',
  );
}


function shouldIgnoreRevisionEntry(entryName: string, isDirectory: boolean): boolean {
  if (REVISION_IGNORED_FILE_NAMES.has(entryName)) return true;
  if (!isDirectory && /(?:-journal|-wal|-shm)$/u.test(entryName)) return true;
  return isDirectory && NON_TRANSFERABLE_PROFILE_ENTRY_NAMES.has(entryName);
}


/**
 * Fingerprints durable Chromium profile state without reading cookie or site
 * data values. Volatile session and cache trees are excluded so ordinary page
 * activity does not rotate a conversation context.
 */
export async function persistentContextStorageRevision(
  profile: RuntimeProfile,
  contextId: string,
): Promise<string | null> {
  const rootPath = persistentContextPath(profile, contextId);
  let rootStat;
  try {
    rootStat = await fs.lstat(rootPath, { bigint: true });
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;

    throw error;
  }
  if (!rootStat.isDirectory()) return null;

  const digest = createHash('sha256');

  async function visit(directoryPath: string, relativeDirectory: string): Promise<void> {
    const entries = await fs.readdir(directoryPath, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      if (shouldIgnoreRevisionEntry(entry.name, entry.isDirectory())) continue;

      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const entryPath = path.join(directoryPath, entry.name);
      const stat = await fs.lstat(entryPath, { bigint: true });
      const kind = stat.isDirectory() ? 'directory' : stat.isSymbolicLink() ? 'symlink' : 'file';
      digest.update(`${relativePath}\0${kind}\0${stat.size}\0${stat.mtimeNs}\n`);

      if (stat.isDirectory()) await visit(entryPath, relativePath);
    }
  }

  await visit(rootPath, '');

  return digest.digest('hex');
}


function buildBotzvnProxyUrl(profile: RuntimeProfile): string | null {
  const proxy = profile?.proxy && typeof profile.proxy === 'object' ? profile.proxy : null;
  const host = String(proxy?.host || profile?.proxyHost || profile?.proxy_host || '').trim();
  const port = Number(proxy?.port || profile?.proxyPort || profile?.proxy_port || 0);
  if (!host || !Number.isFinite(port) || port <= 0) return null;

  const rawType = String(proxy?.type || profile?.proxyType || profile?.proxy_type || 'http')
    .trim()
    .toLowerCase();

  const scheme = ['socks5', 'socks4', 'https'].includes(rawType) ? rawType : 'http';

  const username = proxy?.username || profile?.proxyUsername || profile?.proxy_username;
  const password = proxy?.password || profile?.proxyPassword || profile?.proxy_password;

  const auth = username
    ? [username, password]
        .filter(Boolean)
        .map((value) => encodeURIComponent(String(value)))
        .join(':') + '@'
    : '';

  return `${scheme}://${auth}${host}:${port}`;
}


export function resolveLaunchMemoryMode(profile: RuntimeProfile): string {
  const memoryMode = normalizeMemoryMode(profile?.memoryMode);
  // Heap limits must be explicitly selected, independently of rendering savings.
  return memoryMode === 'inherit' ? 'off' : memoryMode;
}


const DEFAULT_MOBILE_SCREEN_WIDTH = 412;
const DEFAULT_MOBILE_SCREEN_HEIGHT = 915;


export function isMobileRuntimeProfile(profile: RuntimeProfile | null | undefined): boolean {
  const fingerprint = isDynamicRecord(profile?.fingerprint) ? profile.fingerprint : null;
  const fingerprintOverrides = isDynamicRecord(profile?.fingerprint_overrides) ? profile.fingerprint_overrides : null;

  const mobileEmulation =
    (isDynamicRecord(fingerprint?.mobile_emulation) ? fingerprint.mobile_emulation : null) ||
    (isDynamicRecord(fingerprintOverrides?.mobile_emulation) ? fingerprintOverrides.mobile_emulation : null);

  if (mobileEmulation?.enabled === true) return true;

  const os = String(profile?.os || fingerprint?.os || '')
    .trim()
    .toLowerCase();

  if (os.includes('android') || os.includes('ios')) return true;

  const screen = isDynamicRecord(profile?.screen)
    ? profile.screen
    : isDynamicRecord(fingerprint?.screen)
      ? fingerprint.screen
      : null;

  const width = Number(screen?.width);
  const height = Number(screen?.height);

  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > width;
}


export function resolveRuntimeDisplay(profile: RuntimeProfile): RuntimeDisplay {
  const fingerprint = isDynamicRecord(profile?.fingerprint) ? profile.fingerprint : null;
  const fingerprintScreen = isDynamicRecord(fingerprint?.screen) ? fingerprint.screen : null;
  const isMobile = isMobileRuntimeProfile(profile);
  const fallbackWidth = isMobile ? DEFAULT_MOBILE_SCREEN_WIDTH : config.defaultWidth || 1366;
  const fallbackHeight = isMobile ? DEFAULT_MOBILE_SCREEN_HEIGHT : config.defaultHeight || 768;
  const mode = normalizeRuntimeScaleMode(profile?.runtimeScaleMode);
  const requestedScale = mode === 'half' ? 0.5 : mode === 'custom' ? normalizeRuntimeScale(profile?.runtimeScale) : 1;
  const scale = mode === 'off' ? 1 : requestedScale;

  const configuredWidth = Number(profile?.screen?.width) || Number(fingerprintScreen?.width) || 0;
  const minViewportWidth = isMobile ? 0 : Number(fingerprintScreen?.innerWidth) || 0;
  const logicalWidth = Math.max(320, Math.trunc(Math.max(configuredWidth, minViewportWidth) || fallbackWidth));

  const logicalHeight = Math.max(
    240,
    Math.trunc(Number(profile?.screen?.height) || Number(fingerprintScreen?.height) || fallbackHeight),
  );

  const physicalWidth =
    mode === 'off' ? logicalWidth : Math.max(320, Math.min(logicalWidth, Math.round(logicalWidth * scale)));
  const physicalHeight =
    mode === 'off' ? logicalHeight : Math.max(240, Math.min(logicalHeight, Math.round(logicalHeight * scale)));
  const actualScale = Math.min(physicalWidth / logicalWidth, physicalHeight / logicalHeight);

  return {
    mode,
    enabled: mode !== 'off' && actualScale < 1,
    requestedScale: scale,
    scale: actualScale,
    logical: { width: logicalWidth, height: logicalHeight },
    physical: { width: physicalWidth, height: physicalHeight },
  };
}


function hasExplicitProfileScreen(profile: RuntimeProfile | null | undefined): boolean {
  if (!profile) return false;
  const fingerprint = isDynamicRecord(profile.fingerprint) ? profile.fingerprint : null;
  const fingerprintScreen = isDynamicRecord(fingerprint?.screen) ? fingerprint.screen : null;

  return (
    (Number(profile.screen?.width) > 0 && Number(profile.screen?.height) > 0) ||
    (Number(fingerprintScreen?.width) > 0 && Number(fingerprintScreen?.height) > 0) ||
    Number(fingerprintScreen?.innerWidth) > 0
  );
}


export function resolveProfileConcurrencySlotDimensions(
  profile: RuntimeProfile | null | undefined,
): ConcurrencySlotDimensions {
  if (!profile || (!isMobileRuntimeProfile(profile) && !hasExplicitProfileScreen(profile))) {
    return DEFAULT_CONCURRENCY_SLOT_DIMENSIONS;
  }

  return resolveRuntimeDisplay(profile).physical;
}


export function resolveProfileConcurrencyPolicy(
  profile: RuntimeProfile | null | undefined,
  sessionOrRunOverride: unknown = {},
  globalConfig: unknown = {},
): EffectiveConcurrencyPolicy {
  return resolveConcurrencyPolicy(
    globalConfig,
    profile?.concurrencyConfig,
    sessionOrRunOverride,
    resolveProfileConcurrencySlotDimensions(profile),
  );
}


function defaultDevicePixelRatioForProfile(profile: RuntimeProfile, parsedConfig: RuntimeConfigRecord): number {
  const screen = parsedConfig?.screen || {};
  if (Number(screen.devicePixelRatio) > 0) return Number(screen.devicePixelRatio);

  const os = String(profile?.os || '').toLowerCase();
  const ua = String(parsedConfig?.navigator?.userAgent || '').toLowerCase();

  const platform = String(
    parsedConfig?.client_hints?.platform || parsedConfig?.navigator?.platform || '',
  ).toLowerCase();

  if (os.includes('mac') || platform.includes('mac') || ua.includes('mac os')) return 2;

  return 1;
}


function ensureRuntimeScaleDpr(profile: RuntimeProfile, parsedConfig: RuntimeConfigRecord): RuntimeConfigRecord {
  if (!parsedConfig || typeof parsedConfig !== 'object') return parsedConfig;

  parsedConfig.screen = parsedConfig.screen && typeof parsedConfig.screen === 'object' ? parsedConfig.screen : {};
  if (Number(parsedConfig.screen.devicePixelRatio) > 0) return parsedConfig;

  parsedConfig.screen.devicePixelRatio = defaultDevicePixelRatioForProfile(profile, parsedConfig);
  return parsedConfig;
}


export function applyRuntimeDisplayConfig(
  profile: RuntimeProfile,
  parsedConfig: RuntimeConfigRecord,
  runtimeDisplay: RuntimeDisplay = resolveRuntimeDisplay(profile),
): RuntimeConfigRecord {
  if (!parsedConfig || typeof parsedConfig !== 'object') return parsedConfig;
  if (!runtimeDisplay?.enabled) return parsedConfig;

  ensureRuntimeScaleDpr(profile, parsedConfig);
  parsedConfig.runtime = parsedConfig.runtime && typeof parsedConfig.runtime === 'object' ? parsedConfig.runtime : {};
  parsedConfig.runtime.displayScale = runtimeDisplay.scale;
  parsedConfig.runtime.displayMode = runtimeDisplay.mode;
  parsedConfig.runtime.logicalWidth = runtimeDisplay.logical.width;
  parsedConfig.runtime.logicalHeight = runtimeDisplay.logical.height;
  parsedConfig.runtime.physicalWidth = runtimeDisplay.physical.width;
  parsedConfig.runtime.physicalHeight = runtimeDisplay.physical.height;
  return parsedConfig;
}

// Fallback list used when config-api is unreachable.
const FALLBACK_BLOCKED_URLS = Object.freeze([
  '*video*.fbcdn.net*',
  '*scontent*.fbcdn.net/m1/v/*',
  '*scontent*.fbcdn.net/*/v/*',
  '*video*.cdninstagram.com*',
  '*.tiktokcdn.com/video/*',
  '*.googlevideo.com/*',
]);


async function fetchDefaultBlockedUrls(token: string): Promise<string[]> {
  try {
    // Keep the runtime manager independent from context initialization. A
    // static import here creates an ESM cycle once RuntimeHostManager imports
    // the runtime-display helpers from this module.
    const { configApiService } = await import('../context.js');
    if (!configApiService) return [];

    const data = (await configApiService.fetchOption('blocked-urls', {}, token)) as DynamicRecord;
    return Array.isArray(data?.patterns) && data.patterns.length > 0 ? [...data.patterns] : [...FALLBACK_BLOCKED_URLS];
  } catch (err: unknown) {
    logger.warn(
      '[blocked-urls] config-cache fetch failed, using fallback:',
      err instanceof Error ? err.message : String(err),
    );

    return [...FALLBACK_BLOCKED_URLS];
  }
}


export async function buildRuntimeConfig(profile: RuntimeProfile, token: string): Promise<DynamicRecord> {
  const mediaSavingMode = normalizeMediaSavingMode(profile.mediaSavingMode);
  const resourceSaving: DynamicRecord = { mediaSavingMode };

  if (isBlockMediaMode(mediaSavingMode)) {
    // Always tell C++ to apply blocking (it only understands "block-media")
    resourceSaving.mediaSavingMode = 'block-media';

    const customPatterns = Array.isArray(profile.blockedUrls) ? profile.blockedUrls.filter(Boolean) : [];

    // Resolve which URL lists to use based on the chosen sub-mode.
    // Legacy "block-media" is treated as "block-media-extend" for backward compat.
    const useDefaults = mediaSavingMode !== 'block-media-custom';
    const useCustom = mediaSavingMode !== 'block-media-default';

    const defaultPatterns = useDefaults ? await fetchDefaultBlockedUrls(token) : [];
    resourceSaving.blockedUrls = [...new Set([...defaultPatterns, ...(useCustom ? customPatterns : [])])];
  }

  return { resource_saving: resourceSaving };
}

export class ProfileRuntimeManager {
  declare _activeExternalAutomationLeases: Map<string, number>;
  declare _allocationLock: Promise<unknown>;
  declare _automationIdleStopMs: number | undefined;
  declare _contextManager: RuntimeContextManagerPort;
  declare _hostManager: RuntimeHostManagerPort;
  declare _idleStopTimers: Map<string, ReturnType<typeof setTimeout>>;
  declare _processTreeQuiescer: ProcessTreeQuiescer;
  declare _refreshTokenHook: RefreshTokenHook | null;
  declare _resolveTokenHook: ResolveTokenHook | null;
  declare _scheduledAutomationIdleStopMs: number | undefined;
  declare _scheduler: RuntimeSchedulerPort;
  declare cdpAllocator: Allocator;
  declare displayAllocator: Allocator;
  declare locks: Map<string, Promise<unknown>>;
  declare profiles?: { get(profileId: string): RuntimeProfile | null | undefined };
  declare running: Map<string, RuntimeInstance>;
  declare vncAllocator: Allocator;

  constructor({
    automationIdleStopMs,
    scheduledAutomationIdleStopMs,
    contextManager = null,
    hostManager = null,
    processTreeQuiescer = null,
    scheduler = null,
  }: ProfileRuntimeManagerOptions = {}) {
    this.running = new Map();
    this.locks = new Map();
    this._activeExternalAutomationLeases = new Map();
    this._idleStopTimers = new Map();
    this._automationIdleStopMs = automationIdleStopMs;
    this._scheduledAutomationIdleStopMs = scheduledAutomationIdleStopMs;
    this._allocationLock = Promise.resolve();
    this.displayAllocator = new Allocator(config.displayBase, config.displayMax, 'display');
    this.cdpAllocator = new Allocator(config.cdpPortBase, config.cdpPortMax, 'CDP port');
    this.vncAllocator = new Allocator(config.vncPortBase, config.vncPortMax, 'VNC port');
    this._resolveTokenHook = null;
    this._refreshTokenHook = null;
    // Injected for native context mode delegation (NATIVE_RUNTIME_CONTEXTS=on).
    this._hostManager = hostManager as RuntimeHostManagerPort;
    this._contextManager = contextManager as RuntimeContextManagerPort;
    // Phase 6: pool scheduler for admission control + prewarm.
    this._scheduler = scheduler as RuntimeSchedulerPort;
    this._processTreeQuiescer = processTreeQuiescer || { pause: pauseProcessTree, resume: resumeProcessTree };

    this._hostManager?.registerContextViewerCountHook?.((event) => {
      if (!event?.profileId) return;
      if (event.totalHostViewers > 0 || event.viewerCount > 0) {
        this.cancelAutomationIdleStop(event.profileId);
        return;
      }

      this.scheduleAutomationIdleStop(event.profileId).catch((err) => {
        logger.warn(
          `[ProfileRuntimeManager] Failed to arm idle stop after viewer disconnect profile=${event.profileId}:`,
          err,
        );
      });
    });
  }

  registerTokenHook(fn: ResolveTokenHook): void {
    this._resolveTokenHook = fn;
    this._hostManager?.registerTokenHook?.(fn);
  }

  registerTokenRefreshHook(fn: RefreshTokenHook): void {
    this._refreshTokenHook = fn;
    this._hostManager?.registerTokenRefreshHook?.(fn);
  }

  async withProfileLock<T>(profileId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(profileId) || Promise.resolve();

    let release!: (value?: void | PromiseLike<void>) => void;

    const current = new Promise<void>((resolve) => {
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

  /*
   * Global mutex that serialises display + CDP port allocation.
   * allocateDisplay() is async (reads /tmp lock files), so without this
   * two concurrent start() calls can both observe a display as free and
   * both claim it — resulting in "Server is already active for display N".
   */
  withAllocationLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this._allocationLock.then(() => fn());
    // Store the settled chain so the next caller always waits for this one.
    this._allocationLock = next.catch(() => {});
    return next;
  }

  get(profileId: string): RuntimeInstance | null {
    let runtime = this.running.get(profileId) || null;
    if (!runtime || runtime._nativeMode) {
      const context = this._selectActiveNativeContext(profileId);
      const host = context && this._hostManager?.get(context.hostId);
      if (host && context) {
        if (!runtime) {
          const profile = (this.profiles?.get?.(profileId) || { id: profileId }) as RuntimeProfile;

          runtime = {
            profile,
            _nativeMode: true,
            browserContextId: context.browserContextId,
            cdpPort: host.cdpPort,
            contextId: context.id,
            display: host.display,
            hostId: host.id,
            launchOrigin: host.launchOrigin || 'user',
            nativeFingerprint: context.nativeFingerprint,
            runtimeDisplay: host.runtimeDisplay,
          };

          this.running.set(profileId, runtime);
        } else {
          this._rebindNativeRuntime(runtime, context, host);
        }
        return runtime;
      }
    }
    if (!runtime?._nativeMode) return runtime;

    // Some focused callers inject only the native host surface. Preserve the
    // existing runtime in that mode; production always exposes the context
    // registry, which lets us prove that a runtime is stale.
    if (!this._hasNativeContextRegistry()) return runtime;

    this.running.delete(profileId);

    logger.warn(
      `[ProfileRuntimeManager] Removed stale native runtime profile=${profileId} host=${runtime.hostId} context=${runtime.contextId}`,
    );

    return null;
  }

  _hasNativeContextRegistry(): boolean {
    return this._contextManager?.contexts instanceof Map || typeof this._contextManager?.listByProfile === 'function';
  }

  _activeNativeContexts(profileId: string): RuntimeContext[] | null {
    if (!this._hasNativeContextRegistry()) return null;

    const contexts = (
      this._contextManager?.contexts instanceof Map
        ? [...this._contextManager.contexts.values()]
        : this._contextManager.listByProfile(profileId)
    ) as RuntimeContext[];

    return contexts.filter(
      (context: RuntimeContext) =>
        context?.profileId === profileId &&
        context.state === 'active' &&
        !String(context.leaseOwner || '').startsWith('browser-session:') &&
        this._hostManager?.get(context.hostId),
    );
  }

  _selectActiveNativeContext(profileId: string): RuntimeContext | null {
    const contexts = this._activeNativeContexts(profileId);
    if (!contexts) return null;

    return (
      contexts
        .sort((left: RuntimeContext, right: RuntimeContext) => {
          const leftViewer = this._hostManager?.getContextViewer?.(left.id) || null;
          const rightViewer = this._hostManager?.getContextViewer?.(right.id) || null;
          const leftConnected = Number(leftViewer?.viewerCount || 0) > 0 ? 0 : 1;
          const rightConnected = Number(rightViewer?.viewerCount || 0) > 0 ? 0 : 1;
          const leftTarget = left.interactiveTargetId ? 0 : 1;
          const rightTarget = right.interactiveTargetId ? 0 : 1;
          const leftOpen = leftViewer || left.interactionMode === 'interactive' ? 0 : 1;
          const rightOpen = rightViewer || right.interactionMode === 'interactive' ? 0 : 1;
          const leftDefault = left.leaseOwner === `profile:${profileId}` ? 0 : 1;
          const rightDefault = right.leaseOwner === `profile:${profileId}` ? 0 : 1;
          const leftActivity = Date.parse(left.activatedAt || left.createdAt || '0') || 0;
          const rightActivity = Date.parse(right.activatedAt || right.createdAt || '0') || 0;
          return (
            leftDefault - rightDefault ||
            leftConnected - rightConnected ||
            leftTarget - rightTarget ||
            leftOpen - rightOpen ||
            rightActivity - leftActivity ||
            String(left.id).localeCompare(String(right.id))
          );
        })
        .at(0) || null
    );
  }

  async hasActiveContexts(profileId: string): Promise<boolean> {
    if (typeof this._contextManager?.hasActiveContexts === 'function') {
      return this._contextManager.hasActiveContexts(profileId);
    }

    return Boolean(this.get(profileId));
  }

  _rebindNativeRuntime(runtime: RuntimeInstance, context: RuntimeContext, host: RuntimeHostReference): void {
    if (
      runtime.contextId === context.id &&
      runtime.hostId === host.id &&
      runtime.browserContextId === context.browserContextId
    )
      return;

    const previousContextId = runtime.contextId;
    runtime.hostId = host.id;
    runtime.contextId = context.id;
    runtime.browserContextId = context.browserContextId;
    runtime.cdpPort = host.cdpPort;
    runtime.display = host.display;
    runtime.runtimeDisplay = host.runtimeDisplay;
    runtime.nativeFingerprint = context.nativeFingerprint;

    logger.info(
      `[ProfileRuntimeManager] Rebound native runtime profile=${runtime.profile.id} context=${previousContextId} -> ${context.id}`,
    );
  }

  list() {
    return [...this.running.values()].map((runtime) => this.publicRuntime(runtime));
  }

  /**
   * Recreate compatibility stubs for active native contexts after a backend
   * restart. Chromium remains alive independently from Node in this case.
   */
  async restoreNativeRuntimes(profilesRepository: ProfileRepository | null | undefined): Promise<void> {
    if (!profilesRepository || !this._contextManager || !this._hostManager) return;

    const contexts = [...this._contextManager.contexts.values()].filter(
      (ctx) => ctx.state === 'active' && ctx.profileId,
    );

    if (!contexts.length) return;

    const recoveredOrigins = await this._hostManager.hydrateRecoveredLaunchOrigins?.(contexts);

    const profileIds = [...new Set(contexts.map((ctx) => ctx.profileId))];
    const recoveredProfiles = await profilesRepository.getForRuntimeRecovery(profileIds);
    const profiles = new Map(recoveredProfiles.map((profile) => [profile.id, profile]));

    for (const profileId of profileIds) {
      if (this.running.has(profileId)) continue;
      const profile = profiles.get(profileId);
      const context = this._selectActiveNativeContext(profileId);
      const host = context && this._hostManager.get(context.hostId);
      if (!profile || !context || !host) continue;

      const launchOrigin: RuntimeLaunchOrigin =
        recoveredOrigins?.get(host.id) || host.launchOrigin || 'user';

      const runtime: RuntimeInstance = {
        launchOrigin,
        profile,
        _nativeMode: true,
        _recovered: true,
        browserContextId: context.browserContextId,
        cdpPort: host.cdpPort,
        contextId: context.id,
        display: host.display,
        hostId: host.id,
        ...(launchOrigin === 'automation' ? { idlePolicy: 'scheduled' as const } : {}),
        nativeFingerprint: context.nativeFingerprint,
        runtimeDisplay: host.runtimeDisplay,
      };

      this.running.set(profileId, runtime);
    }

    const restoredProfileIds = [...this.running.values()]
      .filter((runtime) => runtime._nativeMode && runtime._recovered)
      .map((runtime) => runtime.profile.id);

    if (restoredProfileIds.length) {
      await profilesRepository.markRecoveredRunning(restoredProfileIds);

      logger.info(`[ProfileRuntimeManager] Recovered ${restoredProfileIds.length} native profile runtime(s)`);
    }

    for (const profileId of restoredProfileIds) {
      const runtime = this.running.get(profileId);
      if (runtime?.launchOrigin === 'automation') {
        await this.scheduleAutomationIdleStop(profileId, { idlePolicy: 'scheduled' });
      }
    }
  }

  publicRuntime(runtime: RuntimeInstance | null): DynamicRecord {
    if (!runtime) return { status: 'stopped' };

    // Native context mode: return a context-scoped view.
    if (runtime._nativeMode) {
      const { cdpPort, contextId, hostId, profile, runtimeDisplay } = runtime;
      const host = this._hostManager?.get(hostId);
      const concurrencyPolicy =
        runtime.concurrencyPolicy || host?.concurrencyPolicy || resolveProfileConcurrencyPolicy(profile);
      const viewer = this._hostManager?.getContextViewer(contextId) || null;

      return {
        cdpPort,
        concurrencyPolicy,
        contextId,
        hostId,
        runtimeDisplay,
        cdpUrl: `/api/v1/runtime-contexts/${contextId}/cdp/devtools/browser`,
        display: runtime.display ? `:${runtime.display}` : undefined,
        hostCdpUrl: `/api/v1/runtime-hosts/${hostId}/cdp/devtools/browser`,
        nativeFingerprint: runtime.nativeFingerprint ?? false,
        profileId: profile.id,
        status: 'running',
        viewer: viewer
          ? {
              active: true,
              viewerCount: viewer.viewerCount,
              vncPort: viewer.vncPort,
              wsPath: `/api/v1/profiles/${profile.id}/vnc`,
            }
          : { active: false, viewerCount: 0 },
      };
    }

    const { cdpPort, context, display, profile, viewer } = runtime;
    const concurrencyPolicy = runtime.concurrencyPolicy || resolveProfileConcurrencyPolicy(profile);
    let viewerState: DynamicRecord = { active: false, viewerCount: 0 };
    const contextParam = context ? `?context=${encodeURIComponent(String(context))}` : '';

    if (viewer) {
      viewerState = {
        active: true,
        viewerCount: viewer.viewerCount,
        vncPort: viewer.vncPort,
        wsPath: `/api/v1/profiles/${profile.id}/vnc`,
      };
    }

    return {
      cdpPort,
      concurrencyPolicy,
      cdpUrl: `/api/v1/profiles/${profile.id}/cdp${contextParam}`,
      display: `:${display}`,
      profileId: profile.id,
      runtimeDisplay: runtime.runtimeDisplay || resolveRuntimeDisplay(profile),
      status: 'running',
      viewer: viewerState,
    };
  }

  async start(
    profile: RuntimeProfile,
    {
      context = null,
      contextId,
      launchContext = { mode: 'guest' },
    }: { context?: RuntimeContext | null; contextId?: string | null; launchContext?: DynamicRecord } = {},
  ): Promise<DynamicRecord> {
    const useNative =
      profile.runtimeMode === 'native_context' &&
      !config.disableNativeRuntime &&
      this._hostManager !== null &&
      this._contextManager !== null;

    if (!useNative && contextId && contextId !== DedicatedBrowserSession.contextIdForProfile(profile.id)) {
      throw new AppError(
        'The pinned browser context cannot be used by a dedicated process',
        409,
        'BROWSER_BINDING_CONTEXT_MISMATCH',
      );
    }

    if (useNative) {
      return this._startNative(profile, { contextId, launchContext });
    }
    // ── Legacy per-profile process path ─────────────────────────────────────
    return this.withProfileLock(profile.id, async () => {
      if (this.running.has(profile.id)) {
        throw new AppError('Profile is already running', 409, 'PROFILE_ALREADY_RUNNING');
      }

      await assertDedicatedProfileStorageAvailable(profile, this._hostManager?.getByProfile(profile.id));

      if (process.platform !== 'linux') {
        throw new AppError(
          'Execution environment must be Linux. Please run the system via Docker.',
          400,
          'OS_NOT_LINUX',
        );
      }

      if (this.shouldUseConfigFile(profile) && !(await pathExists(profile.botzvnConfigPath ?? ''))) {
        throw new AppError(`BOTZVN config not found: ${profile.botzvnConfigPath}`, 400, 'CONFIG_NOT_FOUND');
      }

      assertExecutable(config.botzvnPath, 'BotZVN binary');

      let display = 0;
      let displayClaim: DisplayClaim | null = null;
      let cdpPort = 0;
      let runtime!: RuntimeInstance;
      let attempts = 0;
      const maxAttempts = 10;
      const runtimeDisplay = resolveRuntimeDisplay(profile);

      while (attempts < maxAttempts) {
        // Serialise display + CDP allocation to prevent TOCTOU race:
        // two concurrent start() calls must not both observe the same
        // display as free before either has reserved it.
        ({ display, displayClaim, cdpPort } = await this.withAllocationLock(async () => {
          const displayAllocation = await this.allocateDisplay();
          try {
            const p = await this.cdpAllocator.allocatePort();
            return { display: displayAllocation.display, displayClaim: displayAllocation.claim, cdpPort: p };
          } catch (error) {
            this.displayAllocator.release(displayAllocation.display);
            await displayClaimRegistry.release(displayAllocation.claim);
            throw error;
          }
        }));

        runtime = {
          cdpPort,
          context,
          display,
          displayClaim,
          launchContext,
          profile,
          runtimeDisplay,
          browser: null,
          concurrencyPolicy: resolveProfileConcurrencyPolicy(profile),
          contextId: '',
          hostId: '',
          launchEntitlement: null,
          viewer: null,
          xvfb: null,
        };

        try {
          await this.cleanProfileLocks(profile.userDataDir);
          await ensureDir(profile.userDataDir);
          await ensureDir(config.logsDir);
          await this.startXvfb(runtime);
          break;
        } catch (error: unknown) {
          if (error instanceof Error && 'code' in error && error.code === 'DISPLAY_IN_USE') {
            attempts += 1;
            this.cdpAllocator.release(cdpPort);
            this.displayAllocator.release(display);
            await displayClaimRegistry.release(displayClaim);
            continue;
          }
          await this.stopRuntime(runtime);
          this.displayAllocator.release(display);
          this.cdpAllocator.release(cdpPort);
          await displayClaimRegistry.release(displayClaim);
          throw error;
        }
      }

      if (attempts >= maxAttempts) {
        throw new AppError(
          'Failed to allocate an available display after several attempts',
          500,
          'NO_DISPLAY_AVAILABLE',
        );
      }

      try {
        await this.startBrowserWithAuthRetry(runtime);
        await this.waitForInitialWarmup(runtime);
        this.running.set(profile.id, runtime);

        // Listen to browser process exit to clean up automatically
        const browser = runtime.browser;
        if (!browser) throw new AppError('Browser process was not started', 500, 'BROWSER_PROCESS_UNAVAILABLE');

        browser.once('exit', async (code: number | null, signal: NodeJS.Signals | null) => {
          logger.info(
            `[ProfileRuntimeManager] Browser process for profile ${profile.id} exited with code ${code}, signal ${signal}`,
          );
          if (this.running.get(profile.id) === runtime) {
            try {
              await this.stop(profile.id);
            } catch (err) {
              logger.error(`[ProfileRuntimeManager] Auto-cleanup failed for profile ${profile.id}:`, err);
            }
          }
        });

        return this.publicRuntime(runtime);
      } catch (error) {
        await this.stopRuntime(runtime);
        this.displayAllocator.release(display);
        this.cdpAllocator.release(cdpPort);
        await displayClaimRegistry.release(displayClaim);
        throw error;
      }
    });
  }

  /**
   * B4 native delegation — creates a RuntimeHost + default RuntimeContext and
   * stores a lightweight stub in `this.running` for backward-compatible access.
   *
   * @private
   */
  async _startNative(
    profile: RuntimeProfile,
    {
      contextId,
      launchContext = { mode: 'guest' },
    }: { contextId?: string | null | undefined; launchContext?: DynamicRecord } = {},
  ): Promise<DynamicRecord> {
    return this.withProfileLock(profile.id, async () => {
      if (this.get(profile.id)) {
        throw new AppError('Profile is already running', 409, 'PROFILE_ALREADY_RUNNING');
      }

      this.cancelAutomationIdleStop(profile.id);
      const typedLaunchContext = launchContext as LaunchContext;
      const launchOrigin = resolveLaunchOrigin(typedLaunchContext);

      const idlePolicy: AutomationIdlePolicy =
        typedLaunchContext?.idlePolicy === 'scheduled' || typedLaunchContext?.channel === 'automation'
          ? 'scheduled'
          : 'interactive';

      // ── Phase 6: scheduler-based host acquisition ───────────────────────────
      // Prefer reusing an existing ready host for this profile (getByProfile),
      // then fall back to scheduler.acquireHost() which applies admission
      // control, RSS guard, and may start a new host if needed.
      let host = this._hostManager.getByProfile(profile.id);
      if (host && launchOrigin === 'user' && host.launchOrigin !== 'user') {
        await this._hostManager.setHostLaunchOrigin?.(host.id, 'user');
      }

      let preallocatedContextId: string | undefined;
      if (!contextId && profile.userDataDir) {
        const existingCtx = await this._contextManager.findPersistentContext?.(profile.id, `profile:${profile.id}`);
        if (!existingCtx) {
          const legacyEntries = host
            ? await fs.readdir(path.join(profile.userDataDir, 'Default')).catch((error: unknown) => {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
                throw error;
              })
            : [];

          if (legacyEntries.length > 0) {
            throw new AppError(
              'Stop the native host before initializing the canonical profile baseline',
              409,
              'LEGACY_PROFILE_SEED_REQUIRES_STOPPED_HOST',
            );
          }
          if (!host) preallocatedContextId = (await seedPersistentContextFromLegacyDefault(profile)) ?? undefined;
        }
      }

      if (!host) {
        if (this._scheduler) {
          const acquiredHost = await this._scheduler.acquireHost(profile, typedLaunchContext);
          host = this._hostManager.get(acquiredHost.id);
          // Trigger prewarm in the background (non-blocking).
          this._scheduler.maintainPrewarm(profile, typedLaunchContext).catch(() => {});
        } else {
          // Fallback: direct host start (no scheduler wired).
          const publicHost = await this._hostManager.startHost({ profile, launchContext: typedLaunchContext });
          host = this._hostManager.get(publicHost.id);
        }
      }

      if (!host) {
        throw new AppError('Native runtime host is unavailable', 409, 'NATIVE_RUNTIME_HOST_UNAVAILABLE');
      }

      const concurrencyPolicy = await this._resolveEffectiveProfileConcurrencyPolicy(profile, {}, host);
      if (!hasCompatibleRuntimeHostDisplay(host, concurrencyPolicy)) {
        throw new AppError(
          'The running runtime host does not have display capacity for the profile concurrency policy',
          409,
          'RUNTIME_DISPLAY_CAPACITY_INCOMPATIBLE',
        );
      }

      // The stable lease owner maps one profile to one persistent context ID.
      // Restarting the profile must reuse that ID because Chromium uses it as
      // the storage key for cookies, localStorage, and other site identity.
      let ctx;
      try {
        ctx = await this._contextManager.acquirePersistentContext(host, {
          ...(contextId ? { contextId } : {}),
          ...(preallocatedContextId ? { preallocatedContextId } : {}),
          profile,
          interactionMode: launchOrigin === 'automation' ? 'automation' : 'interactive',
          leaseOwner: `profile:${profile.id}`,
          storageMode: 'persistent',
          override: {},
        });
      } catch (err) {
        if (host?.id && this._hostManager.getHostContextCount(host.id) === 0) {
          await this._hostManager.stopHost(host.id, 'context_acquire_failed').catch(() => {});
        }
        throw err;
      }

      const contextHost = this._hostManager.get(ctx.hostId) || host;
      if (!contextHost)
        throw new AppError('Native runtime host is unavailable', 409, 'NATIVE_RUNTIME_HOST_UNAVAILABLE');

      const stub: RuntimeInstance = {
        concurrencyPolicy,
        idlePolicy,
        launchOrigin,
        profile,
        _nativeMode: true,
        browserContextId: ctx.browserContextId,
        cdpPort: contextHost.cdpPort,
        contextId: ctx.id,
        display: contextHost.display,
        hostId: contextHost.id,
        launchContext: typedLaunchContext,
        nativeFingerprint: ctx.nativeFingerprint,
        runtimeDisplay: contextHost.runtimeDisplay,
      };

      this.running.set(profile.id, stub);
      if (launchOrigin === 'automation') {
        this._armAutomationIdleStopUnlocked(profile.id, idlePolicy);
      }

      logger.info(
        `[ProfileRuntimeManager] Native start profile=${profile.id} host=${contextHost.id} ctx=${ctx.id} origin=${launchOrigin} nativeFP=${ctx.nativeFingerprint}`,
      );

      return this.publicRuntime(stub);
    });
  }

  async waitForBrowserReady(runtime: RuntimeInstance): Promise<void> {
    try {
      const timeoutMs = config.browserCdpTimeoutMs;
      const startedAt = Date.now();

      while (Date.now() - startedAt < timeoutMs) {
        if (runtime.browser?.exitCode !== null || runtime.browser?.signalCode) {
          throw Object.assign(new Error('Browser process exited before CDP was ready'), {
            code: 'BROWSER_PROCESS_EXITED',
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

      throw Object.assign(new Error('Browser CDP startup timed out'), {
        code: 'BROWSER_START_TIMEOUT',
      });
    } catch (error: unknown) {
      const { exitCode, signalCode } = runtime.browser || {};

      const browserExited =
        (error instanceof Error && 'code' in error && error.code === 'BROWSER_PROCESS_EXITED') ||
        exitCode !== null ||
        Boolean(signalCode);

      let appError;
      if (browserExited) {
        appError = createBrowserEarlyExitError({
          ...(exitCode !== undefined ? { exitCode } : {}),
          ...(signalCode !== undefined ? { signalCode } : {}),
          ...(runtime.browserLogPath !== undefined ? { logPath: runtime.browserLogPath } : {}),
        });
      } else {
        appError = new AppError(
          `BotZVN CDP startup timed out at 127.0.0.1:${runtime.cdpPort} (log=${runtime.browserLogPath})`,
          504,
          'ERR_0X20_98',
          {
            publicMessage: 'Browser startup timed out. (Code: 0x20-98)',
            retryable: true,
          },
        );
      }
      appError.cause = error;
      throw appError;
    }
  }

  async waitForInitialWarmup(
    runtime: RuntimeInstance,
    {
      pollMs = 200,
      settleMs = 1_500,
      timeoutMs = 10_000,
    }: { pollMs?: number; settleMs?: number; timeoutMs?: number } = {},
  ): Promise<DynamicRecord> {
    const baseUrl = `http://127.0.0.1:${runtime.cdpPort}`;
    const startedAt = Date.now();
    let lastTargets: DynamicRecord[] = [];

    const isUsableTarget = (target: DynamicRecord): boolean => {
      if (target?.type !== 'page' || !target.url) return false;
      return true;
    };

    while (Date.now() - startedAt < timeoutMs) {
      if (runtime.browser?.exitCode !== null || runtime.browser?.signalCode) {
        throw new AppError('Browser exited during initial warm-up', 500, 'BROWSER_WARMUP_EXITED');
      }

      try {
        const response = await fetch(`${baseUrl}/json/list`);
        if (response.ok) {
          lastTargets = (await response.json()) as DynamicRecord[];
          const usableTarget = lastTargets.find(isUsableTarget);
          if (usableTarget) {
            if (settleMs > 0) await new Promise((resolve) => setTimeout(resolve, settleMs));
            await this._normalizeDedicatedWindowBounds(runtime);

            runtime.warmup = {
              createdTarget: false,
              readyAt: new Date().toISOString(),
              targetUrl: usableTarget.url,
            };

            return runtime.warmup;
          }
        }
      } catch {
        // CDP target discovery can briefly race the already-ready version endpoint.
      }

      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }

    throw new AppError(
      `Browser warm-up timed out without a usable page target (targets=${lastTargets.length})`,
      504,
      'BROWSER_WARMUP_TIMEOUT',
      {
        publicMessage: 'Browser page initialization timed out. Please start the profile again.',
        retryable: true,
      },
    );
  }

  async startBrowserWithAuthRetry(runtime: RuntimeInstance): Promise<void> {
    await this.startBrowser(runtime);
    try {
      await this.waitForBrowserReady(runtime);
    } catch (error: unknown) {
      if (
        !shouldRefreshLaunchEntitlement(error as { code?: unknown }, {
          hasRefreshHook: Boolean(this._refreshTokenHook),
          refreshable: runtime.launchEntitlement?.refreshable === true,
        })
      ) {
        throw error;
      }

      const failedToken = runtime.botzvnToken ?? null;
      await stopProcessTree(runtime.browser, 'botzvn', 5000);
      runtime.browser = null;

      const refreshTokenHook = this._refreshTokenHook;
      if (!refreshTokenHook) throw error;

      const refreshedToken = await refreshTokenHook(
        runtime.profile,
        failedToken,
        runtime.launchContext ?? { mode: 'guest' },
        runtime.launchEntitlement ?? null,
      );

      if (!refreshedToken) throw error;

      await this.cleanProfileLocks(runtime.profile.userDataDir);
      await this.startBrowser(runtime);
      await this.waitForBrowserReady(runtime);
    }
  }

  async stop(profileId: string): Promise<DynamicRecord> {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);

      if (!runtime) {
        throw new AppError('Profile is not running', 404, 'PROFILE_NOT_RUNNING');
      }

      // ── Native context mode stop ─────────────────────────────────────────
      if (runtime._nativeMode) {
        if (typeof this._contextManager?.stopAllByProfile === 'function') {
          await this._contextManager.stopAllByProfile!(profileId, 'profile_stop');
        } else {
          if (runtime.contextId) await this._contextManager.stopContext?.(runtime.contextId, 'profile_stop');
        }

        if (runtime.hostId) {
          await this._hostManager?.stopHost(runtime.hostId, 'profile_stop');
        }

        this.running.delete(profileId);

        try {
          const { databaseManager } = await import('../database.js');
          if (!databaseManager.db) throw new Error('Database is not connected');

          await databaseManager
            .db('profiles')
            .where({ id: profileId })
            .update({ status: 'stopped', updated_at: new Date().toISOString() });
        } catch (err) {
          logger.error(`[ProfileRuntimeManager] Failed to update profile status for ${profileId}:`, err);
        }

        logger.info(`[ProfileRuntimeManager] Native stop profile=${profileId}`);

        return { ok: true };
      }

      // ── Legacy stop path ─────────────────────────────────────────────────
      await this.stopRuntime(runtime);

      await this.clearSessionState(runtime.profile.userDataDir);

      this.running.delete(profileId);
      this.displayAllocator.release(runtime.display);
      this.cdpAllocator.release(runtime.cdpPort);
      await displayClaimRegistry.release(runtime.displayClaim);

      try {
        const { databaseManager } = await import('../database.js');
        if (!databaseManager.db) throw new Error('Database is not connected');

        await databaseManager.db('profiles').where({ id: profileId }).update({
          status: 'stopped',
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        logger.error(`[ProfileRuntimeManager] Failed to update profile status to stopped in DB for ${profileId}:`, err);
      }

      return { ok: true };
    });
  }

  /*
   * Starts the VNC viewer (x11vnc) for the specified profile.
   * If the viewer is already active, resets its idle termination timer.
   * Initializes the connection counter to zero.
   */
  async startViewer(profileId: string, requestedContextId: string | null = null): Promise<DynamicRecord> {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);

      if (!runtime) {
        throw new AppError('Profile is not running', 404, 'PROFILE_NOT_RUNNING');
      }

      this.cancelAutomationIdleStop(profileId);

      if (runtime._nativeMode) {
        const trimmedRequestedContextId =
          typeof requestedContextId === 'string' && requestedContextId.trim() ? requestedContextId.trim() : null;

        if (trimmedRequestedContextId) {
          const explicitCtx =
            (await this._contextManager.getOrRehydrate?.(trimmedRequestedContextId)) ??
            this._contextManager.get(trimmedRequestedContextId);

          if (!explicitCtx) {
            throw new AppError(
              `Target context ${trimmedRequestedContextId} not found`,
              404,
              'TARGET_CONTEXT_NOT_FOUND',
            );
          }
          if (explicitCtx.profileId !== profileId) {
            throw new AppError(
              `Target context ${trimmedRequestedContextId} does not belong to profile ${profileId}`,
              409,
              'TARGET_CONTEXT_PROFILE_MISMATCH',
            );
          }

          let activeCtx = explicitCtx;
          if (explicitCtx.state === 'stopped') {
            const host = this._hostManager.get(runtime.hostId);
            if (!host) throw new AppError('Native runtime host is unavailable', 409, 'NATIVE_RUNTIME_HOST_UNAVAILABLE');

            if (host.displaySlots && !host.displaySlots.assignments.has(explicitCtx.id)) {
              const usedIndices = new Set([...host.displaySlots.assignments.values()].map((slot) => slot.index));
              if (usedIndices.size >= host.displaySlots.capacity) {
                const idleCandidates = [...(this._contextManager.contexts?.values?.() || [])]
                  .filter(
                    (c) =>
                      c.hostId === host.id &&
                      c.state === 'active' &&
                      c.id !== explicitCtx.id &&
                      (c.sessionTargetBindings?.size || 0) === 0,
                  )
                  .sort((left, right) => {
                    const leftViewer = Number(this._hostManager?.getContextViewer?.(left.id)?.viewerCount || 0);
                    const rightViewer = Number(this._hostManager?.getContextViewer?.(right.id)?.viewerCount || 0);
                    if (leftViewer !== rightViewer) return leftViewer - rightViewer;
                    const leftTime = Date.parse(String(left.activatedAt || left.createdAt || '0')) || 0;
                    const rightTime = Date.parse(String(right.activatedAt || right.createdAt || '0')) || 0;
                    return leftTime - rightTime;
                  });

                const idleTarget = idleCandidates[0];
                if (idleTarget && typeof this._contextManager.stopContext === 'function') {
                  await this._contextManager.stopContext(idleTarget.id, 'display_slot_reclaimed');
                }
              }
            }

            activeCtx = await this._contextManager.restartContext(explicitCtx.id, host, runtime.profile, {});
            if (!runtime.contextId || this._contextManager.get?.(runtime.contextId)?.state !== 'active') {
              this._rebindNativeRuntime(runtime, activeCtx, host);
            }
          }

          await this._contextManager.openInteractive(activeCtx.id, this._hostManager);
          const viewer = this._hostManager.getContextViewer(activeCtx.id);
          if (!viewer) throw new AppError('Native context viewer did not start', 500, 'CONTEXT_VNC_START_FAILED');

          return {
            active: true,
            runtimeContextId: activeCtx.id,
            viewerCount: viewer.viewerCount,
            vncPort: viewer.vncPort,
            wsPath: `/api/v1/runtime-contexts/${encodeURIComponent(activeCtx.id)}/vnc`,
          };
        }

        await this._contextManager.openInteractive(runtime.contextId, this._hostManager);
        const viewer = this._hostManager.getContextViewer(runtime.contextId);
        if (!viewer) throw new AppError('Native context viewer did not start', 500, 'CONTEXT_VNC_START_FAILED');

        return {
          active: true,
          runtimeContextId: runtime.contextId,
          viewerCount: viewer.viewerCount,
          vncPort: viewer.vncPort,
          wsPath: `/api/v1/profiles/${profileId}/vnc`,
        };
      }

      await this._normalizeDedicatedWindowBounds(runtime);

      if (runtime.viewer) {
        if (runtime.viewer.idleTimer) {
          clearTimeout(runtime.viewer.idleTimer);
          runtime.viewer.idleTimer = null;
        }

        return this.publicRuntime(runtime).viewer as DynamicRecord;
      }

      const { width, height } = runtime.runtimeDisplay?.physical || resolveRuntimeDisplay(runtime.profile).physical;
      const clip = `${width}x${height}+0+0`;
      const vncPort = await this.vncAllocator.allocatePort();
      const logPath = path.join(config.logsDir, `${profileId}.x11vnc.log`);

      const args = [
        '-display',
        `:${runtime.display}`,
        '-clip',
        clip,
        '-rfbport',
        String(vncPort),
        '-localhost',
        '-shared',
        '-forever',
        '-nopw',
        '-noxdamage',
        '-noscr',
        '-nowf',
        '-nowcr',
        '-repeat',
        '-noprimary',
      ];

      const x11vnc = await spawnLogged('x11vnc', args, { env: process.env, logPath });

      runtime.viewer = { vncPort, x11vnc, viewerCount: 0, idleTimer: null };

      try {
        await waitForPort(vncPort, 10000, '127.0.0.1', x11vnc);
      } catch (error) {
        await this.stopViewerNow(runtime);

        const appError = new AppError('Failed to start VNC viewer', 500, 'VNC_START_FAILED');
        appError.cause = error;
        throw appError;
      }

      return this.publicRuntime(runtime).viewer as DynamicRecord;
    });
  }

  async _resolveEffectiveProfileConcurrencyPolicy(
    profile: RuntimeProfile | null | undefined,
    sessionOrRunOverride: unknown = {},
    host?: RuntimeHostReference | null,
  ): Promise<EffectiveConcurrencyPolicy> {
    let effectiveProfile = profile;
    if (!profile?.concurrencyConfig && profile?.id) {
      let existingContexts: unknown[] = [];

      const ctxMgr = this._contextManager as {
        contexts?: Map<string, RuntimeContext>;
        listAllByProfile?: (id: string) => Promise<unknown[]>;
        listByProfile?: (id: string) => unknown[];
      };

      if (typeof ctxMgr?.listAllByProfile === 'function') {
        existingContexts = await ctxMgr.listAllByProfile(profile.id).catch(() => []);
      } else if (typeof ctxMgr?.listByProfile === 'function') {
        existingContexts = ctxMgr.listByProfile(profile.id);
      } else if (ctxMgr?.contexts instanceof Map) {
        existingContexts = [...ctxMgr.contexts.values()].filter((ctx) => ctx?.profileId === profile.id);
      }

      const persistentContextCount = existingContexts.filter(
        (ctx) =>
          ctx !== null &&
          typeof ctx === 'object' &&
          (ctx as DynamicRecord).state !== 'disposed' &&
          ((ctx as DynamicRecord).storageMode ?? 'persistent') === 'persistent',
      ).length;

      const hostIsMultiWindow =
        host?.concurrencyPolicy?.preset === 'multi_window_multi_slot' ||
        host?.concurrencyPolicy?.preset === 'multi_window_single_slot';

      if (persistentContextCount > 1 || hostIsMultiWindow) {
        const supportsMultiSlot = !host || (Number(host.displaySlots?.capacity) || 0) >= 4;

        effectiveProfile = {
          ...profile,
          concurrencyConfig: {
            preset: supportsMultiSlot ? 'multi_window_multi_slot' : 'multi_window_single_slot',
          },
        };
      }
    }

    return resolveProfileConcurrencyPolicy(effectiveProfile, sessionOrRunOverride);
  }

  /** Ensure native automation and the optional viewer use the same page target. */
  async prepareAutomationTarget(
    profileId: string,
    contextId: string | null = null,
    sessionId: string | null = null,
    runId?: string,
    options: DynamicRecord = {},
  ): Promise<RuntimeContext | null> {
    return this.withProfileLock(profileId, async () => {
      if (sessionId) this.cancelAutomationIdleStop(profileId);
      try {
        if (contextId) {
          const currentRuntime = this.running.get(profileId);
          if (currentRuntime && !currentRuntime._nativeMode) {
            const session = this._getDedicatedSession(profileId, contextId, sessionId, runId);
            const ensured = await session.ensurePrimaryTarget({ freshTarget: options.freshTarget === true });
            return ensured as unknown as RuntimeContext;
          }

          let sessionBinding: SessionTargetBinding | undefined;
          if (sessionId) {
            const runtime = this.running.get(profileId);
            if (!runtime?._nativeMode)
              throw new AppError('Native runtime binding is unavailable', 409, 'NATIVE_RUNTIME_BINDING_UNAVAILABLE');

            const host = this._hostManager.get(runtime.hostId);

            const policy = await this._resolveEffectiveProfileConcurrencyPolicy(
              runtime.profile,
              options.concurrencyConfig,
              host,
            );

            sessionBinding = await this._contextManager.acquireSessionTarget(contextId, sessionId, this._hostManager, {
              policy,
              freshTarget: options.freshTarget === true,
              ...(runId ? { runId } : {}),
            });
          }
          const context = await this._contextManager.ensureAutomationTarget(contextId, this._hostManager);
          return sessionBinding ? { ...context, sessionTargetBinding: sessionBinding } : context;
        }

        const runtime = this.running.get(profileId);
        if (!runtime?._nativeMode) return null;

        return this._contextManager.ensureAutomationTarget(runtime.contextId, this._hostManager);
      } catch (error) {
        if (sessionId) this._armAutomationIdleStopUnlocked(profileId);
        throw error;
      }
    });
  }

  async _withBaselineStorageSnapshot(baseline: RuntimeContext, operation: () => Promise<unknown>): Promise<unknown> {
    const baselineHost = baseline?.state === 'active' ? this._hostManager.get(baseline.hostId) : null;
    if (!baselineHost) return operation();

    if (!baselineHost.browser || !('stdin' in baselineHost.browser)) {
      throw new AppError('Native runtime process is unavailable', 409, 'NATIVE_RUNTIME_PROCESS_UNAVAILABLE');
    }

    await this._processTreeQuiescer.pause(baselineHost.browser);
    try {
      return await operation();
    } finally {
      await this._processTreeQuiescer.resume(baselineHost.browser);
    }
  }

  getDedicatedProfileContext(profile: RuntimeProfile): RuntimeContext | null {
    if ((profile.runtimeMode ?? profile.runtime_mode) !== 'dedicated_process') return null;
    const runtime = this.running.get(profile.id);

    return {
      activeSessionCount: runtime?.dedicatedSession?.active ? 1 : 0,
      browserContextId: null,
      hostId: '',
      id: DedicatedBrowserSession.contextIdForProfile(profile.id),
      leaseOwner: `profile:${profile.id}`,
      name: 'Default',
      profileId: profile.id,
      state: runtime && !runtime._nativeMode ? 'active' : 'stopped',
      storageMode: 'persistent',
    };
  }

  private _getDedicatedSession(
    profileId: string,
    contextId: string | null,
    sessionId?: string | null,
    runId?: string,
  ): DedicatedBrowserSession {
    const session = this.running.get(profileId)?.dedicatedSession;
    if (!session || session.contextId !== contextId) {
      throw new AppError('Dedicated browser session binding is unavailable', 409, 'BROWSER_SESSION_STALE');
    }
    session.assertOwner(sessionId, runId);
    return session;
  }

  async acquireBrowserSessionContext(
    profileId: string,
    sessionId: string,
    targetContextId: string | null = null,
    options?: DynamicRecord,
  ): Promise<unknown> {
    if (!sessionId) throw new AppError('A browser session ID is required', 400, 'BROWSER_SESSION_ID_REQUIRED');

    const requestedWaitMs = Number(options?.waitTimeoutMs ?? 0);
    const waitTimeoutMs = Number.isFinite(requestedWaitMs) ? Math.max(0, Math.min(requestedWaitMs, 60_000)) : 0;
    const signal = options?.signal as AbortSignal | null | undefined;
    const startedAt = Date.now();
    let lastConflict: DedicatedBrowserSession | undefined;

    for (;;) {
      const admission: { conflict?: DedicatedBrowserSession } = {};
      const result = await this._acquireBrowserSessionContext(profileId, sessionId, targetContextId, options, admission);
      const conflict = admission.conflict;
      if (!conflict) return result;

      const runId = typeof options?.runId === 'string' ? options.runId : undefined;
      const waitedMs = Date.now() - startedAt;
      if (waitedMs >= waitTimeoutMs) throw conflict.ownershipError(sessionId, runId, waitedMs);
      const onLeaseWait = options?.onLeaseWait;
      if (conflict !== lastConflict && typeof onLeaseWait === 'function') {
        await Promise.resolve().then(() => onLeaseWait(conflict.ownershipDetails(sessionId, runId, waitedMs))).catch(() => {});
      }
      lastConflict = conflict;
      const remainingMs = waitTimeoutMs - (Date.now() - startedAt);
      if (remainingMs <= 0 || !(await conflict.waitForRelease(remainingMs, signal))) {
        throw conflict.ownershipError(sessionId, runId, Date.now() - startedAt);
      }
    }
  }

  private async _acquireBrowserSessionContext(
    profileId: string,
    sessionId: string,
    targetContextId: string | null,
    options: DynamicRecord | undefined,
    admission: { conflict?: DedicatedBrowserSession },
  ): Promise<unknown> {
    const signal = options?.signal as AbortSignal | null | undefined;
    return this.withProfileLock(profileId, async () => {
      if (signal?.aborted) throw new AppError('Browser lease acquisition was cancelled', 409, 'RUN_CANCELLED');
      const runtime = this.running.get(profileId);
      if (runtime && !runtime._nativeMode) {
        const contextId = DedicatedBrowserSession.contextIdForProfile(profileId);
        if (targetContextId && targetContextId !== contextId) {
          throw new AppError(
            'The pinned browser context does not match this dedicated profile',
            409,
            'BROWSER_BINDING_CONTEXT_MISMATCH',
          );
        }

        const policy = resolveProfileConcurrencyPolicy(runtime.profile, options?.concurrencyConfig);
        if (policy.contextIsolation !== 'shared') {
          throw new AppError(
            'Dedicated browser sessions use shared profile storage',
            409,
            'RUNTIME_CONTEXT_ISOLATION_UNSUPPORTED',
          );
        }

        const runId = typeof options?.runId === 'string' ? options.runId : undefined;
        if (runtime.dedicatedSession?.active) {
          const activeSession = runtime.dedicatedSession;
          if (!activeSession.isOwnedBy(sessionId, runId)) {
            admission.conflict = activeSession;
            return null;
          }

          return { id: contextId };
        }

        runtime.dedicatedSession?.dispose();

        const session: DedicatedBrowserSession = new DedicatedBrowserSession({
          profileId,
          sessionId,
          ...(runId ? { runId } : {}),
          wsUrl: await getBrowserWebSocketUrl(runtime.cdpPort),
          isCurrent: () => this.running.get(profileId) === runtime && runtime.dedicatedSession === session,
          withLock: (operation) => this.withProfileLock(profileId, operation),
        });

        runtime.dedicatedSession = session;
        this.cancelAutomationIdleStop(profileId);
        if (options?.idlePolicy === 'scheduled' || options?.idlePolicy === 'interactive')
          runtime.idlePolicy = options.idlePolicy;
        try {
          await session.initialize(options?.freshTarget === true);
          await this._normalizeDedicatedWindowBounds(runtime);

          return { id: contextId };
        } catch (error) {
          session.dispose();
          this._armAutomationIdleStopUnlocked(profileId);
          throw error;
        }
      }
      if (!runtime?._nativeMode) {
        throw new AppError('A running browser profile is required', 409, 'BROWSER_RUNTIME_UNAVAILABLE');
      }

      this.cancelAutomationIdleStop(profileId);
      if (options?.idlePolicy === 'scheduled' || options?.idlePolicy === 'interactive') {
        runtime.idlePolicy = options.idlePolicy;
      }

      try {
        const runtimeHost = this._hostManager.get(runtime.hostId);

        const policy = await this._resolveEffectiveProfileConcurrencyPolicy(
          runtime.profile,
          options?.concurrencyConfig,
          runtimeHost,
        );

        const runId = typeof options?.runId === 'string' ? options.runId : undefined;
        const bindingKey = runId ? `${sessionId}:${runId}` : sessionId;

        for (const context of this._contextManager.contexts?.values?.() || []) {
          if (context.profileId !== profileId || !context.sessionTargetBindings?.size) continue;
          for (const [existingKey, existingBinding] of [...context.sessionTargetBindings.entries()]) {
            if (existingKey !== bindingKey && existingBinding?.sessionId === sessionId) {
              if (typeof this._contextManager.releaseSessionTarget === 'function') {
                await this._contextManager
                  .releaseSessionTarget(context.id, sessionId, this._hostManager, existingBinding.runId)
                  .catch(() => {});
              } else {
                context.sessionTargetBindings.delete(existingKey);
              }
            }
          }
        }

        if (policy.requiresExclusiveProfileWindow) {
          const profileWindowIsBusy = [...this._contextManager.contexts.values()].some(
            (context) =>
              context.profileId === profileId &&
              context.state === 'active' &&
              [...(context.sessionTargetBindings?.keys() || [])].some((key) => key !== bindingKey),
          );

          if (profileWindowIsBusy) {
            throw new AppError(
              'The profile single-window runtime is already controlled by another browser session',
              409,
              'PROFILE_SINGLE_WINDOW_BUSY',
              { retryable: true },
            );
          }
        }

        const acquireTarget = async (contextId: string, freshTarget = false): Promise<DynamicRecord> => {
          const binding = await this._contextManager.acquireSessionTarget(contextId, sessionId, this._hostManager, {
            freshTarget,
            policy,
            ...(runId ? { runId } : {}),
          });
          const context = await this._contextManager.ensureAutomationTarget(contextId, this._hostManager);
          return { ...context, concurrencyPolicy: policy, sessionTargetBinding: binding };
        };

        if (targetContextId) {
          const explicitCtx = await this._contextManager.getOrRehydrate?.(targetContextId);
          if (!explicitCtx) {
            throw new AppError(`Target context ${targetContextId} not found`, 404, 'TARGET_CONTEXT_NOT_FOUND');
          }

          if (explicitCtx.profileId !== profileId) {
            throw new AppError(
              `Target context ${targetContextId} does not belong to profile ${profileId}`,
              409,
              'TARGET_CONTEXT_PROFILE_MISMATCH',
            );
          }

          if (explicitCtx.state === 'active') {
            return await acquireTarget(explicitCtx.id, options?.freshTarget === true);
          }

          if (explicitCtx.state === 'stopped') {
            const host = this._hostManager.get(runtime.hostId);
            if (!host) throw new AppError('Native runtime host is unavailable', 409, 'NATIVE_RUNTIME_HOST_UNAVAILABLE');

            if (host.displaySlots && !host.displaySlots.assignments.has(explicitCtx.id)) {
              const usedIndices = new Set([...host.displaySlots.assignments.values()].map((slot) => slot.index));
              if (usedIndices.size >= host.displaySlots.capacity) {
                const idleCandidates = [...(this._contextManager.contexts?.values?.() || [])]
                  .filter(
                    (c) =>
                      c.hostId === host.id &&
                      c.state === 'active' &&
                      c.id !== explicitCtx.id &&
                      (c.sessionTargetBindings?.size || 0) === 0,
                  )
                  .sort((left, right) => {
                    const leftViewer = Number(this._hostManager?.getContextViewer?.(left.id)?.viewerCount || 0);
                    const rightViewer = Number(this._hostManager?.getContextViewer?.(right.id)?.viewerCount || 0);
                    if (leftViewer !== rightViewer) return leftViewer - rightViewer;

                    const leftTime = Date.parse(String(left.activatedAt || left.createdAt || '0')) || 0;
                    const rightTime = Date.parse(String(right.activatedAt || right.createdAt || '0')) || 0;
                    return leftTime - rightTime;
                  });

                const idleTarget = idleCandidates[0];
                if (idleTarget && typeof this._contextManager.stopContext === 'function') {
                  await this._contextManager.stopContext(idleTarget.id, 'display_slot_reclaimed');
                }
              }
            }

            const restarted = await this._contextManager.restartContext(explicitCtx.id, host, runtime.profile, {});
            if (!runtime.contextId || this._contextManager.get?.(runtime.contextId)?.state !== 'active') {
              this._rebindNativeRuntime(runtime, restarted, host);
            }
            return await acquireTarget(restarted.id, options?.freshTarget === true);
          }

          throw new AppError(
            `Target context ${targetContextId} is unavailable (state=${explicitCtx.state})`,
            409,
            'TARGET_CONTEXT_UNAVAILABLE',
          );
        }

        const host = this._hostManager.get(runtime.hostId);
        if (!host) throw new AppError('Native runtime host is unavailable', 409, 'NATIVE_RUNTIME_HOST_UNAVAILABLE');

        if (policy.contextIsolation !== 'shared') {
          const storageMode =
            policy.contextIsolation === 'isolated_clean' ? 'session_isolated_clean' : 'session_isolated_seeded';
          const contextId = `session-${randomUUID()}`;
          let isolatedContext: RuntimeContext | null = null;

          try {
            isolatedContext = await this._contextManager.createContext(host, {
              contextId,
              storageMode,
              allocateDisplaySlot: false,
              interactionMode: 'automation',
              leaseOwner: `browser-session:${sessionId}${runId ? `:${runId}` : ''}`,
              profile: runtime.profile,
              override: {},
            });

            if (policy.contextIsolation === 'isolated_seeded') {
              const sourceContext = runtime.contextId ? this._contextManager.get(runtime.contextId) : null;
              if (!sourceContext?.browserContextId) {
                throw new AppError(
                  'A seeded isolated session requires an active source browser context',
                  409,
                  'ISOLATED_SEED_SOURCE_UNAVAILABLE',
                );
              }

              const cookies = await this._getContextCookies(runtime.cdpPort, sourceContext.browserContextId);
              await this._setContextCookies(runtime.cdpPort, isolatedContext.browserContextId!, cookies);
            }

            return await acquireTarget(isolatedContext.id, false);
          } catch (error) {
            if (isolatedContext && this._contextManager.disposeContext) {
              await this._contextManager.disposeContext(isolatedContext.id, 'session_bootstrap_failed').catch(() => {});
            }
            throw error;
          }
        }

        // Prefer the profile's primary context so AI Agent operates directly on the
        // existing browser window seen in the viewer, avoiding duplicate browser windows.
        if (runtime.contextId) {
          const primaryCtx = await this._contextManager.getOrRehydrate?.(runtime.contextId);
          if (primaryCtx && primaryCtx.state === 'active') {
            return await acquireTarget(primaryCtx.id, options?.freshTarget === true);
          }
        }

        const context = await this._contextManager.acquirePersistentContext(host, {
          interactionMode: 'automation',
          leaseOwner: `browser-session:${sessionId}`,
          profile: runtime.profile,
          storageMode: 'persistent',
          override: {},
        });

        return await acquireTarget(context.id, options?.freshTarget === true);
      } catch (error) {
        this._armAutomationIdleStopUnlocked(profileId);
        throw error;
      }
    });
  }

  async _getContextCookies(cdpPort: number, browserContextId: string): Promise<DynamicRecord[]> {
    if (!browserContextId)
      throw new AppError('Browser context ID is required for cookie copy', 400, 'BROWSER_CONTEXT_ID_REQUIRED');

    const wsUrl = await getBrowserWebSocketUrl(cdpPort);
    const params = { browserContextId };
    const result = await callCDP(wsUrl, 'Storage.getCookies', params);
    if (!Array.isArray(result?.cookies)) {
      throw new AppError('Browser returned an invalid cookie collection', 502, 'BROWSER_COOKIE_READ_FAILED');
    }

    return result.cookies;
  }

  async _setContextCookies(cdpPort: number, browserContextId: string, cookies: DynamicRecord[]): Promise<void> {
    if (!browserContextId)
      throw new AppError('Browser context ID is required for cookie copy', 400, 'BROWSER_CONTEXT_ID_REQUIRED');

    if (!Array.isArray(cookies))
      throw new AppError('Browser returned an invalid cookie collection', 502, 'BROWSER_COOKIE_READ_FAILED');

    const wsUrl = await getBrowserWebSocketUrl(cdpPort);
    await callCDP(wsUrl, 'Storage.setCookies', { browserContextId, cookies });
  }

  async _getProfileCookiesFromRuntime(runtime: RuntimeInstance): Promise<DynamicRecord[]> {
    if (!runtime.browserContextId) {
      throw new AppError('Profile runtime has no active browser context', 409, 'BROWSER_CONTEXT_ID_REQUIRED');
    }

    return this._getContextCookies(runtime.cdpPort, runtime.browserContextId);
  }

  async getProfileCookies(profileId: string): Promise<DynamicRecord[]> {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);
      if (!runtime) throw new AppError('Profile is not running', 409, 'PROFILE_NOT_RUNNING');

      return this._getProfileCookiesFromRuntime(runtime);
    });
  }

  async setProfileCookies(profileId: string, cookies: DynamicRecord[]): Promise<DynamicRecord> {
    if (!Array.isArray(cookies)) throw new AppError('Cookies must be an array', 400, 'INVALID_COOKIES');

    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);
      if (!runtime) throw new AppError('Profile is not running', 409, 'PROFILE_NOT_RUNNING');

      const wsUrl = await getBrowserWebSocketUrl(runtime.cdpPort);
      const contextParams = runtime.browserContextId ? { browserContextId: runtime.browserContextId } : {};
      await callCDP(wsUrl, 'Storage.clearCookies', contextParams);
      if (cookies.length > 0) {
        await callCDP(wsUrl, 'Storage.setCookies', { ...contextParams, cookies });
      }
      const appliedCookies = await this._getProfileCookiesFromRuntime(runtime);
      return { count: appliedCookies.length, requestedCount: cookies.length };
    });
  }

  /**
   * Produce the sole browser-identity handoff consumed by clean-browser-client.
   * The caller supplies the public server origin so this manager never guesses a
   * host-level CDP endpoint or exposes an unscoped socket.
   */
  async createCleanBrowserBinding(
    profileId: string,
    {
      cdpBaseUrl,
      concurrencyConfig,
      runId,
      contextId = null,
      sessionId = null,
    }: {
      cdpBaseUrl?: string;
      concurrencyConfig?: unknown;
      contextId?: string | null;
      runId?: string;
      sessionId?: string | null;
    } = {},
  ): Promise<DynamicRecord> {
    if (!cdpBaseUrl)
      throw new AppError('A context-scoped CDP base URL is required', 400, 'CONTEXT_SCOPED_CDP_URL_REQUIRED');

    const dedicated = this.running.get(profileId);
    if (dedicated && !dedicated._nativeMode) {
      const session = this._getDedicatedSession(profileId, contextId, sessionId, runId);
      const endpoint = new URL(await getBrowserWebSocketUrl(dedicated.cdpPort));

      const publicEndpoint = new URL(
        `/api/v1/profiles/${encodeURIComponent(profileId)}/cdp${endpoint.pathname}`,
        cdpBaseUrl,
      );

      publicEndpoint.protocol = publicEndpoint.protocol === 'https:' ? 'wss:' : 'ws:';
      session.assertOwner(sessionId, runId);

      return {
        profileId,
        runId,
        sessionId,
        automationTargetId: session.targetId,
        browserContextId: '',
        browserContextKind: 'default',
        browserId: `botzvn:${profileId}`,
        cdpPort: dedicated.cdpPort,
        cdpUrl: publicEndpoint.toString(),
        hostId: session.contextId,
        provider: 'botzvn',
        runtimeContextId: session.contextId,
        storageKey: 'Default',
        targetGeneration: 1,
        targetScope: 'session',
      };
    }

    const context = await this.prepareAutomationTarget(profileId, contextId, sessionId, runId, { concurrencyConfig });
    const runtime = contextId ? this.running.get(profileId) : this.get(profileId);
    if (!runtime?._nativeMode || !context?.browserContextId || !context?.interactiveTargetId) {
      throw new AppError('Native runtime binding is unavailable', 409, 'NATIVE_RUNTIME_BINDING_UNAVAILABLE');
    }

    const endpoint = new URL(
      `/api/v1/runtime-contexts/${encodeURIComponent(context.id)}/cdp/devtools/browser`,
      cdpBaseUrl,
    );

    if (endpoint.protocol === 'http:') endpoint.protocol = 'ws:';
    if (endpoint.protocol === 'https:') endpoint.protocol = 'wss:';

    return {
      profileId,
      automationTargetId: context.sessionTargetBinding?.targetId || context.interactiveTargetId,
      browserContextId: context.browserContextId,
      browserId: `botzvn:${profileId}`,
      cdpPort: runtime.cdpPort,
      cdpUrl: endpoint.toString(),
      hostId: runtime.hostId,
      provider: 'botzvn',
      runtimeContextId: context.id,
      selectedViewerTargetId: context.selectedViewerTargetId || null,
      storageKey: context.id,
      targetGeneration: context.nativeRevision || 1,
      ...(sessionId ? { runId, sessionId, targetScope: 'session' } : {}),
      targetSelection: context.automationTargetSelection || null,
    };
  }

  /**
   * Context-ID–scoped variant of createCleanBrowserBinding for use by the
   * GET /runtime-contexts/:contextId/clean-browser-binding HTTP endpoint.
   *
   * Differences from createCleanBrowserBinding:
   *  - Takes contextId and looks up the active runtime by contextId.
   *  - cdpUrl is the absolute HTTP context-scoped endpoint (not WebSocket).
   *  - Includes selectedViewerTargetId from the current viewer session.
   *
   * @param {string} contextId - Active runtime context ID
   * @param {{ publicOrigin: string }} opts - Public HTTP origin, e.g. "http://127.0.0.1:8082"
   */
  async createCleanBrowserBindingForContext(
    contextId: string,
    { publicOrigin }: { publicOrigin?: string } = {},
  ): Promise<DynamicRecord> {
    if (!publicOrigin) throw new AppError('publicOrigin is required', 400, 'PUBLIC_ORIGIN_REQUIRED');

    // Find the active runtime whose contextId matches.
    let matchedRuntime = null;
    for (const runtime of this.running.values()) {
      if (runtime.contextId === contextId && runtime._nativeMode) {
        matchedRuntime = runtime;
        break;
      }
    }
    if (!matchedRuntime) {
      const ctx = this._contextManager?.get(contextId);
      if (ctx && ctx.state === 'active') {
        matchedRuntime = {
          _nativeMode: true,
          cdpPort: this._hostManager?.get(ctx.hostId)?.cdpPort,
          contextId: ctx.id,
          hostId: ctx.hostId,
          profileId: ctx.profileId,
        };
      }
    }
    if (!matchedRuntime) {
      throw new AppError('No active native runtime found for this context', 409, 'NATIVE_RUNTIME_BINDING_UNAVAILABLE');
    }

    const profileId = matchedRuntime.profile?.id || matchedRuntime.profileId;
    if (!profileId) throw new AppError('Runtime has no associated profile', 409, 'NATIVE_RUNTIME_BINDING_UNAVAILABLE');

    const context = await this.prepareAutomationTarget(profileId, contextId);
    if (!context?.browserContextId || !context?.interactiveTargetId) {
      throw new AppError(
        'Native runtime binding is unavailable — automation target could not be resolved',
        409,
        'NATIVE_RUNTIME_BINDING_UNAVAILABLE',
      );
    }

    if (context.id !== contextId) {
      throw new AppError(
        'Runtime context has rotated since the request was received',
        409,
        'NATIVE_RUNTIME_BINDING_STALE',
      );
    }

    const viewer = this._hostManager?.getContextViewer?.(contextId) || null;
    const selectedViewerTargetId = viewer?.interactiveTargetId || context.selectedViewerTargetId || null;

    // cdpUrl must be the absolute HTTP context-scoped endpoint per spec §4.1.
    // This URL is passed directly to playwright.chromium.connectOverCDP().
    const cdpUrl = `${publicOrigin}/api/v1/runtime-contexts/${encodeURIComponent(contextId)}/cdp`;

    const runtime = this.get(profileId) || matchedRuntime;

    return {
      cdpUrl,
      profileId,
      selectedViewerTargetId,
      automationTargetId: context.interactiveTargetId,
      browserContextId: context.browserContextId,
      browserId: `botzvn:${profileId}`,
      cdpPort: runtime.cdpPort,
      hostId: runtime.hostId,
      provider: 'botzvn',
      runtimeContextId: contextId,
      storageKey: contextId,
      targetGeneration: context.nativeRevision || 1,
      targetSelection: context.automationTargetSelection || null,
    };
  }

  async releaseBrowserSessionContext(
    profileId: string,
    sessionId: string,
    contextId: string,
    runId?: string,
    options?: { idlePolicy?: AutomationIdlePolicy },
  ): Promise<boolean> {
    return this.withProfileLock(profileId, async () => {
      try {
        const runtime = this.running.get(profileId);
        if (runtime && !runtime._nativeMode) {
          const session = runtime.dedicatedSession;
          if (
            session?.contextId === contextId &&
            session.options.sessionId === sessionId &&
            session.options.runId === runId
          ) {
            await session.release();
            return true;
          }
          return false;
        }

        await this._contextManager.releaseSessionTarget(contextId, sessionId, this._hostManager, runId);
        return true;
      } finally {
        this._armAutomationIdleStopUnlocked(profileId, options?.idlePolicy);
      }
    });
  }

  cancelAutomationIdleStop(profileId: string): void {
    const existingTimer = this._idleStopTimers.get(profileId);
    if (!existingTimer) return;

    clearTimeout(existingTimer);
    this._idleStopTimers.delete(profileId);
  }

  acquireExternalAutomationLease(profileId: string): void {
    if (!profileId) return;
    this.cancelAutomationIdleStop(profileId);
    this._activeExternalAutomationLeases.set(profileId, (this._activeExternalAutomationLeases.get(profileId) || 0) + 1);
  }

  async releaseExternalAutomationLease(
    profileId: string,
    options: { idlePolicy?: AutomationIdlePolicy; keepOpen?: boolean } = {},
  ): Promise<void> {
    if (!profileId) return;

    const nextCount = Math.max(0, (this._activeExternalAutomationLeases.get(profileId) || 0) - 1);
    if (nextCount > 0) {
      this._activeExternalAutomationLeases.set(profileId, nextCount);
      return;
    }

    this._activeExternalAutomationLeases.delete(profileId);
    if (options.keepOpen) {
      await this.promoteLaunchOriginToUser(profileId);
      return;
    }

    await this.scheduleAutomationIdleStop(profileId, { idlePolicy: options.idlePolicy || 'scheduled' });
  }

  async promoteLaunchOriginToUser(profileId: string): Promise<boolean> {
    return this.withProfileLock(profileId, async () => {
      this.cancelAutomationIdleStop(profileId);
      const runtime = this.running.get(profileId) || this.get(profileId);
      if (!runtime) return false;

      runtime.launchOrigin = 'user';
      if (runtime.hostId) {
        await this._hostManager?.setHostLaunchOrigin?.(runtime.hostId, 'user');
      }
      return true;
    });
  }

  async scheduleAutomationIdleStop(
    profileId: string,
    options: { idlePolicy?: AutomationIdlePolicy } = {},
  ): Promise<boolean> {
    return this.withProfileLock(profileId, async () => this._armAutomationIdleStopUnlocked(profileId, options.idlePolicy));
  }

  _resolveIdleTtlMs(idlePolicy: AutomationIdlePolicy = 'interactive'): number {
    if (idlePolicy === 'scheduled') {
      return this._scheduledAutomationIdleStopMs ?? config.scheduledAutomationIdleStopMs;
    }
    return this._automationIdleStopMs ?? config.automationIdleStopMs;
  }

  _resolveRuntimeLaunchOrigin(runtime: RuntimeInstance | null | undefined): RuntimeLaunchOrigin {
    if (runtime?.launchOrigin === 'automation' || runtime?.launchOrigin === 'user') {
      return runtime.launchOrigin;
    }
    const host = runtime?.hostId ? this._hostManager?.get(runtime.hostId) : null;
    if (host?.launchOrigin === 'automation' || host?.launchOrigin === 'user') {
      return host.launchOrigin;
    }
    return resolveLaunchOrigin(runtime?.launchContext);
  }

  _countActiveSessionBindings(profileId: string): number {
    if (this.running.get(profileId)?.dedicatedSession?.active) return 1;
    if (!(this._contextManager?.contexts instanceof Map)) return 0;

    let total = 0;
    for (const ctx of this._contextManager.contexts.values()) {
      if (ctx?.profileId === profileId && ctx.state === 'active') {
        total += Number(ctx.sessionTargetBindings?.size || 0);
      }
    }
    return total;
  }

  _countActiveViewers(profileId: string, runtime: RuntimeInstance | null | undefined): number {
    let total = Math.max(0, Number(runtime?.viewer?.viewerCount || 0));
    if (runtime?.hostId && typeof this._hostManager?.getHostViewerCount === 'function') {
      total += this._hostManager.getHostViewerCount(runtime.hostId);
      return total;
    }

    if (this._contextManager?.contexts instanceof Map) {
      for (const ctx of this._contextManager.contexts.values()) {
        if (ctx?.profileId === profileId && ctx.state === 'active') {
          total += Math.max(0, Number(this._hostManager?.getContextViewer?.(ctx.id)?.viewerCount || 0));
        }
      }
    } else if (runtime?.contextId) {
      total += Math.max(0, Number(this._hostManager?.getContextViewer?.(runtime.contextId)?.viewerCount || 0));
    }

    return total;
  }

  _isAutomationProfileIdle(profileId: string, runtime: RuntimeInstance | null | undefined): boolean {
    if (!runtime || this._resolveRuntimeLaunchOrigin(runtime) !== 'automation') return false;
    if ((this._activeExternalAutomationLeases.get(profileId) || 0) > 0) return false;
    if (this._countActiveSessionBindings(profileId) > 0) return false;
    if (this._countActiveViewers(profileId, runtime) > 0) return false;
    return true;
  }

  _armAutomationIdleStopUnlocked(profileId: string, idlePolicy?: AutomationIdlePolicy): boolean {
    const runtime = this.running.get(profileId);
    if (runtime && idlePolicy) {
      runtime.idlePolicy = idlePolicy;
    }

    if (!this._isAutomationProfileIdle(profileId, runtime)) {
      this.cancelAutomationIdleStop(profileId);
      return false;
    }

    const effectivePolicy: AutomationIdlePolicy = idlePolicy || runtime?.idlePolicy || 'interactive';
    const ttlMs = this._resolveIdleTtlMs(effectivePolicy);
    if (!(ttlMs > 0)) {
      this.cancelAutomationIdleStop(profileId);
      return false;
    }

    this.cancelAutomationIdleStop(profileId);

    const timer = setTimeout(() => {
      this._stopIdleAutomationProfile(profileId, timer).catch((err) => {
        logger.error(`[ProfileRuntimeManager] Idle reaper failed for profile=${profileId}:`, err);
      });
    }, ttlMs);

    timer.unref?.();
    this._idleStopTimers.set(profileId, timer);

    logger.info(
      `[ProfileRuntimeManager] Armed idle auto-stop profile=${profileId} policy=${effectivePolicy} ttlMs=${ttlMs}`,
    );

    return true;
  }

  async _stopIdleAutomationProfile(profileId: string, expectedTimer: ReturnType<typeof setTimeout>): Promise<boolean> {
    return this.withProfileLock(profileId, async () => {
      if (this._idleStopTimers.get(profileId) !== expectedTimer) {
        return false;
      }

      this._idleStopTimers.delete(profileId);
      const runtime = this.running.get(profileId);
      if (!runtime || !this._isAutomationProfileIdle(profileId, runtime)) {
        return false;
      }

      if (runtime._nativeMode) {
        if (typeof this._contextManager?.stopAllByProfile === 'function') {
          await this._contextManager.stopAllByProfile(profileId, 'automation_idle_timeout');
        } else if (runtime.contextId) {
          await this._contextManager?.stopContext?.(runtime.contextId, 'automation_idle_timeout');
        }

        if (runtime.hostId) {
          await this._hostManager?.stopHost(runtime.hostId, 'automation_idle_timeout');
        }

        this.running.delete(profileId);
      } else {
        await this.stopRuntime(runtime);
        await this.clearSessionState(runtime.profile.userDataDir);
        this.running.delete(profileId);
        this.displayAllocator.release(runtime.display);
        this.cdpAllocator.release(runtime.cdpPort);
        await displayClaimRegistry.release(runtime.displayClaim);
      }

      try {
        const { databaseManager } = await import('../database.js');
        if (databaseManager.db) {
          await databaseManager
            .db('profiles')
            .where({ id: profileId })
            .update({ status: 'stopped', updated_at: new Date().toISOString() });
        }
      } catch (err) {
        logger.warn(`[ProfileRuntimeManager] Failed to update stopped status after idle reap profile=${profileId}:`, err);
      }

      logger.info(`[ProfileRuntimeManager] Auto-stopped idle automation profile=${profileId}`);
      return true;
    });
  }

  createCleanBrowserTargetController(
    profileId: string,
    runtimeContextId: string,
    { runId, sessionId }: { runId?: string; sessionId?: string } = {},
  ): DynamicRecord {
    if (!runtimeContextId) throw new AppError('A runtime context ID is required', 400, 'RUNTIME_CONTEXT_ID_REQUIRED');

    const dedicated = this.running.get(profileId);
    if (dedicated && !dedicated._nativeMode) {
      return this._getDedicatedSession(profileId, runtimeContextId, sessionId, runId).controller();
    }

    const runtimeForBinding = () => {
      const runtime = this.running.get(profileId);
      if (!runtime?._nativeMode)
        throw new AppError('Native runtime binding is unavailable', 409, 'NATIVE_RUNTIME_BINDING_UNAVAILABLE');

      const context = this._contextManager?.contexts?.get(runtimeContextId);
      if (
        !context ||
        context.state !== 'active' ||
        context.profileId !== profileId ||
        context.hostId !== runtime.hostId
      ) {
        throw new AppError('BotZVN runtime binding is stale', 409, 'NATIVE_RUNTIME_BINDING_STALE');
      }

      return runtime;
    };

    const contextForBinding = () => {
      runtimeForBinding();
      const context = this._contextManager?.contexts?.get(runtimeContextId);
      if (!context) throw new AppError('Runtime context is unavailable', 409, 'NATIVE_RUNTIME_BINDING_UNAVAILABLE');

      return context;
    };

    const sessionBindingForBinding = () => {
      if (!sessionId) return null;

      const context = contextForBinding();
      const key = runId ? `${sessionId}:${runId}` : sessionId;
      return context.sessionTargetBindings?.get(key) || null;
    };

    const targetBelongsToSession = (targetId: string): boolean => {
      if (!sessionId) return true;

      const binding = sessionBindingForBinding();
      return Boolean(binding && (binding.targetId === targetId || binding.ownedTargetIds?.has(targetId)));
    };

    const snapshotFromContext = () => {
      const context = contextForBinding();
      const targetIds = new Set([
        ...(context.knownTargetIds || []),
        ...(context.agentTargetIds || []),
        ...(context.interactiveTargetId ? [context.interactiveTargetId] : []),
      ]);
      const targets = [...targetIds].map((targetId) =>
        buildNativeTargetRecord(context, {
          targetId,
          browserContextId: context.browserContextId,
          type: 'page',
        }),
      );
      return {
        revision: Number(context.nativeRevision || 0),
        targets: targets.filter((target) => targetBelongsToSession(String(target.targetId || ''))),
      };
    };

    const mapNativeEvent = (event: DynamicRecord): DynamicRecord | null => {
      const eventTarget = isDynamicRecord(event.target) ? event.target : null;
      if (
        event.event === 'target_upserted' &&
        eventTarget &&
        targetBelongsToSession(String(eventTarget.targetId || ''))
      )
        return { type: 'upserted', target: eventTarget, revision: event.revision };

      if (event.event === 'target_destroyed' && targetBelongsToSession(String(event.targetId || '')))
        return { type: 'destroyed', targetId: event.targetId, revision: event.revision };

      if (event.event === 'primary_changed' && !sessionId)
        return { type: 'primary_changed', change: event.change, revision: event.revision };

      return null;
    };

    return {
      observeSelectedViewerTarget: (listener: (event: DynamicRecord) => void) => {
        const context = contextForBinding();

        const unsubscribe = this._contextManager.subscribeNativeEvents(
          runtimeContextId,
          (event: DynamicRecord) => {
            if (event.event === 'viewer_selection_changed')
              listener({ targetId: event.targetId, revision: event.revision });
          },
          { kind: 'internal' },
        );

        return {
          unsubscribe,
          current: {
            revision: Number(context.viewerRevision || 0),
            targetId: context.selectedViewerTargetId || null,
          },
        };
      },
      observeTargets: (listener: (event: DynamicRecord) => void) => {
        const unsubscribe = this._contextManager.subscribeNativeEvents(
          runtimeContextId,
          (event: DynamicRecord) => {
            const mapped = mapNativeEvent(event);
            if (mapped) listener(mapped);
          },
          { kind: 'internal' },
        );

        return {
          unsubscribe,
          snapshot: snapshotFromContext(),
          getSnapshot: async () => {
            const context = contextForBinding();
            const targets = await this._contextManager.listPageTargets(runtimeContextId, this._hostManager);
            return {
              revision: Number(context.nativeRevision || 0),
              targets: targets
                .filter((target: DynamicRecord) => targetBelongsToSession(String(target.targetId || '')))
                .map((target: DynamicRecord) => buildNativeTargetRecord(context, target)),
            };
          },
        };
      },
      claimTarget: async (targetId: string) => {
        runtimeForBinding();
        if (!targetBelongsToSession(targetId)) {
          throw new AppError('Target is owned by another browser session', 403, 'TARGET_SESSION_OWNERSHIP_REQUIRED');
        }

        const result = await this._contextManager.claimTarget(runtimeContextId, targetId, this._hostManager);
        return { target: result, revision: result.revision };
      },
      closeAgentTarget: async (targetId: string) => {
        runtimeForBinding();

        const result = await this._contextManager.closeAgentTarget(runtimeContextId, targetId, this._hostManager, {
          ...(runId ? { runId } : {}),
          ...(sessionId ? { sessionId } : {}),
        });

        return result || { targetId, revision: Number(contextForBinding().nativeRevision || 0) };
      },
      createAgentTarget: async () => {
        runtimeForBinding();

        const result = await this._contextManager.createAgentTarget(runtimeContextId, this._hostManager, {
          ...(runId ? { runId } : {}),
          ...(sessionId ? { sessionId } : {}),
        });

        return { target: result, revision: result.revision };
      },
      listTargets: async () => {
        runtimeForBinding();
        sessionBindingForBinding();

        const targets = await this._contextManager.listPageTargets(runtimeContextId, this._hostManager);
        return targets.filter((target: DynamicRecord) => targetBelongsToSession(String(target.targetId || '')));
      },
      setPrimaryTarget: async (targetId: string) => {
        runtimeForBinding();

        if (sessionId) {
          throw new AppError(
            'Session-scoped target selection cannot change the BrowserContext primary target',
            409,
            'SCOPED_TARGET_PRIMARY_MUTATION_FORBIDDEN',
          );
        }

        return this._contextManager.setPrimaryTarget(runtimeContextId, targetId, this._hostManager);
      },
    };
  }

  /** Replace an unusable native page while keeping the bound context stable. */
  async rotateAutomationTarget(
    profileId: string,
    contextId: string | null = null,
    sessionId: string | null = null,
    runId?: string,
    options: { concurrencyConfig?: unknown } = {},
  ): Promise<unknown> {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);
      if (runtime && !runtime._nativeMode) {
        return this._getDedicatedSession(profileId, contextId, sessionId, runId).rotate();
      }
      if (!runtime?._nativeMode) return null;

      const policy = resolveProfileConcurrencyPolicy(runtime.profile, options.concurrencyConfig);
      if (sessionId && contextId) {
        const context = this._contextManager.get(contextId);
        if (policy.contextIsolation !== 'shared' && context?.storageMode === 'persistent') {
          throw new AppError(
            'An isolated concurrency policy requires a session-owned browser context',
            409,
            'RUNTIME_ISOLATED_CONTEXT_REQUIRED',
          );
        }

        return this._contextManager.rotateSessionTarget(contextId, sessionId, this._hostManager, runId);
      }

      return this._contextManager.rotateAutomationTarget(contextId || runtime.contextId, this._hostManager);
    });
  }

  async quarantineAutomationTarget(
    profileId: string,
    targetId: string,
    reason: string,
    contextId: string | null = null,
    sessionId: string | null = null,
    runId?: string,
  ): Promise<unknown> {
    return this.withProfileLock(profileId, async () => {
      const runtime = this.running.get(profileId);
      if (runtime && !runtime._nativeMode) {
        return this._getDedicatedSession(profileId, contextId, sessionId, runId).quarantine(targetId, reason);
      }
      if (!runtime?._nativeMode) return null;

      if (sessionId) {
        const context = this._contextManager.get(contextId || runtime.contextId);

        const binding =
          context?.sessionTargetBindings?.get(`${sessionId}:${runId}`) ||
          context?.sessionTargetBindings?.get(sessionId);

        const ownsTarget = binding?.targetId === targetId || binding?.ownedTargetIds?.has(targetId);
        if (!ownsTarget)
          throw new AppError('Target is owned by another browser session', 403, 'TARGET_SESSION_OWNERSHIP_REQUIRED');
      }

      return this._contextManager.quarantineAutomationTarget(contextId || runtime.contextId, targetId, reason);
    });
  }

  /*
   * Terminates VNC viewer session.
   * Deprecated in favor of automatic WebSocket connection tracking, returns success.
   */
  async stopViewer(_profileId: string): Promise<{ ok: boolean }> {
    return { ok: true };
  }

  /*
   * Increments the count of active WebSocket connections for a profile VNC viewer.
   * Resets any pending idle timers to keep the VNC process alive.
   */
  async incrementViewerCount(profileId: string): Promise<void> {
    const runtime = this.get(profileId);
    if (!runtime) return;
    this.cancelAutomationIdleStop(profileId);
    if (runtime._nativeMode) return this._hostManager.incrementContextViewerCount(runtime.contextId);
    if (!runtime.viewer) return;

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
  async decrementViewerCount(profileId: string): Promise<void> {
    const runtime = this.get(profileId);
    if (!runtime) return;
    if (runtime._nativeMode) return this._hostManager.decrementContextViewerCount(runtime.contextId);
    if (!runtime.viewer) return;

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

      this.scheduleAutomationIdleStop(profileId).catch(logger.error);
    }
  }

  getViewer(profileId: string): DynamicRecord | null {
    const runtime = this.get(profileId);
    if (!runtime) return null;

    const viewer = runtime._nativeMode
      ? this._hostManager?.getContextViewer(runtime.contextId) || null
      : runtime.viewer || null;

    return viewer as unknown as DynamicRecord | null;
  }

  /*
   * Stops the VNC process immediately and releases its port.
   */
  async stopViewerNow(runtime: RuntimeInstance): Promise<void> {
    if (!runtime.viewer) return;

    if (runtime.viewer.idleTimer) clearTimeout(runtime.viewer.idleTimer);
    await stopProcessTree(runtime.viewer.x11vnc, 'x11vnc', 3000);
    this.vncAllocator.release(runtime.viewer.vncPort);

    runtime.viewer = null;
  }

  private async _normalizeDedicatedWindowBounds(runtime: RuntimeInstance): Promise<void> {
    if (runtime._nativeMode || !runtime.cdpPort) return;

    const display = runtime.runtimeDisplay || resolveRuntimeDisplay(runtime.profile);

    const bounds = {
      height: display.physical.height,
      width: display.physical.width,
      x: 0,
      y: 0,
    };

    try {
      const client = new NativeContextConfigClient({
        cdpPort: runtime.cdpPort,
        displayScale: display.scale,
      });

      await client.normalizePageWindowBounds(bounds);
    } catch (err: unknown) {
      logger.debug(
        `[ProfileRuntimeManager] Window bounds normalization skipped for profile=${runtime.profile?.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Starts Xvfb with height + 1 so Chromium's X11Window::AdjustSizeForDisplay
   * never shrinks the browser window width by 1px when requested_size_in_pixels
   * equals the X11 screen dimensions.
   */
  async startXvfb(runtime: RuntimeInstance): Promise<void> {
    const { width, height } = runtime.runtimeDisplay?.physical || resolveRuntimeDisplay(runtime.profile).physical;
    const xvfbHeight = height + 1;
    const logPath = path.join(config.logsDir, `${runtime.profile.id}.xvfb.log`);
    const lockPath = `/tmp/.X${runtime.display}-lock`;
    const socketPath = `/tmp/.X11-unix/X${runtime.display}`;

    let lockPid = null;
    try {
      lockPid = Number((await fs.readFile(lockPath, 'utf8')).trim()) || null;
    } catch {
      lockPid = null;
    }

    let displayProcessAlive = false;
    if (lockPid) {
      try {
        process.kill(lockPid, 0);
        const commandLine = await fs.readFile(`/proc/${lockPid}/cmdline`, 'utf8');
        displayProcessAlive =
          (commandLine.includes('Xvfb') || commandLine.includes('Xorg')) && commandLine.includes(`:${runtime.display}`);
      } catch {
        displayProcessAlive = false;
      }
    }

    if (displayProcessAlive) {
      throw new AppError(`Display :${runtime.display} is already in use by process ${lockPid}`, 500, 'DISPLAY_IN_USE');
    }

    await fs.rm(lockPath, { force: true });
    await fs.rm(socketPath, { force: true });

    runtime.xvfb = await spawnLogged(
      'Xvfb',
      [
        `:${runtime.display}`,
        '-screen',
        '0',
        `${width}x${xvfbHeight}x24`,
        '-nolisten',
        'tcp',
        '-ac',
        '-maxclients',
        '2048',
      ],
      { env: process.env, logPath },
    );

    await new Promise((resolve) => setTimeout(resolve, 500));

    if (runtime.xvfb.exitCode !== null) {
      let tailMsg = '';
      try {
        const logContent = await fs.readFile(logPath, 'utf8');
        const lines = logContent.trim().split('\n');
        tailMsg = ' Log tail:\n' + lines.slice(-5).join('\n');
      } catch {
        tailMsg = '';
      }

      throw new AppError(
        `Xvfb failed on :${runtime.display} for ${runtime.profile.id} (exit code ${runtime.xvfb.exitCode}).${tailMsg}`,
        500,
        'XVFB_CRASHED',
      );
    }

    const { execFile } = await import('node:child_process');

    await new Promise<void>((resolve) => {
      execFile('setxkbmap', ['-display', `:${runtime.display}`, '-layout', 'us'], { env: process.env }, () =>
        resolve(),
      );
    });

    execFile('xset', ['-display', `:${runtime.display}`, 'r', 'off'], { env: process.env }, () => undefined);
  }

  async isDisplayInUse(display: number): Promise<boolean> {
    if (process.platform !== 'linux') {
      return false;
    }

    const lockPath = `/tmp/.X${display}-lock`;
    const socketPath = `/tmp/.X11-unix/X${display}`;

    let lockPid = null;
    try {
      lockPid = Number((await fs.readFile(lockPath, 'utf8')).trim()) || null;
    } catch {
      lockPid = null;
    }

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
      let cmdline = '';
      try {
        cmdline = await fs.readFile(`/proc/${lockPid}/cmdline`, 'utf8');
      } catch {
        cmdline = '';
      }

      if (cmdline) {
        return (cmdline.includes('Xvfb') || cmdline.includes('Xorg')) && cmdline.includes(`:${display}`);
      }

      return true;
    } catch {
      return false;
    }
  }

  async allocateDisplay(): Promise<{ claim: DisplayClaim; display: number }> {
    for (let display = config.displayBase; display <= config.displayMax; display += 1) {
      if (this.displayAllocator.used.has(display)) continue;

      if (await this.isDisplayInUse(display)) {
        this.displayAllocator.reserve(display);
        continue;
      }

      const claim = await displayClaimRegistry.acquire(display, {
        isDisplayInUse: () => this.isDisplayInUse(display),
      });

      if (!claim) continue;
      if (await this.isDisplayInUse(display)) {
        await displayClaimRegistry.release(claim);
        this.displayAllocator.reserve(display);
        continue;
      }
      this.displayAllocator.reserve(display);

      return { display, claim };
    }
    throw new Error(`No free display in range ${config.displayBase}-${config.displayMax}`);
  }

  async reconcile(): Promise<void> {
    if (process.platform !== 'linux') return;

    logger.info('[ProfileRuntimeManager] Reconciling displays and ports at startup...');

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

    logger.info('[ProfileRuntimeManager] Startup reconciliation completed.');
  }

  async startBrowser(runtime: RuntimeInstance): Promise<void> {
    const profile = runtime.profile;
    let rawConfig = await this.resolveBotzvnConfig(profile);
    const parsedConfig = JSON.parse(rawConfig) as RuntimeConfigRecord;
    const runtimeDisplay = runtime.runtimeDisplay || resolveRuntimeDisplay(profile);
    if (runtimeDisplay.enabled) {
      applyRuntimeDisplayConfig(profile, parsedConfig, runtimeDisplay);
      rawConfig = JSON.stringify(parsedConfig);
    }

    const resolvedEntitlement = this._resolveTokenHook
      ? await this._resolveTokenHook(profile, runtime.launchContext ?? { mode: 'guest' })
      : { token: config.apiKey, source: 'default_guest', refreshable: false };

    const entitlement: DynamicRecord = isDynamicRecord(resolvedEntitlement)
      ? resolvedEntitlement
      : {
          refreshable: Boolean(this._refreshTokenHook),
          source: 'legacy',
          token: resolvedEntitlement,
        };

    const token = stripStaticLicenseTokenPrefix(
      typeof entitlement.token === 'string' ? entitlement.token : String(entitlement.token ?? ''),
    );

    if (!token) {
      throw new AppError(
        'BOTZVN_TOKEN is required. Configure a license key.',
        400,
        'TOKEN_MISSING',
      );
    }

    runtime.botzvnToken = token;

    runtime.launchEntitlement = {
      refreshable: entitlement.refreshable === true,
      source: typeof entitlement.source === 'string' ? entitlement.source : 'unknown',
    };

    const logPath = path.join(config.logsDir, `${profile.id}.botzvn.log`);
    runtime.browserLogPath = logPath;

    const extensionsToLoad: string[] = [];
    try {
      const { databaseManager } = await import('../database.js');
      if (!databaseManager.db) throw new Error('Database is not connected');

      const rows = await databaseManager
        .db('profile_extensions as pe')
        .join('extensions as e', 'e.id', 'pe.extension_id')
        .where('pe.profile_id', profile.id)
        .where('e.is_active', 1)
        .select('e.id', 'e.extension_path');

      const { default: AdmZip } = await import('adm-zip');

      for (const row of rows) {
        if (!row.extensionPath) continue;

        const zipPath = path.isAbsolute(row.extensionPath)
          ? row.extensionPath
          : path.join(config.dataDir, row.extensionPath);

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
        const findManifestDir = async (dir: string): Promise<string | null> => {
          try {
            const files = await fs.readdir(dir, { withFileTypes: true });
            if (files.some((f) => f.isFile() && f.name === 'manifest.json')) {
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
        const unpackedDir = path.join(extFolder, 'unpacked');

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
      logger.error('[ProfileRuntimeManager] Failed to load extensions:', dbErr);
    }

    const args = buildBrowserLaunchArgs({
      extensionsToLoad,
      profile,
      runtimeDisplay,
      cdpPort: runtime.cdpPort,
      noStartupWindow: false,
    });

    const runtimeConfig = await buildRuntimeConfig(profile, token);
    logger.info('[ProfileRuntimeManager] Starting browser with command: %s %s', config.botzvnPath, args.join(' '));

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      BOTZVN_CONFIG: rawConfig,
      BOTZVN_RUNTIME_CONFIG: JSON.stringify(runtimeConfig),
      BOTZVN_TOKEN: token,
      DISPLAY: `:${runtime.display}`,
      ...getBrowserPerformanceEnv(profile.resourceSavingMode),
      TZ: parsedConfig?.timezone?.value || config.tz,
    };
    delete childEnv.BOTZVN_AUTH_CERT;
    delete childEnv.BOTZVN_AUTH_URL;
    delete childEnv.BOTZVN_LAUNCH_GRANT;
    delete childEnv.BOTZVN_LEASE_TOKEN;
    delete childEnv.BOTZVN_OFFLINE_RESERVATION;
    delete childEnv.BOTZVN_REVOCATION_BUNDLE;
    delete childEnv.BOTZVN_WORKER_POP_KEY_PATH;

    runtime.browser = await spawnLogged(config.botzvnPath, args, {
      logPath,
      env: childEnv,
    });
  }

  shouldUseConfigFile(profile: RuntimeProfile): boolean {
    return Boolean(profile.botzvnConfigPath && profile.botzvnConfigPath !== config.defaultConfigFile);
  }

  async resolveBotzvnConfig(profile: RuntimeProfile): Promise<string> {
    const proxy = buildBotzvnProxyUrl(profile);

    if (profile.botzvnConfigPath && (await pathExists(profile.botzvnConfigPath))) {
      const rawConfig = await fs.readFile(profile.botzvnConfigPath, 'utf8');
      const parsedConfig = JSON.parse(rawConfig);
      if (proxy) parsedConfig.proxy = proxy;
      return JSON.stringify(parsedConfig);
    }

    if (profile.fingerprint && Object.keys(profile.fingerprint).length > 0) {
      const config = stripChromiumManagedFingerprintFields(profile.fingerprint);
      if (proxy) config.proxy = proxy;
      return JSON.stringify(config);
    }

    throw new AppError('Profile does not have a BotZVN fingerprint config', 400, 'FINGERPRINT_MISSING');
  }

  async stopRuntime(runtime: RuntimeInstance): Promise<void> {
    await this.stopViewerNow(runtime);

    if (runtime.playwrightBrowser) {
      await runtime.playwrightBrowser.close().catch(() => {});
      delete runtime.playwrightBrowser;
      delete runtime.playwrightContext;
    }

    if (runtime.browser && runtime.browser.exitCode === null && !runtime.browser.signalCode) {
      try {
        const wsUrl = await getBrowserWebSocketUrl(runtime.cdpPort);
        await callCDP(wsUrl, 'Browser.close');
        await waitForProcessExit(runtime.browser, 5000);
      } catch (error) {
        logger.warn(
          `[ProfileRuntimeManager] Graceful browser close failed for profile=${runtime.profile?.id}; falling back to process termination:`,
          error,
        );
      }
    }

    await stopProcessTree(runtime.browser, 'botzvn', 5000);
    await stopProcessTree(runtime.xvfb, 'Xvfb', 3000);
  }

  async cleanProfileLocks(userDataDir: string): Promise<void> {
    await ensureDir(userDataDir);
    for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
      await fs.rm(path.join(userDataDir, name), { force: true, recursive: true });
    }
  }

  async clearSessionState(userDataDir: string): Promise<void> {
    const prefPath = path.join(userDataDir, 'Default', 'Preferences');
    try {
      const exists = await pathExists(prefPath);
      if (exists) {
        const data = await fs.readFile(prefPath, 'utf8');
        const prefs = JSON.parse(data);
        if (!prefs.profile) prefs.profile = {};
        prefs.profile.exit_type = 'Normal';
        prefs.profile.exited_cleanly = true;
        if (!prefs.session) prefs.session = {};
        prefs.session.restore_on_startup = 5;
        await fs.writeFile(prefPath, JSON.stringify(prefs));
      }

      const sessionsDir = path.join(userDataDir, 'Default', 'Sessions');
      try {
        const sessionFiles = await fs.readdir(sessionsDir);

        await Promise.all(
          sessionFiles
            .filter((f) => f.startsWith('Session_') || f.startsWith('Tabs_'))
            .map((f) => fs.rm(path.join(sessionsDir, f), { force: true })),
        );
      } catch {
        // Sessions dir may not exist on first run
      }
    } catch (err: unknown) {
      logger.warn(
        `[ProfileRuntimeManager] Failed to clear session state for ${userDataDir}:`,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  getTrackedDedicatedResources(): {
    cdpPorts: number[];
    displays: number[];
    pids: number[];
    profileIds: string[];
    userDataDirs: string[];
    vncPids: number[];
  } {
    const pids: number[] = [];
    const cdpPorts: number[] = [];
    const displays: number[] = [];
    const profileIds: string[] = [];
    const userDataDirs: string[] = [];
    const vncPids: number[] = [];

    for (const [profileId, runtime] of this.running.entries()) {
      if (runtime._nativeMode) continue;
      if (profileId) profileIds.push(profileId);
      if (runtime.profile?.id && runtime.profile.id !== profileId) profileIds.push(runtime.profile.id);
      if (runtime.profile?.userDataDir) userDataDirs.push(runtime.profile.userDataDir);
      const browserPid = runtime.browser?.pid;
      if (typeof browserPid === 'number' && Number.isFinite(browserPid) && browserPid > 0) pids.push(browserPid);
      if (Number.isFinite(Number(runtime.cdpPort)) && Number(runtime.cdpPort) > 0) cdpPorts.push(Number(runtime.cdpPort));
      if (Number.isFinite(Number(runtime.display))) displays.push(Number(runtime.display));
      const vncPid = runtime.viewer?.x11vnc?.pid;
      if (typeof vncPid === 'number' && Number.isFinite(vncPid) && vncPid > 0) vncPids.push(vncPid);
    }

    return { cdpPorts, displays, pids, profileIds, userDataDirs, vncPids };
  }

  async cleanupAll(): Promise<void> {
    for (const timer of this._idleStopTimers.values()) {
      clearTimeout(timer);
    }
    this._idleStopTimers.clear();
    this._activeExternalAutomationLeases.clear();

    await Promise.allSettled([...this.running.keys()].map((profileId) => this.stop(profileId)));

    await Promise.allSettled(
      this._hostManager.listHostIds().map((hostId) => this._hostManager.stopHost(hostId, 'shutdown_cleanup')),
    );
  }
}


export function getBrowserPerformanceEnv(value: unknown): NodeJS.ProcessEnv {
  const resourceSavingMode = normalizeResourceSavingMode(value);
  const env: NodeJS.ProcessEnv = {};
  if (resourceSavingMode !== 'off') {
    env.BOTZVN_RESOURCE_SAVING_MODE = resourceSavingMode;
  }
  return env;
}
