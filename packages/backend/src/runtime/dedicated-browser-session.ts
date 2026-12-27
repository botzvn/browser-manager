import WebSocket from 'ws';

import { AppError } from '../errors.js';
import { callCDP } from './cdp-client.js';

import type { DedicatedSessionOptions, DedicatedTarget, DynamicRecord } from './profile-runtime-manager.interface.js';

export class DedicatedBrowserSession {
  readonly contextId: string;
  readonly ownedTargets = new Set<string>();
  readonly targets = new Map<string, DedicatedTarget>();
  private readonly createdTargets = new Set<string>();
  private readonly listeners = new Set<(event: DynamicRecord) => void>();
  private readonly quarantinedTargets = new Set<string>();
  private readonly unavailable = new AbortController();
  private readonly acquiredAt = new Date().toISOString();
  private socket: WebSocket | null = null;
  private defaultBrowserContextId = '';
  private revision = 0;
  private connected = false;
  private disposed = false;
  private releasePromise: Promise<void> | null = null;
  private primaryTargetId = '';

  constructor(readonly options: DedicatedSessionOptions) {
    this.contextId = DedicatedBrowserSession.contextIdForProfile(options.profileId);
  }

  static contextIdForProfile(profileId: string): string {
    return `dedicated:${profileId}`;
  }

  get active(): boolean {
    return !this.disposed && this.connected && this.options.isCurrent();
  }

  get targetId(): string {
    return this.primaryTargetId;
  }

  assertOwner(sessionId?: string | null, runId?: string): void {
    if (!this.active) throw new AppError('Browser session is stale', 409, 'BROWSER_SESSION_STALE');

    if (!this.isOwnedBy(sessionId, runId)) {
      throw this.ownershipError(sessionId, runId);
    }
  }

  isOwnedBy(sessionId?: string | null, runId?: string): boolean {
    return sessionId === this.options.sessionId && runId === this.options.runId;
  }

  ownershipDetails(sessionId?: string | null, runId?: string, waitedMs = 0): Record<string, unknown> {
    return {
      waitedMs,
      acquiredAt: this.acquiredAt,
      contextId: this.contextId,
      ownerRunId: this.options.runId ?? null,
      ownerSessionId: this.options.sessionId,
      profileId: this.options.profileId,
      requestRunId: runId ?? null,
      requestSessionId: sessionId ?? null,
    };
  }

  ownershipError(sessionId?: string | null, runId?: string, waitedMs = 0): AppError {
    return Object.assign(
      new AppError('Browser session is owned by another run', 409, 'BROWSER_LEASE_HELD', { retryable: true }),
      { details: this.ownershipDetails(sessionId, runId, waitedMs) },
    );
  }

  waitForRelease(timeoutMs: number, signal?: AbortSignal | null): Promise<boolean> {
    if (signal?.aborted) return Promise.reject(new AppError('Browser lease acquisition was cancelled', 409, 'RUN_CANCELLED'));
    if (!this.active || this.unavailable.signal.aborted) return Promise.resolve(true);

    return new Promise((resolve, reject) => {
      const finish = (released: boolean, cancelled = false) => {
        clearTimeout(timer);
        this.unavailable.signal.removeEventListener('abort', onRelease);
        signal?.removeEventListener('abort', onCancel);
        if (cancelled) reject(new AppError('Browser lease acquisition was cancelled', 409, 'RUN_CANCELLED'));
        else resolve(released);
      };
      const onRelease = () => finish(true);
      const onCancel = () => finish(false, true);
      const timer = setTimeout(() => finish(false), Math.max(0, timeoutMs));
      this.unavailable.signal.addEventListener('abort', onRelease, { once: true });
      signal?.addEventListener('abort', onCancel, { once: true });
    });
  }

  async initialize(freshTarget: boolean): Promise<void> {
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(this.options.wsUrl);
        this.socket = socket;
        const timer = setTimeout(() => reject(new Error('Dedicated target discovery timed out')), 10_000);

        const finish = (error?: Error) => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        };

        socket.once('open', () =>
          socket.send(JSON.stringify({ id: 1, method: 'Target.setDiscoverTargets', params: { discover: true } })),
        );

        socket.on('message', (data) => {
          let message: DynamicRecord;
          try {
            message = JSON.parse(data.toString()) as DynamicRecord;
          } catch {
            finish(new Error('Invalid CDP discovery response'));
            this.dispose();

            return;
          }
          if (this.disposed) return;

          if (message.id === 1) {
            if (message.error) finish(new Error('Dedicated target discovery failed'));
            else {
              this.connected = true;
              finish();
            }
          }
          this.onEvent(message);
        });
        socket.once('error', finish);

        socket.once('close', () => {
          this.connected = false;
          this.unavailable.abort();
          finish(new Error('Dedicated browser disconnected'));
        });
      });

      const browserContexts = await callCDP(this.options.wsUrl, 'Target.getBrowserContexts').catch(
        () => ({}) as DynamicRecord,
      );

      this.defaultBrowserContextId =
        typeof browserContexts?.defaultBrowserContextId === 'string' ? browserContexts.defaultBrowserContextId : '';

      const targets = await this.listTargets();
      const initial = !freshTarget && targets.length === 1 ? targets[0] : undefined;
      if (initial) {
        this.primaryTargetId = initial.targetId;
        this.ownedTargets.add(initial.targetId);
        this.upsert(initial);
      } else {
        const created = await this.createAgentTarget();
        this.primaryTargetId = created.target.targetId;
        this.upsert(created.target);
      }
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.connected = false;
    this.unavailable.abort();
    this.socket?.close();
    this.listeners.clear();
  }

  release(): Promise<void> {
    if (this.releasePromise) return this.releasePromise;

    this.releasePromise = (async () => {
      try {
        if (!this.active) return;

        const results = await Promise.allSettled(
          [...this.createdTargets].map((targetId) => this.closeAgentTarget(targetId)),
        );

        const failures = results.filter((result) => result.status === 'rejected').map((result) => result.reason);
        if (failures.length) throw new AggregateError(failures, 'Failed to release dedicated session targets');
      } finally {
        this.dispose();
      }
    })();
    return this.releasePromise;
  }

  private assertCurrent(): void {
    this.assertOwner(this.options.sessionId, this.options.runId);
  }

  private upsert(target: DedicatedTarget): void {
    const owned = this.ownedTargets.has(target.targetId);

    const record: DedicatedTarget = {
      ...target,
      browserContextId: '',
      createdBy: owned ? 'agent' : 'user',
      owner: owned ? 'AGENT' : 'USER',
      role: this.quarantinedTargets.has(target.targetId)
        ? 'REPLACEMENT'
        : owned
          ? target.targetId === this.primaryTargetId
            ? 'PRIMARY_AGENT_TAB'
            : 'AGENT_TAB'
          : 'USER_TAB',
    };

    const previous = this.targets.get(record.targetId);
    if (
      previous &&
      previous.role === record.role &&
      previous.owner === record.owner &&
      previous.url === record.url &&
      previous.title === record.title
    )
      return;

    this.targets.set(record.targetId, record);
    this.revision += 1;
    for (const listener of this.listeners) listener({ type: 'upserted', target: record, revision: this.revision });
  }

  private isDefaultContextPageTarget(
    target: { browserContextId?: string; targetId?: string; type?: string } | undefined,
  ): target is DedicatedTarget {
    if (!target?.targetId || target.type !== 'page') return false;
    const rawContextId = typeof target.browserContextId === 'string' ? target.browserContextId : '';

    return (
      rawContextId === '' ||
      (this.defaultBrowserContextId !== '' && rawContextId === this.defaultBrowserContextId)
    );
  }

  private onEvent(message: DynamicRecord): void {
    if (!this.active) return;

    const params = message.params as { targetId?: string; targetInfo?: DedicatedTarget } | undefined;
    if (message.method === 'Target.targetCreated' || message.method === 'Target.targetInfoChanged') {
      const target = params?.targetInfo;
      if (!this.isDefaultContextPageTarget(target)) return;

      if (target.openerId && this.ownedTargets.has(target.openerId)) {
        this.ownedTargets.add(target.targetId);
        this.createdTargets.add(target.targetId);
      }
      this.upsert(target);
    } else if (message.method === 'Target.targetDestroyed' && params?.targetId) {
      this.removeTarget(params.targetId);
    }
  }

  private removeTarget(targetId: string): void {
    if (!this.targets.delete(targetId)) return;

    this.ownedTargets.delete(targetId);
    this.createdTargets.delete(targetId);
    this.revision += 1;
    for (const listener of this.listeners) listener({ type: 'destroyed', targetId, revision: this.revision });
  }

  private async listTargets(): Promise<DedicatedTarget[]> {
    this.assertCurrent();
    const result = await callCDP(this.options.wsUrl, 'Target.getTargets');
    this.assertCurrent();

    const targets = ((result.targetInfos as DedicatedTarget[]) || []).filter((target) =>
      this.isDefaultContextPageTarget(target),
    );

    for (const target of targets) this.upsert(target);
    const ids = new Set(targets.map((target) => target.targetId));
    for (const id of this.targets.keys()) {
      if (!ids.has(id)) {
        this.removeTarget(id);
      }
    }
    return targets;
  }

  private snapshot(): DynamicRecord {
    this.assertCurrent();

    return { revision: this.revision, targets: [...this.targets.values()] };
  }

  async createAgentTarget(): Promise<{ revision: number; target: DedicatedTarget }> {
    this.assertCurrent();
    const result = await callCDP(this.options.wsUrl, 'Target.createTarget', { url: 'about:blank' });
    this.assertCurrent();
    const targetId = String(result.targetId || '');
    if (!targetId) throw new AppError('Browser did not create a page target', 502, 'BROWSER_TARGET_CREATE_FAILED');

    this.ownedTargets.add(targetId);
    this.createdTargets.add(targetId);
    this.upsert({ browserContextId: '', targetId, type: 'page', url: 'about:blank' });

    return { target: this.targets.get(targetId)!, revision: this.revision };
  }

  async ensurePrimaryTarget({ freshTarget = false }: { freshTarget?: boolean } = {}): Promise<DynamicRecord> {
    const targets = await this.listTargets();
    const currentPrimary = this.primaryTargetId ? this.targets.get(this.primaryTargetId) : undefined;
    if (!freshTarget && currentPrimary && !this.quarantinedTargets.has(currentPrimary.targetId)) {
      return {
        browserContextId: '',
        id: this.contextId,
        interactiveTargetId: this.primaryTargetId,
        targetId: this.primaryTargetId,
      };
    }

    const unquarantined = targets.filter((target) => !this.quarantinedTargets.has(target.targetId));

    const fallback =
      !freshTarget && unquarantined.length === 1
        ? unquarantined[0]
        : unquarantined.find((target) => this.ownedTargets.has(target.targetId));

    if (!freshTarget && fallback) {
      const previous = this.primaryTargetId ? this.targets.get(this.primaryTargetId) : undefined;
      this.primaryTargetId = fallback.targetId;
      this.ownedTargets.add(fallback.targetId);
      if (previous) this.upsert(previous);
      this.upsert(fallback);
    } else {
      const created = await this.createAgentTarget();
      const previous = this.primaryTargetId ? this.targets.get(this.primaryTargetId) : undefined;
      this.primaryTargetId = created.target.targetId;
      if (previous) this.upsert(previous);
      this.upsert(created.target);
    }

    return {
      browserContextId: '',
      id: this.contextId,
      interactiveTargetId: this.primaryTargetId,
      targetId: this.primaryTargetId,
    };
  }

  async rotate(): Promise<DynamicRecord> {
    const created = await this.createAgentTarget();
    const previous = this.targets.get(this.primaryTargetId);
    this.primaryTargetId = created.target.targetId;
    if (previous) this.upsert(previous);
    this.upsert(created.target);

    return { id: this.contextId, interactiveTargetId: this.primaryTargetId, browserContextId: '' };
  }

  quarantine(targetId: string, reason: string): DynamicRecord {
    this.assertCurrent();
    const target = this.targets.get(targetId);
    if (!target || !this.ownedTargets.has(targetId)) {
      throw new AppError('Target is not owned by this session', 403, 'TARGET_SESSION_OWNERSHIP_REQUIRED');
    }

    this.quarantinedTargets.add(targetId);
    this.upsert(target);

    return { targetId, reason };
  }

  private async closeAgentTarget(targetId: string): Promise<DynamicRecord> {
    this.assertCurrent();
    if (!this.ownedTargets.has(targetId)) {
      throw new AppError('Target is not owned by this session', 403, 'TARGET_SESSION_OWNERSHIP_REQUIRED');
    }

    const result = await callCDP(this.options.wsUrl, 'Target.closeTarget', { targetId });
    this.assertCurrent();
    if (result.success === false)
      throw new AppError('Browser did not close the target', 502, 'BROWSER_TARGET_CLOSE_FAILED');

    this.removeTarget(targetId);

    return { targetId, revision: this.revision };
  }

  controller(): DynamicRecord {
    return {
      claimTarget: (targetId: string) =>
        this.options.withLock(async () => {
          await this.listTargets();
          const target = this.targets.get(targetId);
          if (!target || this.quarantinedTargets.has(targetId))
            throw new AppError('Target is outside the browser session', 403, 'TARGET_SESSION_OWNERSHIP_REQUIRED');

          this.ownedTargets.add(targetId);
          this.upsert(target);

          return { target: this.targets.get(targetId), revision: this.revision };
        }),
      closeAgentTarget: (targetId: string) => this.options.withLock(() => this.closeAgentTarget(targetId)),
      createAgentTarget: () => this.options.withLock(() => this.createAgentTarget()),
      observeSelectedViewerTarget: () => {
        this.assertCurrent();

        return { current: { revision: 0, targetId: null }, unsubscribe: () => {} };
      },
      observeTargets: (listener: (event: DynamicRecord) => void) => {
        this.assertCurrent();
        this.listeners.add(listener);

        return {
          snapshot: this.snapshot(),
          unsubscribe: () => this.listeners.delete(listener),
          getSnapshot: async () => {
            await this.listTargets();

            return this.snapshot();
          },
        };
      },
      setPrimaryTarget: async () => {
        throw new AppError(
          'Session-scoped target selection cannot change the profile primary target',
          409,
          'SCOPED_TARGET_PRIMARY_MUTATION_FORBIDDEN',
        );
      },
    };
  }
}
