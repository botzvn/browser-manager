import { camelizeApiValue } from '../../utils/api-case.js';

import type { ProfileContractValue, ProfileInput } from './profiles.interface.js';

const ROOT_FINGERPRINT_KEYS: Readonly<Record<string, string>> = Object.freeze({
  chromeVersion: 'chrome_version',
  clientHints: 'client_hints',
  clientRects: 'client_rects',
  displayLanguage: 'display_language',
  hideParseHtmlUnsafe: 'hide_parse_html_unsafe',
  performanceTiming: 'performance_timing',
  resolutionMode: '_resolutionMode',
  storageBucketUsage: 'storage_bucket_usage',
  storageQuota: 'storage_quota',
});

const CLIENT_HINT_KEYS: Readonly<Record<string, string>> = Object.freeze({
  formFactors: 'form_factors',
  fullVersion: 'full_version',
  fullVersionList: 'full_version_list',
  platformVersion: 'platform_version',
});

const CLIENT_RECTS_KEYS: Readonly<Record<string, string>> = Object.freeze({ heightScale: 'height_scale' });


function isObjectRecord(value: unknown): value is ProfileContractValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}


function mapKeys(value: unknown, keyMap: Readonly<Record<string, string>>): unknown {
  if (!isObjectRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [keyMap[key] || key, entry]));
}


export function parseFingerprintInput(fingerprint: unknown): unknown {
  if (!isObjectRecord(fingerprint)) return fingerprint;

  const internal = mapKeys(fingerprint, ROOT_FINGERPRINT_KEYS);
  if (!isObjectRecord(internal)) return internal;

  if (internal.client_hints) {
    internal.client_hints = mapKeys(internal.client_hints, CLIENT_HINT_KEYS);
  }

  if (internal.client_rects) {
    internal.client_rects = mapKeys(internal.client_rects, CLIENT_RECTS_KEYS);
  }

  return internal;
}


export function parseProfileInput(input: ProfileInput = {}): ProfileContractValue {
  const settings = isObjectRecord(input.settings) ? input.settings : {};
  const browser = isObjectRecord(input.browser) ? input.browser : {};
  const group = isObjectRecord(input.group) ? input.group : {};
  const metadata = isObjectRecord(input.metadata) ? input.metadata : {};
  const platform = isObjectRecord(input.platform) ? input.platform : {};
  const proxy = isObjectRecord(input.proxy) ? input.proxy : {};
  const fingerprint = isObjectRecord(input.fingerprint) ? input.fingerprint : undefined;
  const navigator = isObjectRecord(fingerprint?.navigator) ? fingerprint.navigator : {};

  return {
    blockedUrls: settings.blockedUrls,
    browserType: browser.type,
    concurrencyConfig: settings.concurrencyConfig,
    fingerprint: parseFingerprintInput(input.fingerprint),
    groupId: group.id,
    id: input.id,
    mediaSavingMode: settings.mediaSavingMode,
    memoryMode: settings.memoryMode,
    name: input.name,
    nativeDisplayStrategy: settings.nativeDisplayStrategy,
    notes: metadata.notes,
    os: input.os,
    platform2fa: platform.twoFactor,
    platformPassword: platform.password,
    platformTabs: platform.tabs,
    platformUrl: platform.url,
    platformUsername: platform.username,
    proxy: input.proxy,
    proxyResetUrl: proxy.resetUrl,
    renderingMode: settings.renderingMode,
    renderingStrategy: settings.renderingStrategy,
    resourceSavingMode: settings.resourceSavingMode,
    runtimeMode: settings.runtimeMode,
    runtimeScale: settings.runtimeScale,
    runtimeScaleMode: settings.runtimeScaleMode,
    startupArgs: settings.startupArgs,
    tags: metadata.tags,
    timerThrottlingMode: settings.timerThrottlingMode,
    userAgent: navigator.userAgent,
  };
}


export function presentProfile(profile: ProfileContractValue, runtime?: unknown): ProfileContractValue {
  const result: ProfileContractValue = {
    fingerprint: camelizeApiValue(profile.fingerprint || {}),
    group: profile.groupId
      ? {
          id: profile.groupId,
          name: profile.groupName || null,
          color: profile.groupColor || null,
        }
      : null,
    id: profile.id,
    name: profile.name,
    os: profile.os,
    browser: { type: profile.browserType || 'chrome' },
    metadata: {
      createdAt: profile.createdAt || null,
      deleted: Boolean(profile.isDeleted),
      notes: profile.notes || '',
      status: profile.status || 'stopped',
      tags: profile.tags || '',
      updatedAt: profile.updatedAt || null,
    },
    platform: {
      password: profile.platformPassword ?? null,
      tabs: profile.platformTabs ?? null,
      twoFactor: profile.platform2fa ?? null,
      url: profile.platformUrl || '',
      username: profile.platformUsername ?? null,
    },
    proxy: {
      host: profile.proxyHost ?? null,
      password: profile.proxyPassword ?? null,
      port: profile.proxyPort ?? null,
      resetUrl: profile.proxyResetUrl ?? null,
      type: profile.proxyType || 'http',
      username: profile.proxyUsername ?? null,
    },
    settings: {
      blockedUrls: profile.blockedUrls || [],
      concurrencyConfig: profile.concurrencyConfig ?? null,
      mediaSavingMode: profile.mediaSavingMode || 'off',
      memoryMode: profile.memoryMode || 'off',
      nativeDisplayStrategy: profile.nativeDisplayStrategy || 'isolated_slots',
      renderingMode: profile.renderingMode || 'inherit',
      renderingStrategy: profile.renderingStrategy || 'adaptive',
      resourceSavingMode: profile.resourceSavingMode || 'off',
      runtimeMode: profile.runtimeMode || 'dedicated_process',
      runtimeScale: profile.runtimeScale || 0.5,
      runtimeScaleMode: profile.runtimeScaleMode || 'off',
      startupArgs: profile.startupArgs || profile.launchArgs || [],
      timerThrottlingMode: profile.timerThrottlingMode || 'off',
    },
  };

  if (runtime !== undefined) {
    result.runtime = runtime;
  }

  return result;
}
