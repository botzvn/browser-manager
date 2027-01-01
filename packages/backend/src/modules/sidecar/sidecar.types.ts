export type SidecarStatus = 'degraded' | 'error' | 'idle' | 'ready' | 'starting' | 'stopped';

export interface SidecarNavItem {
  icon?: string;
  id: string;
  label: string;
  order?: number;
  path: string;
  section?: string;
}

export type SidecarRuntimeMode = 'bun-aot-program' | 'standalone';

export interface SidecarManifest {
  apiPrefixes: string[];
  bin: string;
  bunVersion?: string;
  capabilities?: string[];
  coreApiVersion: string;
  enabledFeatures: string[];
  healthPath: string;
  id: string;
  navItems: SidecarNavItem[];
  runtime?: SidecarRuntimeMode;
  sha256?: string;
  signature?: string;
  uiDir?: string;
  uiEntry?: string;
  variant: string;
  version: string;
}

export interface SidecarActivePointer {
  activatedAt: string;
  bundleDir: string;
  enabled?: boolean;
  id: string;
  variant: string;
  version: string;
}

export interface SidecarInstalledSummary {
  id?: string;
  variant: string;
  version: string;
}

export interface SidecarInfo {
  apiPrefixes: string[];
  capabilities: string[];
  coreApiVersion: string;
  enabledFeatures: string[];
  id: string;
  lastError: string | null;
  navItems: SidecarNavItem[];
  pid: number | null;
  restartCount: number;
  startedAt: string | null;
  status: SidecarStatus;
  uiEntry: string | null;
  variant: string;
  version: string;
}

export interface SidecarRegistryPayload {
  active: SidecarInfo | null;
  installed?: SidecarInstalledSummary | null;
  slot: 'single';
  status: SidecarStatus;
}

export interface SidecarHostOptions {
  bunRuntimePath?: string;
  bunRuntimeSha256?: string;
  coreApiUrl: string;
  dataDir: string;
  healthTimeoutMs?: number;
  maxRestarts?: number;
  restartWindowMs?: number;
  runtimeDir: string;
  sessionSecret?: string;
  verifyBunRuntime?: (bunPath: string, manifest: SidecarManifest) => boolean;
  verifySignature?: (manifest: SidecarManifest, binPath: string) => boolean;
}

export type UpdateTarget = 'core' | 'sidecar';

export type SidecarUpdatePhase =
  'applying' | 'checking' | 'downloading' | 'error' | 'extracting' | 'idle' | 'ready' | 'rolled_back' | 'verifying';

export interface ReleaseManifestEntry {
  coreApiVersion?: string;
  downloadUrl: string;
  id: string;
  isMandatory?: boolean;
  platform?: string;
  releaseNotes?: string;
  sha256: string;
  sizeBytes?: number;
  target: UpdateTarget;
  variant?: string;
  version: string;
}

export interface SidecarUpdateStatus {
  activeVersion: string | null;
  available: ReleaseManifestEntry | null;
  bytesDownloaded: number;
  bytesTotal: number;
  error: string | null;
  lastCheckedAt: string | null;
  manifestConfigured: boolean;
  phase: SidecarUpdatePhase;
  progress: number;
  releaseNotes: string | null;
  stagedVersion: string | null;
  target: UpdateTarget;
  variant: string;
}

export interface SidecarUpdaterOptions {
  autoCheckIntervalMs?: number;
  autoStage?: boolean;
  dataDir: string;
  manifestUrl?: string;
  maxRetainedVersions?: number;
  platform?: string;
  sidecarHost: import('./sidecar-host.js').SidecarHost;
  variant?: string;
}
