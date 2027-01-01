import path from 'node:path';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';

import { config } from '../config.js';
import { AppError } from '../errors.js';
import { Allocator } from './allocator.js';
import { ensureDir, pathExists } from '../utils/fs.js';
import { logger as getLogger } from '../utils/logger.js';
import { isPortOpen, waitForPort } from './port-utils.js';
import { callCDP, getBrowserWebSocketUrl } from './cdp-client.js';
import { displayClaimRegistry } from './display-claim-registry.js';
import { createBrowserEarlyExitError } from './browser-launch-error.js';
import { applyRuntimeDisplayConfig } from './profile-runtime-manager.js';
import { shouldRefreshLaunchEntitlement } from './browser-auth-retry.js';
import { configureVirtualMonitorLayout } from './runtime-native-display.js';
import { normalizeTimerThrottlingMode } from '../modules/profiles/profiles.service.js';
import { applyDelegatedAuthEnv, extractDelegatedLaunchAuth } from './browser-auth-retry.js';
import { assertVirtualMonitorCapacity, buildXorgDummyConfig } from './runtime-native-display.js';
import { getBrowserPerformanceEnv, resolveLaunchMemoryMode } from './profile-runtime-manager.js';
import { isSlotWithinFramebuffer, publicDisplaySlotState } from './runtime-display-slot-pool.js';
import { resolveProfileConcurrencyPolicy, resolveRuntimeDisplay } from './profile-runtime-manager.js';
import { assertExecutable, spawnLogged, stopProcessTree, waitForProcessExit } from './process-utils.js';
import { normalizeMediaSavingMode, normalizeRenderingMode } from '../modules/profiles/profiles.service.js';
import { normalizeNativeDisplayStrategy, normalizeVirtualMonitorWidth } from './runtime-native-display.js';
import { normalizeRenderingStrategy, normalizeResourceSavingMode } from '../modules/profiles/profiles.service.js';
import { releaseDisplaySlot, releaseWindowDisplaySlot, restoreDisplaySlot } from './runtime-display-slot-pool.js';
import { assignDisplaySlot, assignWindowDisplaySlot, createDisplaySlotState } from './runtime-display-slot-pool.js';

import type { Knex } from 'knex';
import type { ChildProcess } from 'node:child_process';
import type { EffectiveConcurrencyPolicy } from './runtime-concurrency-policy.js';
import type { DisplaySlot, WindowDisplayAllocationOptions } from './runtime-display-slot-pool.js';
import type { RuntimeHostManagerOptions, RuntimeHostSnapshot } from './runtime-host-manager.interface.js';
import type { RuntimeHostDatabaseRow, RuntimeHostLeaseManager } from './runtime-host-manager.interface.js';
import type { ManagedProcess, RefreshTokenHook, ResolveTokenHook } from './runtime-host-manager.interface.js';
import type { RuntimeLaunchOrigin, RuntimeProfile, RuntimeViewer } from './runtime-host-manager.interface.js';
import type { RuntimeDisplay, RuntimeHost, RuntimeHostContextManager } from './runtime-host-manager.interface.js';
import type { ExternalRuntimeProcessTracker, JsonRecord, LaunchContext } from './runtime-host-manager.interface.js';
import type { BuildBrowserLaunchArgsOptions, ContextViewerCountChangeHook } from './runtime-host-manager.interface.js';

const logger = getLogger('core');
const execFileAsync = promisify(execFile);


export function resolveLaunchOrigin(launchContext?: LaunchContext | null): RuntimeLaunchOrigin {
  const channel = typeof launchContext?.channel === 'string' ? launchContext.channel.trim().toLowerCase() : '';
  if (channel === 'browser-agent' || channel === 'automation') {
    return 'automation';
  }
  return 'user';
}


function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;

  const code = error.code;
  return typeof code === 'string' ? code : undefined;
}


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


function recordValue(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null ? (value as JsonRecord) : null;
}


function asChildProcess(process: ManagedProcess | null): ChildProcess | null {
  return process as ChildProcess | null;
}


function formatScale(value: number): string {
  return Number(value.toFixed(4)).toString();
}


export function resolveHostRuntimeDisplay(
  profile: RuntimeProfile,
  policy: EffectiveConcurrencyPolicy = resolveProfileConcurrencyPolicy(profile),
): RuntimeDisplay {
  const baseDisplay = resolveRuntimeDisplay(profile);
  const slotSize = resolveDisplaySlotSize({ physical: policy.display }, policy.display.capacity);
  const physical = { height: policy.display.height, width: policy.display.width };

  const logical = baseDisplay.enabled
    ? {
        height: Math.round(slotSize.height / baseDisplay.scale),
        width: Math.round(slotSize.width / baseDisplay.scale),
      }
    : slotSize;

  return {
    ...baseDisplay,
    logical,
    physical,
    enabled: true,
    mode: `concurrency_${policy.preset}`,
    requestedScale: baseDisplay.requestedScale,
    scale: baseDisplay.scale,
  };
}


export function resolveDisplaySlotSize(
  display: Pick<RuntimeDisplay, 'physical'>,
  capacity: number,
): { height: number; width: number } {
  const columns = Math.min(capacity, Math.ceil(Math.sqrt(capacity)));
  const rows = Math.ceil(capacity / columns);

  return {
    height: display.physical.height / rows,
    width: display.physical.width / columns,
  };
}


function hasCompatibleDisplayCapacity(host: RuntimeHost, policy: EffectiveConcurrencyPolicy): boolean {
  const physical = host.runtimeDisplay?.physical;
  if (
    physical &&
    physical.width === policy.display.width &&
    physical.height === policy.display.height &&
    host.displaySlots?.capacity === policy.display.capacity
  ) {
    return true;
  }

  const requiredSlotSize = resolveDisplaySlotSize({ physical: policy.display }, policy.display.capacity);

  return Boolean(
    host.displaySlots &&
    host.displaySlots.capacity >= policy.display.capacity &&
    host.displaySlots.slotWidth === requiredSlotSize.width &&
    host.displaySlots.slotHeight === requiredSlotSize.height,
  );
}


function persistedHostValue(row: RuntimeHostDatabaseRow, camelKey: string, snakeKey: string): unknown {
  return row[camelKey] ?? row[snakeKey];
}


export function restoreRuntimeDisplayFromPersistedHost(row: RuntimeHostDatabaseRow): RuntimeDisplay | null {
  const capacity = Number(persistedHostValue(row, 'displaySlotCapacity', 'display_slot_capacity'));
  const columns = Number(persistedHostValue(row, 'displaySlotColumns', 'display_slot_columns'));
  const slotWidth = Number(persistedHostValue(row, 'displaySlotWidth', 'display_slot_width'));
  const slotHeight = Number(persistedHostValue(row, 'displaySlotHeight', 'display_slot_height'));

  if (![capacity, columns, slotWidth, slotHeight].every((value) => Number.isInteger(value) && value > 0)) return null;

  const rows = Math.ceil(capacity / columns);
  const physical = { height: slotHeight * rows, width: slotWidth * columns };

  return {
    physical,
    enabled: true,
    logical: physical,
    mode: 'recovered_persisted_display',
    requestedScale: 1,
    scale: 1,
  };
}


export function buildContextVncArgs(display: number, vncPort: number, slot: DisplaySlot): string[] {
  const clip = `${slot.width}x${slot.height}+${slot.x}+${slot.y}`;

  return [
    '-display',
    `:${display}`,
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
}


function buildResourceSavingArgs(profile: RuntimeProfile): string[] {
  const args: string[] = [];
  const resourceSavingMode = normalizeResourceSavingMode(profile.resourceSavingMode);
  args.push(`--botzvn-resource-saving-mode=${resourceSavingMode}`);

  const renderingMode = normalizeRenderingMode(profile.renderingMode);
  if (renderingMode !== 'inherit') args.push(`--botzvn-rendering-mode=${renderingMode}`);

  args.push(`--botzvn-rendering-strategy=${normalizeRenderingStrategy(profile.renderingStrategy)}`);

  const memoryMode = resolveLaunchMemoryMode(profile);
  if (memoryMode !== 'inherit') args.push(`--botzvn-memory-mode=${memoryMode}`);

  const mediaSavingMode = normalizeMediaSavingMode(profile.mediaSavingMode);
  if (mediaSavingMode === 'block-autoplay' || mediaSavingMode === 'block-media') {
    args.push('--autoplay-policy=user-gesture-required');
  }

  const timerThrottlingMode = normalizeTimerThrottlingMode(profile.timerThrottlingMode);
  if (timerThrottlingMode !== 'off') args.push(`--botzvn-timer-throttling=${timerThrottlingMode}`);

  return args;
}


export function buildBrowserLaunchArgs({
  profile,
  cdpPort,
  runtimeDisplay,
  extensionsToLoad = [],
  noStartupWindow,
}: BuildBrowserLaunchArgsOptions): string[] {
  const display = runtimeDisplay || resolveRuntimeDisplay(profile);

  const rawLaunchArgs: unknown[] = Array.isArray(profile?.launchArgs) ? [...profile.launchArgs] : [];

  const existingDisableFeatures = rawLaunchArgs.find(
    (arg) => typeof arg === 'string' && arg.startsWith('--disable-features='),
  );

  const disabledFeatures = new Set(['SpareRendererForSitePerProcess']);
  if (typeof existingDisableFeatures === 'string') {
    existingDisableFeatures
      .slice('--disable-features='.length)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((f) => disabledFeatures.add(f));
  }

  const sanitizedLaunchArgs = rawLaunchArgs.filter(
    (arg) => !(typeof arg === 'string' && arg.startsWith('--disable-features=')),
  );

  const shouldSuppressStartupWindow =
    noStartupWindow ?? profile?.runtimeMode !== 'dedicated_process';

  const args = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    ...(shouldSuppressStartupWindow ? ['--no-startup-window'] : []),
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    `--disable-features=${Array.from(disabledFeatures).join(',')}`,
    '--disable-crash-reporter',
    '--disable-session-crashed-bubble',
    '--disable-search-engine-choice-screen',
    '--disable-sync',
    '--password-store=basic',
    '--use-mock-keychain',
    '--enable-features=OverlayScrollbar,OverlayScrollbarFlashAfterAnyScrollUpdate,OverlayScrollbarFlashWhenMouseEnter,WebShare,ZstdContentEncoding',
    '--botzvn-cdp-navigation-as-address-bar',
    '--ozone-platform=x11',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--enable-unsafe-webgpu',
    `--user-data-dir=${profile.userDataDir}`,
    '--profile-directory=Default',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${cdpPort}`,
    `--window-size=${display.logical.width},${display.logical.height}`,
    '--start-maximized',
    ...(normalizeResourceSavingMode(profile.resourceSavingMode) === 'off' ? ['--force-visible'] : []),
    '--font-render-hinting=slight',
    '--enable-font-antialiasing',
    // This was retained from the existing launch policy; long-idle background behavior still needs live validation.
    // In Xvfb there is no physical mouse/keyboard, so Chromium treats every
    // tab as a background tab and applies aggressive timer throttling:
    //   - After 10s idle: setTimeout/setInterval minimum raised to 1 000ms
    //   - After 5min idle: intensive wake-up throttling → 1 call/minute
    // This kills long-running SDK heartbeats (e.g. Shopee's /v2/shpsec/web/report)
    // and causes server-side session token expiry.  When the user returns and
    // presses F5, the stale token triggers a traffic error / device challenge.
    // BotZVN's own resource-saving modes (rendering, memory, media) already
    // handle the heavy resource control, so disabling Chromium's built-in timer
    // throttling has negligible CPU impact (~1-3% per idle tab).
    // "--disable-background-timer-throttling",
    // "--disable-backgrounding-occluded-windows",
    // "--disable-renderer-backgrounding",
    '--no-pings',
    `--botzvn-sync-port=${config.syncPort || 49221}`,
    `--botzvn-profile-id=${profile.id}`,
    ...buildResourceSavingArgs(profile),
    ...sanitizedLaunchArgs,
  ];

  const hasCustomWindowPosition = sanitizedLaunchArgs.some(
    (arg) => typeof arg === 'string' && arg.startsWith('--window-position='),
  );

  if (display.enabled) {
    args.push('--high-dpi-support=1');
    args.push(`--force-device-scale-factor=${formatScale(display.scale)}`);
  } else {
    args.push('--high-dpi-support=1');
    args.push('--force-device-scale-factor=1');
  }

  if (!hasCustomWindowPosition) {
    args.push('--window-position=0,0');
  }

  if (extensionsToLoad.length > 0) {
    args.push(`--load-extension=${extensionsToLoad.join(',')}`);
  }

  const webrtcPolicy =
    recordValue(profile.fingerprint_overrides?.webrtc)?.policy ||
    recordValue(profile.webrtc)?.policy ||
    (profile.fingerprint_options?.webrtc === 'Off' ? 'disable' : 'default');

  if (!args.some((arg) => typeof arg === 'string' && arg.startsWith('--webrtc-ip-handling-policy='))) {
    args.push(
      `--webrtc-ip-handling-policy=${webrtcPolicy === 'public' ? 'default_public_interface_only' : webrtcPolicy}`,
    );
  }

  return args as string[];
}

/**
 * Manages the lifecycle of RuntimeHost objects.
 *
 * A RuntimeHost is a single Chromium process + Xvfb + CDP endpoint that can
 * host multiple RuntimeContexts.
 *
 * In `off` / `shadow` mode this wraps exactly one profile the way the old
 * ProfileRuntimeManager did.  In `on` mode a host can serve multiple contexts.
 */
export class RuntimeHostManager {
  private _allocationLock: Promise<void>;
  private readonly cdpAllocator: Allocator;
  private readonly contextManager: RuntimeHostContextManager;
  db: Knex.Table<RuntimeHostDatabaseRow, RuntimeHostDatabaseRow[]> | null;
  private readonly displayAllocator: Allocator;
  private readonly hosts: Map<string, RuntimeHost>;
  private readonly leaseManager: RuntimeHostLeaseManager;
  private readonly locks: Map<string, Promise<void>>;
  private readonly vncAllocator: Allocator;
  private _contextViewerCountHook: ContextViewerCountChangeHook | null;
  private _externalProcessTracker: ExternalRuntimeProcessTracker | null;
  private _refreshTokenHook: RefreshTokenHook | null;
  private _resolveTokenHook: ResolveTokenHook | null;

  constructor({ contextManager, leaseManager, db = null }: RuntimeHostManagerOptions) {
    this.leaseManager = leaseManager;
    this.contextManager = contextManager;
    this.db = db;

    this.hosts = new Map<string, RuntimeHost>();

    this.locks = new Map<string, Promise<void>>();
    this._allocationLock = Promise.resolve();
    this.displayAllocator = new Allocator(config.displayBase, config.displayMax, 'display');
    this.cdpAllocator = new Allocator(config.cdpPortBase, config.cdpPortMax, 'CDP port');
    this.vncAllocator = new Allocator(config.vncPortBase, config.vncPortMax, 'VNC port');
    this._contextViewerCountHook = null;
    this._externalProcessTracker = null;
    this._resolveTokenHook = null;
    this._refreshTokenHook = null;
  }

  registerContextViewerCountHook(fn: ContextViewerCountChangeHook): void {
    this._contextViewerCountHook = fn;
  }

  registerExternalProcessTracker(fn: ExternalRuntimeProcessTracker | null): void {
    this._externalProcessTracker = fn;
  }

  registerTokenHook(fn: ResolveTokenHook): void {
    this._resolveTokenHook = fn;
  }
  registerTokenRefreshHook(fn: RefreshTokenHook): void {
    this._refreshTokenHook = fn;
  }

  withHostLock<T>(hostId: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(hostId) || Promise.resolve();
    let release!: () => void;

    const current = new Promise<void>((resolve) => {
      release = resolve;
    });

    const next = previous.then(() => current);
    this.locks.set(hostId, next);

    return previous.then(async () => {
      try {
        return await fn();
      } finally {
        release();
        if (this.locks.get(hostId) === next) this.locks.delete(hostId);
      }
    });
  }

  withAllocationLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this._allocationLock.then(() => fn());

    this._allocationLock = next.then(
      () => undefined,
      () => undefined,
    );

    return next;
  }

  async startHost({
    launchContext = { mode: 'guest' },
    profile,
  }: {
    launchContext?: LaunchContext;
    profile: RuntimeProfile;
  }): Promise<RuntimeHostSnapshot> {
    if (process.platform !== 'linux') {
      throw new AppError('Execution environment must be Linux. Please run the system via Docker.', 400, 'OS_NOT_LINUX');
    }

    assertExecutable(config.botzvnPath, 'BotZVN binary');

    let effectiveProfile = profile;
    if (!profile?.concurrencyConfig && profile?.id) {
      let existingContexts: unknown[] = [];
      if (typeof this.contextManager?.listAllByProfile === 'function') {
        existingContexts = await this.contextManager.listAllByProfile(profile.id).catch(() => []);
      } else if (typeof this.contextManager?.listByProfile === 'function') {
        existingContexts = this.contextManager.listByProfile(profile.id);
      }

      const persistentContextCount = existingContexts.filter(
        (ctx) =>
          ctx !== null &&
          typeof ctx === 'object' &&
          (ctx as JsonRecord).state !== 'disposed' &&
          ((ctx as JsonRecord).storageMode ?? 'persistent') === 'persistent',
      ).length;

      if (persistentContextCount > 1) {
        effectiveProfile = {
          ...profile,
          concurrencyConfig: { preset: 'multi_window_multi_slot' },
        };
      }
    }

    const concurrencyPolicy = resolveProfileConcurrencyPolicy(effectiveProfile);
    const requestedFamilyKey = this._buildHostFamilyKey(profile);
    const requestedLaunchOrigin = resolveLaunchOrigin(launchContext);
    for (const existingHost of [...this.hosts.values()]) {
      const sameProfile = Boolean(profile?.id && existingHost.profileId === profile.id);

      const sameUserDataDir = Boolean(
        profile?.userDataDir && existingHost.userDataDir && existingHost.userDataDir === profile.userDataDir,
      );

      if (!sameProfile && !sameUserDataDir) continue;
      if (
        existingHost.status === 'ready' &&
        existingHost.hostFamilyKey === requestedFamilyKey &&
        !existingHost._stopping
      ) {
        if (!hasCompatibleDisplayCapacity(existingHost, concurrencyPolicy)) {
          throw new AppError(
            'The running runtime host does not have display capacity for the requested concurrency policy',
            409,
            'RUNTIME_DISPLAY_CAPACITY_INCOMPATIBLE',
          );
        }

        if (requestedLaunchOrigin === 'user' && existingHost.launchOrigin !== 'user') {
          await this.setHostLaunchOrigin(existingHost.id, 'user');
        }

        return this.publicHost(existingHost);
      }

      await this.stopHost(existingHost.id, 'profile_host_replaced').catch((err: unknown) => {
        logger.warn(`[HostManager] Failed to stop replaced host=${existingHost.id}: ${getErrorMessage(err)}`);
      });
    }

    let display = 0;
    let displayClaim: RuntimeHost['displayClaim'] = null;
    let cdpPort = 0;
    let attempts = 0;
    const maxAttempts = 10;
    const runtimeDisplay = resolveHostRuntimeDisplay(profile, concurrencyPolicy);
    const displayStrategy = normalizeNativeDisplayStrategy(profile.nativeDisplayStrategy);
    const slotSize = resolveDisplaySlotSize(runtimeDisplay, concurrencyPolicy.display.capacity);

    const displaySlots = createDisplaySlotState({
      capacity: concurrencyPolicy.display.capacity,
      slotHeight: slotSize.height,
      slotWidth: displayStrategy === 'virtual_monitors' ? normalizeVirtualMonitorWidth(slotSize.width) : slotSize.width,
      strategy: displayStrategy,
    });

    while (attempts < maxAttempts) {
      ({ display, displayClaim, cdpPort } = await this.withAllocationLock(async () => {
        const displayAllocation = await this._allocateDisplay();
        try {
          const p = await this.cdpAllocator.allocatePort();
          return { display: displayAllocation.display, displayClaim: displayAllocation.claim, cdpPort: p };
        } catch (error) {
          this.displayAllocator.release(displayAllocation.display);
          await displayClaimRegistry.release(displayAllocation.claim);
          throw error;
        }
      }));

      const hostId = randomUUID();

      const host: RuntimeHost = {
        cdpPort,
        concurrencyPolicy,
        display,
        displayClaim,
        displaySlots,
        displayStrategy,
        launchContext,
        runtimeDisplay,
        _profile: profile,
        activeContextCount: 0,
        botzvnToken: null,
        browser: null,
        browserVersion: null,
        contextViewers: new Map(),
        createdAt: new Date().toISOString(),
        displayConfigPath: null,
        displayPidFile: null,
        displayServerKind: null,
        hostFamilyKey: this._buildHostFamilyKey(profile),
        id: hostId,
        lastSeenAt: new Date().toISOString(),
        launchEntitlement: null,
        launchOrigin: requestedLaunchOrigin,
        pid: null,
        profileId: profile.id,
        status: 'starting',
        userDataDir: profile.userDataDir,
        xvfb: null,
      };

      try {
        await this._cleanupOrphanedBrowserProcesses({ profileId: profile.id, userDataDir: profile.userDataDir }).catch(
          () => {},
        );

        await this._cleanProfileLocks(profile.userDataDir);
        await ensureDir(profile.userDataDir);
        await ensureDir(config.logsDir);
        await this._startDisplayServer(host);
        this.hosts.set(hostId, host);

        await this._startBrowserWithAuthRetry(host);
        host.status = 'ready';
        host.lastSeenAt = new Date().toISOString();

        const browser = host.browser;
        if (browser && 'once' in browser)

          browser.once('exit', async (code, signal) => {
            logger.info(`[HostManager] Browser exited host=${hostId} code=${code} signal=${signal}`);
            if (this.hosts.get(hostId) === host) {
              await this.stopHost(hostId, 'browser_exit').catch(logger.error);
            }
          });

        await this._persistHost(host);
        logger.info(`[HostManager] Host started host=${hostId} profile=${profile.id} cdpPort=${cdpPort}`);

        return this.publicHost(host);
      } catch (err: unknown) {
        if (getErrorCode(err) === 'DISPLAY_IN_USE') {
          attempts += 1;
          this.cdpAllocator.release(cdpPort);
          this.displayAllocator.release(display);
          await displayClaimRegistry.release(displayClaim);
          this.hosts.delete(host?.id);
          continue;
        }
        await this._stopHostProcess(host);
        this.displayAllocator.release(display);
        this.cdpAllocator.release(cdpPort);
        await displayClaimRegistry.release(displayClaim);
        this.hosts.delete(host?.id);
        throw err;
      }
    }

    throw new AppError('Failed to allocate an available display after several attempts', 500, 'NO_DISPLAY_AVAILABLE');
  }

  /**
   * Stop a host and dispose all its contexts.
   *
   * @param {string} hostId
   * @param {string} [reason='stop_requested']
   */
  async stopHost(hostId: string, reason = 'stop_requested'): Promise<void> {
    const host = this.hosts.get(hostId);
    if (!host || host._stopping) return;

    host._stopping = true;
    host.status = 'stopped';
    // Persistent contexts → STOPPED (data kept on disk for restart)
    // Ephemeral contexts → DISPOSED immediately
    if (typeof this.contextManager.stopOrDisposeAllByHost === 'function') {
      await this.contextManager.stopOrDisposeAllByHost(hostId, reason);
    } else {
      await this.contextManager.disposeAllByHost(hostId, reason);
    }
    this.leaseManager.removeHost(hostId);

    await this._stopHostProcess(host);

    this.displayAllocator.release(host.display);
    this.cdpAllocator.release(host.cdpPort);
    await displayClaimRegistry.release(host.displayClaim);
    this.hosts.delete(hostId);

    await this._updateHostStatus(hostId, 'stopped');
    logger.info(`[HostManager] Host stopped host=${hostId} reason=${reason}`);
  }

  async pruneEmptyHosts(reason = 'empty_host_pruned'): Promise<void> {
    if (config.minIdleHostsPerFamily > 0) return;

    const emptyHostIds = [];
    for (const host of this.hosts.values()) {
      if (this.leaseManager.getCount(host.id) === 0) {
        emptyHostIds.push(host.id);
      }
    }
    for (const hostId of emptyHostIds) {
      await this.stopHost(hostId, reason).catch((err) => {
        logger.warn(`[HostManager] Failed to prune empty host=${hostId}: ${err.message}`);
      });
    }
    await this._cleanupOrphanedBrowserProcesses().catch(() => {});
    await this._cleanupOrphanedVncProcesses().catch(() => {});
  }

  /**
   * @param {string} hostId
   * @returns {object|null}
   */
  get(hostId: string): RuntimeHost | null {
    return this.hosts.get(hostId) || null;
  }

  /**
   * Find a ready host that belongs to the given profileId.
   * @param {string} profileId
   * @returns {object|null}
   */
  getByProfile(profileId: string): RuntimeHost | null {
    for (const host of this.hosts.values()) {
      if (host.profileId === profileId && host.status === 'ready') return host;
    }
    return null;
  }

  listHostIds(): string[] {
    return [...this.hosts.keys()];
  }

  getHostContextCount(hostId: string): number {
    return this.leaseManager.getCount(hostId);
  }

  list(): RuntimeHostSnapshot[] {
    return [...this.hosts.values()].map((h) => this.publicHost(h));
  }

  publicHost(host: RuntimeHost): RuntimeHostSnapshot {
    return {
      activeContextCount: this.leaseManager.getCount(host.id),
      cdpPort: host.cdpPort,
      display: `:${host.display}`,
      hostFamilyKey: host.hostFamilyKey,
      id: host.id,
      profileId: host.profileId,
      runtimeDisplay: host.runtimeDisplay,
      status: host.status,
      ...(host.concurrencyPolicy ? { concurrencyPolicy: host.concurrencyPolicy } : {}),
      createdAt: host.createdAt,
      displaySlots: publicDisplaySlotState(host.displaySlots),
      displayStrategy: host.displayStrategy,
      lastSeenAt: host.lastSeenAt,
    };
  }

  allocateContextDisplaySlot(hostId: string, contextId: string, preferredIndex: number | null = null) {
    const host = this.hosts.get(hostId);
    if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

    return assignDisplaySlot(host.displaySlots, contextId, preferredIndex);
  }

  allocateWindowDisplaySlot(
    hostId: string,
    assignmentId: string,
    preferredIndex: number | null = null,
    options?: WindowDisplayAllocationOptions,
  ) {
    const host = this.hosts.get(hostId);
    if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

    return assignWindowDisplaySlot(host.displaySlots, assignmentId, preferredIndex, options);
  }

  restoreContextDisplaySlot(
    hostId: string,
    contextId: string,
    persistedSlot: Pick<DisplaySlot, 'index'> | null | undefined,
  ) {
    const host = this.hosts.get(hostId);
    if (!host) return null;

    return restoreDisplaySlot(host.displaySlots, contextId, persistedSlot);
  }

  releaseContextDisplaySlot(contextId: string): void {
    for (const host of this.hosts.values()) releaseDisplaySlot(host.displaySlots, contextId);
  }

  releaseWindowDisplaySlot(assignmentId: string): void {
    for (const host of this.hosts.values()) releaseWindowDisplaySlot(host.displaySlots, assignmentId);
  }

  async startContextViewer(
    hostId: string,
    contextId: string,
    preferredSlot: Pick<DisplaySlot, 'index'> | null = null,
    windowId: string | number | null = null,
  ): Promise<RuntimeViewer> {
    const host = this.hosts.get(hostId);
    if (!host) throw new AppError('Host not found', 404, 'HOST_NOT_FOUND');

    const existing = host.contextViewers?.get(contextId);
    if (existing) {
      if (existing.idleTimer) {
        clearTimeout(existing.idleTimer);
        existing.idleTimer = null;
      }
      return existing;
    }

    const slot = this.allocateContextDisplaySlot(hostId, contextId, preferredSlot?.index);
    if (!slot || !isSlotWithinFramebuffer(slot, host.displaySlots)) {
      throw new AppError(
        'Allocated Interactive display slot is out of host framebuffer bounds. Stop and start the profile once, then open the session again.',
        409,
        'DISPLAY_SLOT_OUT_OF_BOUNDS',
      );
    }

    if (windowId === null || windowId === undefined) {
      throw new AppError('Interactive browser window ID is required', 500, 'INTERACTIVE_WINDOW_ID_REQUIRED');
    }

    const vncPort = await this.vncAllocator.allocatePort();
    const logPath = path.join(config.logsDir, `${hostId}.${contextId}.x11vnc.log`);
    const args = buildContextVncArgs(host.display, vncPort, slot);
    let x11vnc: ChildProcess | null = null;
    try {
      x11vnc = await spawnLogged('x11vnc', args, { env: process.env, logPath });
      await waitForPort(vncPort, 10000, '127.0.0.1', x11vnc);
    } catch (err) {
      this.vncAllocator.release(vncPort);
      if (x11vnc) await stopProcessTree(x11vnc, 'x11vnc', 3000).catch(() => {});
      throw new AppError('Failed to start context VNC viewer', 500, 'CONTEXT_VNC_START_FAILED', { cause: err });
    }

    const viewer: RuntimeViewer = {
      contextId,
      slot,
      vncPort,
      x11vnc,
      idleTimer: null,
      viewerCount: 0,
      windowId: String(windowId),
    };

    host.contextViewers ??= new Map();
    host.contextViewers.set(contextId, viewer);

    return viewer;
  }

  getContextViewer(contextId: string): RuntimeViewer | null {
    for (const host of this.hosts.values()) {
      const viewer = host.contextViewers?.get(contextId);
      if (viewer) return viewer;
    }
    return null;
  }

  getHostViewerCount(hostId: string): number {
    const host = this.hosts.get(hostId);
    if (!host?.contextViewers?.size) return 0;

    let total = 0;
    for (const viewer of host.contextViewers.values()) {
      total += Math.max(0, Number(viewer?.viewerCount || 0));
    }
    return total;
  }

  async setHostLaunchOrigin(hostId: string, launchOrigin: RuntimeLaunchOrigin): Promise<void> {
    const host = this.hosts.get(hostId);
    if (host) {
      host.launchOrigin = launchOrigin;
    }

    if (!this.db) return;

    try {
      await this.db('runtime_hosts').where({ id: hostId }).update({
        last_seen_at: new Date().toISOString(),
        launch_origin: launchOrigin,
      });
    } catch (err: unknown) {
      logger.warn(`[HostManager] Failed to update host launch origin host=${hostId}: ${getErrorMessage(err)}`);
    }
  }

  async hydrateRecoveredLaunchOrigins(
    contexts: Iterable<{
      displaySlot?: unknown;
      hostId: string;
      interactionMode?: string;
      interactiveWindowId?: unknown;
      profileId: string;
      state: string;
    }>,
  ): Promise<Map<string, RuntimeLaunchOrigin>> {
    const resolved = new Map<string, RuntimeLaunchOrigin>();
    const recoveredHosts = [...this.hosts.values()].filter((host) => host._recovered);
    if (!recoveredHosts.length) return resolved;

    const persistedByHostId = new Map<string, RuntimeLaunchOrigin | null>();
    if (this.db) {
      try {
        const rows = (await this.db('runtime_hosts')
          .whereIn(
            'id',
            recoveredHosts.map((host) => host.id),
          )
          .select('id', 'launch_origin')) as RuntimeHostDatabaseRow[];

        for (const row of rows) {
          const rawOrigin = persistedHostValue(row, 'launchOrigin', 'launch_origin');

          persistedByHostId.set(
            row.id,
            rawOrigin === 'automation' || rawOrigin === 'user' ? rawOrigin : null,
          );
        }
      } catch (err: unknown) {
        logger.warn(`[HostManager] Failed to read persisted launch origins: ${getErrorMessage(err)}`);
      }
    }

    const activeContexts = [...contexts].filter((ctx) => ctx?.state === 'active');

    for (const host of recoveredHosts) {
      if (host.launchOrigin === 'automation' || host.launchOrigin === 'user') {
        resolved.set(host.id, host.launchOrigin);
        continue;
      }

      const persisted = persistedByHostId.get(host.id) ?? null;
      if (persisted) {
        host.launchOrigin = persisted;
        resolved.set(host.id, persisted);
        continue;
      }

      const hostContexts = activeContexts.filter((ctx) => ctx.hostId === host.id);

      const isHeadlessAutomationOnly =
        hostContexts.length > 0 &&
        this.getHostViewerCount(host.id) === 0 &&
        hostContexts.every((ctx) => (ctx.interactionMode || 'automation') === 'automation');

      const inferredOrigin: RuntimeLaunchOrigin = isHeadlessAutomationOnly ? 'automation' : 'user';
      await this.setHostLaunchOrigin(host.id, inferredOrigin);
      resolved.set(host.id, inferredOrigin);
    }

    return resolved;
  }

  private _findContextViewerEntry(contextId: string): { host: RuntimeHost; viewer: RuntimeViewer } | null {
    for (const host of this.hosts.values()) {
      const viewer = host.contextViewers?.get(contextId);
      if (viewer) return { host, viewer };
    }
    return null;
  }

  async incrementContextViewerCount(contextId: string): Promise<void> {
    const entry = this._findContextViewerEntry(contextId);
    if (!entry) return;

    const { host, viewer } = entry;
    viewer.viewerCount += 1;
    if (viewer.idleTimer) {
      clearTimeout(viewer.idleTimer);
      viewer.idleTimer = null;
    }

    this._contextViewerCountHook?.({
      contextId,
      hostId: host.id,
      profileId: host.profileId,
      totalHostViewers: this.getHostViewerCount(host.id),
      viewerCount: viewer.viewerCount,
    });
  }

  async decrementContextViewerCount(contextId: string): Promise<void> {
    const entry = this._findContextViewerEntry(contextId);
    if (!entry) return;

    const { host, viewer } = entry;
    viewer.viewerCount = Math.max(0, viewer.viewerCount - 1);
    if (viewer.viewerCount === 0) {
      if (viewer.idleTimer) clearTimeout(viewer.idleTimer);
      viewer.idleTimer = setTimeout(() => this.stopContextViewer(contextId).catch(logger.error), config.viewIdleMs);
    }

    this._contextViewerCountHook?.({
      contextId,
      hostId: host.id,
      profileId: host.profileId,
      totalHostViewers: this.getHostViewerCount(host.id),
      viewerCount: viewer.viewerCount,
    });
  }

  async stopContextViewer(contextId: string): Promise<void> {
    for (const host of this.hosts.values()) {
      const viewer = host.contextViewers?.get(contextId);
      if (!viewer) continue;
      if (viewer.idleTimer) clearTimeout(viewer.idleTimer);
      await stopProcessTree(viewer.x11vnc, 'x11vnc', 3000);
      this.vncAllocator.release(viewer.vncPort);
      host.contextViewers.delete(contextId);

      return;
    }
  }

  async reconcile(): Promise<void> {
    if (process.platform !== 'linux') return;

    logger.info('[HostManager] Reconciling displays and ports at startup...');
    await this._cleanupOrphanedVncProcesses().catch(() => {});
    const displayPromises = [];
    for (let d = config.displayBase; d <= config.displayMax; d++) {
      displayPromises.push(
        this._isDisplayInUse(d).then((inUse) => {
          if (inUse) this.displayAllocator.reserve(d);
        }),
      );
    }
    const cdpPromises = [];
    for (let p = config.cdpPortBase; p <= config.cdpPortMax; p++) {
      cdpPromises.push(
        isPortOpen(p).then((inUse) => {
          if (inUse) this.cdpAllocator.reserve(p);
        }),
      );
    }
    const vncPromises = [];
    for (let p = config.vncPortBase; p <= config.vncPortMax; p++) {
      vncPromises.push(
        isPortOpen(p).then((inUse) => {
          if (inUse) this.vncAllocator.reserve(p);
        }),
      );
    }
    await Promise.all([Promise.all(displayPromises), Promise.all(cdpPromises), Promise.all(vncPromises)]);
    await this._rehydratePersistedHosts();
    await this._cleanupOrphanedBrowserProcesses().catch(() => {});
    logger.info('[HostManager] Startup reconciliation completed.');
  }

  /**
   * Adopt live hosts after the Node process restarts in development or after a
   * recoverable backend restart.  Browser processes survive that restart, so
   * treating the in-memory map as the source of truth would otherwise spawn a
   * second Chromium process and consume another license concurrency slot.
   */
  private async _rehydratePersistedHosts(): Promise<void> {
    if (process.platform !== 'linux' || !this.db) return;

    let rows: RuntimeHostDatabaseRow[];
    try {
      rows = (await this.db('runtime_hosts')
        .whereIn('status', ['ready', 'starting', 'draining'])
        .orderBy('last_seen_at', 'desc')) as RuntimeHostDatabaseRow[];
    } catch (err: unknown) {
      logger.warn(`[HostManager] Failed to read persisted hosts: ${getErrorMessage(err)}`);

      return;
    }

    const adoptedCdpPorts = new Set();
    const adoptedProfileIds = new Set();
    const adoptedUserDataDirs = new Set();
    for (const row of rows) {
      const cdpPort = Number(persistedHostValue(row, 'cdpPort', 'cdp_port'));
      const display = Number(persistedHostValue(row, 'display', 'display'));
      const profileId = String(persistedHostValue(row, 'profileId', 'profile_id') || '');
      const userDataDir = String(persistedHostValue(row, 'userDataDir', 'user_data_dir') || '');
      const hostFamilyKey = persistedHostValue(row, 'hostFamilyKey', 'host_family_key');
      const processId = Number(persistedHostValue(row, 'processId', 'process_id'));
      const displaySlotCapacity = Number(persistedHostValue(row, 'displaySlotCapacity', 'display_slot_capacity'));
      const displaySlotColumns = Number(persistedHostValue(row, 'displaySlotColumns', 'display_slot_columns'));
      const displaySlotWidth = Number(persistedHostValue(row, 'displaySlotWidth', 'display_slot_width'));
      const displaySlotHeight = Number(persistedHostValue(row, 'displaySlotHeight', 'display_slot_height'));
      const browserVersion = persistedHostValue(row, 'browserVersion', 'browser_version');
      const createdAt = persistedHostValue(row, 'createdAt', 'created_at');
      const persistedStatus = persistedHostValue(row, 'status', 'status');

      const displayStrategy = normalizeNativeDisplayStrategy(
        persistedHostValue(row, 'displayStrategy', 'display_strategy'),
      );

      if (!Number.isFinite(cdpPort) || !Number.isFinite(display)) continue;

      // A backend restart can leave multiple historical DB rows for the same
      // Chromium process or profile storage directory. Only the most recently
      // seen row owns that endpoint and profile userDataDir.
      if (
        adoptedCdpPorts.has(cdpPort) ||
        (profileId && adoptedProfileIds.has(profileId)) ||
        (userDataDir && adoptedUserDataDirs.has(userDataDir))
      ) {
        await this._updateHostStatus(row.id, 'stopped');
        continue;
      }

      let version: JsonRecord | null = null;
      try {
        const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        version = (await response.json()) as JsonRecord;
      } catch {
        await this._updateHostStatus(row.id, 'stopped');
        continue;
      }

      const adoptedBrowser: ManagedProcess | null =
        processId > 0 ? { pid: processId, exitCode: null, signalCode: null } : null;
      let adoptedXvfb: ManagedProcess | null = null;
      try {
        const lockPid = Number((await fs.readFile(`/tmp/.X${display}-lock`, 'utf8')).trim());
        if (Number.isFinite(lockPid) && lockPid > 0) adoptedXvfb = { pid: lockPid, exitCode: null, signalCode: null };
      } catch {
        // The persisted display server may no longer exist after a restart.
      }

      const host: RuntimeHost = {
        cdpPort,
        display,
        displayStrategy,
        profileId,
        userDataDir,
        _recovered: true,
        activeContextCount: 0,
        botzvnToken: null,
        browser: adoptedBrowser,
        browserVersion:
          typeof version?.Browser === 'string'
            ? version.Browser
            : typeof browserVersion === 'string'
              ? browserVersion
              : null,
        contextViewers: new Map(),
        createdAt: typeof createdAt === 'string' ? createdAt : new Date().toISOString(),
        displayClaim: null,
        displayConfigPath: null,
        displayPidFile: null,
        displayServerKind: displayStrategy === 'virtual_monitors' ? 'Xorg-dummy' : 'Xvfb',
        displaySlots:
          displaySlotCapacity > 0
            ? createDisplaySlotState({
                capacity: displaySlotCapacity,
                columns: displaySlotColumns,
                slotHeight: displaySlotHeight,
                slotWidth: displaySlotWidth,
                strategy: displayStrategy,
              })
            : null,
        hostFamilyKey: typeof hostFamilyKey === 'string' ? hostFamilyKey : 'botzvn:desktop',
        id: row.id,
        lastSeenAt: new Date().toISOString(),
        launchEntitlement: null,
        pid: processId || null,
        runtimeDisplay: restoreRuntimeDisplayFromPersistedHost(row),
        status: persistedStatus === 'draining' ? 'draining' : 'ready',
        xvfb: adoptedXvfb,
        _profile: { id: profileId, userDataDir },
        launchContext: { mode: 'recovered' },
      };

      this.hosts.set(host.id, host);
      adoptedCdpPorts.add(cdpPort);
      if (profileId) adoptedProfileIds.add(profileId);
      if (userDataDir) adoptedUserDataDirs.add(userDataDir);
      this.displayAllocator.reserve(display);
      this.cdpAllocator.reserve(cdpPort);
      await this._updateHostStatus(host.id, host.status);
      logger.info(`[HostManager] Recovered live host=${host.id} cdpPort=${cdpPort}`);
    }
  }

  private _buildHostFamilyKey(profile: RuntimeProfile): string {
    const os = String(profile?.os || 'linux').toLowerCase();
    const mobile = os.includes('android') || os.includes('ios') ? 'mobile' : 'desktop';
    const displayStrategy = normalizeNativeDisplayStrategy(profile?.nativeDisplayStrategy);
    return `botzvn:${mobile}:${displayStrategy}`;
  }

  private async _startBrowser(host: RuntimeHost): Promise<void> {
    const profile = host._profile;
    let rawConfig = await this._resolveBotzvnConfig(host);
    const parsedConfig = JSON.parse(rawConfig) as JsonRecord;
    const profileDisplay = resolveRuntimeDisplay(profile);
    const runtimeDisplay = host.runtimeDisplay || profileDisplay;
    if (profileDisplay.enabled) {
      applyRuntimeDisplayConfig(profile, parsedConfig, profileDisplay);
      rawConfig = JSON.stringify(parsedConfig);
    }

    const resolvedEntitlement = this._resolveTokenHook
      ? await this._resolveTokenHook(profile, host.launchContext)
      : { token: config.apiKey, source: 'default_guest', refreshable: false };

    const entitlement = recordValue(resolvedEntitlement) || {
      refreshable: Boolean(this._refreshTokenHook),
      source: 'legacy',
      token: resolvedEntitlement,
    };

    const token = typeof entitlement.token === 'string' ? entitlement.token.trim() : '';
    if (!token) throw new AppError('BOTZVN_TOKEN is required.', 400, 'TOKEN_MISSING');

    const delegatedAuth = extractDelegatedLaunchAuth(entitlement.delegatedAuth);
    host.botzvnToken = token;

    host.launchEntitlement = {
      ...(delegatedAuth ? { delegatedAuth } : {}),
      refreshable: entitlement.refreshable === true && !delegatedAuth,
      source: typeof entitlement.source === 'string' ? entitlement.source : 'unknown',
    };

    logger.info(
      `[HostManager] Launch entitlement resolved host=${host.id} source=${host.launchEntitlement.source} delegated=${Boolean(delegatedAuth)} refreshable=${host.launchEntitlement.refreshable}`,
    );

    const logPath = path.join(config.logsDir, `${profile.id}.botzvn.log`);
    host.browserLogPath = logPath;

    const extensionsToLoad = await this._resolveExtensions(profile);

    const args = buildBrowserLaunchArgs({
      extensionsToLoad,
      profile,
      runtimeDisplay,
      cdpPort: host.cdpPort,
      noStartupWindow: true,
    });

    const { buildRuntimeConfig } = await import('./profile-runtime-manager.js').catch(() => ({
      buildRuntimeConfig: async () => ({}),
    }));

    const runtimeConfig = buildRuntimeConfig ? await buildRuntimeConfig(profile, token).catch(() => ({})) : {};

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      BOTZVN_CONFIG: rawConfig,
      BOTZVN_RUNTIME_CONFIG: JSON.stringify(runtimeConfig),
      BOTZVN_TOKEN: token,
      DISPLAY: `:${host.display}`,
      ...getBrowserPerformanceEnv(profile.resourceSavingMode),
      TZ:
        typeof recordValue(parsedConfig.timezone)?.value === 'string'
          ? String(recordValue(parsedConfig.timezone)?.value)
          : config.tz,
    };

    applyDelegatedAuthEnv(childEnv, host.launchEntitlement?.delegatedAuth);

    host.browser = await spawnLogged(config.botzvnPath, args, {
      env: childEnv,
      logPath,
    });

    const browser = host.browser;
    if (!browser) throw new AppError('Browser process was not created', 500, 'BROWSER_PROCESS_MISSING');

    host.pid = browser.pid ?? null;
  }

  private async _startBrowserWithAuthRetry(host: RuntimeHost): Promise<void> {
    await this._startBrowser(host);
    try {
      await this._waitForBrowserReady(host);
    } catch (err: unknown) {
      if (
        !shouldRefreshLaunchEntitlement(
          { code: getErrorCode(err) },
          {
            hasRefreshHook: Boolean(this._refreshTokenHook),
            refreshable: host.launchEntitlement?.refreshable === true,
          },
        )
      )
        throw err;

      const failedToken = host.botzvnToken;
      await stopProcessTree(asChildProcess(host.browser), 'botzvn', 5000);
      host.browser = null;

      const refreshTokenHook = this._refreshTokenHook;
      if (!refreshTokenHook) throw err;

      const refreshedToken = await refreshTokenHook(
        host._profile,
        failedToken,
        host.launchContext,
        host.launchEntitlement,
      );

      if (!refreshedToken) throw err;

      await this._cleanProfileLocks(host._profile.userDataDir);
      await this._startBrowser(host);
      await this._waitForBrowserReady(host);
    }
  }

  private async _waitForBrowserReady(host: RuntimeHost): Promise<void> {
    const timeoutMs = config.browserCdpTimeoutMs;
    const startedAt = Date.now();

    while (Date.now() - startedAt < timeoutMs) {
      if (host.browser?.exitCode !== null || host.browser?.signalCode) {
        const { exitCode, signalCode } = host.browser || {};

        throw createBrowserEarlyExitError({
          ...(exitCode !== undefined ? { exitCode } : {}),
          ...(signalCode !== undefined ? { signalCode } : {}),
          ...(host.browserLogPath ? { logPath: host.browserLogPath } : {}),
        });
      }

      try {
        const response = await fetch(`http://127.0.0.1:${host.cdpPort}/json/version`);
        if (response.ok) {
          await response.json();

          return;
        }
      } catch {
        // CDP is not ready yet; continue polling until the configured timeout.
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new AppError(`BotZVN CDP startup timed out at 127.0.0.1:${host.cdpPort}`, 504, 'ERR_0X20_98');
  }

  private async _stopHostProcess(host: RuntimeHost): Promise<void> {
    await this._stopAllContextViewers(host).catch(() => {});
    await this._cleanupOrphanedVncProcesses(host.display).catch(() => {});
    if (host.browser && host.browser.exitCode === null && !host.browser.signalCode) {
      try {
        const wsUrl = await getBrowserWebSocketUrl(host.cdpPort);
        await callCDP(wsUrl, 'Browser.close');
        await waitForProcessExit(asChildProcess(host.browser), 5000);
      } catch (error) {
        logger.warn(
          `[HostManager] Graceful browser close failed for host=${host.id}; falling back to process termination:`,
          error,
        );
      }
    }
    await stopProcessTree(asChildProcess(host.browser), 'botzvn', 5000);
    if (!host.xvfb && Number.isFinite(host.display)) {
      try {
        const lockPid = Number((await fs.readFile(`/tmp/.X${host.display}-lock`, 'utf8')).trim());
        if (Number.isFinite(lockPid) && lockPid > 0) {
          host.xvfb = { pid: lockPid, exitCode: null, signalCode: null };
        }
      } catch {
        // Ignore missing lock file.
      }
    }
    await stopProcessTree(asChildProcess(host.xvfb), host.displayServerKind || 'X11 display server', 3000);
    if (Number.isFinite(host.display)) {
      await fs.rm(`/tmp/.X${host.display}-lock`, { force: true }).catch(() => {});
      await fs.rm(`/tmp/.X11-unix/X${host.display}`, { force: true }).catch(() => {});
    }
    if (host.displayConfigPath) await fs.rm(host.displayConfigPath, { force: true }).catch(() => {});
    if (host.displayPidFile) await fs.rm(host.displayPidFile, { force: true }).catch(() => {});
  }

  private async _cleanupOrphanedBrowserProcesses({
    profileId = null,
    userDataDir = null,
  }: { profileId?: string | null; userDataDir?: string | null } = {}): Promise<void> {
    if (process.platform !== 'linux') return;

    let entries;
    try {
      entries = await fs.readdir('/proc', { withFileTypes: true });
    } catch {
      return;
    }

    const trackedPids = new Set<number>();
    const trackedCdpPorts = new Set<number>();
    const trackedDisplays = new Set<number>();
    const trackedProfileIds = new Set<string>();
    const trackedUserDataDirs = new Set<string>();
    for (const host of this.hosts.values()) {
      if (Number.isFinite(Number(host.pid)) && Number(host.pid) > 0) trackedPids.add(Number(host.pid));
      const browserPid = host.browser?.pid;
      if (browserPid !== undefined && Number.isFinite(Number(browserPid)) && Number(browserPid) > 0)
        trackedPids.add(Number(browserPid));
      if (Number.isFinite(Number(host.cdpPort)) && Number(host.cdpPort) > 0) trackedCdpPorts.add(Number(host.cdpPort));
      if (Number.isFinite(Number(host.display))) trackedDisplays.add(Number(host.display));
    }

    const externalResources = this._externalProcessTracker?.() || null;
    if (externalResources) {
      for (const pid of externalResources.pids || []) {
        if (Number.isFinite(Number(pid)) && Number(pid) > 0) trackedPids.add(Number(pid));
      }
      for (const port of externalResources.cdpPorts || []) {
        if (Number.isFinite(Number(port)) && Number(port) > 0) trackedCdpPorts.add(Number(port));
      }
      for (const display of externalResources.displays || []) {
        if (Number.isFinite(Number(display))) trackedDisplays.add(Number(display));
      }
      for (const externalProfileId of externalResources.profileIds || []) {
        if (externalProfileId) trackedProfileIds.add(String(externalProfileId));
      }
      for (const externalUserDataDir of externalResources.userDataDirs || []) {
        if (externalUserDataDir) trackedUserDataDirs.add(String(externalUserDataDir));
      }
    }

    const extractArgValue = (args: string[], prefix: string): string | null => {
      const match = args.find((arg) => arg.startsWith(prefix));
      return match ? match.slice(prefix.length) : null;
    };

    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d+$/u.test(entry.name)) continue;
      const pid = Number(entry.name);
      if (trackedPids.has(pid)) continue;
      try {
        const rawCmdline = await fs.readFile(`/proc/${pid}/cmdline`, 'utf8');
        const args = rawCmdline.split('\0').filter(Boolean);
        if (!args.length) continue;
        const executable = args[0];
        if (!executable) continue;
        const isBotzvnBinary =
          executable === config.botzvnPath || executable.endsWith('/botzvn') || executable === 'botzvn';
        if (!isBotzvnBinary) continue;
        if (args.some((arg) => arg.startsWith('--type='))) continue;

        const argProfileId = extractArgValue(args, '--botzvn-profile-id=');
        const argUserDataDir = extractArgValue(args, '--user-data-dir=');
        const argCdpPortRaw = extractArgValue(args, '--remote-debugging-port=');
        const argCdpPort = argCdpPortRaw ? Number(argCdpPortRaw) : null;

        if (!argProfileId && !argUserDataDir) continue;
        if (argCdpPort !== null && Number.isFinite(argCdpPort) && trackedCdpPorts.has(argCdpPort)) continue;
        if (argProfileId && trackedProfileIds.has(argProfileId)) continue;
        if (argUserDataDir && trackedUserDataDirs.has(argUserDataDir)) continue;

        if (profileId || userDataDir) {
          const matchesProfile = Boolean(profileId && argProfileId === profileId);
          const matchesDir = Boolean(userDataDir && argUserDataDir === userDataDir);
          if (!matchesProfile && !matchesDir) continue;
        }

        let orphanDisplay = null;
        try {
          const rawEnviron = await fs.readFile(`/proc/${pid}/environ`, 'utf8');
          const displayEntry = rawEnviron.split('\0').find((item) => item.startsWith('DISPLAY=:'));
          if (displayEntry) {
            const parsedDisplay = Number(displayEntry.slice('DISPLAY=:'.length).split('.')[0]);
            if (Number.isFinite(parsedDisplay)) orphanDisplay = parsedDisplay;
          }
        } catch {
          // Ignore unreadable environ.
        }

        logger.warn(
          `[HostManager] Reaping orphaned browser process pid=${pid} profile=${argProfileId || 'unknown'} cdpPort=${argCdpPort ?? 'unknown'} display=${orphanDisplay ?? 'unknown'}`,
        );

        await stopProcessTree({ pid, exitCode: null, signalCode: null } as ChildProcess, 'orphaned-botzvn', 5000);
        if (argCdpPort !== null && Number.isFinite(argCdpPort) && argCdpPort > 0 && !trackedCdpPorts.has(argCdpPort)) {
          this.cdpAllocator.release(argCdpPort);
        }

        if (orphanDisplay !== null && Number.isFinite(orphanDisplay) && !trackedDisplays.has(orphanDisplay)) {
          await this._cleanupOrphanedVncProcesses(orphanDisplay).catch(() => {});
          let lockPid = null;
          try {
            lockPid = Number((await fs.readFile(`/tmp/.X${orphanDisplay}-lock`, 'utf8')).trim()) || null;
          } catch {
            // Ignore missing lock file.
          }
          if (typeof lockPid === 'number' && Number.isFinite(lockPid) && lockPid > 0) {
            await stopProcessTree(
              { pid: lockPid, exitCode: null, signalCode: null } as ChildProcess,
              'orphaned-display-server',
              3000,
            );
          }
          await fs.rm(`/tmp/.X${orphanDisplay}-lock`, { force: true }).catch(() => {});
          await fs.rm(`/tmp/.X11-unix/X${orphanDisplay}`, { force: true }).catch(() => {});
          this.displayAllocator.release(orphanDisplay);
        }
      } catch {
        // Process already exited during scan.
      }
    }
  }

  private async _cleanupOrphanedVncProcesses(targetDisplay: number | null = null): Promise<void> {
    if (process.platform !== 'linux') return;

    let entries;
    try {
      entries = await fs.readdir('/proc', { withFileTypes: true });
    } catch {
      return;
    }

    const trackedPids = new Set<number>();
    const trackedDisplays = new Set<number>();
    for (const host of this.hosts.values()) {
      for (const viewer of host.contextViewers?.values() || []) {
        if (viewer?.x11vnc?.pid) trackedPids.add(Number(viewer.x11vnc.pid));
      }
    }
    const externalResources = this._externalProcessTracker?.() || null;
    if (externalResources) {
      for (const vncPid of externalResources.vncPids || []) {
        if (Number.isFinite(Number(vncPid)) && Number(vncPid) > 0) trackedPids.add(Number(vncPid));
      }
      for (const display of externalResources.displays || []) {
        if (Number.isFinite(Number(display))) trackedDisplays.add(Number(display));
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d+$/u.test(entry.name)) continue;
      const pid = Number(entry.name);
      if (trackedPids.has(pid)) continue;
      try {
        const rawCmdline = await fs.readFile(`/proc/${pid}/cmdline`, 'utf8');
        const args = rawCmdline.split('\0').filter(Boolean);
        if (!args.length || !args[0]?.endsWith('x11vnc')) continue;
        const displayIdx = args.indexOf('-display');
        const displayArg = displayIdx >= 0 ? args[displayIdx + 1] : null;
        if (targetDisplay !== null) {
          if (displayArg !== `:${targetDisplay}`) continue;
        } else if (displayArg && displayArg.startsWith(':')) {
          const parsedDisplay = Number(displayArg.slice(1).split('.')[0]);
          if (Number.isFinite(parsedDisplay) && trackedDisplays.has(parsedDisplay)) continue;
        }
        const portIdx = args.indexOf('-rfbport');
        const rfbPort = portIdx >= 0 ? Number(args[portIdx + 1]) : null;
        await stopProcessTree({ pid, exitCode: null, signalCode: null } as ChildProcess, 'x11vnc', 2000);
        if (typeof rfbPort === 'number' && Number.isFinite(rfbPort) && rfbPort > 0) {
          this.vncAllocator.release(rfbPort);
        }
      } catch {
        // Process already exited during scan.
      }
    }
  }

  private async _stopAllContextViewers(host: RuntimeHost): Promise<void> {
    for (const contextId of [...(host.contextViewers?.keys() || [])]) {
      await this.stopContextViewer(contextId);
    }
  }

  private async _startDisplayServer(host: RuntimeHost): Promise<void> {
    const fallback = host.runtimeDisplay?.physical || resolveRuntimeDisplay(host._profile).physical;
    const width = host.displaySlots?.framebufferWidth || fallback.width;
    const height = host.displaySlots?.framebufferHeight || fallback.height;
    // Chromium's X11Window::AdjustSizeForDisplay shrinks a window by 1px in both
    // dimensions whenever requested_size_in_pixels == display.GetSizeInPixel().
    // Adding 1px to the Xvfb screen height when a single slot fills the framebuffer
    // keeps the X11 display size distinct from the slot window size so the window
    // retains its exact width (e.g. 1440px instead of 1439px).
    const virtualMonitors = host.displayStrategy === 'virtual_monitors';
    const logPath = path.join(config.logsDir, `${host._profile.id}.${virtualMonitors ? 'xorg' : 'xvfb'}.log`);
    const lockPath = `/tmp/.X${host.display}-lock`;
    const socketPath = `/tmp/.X11-unix/X${host.display}`;
    let lockPid = null;

    const xvfbHeight =
      !host.displaySlots || (width === host.displaySlots.slotWidth && height === host.displaySlots.slotHeight)
        ? height + 1
        : height;

    try {
      lockPid = Number((await fs.readFile(lockPath, 'utf8')).trim()) || null;
    } catch {
      // A stale display lock is safe to replace after the process check below.
    }

    let displayProcessAlive = false;
    if (lockPid) {
      try {
        process.kill(lockPid, 0);
        const commandLine = await fs.readFile(`/proc/${lockPid}/cmdline`, 'utf8');
        displayProcessAlive =
          (commandLine.includes('Xvfb') || commandLine.includes('Xorg')) && commandLine.includes(`:${host.display}`);
      } catch {
        // A missing process means the display lock is not active.
      }
    }

    if (displayProcessAlive) {
      throw new AppError(`Display :${host.display} is already in use by process ${lockPid}`, 500, 'DISPLAY_IN_USE');
    }

    await fs.rm(lockPath, { force: true });
    await fs.rm(socketPath, { force: true });

    if (virtualMonitors) {
      const displaySlots = host.displaySlots;
      if (!displaySlots) throw new AppError('Runtime host display slots are unavailable', 500, 'DISPLAY_SLOTS_MISSING');

      assertVirtualMonitorCapacity(displaySlots.capacity);
      host.displayConfigPath = `/tmp/botzvn-xorg-${host.id}.conf`;

      await fs.writeFile(
        host.displayConfigPath,
        buildXorgDummyConfig({
          framebufferHeight: height,
          framebufferWidth: width,
        }),
        'utf8',
      );

      host.displayServerKind = 'Xorg-dummy';
      // Xorg dummy may deadlock while opening its protocol socket when it is a
      // descendant of the long-running backend. The entrypoint-owned broker is
      // deliberately a sibling process and returns the real Xorg PID.
      host.xvfb = await this._launchXorgWithSupervisor(host, `/tmp/botzvn-xorg-${host.id}.log`);
    } else {
      host.displayServerKind = 'Xvfb';

      host.xvfb = await spawnLogged(
        'Xvfb',
        [`:${host.display}`, '-screen', '0', `${width}x${xvfbHeight}x24`, '-nolisten', 'tcp', '-ac', '-maxclients', '2048'],
        { env: process.env, logPath },
      );
    }

    await this._waitForDisplay(host);
    if (host.xvfb.exitCode !== null) {
      throw new AppError(
        `${host.displayServerKind} failed on :${host.display} (exit code ${host.xvfb.exitCode})`,
        500,
        'DISPLAY_SERVER_CRASHED',
      );
    }

    if (virtualMonitors) await this._configureVirtualMonitors(host);

    if (!virtualMonitors) {
      await new Promise<void>((resolve) => {
        execFile(
          'timeout',
          ['2s', 'setxkbmap', '-display', `:${host.display}`, '-layout', 'us'],
          { env: process.env },
          () => resolve(),
        );
      });

      execFile('timeout', ['2s', 'xset', '-display', `:${host.display}`, 'r', 'off'], { env: process.env }, () => {});
    }
  }

  private async _launchXorgWithSupervisor(host: RuntimeHost, xorgLogPath: string): Promise<ManagedProcess> {
    const launcherPath = process.env.BOTZVN_DISPLAY_LAUNCHER_PATH || '/app/display-server-launcher';
    const responsePath = `/tmp/botzvn-xorg-${host.id}-${randomUUID()}.response`;
    if (!(await pathExists(launcherPath))) {
      throw new AppError(
        'Native Virtual Monitors requires the display-server-launcher binary; rebuild the runtime image',
        503,
        'VIRTUAL_MONITOR_LAUNCHER_UNAVAILABLE',
      );
    }

    await fs.rm(responsePath, { force: true });
    try {
      const displayConfigPath = host.displayConfigPath;
      if (!displayConfigPath)
        throw new AppError('Virtual monitor display configuration is unavailable', 500, 'DISPLAY_CONFIG_MISSING');

      await execFileAsync(
        'start-stop-daemon',
        [
          '--start',
          '--background',
          '--exec',
          launcherPath,
          '--',
          String(host.display),
          displayConfigPath,
          xorgLogPath,
          responsePath,
        ],
        {
          env: process.env,
          timeout: 5000,
        },
      );
    } catch (error) {
      throw new AppError(
        'Could not start the Native Virtual Monitors display supervisor',
        503,
        'VIRTUAL_MONITOR_LAUNCHER_UNAVAILABLE',
        { cause: error },
      );
    }
    const deadline = Date.now() + 5_000;
    try {
      while (Date.now() < deadline) {
        try {
          const response = (await fs.readFile(responsePath, 'utf8')).trim();
          if (response.startsWith('ERROR:')) {
            throw new AppError(
              `Virtual monitor display supervisor failed: ${response.slice(6)}`,
              500,
              'VIRTUAL_MONITOR_LAUNCHER_FAILED',
            );
          }

          const pid = Number(response);
          if (!Number.isInteger(pid) || pid <= 1) {
            throw new AppError(
              'Virtual monitor display supervisor returned an invalid PID',
              500,
              'VIRTUAL_MONITOR_LAUNCHER_INVALID_RESPONSE',
            );
          }

          return { pid, exitCode: null, signalCode: null };
        } catch (error) {
          if (error instanceof AppError) throw error;

          if (getErrorCode(error) !== 'ENOENT') throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      throw new AppError(
        'Native Virtual Monitors display supervisor did not respond',
        503,
        'VIRTUAL_MONITOR_LAUNCHER_UNAVAILABLE',
      );
    } finally {
      await fs.rm(responsePath, { force: true }).catch(() => {});
    }
  }

  private async _waitForDisplay(host: RuntimeHost): Promise<void> {
    let stableChecks = 0;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (host.xvfb?.exitCode !== null) break;
      let socketReady = false;
      try {
        await fs.access(`/tmp/.X11-unix/X${host.display}`);
        socketReady = true;
      } catch {
        // A missing display lock means the display is available.
      }
      stableChecks = socketReady && (await this._isDisplayInUse(host.display)) ? stableChecks + 1 : 0;
      if (stableChecks >= 3) return;

      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new AppError(
      `${host.displayServerKind} did not become ready on :${host.display}`,
      504,
      'DISPLAY_SERVER_START_TIMEOUT',
    );
  }

  private async _configureVirtualMonitors(host: RuntimeHost): Promise<void> {
    const displaySlots = host.displaySlots;
    if (!displaySlots) throw new AppError('Runtime host display slots are unavailable', 500, 'DISPLAY_SLOTS_MISSING');

    const result = await configureVirtualMonitorLayout({ display: host.display, state: displaySlots });
    host.randrMonitors = result.monitors;
  }

  private async _allocateDisplay(): Promise<{ claim: NonNullable<RuntimeHost['displayClaim']>; display: number }> {
    for (let display = config.displayBase; display <= config.displayMax; display++) {
      if (this.displayAllocator.used.has(display)) continue;
      if (await this._isDisplayInUse(display)) {
        this.displayAllocator.reserve(display);
        continue;
      }

      const claim = await displayClaimRegistry.acquire(display, {
        isDisplayInUse: () => this._isDisplayInUse(display),
      });

      if (!claim) continue;
      if (await this._isDisplayInUse(display)) {
        await displayClaimRegistry.release(claim);
        this.displayAllocator.reserve(display);
        continue;
      }
      this.displayAllocator.reserve(display);

      return { display, claim };
    }
    throw new Error(`No free display in range ${config.displayBase}-${config.displayMax}`);
  }

  private async _isDisplayInUse(display: number): Promise<boolean> {
    if (process.platform !== 'linux') return false;

    const lockPath = `/tmp/.X${display}-lock`;
    const socketPath = `/tmp/.X11-unix/X${display}`;
    let lockPid = null;
    try {
      lockPid = Number((await fs.readFile(lockPath, 'utf8')).trim()) || null;
    } catch {
      // The display process may exit while its command line is inspected.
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
        // The display process may exit while its command line is inspected.
      }
      if (cmdline) return (cmdline.includes('Xvfb') || cmdline.includes('Xorg')) && cmdline.includes(`:${display}`);

      return true;
    } catch {
      return false;
    }
  }

  private async _cleanProfileLocks(userDataDir: string): Promise<void> {
    await ensureDir(userDataDir);
    for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
      await fs.rm(path.join(userDataDir, name), { force: true, recursive: true });
    }
  }

  private async _resolveBotzvnConfig(host: RuntimeHost): Promise<string> {
    const { stripChromiumManagedFingerprintFields } = await import('../modules/profiles/profiles.service.js');
    const profile = host._profile;

    const proxy = (() => {
      const proxy = profile?.proxy && typeof profile.proxy === 'object' ? profile.proxy : null;
      const host2 = String(proxy?.host || profile?.proxyHost || profile?.proxy_host || '').trim();
      const port = Number(proxy?.port || profile?.proxyPort || profile?.proxy_port || 0);
      if (!host2 || !Number.isFinite(port) || port <= 0) return null;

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

      return `${scheme}://${auth}${host2}:${port}`;
    })();

    if (profile.botzvnConfigPath && (await pathExists(profile.botzvnConfigPath))) {
      const rawConfig = await fs.readFile(profile.botzvnConfigPath, 'utf8');
      const parsedConfig = JSON.parse(rawConfig) as JsonRecord;
      if (proxy) parsedConfig.proxy = proxy;
      return JSON.stringify(parsedConfig);
    }

    if (profile.fingerprint && Object.keys(profile.fingerprint).length > 0) {
      const cfg = stripChromiumManagedFingerprintFields(profile.fingerprint);
      if (proxy) cfg.proxy = proxy;
      return JSON.stringify(cfg);
    }

    throw new AppError('Profile does not have a BotZVN fingerprint config', 400, 'FINGERPRINT_MISSING');
  }

  private async _resolveExtensions(profile: RuntimeProfile): Promise<string[]> {
    const extensionsToLoad: string[] = [];
    try {
      const { databaseManager } = await import('../database.js');
      if (!databaseManager.db) return extensionsToLoad;

      const rows = (await databaseManager
        .db('profile_extensions as pe')
        .join('extensions as e', 'e.id', 'pe.extension_id')
        .where('pe.profile_id', profile.id)
        .where('e.is_active', 1)
        .select('e.id', 'e.extension_path')) as Array<{ extensionPath?: string }>;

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
          continue;
        }

        const findManifestDir = async (dir: string): Promise<string | null> => {
          try {
            const files = await fs.readdir(dir, { withFileTypes: true });
            if (files.some((f) => f.isFile() && f.name === 'manifest.json')) return dir;

            for (const file of files) {
              if (file.isDirectory()) {
                const found = await findManifestDir(path.join(dir, file.name));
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
          await fs.mkdir(unpackedDir, { recursive: true });
          new AdmZip(zipBuffer).extractAllTo(unpackedDir, true);
          manifestDir = await findManifestDir(unpackedDir);
        }
        if (manifestDir) extensionsToLoad.push(manifestDir);
      }
    } catch {
      // Extensions are optional; a missing database or archive leaves the launch unchanged.
    }
    return extensionsToLoad;
  }

  private async _persistHost(host: RuntimeHost): Promise<void> {
    const db = this.db;
    if (!db) return;

    try {
      await db('runtime_hosts')
        .insert({
          active_context_count: 0,
          cdp_port: host.cdpPort,
          created_at: host.createdAt,
          display: host.display,
          display_slot_capacity: host.displaySlots?.capacity || null,
          display_slot_columns: host.displaySlots?.columns || null,
          display_slot_height: host.displaySlots?.slotHeight || null,
          display_slot_width: host.displaySlots?.slotWidth || null,
          display_strategy: host.displayStrategy || 'isolated_slots',
          host_family_key: host.hostFamilyKey,
          id: host.id,
          last_seen_at: host.lastSeenAt,
          launch_origin: host.launchOrigin ?? resolveLaunchOrigin(host.launchContext),
          process_id: host.pid,
          profile_id: host.profileId,
          status: host.status,
          user_data_dir: host.userDataDir,
        })
        .onConflict('id')
        .merge();
    } catch (err: unknown) {
      logger.warn('[HostManager] Failed to persist host:', getErrorMessage(err));
    }
  }

  private async _updateHostStatus(hostId: string, status: RuntimeHost['status']): Promise<void> {
    const db = this.db;
    if (!db) return;

    try {
      await db('runtime_hosts').where({ id: hostId }).update({
        status,
        last_seen_at: new Date().toISOString(),
      });
    } catch (err: unknown) {
      logger.warn('[HostManager] Failed to update host status:', getErrorMessage(err));
    }
  }
}
