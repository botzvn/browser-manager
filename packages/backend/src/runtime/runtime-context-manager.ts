import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';

import { AppError } from '../errors.js';
import { logger as getLogger } from '../utils/logger.js';
import { computeCascadedWindowBounds } from './runtime-concurrency-policy.js';
import { NativeContextConfigClient } from './native-context-config-client.js';
import { resolveProfileConcurrencySlotDimensions } from './profile-runtime-manager.js';
import { assignDisplaySlot, assignWindowDisplaySlot, releaseDisplaySlot } from './runtime-display-slot-pool.js';
import { DEFAULT_CONCURRENCY_SLOT_DIMENSIONS, resolveConcurrencyPolicy } from './runtime-concurrency-policy.js';

import type { Knex } from 'knex';
import type { DisplaySlot } from './runtime-display-slot-pool.js';
import type { EffectiveConcurrencyPolicy } from './runtime-concurrency-policy.js';
import type { RuntimeProfile, SessionTargetBinding } from './profile-runtime-manager.interface.js';
import type { RuntimeContext as RuntimeContextShape } from './profile-runtime-manager.interface.js';
import type { RuntimeHostManagerPort, RuntimeHostReference } from './profile-runtime-manager.interface.js';

const logger = getLogger('core');

type DynamicRecord = Record<string, unknown>;
type ContextState = (typeof CONTEXT_STATES)[keyof typeof CONTEXT_STATES];
type NativeEventListener = (event: DynamicRecord) => void;

type RuntimeHost = RuntimeHostReference;

type HostManager = RuntimeHostManagerPort;

interface LeaseManager {
  decrement(hostId: string): void;
  getCount(hostId: string): number;
  hasCapacity(hostId: string): boolean;
  increment(hostId: string): void;
}

interface RuntimeContextDatabaseRow extends DynamicRecord {
  activated_at: string | null;
  activatedAt: string | null;
  browser_context_id: string | null;
  browserContextId: string | null;
  config_version: number | null;
  configVersion: number | null;
  created_at: string | null;
  createdAt: string | null;
  display_slot_height: number | null;
  display_slot_index: number | null;
  display_slot_width: number | null;
  display_slot_x: number | null;
  display_slot_y: number | null;
  displaySlotHeight: number | null;
  displaySlotIndex: number | null;
  displaySlotWidth: number | null;
  displaySlotX: number | null;
  displaySlotY: number | null;
  dispose_reason: string | null;
  disposed_at: string | null;
  disposedAt: string | null;
  disposeReason: string | null;
  expires_at: string | null;
  expiresAt: string | null;
  fingerprint_digest: string | null;
  fingerprintDigest: string | null;
  id: string;
  interaction_mode: string | null;
  interactionMode: string | null;
  interactive_target_id: string | null;
  interactive_window_id: string | null;
  interactiveTargetId: string | null;
  interactiveWindowId: string | null;
  lease_owner: string | null;
  leaseOwner: string | null;
  name: string | null;
  profile_id: string | null;
  profileId: string | null;
  proxy_digest: string | null;
  proxyDigest: string | null;
  runtime_host_id: string | null;
  runtimeHostId: string | null;
  state: string;
  stopped_at: string | null;
  stoppedAt: string | null;
  storage_mode: string | null;
  storageMode: string | null;
}

interface RuntimeTargetRecord extends DynamicRecord {
  createdBy: string;
  generation: number;
  targetId: string;
}

interface RuntimeTargetContext extends DynamicRecord {
  agentTargetIds?: Set<string>;
  interactiveTargetId?: string | null;
  nativeRevision?: number;
  targetGeneration?: number | undefined;
  targetRecords?: Map<string, RuntimeTargetRecord>;
}

interface RuntimeTargetQuarantine extends DynamicRecord {
  quarantinedAt: string;
  reason: string;
}

interface RuntimeTargetSelection extends DynamicRecord {
  previousTargetId: string | null;
  reason: string;
  selectedTargetId: string;
}

interface RuntimeRestoreBarrier {
  reached: boolean;
  reachedPromise: Promise<unknown>;
  wait: Promise<unknown>;
  markReached: () => void;
  release: () => void;
}

interface RuntimeRestoreOperation {
  completion: Promise<void>;
  targetIds: Set<string>;
}

interface RuntimeContext extends RuntimeTargetContext {
  _cdpPort: number | null;
  activatedAt: string | null;
  agentTargetIds?: Set<string>;
  browserContextId: string | null;
  configVersion: number;
  createdAt: string;
  displaySlot: DisplaySlot | null;
  disposedAt: string | null;
  disposeReason: string | null;
  expiresAt: string | null;
  fingerprintDigest: string | null;
  hostId: string;
  id: string;
  interactionMode: string;
  interactiveTargetId: string | null;
  interactiveWindowId: string | null;
  knownTargetIds?: Set<string>;
  lastAutomationTargetSelection?: RuntimeTargetSelection | null;
  leaseOwner: string | null;
  name: string | null;
  nativeFingerprint: boolean;
  nativeRevision: number;
  pendingTargetUpserts?: Map<string, { targetInfo: TargetInfo; timeout: ReturnType<typeof setTimeout> }>;
  profileId: string;
  proxyDigest: string | null;
  quarantinedTargetIds?: Map<string, RuntimeTargetQuarantine>;
  selectedViewerTargetId: string | null;
  sessionTargetBindings?: Map<string, SessionTargetBinding>;
  state: string;
  stoppedAt: string | null;
  storageMode: string;
  targetGeneration?: number;
  targetRecords?: Map<string, RuntimeTargetRecord>;
  viewerRevision: number;
  warmupDone: boolean;
}

interface NativeClientFactoryOptions {
  cdpPort: number;
  displayScale?: number | undefined;
}

interface RuntimeContextManagerOptions {
  db?: Knex.Table<RuntimeContextDatabaseRow, RuntimeContextDatabaseRow[]> | null;
  leaseManager: LeaseManager;
  persistentStorageRemountPreparer?: ((profile: RuntimeProfile, contextId: string) => Promise<DynamicRecord>) | null;
  nativeClientFactory?: (options: NativeClientFactoryOptions) => NativeContextConfigClient;
}

interface ContextSpec extends DynamicRecord {
  allocateDisplaySlot?: boolean | undefined;
  contextId?: string | undefined;
  interactionMode?: string | undefined;
  leaseOwner?: string | null | undefined;
  override?: DynamicRecord | undefined;
  preallocatedContextId?: string | undefined;
  profile: RuntimeProfile;
  storageMode?: string | undefined;
}

interface TargetInfo extends DynamicRecord {
  browserContextId?: string | undefined;
  targetId: string;
  type: string;
  url?: string | undefined;
}

/**
 * Valid lifecycle states for a RuntimeContext.
 *
 * State machine:
 *   requested → validating → native_creating → active
 *                         ↘ validation_failed | native_create_failed
 *   active → draining → disposed
 *   active → disposed  (force)
 *
 * Terminal states: disposed, validation_failed, native_create_failed
 */
export const CONTEXT_STATES = {
  ACTIVE: 'active',
  DISPOSED: 'disposed',
  DRAINING: 'draining',
  NATIVE_CREATE_FAILED: 'native_create_failed',
  NATIVE_CREATING: 'native_creating',
  REQUESTED: 'requested',
  STOPPED: 'stopped',
  VALIDATING: 'validating',
  VALIDATION_FAILED: 'validation_failed',
};


function isLegacySessionMarker(targetInfo: TargetInfo | null | undefined): boolean {
  const url = String(targetInfo?.url || '');
  if (!url.startsWith('data:text/html')) return false;

  try {
    return decodeURIComponent(url).includes('BotZVN Session');
  } catch {
    return url.includes('BotZVN%20Session') || url.includes('BotZVN Session');
  }
}


function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


function getErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') return error.code;
  return 'UNKNOWN';
}


function sessionBindingKey(sessionId: string, runId?: string): string {
  return runId ? `${sessionId}:${runId}` : sessionId;
}


function isNewTabTarget(targetInfo: TargetInfo | null | undefined): boolean {
  return /^chrome:\/\/(?:newtab|new-tab-page|botzvn)\/?/i.test(String(targetInfo?.url || ''));
}


function isAgentOwnedTarget(
  ctx: RuntimeTargetContext,
  targetId: string,
  previousInteractiveTargetId: string | null = null,
): boolean {
  if (targetId === previousInteractiveTargetId || ctx.agentTargetIds?.has(targetId)) return true;

  const createdBy = ctx.targetRecords?.get(targetId)?.createdBy;
  return createdBy === 'agent' || createdBy === 'recovery';
}


function canonicalTargetUrl(targetInfo: TargetInfo | null | undefined): string | null {
  const url = String(targetInfo?.url || '').trim();
  if (!url) return null;

  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}


function reconcilePageTarget(
  routingTarget: TargetInfo,
  pageTargets: TargetInfo[],
  browserContextId: string,
): { reason: string; target: TargetInfo } | null {
  const routingUrl = canonicalTargetUrl(routingTarget);

  const candidates = pageTargets.filter(
    (target) => target?.type === 'page' && target.browserContextId === browserContextId,
  );

  const exactMatches = routingUrl ? candidates.filter((target) => canonicalTargetUrl(target) === routingUrl) : [];

  if (exactMatches.length === 1) {
    return { target: exactMatches[0]!, reason: 'reconciled_routing_target_exact_url' };
  }

  if (exactMatches.length > 1 || candidates.length > 1) {
    throw new AppError(
      'The persisted browser routing target maps to multiple page targets',
      409,
      'PREFERRED_BROWSER_TARGET_UNAVAILABLE',
      { retryable: false },
    );
  }

  if (candidates.length === 1) {
    return { target: candidates[0]!, reason: 'reconciled_routing_target_single_page' };
  }

  return null;
}


export function bumpNativeRevision(ctx: RuntimeTargetContext): number {
  ctx.nativeRevision = Number(ctx.nativeRevision || ctx.targetGeneration || 0) + 1;
  ctx.targetGeneration = ctx.nativeRevision;
  return ctx.nativeRevision;
}


export function buildNativeTargetRecord(
  ctx: RuntimeTargetContext,
  rawTarget: DynamicRecord,
  explicitCreatedBy: string | null = null,
): DynamicRecord {
  const targetId = typeof rawTarget.targetId === 'string' ? rawTarget.targetId : '';
  const isPrimary = targetId === ctx.interactiveTargetId;
  const isAgent = isPrimary || Boolean(ctx.agentTargetIds?.has(targetId));

  const record = ctx.targetRecords?.get(targetId);
  let createdBy = record?.createdBy;
  if (!createdBy) {
    createdBy = explicitCreatedBy || (isAgent ? 'agent' : 'user');
  } else if (record && explicitCreatedBy && record.createdBy !== explicitCreatedBy) {
    createdBy = explicitCreatedBy;
    record.createdBy = explicitCreatedBy;
  }
  const generation = record?.generation || 1;

  // Track canonical provenance
  if (ctx.targetRecords && !ctx.targetRecords.has(targetId)) {
    ctx.targetRecords.set(targetId, {
      createdBy,
      generation,
      targetId,
    });
  }

  return {
    ...rawTarget,
    createdBy,
    generation,
    owner: isAgent ? 'AGENT' : 'USER',
    role: isPrimary ? 'PRIMARY_AGENT_TAB' : isAgent ? 'AGENT_TAB' : 'USER_TAB',
  };
}

/**
 * Manages the lifecycle of RuntimeContext objects within RuntimeHosts.
 *
 * Each RuntimeContext maps to a Chromium BrowserContext.  In `off` mode the
 * native path is skipped and this manager is not used.  In `shadow` mode
 * contexts are registered and validated but the browser is still launched in
 * process-per-profile mode.  In `on` mode the full native path runs.
 */
export class RuntimeContextManager {
  declare _hostInteractiveLocks: Map<string, Promise<unknown>>;
  declare _interactiveLocks: Map<string, Promise<unknown>>;
  declare _nativeEventListenerKinds: Map<string, Map<NativeEventListener, string>>;
  declare _nativeEventListeners: Map<string, Set<NativeEventListener>>;
  declare _onContextDisposed: ((context: RuntimeContextShape) => void) | null;
  declare _onContextStopped: ((context: RuntimeContextShape) => Promise<void> | void) | null;
  declare _persistentContextLocks: Map<string, Promise<unknown>>;
  declare _testRestoreBarriers: Map<string, RuntimeRestoreBarrier>;
  declare _testRestoreOperations: Map<string, RuntimeRestoreOperation>;
  declare _testRestoringContextIds: Set<string>;
  declare contexts: Map<string, RuntimeContext>;
  declare db: Knex.Table<RuntimeContextDatabaseRow, RuntimeContextDatabaseRow[]> | null;
  declare leaseManager: LeaseManager;
  declare nativeClientFactory: (options: NativeClientFactoryOptions) => NativeContextConfigClient;
  declare persistentStorageRemountPreparer:
    ((profile: RuntimeProfile, contextId: string) => Promise<DynamicRecord>) | null;
  /**
   * @param {object} opts
   * @param {RuntimeLeaseManager} opts.leaseManager
   * @param {import('../database.js').DatabaseManager} [opts.db]
   * @param {(profile: object, contextId: string) => Promise<object>} [opts.persistentStorageRemountPreparer]
   */
  constructor({
    leaseManager,
    db = null,
    nativeClientFactory = (options) => new NativeContextConfigClient(options),
    persistentStorageRemountPreparer = null,
  }: RuntimeContextManagerOptions) {
    this.leaseManager = leaseManager;
    this.db = db;
    this.nativeClientFactory = nativeClientFactory;
    this.persistentStorageRemountPreparer = persistentStorageRemountPreparer;

    /** @type {Map<string, import('./types.js').RuntimeContext>} */
    this.contexts = new Map();
    this._interactiveLocks = new Map();
    this._hostInteractiveLocks = new Map();
    this._persistentContextLocks = new Map();

    /**
     * Optional hook called after each context is disposed.
     * Used by RuntimeHostScheduler (Phase 6) for auto-drain of saturated hosts.
     * @type {((context: object) => void)|null}
     */
    this._onContextDisposed = null;

    /**
     * Optional hook called after a persistent context is stopped.
     * The runtime composition root uses it to stop an idle host after its last
     * context lease is released.
     * @type {((context: object) => Promise<void>|void)|null}
     */
    this._onContextStopped = null;

    /**
     * Per-context listeners for native target lifecycle events.
     * Populated by subscribeNativeEvents(); drained on context disposal.
     * @type {Map<string, Set<function>>}
     */
    this._nativeEventListeners = new Map();
    this._nativeEventListenerKinds = new Map();
    this._testRestoreBarriers = new Map();
    this._testRestoreOperations = new Map();
    this._testRestoringContextIds = new Set();
  }

  /**
   * Create a new RuntimeContext inside an existing host.
   *
   * @param {object} host - RuntimeHost object (must be in 'ready' state).
   * @param {object} contextSpec
   * @param {object} contextSpec.profile - Full profile record.
   * @param {'persistent'} [contextSpec.storageMode='persistent']
   * @param {'automation'|'interactive'} [contextSpec.interactionMode='automation']
   * @param {object} [contextSpec.override={}] - Fingerprint runtime overrides.
   * @param {string} [contextSpec.contextId] - Preallocated storage identity for an offline profile fork.
   * @param {string} [contextSpec.leaseOwner]
   * @returns {Promise<object>} public context snapshot
   */
  async createContext(host: RuntimeHost, contextSpec: ContextSpec): Promise<RuntimeContextShape> {
    const { contextId = randomUUID(), interactionMode = 'automation', profile } = contextSpec;
    const { leaseOwner = null, override = {}, storageMode = 'persistent' } = contextSpec;

    const supportedStorageModes = ['persistent', 'session_isolated_clean', 'session_isolated_seeded'];
    if (!supportedStorageModes.includes(storageMode)) {
      const code = storageMode === 'ephemeral' ? 'PERSISTENT_CONTEXT_REQUIRED' : 'STORAGE_MODE_UNSUPPORTED';
      throw new AppError('Unsupported native profile context storage mode', 400, code);
    }

    if (!/^[A-Za-z0-9_-]{1,80}$/u.test(contextId)) {
      throw new AppError('Persistent context ID is invalid', 400, 'PERSISTENT_CONTEXT_ID_INVALID');
    }

    if (this.contexts.has(contextId)) {
      throw new AppError(`Context ${contextId} already exists`, 409, 'CONTEXT_ALREADY_EXISTS');
    }

    if (!this.leaseManager.hasCapacity(host.id)) {
      throw new AppError(
        `Host ${host.id} has reached its context limit (${this.leaseManager.getCount(host.id)})`,
        429,
        'HOST_CONTEXT_LIMIT',
      );
    }

    const now = new Date().toISOString();
    let initialSlot = null;
    if (host.displaySlots && contextSpec.allocateDisplaySlot !== false) {
      initialSlot = assignDisplaySlot(host.displaySlots, contextId);
    }

    const ctx: RuntimeContext = {
      id: contextId,
      hostId: host.id,
      profileId: profile.id,
      browserContextId: null,
      state: CONTEXT_STATES.REQUESTED,
      fingerprintDigest: null,
      proxyDigest: null,
      configVersion: 1,
      storageMode,
      interactionMode: interactionMode === 'interactive' ? 'interactive' : 'automation',
      interactiveTargetId: null,
      selectedViewerTargetId: null,
      nativeRevision: 0,
      viewerRevision: 0,
      targetRecords: new Map(),
      quarantinedTargetIds: new Map(),
      agentTargetIds: new Set(),
      sessionTargetBindings: new Map(),
      interactiveWindowId: null,
      displaySlot: initialSlot,
      leaseOwner,
      expiresAt: null,
      name: null,
      createdAt: now,
      activatedAt: null,
      stoppedAt: null,
      disposedAt: null,
      disposeReason: null,
      nativeFingerprint: false,
      warmupDone: false,
      // Internal: stored for dispose path when host may already be gone.
      _cdpPort: host.cdpPort,
    };

    this.contexts.set(contextId, ctx);
    this._setState(ctx, CONTEXT_STATES.VALIDATING);

    await this._persistEvent(contextId, 'context_requested', { actor: leaseOwner });

    try {
      this._setState(ctx, CONTEXT_STATES.NATIVE_CREATING);

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });

      const { browserContextId, nativeFingerprint, configDigest, proxyDigest } = await client.createBrowserContext(
        profile,
        override,
        contextId,
      );

      ctx.browserContextId = browserContextId;
      ctx.fingerprintDigest = configDigest;
      ctx.proxyDigest = proxyDigest;
      ctx.nativeFingerprint = nativeFingerprint;
      ctx.activatedAt = new Date().toISOString();

      this._setState(ctx, CONTEXT_STATES.ACTIVE);
      this.leaseManager.increment(host.id);

      await this._persistContext(ctx);

      await this._persistEvent(contextId, 'context_activated', {
        configDigest,
        actor: leaseOwner,
      });

      logger.info(
        `[ContextManager] Created context=${contextId} browserCtx=${browserContextId} ` +
          `host=${host.id} profile=${profile.id} native=${nativeFingerprint} slot=${initialSlot?.index}`,
      );

      return this.publicContext(ctx);
    } catch (err) {
      if (host.displaySlots && initialSlot) {
        releaseDisplaySlot(host.displaySlots, contextId);
      }
      this._setState(ctx, CONTEXT_STATES.NATIVE_CREATE_FAILED);

      await this._persistEvent(contextId, 'context_create_failed', {
        actor: leaseOwner,
        errorCode: getErrorCode(err),
      });

      this.contexts.delete(contextId);
      throw err;
    }
  }

  /**
   * Reuse the persistent context owned by a stable lease, or create it once.
   * The context ID is also Chromium's storage key, so replacing it during an
   * ordinary stop/start cycle would silently create a new browser identity.
   */
  async acquirePersistentContext(host: RuntimeHost, contextSpec: ContextSpec): Promise<RuntimeContextShape> {
    const { leaseOwner = null, profile } = contextSpec;
    if (!profile?.id || !leaseOwner) {
      throw new AppError(
        'Persistent contexts require a profile and stable lease owner',
        400,
        'PERSISTENT_CONTEXT_OWNER_REQUIRED',
      );
    }

    const lockKey = `${profile.id}:${leaseOwner}`;
    return this._withPersistentContextLock(lockKey, async () => {
      await this._hydrateStoppedContextsForProfile(profile.id);

      const candidates = [...this.contexts.values()]
        .filter(
          (context) =>
            context.profileId === profile.id &&
            context.storageMode === 'persistent' &&
            context.leaseOwner === leaseOwner &&
            [CONTEXT_STATES.ACTIVE, CONTEXT_STATES.STOPPED].includes(context.state),
        )
        .sort((left, right) => {
          const stateOrder =
            Number(right.state === CONTEXT_STATES.ACTIVE) - Number(left.state === CONTEXT_STATES.ACTIVE);
          return (
            stateOrder ||
            String(right.activatedAt || right.createdAt).localeCompare(String(left.activatedAt || left.createdAt))
          );
        });

      let existing = candidates[0] || null;
      if (contextSpec.contextId) {
        const selected = this.contexts.get(contextSpec.contextId);
        if (!selected) throw new AppError('Target context not found', 404, 'TARGET_CONTEXT_NOT_FOUND');
        if (selected.profileId !== profile.id) {
          throw new AppError('Target context belongs to another profile', 409, 'TARGET_CONTEXT_PROFILE_MISMATCH');
        }
        if (selected.storageMode !== 'persistent' || String(selected.leaseOwner || '').startsWith('browser-session:')) {
          throw new AppError('Target context is not a shared profile context', 409, 'RUNTIME_SHARED_CONTEXT_REQUIRED');
        }
        if (![CONTEXT_STATES.ACTIVE, CONTEXT_STATES.STOPPED].includes(selected.state)) {
          throw new AppError('Target context is unavailable', 409, 'TARGET_CONTEXT_UNAVAILABLE');
        }
        existing = selected;
      } else if (!existing && leaseOwner === `profile:${profile.id}`) {
        const legacyContexts = [...this.contexts.values()].filter(
          (context) =>
            context.profileId === profile.id &&
            context.storageMode === 'persistent' &&
            [CONTEXT_STATES.ACTIVE, CONTEXT_STATES.STOPPED].includes(context.state) &&
            (!context.leaseOwner || isIP(context.leaseOwner) !== 0),
        );

        if (legacyContexts.length > 1) {
          throw new AppError(
            'Multiple existing profile contexts are available; select a context explicitly',
            409,
            'PERSISTENT_CONTEXT_SELECTION_REQUIRED',
          );
        }
        existing = legacyContexts[0] || null;
      }
      if (candidates.length > 1 && existing) {
        logger.warn(
          `[ContextManager] Multiple persistent contexts share lease owner=${leaseOwner}; reusing context=${existing.id}`,
        );
      }

      if (existing?.state === CONTEXT_STATES.ACTIVE) {
        if (existing.hostId !== host.id) {
          throw new AppError(
            `Persistent context ${existing.id} is active on another host`,
            409,
            'PERSISTENT_CONTEXT_HOST_CONFLICT',
          );
        }

        return this.publicContext(existing);
      }

      if (existing?.state === CONTEXT_STATES.STOPPED) {
        return this.restartContext(existing.id, host, profile, contextSpec.override || {});
      }

      return this.createContext(host, {
        ...contextSpec,
        contextId: contextSpec.contextId ?? contextSpec.preallocatedContextId,
        storageMode: 'persistent',
      });
    });
  }

  async findPersistentContext(profileId: string, leaseOwner: string): Promise<RuntimeContext | null> {
    if (!profileId || !leaseOwner) return null;

    await this._hydrateStoppedContextsForProfile(profileId);

    return (
      [...this.contexts.values()]
        .filter(
          (context) =>
            context.profileId === profileId &&
            context.storageMode === 'persistent' &&
            context.leaseOwner === leaseOwner &&
            [CONTEXT_STATES.ACTIVE, CONTEXT_STATES.STOPPED].includes(context.state),
        )
        .sort((left, right) => {
          const stateOrder =
            Number(right.state === CONTEXT_STATES.ACTIVE) - Number(left.state === CONTEXT_STATES.ACTIVE);
          return (
            stateOrder ||
            String(right.activatedAt || right.createdAt).localeCompare(String(left.activatedAt || left.createdAt))
          );
        })[0] || null
    );
  }

  async hasActiveContexts(profileId: string): Promise<boolean> {
    if (!profileId) return false;

    const activeInMemory = [...this.contexts.values()].some(
      (context) => context.profileId === profileId && context.state === CONTEXT_STATES.ACTIVE,
    );

    if (activeInMemory) return true;
    if (!this.db) return false;

    const row = await this.db('runtime_contexts')
      .where({ profile_id: profileId, state: CONTEXT_STATES.ACTIVE })
      .first();

    return Boolean(row);
  }

  async _withPersistentContextLock<T>(lockKey: string, operation: () => T | Promise<T>): Promise<T> {
    const previous = this._persistentContextLocks.get(lockKey) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this._persistentContextLocks.set(lockKey, current);
    try {
      return await current;
    } finally {
      if (this._persistentContextLocks.get(lockKey) === current) this._persistentContextLocks.delete(lockKey);
    }
  }

  /** Open a native BrowserContext in a non-overlapping X11 display slot. */
  async openInteractive(contextId: string, hostManager: HostManager): Promise<DynamicRecord> {
    const ctx = this.contexts.get(contextId);
    const hostId = ctx?.hostId || null;

    return this._withHostInteractiveLock(hostId, () =>
      this._withInteractiveLock(contextId, () => this._openInteractive(contextId, hostManager)),
    );
  }

  /**
   * Create the browser target used by automation without starting a VNC viewer.
   * The same target is later placed into the viewer when the user opens it.
   */
  async ensureAutomationTarget(
    contextId: string,
    hostManager: HostManager,
    options: { freshTarget?: boolean } = {},
  ): Promise<RuntimeContextShape> {
    return this._withInteractiveLock(contextId, () => this._ensureAutomationTarget(contextId, hostManager, options));
  }

  /** Replace a terminal automation window while retaining it as evidence in the background. */
  async rotateAutomationTarget(contextId: string, hostManager: HostManager): Promise<DynamicRecord> {
    const ctx = this.contexts.get(contextId);
    const hostId = ctx?.hostId || null;

    return this._withHostInteractiveLock(hostId, () =>
      this._withInteractiveLock(contextId, () => this._rotateAutomationTarget(contextId, hostManager)),
    );
  }

  /**
   * Exclude a target whose raw CDP endpoint remains healthy but whose Playwright
   * binding cannot bootstrap. The target stays open as diagnostic evidence.
   */
  async quarantineAutomationTarget(contextId: string, targetId: string, reason: string): Promise<DynamicRecord> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      if (!targetId) throw new AppError('A target ID is required for quarantine', 400, 'TARGET_ID_REQUIRED');

      if (!ctx.quarantinedTargetIds) ctx.quarantinedTargetIds = new Map();

      ctx.quarantinedTargetIds.set(targetId, {
        quarantinedAt: new Date().toISOString(),
        reason: String(reason || 'TARGET_QUARANTINED'),
      });

      return { targetId, ...ctx.quarantinedTargetIds.get(targetId) };
    });
  }

  /** Create a target that is explicitly owned by the agent, never by Playwright. */
  async createAgentTarget(
    contextId: string,
    hostManager: HostManager,
    { runId, sessionId }: { runId?: string; sessionId?: string } = {},
  ): Promise<DynamicRecord> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });

      const sessionBinding = sessionId
        ? ctx.sessionTargetBindings?.get(sessionBindingKey(sessionId, runId)) || null
        : null;

      if (sessionId && !sessionBinding) {
        throw new AppError('Session target binding is unavailable', 409, 'SESSION_TARGET_BINDING_MISSING');
      }

      const target = await client.createAgentTarget(ctx.browserContextId!);
      if (!target?.targetId || target.browserContextId !== ctx.browserContextId) {
        throw new AppError(
          'Native agent target does not belong to this BrowserContext',
          409,
          'TARGET_CONTEXT_MISMATCH',
        );
      }

      (ctx.agentTargetIds ??= new Set()).add(target.targetId);
      (ctx.knownTargetIds ??= new Set()).add(target.targetId);
      if (sessionBinding) {
        (sessionBinding.ownedTargetIds ??= new Set()).add(target.targetId);
      }

      const targetWithGen = buildNativeTargetRecord(ctx, target);
      const revision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, {
        revision,
        event: 'target_upserted',
        reason: 'created',
        target: targetWithGen,
      });

      return { ...targetWithGen, revision };
    });
  }

  async acquireSessionTarget(
    contextId: string,
    sessionId: string,
    hostManager: HostManager,
    {
      freshTarget = false,
      policy = resolveConcurrencyPolicy(),
      runId,
    }: {
      freshTarget?: boolean;
      policy?: EffectiveConcurrencyPolicy;
      runId?: string;
    } = {},
  ): Promise<SessionTargetBinding> {
    if (!sessionId) throw new AppError('A browser session ID is required', 400, 'BROWSER_SESSION_ID_REQUIRED');

    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      const isIsolatedContext = policy.contextIsolation !== 'shared';
      const expectedStorageMode =
        policy.contextIsolation === 'isolated_clean' ? 'session_isolated_clean' : 'session_isolated_seeded';

      if (isIsolatedContext && ctx.storageMode !== expectedStorageMode) {
        throw new AppError(
          'The session concurrency policy does not match the browser context storage mode',
          409,
          'RUNTIME_ISOLATED_CONTEXT_MODE_MISMATCH',
        );
      }

      if (!isIsolatedContext && ctx.storageMode !== 'persistent') {
        throw new AppError(
          'A shared concurrency policy requires a persistent browser context',
          409,
          'RUNTIME_SHARED_CONTEXT_REQUIRED',
        );
      }

      const key = sessionBindingKey(sessionId, runId);
      const bindings = (ctx.sessionTargetBindings ??= new Map());
      const existing = bindings.get(key);
      if (existing) return { ...existing };

      for (const [existingKey, existingBinding] of [...bindings.entries()]) {
        if (existingKey !== key && existingBinding?.sessionId === sessionId) {
          if (existingBinding.createdDedicatedWindow) {
            hostManager.releaseWindowDisplaySlot?.(`${contextId}:${existingKey}`);
          }
          bindings.delete(existingKey);
        }
      }

      if (isIsolatedContext) {
        const expectedLeaseOwner = `browser-session:${sessionId}${runId ? `:${runId}` : ''}`;
        if (ctx.leaseOwner !== expectedLeaseOwner) {
          throw new AppError(
            'The isolated browser context is owned by another browser session',
            403,
            'RUNTIME_ISOLATED_CONTEXT_OWNERSHIP_REQUIRED',
          );
        }
      }

      if (policy.requiresExclusiveProfileWindow && bindings.size > 0) {
        throw new AppError(
          'The profile single-window runtime is already controlled by another browser session',
          409,
          'PROFILE_SINGLE_WINDOW_BUSY',
          { retryable: true },
        );
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const requiredColumns = Math.min(policy.display.capacity, Math.ceil(Math.sqrt(policy.display.capacity)));
      const requiredRows = Math.ceil(policy.display.capacity / requiredColumns);
      const policySlotWidth = policy.display.width / requiredColumns;
      const policySlotHeight = policy.display.height / requiredRows;

      const usesDefaultPolicySlotSize =
        policySlotWidth === DEFAULT_CONCURRENCY_SLOT_DIMENSIONS.width &&
        policySlotHeight === DEFAULT_CONCURRENCY_SLOT_DIMENSIONS.height &&
        Boolean(host._profile);

      const fallbackSlotSize = usesDefaultPolicySlotSize
        ? resolveProfileConcurrencySlotDimensions(host._profile)
        : null;

      const requiredSlotWidth = fallbackSlotSize ? fallbackSlotSize.width : policySlotWidth;
      const requiredSlotHeight = fallbackSlotSize ? fallbackSlotSize.height : policySlotHeight;

      const hasCompatibleDisplayCapacity = Boolean(
        host.displaySlots &&
        host.displaySlots.capacity >= policy.display.capacity &&
        host.displaySlots.slotWidth === requiredSlotWidth &&
        host.displaySlots.slotHeight === requiredSlotHeight,
      );

      if (!hasCompatibleDisplayCapacity) {
        throw new AppError(
          'The running runtime host does not have display capacity for the session concurrency policy',
          409,
          'RUNTIME_DISPLAY_CAPACITY_INCOMPATIBLE',
        );
      }

      const client = this.nativeClientFactory({
        cdpPort: host.cdpPort,
        displayScale: host.runtimeDisplay?.scale,
      });

      const context = await this._ensureAutomationTarget(contextId, hostManager, {
        freshTarget: freshTarget && bindings.size === 0,
      });

      const baselineTargetId = context.interactiveTargetId;
      if (!baselineTargetId) {
        throw new AppError('Automation target is unavailable', 409, 'AUTOMATION_TARGET_UNAVAILABLE');
      }

      if (bindings.size === 0) {
        let allocation: {
          height: number;
          index: number;
          stackOrder: number;
          width: number;
          x: number;
          y: number;
        } | null = null;

        let windowId: number | string | undefined;
        if (isIsolatedContext) {
          const preferredSlotIndex = policy.slotMode === 'single_slot' ? 0 : null;
          try {
            allocation = hostManager.allocateWindowDisplaySlot(ctx.hostId, `${contextId}:${key}`, preferredSlotIndex, {
              allocationMode: 'isolated',
            });

            if (!allocation) {
              throw new AppError(
                'Runtime display capacity is incompatible with the session policy',
                409,
                'RUNTIME_DISPLAY_CAPACITY_INCOMPATIBLE',
              );
            }

            await this._positionProfileBaseline(ctx.profileId, hostManager, 'park');
            const bounds = computeCascadedWindowBounds(allocation, allocation.stackOrder);
            const placement = await client.placeInteractiveTarget(baselineTargetId, bounds);
            if (typeof client.activateTarget === 'function')
              await client.activateTarget(baselineTargetId).catch(() => {});
            windowId = placement.windowId;
            ctx.displaySlot = allocation;
            await this._persistContext(ctx);
          } catch (error) {
            hostManager.releaseWindowDisplaySlot(`${contextId}:${key}`);
            if (allocation && ctx.displaySlot?.index === allocation.index) {
              ctx.displaySlot = null;
              ctx.interactiveWindowId = null;
            }

            await this._positionProfileBaseline(ctx.profileId, hostManager, 'restore').catch((restoreError) => {
              logger.warn(
                `[ContextManager] Failed to restore baseline after isolated session bootstrap failure profile=${ctx.profileId}:`,
                getErrorMessage(restoreError),
              );
            });

            throw error;
          }
        } else {
          const baselineWindow = await client.getWindowForTarget(baselineTargetId).catch(() => null);
          windowId = baselineWindow?.windowId;
        }

        const binding: SessionTargetBinding = {
          contextId,
          createdDedicatedWindow: isIsolatedContext,
          ownsContext: isIsolatedContext,
          ownsTarget: false,
          ...(runId ? { runId } : {}),
          sessionId,
          ...(allocation ? { slotIndex: allocation.index, stackOrder: allocation.stackOrder } : {}),
          stackOrder: allocation?.stackOrder ?? 0,
          targetId: baselineTargetId,
          ...(windowId !== undefined ? { windowId } : {}),
        };

        bindings.set(key, binding);

        return { ...binding };
      }

      const createdDedicatedWindow = policy.windowMode === 'separate_windows';
      const target = await client.createAgentTarget(ctx.browserContextId!, { newWindow: createdDedicatedWindow });
      if (target.browserContextId !== ctx.browserContextId) {
        await client.closeTarget(target.targetId).catch(() => {});

        throw new AppError(
          'Native agent target does not belong to this BrowserContext',
          409,
          'TARGET_CONTEXT_MISMATCH',
        );
      }

      let allocation: {
        height: number;
        index: number;
        stackOrder: number;
        width: number;
        x: number;
        y: number;
      } | null = null;

      let windowId: number | string | undefined;
      try {
        if (createdDedicatedWindow) {
          const preferredSlotIndex = policy.slotMode === 'single_slot' ? (ctx.displaySlot?.index ?? 0) : null;

          allocation = hostManager.allocateWindowDisplaySlot(ctx.hostId, `${contextId}:${key}`, preferredSlotIndex, {
            allocationMode: isIsolatedContext ? 'isolated' : 'shared',
          });

          if (!allocation)

            throw new AppError(
              'Runtime display capacity is incompatible with the session policy',
              409,
              'RUNTIME_DISPLAY_CAPACITY_INCOMPATIBLE',
            );

          const bounds = computeCascadedWindowBounds(allocation, allocation.stackOrder);
          const placement = await client.placeInteractiveTarget(target.targetId, bounds);
          windowId = placement.windowId;
        } else {
          const targetWindow = await client.getWindowForTarget(target.targetId).catch(() => null);
          if (targetWindow) windowId = targetWindow.windowId;
        }
      } catch (error) {
        if (createdDedicatedWindow) hostManager.releaseWindowDisplaySlot(`${contextId}:${key}`);
        await client.closeTarget(target.targetId).catch(() => {});
        throw error;
      }

      (ctx.agentTargetIds ??= new Set()).add(target.targetId);
      (ctx.knownTargetIds ??= new Set()).add(target.targetId);
      const targetWithGen = buildNativeTargetRecord(ctx, target, 'agent');
      const revision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, {
        revision,
        event: 'target_upserted',
        reason: 'session_target_created',
        target: targetWithGen,
      });

      const binding: SessionTargetBinding = {
        contextId,
        createdDedicatedWindow,
        ownedTargetIds: new Set([target.targetId]),
        ownsContext: false,
        ownsTarget: true,
        ...(runId ? { runId } : {}),
        sessionId,
        ...(allocation ? { slotIndex: allocation.index, stackOrder: allocation.stackOrder } : { stackOrder: 0 }),
        targetId: target.targetId,
        ...(windowId !== undefined ? { windowId } : {}),
      };

      bindings.set(key, binding);

      return { ...binding };
    });
  }

  async releaseSessionTarget(
    contextId: string,
    sessionId: string,
    hostManager: HostManager,
    runId?: string,
  ): Promise<void> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx) return;

      const bindings = ctx.sessionTargetBindings;
      if (!bindings) return;

      const key = sessionBindingKey(sessionId, runId);
      const binding = bindings.get(key);
      if (!binding) return;

      bindings.delete(key);

      const host = hostManager.get(ctx.hostId);
      const client = host ? this.nativeClientFactory({ cdpPort: host.cdpPort }) : null;
      const failures: unknown[] = [];

      const recordFailure = (error: unknown, message: string): void => {
        failures.push(error);
        logger.warn(message, getErrorMessage(error));
      };

      const ownedTargetIds = new Set(binding.ownedTargetIds ?? []);
      if (binding.ownsTarget) ownedTargetIds.add(binding.targetId);
      if (ownedTargetIds.size > 0) {
        if (!client) {
          recordFailure(
            new AppError('The runtime host is unavailable while releasing a session target', 502, 'HOST_NOT_FOUND'),
            `[ContextManager] Failed to close session targets for context=${contextId}: host unavailable`,
          );
        } else {
          const closeResults = await Promise.allSettled(
            [...ownedTargetIds].map((targetId) => client.closeTarget(targetId)),
          );

          closeResults.forEach((result, index) => {
            if (result.status === 'rejected') {
              const targetId = [...ownedTargetIds][index];
              recordFailure(result.reason, `[ContextManager] Failed to close session target=${targetId}:`);
            }
          });
        }

        for (const targetId of ownedTargetIds) {
          ctx.agentTargetIds?.delete(targetId);
          ctx.knownTargetIds?.delete(targetId);
          ctx.targetRecords?.delete(targetId);
        }
        try {
          const revision = bumpNativeRevision(ctx);
          for (const targetId of ownedTargetIds) {
            this._emitNativeEvent(contextId, {
              revision,
              targetId,
              event: 'target_destroyed',
              reason: 'session_released',
            });
          }
        } catch (error) {
          recordFailure(error, `[ContextManager] Failed to publish session target release for context=${contextId}:`);
        }
      }
      if (client) {
        const remainingActiveTargets = new Set<string>();
        if (ctx.interactiveTargetId) remainingActiveTargets.add(ctx.interactiveTargetId);
        if (ctx.selectedViewerTargetId) remainingActiveTargets.add(ctx.selectedViewerTargetId);
        for (const remaining of bindings.values()) {
          if (remaining.targetId) remainingActiveTargets.add(remaining.targetId);
          for (const id of remaining.ownedTargetIds ?? []) remainingActiveTargets.add(id);
        }

        const extraAgentTargetsToClose: string[] = [];
        if (ctx.agentTargetIds && ctx.agentTargetIds.size > 0) {
          for (const tid of ctx.agentTargetIds) {
            if (!remainingActiveTargets.has(tid)) {
              extraAgentTargetsToClose.push(tid);
            }
          }
        }

        if (typeof client.listPageTargets === 'function' && ctx.browserContextId) {
          try {
            const liveTargets = await client.listPageTargets(ctx.browserContextId).catch(() => []);
            for (const target of liveTargets) {
              const tid = target?.targetId;
              if (!tid || remainingActiveTargets.has(tid) || extraAgentTargetsToClose.includes(tid)) continue;
              const isAgent = Boolean(ctx.agentTargetIds?.has(tid)) || isAgentOwnedTarget(ctx, tid);
              const isDisposable = isNewTabTarget(target) || target.url === 'about:blank';
              if (isAgent || (bindings.size === 0 && isDisposable)) {
                extraAgentTargetsToClose.push(tid);
              }
            }
          } catch (scanErr) {
            logger.warn(`[ContextManager] Failed to scan orphaned targets for context=${contextId}:`, getErrorMessage(scanErr));
          }
        }

        if (extraAgentTargetsToClose.length > 0) {
          await Promise.allSettled(extraAgentTargetsToClose.map((tid) => client.closeTarget(tid)));
          for (const tid of extraAgentTargetsToClose) {
            ctx.agentTargetIds?.delete(tid);
            ctx.knownTargetIds?.delete(tid);
            ctx.targetRecords?.delete(tid);
          }
          try {
            const revision = bumpNativeRevision(ctx);
            for (const tid of extraAgentTargetsToClose) {
              this._emitNativeEvent(contextId, {
                revision,
                event: 'target_destroyed',
                reason: 'orphan_agent_target_cleanup',
                targetId: tid,
              });
            }
          } catch (eventErr) {
            recordFailure(eventErr, `[ContextManager] Failed to publish orphan target cleanup for context=${contextId}:`);
          }
        }
      }
      if (binding.createdDedicatedWindow) {
        try {
          hostManager.releaseWindowDisplaySlot(`${contextId}:${key}`);
        } catch (error) {
          recordFailure(error, `[ContextManager] Failed to release display slot for session=${sessionId}:`);
        }
      }
      try {
        await this._compactWindowDisplayAllocations(hostManager, ctx.hostId, binding.slotIndex);
      } catch (error) {
        recordFailure(error, `[ContextManager] Failed to compact display allocations for context=${contextId}:`);
      }
      try {
        await this._positionProfileBaseline(ctx.profileId, hostManager, 'restore');
      } catch (error) {
        recordFailure(error, `[ContextManager] Failed to restore the profile baseline for profile=${ctx.profileId}:`);
      }
      if (binding.ownsContext) {
        try {
          await this.disposeContext(contextId, 'session_released');
        } catch (error) {
          recordFailure(error, `[ContextManager] Failed to dispose isolated context=${contextId}:`);
        }
      }
      if (failures.length > 0) throw new AggregateError(failures, 'Failed to release session target resources');
    });
  }

  async _compactWindowDisplayAllocations(
    hostManager: HostManager,
    hostId: string,
    slotIndex: number | undefined,
  ): Promise<void> {
    if (slotIndex === undefined) return;

    const host = hostManager.get(hostId);
    if (!host?.displaySlots) return;

    const failures: unknown[] = [];

    for (const context of this.contexts.values()) {
      if (context.hostId !== hostId || context.state !== CONTEXT_STATES.ACTIVE) continue;

      for (const [key, binding] of context.sessionTargetBindings || []) {
        if (!binding.createdDedicatedWindow || binding.slotIndex !== slotIndex) continue;

        const client = this.nativeClientFactory({
          cdpPort: host.cdpPort,
          displayScale: host.runtimeDisplay?.scale,
        });

        try {
          const allocation = assignWindowDisplaySlot(host.displaySlots, `${context.id}:${key}`, slotIndex, {
            allocationMode: binding.ownsContext ? 'isolated' : 'shared',
          });

          await client.placeInteractiveTarget(
            binding.targetId,
            computeCascadedWindowBounds(allocation, allocation.stackOrder),
          );

          binding.stackOrder = allocation.stackOrder;
        } catch (error) {
          failures.push(error);

          logger.warn(
            `[ContextManager] Failed to compact session window context=${context.id} target=${binding.targetId}:`,
            getErrorMessage(error),
          );
        }
      }
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Failed to compact display allocations');
  }

  async _positionProfileBaseline(
    profileId: string,
    hostManager: HostManager,
    phase: 'park' | 'restore',
  ): Promise<void> {
    const hasDedicatedWindow = [...this.contexts.values()].some(
      (context) =>
        context.profileId === profileId &&
        [...(context.sessionTargetBindings?.values() || [])].some((binding) => binding.createdDedicatedWindow),
    );

    if (phase === 'restore' && hasDedicatedWindow) return;

    const baseline = [...this.contexts.values()].find(
      (context) =>
        context.profileId === profileId &&
        context.storageMode === 'persistent' &&
        context.state === CONTEXT_STATES.ACTIVE &&
        context.interactiveTargetId &&
        context.displaySlot,
    );

    if (!baseline) return;
    if ([...(baseline.sessionTargetBindings?.values() || [])].some((binding) => binding.createdDedicatedWindow)) return;

    const host = hostManager.get(baseline.hostId);
    if (!host) return;

    const bounds = phase === 'park' ? computeCascadedWindowBounds(baseline.displaySlot!, 4) : baseline.displaySlot!;

    const client = this.nativeClientFactory({
      cdpPort: host.cdpPort,
      displayScale: host.runtimeDisplay?.scale,
    });

    const placement = await client.placeInteractiveTarget(baseline.interactiveTargetId!, bounds);
    baseline.interactiveWindowId = String(placement.windowId);
    if (phase === 'restore') await client.activateTarget(baseline.interactiveTargetId!).catch(() => {});
    await this._persistContext(baseline);
  }

  async rotateSessionTarget(
    contextId: string,
    sessionId: string,
    hostManager: HostManager,
    runId?: string,
  ): Promise<SessionTargetBinding> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      const key = sessionBindingKey(sessionId, runId);
      const binding = ctx.sessionTargetBindings?.get(key);
      if (!binding) throw new AppError('Session target binding is unavailable', 409, 'SESSION_TARGET_BINDING_MISSING');

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });

      if (!binding.ownsTarget) {
        if ((ctx.sessionTargetBindings?.size || 0) > 1) {
          throw new AppError(
            'The shared baseline target cannot be rotated while another session is active',
            409,
            'SCOPED_TARGET_ROTATION_CONFLICT',
          );
        }

        await this._rotateAutomationTarget(contextId, hostManager);
        const nextTargetId = ctx.interactiveTargetId;
        if (!nextTargetId)

          throw new AppError(
            'Automation target rotation did not return a target',
            409,
            'AUTOMATION_TARGET_ROTATION_FAILED',
          );

        const nextBinding: SessionTargetBinding = { ...binding, targetId: nextTargetId };
        const nextWindowId = ctx.interactiveWindowId || binding.windowId;
        if (nextWindowId !== undefined && nextWindowId !== null) nextBinding.windowId = nextWindowId;
        ctx.sessionTargetBindings?.set(key, nextBinding);
        return { ...nextBinding };
      }

      const replacement = await client.createAgentTarget(ctx.browserContextId!, {
        newWindow: binding.createdDedicatedWindow,
      });

      if (replacement.browserContextId !== ctx.browserContextId) {
        await client.closeTarget(replacement.targetId).catch(() => {});

        throw new AppError(
          'Native agent target does not belong to this BrowserContext',
          409,
          'TARGET_CONTEXT_MISMATCH',
        );
      }

      let windowId: number | string | undefined;
      try {
        if (binding.createdDedicatedWindow) {
          const allocation = hostManager.allocateWindowDisplaySlot(
            ctx.hostId,
            `${contextId}:${key}`,
            binding.slotIndex ?? null,
            {
              allocationMode: binding.ownsContext ? 'isolated' : 'shared',
            },
          );

          if (!allocation)

            throw new AppError(
              'Runtime display capacity is incompatible with the session policy',
              409,
              'RUNTIME_DISPLAY_CAPACITY_INCOMPATIBLE',
            );

          const placement = await client.placeInteractiveTarget(
            replacement.targetId,
            computeCascadedWindowBounds(allocation, binding.stackOrder || allocation.stackOrder),
          );

          windowId = placement.windowId;
        } else {
          const targetWindow = await client.getWindowForTarget(replacement.targetId).catch(() => null);
          if (targetWindow) windowId = targetWindow.windowId;
        }
      } catch (error) {
        await client.closeTarget(replacement.targetId).catch(() => {});
        throw error;
      }

      (ctx.agentTargetIds ??= new Set()).add(replacement.targetId);
      (ctx.knownTargetIds ??= new Set()).add(replacement.targetId);
      const targetWithGen = buildNativeTargetRecord(ctx, replacement, 'agent');
      const createdRevision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, {
        event: 'target_upserted',
        reason: 'session_target_rotated',
        revision: createdRevision,
        target: targetWithGen,
      });

      await client.closeTarget(binding.targetId).catch(() => {});
      ctx.agentTargetIds.delete(binding.targetId);
      ctx.knownTargetIds.delete(binding.targetId);
      ctx.targetRecords?.delete(binding.targetId);
      const destroyedRevision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, {
        event: 'target_destroyed',
        reason: 'session_target_rotated',
        revision: destroyedRevision,
        targetId: binding.targetId,
      });

      const ownedTargetIds = binding.ownedTargetIds ? new Set(binding.ownedTargetIds) : undefined;
      if (ownedTargetIds) {
        ownedTargetIds.delete(binding.targetId);
        ownedTargetIds.add(replacement.targetId);
      }

      const nextBinding: SessionTargetBinding = {
        ...binding,
        ...(ownedTargetIds ? { ownedTargetIds } : {}),
        targetId: replacement.targetId,
        ...(windowId !== undefined ? { windowId } : {}),
      };

      ctx.sessionTargetBindings?.set(key, nextBinding);
      return { ...nextBinding };
    });
  }

  /** Close only a target created through createAgentTarget for this process lifetime. */
  async closeAgentTarget(
    contextId: string,
    targetId: string,
    hostManager: HostManager,
    { runId, sessionId }: { runId?: string; sessionId?: string } = {},
  ): Promise<void> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
      if (!ctx.agentTargetIds?.has(targetId)) {
        const targetInfo = await client.getTargetInfo(targetId).catch(() => null);
        if (targetInfo?.browserContextId && targetInfo.browserContextId !== ctx.browserContextId) {
          throw new AppError('Target no longer belongs to this BrowserContext', 409, 'TARGET_CONTEXT_MISMATCH');
        }

        throw new AppError('Target is not owned by this agent runtime', 403, 'TARGET_NOT_AGENT_OWNED');
      }

      if (sessionId) {
        const binding = ctx.sessionTargetBindings?.get(sessionBindingKey(sessionId, runId));
        const ownsTarget = binding?.ownedTargetIds?.has(targetId) || binding?.targetId === targetId;
        if (!ownsTarget)
          throw new AppError('Target is owned by another browser session', 403, 'TARGET_SESSION_OWNERSHIP_REQUIRED');
      }

      if (ctx.interactiveTargetId === targetId) {
        throw new AppError('Cannot close the primary agent target', 409, 'PRIMARY_TARGET_CLOSE_FORBIDDEN');
      }

      const targetInfo = await client.getTargetInfo(targetId);
      if (!targetInfo || targetInfo.browserContextId !== ctx.browserContextId) {
        throw new AppError('Target no longer belongs to this BrowserContext', 409, 'TARGET_CONTEXT_MISMATCH');
      }

      await client.closeTarget(targetId);
      ctx.agentTargetIds?.delete(targetId);
      ctx.knownTargetIds?.delete(targetId);
      if (sessionId) {
        ctx.sessionTargetBindings?.get(sessionBindingKey(sessionId, runId))?.ownedTargetIds?.delete(targetId);
      }
      const revision = bumpNativeRevision(ctx);
      this._emitNativeEvent(contextId, { event: 'target_destroyed', targetId, revision });
    });
  }

  async listPageTargets(contextId: string, hostManager: HostManager): Promise<DynamicRecord[]> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const host = hostManager.get(ctx.hostId);
    if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

    const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
    return client.listPageTargets(ctx.browserContextId!);
  }

  async clearOriginData(
    contextId: string,
    hostManager: HostManager,
    {
      origin,
      clearCookies = true,
      clearHttpCache = true,
      storageTypes = 'all',
    }: { clearCookies?: boolean; clearHttpCache?: boolean; origin?: string; storageTypes?: string } = {},
  ): Promise<DynamicRecord> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const host = hostManager.get(ctx.hostId);
    if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

    const client = this.nativeClientFactory({ cdpPort: host.cdpPort });

    const result = await client.clearOriginData(ctx.browserContextId!, {
      ...(origin !== undefined ? { origin } : {}),
      clearCookies,
      clearHttpCache,
      storageTypes,
    });

    bumpNativeRevision(ctx);
    await this._persistEvent(contextId, 'origin_data_cleared', { origin, storageTypes });

    return result;
  }

  /**
   * Claim a USER-owned page target as an agent-managed target.
   *
   * Verifies that the target belongs to this context's BrowserContext, then
   * tracks it in agentTargetIds so that subsequent closeAgentTarget calls are
   * authorised. Does NOT change the native owner field (no browser patch call
   * needed — the manager-level ownership model is sufficient for harness use).
   *
   * Phase 2b — called by:
   *   POST /runtime-contexts/:contextId/clean-browser/targets/:targetId/claim
   *
   * @param {string} contextId
   * @param {string} targetId
   * @param {RuntimeHostManager} hostManager
   * @returns {Promise<object>} targetInfo with updated owner field
   */
  async claimTarget(contextId: string, targetId: string, hostManager: HostManager): Promise<DynamicRecord> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      if (ctx.agentTargetIds?.has(targetId) || ctx.interactiveTargetId === targetId) {
        throw new AppError('Target is already claimed', 409, 'TARGET_ALREADY_CLAIMED');
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
      const targetInfo = await client.getTargetInfo(targetId);

      if (!targetInfo) throw new AppError('Target not found in this host', 404, 'TARGET_NOT_FOUND');

      if (targetInfo.browserContextId !== ctx.browserContextId) {
        throw new AppError('Target does not belong to this BrowserContext', 409, 'TARGET_CONTEXT_MISMATCH');
      }

      if (targetInfo.type !== 'page') {
        throw new AppError('Only page targets can be claimed', 400, 'NON_PAGE_TARGET');
      }

      (ctx.agentTargetIds ??= new Set()).add(targetId);

      const result = buildNativeTargetRecord(ctx, targetInfo);
      const revision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, { event: 'target_upserted', target: result, revision, reason: 'claimed' });

      return { ...result, revision };
    });
  }

  /**
   * Atomically set a new primary target for the context.
   *
   * Validates that the target exists in this BrowserContext, increments
   * targetGeneration, updates interactiveTargetId, and emits a
   * 'primary_changed' event to all SSE subscribers.
   *
   * Phase 2b — called by:
   *   POST /runtime-contexts/:contextId/clean-browser/targets/:targetId/primary
   *
   * @param {string} contextId
   * @param {string} targetId
   * @param {RuntimeHostManager} hostManager
   * @returns {Promise<object>} { previousTargetId, nextTargetId, generation }
   */
  async setPrimaryTarget(contextId: string, targetId: string, hostManager: HostManager): Promise<DynamicRecord> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
      const targetInfo = await client.getTargetInfo(targetId);

      if (!targetInfo) throw new AppError('Target not found in this host', 404, 'TARGET_NOT_FOUND');

      if (targetInfo.browserContextId !== ctx.browserContextId) {
        throw new AppError('Target does not belong to this BrowserContext', 409, 'TARGET_CONTEXT_MISMATCH');
      }

      if (targetInfo.type !== 'page') {
        throw new AppError('Only page targets can be set as primary', 400, 'NON_PAGE_TARGET');
      }

      if (!ctx.agentTargetIds?.has(targetId) && ctx.interactiveTargetId !== targetId) {
        throw new AppError('Target is not owned by this agent runtime', 403, 'TARGET_NOT_AGENT_OWNED');
      }

      const previousTargetId = ctx.interactiveTargetId;
      ctx.interactiveTargetId = targetId;
      (ctx.agentTargetIds ??= new Set()).add(targetId);
      if (previousTargetId) {
        ctx.agentTargetIds.add(previousTargetId);
      }
      const revision = bumpNativeRevision(ctx);

      const primary = buildNativeTargetRecord(ctx, targetInfo);
      let demoted = null;
      if (previousTargetId) {
        const prevTargetInfo = await client.getTargetInfo(previousTargetId).catch(() => null);
        if (prevTargetInfo) {
          demoted = buildNativeTargetRecord(ctx, prevTargetInfo);
        }
      }

      const change = {
        demoted,
        primary,
      };

      this._emitNativeEvent(contextId, { event: 'primary_changed', change, revision });

      return { change, revision };
    });
  }

  /**
   * Replace a failed primary without exposing the intermediate state to another
   * caller.  The replacement is created and promoted while the context lock is
   * held; the retired target is then destroyed before the lock is released.
   */
  async replacePrimaryTarget(
    contextId: string,
    { failedTargetId, reason }: { failedTargetId: string; reason: string },
    hostManager: HostManager,
  ): Promise<DynamicRecord> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      if (!failedTargetId || failedTargetId !== ctx.interactiveTargetId) {
        throw new AppError(
          'Only the current primary target can be replaced',
          409,
          'PRIMARY_REPLACEMENT_TARGET_INVALID',
        );
      }

      if (!['renderer_detached', 'target_crashed', 'identity_mismatch'].includes(reason)) {
        throw new AppError('Unsupported primary replacement reason', 400, 'PRIMARY_REPLACEMENT_REASON_INVALID');
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({
        cdpPort: host.cdpPort,
        displayScale: host.runtimeDisplay?.scale,
      });

      const failedInfo = await client.getTargetInfo(failedTargetId);
      if (!failedInfo || failedInfo.browserContextId !== ctx.browserContextId) {
        throw new AppError(
          'Failed primary target does not belong to this BrowserContext',
          409,
          'TARGET_CONTEXT_MISMATCH',
        );
      }

      const replacementInfo = await client.createAgentTarget(ctx.browserContextId!);
      if (!replacementInfo?.targetId || replacementInfo.browserContextId !== ctx.browserContextId) {
        throw new AppError(
          'Native replacement target does not belong to this BrowserContext',
          409,
          'TARGET_CONTEXT_MISMATCH',
        );
      }

      (ctx.agentTargetIds ??= new Set()).add(replacementInfo.targetId);
      (ctx.knownTargetIds ??= new Set()).add(replacementInfo.targetId);
      const previousPrimaryTargetId = ctx.interactiveTargetId;
      ctx.interactiveTargetId = replacementInfo.targetId;
      const replacement = buildNativeTargetRecord(ctx, replacementInfo, 'recovery');
      const demoted = buildNativeTargetRecord(ctx, failedInfo);
      const viewer = hostManager.getContextViewer?.(contextId) || null;
      if (viewer?.slot && ctx.selectedViewerTargetId === failedTargetId) {
        const placement = await client.placeInteractiveTarget(replacementInfo.targetId, viewer.slot);
        await client.activateTarget(replacementInfo.targetId);
        viewer.windowId = String(placement.windowId);
        ctx.interactiveWindowId = String(placement.windowId);
        ctx.selectedViewerTargetId = replacementInfo.targetId;
        ctx.viewerRevision = Number(ctx.viewerRevision || 0) + 1;

        this._emitNativeEvent(contextId, {
          event: 'viewer_selection_changed',
          revision: ctx.viewerRevision,
          targetId: replacementInfo.targetId,
        });
      }
      const primaryRevision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, {
        reason,
        event: 'primary_changed',
        revision: primaryRevision,
        change: { primary: replacement, demoted },
      });

      await client.closeTarget(failedTargetId);
      ctx.agentTargetIds?.delete(failedTargetId);
      ctx.knownTargetIds?.delete(failedTargetId);
      ctx.targetRecords?.delete(failedTargetId);
      const destroyRevision = bumpNativeRevision(ctx);

      this._emitNativeEvent(contextId, {
        event: 'target_destroyed',
        reason: 'primary_replaced',
        revision: destroyRevision,
        targetId: failedTargetId,
      });

      await this._persistContext(ctx);

      return {
        revision: destroyRevision,
        failed: buildNativeTargetRecord({ ...ctx, interactiveTargetId: failedTargetId }, failedInfo),
        replacement,
        previousPrimaryTargetId,
        nextPrimaryTargetId: replacementInfo.targetId,
      };
    });
  }

  /** Update the native viewer selection without changing agent ownership. */
  async setViewerTarget(contextId: string, targetId: string, hostManager: HostManager): Promise<DynamicRecord> {
    return this._withInteractiveLock(contextId, async () => {
      const ctx = this.contexts.get(contextId);
      if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
        throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
      }

      if (targetId === null) {
        ctx.selectedViewerTargetId = null;
        const revision = Number(ctx.viewerRevision || 0) + 1;
        ctx.viewerRevision = revision;
        this._emitNativeEvent(contextId, { event: 'viewer_selection_changed', targetId: null, revision });

        return { targetId: null, revision };
      }

      const host = hostManager.get(ctx.hostId);
      if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

      const client = this.nativeClientFactory({
        cdpPort: host.cdpPort,
        displayScale: host.runtimeDisplay?.scale,
      });

      const target = await client.getTargetInfo(targetId);
      if (!target) throw new AppError('Target not found', 404, 'TARGET_NOT_FOUND');

      if (target.browserContextId !== ctx.browserContextId) {
        throw new AppError('Target does not belong to this BrowserContext', 409, 'TARGET_CONTEXT_MISMATCH');
      }

      const viewer = hostManager.getContextViewer?.(contextId) || null;
      if (viewer?.slot) {
        const placement = await client.placeInteractiveTarget(targetId, viewer.slot);
        await client.activateTarget(targetId);
        viewer.windowId = String(placement.windowId);
        ctx.interactiveWindowId = String(placement.windowId);
      }
      ctx.selectedViewerTargetId = targetId;
      const revision = Number(ctx.viewerRevision || 0) + 1;
      ctx.viewerRevision = revision;
      this._emitNativeEvent(contextId, { event: 'viewer_selection_changed', targetId, revision });

      return { targetId, revision };
    });
  }

  async followUserCreatedViewerTarget(
    contextId: string,
    targetId: string,
    hostManager: HostManager,
  ): Promise<DynamicRecord | null> {
    const ctx = this.contexts.get(contextId);
    const viewer = hostManager.getContextViewer?.(contextId) || null;
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE || !viewer) return null;
    if (ctx.selectedViewerTargetId === targetId) return { targetId, revision: Number(ctx.viewerRevision || 0) };

    return this.setViewerTarget(contextId, targetId, hostManager);
  }

  async restoreViewerPrimaryAfterTargetDestroyed(
    contextId: string,
    targetId: string,
    hostManager: HostManager,
  ): Promise<DynamicRecord | null> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE || ctx.selectedViewerTargetId !== targetId) return null;
    if (!ctx.interactiveTargetId || ctx.interactiveTargetId === targetId) return null;

    return this.setViewerTarget(contextId, ctx.interactiveTargetId, hostManager);
  }

  async getRuntimeMetrics(contextId: string, hostManager: HostManager): Promise<DynamicRecord> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const targets = await this.listPageTargets(contextId, hostManager);

    return {
      nativeTargetCount: targets.length,
      targetRecordCount: ctx.targetRecords?.size || 0,
      agentTargetIdCount: ctx.agentTargetIds?.size || 0,
      quarantinedTargetCount: ctx.quarantinedTargetIds?.size || 0,
      activeSseListeners: [...(this._nativeEventListenerKinds.get(contextId)?.values() ?? [])].filter(
        (kind) => kind === 'sse',
      ).length,
      activeCdpConnections: 0,
    };
  }

  enableRestoreBarrier(contextId: string): void {
    if (this._testRestoreBarriers.has(contextId)) {
      throw new AppError('Restore barrier is already armed', 409, 'RESTORE_BARRIER_ALREADY_ARMED');
    }

    let release: () => void = () => {};
    let markReached: () => void = () => {};

    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });

    const reached = new Promise<void>((resolve) => {
      markReached = resolve;
    });

    this._testRestoreBarriers.set(contextId, { reached: false, markReached, reachedPromise: reached, release, wait });
  }

  async releaseRestoreBarrier(contextId: string): Promise<void> {
    const barrier = this._testRestoreBarriers.get(contextId);
    if (!barrier) throw new AppError('Restore barrier not found', 404, 'RESTORE_BARRIER_NOT_FOUND');

    barrier.release();
    this._testRestoreBarriers.delete(contextId);
    await this._testRestoreOperations.get(contextId)?.completion;
  }

  async _waitForRestoreBarrier(contextId: string): Promise<void> {
    const barrier = this._testRestoreBarriers.get(contextId);
    if (!barrier) return;

    barrier.reached = true;
    barrier.markReached();
    await barrier.wait;
  }

  /**
   * Test-only restore seam. It uses the same native-target scan and delayed
   * metadata commit boundary as process rehydration, while retaining the exact
   * test-owned target provenance that is intentionally not persisted in the
   * production context schema.
   */
  async beginTestSessionRestore(contextId: string, hostManager: HostManager): Promise<DynamicRecord> {
    if (this._testRestoreOperations.has(contextId)) {
      throw new AppError('Session restore is already running', 409, 'SESSION_RESTORE_IN_PROGRESS');
    }

    if (!this._testRestoreBarriers.has(contextId)) {
      throw new AppError('Restore barrier must be armed before restore', 409, 'RESTORE_BARRIER_REQUIRED');
    }

    const original = this.contexts.get(contextId);
    if (!original || original.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const host = hostManager.get(original.hostId);
    if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

    const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
    const targets = await client.listPageTargets(original.browserContextId!);
    const targetIds = new Set(targets.map((target) => target.targetId));
    if (!original.interactiveTargetId || !targetIds.has(original.interactiveTargetId)) {
      throw new AppError('Restore scan did not find the primary target', 409, 'RESTORE_PRIMARY_TARGET_MISSING');
    }

    const restored: RuntimeContext = {
      ...original,
      agentTargetIds: new Set([...(original.agentTargetIds ?? [])].filter((targetId) => targetIds.has(targetId))),
      knownTargetIds: new Set(targetIds),
      targetRecords: new Map(
        [...(original.targetRecords ?? [])]
          .filter(([targetId]) => targetIds.has(targetId))
          .map(([targetId, record]) => [targetId, { ...record }]),
      ),
      quarantinedTargetIds: new Map(original.quarantinedTargetIds ?? []),
    };

    this.contexts.delete(contextId);
    this.leaseManager.decrement(original.hostId);
    this._testRestoringContextIds.add(contextId);

    const completion = (async () => {
      try {
        await this._waitForRestoreBarrier(contextId);
        this.contexts.set(contextId, restored);
        this.leaseManager.increment(restored.hostId);
      } catch (error) {
        this.contexts.set(contextId, original);
        this.leaseManager.increment(original.hostId);
        throw error;
      } finally {
        this._testRestoringContextIds.delete(contextId);
        this._testRestoreOperations.delete(contextId);
      }
    })();

    this._testRestoreOperations.set(contextId, { completion, targetIds });

    await this._testRestoreBarriers.get(contextId)!.reachedPromise;

    return { contextId, targetCount: targetIds.size, barrierReached: true };
  }

  /**
   * Subscribe to native target lifecycle events for a context.
   *
   * The listener is called synchronously with an event object of the form:
   *   { event: "target_upserted" | "target_destroyed" | "primary_changed" | "viewer_selection_changed", ... }
   *
   * Phase 2b — used by:
   *   GET /runtime-contexts/:contextId/clean-browser/events (SSE route)
   *
   * @param {string} contextId
   * @param {(event: object) => void} listener
   * @returns {() => void} unsubscribe function
   */
  subscribeNativeEvents(
    contextId: string,
    listener: NativeEventListener,
    { kind = 'internal' }: { kind?: string } = {},
  ): () => void {
    if (!this._nativeEventListeners.has(contextId)) {
      this._nativeEventListeners.set(contextId, new Set());
      this._nativeEventListenerKinds.set(contextId, new Map());
    }
    this._nativeEventListeners.get(contextId)!.add(listener);
    this._nativeEventListenerKinds.get(contextId)!.set(listener, kind);

    return () => {
      const set = this._nativeEventListeners.get(contextId);
      const kinds = this._nativeEventListenerKinds.get(contextId);
      if (set) {
        set.delete(listener);
        kinds?.delete(listener);
        if (set.size === 0) this._nativeEventListeners.delete(contextId);
        if (kinds?.size === 0) this._nativeEventListenerKinds.delete(contextId);
      }
    };
  }

  /**
   * Emit a native target lifecycle event to all active SSE subscribers.
   * All mutations that change visible target state (ensureAutomationTarget,
   * claimTarget, setPrimaryTarget, closeAgentTarget, rotateAutomationTarget)
   * should call this so SSE clients stay current without polling.
   *
   * @param {string} contextId
   * @param {object} event
   */
  _emitNativeEvent(contextId: string, event: DynamicRecord): void {
    const listeners = this._nativeEventListeners.get(contextId);
    if (!listeners || listeners.size === 0) return;

    for (const fn of listeners) {
      try {
        fn(event);
      } catch {
        // Never let a subscriber crash the mutation path.
      }
    }
  }

  async _withInteractiveLock<T>(contextId: string, operation: () => T | Promise<T>): Promise<T> {
    const previous = this._interactiveLocks.get(contextId) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this._interactiveLocks.set(contextId, current);
    try {
      return await current;
    } finally {
      if (this._interactiveLocks.get(contextId) === current) this._interactiveLocks.delete(contextId);
    }
  }

  async _withHostInteractiveLock<T>(hostId: string | null, operation: () => T | Promise<T>): Promise<T> {
    if (!hostId) return operation();

    const previous = this._hostInteractiveLocks.get(hostId) || Promise.resolve();
    const current = previous.catch(() => {}).then(operation);
    this._hostInteractiveLocks.set(hostId, current);
    try {
      return await current;
    } finally {
      if (this._hostInteractiveLocks.get(hostId) === current) this._hostInteractiveLocks.delete(hostId);
    }
  }

  async _ensureAutomationTarget(
    contextId: string,
    hostManager: HostManager,
    { freshTarget = false }: { freshTarget?: boolean } = {},
  ): Promise<RuntimeContextShape> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const host = hostManager.get(ctx.hostId);
    if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

    const quarantinedTargetIds = ctx.quarantinedTargetIds || new Map();

    const client = this.nativeClientFactory({
      cdpPort: host.cdpPort,
      displayScale: host.runtimeDisplay?.scale,
    });

    ctx.quarantinedTargetIds = quarantinedTargetIds;
    const isQuarantined = (candidateTargetId: string | null) =>
      candidateTargetId ? quarantinedTargetIds.has(candidateTargetId) : false;
    const previousInteractiveTargetId = ctx.interactiveTargetId || null;
    let hadStaleInteractiveTarget = false;
    let targetId = !freshTarget && !isQuarantined(ctx.interactiveTargetId) ? ctx.interactiveTargetId : null;
    let cleanupTargetIds: string[] = [];
    let targetSelection: RuntimeTargetSelection | null = null;
    if (!freshTarget && targetId && typeof client.getTargetInfo === 'function') {
      const targetInfo = await client.getTargetInfo(targetId).catch(() => null);
      const isNonPageTarget = Boolean(targetInfo?.type && targetInfo.type !== 'page');

      const isDifferentContext = Boolean(
        targetInfo?.browserContextId && ctx.browserContextId && targetInfo.browserContextId !== ctx.browserContextId,
      );

      if (targetInfo && isNonPageTarget && !isDifferentContext && typeof client.listPageTargets === 'function') {
        const pageTargets = await client.listPageTargets(ctx.browserContextId!).catch(() => []);
        const reconciliation = reconcilePageTarget(targetInfo, pageTargets, ctx.browserContextId!);
        if (reconciliation?.target?.targetId) {
          targetId = reconciliation.target.targetId;
          ctx.interactiveTargetId = targetId;
          ctx.interactiveWindowId = null;

          targetSelection = {
            previousTargetId: typeof targetInfo.targetId === 'string' ? targetInfo.targetId : null,
            reason: reconciliation.reason,
            selectedTargetId: targetId,
          };
        } else {
          targetId = null;
          ctx.interactiveTargetId = null;
          ctx.interactiveWindowId = null;
        }
      } else if (!targetInfo || isDifferentContext || isLegacySessionMarker(targetInfo)) {
        if (isLegacySessionMarker(targetInfo) && !isDifferentContext) {
          await client.closeTarget(targetId).catch(() => {});
        } else if (!targetInfo) {
          hadStaleInteractiveTarget = true;
        }
        targetId = null;
        ctx.interactiveTargetId = null;
        ctx.interactiveWindowId = null;
      } else if (targetInfo.type === 'page') {
        targetSelection =
          ctx.lastAutomationTargetSelection?.selectedTargetId === targetId
            ? ctx.lastAutomationTargetSelection
            : {
                previousTargetId: typeof targetInfo.targetId === 'string' ? targetInfo.targetId : null,
                reason: 'existing_page_target',
                selectedTargetId: targetId,
              };
      }
    }
    if (!freshTarget && !targetId && typeof client.listPageTargets === 'function') {
      // ensureAutomationTarget is always called lazily (from openInteractive / AI agent),
      // never immediately after restart — Session Restore is guaranteed to be complete
      // by this point, so a single CDP query is sufficient.
      const targets = await client.listPageTargets(ctx.browserContextId!).catch(() => []);
      const newTabMatch = targets.find((target) => !isQuarantined(target.targetId) && isNewTabTarget(target));
      const fallbackMatch = targets.find((target) => !isQuarantined(target.targetId) && !isLegacySessionMarker(target));

      const selectedViewerMatch =
        ctx.selectedViewerTargetId &&
        targets.find((target) => !isQuarantined(target.targetId) && target.targetId === ctx.selectedViewerTargetId);

      const httpMatch = targets.find(
        (target) => !isQuarantined(target.targetId) && /^https?:\/\//i.test(String(target?.url || '')),
      );

      const reusableTarget = hadStaleInteractiveTarget
        ? selectedViewerMatch || newTabMatch || httpMatch || fallbackMatch
        : selectedViewerMatch || httpMatch || newTabMatch || fallbackMatch;

      if (reusableTarget?.targetId) {
        targetId = reusableTarget.targetId;

        cleanupTargetIds = targets
          .filter((target) => target.targetId !== targetId && isNewTabTarget(target))
          .map((target) => target.targetId);

        ctx.interactiveTargetId = targetId;

        targetSelection = {
          previousTargetId: null,
          reason: 'selected_existing_page_target',
          selectedTargetId: targetId,
        };
      }
    }
    if (!targetId) {
      const marker = `BotZVN Session ${ctx.id}`;
      const initialUrl = !ctx.warmupDone && !freshTarget ? 'chrome://botzvn/' : 'chrome://newtab/';
      const target = await client.createInteractiveTarget(ctx.browserContextId!, marker, initialUrl);
      targetId = typeof target.targetId === 'string' ? target.targetId : null;
      if (!targetId) throw new Error('Chromium did not return an automation target ID');

      ctx.interactiveTargetId = targetId;
      ctx.warmupDone = true;
      (ctx.agentTargetIds ??= new Set()).add(targetId);
      bumpNativeRevision(ctx);

      targetSelection = {
        previousTargetId: freshTarget ? previousInteractiveTargetId : null,
        reason: freshTarget ? 'created_fresh_session_target' : 'created_renderer_page_target',
        selectedTargetId: targetId,
      };

      if (freshTarget) {
        const staleTargets = new Set<string>();
        if (
          previousInteractiveTargetId &&
          previousInteractiveTargetId !== targetId &&
          !isQuarantined(previousInteractiveTargetId) &&
          isAgentOwnedTarget(ctx, previousInteractiveTargetId, previousInteractiveTargetId)
        ) {
          staleTargets.add(previousInteractiveTargetId);
        }
        for (const agentTargetId of ctx.agentTargetIds || []) {
          if (agentTargetId && agentTargetId !== targetId && !isQuarantined(agentTargetId)) {
            staleTargets.add(agentTargetId);
          }
        }
        if (typeof client.listPageTargets === 'function') {
          const existingTargets = await client.listPageTargets(ctx.browserContextId!).catch(() => []);
          for (const existingTarget of existingTargets) {
            const existingId = existingTarget?.targetId;
            const sameContext =
              !existingTarget?.browserContextId || existingTarget.browserContextId === ctx.browserContextId;
            if (
              existingId &&
              existingId !== targetId &&
              sameContext &&
              !isQuarantined(existingId) &&
              isAgentOwnedTarget(ctx, existingId, previousInteractiveTargetId)
            ) {
              staleTargets.add(existingId);
            }
          }
        }
        for (const staleId of staleTargets) {
          cleanupTargetIds.push(staleId);
          ctx.agentTargetIds?.delete(staleId);
          ctx.knownTargetIds?.delete(staleId);
          ctx.targetRecords?.delete(staleId);
        }
      } else {
        const postTargets =
          typeof client.listPageTargets === 'function'
            ? await client.listPageTargets(ctx.browserContextId!).catch(() => [])
            : [];

        const realRestoredTarget = postTargets.find(
          (t) => !isQuarantined(t.targetId) && /^https?:\/\//i.test(String(t?.url || '')),
        );

        if (realRestoredTarget?.targetId) {
          cleanupTargetIds.push(targetId);
          ctx.agentTargetIds?.delete(targetId);
          targetId = realRestoredTarget.targetId;
          ctx.interactiveTargetId = targetId;

          targetSelection = {
            previousTargetId: typeof target.targetId === 'string' ? target.targetId : null,
            reason: 'selected_restored_page_target',
            selectedTargetId: targetId,
          };
        } else {
          const extraNewTabs = postTargets
            .filter((t) => t.targetId !== targetId && !isQuarantined(t.targetId) && isNewTabTarget(t))
            .map((t) => t.targetId);

          cleanupTargetIds.push(...extraNewTabs);
        }
      }
    }
    const viewer = hostManager?.getContextViewer?.(ctx.id) || null;

    const preferredSlotIndex = ctx.displaySlot?.index;

    const shouldAllocateContextSlot = ctx.storageMode === 'persistent';

    const slot =
      viewer?.slot ||
      ctx.displaySlot ||
      (shouldAllocateContextSlot
        ? hostManager?.allocateContextDisplaySlot?.(ctx.hostId, ctx.id, preferredSlotIndex)
        : null);

    if (slot && targetId && typeof client.placeInteractiveTarget === 'function') {
      try {
        const placement = await client.placeInteractiveTarget(targetId, slot);
        ctx.interactiveWindowId = String(placement.windowId);
        ctx.displaySlot = slot;
        if (freshTarget && viewer) {
          viewer.windowId = String(placement.windowId);
          ctx.selectedViewerTargetId = targetId;
          ctx.viewerRevision = Number(ctx.viewerRevision || 0) + 1;

          this._emitNativeEvent(ctx.id, {
            targetId,
            event: 'viewer_selection_changed',
            revision: ctx.viewerRevision,
          });
        }
      } catch (placeErr) {
        logger.warn(`[ContextManager] Failed to place automation target in display slot: ${getErrorMessage(placeErr)}`);
      }
    }
    if (freshTarget && targetId && typeof client.activateTarget === 'function') {
      await client.activateTarget(targetId).catch(() => {});
    }
    if (targetSelection) {
      ctx.lastAutomationTargetSelection = targetSelection;
    }
    await this._persistContext(ctx);

    await Promise.all(
      cleanupTargetIds.map((orphanTargetId) =>
        client.closeTarget(orphanTargetId).catch((err) => {
          logger.warn(
            `[ContextManager] Failed to close recovered orphan target context=${ctx.id}:`,
            getErrorMessage(err),
          );
        }),
      ),
    );

    const result = this.publicContext(ctx);
    return targetSelection ? { ...result, automationTargetSelection: targetSelection } : result;
  }

  async _rotateAutomationTarget(contextId: string, hostManager: HostManager): Promise<DynamicRecord> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const host = hostManager.get(ctx.hostId);
    if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

    const marker = `BotZVN Session ${ctx.id}`;

    const client = this.nativeClientFactory({
      cdpPort: host.cdpPort,
      displayScale: host.runtimeDisplay?.scale,
    });

    const target = await client.createInteractiveTarget(ctx.browserContextId!, marker);
    const targetId = typeof target.targetId === 'string' ? target.targetId : null;
    if (!targetId) throw new Error('Chromium did not return a replacement automation target ID');

    ctx.interactiveTargetId = targetId;
    (ctx.agentTargetIds ??= new Set()).add(targetId);

    const viewer = hostManager.getContextViewer?.(ctx.id) || null;
    const slot = viewer?.slot || ctx.displaySlot;
    if (slot) {
      const placement = await client.placeInteractiveTarget(targetId, slot!);
      ctx.interactiveWindowId = String(placement.windowId);
      ctx.displaySlot = slot;
      if (viewer) {
        viewer.windowId = String(placement.windowId);
        ctx.selectedViewerTargetId = targetId;
        ctx.viewerRevision = Number(ctx.viewerRevision || 0) + 1;

        this._emitNativeEvent(ctx.id, {
          targetId,
          event: 'viewer_selection_changed',
          revision: ctx.viewerRevision,
        });
      }
    } else {
      ctx.interactiveWindowId = null;
    }
    await client.activateTarget(targetId);
    bumpNativeRevision(ctx);
    await this._persistContext(ctx);

    return this.publicContext(ctx);
  }

  async _openInteractive(contextId: string, hostManager: HostManager): Promise<DynamicRecord> {
    const ctx = this.contexts.get(contextId);
    if (!ctx || ctx.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError('Context is not active', 409, 'CONTEXT_NOT_ACTIVE');
    }

    const host = hostManager.get(ctx.hostId);
    if (!host) throw new AppError('Host not found for context', 502, 'HOST_NOT_FOUND');

    const slot = hostManager.allocateContextDisplaySlot(ctx.hostId, ctx.id, ctx.displaySlot?.index);
    let targetId = null;

    const client = this.nativeClientFactory({
      cdpPort: host.cdpPort,
      displayScale: host.runtimeDisplay?.scale,
    });

    try {
      const automationContext = await this._ensureAutomationTarget(contextId, hostManager);
      targetId = automationContext.interactiveTargetId || null;
      if (!targetId) throw new AppError('Automation target is unavailable', 409, 'AUTOMATION_TARGET_UNAVAILABLE');

      const placement = await client.placeInteractiveTarget(targetId, slot!);
      await client.activateTarget?.(targetId);
      const viewer = await hostManager.startContextViewer(ctx.hostId, ctx.id, slot, placement.windowId);
      const viewerTargetChanged = ctx.selectedViewerTargetId !== targetId;
      ctx.interactionMode = 'interactive';
      ctx.interactiveTargetId = targetId;
      ctx.selectedViewerTargetId = targetId;
      if (viewerTargetChanged) ctx.viewerRevision = Number(ctx.viewerRevision || 0) + 1;
      ctx.interactiveWindowId =
        viewer.windowId === null || viewer.windowId === undefined ? null : String(viewer.windowId);
      ctx.displaySlot = viewer.slot;
      await this._persistContext(ctx);
      if (viewerTargetChanged) {
        this._emitNativeEvent(ctx.id, {
          targetId,
          event: 'viewer_selection_changed',
          revision: ctx.viewerRevision,
        });
      }
      return this.publicContext(ctx);
    } catch (err) {
      await hostManager.stopContextViewer(ctx.id).catch(() => {});
      hostManager.releaseContextDisplaySlot(ctx.id);
      ctx.interactiveWindowId = null;
      ctx.displaySlot = null;
      if (/Failed to find browser context with id/i.test(getErrorMessage(err))) {
        throw new AppError(
          'Persistent browser context is no longer loaded. Recreate the session.',
          409,
          'CONTEXT_BROWSER_CONTEXT_STALE',
          { retryable: false },
        );
      }

      throw err;
    }
  }

  /**
   * Rotate to a new context.  Creates the replacement first, then disposes the
   * old one according to policy.
   *
   * @param {string} contextId - Existing context to replace.
   * @param {object} host - RuntimeHost.
   * @param {object} nextSpec - contextSpec for the replacement.
   * @param {'immediate'|'drain'|'force'} [policy='immediate']
   */
  async rotateContext(
    contextId: string,
    host: RuntimeHost,
    nextSpec: DynamicRecord,
    policy = 'immediate',
  ): Promise<DynamicRecord> {
    const old = this.contexts.get(contextId);
    if (!old) {
      throw new AppError(`Context ${contextId} not found`, 404, 'CONTEXT_NOT_FOUND');
    }

    if (old.state !== CONTEXT_STATES.ACTIVE) {
      throw new AppError(`Context ${contextId} is not active (state=${old.state})`, 409, 'CONTEXT_NOT_ACTIVE');
    }

    const next = await this.createContext(host, nextSpec as ContextSpec);

    if (policy === 'force') {
      await this.disposeContext(contextId, 'rotated_force');
    } else if (policy === 'drain') {
      await this.drainContext(contextId, 'rotated_drain');
    } else {
      await this.disposeContext(contextId, 'rotated_immediate');
    }

    return next;
  }

  /**
   * Transition a context to draining — it will no longer receive new work
   * but existing page activity is allowed to complete.
   *
   * @param {string} contextId
   * @param {string} [reason='drain_requested']
   */
  async drainContext(contextId: string, reason = 'drain_requested'): Promise<void> {
    const ctx = this.contexts.get(contextId);
    if (!ctx) throw new AppError(`Context ${contextId} not found`, 404, 'CONTEXT_NOT_FOUND');

    if (ctx.state !== CONTEXT_STATES.ACTIVE) return;

    this._setState(ctx, CONTEXT_STATES.DRAINING);
    await this._persistEvent(contextId, 'context_draining', { actor: reason });
    logger.info(`[ContextManager] Draining context=${contextId}`);
  }

  /**
   * Stop a context gracefully.
   * - Persistent context: releases the Chromium BrowserContext lease (data kept on disk)
   *   and transitions to STOPPED so it can be restarted later.
   * - Ephemeral context: disposed immediately (data erased).
   *
   * @param {string} contextId
   * @param {string} [reason='stop_requested']
   */
  async stopContext(contextId: string, reason = 'stop_requested'): Promise<void> {
    const ctx = this.contexts.get(contextId);
    if (!ctx) throw new AppError(`Context ${contextId} not found`, 404, 'CONTEXT_NOT_FOUND');

    if (ctx.state !== CONTEXT_STATES.ACTIVE && ctx.state !== CONTEXT_STATES.DRAINING) return;

    if (ctx.storageMode !== 'persistent') {
      // Ephemeral: dispose immediately, no data to keep.
      await this.disposeContext(contextId, reason);

      return;
    }

    // Persistent: release Chromium lease but keep contextId/storageKey in DB.
    if (ctx.browserContextId && ctx._cdpPort) {
      try {
        const client = this.nativeClientFactory({ cdpPort: ctx._cdpPort });

        // Close ALL page targets in this context before releasing the profile lease.
        // Only closing the tracked interactiveTargetId leaves untracked tabs (e.g.
        // from Session Restore) alive in the in-memory profile, causing them to
        // accumulate across stop/restart cycles.
        let closedTargetCount = 0;
        if (typeof client.listPageTargets === 'function') {
          const targets = await client.listPageTargets(ctx.browserContextId!).catch(() => []);
          closedTargetCount = targets.length;
          await Promise.allSettled(targets.map((t) => client.closeTarget(t.targetId).catch(() => {})));
        } else if (ctx.interactiveTargetId) {
          closedTargetCount = 1;
          await client.closeTarget(ctx.interactiveTargetId).catch(() => {});
        }

        // Settle window for Chromium's LocalStorage write-behind flush.
        //
        // Blink's LocalStorageDatabaseAdapter defers LevelDB commits with a
        // ~1 second timer (kCommitDefaultDelay). Target.closeTarget returns once
        // the browser-side target record is removed, but the renderer may still
        // have pending LevelDB writes that haven't reached disk.
        //
        // Releasing the Profile keep-alive (disposeBrowserContext → ReleaseLease)
        // immediately after closeTarget can cause Profile unload to race with the
        // deferred LevelDB flush. If the flush loses, LevelDB recovers to its
        // previous committed state on the next mount, while Cookies (SQLite,
        // written synchronously) already reflect the newer UUID — producing the
        // localStorage / Cookie desync that causes Shopee 90309999 traffic errors.
        //
        // A 1 200 ms settle gives the LevelDB commit timer time to fire and the
        // renderer's storage thread to complete the write before we unload the Profile.
        if (closedTargetCount > 0) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }

        ctx.interactiveTargetId = null;
        ctx.interactiveWindowId = null;
        await client.disposeBrowserContext(ctx.browserContextId!);
      } catch (err) {
        logger.warn(
          `[ContextManager] disposeBrowserContext error on stop for context=${contextId}:`,
          getErrorMessage(err),
        );
      }
    }

    this._setState(ctx, CONTEXT_STATES.STOPPED);
    ctx.stoppedAt = new Date().toISOString();
    ctx.displaySlot = null;
    ctx.selectedViewerTargetId = null;
    ctx.lastAutomationTargetSelection = null;

    const pendingTargetUpserts = ctx.pendingTargetUpserts;
    if (pendingTargetUpserts && pendingTargetUpserts.size > 0) {
      for (const { timeout } of pendingTargetUpserts.values()) clearTimeout(timeout);
      pendingTargetUpserts.clear();
    }

    ctx.targetRecords?.clear?.();
    ctx.agentTargetIds?.clear?.();
    ctx.knownTargetIds?.clear?.();
    ctx.quarantinedTargetIds?.clear?.();

    this.leaseManager.decrement(ctx.hostId);
    // Keep context in in-memory map so it can be listed and restarted.
    // Remove host binding since the host may stop later.

    await this._persistContextStop(ctx);
    await this._persistEvent(contextId, 'context_stopped', { actor: reason });
    await this._onContextStopped?.(this.publicContext(ctx));
    logger.info(`[ContextManager] Stopped context=${contextId} reason=${reason}`);
  }

  /**
   * Restart a previously stopped persistent context inside a new (or existing) host.
   *
   * @param {string} contextId
   * @param {object} host - RuntimeHost (must be in 'ready' state)
   * @param {object} profile - Full profile record (used to recompile fingerprint)
   * @param {object} [override={}] - Optional fingerprint/proxy overrides
   */
  async restartContext(
    contextId: string,
    host: RuntimeHost,
    profile: DynamicRecord,
    override: DynamicRecord = {},
  ): Promise<RuntimeContextShape> {
    const ctx = this.contexts.get(contextId);
    if (!ctx) throw new AppError(`Context ${contextId} not found`, 404, 'CONTEXT_NOT_FOUND');

    if (ctx.state !== CONTEXT_STATES.STOPPED) {
      throw new AppError(`Context ${contextId} is not stopped (state=${ctx.state})`, 409, 'CONTEXT_NOT_STOPPED');
    }

    if (!this.leaseManager.hasCapacity(host.id)) {
      throw new AppError('Runtime host has reached its context limit', 429, 'HOST_CONTEXT_LIMIT');
    }

    const displaySlot = host.displaySlots
      ? assignDisplaySlot(host.displaySlots, contextId, ctx.displaySlot?.index)
      : null;

    ctx.hostId = host.id;
    ctx.displaySlot = displaySlot;
    ctx.stoppedAt = null;
    ctx._cdpPort = host.cdpPort;
    this._setState(ctx, CONTEXT_STATES.NATIVE_CREATING);

    try {
      await this.persistentStorageRemountPreparer?.(profile as RuntimeProfile, contextId);

      const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
      // storageKey = contextId (the UUID is stable across restarts)
      const { browserContextId, nativeFingerprint, configDigest, proxyDigest } = await client.createBrowserContext(
        profile,
        override,
        contextId,
      );

      ctx.browserContextId = browserContextId;
      ctx.fingerprintDigest = configDigest;
      ctx.proxyDigest = proxyDigest;
      ctx.nativeFingerprint = nativeFingerprint;
      ctx.warmupDone = true;
      ctx.activatedAt = new Date().toISOString();

      this._setState(ctx, CONTEXT_STATES.ACTIVE);
      this.leaseManager.increment(host.id);

      await this._persistContext(ctx);
      await this._persistEvent(contextId, 'context_restarted', { configDigest, actor: 'restart' });

      logger.info(
        `[ContextManager] Restarted context=${contextId} host=${host.id} profile=${profile.id} slot=${ctx.displaySlot?.index}`,
      );

      return this.publicContext(ctx);
    } catch (err) {
      if (host.displaySlots) {
        releaseDisplaySlot(host.displaySlots, contextId);
      }
      ctx.displaySlot = null;
      this._setState(ctx, CONTEXT_STATES.STOPPED);
      ctx.browserContextId = null;
      ctx.stoppedAt = new Date().toISOString();
      await this._persistContextStop(ctx);

      await this._persistEvent(contextId, 'context_create_failed', {
        actor: 'restart',
        errorCode: getErrorCode(err),
      });

      throw err;
    }
  }

  /**
   * After a host starts, auto-mount all STOPPED persistent contexts for the given profile.
   * This is the "fast-restart path" — reuses storageKey so Chromium loads data from disk.
   *
   * @param {string} profileId
   * @param {object} host
   * @param {object} profile - Full profile record
   */
  async restartContextsForProfile(
    profileId: string,
    host: RuntimeHost,
    profile: DynamicRecord,
  ): Promise<DynamicRecord[]> {
    await this._hydrateStoppedContextsForProfile(profileId);

    const stoppedContexts = [...this.contexts.values()].filter(
      (c) => c.profileId === profileId && c.state === CONTEXT_STATES.STOPPED && c.storageMode === 'persistent',
    );

    if (stoppedContexts.length === 0) return [];

    logger.info(`[ContextManager] Restarting ${stoppedContexts.length} stopped context(s) for profile=${profileId}`);
    const results = await Promise.allSettled(stoppedContexts.map((ctx) => this.restartContext(ctx.id, host, profile)));
    return results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  }

  async _hydrateStoppedContextsForProfile(profileId: string): Promise<void> {
    if (this.db) {
      try {
        let query = this.db('runtime_contexts').where({ profile_id: profileId });
        if (query && typeof query.whereNot === 'function') {
          query = query.whereNot({ state: 'disposed' });
        }
        const rawRows = await query;
        const rows = Array.isArray(rawRows) ? rawRows : [];
        for (const row of rows) {
          if (this.contexts.has(row.id)) continue;
          // Re-hydrate into memory so restartContext can pick it up
          const ctx: RuntimeContext = {
            _cdpPort: null,
            activatedAt: row.activatedAt ?? row.activated_at ?? null,
            agentTargetIds: new Set<string>(),
            browserContextId: row.browserContextId ?? row.browser_context_id ?? null,
            configVersion: row.configVersion ?? row.config_version ?? 1,
            createdAt: row.createdAt ?? row.created_at ?? new Date().toISOString(),
            displaySlot: null,
            disposedAt: null,
            disposeReason: null,
            expiresAt: row.expiresAt ?? row.expires_at ?? null,
            fingerprintDigest: row.fingerprintDigest ?? row.fingerprint_digest ?? null,
            hostId: row.runtimeHostId ?? row.runtime_host_id ?? '',
            id: row.id,
            interactionMode: row.interactionMode ?? row.interaction_mode ?? 'automation',
            interactiveTargetId: null,
            interactiveWindowId: null,
            leaseOwner: row.leaseOwner ?? row.lease_owner ?? null,
            name: row.name ?? null,
            nativeFingerprint: Boolean(row.browserContextId ?? row.browser_context_id),
            nativeRevision: 0,
            profileId: row.profileId ?? row.profile_id ?? '',
            proxyDigest: row.proxyDigest ?? row.proxy_digest ?? null,
            quarantinedTargetIds: new Map<string, RuntimeTargetQuarantine>(),
            selectedViewerTargetId: null,
            sessionTargetBindings: new Map(),
            state: CONTEXT_STATES.STOPPED,
            stoppedAt: row.stoppedAt ?? row.stopped_at ?? null,
            storageMode: row.storageMode ?? row.storage_mode ?? 'persistent',
            targetRecords: new Map<string, RuntimeTargetRecord>(),
            viewerRevision: 0,
            warmupDone: true,
          };

          this.contexts.set(ctx.id, ctx);
        }
      } catch (err) {
        logger.warn(
          `[ContextManager] Failed to load stopped contexts for profile=${profileId}: ${getErrorMessage(err)}`,
        );
      }
    }
  }

  /**
   * Stop-or-dispose all contexts belonging to a host.
   * - Persistent contexts → STOPPED (data preserved on disk)
   * - Ephemeral contexts → DISPOSED
   *
   * @param {string} hostId
   * @param {string} [reason='host_stopped']
   */
  async stopOrDisposeAllByHost(hostId: string, reason = 'host_stopped'): Promise<void> {
    const contexts = [...this.contexts.values()].filter(
      (c) => c.hostId === hostId && c.state !== CONTEXT_STATES.DISPOSED && c.state !== CONTEXT_STATES.STOPPED,
    );

    await Promise.allSettled(
      contexts.map((c) => {
        if (c.storageMode === 'persistent') {
          return this.stopContext(c.id, reason);
        }

        return this.disposeContext(c.id, reason);
      }),
    );
  }

  /**
   * Stop-or-dispose all contexts belonging to a profile.
   *
   * @param {string} profileId
   * @param {string} [reason='profile_stopped']
   */
  async stopAllByProfile(profileId: string, reason = 'profile_stopped'): Promise<void> {
    const contexts = [...this.contexts.values()].filter(
      (c) => c.profileId === profileId && c.state !== CONTEXT_STATES.DISPOSED && c.state !== CONTEXT_STATES.STOPPED,
    );

    await Promise.allSettled(
      contexts.map((c) => {
        if (c.storageMode === 'persistent') {
          return this.stopContext(c.id, reason);
        }

        return this.disposeContext(c.id, reason);
      }),
    );
  }

  /**
   * Dispose a context immediately — closes the Chromium BrowserContext and
   * removes it from the registry.
   *
   * @param {string} contextId
   * @param {string} [reason='dispose_requested']
   */
  async disposeContext(contextId: string, reason = 'dispose_requested'): Promise<void> {
    let ctx: RuntimeContext | null = this.contexts.get(contextId) ?? null;
    if (!ctx && typeof this.getOrRehydrate === 'function') {
      ctx = await this.getOrRehydrate(contextId);
    }
    if (!ctx) {
      if (this.db) {
        await this._persistContextDispose({
          disposedAt: new Date().toISOString(),
          disposeReason: reason,
          id: contextId,
          state: CONTEXT_STATES.DISPOSED,
        });

        await this._persistEvent(contextId, 'context_disposed', { actor: reason });
      }
      return;
    }

    const wasStopped = ctx.state === CONTEXT_STATES.STOPPED;

    if (ctx.browserContextId && ctx._cdpPort) {
      try {
        const client = this.nativeClientFactory({ cdpPort: ctx._cdpPort });
        if (ctx.interactiveTargetId) {
          await client.closeTarget(ctx.interactiveTargetId).catch(() => {});
          ctx.interactiveTargetId = null;
          ctx.interactiveWindowId = null;
        }
        await client.disposeBrowserContext(ctx.browserContextId!);
      } catch (err) {
        logger.warn(`[ContextManager] disposeBrowserContext error for context=${contextId}:`, getErrorMessage(err));
      }
    }

    ctx.state = CONTEXT_STATES.DISPOSED;
    ctx.disposedAt = new Date().toISOString();
    ctx.disposeReason = reason;

    const pendingTargetUpserts = ctx.pendingTargetUpserts;
    if (pendingTargetUpserts && pendingTargetUpserts.size > 0) {
      for (const { timeout } of pendingTargetUpserts.values()) clearTimeout(timeout);
      pendingTargetUpserts.clear();
    }

    if (!wasStopped) {
      this.leaseManager.decrement(ctx.hostId);
    }
    this.contexts.delete(contextId);

    // Phase 6: notify scheduler so it can auto-drain a saturated host.
    try {
      this._onContextDisposed?.(ctx);
    } catch {
      /* ignore hook errors */
    }

    // Drain SSE subscribers — emit 'context_disposed' first so clients can
    // close their EventSource cleanly, then remove all listeners.
    try {
      this._emitNativeEvent(contextId, { event: 'context_disposed', contextId, reason });
    } catch {
      /* ignore */
    }
    this._nativeEventListeners.delete(contextId);
    this._nativeEventListenerKinds.delete(contextId);

    await this._persistContextDispose(ctx);
    await this._persistEvent(contextId, 'context_disposed', { actor: reason });

    ctx.targetRecords?.clear();
    ctx.agentTargetIds?.clear();
    ctx.knownTargetIds?.clear();
    ctx.quarantinedTargetIds?.clear();
    ctx.lastAutomationTargetSelection = null;

    logger.info(`[ContextManager] Disposed context=${contextId} reason=${reason}`);
  }

  /**
   * Dispose all contexts belonging to a host (called on host stop).
   * @param {string} hostId
   * @param {string} [reason='host_stopped']
   */
  async disposeAllByHost(hostId: string, reason = 'host_stopped'): Promise<void> {
    const ids = [...this.contexts.values()]
      .filter((c) => c.hostId === hostId && c.state !== CONTEXT_STATES.DISPOSED && c.state !== CONTEXT_STATES.STOPPED)
      .map((c) => c.id);

    await Promise.allSettled(ids.map((id) => this.disposeContext(id, reason)));
  }

  /**
   * @param {string} contextId
   * @returns {object|null}
   */
  get(contextId: string): RuntimeContext | null {
    return this.contexts.get(contextId) || null;
  }

  async getOrRehydrate(contextId: string): Promise<RuntimeContext | null> {
    if (this._testRestoringContextIds.has(contextId)) return null;

    const ctx = this.contexts.get(contextId);
    if (ctx) return ctx;

    if (this.db) {
      try {
        const row = await this.db('runtime_contexts').where({ id: contextId }).whereNot({ state: 'disposed' }).first();

        if (row) {
          const persistedInteractiveTargetId = row.interactiveTargetId ?? row.interactive_target_id ?? null;

          const rehydratedContext: RuntimeContext = {
            _cdpPort: null,
            activatedAt: row.activatedAt ?? row.activated_at ?? null,
            agentTargetIds: new Set(persistedInteractiveTargetId ? [persistedInteractiveTargetId] : []),
            browserContextId: row.browserContextId ?? row.browser_context_id ?? null,
            configVersion: row.configVersion ?? row.config_version ?? 1,
            createdAt: row.createdAt ?? row.created_at ?? new Date().toISOString(),
            displaySlot:
              row.displaySlotIndex === null || row.displaySlotIndex === undefined
                ? null
                : {
                    height: Number(row.displaySlotHeight),
                    index: Number(row.displaySlotIndex),
                    width: Number(row.displaySlotWidth),
                    x: Number(row.displaySlotX),
                    y: Number(row.displaySlotY),
                  },
            disposedAt: row.disposedAt ?? row.disposed_at ?? null,
            disposeReason: row.disposeReason ?? row.dispose_reason ?? null,
            expiresAt: row.expiresAt ?? row.expires_at ?? null,
            fingerprintDigest: row.fingerprintDigest ?? row.fingerprint_digest ?? null,
            hostId: row.runtimeHostId ?? row.runtime_host_id ?? '',
            id: row.id,
            interactionMode: row.interactionMode ?? row.interaction_mode ?? 'automation',
            interactiveTargetId: row.interactiveTargetId ?? row.interactive_target_id ?? null,
            interactiveWindowId: row.interactiveWindowId ?? row.interactive_window_id ?? null,
            leaseOwner: row.leaseOwner ?? row.lease_owner ?? null,
            name: row.name ?? null,
            nativeFingerprint: Boolean(row.browserContextId ?? row.browser_context_id),
            nativeRevision: 0,
            profileId: row.profileId ?? row.profile_id ?? '',
            proxyDigest: row.proxyDigest ?? row.proxy_digest ?? null,
            quarantinedTargetIds: new Map(),
            selectedViewerTargetId: null,
            sessionTargetBindings: new Map(),
            state: row.state,
            stoppedAt: row.stoppedAt ?? row.stopped_at ?? null,
            storageMode: row.storageMode ?? row.storage_mode ?? 'persistent',
            targetRecords: new Map(),
            viewerRevision: 0,
            warmupDone: true,
          };

          this.contexts.set(rehydratedContext.id, rehydratedContext);

          return rehydratedContext;
        }
      } catch (err) {
        logger.warn(`[ContextManager] Failed to fetch context ${contextId} from DB: ${getErrorMessage(err)}`);
      }
    }

    return null;
  }

  async renameContext(contextId: string, name: string | null): Promise<DynamicRecord | null> {
    const normalizedId = String(contextId || '').trim();
    if (!normalizedId) return null;

    const ctx = await this.getOrRehydrate(normalizedId);
    if (!ctx || ctx.state === CONTEXT_STATES.DISPOSED) return null;

    const nextName = typeof name === 'string' && name.trim() ? name.trim() : null;
    if (this.db) {
      await this.db('runtime_contexts').where({ id: normalizedId }).update({ name: nextName });
    }

    ctx.name = nextName;
    return this.publicContext(ctx);
  }

  /**
   * @param {string} hostId
   * @returns {object[]}
   */
  listByHost(hostId: string): DynamicRecord[] {
    return [...this.contexts.values()].filter((c) => c.hostId === hostId).map((c) => this.publicContext(c));
  }

  /**
   * @param {string} profileId
   * @returns {object[]}
   */
  listByProfile(profileId: string): DynamicRecord[] {
    return [...this.contexts.values()].filter((c) => c.profileId === profileId).map((c) => this.publicContext(c));
  }

  async listAllByProfile(profileId: string): Promise<DynamicRecord[]> {
    const memoryContexts = new Map(
      [...this.contexts.values()].filter((c) => c.profileId === profileId).map((c) => [c.id, this.publicContext(c)]),
    );

    if (this.db) {
      try {
        const rows = await this.db('runtime_contexts').where({ profile_id: profileId }).whereNot({ state: 'disposed' });

        for (const row of rows) {
          if (memoryContexts.has(row.id)) continue;

          const dbCtx: RuntimeContextShape = {
            activatedAt: row.activated_at ?? row.activatedAt ?? null,
            activeSessionCount: 0,
            browserContextId: row.browser_context_id ?? row.browserContextId ?? null,
            configVersion: row.config_version ?? row.configVersion ?? 1,
            createdAt: row.created_at ?? row.createdAt ?? new Date().toISOString(),
            displaySlot:
              (row.display_slot_index ?? row.displaySlotIndex) === null ||
              (row.display_slot_index ?? row.displaySlotIndex) === undefined
                ? null
                : {
                    height: Number(row.display_slot_height ?? row.displaySlotHeight),
                    index: Number(row.display_slot_index ?? row.displaySlotIndex),
                    width: Number(row.display_slot_width ?? row.displaySlotWidth),
                    x: Number(row.display_slot_x ?? row.displaySlotX),
                    y: Number(row.display_slot_y ?? row.displaySlotY),
                  },
            disposedAt: row.disposed_at ?? row.disposedAt ?? null,
            disposeReason: row.dispose_reason ?? row.disposeReason ?? null,
            fingerprintDigest: row.fingerprint_digest ?? row.fingerprintDigest ?? null,
            hostId: row.runtime_host_id ?? row.runtimeHostId ?? '',
            id: row.id,
            interactionMode: row.interaction_mode ?? row.interactionMode ?? 'automation',
            interactiveTargetId: row.interactive_target_id ?? row.interactiveTargetId ?? null,
            interactiveWindowId: row.interactive_window_id ?? row.interactiveWindowId ?? null,
            name: row.name ?? null,
            nativeFingerprint: Boolean(row.browser_context_id ?? row.browserContextId),
            profileId: row.profile_id ?? row.profileId ?? '',
            proxyDigest: row.proxy_digest ?? row.proxyDigest ?? null,
            sessionOwned: String(row.lease_owner ?? row.leaseOwner ?? '').startsWith('browser-session:'),
            state: row.state,
            stoppedAt: row.stopped_at ?? row.stoppedAt ?? null,
            storageMode: row.storage_mode ?? row.storageMode ?? 'persistent',
          };

          memoryContexts.set(row.id, dbCtx);
        }
      } catch (err) {
        logger.warn(`[ContextManager] Failed to fetch contexts from DB: ${getErrorMessage(err)}`);
      }
    }

    return [...memoryContexts.values()];
  }

  /** Restore active persisted contexts for hosts that were successfully adopted. */
  async reconcile(hostManager: HostManager): Promise<void> {
    if (process.platform !== 'linux' || !this.db || !hostManager) return;

    let rows;
    try {
      rows = await this.db('runtime_contexts').whereIn('state', [CONTEXT_STATES.ACTIVE, CONTEXT_STATES.DRAINING]);
    } catch (err) {
      logger.warn(`[ContextManager] Failed to read persisted contexts: ${getErrorMessage(err)}`);

      return;
    }

    for (const row of rows) {
      if (this.contexts.has(row.id)) continue;
      const runtimeHostId = row.runtimeHostId ?? row.runtime_host_id;
      const browserContextId = row.browserContextId ?? row.browser_context_id;
      const storageMode = row.storageMode ?? row.storage_mode;
      if (storageMode !== 'persistent') {
        await this._markRecoveryContextDisposed(row.id, 'legacy_non_persistent_context');
        continue;
      }
      if (!runtimeHostId || !browserContextId) {
        await this._markRecoveryContextStopped(row.id, 'recovery_context_identity_missing');
        continue;
      }
      const host = hostManager.get(runtimeHostId);
      if (!host) {
        await this._markRecoveryContextStopped(row.id, 'recovery_host_missing');
        continue;
      }
      try {
        const client = this.nativeClientFactory({ cdpPort: host.cdpPort });
        const status = await client.getBrowserContextStatus(browserContextId);
        if (status !== 'active') {
          await this._markRecoveryContextStopped(row.id, 'recovery_context_missing');
          continue;
        }
      } catch (err) {
        logger.warn(`[ContextManager] Failed to validate recovered context=${row.id}: ${getErrorMessage(err)}`);
        await this._markRecoveryContextStopped(row.id, 'recovery_validation_failed');
        continue;
      }

      const ctx: RuntimeContext = {
        browserContextId,
        storageMode,
        _cdpPort: host.cdpPort,
        activatedAt: row.activatedAt ?? row.activated_at ?? null,
        agentTargetIds: new Set<string>(),
        configVersion: row.configVersion ?? row.config_version ?? 1,
        createdAt: row.createdAt ?? row.created_at ?? new Date().toISOString(),
        displaySlot:
          row.displaySlotIndex === null || row.displaySlotIndex === undefined
            ? null
            : {
                height: Number(row.displaySlotHeight),
                index: Number(row.displaySlotIndex),
                width: Number(row.displaySlotWidth),
                x: Number(row.displaySlotX),
                y: Number(row.displaySlotY),
              },
        disposedAt: row.disposedAt ?? row.disposed_at ?? null,
        disposeReason: row.disposeReason ?? row.dispose_reason ?? null,
        expiresAt: row.expiresAt ?? row.expires_at ?? null,
        fingerprintDigest: row.fingerprintDigest ?? row.fingerprint_digest ?? null,
        hostId: runtimeHostId,
        id: row.id,
        interactionMode: row.interactionMode ?? row.interaction_mode ?? 'automation',
        interactiveTargetId: row.interactiveTargetId ?? row.interactive_target_id ?? null,
        interactiveWindowId: row.interactiveWindowId ?? row.interactive_window_id ?? null,
        knownTargetIds: new Set<string>(),
        leaseOwner: row.leaseOwner ?? row.lease_owner ?? null,
        name: row.name ?? null,
        nativeFingerprint: Boolean(browserContextId),
        nativeRevision: 0,
        profileId: row.profileId ?? row.profile_id ?? '',
        proxyDigest: row.proxyDigest ?? row.proxy_digest ?? null,
        quarantinedTargetIds: new Map<string, RuntimeTargetQuarantine>(),
        selectedViewerTargetId: null,
        sessionTargetBindings: new Map(),
        state: row.state,
        stoppedAt: row.stoppedAt ?? row.stopped_at ?? null,
        targetRecords: new Map<string, RuntimeTargetRecord>(),
        viewerRevision: 0,
        warmupDone: true,
      };

      if (ctx.displaySlot) {
        try {
          ctx.displaySlot = hostManager.restoreContextDisplaySlot(ctx.hostId, ctx.id, ctx.displaySlot);
          if (ctx.displaySlot && ctx.interactiveTargetId) {
            const client = this.nativeClientFactory({
              cdpPort: host.cdpPort,
              displayScale: host.runtimeDisplay?.scale,
            });

            await client.placeInteractiveTarget?.(ctx.interactiveTargetId, ctx.displaySlot).catch(() => null);
          }
        } catch (err) {
          logger.warn(`[ContextManager] Failed to restore display slot for context=${ctx.id}: ${getErrorMessage(err)}`);
          ctx.interactionMode = 'automation';
          ctx.interactiveTargetId = null;
          ctx.interactiveWindowId = null;
          ctx.displaySlot = null;
        }
      }
      await this._waitForRestoreBarrier(ctx.id);
      this.contexts.set(ctx.id, ctx);
      if (ctx.state === CONTEXT_STATES.ACTIVE) this.leaseManager.increment(ctx.hostId);
    }
    logger.info(`[ContextManager] Recovered ${this.contexts.size} live context(s)`);
  }

  async _markRecoveryContextDisposed(contextId: string, reason: string): Promise<void> {
    if (!this.db) return;

    try {
      await this.db('runtime_contexts').where({ id: contextId }).update({
        dispose_reason: reason,
        disposed_at: new Date().toISOString(),
        state: CONTEXT_STATES.DISPOSED,
      });
    } catch (err) {
      logger.warn(`[ContextManager] Failed to retire stale context=${contextId}: ${getErrorMessage(err)}`);
    }
  }

  async _markRecoveryContextStopped(contextId: string, reason: string): Promise<void> {
    if (!this.db) return;

    try {
      await this.db('runtime_contexts').where({ id: contextId }).update({
        display_slot_height: null,
        display_slot_index: null,
        display_slot_width: null,
        display_slot_x: null,
        display_slot_y: null,
        dispose_reason: reason,
        interactive_target_id: null,
        interactive_window_id: null,
        state: CONTEXT_STATES.STOPPED,
        stopped_at: new Date().toISOString(),
      });
    } catch (err) {
      logger.warn(`[ContextManager] Failed to preserve stale context=${contextId} as stopped: ${getErrorMessage(err)}`);
    }
  }

  publicContext(ctx: RuntimeContextShape): RuntimeContextShape {
    return {
      activatedAt: ctx.activatedAt,
      activeSessionCount: ctx.sessionTargetBindings?.size || 0,
      browserContextId: ctx.browserContextId,
      configVersion: ctx.configVersion,
      createdAt: ctx.createdAt,
      displaySlot: ctx.displaySlot || null,
      disposedAt: ctx.disposedAt,
      disposeReason: ctx.disposeReason,
      fingerprintDigest: ctx.fingerprintDigest,
      hostId: ctx.hostId,
      id: ctx.id,
      interactionMode: ctx.interactionMode || 'automation',
      interactiveTargetId: ctx.interactiveTargetId || null,
      interactiveWindowId: ctx.interactiveWindowId || null,
      name: ctx.name || null,
      nativeFingerprint: ctx.nativeFingerprint,
      nativeRevision: Number(ctx.nativeRevision || ctx.targetGeneration || 0),
      profileId: ctx.profileId,
      proxyDigest: ctx.proxyDigest,
      sessionOwned: String(ctx.leaseOwner || '').startsWith('browser-session:'),
      state: ctx.state,
      stoppedAt: ctx.stoppedAt || null,
      storageMode: ctx.storageMode,
      targetGeneration: Number(ctx.targetGeneration || ctx.nativeRevision || 0),
    };
  }

  _setState(ctx: RuntimeContext, state: ContextState): void {
    ctx.state = state;
  }

  async _persistContext(ctx: RuntimeContext): Promise<void> {
    if (!this.db) return;

    try {
      await this.db('runtime_contexts')
        .insert({
          activated_at: ctx.activatedAt,
          browser_context_id: ctx.browserContextId,
          config_version: ctx.configVersion,
          created_at: ctx.createdAt,
          display_slot_height: ctx.displaySlot?.height ?? null,
          display_slot_index: ctx.displaySlot?.index ?? null,
          display_slot_width: ctx.displaySlot?.width ?? null,
          display_slot_x: ctx.displaySlot?.x ?? null,
          display_slot_y: ctx.displaySlot?.y ?? null,
          fingerprint_digest: ctx.fingerprintDigest,
          id: ctx.id,
          interaction_mode: ctx.interactionMode || 'automation',
          interactive_target_id: ctx.interactiveTargetId || null,
          interactive_window_id: ctx.interactiveWindowId || null,
          lease_owner: ctx.leaseOwner,
          name: ctx.name || null,
          profile_id: ctx.profileId,
          proxy_digest: ctx.proxyDigest,
          runtime_host_id: ctx.hostId,
          state: ctx.state,
          stopped_at: ctx.stoppedAt || null,
          storage_mode: ctx.storageMode,
        })
        .onConflict('id')
        .merge();
    } catch (err) {
      logger.warn('[ContextManager] Failed to persist context:', getErrorMessage(err));
    }
  }

  async _persistContextStop(ctx: RuntimeContext): Promise<void> {
    if (!this.db) return;

    try {
      await this.db('runtime_contexts').where({ id: ctx.id }).update({
        display_slot_height: null,
        display_slot_index: null,
        display_slot_width: null,
        display_slot_x: null,
        display_slot_y: null,
        interactive_target_id: null,
        interactive_window_id: null,
        runtime_host_id: ctx.hostId,
        state: ctx.state,
        stopped_at: ctx.stoppedAt,
      });
    } catch (err) {
      logger.warn('[ContextManager] Failed to update stopped context:', getErrorMessage(err));
    }
  }

  async _persistContextDispose(ctx: DynamicRecord): Promise<void> {
    if (!this.db) return;

    try {
      await this.db('runtime_contexts').where({ id: ctx.id }).update({
        dispose_reason: ctx.disposeReason,
        disposed_at: ctx.disposedAt,
        state: ctx.state,
      });
    } catch (err) {
      logger.warn('[ContextManager] Failed to update disposed context:', getErrorMessage(err));
    }
  }

  async _persistEvent(
    contextId: string,
    eventType: string,
    {
      actor,
      configDigest,
      errorCode,
    }: { [key: string]: unknown; actor?: string | null; configDigest?: string | null; errorCode?: string | null } = {},
  ): Promise<void> {
    if (!this.db) return;

    try {
      await this.db('runtime_context_events').insert({
        actor: actor || null,
        config_digest: configDigest || null,
        context_id: contextId,
        created_at: new Date().toISOString(),
        error_code: errorCode || null,
        event_type: eventType,
        id: randomUUID(),
      });
    } catch (err) {
      logger.warn('[ContextManager] Failed to persist context event:', getErrorMessage(err));
    }
  }
}
