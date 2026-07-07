import { camelizeApiValue } from "../../utils/api-case.js";

const ROOT_FINGERPRINT_KEYS = Object.freeze({
  clientHints: "client_hints",
  hideParseHtmlUnsafe: "hide_parse_html_unsafe",
  resolutionMode: "_resolutionMode",
  storageQuota: "storage_quota",
  storageBucketUsage: "storage_bucket_usage",
  performanceTiming: "performance_timing",
  clientRects: "client_rects",
  chromeVersion: "chrome_version",
  displayLanguage: "display_language",
});

const CLIENT_HINT_KEYS = Object.freeze({
  platformVersion: "platform_version",
  fullVersion: "full_version",
  formFactors: "form_factors",
  fullVersionList: "full_version_list",
});

const CLIENT_RECTS_KEYS = Object.freeze({ heightScale: "height_scale" });

function mapKeys(value, keyMap) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [keyMap[key] || key, entry]));
}

export function parseFingerprintInput(fingerprint) {
  if (!fingerprint || typeof fingerprint !== "object" || Array.isArray(fingerprint)) return fingerprint;
  const internal = mapKeys(fingerprint, ROOT_FINGERPRINT_KEYS);
  if (internal.client_hints) {
    internal.client_hints = mapKeys(internal.client_hints, CLIENT_HINT_KEYS);
  }
  if (internal.client_rects) {
    internal.client_rects = mapKeys(internal.client_rects, CLIENT_RECTS_KEYS);
  }
  return internal;
}

export function parseProfileInput(input = {}) {
  const settings = input.settings || {};
  return {
    id: input.id,
    name: input.name,
    os: input.os,
    browserType: input.browser?.type,
    proxy: input.proxy,
    proxyResetUrl: input.proxy?.resetUrl,
    platformUrl: input.platform?.url,
    platformTabs: input.platform?.tabs,
    platformUsername: input.platform?.username,
    platformPassword: input.platform?.password,
    platform2fa: input.platform?.twoFactor,
    fingerprint: parseFingerprintInput(input.fingerprint),
    cookies: input.cookies,
    startupArgs: settings.startupArgs,
    resourceSavingMode: settings.resourceSavingMode,
    renderingMode: settings.renderingMode,
    renderingStrategy: settings.renderingStrategy,
    memoryMode: settings.memoryMode,
    notes: input.metadata?.notes,
    tags: input.metadata?.tags,
    groupId: input.group?.id,
    userAgent: input.fingerprint?.navigator?.userAgent,
  };
}

export function presentProfile(profile, runtime = undefined) {
  const result = {
    id: profile.id,
    name: profile.name,
    os: profile.os,
    browser: { type: profile.browserType || "chrome" },
    proxy: {
      type: profile.proxyType || "http",
      host: profile.proxyHost ?? null,
      port: profile.proxyPort ?? null,
      username: profile.proxyUsername ?? null,
      password: profile.proxyPassword ?? null,
      resetUrl: profile.proxyResetUrl ?? null,
    },
    platform: {
      url: profile.platformUrl || "",
      tabs: profile.platformTabs ?? null,
      username: profile.platformUsername ?? null,
      password: profile.platformPassword ?? null,
      twoFactor: profile.platform2fa ?? null,
    },
    fingerprint: camelizeApiValue(profile.fingerprint || {}),
    cookies: profile.cookies || [],
    settings: {
      startupArgs: profile.startupArgs || profile.launchArgs || [],
      resourceSavingMode: profile.resourceSavingMode || "off",
      renderingMode: profile.renderingMode || "inherit",
      renderingStrategy: profile.renderingStrategy || "adaptive",
      memoryMode: profile.memoryMode || "inherit",
    },
    metadata: {
      notes: profile.notes || "",
      tags: profile.tags || "",
      status: profile.status || "stopped",
      deleted: Boolean(profile.isDeleted),
      createdAt: profile.createdAt || null,
      updatedAt: profile.updatedAt || null,
    },
    group: profile.groupId
      ? {
          id: profile.groupId,
          name: profile.groupName || null,
          color: profile.groupColor || null,
        }
      : null,
  };
  if (runtime !== undefined) result.runtime = runtime;
  return result;
}
