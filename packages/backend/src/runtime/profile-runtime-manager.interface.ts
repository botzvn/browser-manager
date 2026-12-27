import type { ChildProcess } from 'node:child_process';
import type { DisplayClaim } from './display-claim-registry.js';
import type { DedicatedBrowserSession } from './dedicated-browser-session.js';
import type { EffectiveConcurrencyPolicy } from './runtime-concurrency-policy.js';
import type { WindowDisplayAllocationOptions } from './runtime-display-slot-pool.js';
import type { ContextViewerCountChangeHook } from './runtime-host-manager.interface.js';
import type { DisplaySlot, WindowDisplayAllocation } from './runtime-display-slot-pool.js';
import type { ProfileData, ProfileRecord } from '../modules/profiles/profiles.interface.js';
import type { RuntimeProfile as HostRuntimeProfile } from './runtime-host-manager.interface.js';
import type { RuntimeViewer as HostRuntimeViewer, LaunchContext } from './runtime-host-manager.interface.js';
import type { RuntimeHost, RuntimeHostStatus, RuntimeLaunchOrigin } from './runtime-host-manager.interface.js';
import type { LaunchEntitlement, RefreshTokenHook, ResolveTokenHook } from './runtime-host-manager.interface.js';

export type DynamicRecord = Record<string, unknown>;
export type RuntimeProfile = HostRuntimeProfile;
export type AutomationIdlePolicy = 'interactive' | 'scheduled';
export interface DedicatedSessionOptions {
  profileId: string;
  runId?: string;
  sessionId: string;
  wsUrl: string;
  isCurrent(): boolean;
  withLock<T>(operation: () => Promise<T>): Promise<T>;
}

export interface DedicatedTarget {
  browserContextId?: string;
  createdBy?: string;
  openerId?: string;
  owner?: string;
  role?: string;
  targetId: string;
  title?: string;
  type: string;
  url?: string;
}
export type {
  ContextViewerCountChangeHook,
  LaunchContext,
  LaunchEntitlement,
  RefreshTokenHook,
  ResolveTokenHook,
  RuntimeHostStatus,
  RuntimeLaunchOrigin,
};

export interface RuntimeDisplaySize {
  height: number;
  width: number;
}

export interface RuntimeDisplay {
  enabled: boolean;
  logical: RuntimeDisplaySize;
  mode: string;
  physical: RuntimeDisplaySize;
  requestedScale: number;
  scale: number;
}

export interface RuntimeConfigSection {
  [key: string]: unknown;
  devicePixelRatio?: number;
  displayMode?: string;
  displayScale?: number;
  logicalHeight?: number;
  logicalWidth?: number;
  physicalHeight?: number;
  physicalWidth?: number;
  platform?: string;
  userAgent?: string;
}

export interface RuntimeConfigRecord {
  [key: string]: unknown;
  client_hints?: RuntimeConfigSection;
  navigator?: RuntimeConfigSection;
  runtime?: RuntimeConfigSection;
  screen?: RuntimeConfigSection;
  timezone?: { value?: string };
}

export interface RuntimeContext {
  [key: string]: unknown;
  activatedAt?: string | null | undefined;
  agentTargetIds?: Set<string>;
  automationTargetSelection?: DynamicRecord | null;
  browserContextId?: string | null | undefined;
  configVersion?: number | undefined;
  createdAt?: string | undefined;
  displaySlot?: DisplaySlot | null;
  disposedAt?: string | null | undefined;
  disposeReason?: string | null | undefined;
  expiresAt?: string | null;
  fingerprintDigest?: string | null | undefined;
  hostId: string;
  id: string;
  interactionMode?: string;
  interactiveTargetId?: string | null;
  interactiveWindowId?: string | null | undefined;
  knownTargetIds?: Set<string>;
  leaseOwner?: string | null;
  name?: string | null | undefined;
  nativeFingerprint?: boolean | undefined;
  nativeRevision?: number;
  profileId: string;
  proxyDigest?: string | null | undefined;
  selectedViewerTargetId?: string | null;
  sessionTargetBinding?: SessionTargetBinding;
  sessionTargetBindings?: Map<string, SessionTargetBinding>;
  state: string;
  stoppedAt?: string | null | undefined;
  storageMode?: string | undefined;
  targetGeneration?: number | undefined;
  viewerRevision?: number;
}

export interface SessionTargetBinding {
  contextId: string;
  createdDedicatedWindow: boolean;
  ownedTargetIds?: Set<string>;
  ownsContext: boolean;
  ownsTarget: boolean;
  runId?: string;
  sessionId: string;
  slotIndex?: number;
  stackOrder?: number;
  targetId: string;
  windowId?: number | string;
}

export interface RuntimeViewer extends DynamicRecord {
  contextId?: string;
  idleTimer: ReturnType<typeof setTimeout> | null;
  interactiveTargetId?: string | null;
  slot?: DisplaySlot;
  viewerCount: number;
  vncPort: number;
  windowId?: string;
  x11vnc: ChildProcess;
}

export interface RuntimeHostReference {
  _profile?: RuntimeProfile;
  browser?: RuntimeHost['browser'];
  cdpPort: number;
  concurrencyPolicy?: EffectiveConcurrencyPolicy;
  display: number;
  displaySlots: RuntimeHost['displaySlots'];
  id: string;
  launchOrigin?: RuntimeLaunchOrigin | null;
  runtimeDisplay: RuntimeHost['runtimeDisplay'];
}

export interface RuntimeInstance {
  [key: string]: unknown;
  _nativeMode?: boolean;
  _recovered?: boolean;
  botzvnToken?: string | null;
  browser?: ChildProcess | null;
  browserContextId?: string | null | undefined;
  browserLogPath?: string;
  cdpPort: number;
  concurrencyPolicy?: EffectiveConcurrencyPolicy;
  context?: RuntimeContext | string | null;
  contextId: string;
  dedicatedSession?: DedicatedBrowserSession;
  display: number;
  displayClaim?: DisplayClaim | null;
  hostId: string;
  idlePolicy?: AutomationIdlePolicy;
  launchContext?: LaunchContext | undefined;
  launchEntitlement?: LaunchEntitlement | null | undefined;
  launchOrigin?: RuntimeLaunchOrigin;
  nativeFingerprint?: boolean | undefined;
  playwrightBrowser?: { close(): Promise<void> };
  playwrightContext?: unknown;
  profile: RuntimeProfile;
  profileId?: string;
  runtimeDisplay?: RuntimeDisplay | null | undefined;
  viewer?: RuntimeViewer | null;
  warmup?: DynamicRecord;
  xvfb?: ChildProcess | null;
}

export interface RuntimeContextManagerPort {
  contexts: Map<string, RuntimeContext>;
  acquirePersistentContext(host: RuntimeHostReference, contextSpec: RuntimeContextSpec): Promise<RuntimeContext>;
  acquireSessionTarget(
    contextId: string,
    sessionId: string,
    hostManager: RuntimeHostManagerPort,
    options?: { freshTarget?: boolean; policy?: EffectiveConcurrencyPolicy; runId?: string },
  ): Promise<SessionTargetBinding>;
  claimTarget(contextId: string, targetId: string, hostManager: RuntimeHostManagerPort): Promise<DynamicRecord>;
  closeAgentTarget(
    contextId: string,
    targetId: string,
    hostManager: RuntimeHostManagerPort,
    scope?: { runId?: string; sessionId?: string },
  ): Promise<unknown>;
  createAgentTarget(
    contextId: string,
    hostManager: RuntimeHostManagerPort,
    scope?: { runId?: string; sessionId?: string },
  ): Promise<DynamicRecord>;
  createContext(host: RuntimeHostReference, contextSpec: RuntimeContextSpec): Promise<RuntimeContext>;
  disposeContext?(contextId: string, reason?: string): Promise<void>;
  ensureAutomationTarget(
    contextId: string,
    hostManager: RuntimeHostManagerPort,
    options?: AutomationTargetOptions,
  ): Promise<RuntimeContext>;
  findPersistentContext?(profileId: string, leaseOwner: string): Promise<RuntimeContext | null>;
  get(contextId: string): RuntimeContext | null;
  getOrRehydrate?(contextId: string): Promise<RuntimeContext | null>;
  hasActiveContexts?(profileId: string): Promise<boolean>;
  listByProfile(profileId: string): DynamicRecord[] | RuntimeContext[];
  listPageTargets(contextId: string, hostManager: RuntimeHostManagerPort): Promise<DynamicRecord[]>;
  openInteractive(contextId: string, hostManager: RuntimeHostManagerPort): Promise<DynamicRecord>;
  quarantineAutomationTarget(contextId: string, targetId: string, reason: string): Promise<DynamicRecord>;
  releaseSessionTarget(
    contextId: string,
    sessionId: string,
    hostManager: RuntimeHostManagerPort,
    runId?: string,
  ): Promise<void>;
  restartContext(
    contextId: string,
    host: RuntimeHostReference,
    profile: DynamicRecord,
    override: DynamicRecord,
  ): Promise<RuntimeContext>;
  rotateAutomationTarget(contextId: string, hostManager: RuntimeHostManagerPort): Promise<DynamicRecord>;
  rotateSessionTarget(
    contextId: string,
    sessionId: string,
    hostManager: RuntimeHostManagerPort,
    runId?: string,
  ): Promise<SessionTargetBinding>;
  setPrimaryTarget(contextId: string, targetId: string, hostManager: RuntimeHostManagerPort): Promise<DynamicRecord>;
  stopAllByProfile?(profileId: string, reason?: string): Promise<void>;
  stopContext?(contextId: string, reason?: string): Promise<void>;
  subscribeNativeEvents(
    contextId: string,
    listener: (event: DynamicRecord) => void,
    options?: { kind?: string },
  ): () => void;
}

export interface RuntimeHostManagerPort {
  allocateContextDisplaySlot(hostId: string, contextId: string, preferredIndex?: number | null): DisplaySlot | null;
  allocateWindowDisplaySlot(
    hostId: string,
    assignmentId: string,
    preferredIndex?: number | null,
    options?: WindowDisplayAllocationOptions,
  ): WindowDisplayAllocation | null;
  decrementContextViewerCount(contextId: string): Promise<void>;
  get(hostId: string): RuntimeHostReference | null;
  getByProfile(profileId: string): RuntimeHostReference | null;
  getContextViewer(contextId: string): HostRuntimeViewer | null;
  getHostContextCount(hostId: string): number;
  getHostViewerCount?(hostId: string): number;
  hydrateRecoveredLaunchOrigins?(contexts: Iterable<RuntimeContext>): Promise<Map<string, RuntimeLaunchOrigin>>;
  incrementContextViewerCount(contextId: string): Promise<void>;
  listHostIds(): string[];
  registerContextViewerCountHook?(fn: ContextViewerCountChangeHook): void;
  registerTokenHook(fn: ResolveTokenHook): void;
  registerTokenRefreshHook(fn: RefreshTokenHook): void;
  releaseContextDisplaySlot(contextId: string): void;
  releaseWindowDisplaySlot(assignmentId: string): void;
  restoreContextDisplaySlot(
    hostId: string,
    contextId: string,
    persistedSlot?: Pick<DisplaySlot, 'index'> | null,
  ): DisplaySlot | null;
  setHostLaunchOrigin?(hostId: string, launchOrigin: RuntimeLaunchOrigin): Promise<void>;
  startContextViewer(
    hostId: string,
    contextId: string,
    preferredSlot?: Pick<DisplaySlot, 'index'> | null,
    windowId?: string | number | null,
  ): Promise<HostRuntimeViewer>;
  startHost(options: { launchContext?: LaunchContext; profile: RuntimeProfile }): Promise<{ id: string }>;
  stopContextViewer(contextId: string): Promise<void>;
  stopHost(hostId: string, reason?: string): Promise<void>;
}

export interface RuntimeSchedulerPort {
  acquireHost(profile: ProfileData, launchContext?: LaunchContext): Promise<{ id: string }>;
  maintainPrewarm(profile: ProfileData, launchContext?: LaunchContext): Promise<unknown>;
}

export interface AutomationTargetOptions {
  freshTarget?: boolean;
}

export interface RuntimeContextSpec extends DynamicRecord {
  allocateDisplaySlot?: boolean;
  contextId?: string;
  interactionMode?: string;
  leaseOwner?: string | null;
  override?: DynamicRecord;
  preallocatedContextId?: string;
  profile: RuntimeProfile;
  storageMode?: string;
}

export interface ProfileRuntimeManagerOptions {
  automationIdleStopMs?: number;
  contextManager?: RuntimeContextManagerPort | null;
  hostManager?: RuntimeHostManagerPort | null;
  processTreeQuiescer?: ProcessTreeQuiescer | null;
  scheduledAutomationIdleStopMs?: number;
  scheduler?: RuntimeSchedulerPort | null;
}

export interface ProcessTreeQuiescer {
  pause(child: ChildProcess | null | undefined): Promise<void>;
  resume(child: ChildProcess | null | undefined): Promise<void>;
}

export interface ProfileRepository {
  getForRuntimeRecovery(ids: string[]): Promise<ProfileRecord[]>;
  markRecoveredRunning(ids: string[]): Promise<void>;
}
