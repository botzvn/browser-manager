import type { z } from 'zod';
import type { profileRowSchema } from './profiles.schema.js';
import type { ConcurrencyConfig } from '../../runtime/runtime-concurrency-policy.js';

export type ChromeVersion = [majorVersion: string, fullVersion: string];

export interface WebGLConfig {
  renderer: string;
  unmaskedRenderer: string;
  unmaskedVendor: string;
  vendor: string;
}

export interface UserAgentProfile {
  navigator_platform: string;
  os: string;
  platform: string;
  platform_version: string;
  webgl_configs: WebGLConfig[];
  user_agent: (majorVersion: string, fullVersion: string) => string;
}

export type ProfileContractValue = Record<string, unknown>;

export type ProfileInput = Record<string, unknown>;

export interface ProfileNavigator {
  [key: string]: unknown;
  appVersion?: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  language?: string;
  languages?: string[];
  platform?: string;
  userAgent?: string;
}

export interface ProfileWebgl {
  [key: string]: unknown;
  renderer?: string;
  unmaskedRenderer?: string;
  unmaskedVendor?: string;
  vendor?: string;
}

export interface ProfileScreen {
  [key: string]: unknown;
  availHeight?: number;
  availLeft?: number;
  availTop?: number;
  availWidth?: number;
  colorDepth?: number;
  devicePixelRatio?: number;
  height?: number;
  hostHeight?: number;
  hostWidth?: number;
  innerHeight?: number;
  innerWidth?: number;
  outerHeight?: number;
  outerWidth?: number;
  pixelDepth?: number;
  width?: number;
}

export interface ProfileClientHints {
  [key: string]: unknown;
  architecture?: string;
  bitness?: string;
  full_version?: string;
  mobile?: boolean;
  model?: string;
  platform?: string;
  platform_version?: string;
}

export interface ProfileProxy {
  [key: string]: unknown;
  host?: string;
  password?: string | null;
  port?: number | string | null;
  type?: string;
  username?: string | null;
}

export interface ProfileGeolocation {
  [key: string]: unknown;
  accuracy?: number;
  latitude?: number;
  longitude?: number;
}

export interface ProfileTimezone {
  duration: number;
  value: string;
}

export interface ProfileData {
  [key: string]: unknown;
  _resolutionMode?: string;
  architecture?: string;
  blockedUrls?: unknown;
  botzvnConfigPath?: string | null;
  botzvnToken?: string | null;
  browserType?: string;
  chrome_version?: ChromeVersion;
  client_hints?: ProfileClientHints;
  concurrencyConfig?: ConcurrencyConfig | null;
  createdAt?: string | null;
  device_memory?: number;
  fingerprint?: ProfileData;
  fingerprint_options?: ProfileData;
  fingerprint_overrides?: ProfileData;
  full_version?: string;
  geolocation?: ProfileGeolocation;
  groupColor?: string | null;
  groupId?: string | null;
  groupName?: string | null;
  hardware_concurrency?: number;
  id?: string;
  isDeleted?: boolean | number;
  languages?: string[];
  launchArgs?: unknown;
  mediaSavingMode?: unknown;
  memoryMode?: unknown;
  mobile?: boolean;
  name?: string;
  nativeDisplayStrategy?: string;
  navigator?: ProfileNavigator;
  notes?: string;
  os?: string;
  ownerUserId?: string | null;
  platform?: string;
  platform2fa?: string | null;
  platformPassword?: string | null;
  platformTabs?: unknown;
  platformUrl?: string;
  platformUsername?: string | null;
  proxy?: ProfileProxy | string | null;
  proxyHost?: string | null;
  proxyPassword?: string | null;
  proxyPort?: number | string | null;
  proxyResetUrl?: string | null;
  proxyType?: string | null;
  proxyUsername?: string | null;
  renderingMode?: unknown;
  renderingStrategy?: unknown;
  resolution?: string;
  resourceSavingMode?: unknown;
  runtimeMode?: string;
  runtimeScale?: unknown;
  runtimeScaleMode?: unknown;
  screen?: ProfileScreen;
  startupArgs?: unknown;
  status?: string;
  tags?: string;
  timerThrottlingMode?: unknown;
  timezone?: string | ProfileTimezone;
  updatedAt?: string | null;
  url?: string;
  user_agent?: string;
  userAgent?: string | null;
  userDataDir?: string;
  vendor?: string;
  webgl?: ProfileWebgl;
  webgl2?: ProfileWebgl;
}

export type ProfileRecord = z.output<typeof profileRowSchema> & ProfileData;

export interface ProfileRow {
  [key: string]: unknown;
}

export interface ProfileCreateDefaults {
  memoryMode: string;
  renderingStrategy: string;
  resourceSavingMode: string;
  runtimeMode?: string;
}

export interface ProfileCreateValues {
  accessContext: ProfileAccessContext;
  defaults: ProfileCreateDefaults;
  fingerprint: ProfileData;
  id: string;
  input: ProfileData;
  now: string;
  os: string;
}

export interface ProfilePatchValues {
  fingerprint: ProfileData | null;
  patch: ProfileData;
  updatedAt: string;
}

export interface ProfileAccessContext {
  includeGuestProfiles?: boolean;
  mode: 'authenticated' | 'guest' | string;
  permissions?: Set<string>;
  userId?: string | null;
}

export interface ProfileListOptions {
  groupId?: unknown;
  limit?: unknown;
  offset?: unknown;
  search?: unknown;
  status?: unknown;
}

export interface ProfileCounts {
  active: number;
  trash: number;
}
