/**
 * RuntimeHostScheduler — Phase 6 pool optimization.
 *
 * Responsibilities:
 *   1. Admission control: find the best ready host for a given profile/family,
 *      or start a new one when none is available.
 *   2. RSS guard: a host whose process RSS exceeds maxRssPerHostBytes is treated
 *      as saturated even if its context count is below the ceiling.
 *   3. Spillover drain: hosts that become saturated are marked for draining and
 *      stopped automatically once their last context is disposed.
 *   4. Prewarm: keep idle hosts ready per profile and host-family.
 *   5. Metrics: exposes a snapshot() for observability.
 *
 * Usage:
 *   const scheduler = new RuntimeHostScheduler({ hostManager, contextManager, leaseManager });
 *   // On every context creation request:
 *   const host = await scheduler.acquireHost(profile, launchContext);
 *   // On every context disposal:
 *   scheduler.onContextDisposed(context);
 *   // To prewarm idle hosts (call on startup or after each host stop):
 *   await scheduler.maintainPrewarm(profile);
 */

import { readFileSync } from "node:fs";

import { config } from '../config.js';
import { AppError } from '../errors.js';
import { logger as getLogger } from '../utils/logger.js';
import { normalizeNativeDisplayStrategy } from './runtime-native-display.js';

import type { ProfileData } from '../modules/profiles/profiles.interface.js';
import type { RuntimeProfile } from './runtime-host-manager.interface.js';

const logger = getLogger('pool');

type LaunchContext = Record<string, unknown>;

interface RuntimeHost {
  _pid?: number;
  browserPid?: number;
  displaySlots?: { capacity?: number } | null;
  hostFamilyKey?: string;
  id: string;
  profileId?: string;
  status?: string;
}

interface RuntimeHostManager {
  get?: (hostId: string) => RuntimeHost | undefined | null;
  getByProfile?: (profileId: string) => RuntimeHost | undefined | null;
  list?: () => RuntimeHost[];
  startHost: (options: { launchContext?: LaunchContext; profile: RuntimeProfile }) => Promise<{ id: string }>;
  stopHost?: (hostId: string, reason?: string) => Promise<unknown>;
}

type RuntimeContextManager = object;

interface RuntimeLeaseManager {
  getCount: (hostId: string) => number;
  hasCapacity: (hostId: string, maxLimit?: number) => boolean;
}

interface SchedulerDependencies {
  contextManager: RuntimeContextManager;
  hostManager: RuntimeHostManager;
  leaseManager: RuntimeLeaseManager;
}

interface SnapshotBucket {
  draining: number;
  ready: number;
  saturated: number;
  totalContexts: number;
}


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


function requireProfileId(profile: ProfileData): string {
  if (typeof profile.id !== "string" || profile.id.length === 0) throw new Error("Profile id is required");
  return profile.id;
}


export class RuntimeHostScheduler {
  /**
   * @param {object} deps
   * @param {import('./runtime-host-manager.js').RuntimeHostManager} deps.hostManager
   * @param {import('./runtime-context-manager.js').RuntimeContextManager} deps.contextManager
   * @param {import('./runtime-lease-manager.js').RuntimeLeaseManager} deps.leaseManager
   */
  private readonly _acquireInFlight: Map<string, Promise<RuntimeHost>>;
  private readonly _hostManager: RuntimeHostManager;
  private readonly _leaseManager: RuntimeLeaseManager;
  private readonly _prewarmInFlight: Map<string, Promise<RuntimeHost>>;
  private readonly _saturatedHosts: Set<string>;

  constructor({ hostManager, leaseManager }: SchedulerDependencies) {
    this._hostManager = hostManager;
    this._leaseManager = leaseManager;

    // Set of host IDs that have been marked saturated — they should not receive
    // new contexts and will be stopped once all their contexts are disposed.
    /** @type {Set<string>} */
    this._saturatedHosts = new Set();

    // Prewarm: tracks in-progress host-start promises per profile/family so we
    // don't spin up duplicate idle hosts concurrently.
    /** @type {Map<string, Promise<object>>} */
    this._prewarmInFlight = new Map();

    // Acquire: tracks in-flight host acquisition per profile/family so concurrent
    // callers never spawn two Chromium processes on the same userDataDir.
    /** @type {Map<string, Promise<object>>} */
    this._acquireInFlight = new Map();
  }

  // ─── Public API ─────────────────────────────────────────────────────────────

  /**
   * Acquire (or create) the best host for the given profile.
   *
   * Algorithm:
   *   1. Collect all ready hosts matching the profile's family key.
   *   2. Filter out saturated hosts.
   *   3. Sort by activeContextCount ascending (least loaded first).
   *   4. Pick the first host that passes the RSS guard.
   *   5. If none available, start a fresh host and wait for it to become ready.
   *
   * @param {object} profile
   * @returns {Promise<object>} RuntimeHost
   */
  async acquireHost(profile: ProfileData, launchContext: LaunchContext = { mode: 'guest' }): Promise<RuntimeHost> {
    const profileId = requireProfileId(profile);
    const familyKey = this._familyKey(profile);

    // Attempt to find an existing suitable host.
    const candidate = this._pickHost(familyKey, profileId);
    if (candidate) return candidate;

    // A profile owns a single userDataDir on disk. If a ready host already exists
    // for this profile, reuse it (if same family) or replace it (if idle) instead
    // of spawning a second Chromium process on the same userDataDir.
    const existingProfileHost = this._findExistingReadyProfileHost(profileId);
    if (existingProfileHost) {
      if (existingProfileHost.hostFamilyKey === familyKey) {
        return this._hostManager.get?.(existingProfileHost.id) || existingProfileHost;
      }
      if (this._leaseManager.getCount(existingProfileHost.id) === 0 && typeof this._hostManager.stopHost === 'function') {
        this._saturatedHosts.delete(existingProfileHost.id);
        await this._hostManager.stopHost(existingProfileHost.id, 'host_family_changed').catch(() => {});
      } else {
        return this._hostManager.get?.(existingProfileHost.id) || existingProfileHost;
      }
    }

    const acquireKey = `${profile.id}:${familyKey}`;
    const inFlight = this._acquireInFlight.get(acquireKey);
    if (inFlight) return inFlight;

    logger.info(`[Scheduler] No available host for family=${familyKey}, starting new host`);

    const startPromise = this._startHostWithTimeout(profile, familyKey, launchContext).finally(() => {
      this._acquireInFlight.delete(acquireKey);
    });

    this._acquireInFlight.set(acquireKey, startPromise);

    // Start a new host.  We race against a deadline so the caller doesn't hang.
    const host = await startPromise;

    // After starting a new host, check whether we should also trigger prewarm.
    this._triggerPrewarmIfNeeded(profile, launchContext).catch(() => {});

    return host;
  }

  _findExistingReadyProfileHost(profileId: string): RuntimeHost | null {
    if (!profileId) return null;
    if (typeof this._hostManager.getByProfile === 'function') {
      const direct = this._hostManager.getByProfile(profileId);
      if (direct && direct.status === 'ready') return direct;
    }
    const hosts = this._hostManager.list?.() ?? [];
    return hosts.find((host) => host.profileId === profileId && host.status === 'ready') || null;
  }

  /**
   * Called whenever a context is disposed.
   *
   * If the context belonged to a saturated host and that host now has no active
   * contexts, stop the host and clear it from the saturated set.
   *
   * @param {object} context - RuntimeContext snapshot
   */
  onContextDisposed(context: { hostId: string }): void {
    if (!config.autoDrainSaturatedHosts) return;
    if (!this._saturatedHosts.has(context.hostId)) return;

    const remaining = this._leaseManager.getCount(context.hostId);
    if (remaining > 0) return;

    logger.info(`[Scheduler] Saturated host ${context.hostId} is empty, stopping it`);
    this._saturatedHosts.delete(context.hostId);

    this._hostManager.stopHost?.(context.hostId).catch((err: unknown) => {
      logger.warn(`[Scheduler] Failed to stop drained host ${context.hostId}: ${getErrorMessage(err)}`);
    });
  }

  /**
   * Ensure minIdleHostsPerFamily warm hosts exist for this profile and family.
   * Safe to call concurrently — uses per-profile/family in-flight deduplication.
   *
   * @param {object} profile
   */
  async maintainPrewarm(profile: ProfileData, launchContext: LaunchContext = { mode: 'guest' }): Promise<void> {
    const profileId = requireProfileId(profile);
    const target = config.minIdleHostsPerFamily;
    if (target <= 0) return;

    const familyKey = this._familyKey(profile);
    const poolKey = `${profileId}:${familyKey}`;
    const idle = this._idleHostCount(familyKey, profileId);

    const needed = target - idle;
    if (needed <= 0) return;

    // Only spin up one host at a time per profile/family to avoid a herd.
    if (this._prewarmInFlight.has(poolKey)) return;

    logger.info(`[Scheduler] Prewarming: family=${familyKey} idle=${idle} target=${target}`);

    const promise = this._startHostWithTimeout(profile, familyKey, launchContext).finally(() => {
      this._prewarmInFlight.delete(poolKey);
    });

    this._prewarmInFlight.set(poolKey, promise);

    await promise;
  }

  /**
   * Observability snapshot — suitable for metrics / health endpoints.
   * @returns {object}
   */
  snapshot(): { byFamily: Record<string, SnapshotBucket>; prewarmInFlight: number; saturatedHosts: number; totalHosts: number } {
    const hosts = this._hostManager.list?.() ?? [];
    const byFamily: Record<string, SnapshotBucket> = {};
    for (const host of hosts) {
      const familyKey = host.hostFamilyKey || 'unknown';
      byFamily[familyKey] ??= { ready: 0, draining: 0, saturated: 0, totalContexts: 0 };
      const bucket = byFamily[familyKey];
      if (host.status === 'ready') bucket.ready += 1;
      if (host.status === 'draining') bucket.draining += 1;
      if (this._saturatedHosts.has(host.id)) bucket.saturated += 1;
      bucket.totalContexts += this._leaseManager.getCount(host.id);
    }

    return {
      totalHosts: hosts.length,
      saturatedHosts: this._saturatedHosts.size,
      prewarmInFlight: this._prewarmInFlight.size,
      byFamily,
    };
  }

  // ─── Internal ────────────────────────────────────────────────────────────────

  /**
   * Compute the host-family key for a profile.
   * Must match RuntimeHostManager._buildHostFamilyKey().
   * @param {object} profile
   * @returns {string}
   */
  _familyKey(profile: ProfileData): string {
    const os = String(profile?.os || 'linux').toLowerCase();
    const kind = os.includes('android') || os.includes('ios') ? 'mobile' : 'desktop';
    return `botzvn:${kind}:${normalizeNativeDisplayStrategy(profile?.nativeDisplayStrategy)}`;
  }

  /**
   * Pick the least-loaded eligible host from in-memory state.
   * @param {string} familyKey
   * @param {string} profileId
   * @returns {object|null} RuntimeHost or null
   */
  _pickHost(familyKey: string, profileId: string): RuntimeHost | null {
    const hosts = this._hostManager.list?.() ?? [];

    const eligible = hosts
      .filter((host) => {
        if (host.hostFamilyKey !== familyKey) return false;
        if (host.profileId !== profileId) return false;
        if (host.status !== 'ready') return false;
        if (this._saturatedHosts.has(host.id)) return false;

        if (!this._leaseManager.hasCapacity(host.id, host.displaySlots?.capacity)) {
          this._markSaturated(host);

          return false;
        }

        return true;
      })
      .sort((left, right) => this._leaseManager.getCount(left.id) - this._leaseManager.getCount(right.id));

    for (const host of eligible) {
      // RSS guard: check live process memory if the guard is enabled.
      if (!this._passesRssGuard(host)) {
        this._markSaturated(host);
        continue;
      }
      return host;
    }
    return null;
  }

  /**
   * Returns the number of ready, non-saturated hosts for a family.
   * @param {string} familyKey
   * @param {string} profileId
   * @returns {number}
   */
  _idleHostCount(familyKey: string, profileId: string): number {
    const hosts = this._hostManager.list?.() ?? [];

    return hosts.filter(
      (host) =>
        host.hostFamilyKey === familyKey &&
        host.profileId === profileId &&
        host.status === 'ready' &&
        !this._saturatedHosts.has(host.id) &&
        this._leaseManager.getCount(host.id) === 0,
    ).length;
  }

  /**
   * Start a new host and wait for it to be ready, with a timeout.
   * @param {object} profile
   * @param {string} familyKey - used only for logging
   * @returns {Promise<object>} RuntimeHost (ready)
   */
  async _startHostWithTimeout(profile: ProfileData, familyKey: string, launchContext: LaunchContext = { mode: 'guest' }): Promise<RuntimeHost> {
    const timeout = config.schedulerHostReadyTimeoutMs;

    const publicHost = await Promise.race([
      this._hostManager.startHost({ profile: profile as unknown as RuntimeProfile, launchContext }),
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new AppError(
                `Scheduler timed out waiting for host to start (family=${familyKey}, ${timeout}ms)`,
                503,
                'HOST_START_TIMEOUT',
              ),
            ),
          timeout,
        ),
      ),
    ]);

    // RuntimeHostManager exposes a public snapshot from startHost(), while
    // callers of the scheduler need the internal host object (display is a
    // numeric X display and the viewer/browser handles are available).
    return this._hostManager.get?.(publicHost.id) || publicHost;
  }

  /**
   * Trigger prewarm asynchronously without blocking the caller.
   * @param {object} profile
   */
  async _triggerPrewarmIfNeeded(profile: ProfileData, launchContext: LaunchContext = { mode: 'guest' }): Promise<void> {
    await this.maintainPrewarm(profile, launchContext);
  }

  /**
   * Mark a host as saturated — it will not receive new contexts.
   * @param {object} host
   */
  _markSaturated(host: RuntimeHost): void {
    if (this._saturatedHosts.has(host.id)) return;

    logger.info(`[Scheduler] Host ${host.id} (family=${host.hostFamilyKey}) marked saturated`);
    this._saturatedHosts.add(host.id);
  }

  /**
   * Check whether a host's process RSS is within the configured limit.
   *
   * Reads /proc/<pid>/status (Linux) for the VmRSS line. On non-Linux or
   * when the limit is disabled (0), always returns true.
   *
   * @param {object} host
   * @returns {boolean}
   */
  _passesRssGuard(host: RuntimeHost): boolean {
    const limit = config.maxRssPerHostBytes;
    if (!limit) return true;

    const pid = host._pid ?? host.browserPid ?? null;
    if (!pid) return true;

    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const match = status.match(/VmRSS:\s+(\d+)\s+kB/);
      if (!match) return true;

      const rssBytes = Number(match[1]) * 1024;
      if (rssBytes > limit) {
        logger.warn(`[Scheduler] Host ${host.id} RSS=${rssBytes} exceeds limit=${limit}`);

        return false;
      }

      return true;
    } catch {
      // /proc may not exist (macOS/CI) or pid may have exited — treat as OK.
      return true;
    }
  }
}
