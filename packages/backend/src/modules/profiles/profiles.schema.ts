import { z } from 'zod';
import path from 'node:path';

import { config } from '../../config.js';
import { createDatabaseRowEncoder, databaseJson } from '../../db/database-value.js';
import { parseConcurrencyConfig } from '../../runtime/runtime-concurrency-policy.js';
import { databaseNullableString, databaseString, databaseStringOrNumber } from '../../db/database-value.js';
import { normalizeTimerThrottlingMode, stripChromiumManagedFingerprintFields } from './profiles.service.js';
import { mapOldPerformanceMode, normalizeBlockedUrls, normalizeMediaSavingMode } from './profiles.service.js';
import { normalizeMemoryMode, normalizeRenderingMode, normalizeRenderingStrategy } from './profiles.service.js';
import { normalizeResourceSavingMode, normalizeRuntimeScale, normalizeRuntimeScaleMode } from './profiles.service.js';

import type { ProfileCreateValues, ProfileData, ProfilePatchValues, ProfileRow } from './profiles.interface.js';

const PROFILE_CREATE_DEFAULTS = Object.freeze({
  botzvnConfigPath: null,
  botzvnToken: null,
  browserType: 'botzvn',
  groupId: null,
  nativeDisplayStrategy: 'isolated_slots',
  notes: '',
  platform2fa: null,
  platformPassword: null,
  platformTabs: null,
  platformUrl: '',
  platformUsername: null,
  proxyHost: null,
  proxyPassword: null,
  proxyPort: null,
  proxyResetUrl: null,
  proxyType: null,
  proxyUsername: null,
  runtimeMode: 'dedicated_process',
  tags: '',
});

const profileModeFields = {
  mediaSavingMode: z.unknown().optional().transform(normalizeMediaSavingMode),
  memoryMode: z.unknown().optional().transform(normalizeMemoryMode),
  renderingMode: z.unknown().optional().transform(normalizeRenderingMode),
  renderingStrategy: z.unknown().optional().transform(normalizeRenderingStrategy),
  runtimeScale: z.unknown().optional().transform(normalizeRuntimeScale),
  runtimeScaleMode: z.unknown().optional().transform(normalizeRuntimeScaleMode),
  timerThrottlingMode: z.unknown().optional().transform(normalizeTimerThrottlingMode),
};

const profileWriteSchema = z.looseObject({
  ...profileModeFields,
  blockedUrls: z.unknown().optional().transform(normalizeBlockedUrls),
  concurrencyConfig: z
    .unknown()
    .optional()
    .transform((value) =>
      value === null || value === undefined ? null : (parseConcurrencyConfig(value, 'profile') ?? {}),
    ),
  resourceSavingMode: z.unknown().optional().transform(normalizeResourceSavingMode),
});

const profileCreateSchema = profileWriteSchema.omit({ resourceSavingMode: true });
const profilePatchSchema = profileWriteSchema.partial();

const profileColumns = z.object({
  ...profileModeFields,
  blockedUrls: databaseJson(() => []),
  botzvnConfigPath: databaseNullableString,
  botzvnToken: databaseNullableString,
  browserType: databaseString(),
  cloudSynced: z.unknown().optional(),
  concurrencyConfig: databaseJson(() => null).transform((value) => parseConcurrencyConfig(value, 'profile')),
  createdAt: databaseNullableString,
  fingerprint: databaseJson(() => ({})).transform((value) =>
    stripChromiumManagedFingerprintFields(value as ProfileData),
  ),
  groupId: databaseNullableString,
  id: databaseString(),
  isDeleted: z.unknown().optional().transform(Boolean),
  name: databaseString(),
  nativeDisplayStrategy: databaseString(PROFILE_CREATE_DEFAULTS.nativeDisplayStrategy),
  notes: databaseString(),
  os: databaseString(),
  ownerUserId: databaseNullableString,
  performanceMode: z.unknown().optional(),
  platform2fa: databaseNullableString.meta({ databaseColumn: 'platform_2fa' }),
  platformPassword: databaseNullableString,
  platformTabs: z.unknown().optional(),
  platformUrl: databaseString(),
  platformUsername: databaseNullableString,
  profileScope: databaseString('guest'),
  proxyHost: z
    .unknown()
    .optional()
    .transform((value) => ({ enabled: Boolean(value), value: databaseNullableString.parse(value) })),
  proxyPassword: databaseNullableString,
  proxyPort: databaseStringOrNumber,
  proxyResetUrl: databaseNullableString,
  proxyType: databaseNullableString,
  proxyUsername: databaseNullableString,
  resourceSavingMode: z.unknown().optional(),
  runtimeMode: databaseString(PROFILE_CREATE_DEFAULTS.runtimeMode),
  startupArgs: databaseJson(() => []),
  status: databaseString(),
  tags: databaseString(),
  updatedAt: databaseNullableString,
  userAgent: databaseNullableString,
  userDataDir: databaseNullableString,
});

export const encodeProfileRow = createDatabaseRowEncoder(profileColumns.omit({ performanceMode: true }));

export const encodeProfilePatch = createDatabaseRowEncoder(
  profileColumns.omit({
    cloudSynced: true,
    createdAt: true,
    id: true,
    isDeleted: true,
    ownerUserId: true,
    performanceMode: true,
    profileScope: true,
    status: true,
  }),
);


function flattenProfileProxy(input: ProfileData): Record<string, unknown> {
  const proxy = input.proxy && typeof input.proxy === 'object' ? input.proxy : null;

  return Object.fromEntries(
    ['type', 'host', 'port', 'username', 'password'].map((key) => [
      `proxy${key.charAt(0).toUpperCase()}${key.slice(1)}`,
      proxy?.[key],
    ]),
  );
}


export function createProfileValues(values: ProfileCreateValues) {
  const { accessContext, defaults, fingerprint, id, input, now, os } = values;
  const profile: Record<string, unknown> = { ...input, ...flattenProfileProxy(input) };

  const createDefaults = {
    ...PROFILE_CREATE_DEFAULTS,
    name: id,
    runtimeMode: defaults.runtimeMode || PROFILE_CREATE_DEFAULTS.runtimeMode,
    userAgent: fingerprint.navigator?.userAgent || null,
    userDataDir: path.join(config.profilesDir, id),
    startupArgs: [],
  };

  for (const [key, fallback] of Object.entries(createDefaults)) {
    profile[key] = profile[key] || fallback;
  }

  return profileCreateSchema.parse({
    ...profile,
    fingerprint,
    id,
    os,
    cloudSynced: 0,
    createdAt: now,
    isDeleted: 0,
    memoryMode: input.memoryMode ?? defaults.memoryMode,
    ownerUserId: accessContext.mode === 'authenticated' ? accessContext.userId : null,
    profileScope: accessContext.mode === 'authenticated' ? 'workspace' : 'guest',
    renderingStrategy: input.renderingStrategy || defaults.renderingStrategy,
    resourceSavingMode:
      input.resourceSavingMode === undefined || input.resourceSavingMode === null
        ? defaults.resourceSavingMode
        : normalizeResourceSavingMode(input.resourceSavingMode),
    status: 'stopped',
    updatedAt: now,
  });
}


export function createProfilePatch(values: ProfilePatchValues) {
  const { fingerprint, patch, updatedAt } = values;

  return profilePatchSchema.parse({
    ...patch,
    ...flattenProfileProxy(patch),
    updatedAt,
    fingerprint: fingerprint || undefined,
    startupArgs: Array.isArray(patch.startupArgs) ? patch.startupArgs : undefined,
    userAgent: patch.userAgent || fingerprint?.navigator?.userAgent,
  });
}

export const profileRowSchema = profileColumns.transform((row) => {
  const { cloudSynced: _cloudSynced, performanceMode, proxyHost, resourceSavingMode, userDataDir, ...profile } = row;

  const proxy = proxyHost.enabled
    ? {
        host: proxyHost.value ?? '',
        password: profile.proxyPassword,
        port: profile.proxyPort,
        type: profile.proxyType ?? 'http',
        username: profile.proxyUsername,
      }
    : null;

  const screen = {
    height: profile.fingerprint.screen?.height || config.defaultHeight,
    width: profile.fingerprint.screen?.width || config.defaultWidth,
  };

  return {
    ...profile,
    proxy,
    screen,
    launchArgs: profile.startupArgs,
    platformTabs: profile.platformTabs,
    proxyHost: proxyHost.value,
    resourceSavingMode: resourceSavingMode
      ? normalizeResourceSavingMode(resourceSavingMode)
      : mapOldPerformanceMode(performanceMode),
    url: profile.platformUrl,
    userDataDir: userDataDir ?? path.join(config.profilesDir, profile.id),
  };
});


export function mapProfileRow(row: ProfileRow) {
  return profileRowSchema.parse(row);
}
