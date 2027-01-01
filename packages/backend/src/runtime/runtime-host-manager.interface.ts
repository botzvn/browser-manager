import type { Knex } from 'knex';
import type { ChildProcess } from 'node:child_process';
import type { DisplayClaim } from './display-claim-registry.js';
import type { NativeDisplayStrategy } from './runtime-native-display.js';
import type { ProfileData } from '../modules/profiles/profiles.interface.js';
import type { EffectiveConcurrencyPolicy } from './runtime-concurrency-policy.js';
import type { DisplaySlot, DisplaySlotState } from './runtime-display-slot-pool.js';

export type JsonRecord = Record<string, unknown>;

export interface RuntimeProfile extends ProfileData {
  id: string;
  userDataDir: string;
}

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

export interface LaunchContext {
  [key: string]: unknown;
  channel?: string;
  idlePolicy?: 'interactive' | 'scheduled';
  mode?: string;
}

export type RuntimeLaunchOrigin = 'automation' | 'user';

export interface ContextViewerCountChangeEvent {
  contextId: string;
  hostId: string;
  profileId: string;
  totalHostViewers: number;
  viewerCount: number;
}

export type ContextViewerCountChangeHook = (event: ContextViewerCountChangeEvent) => void;

export interface ExternalRuntimeResourceSnapshot {
  cdpPorts?: Iterable<number>;
  displays?: Iterable<number>;
  pids?: Iterable<number>;
  profileIds?: Iterable<string>;
  userDataDirs?: Iterable<string>;
  vncPids?: Iterable<number>;
}

export type ExternalRuntimeProcessTracker = () => ExternalRuntimeResourceSnapshot | null | undefined;

export interface DelegatedLaunchAuth {
  authCert: string;
  authUrl?: string | undefined;
  instanceId?: string | undefined;
  launchGrant: string;
  revocationBundle?: string | undefined;
  workerPopKeyPath?: string | undefined;
}

export interface LaunchEntitlement {
  delegatedAuth?: DelegatedLaunchAuth | undefined;
  refreshable: boolean;
  source: string;
}

export type ResolveTokenHook = (profile: RuntimeProfile, launchContext: LaunchContext) => Promise<unknown>;

export type RefreshTokenHook = (
  profile: RuntimeProfile,
  failedToken: string | null,
  launchContext: LaunchContext,
  entitlement: LaunchEntitlement | null,
) => Promise<string | null | undefined>;

export interface ProcessSnapshot {
  exitCode: number | null;
  pid: number;
  signalCode: NodeJS.Signals | null;
}

export type ManagedProcess = ChildProcess | ProcessSnapshot;

export interface RuntimeViewer {
  contextId: string;
  idleTimer: ReturnType<typeof setTimeout> | null;
  interactiveTargetId?: string | null;
  slot: DisplaySlot;
  viewerCount: number;
  vncPort: number;
  windowId: string;
  x11vnc: ChildProcess;
}

export type RuntimeHostStatus = 'draining' | 'ready' | 'starting' | 'stopped';

export interface RuntimeHost {
  _profile: RuntimeProfile;
  _recovered?: boolean;
  _stopping?: boolean;
  activeContextCount: number;
  botzvnToken: string | null;
  browser: ManagedProcess | null;
  browserLogPath?: string;
  browserVersion: string | null;
  cdpPort: number;
  concurrencyPolicy?: EffectiveConcurrencyPolicy;
  contextViewers: Map<string, RuntimeViewer>;
  createdAt: string;
  display: number;
  displayClaim: DisplayClaim | null;
  displayConfigPath: string | null;
  displayPidFile: string | null;
  displayServerKind: string | null;
  displaySlots: DisplaySlotState | null;
  displayStrategy: NativeDisplayStrategy;
  hostFamilyKey: string;
  id: string;
  lastSeenAt: string;
  launchContext: LaunchContext;
  launchEntitlement: LaunchEntitlement | null;
  launchOrigin?: RuntimeLaunchOrigin | null;
  pid: number | null;
  profileId: string;
  randrMonitors?: string;
  runtimeDisplay: RuntimeDisplay | null;
  status: RuntimeHostStatus;
  userDataDir: string;
  xvfb: ManagedProcess | null;
}

export interface RuntimeHostSnapshot {
  activeContextCount: number;
  cdpPort: number;
  concurrencyPolicy?: EffectiveConcurrencyPolicy;
  createdAt: string;
  display: string;
  displaySlots: ReturnType<typeof import('./runtime-display-slot-pool.js').publicDisplaySlotState>;
  displayStrategy: NativeDisplayStrategy;
  hostFamilyKey: string;
  id: string;
  lastSeenAt: string;
  profileId: string;
  runtimeDisplay: RuntimeDisplay | null;
  status: RuntimeHostStatus;
}

export interface RuntimeHostDatabaseRow extends JsonRecord {
  browserVersion?: unknown;
  cdpPort?: unknown;
  createdAt?: string;
  display?: unknown;
  displaySlotCapacity?: unknown;
  displaySlotColumns?: unknown;
  displaySlotHeight?: unknown;
  displaySlotWidth?: unknown;
  displayStrategy?: unknown;
  hostFamilyKey?: unknown;
  id: string;
  lastSeenAt?: string;
  launchOrigin?: unknown;
  processId?: unknown;
  profileId?: string;
  status: string;
  userDataDir?: string;
}

export interface RuntimeHostContextManager {
  disposeAllByHost(hostId: string, reason?: string): Promise<unknown>;
  listAllByProfile?(profileId: string): Promise<unknown[]>;
  listByProfile?(profileId: string): unknown[];
  stopOrDisposeAllByHost?(hostId: string, reason?: string): Promise<unknown>;
}

export interface RuntimeHostLeaseManager {
  getCount(hostId: string): number;
  removeHost(hostId: string): void;
}

export interface RuntimeHostManagerOptions {
  contextManager: RuntimeHostContextManager;
  db?: Knex.Table<RuntimeHostDatabaseRow, RuntimeHostDatabaseRow[]> | null;
  leaseManager: RuntimeHostLeaseManager;
}

export interface BuildBrowserLaunchArgsOptions {
  cdpPort: number;
  extensionsToLoad?: string[];
  noStartupWindow?: boolean;
  profile: RuntimeProfile;
  runtimeDisplay?: RuntimeDisplay | null;
}
