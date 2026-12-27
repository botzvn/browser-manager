import { mergeDeep } from '../../utils/common.js';
import { MAC_M3_CORES, MAC_M3_MEM, UA_PROFILES, WIN_CORES, WIN_MEM } from './profiles.constants.js';
import { CHROME_VERSIONS, MAC_M1_CORES, MAC_M1_MEM, MAC_M2_CORES, MAC_M2_MEM } from './profiles.constants.js';

import type { ChromeVersion, ProfileData, ProfileScreen } from './profiles.interface.js';


function randomItem<T>(array: readonly T[]): T {
  return array[Math.floor(Math.random() * array.length)]!;
}

export const RESOURCE_SAVING_MODES = Object.freeze(['off', 'light', 'balanced', 'maximum']);


export function normalizeResourceSavingMode(value: unknown): string {
  const normalized = String(value || 'off')
    .trim()
    .toLowerCase();

  return RESOURCE_SAVING_MODES.includes(normalized) ? normalized : 'off';
}

export const MEDIA_SAVING_MODES = Object.freeze([
  'off',
  'block-autoplay',
  'block-media', // legacy — kept for backward compat, treated as block-media-extend
  'block-media-default', // only use default patterns from config-api
  'block-media-custom', // only use user-defined patterns
  'block-media-extend', // merge default + user-defined patterns
]);


export function normalizeMediaSavingMode(value: unknown): string {
  const normalized = String(value || 'off')
    .trim()
    .toLowerCase();

  return MEDIA_SAVING_MODES.includes(normalized) ? normalized : 'off';
}


/** Returns true for any block-media variant */
export function isBlockMediaMode(mode: unknown): boolean {
  return typeof mode === 'string' && mode.startsWith('block-media');
}

export const TIMER_THROTTLING_MODES = Object.freeze(['off', 'balanced', 'maximum']);


// Controls --botzvn-timer-throttling flag which throttles setInterval/Worker timers
// independently of page visibility (needed because --force-visible bypasses
// Chromium's normal background throttling).
// off: no throttling (default — safe for interactive profiles)
// balanced: 1s wake-up for cross-origin frames, 500ms for workers
// maximum: 60s wake-up for cross-origin frames, 1s for workers (idle profiles only)
export function normalizeTimerThrottlingMode(value: unknown): string {
  const normalized = String(value || 'off')
    .trim()
    .toLowerCase();

  return TIMER_THROTTLING_MODES.includes(normalized) ? normalized : 'off';
}


export function normalizeBlockedUrls(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item || '').trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(/[,\n]/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}


export function mapOldPerformanceMode(value: unknown): string {
  const normalized = String(value || 'off')
    .trim()
    .toLowerCase();

  if (normalized === 'balanced') return 'light';
  if (normalized === 'low') return 'balanced';
  if (normalized === 'ultra') return 'maximum';
  return normalizeResourceSavingMode(value);
}

export const PERFORMANCE_MODES = RESOURCE_SAVING_MODES;


export function normalizePerformanceMode(value: unknown): string {
  return mapOldPerformanceMode(value);
}

export const RENDERING_MODES = Object.freeze(['inherit', 'off', 'light', 'balanced', 'maximum']);
export const RENDERING_STRATEGIES = Object.freeze(['adaptive', 'fixed-frame-rate']);
export const MEMORY_MODES = Object.freeze(['inherit', 'off', 'light', 'balanced', 'maximum']);
export const RUNTIME_SCALE_MODES = Object.freeze(['off', 'half', 'custom']);


export function normalizeRenderingMode(value: unknown): string {
  const normalized = String(value || 'inherit')
    .trim()
    .toLowerCase();

  return RENDERING_MODES.includes(normalized) ? normalized : 'inherit';
}


export function normalizeRenderingStrategy(value: unknown): string {
  const normalized = String(value || 'adaptive')
    .trim()
    .toLowerCase();

  return RENDERING_STRATEGIES.includes(normalized) ? normalized : 'adaptive';
}


export function normalizeMemoryMode(value: unknown): string {
  const normalized = String(value || 'inherit')
    .trim()
    .toLowerCase();

  return MEMORY_MODES.includes(normalized) ? normalized : 'inherit';
}


export function normalizeRuntimeScaleMode(value: unknown): string {
  const normalized = String(value || 'off')
    .trim()
    .toLowerCase();

  return RUNTIME_SCALE_MODES.includes(normalized) ? normalized : 'off';
}


export function normalizeRuntimeScale(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0.5;
  return Math.min(1, Math.max(0.25, parsed));
}


function isSoftwareWebglConfig(webgl: { unmaskedRenderer: string } | undefined): boolean {
  return /SwiftShader|Subzero|0x0000C0DE/i.test(webgl?.unmaskedRenderer || '');
}


export function stripChromiumManagedFingerprintFields(fingerprint: ProfileData = {}): ProfileData {
  if (!fingerprint || typeof fingerprint !== 'object') return fingerprint;
  const result = { ...fingerprint };
  /*
   * Keep WebGPU in the profile config: BotZVN C++ reads this block for
   * supported features, limits, adapter fallback state, and canvas format.
   */
  delete result.fonts;
  delete result.full_version;
  delete result.resolution;
  delete result.user_agent;
  delete result.os;
  delete result.vendor;
  delete result.architecture;
  delete result.bitness;
  delete result.mobile;
  delete result.model;
  delete result.platform;
  delete result.platform_version;
  /*
   * Runtime/profile-level fields that must NOT be stored inside fingerprint JSON.
   * These leaked in from the frontend embedding them into the fingerprint object.
   */
  delete result.startup_args;
  delete result.launchArgs;
  delete result.display;
  delete result.cdpPort;
  delete result.viewer;
  return result;
}


export function generateFingerprint(overrides: ProfileData = {}): ProfileData {
  let defaultOsKey = 'windows';
  if (process.platform === 'darwin') {
    defaultOsKey = process.arch === 'arm64' ? 'mac_apple_silicon' : 'mac';
  } else if (process.platform === 'linux') {
    defaultOsKey = 'linux';
  }

  let osKey = overrides.os || defaultOsKey;

  if (osKey === 'mac' && overrides.webgl?.unmaskedRenderer?.includes('Apple')) {
    osKey = 'mac_apple_silicon';
  } else if (
    osKey === 'mac_apple_silicon' &&
    overrides.webgl?.unmaskedRenderer &&
    !overrides.webgl.unmaskedRenderer.includes('Apple')
  ) {
    osKey = 'mac';
  }

  if (osKey === 'mac' && !overrides.webgl?.unmaskedRenderer) {
    if (Math.random() < 0.8) {
      osKey = 'mac_apple_silicon';
    }
  }

  let majorVersion = '';
  let fullVersion = '';
  const uaFromOverride = overrides?.navigator?.userAgent;

  const osProfile =
    UA_PROFILES.find((profile) => profile.os === osKey) ||
    UA_PROFILES.find((profile) => profile.os === defaultOsKey) ||
    randomItem(UA_PROFILES);

  if (overrides.chrome_version && Array.isArray(overrides.chrome_version)) {
    majorVersion = overrides.chrome_version[0];
    fullVersion = overrides.chrome_version[1];
  }

  if (!majorVersion && uaFromOverride) {
    const match = uaFromOverride.match(/Chrome\/(\d+)\./);
    if (match) {
      majorVersion = match[1] ?? '';
      const poolEntry = CHROME_VERSIONS.find(([major]) => major === majorVersion);
      fullVersion = poolEntry ? poolEntry[1] : `${majorVersion}.0.0.0`;
    }
  }

  if (!majorVersion) {
    const poolEntry = randomItem(CHROME_VERSIONS);
    majorVersion = poolEntry[0];
    fullVersion = poolEntry[1];
  }

  const ua = osProfile.user_agent(majorVersion, fullVersion);
  const hardwareWebglConfigs = osProfile.webgl_configs.filter((cfg) => !isSoftwareWebglConfig(cfg));
  const webgl = randomItem(hardwareWebglConfigs.length ? hardwareWebglConfigs : osProfile.webgl_configs);
  const isMac = osProfile.os === 'mac' || osProfile.os === 'mac_apple_silicon';
  const isAndroid = osProfile.os === 'android' || osKey === 'android';

  let baseWidth: number | undefined;
  let baseHeight: number | undefined;

  if (overrides?.screen?.width && overrides?.screen?.height && !overrides?.screen?.hostWidth) {
    baseWidth = overrides.screen.width;
    baseHeight = overrides.screen.height;
  } else if (overrides?.resolution && typeof overrides.resolution === 'string') {
    const [resolutionWidth, resolutionHeight] = overrides.resolution.split('x').map(Number);
    if (
      resolutionWidth !== undefined &&
      resolutionHeight !== undefined &&
      !Number.isNaN(resolutionWidth) &&
      !Number.isNaN(resolutionHeight)
    ) {
      baseWidth = resolutionWidth;
      baseHeight = resolutionHeight;
    }
  } else {
    const hostWidth = overrides?.screen?.hostWidth || 1920;
    const hostHeight = overrides?.screen?.hostHeight || 1080;
    const isTargetAndroid = osKey === 'android';

    const MAC_RESOLUTIONS = [
      { w: 2560, h: 1600 },
      { w: 2560, h: 1440 },
      { w: 1920, h: 1080 },
      { w: 1728, h: 1117 },
      { w: 1512, h: 982 },
      { w: 1440, h: 900 },
    ];

    const WIN_RESOLUTIONS = [
      { w: 1920, h: 1080 },
      { w: 1600, h: 900 },
      { w: 1536, h: 864 },
      { w: 1440, h: 900 },
      { w: 1366, h: 768 },
      { w: 1280, h: 720 },
    ];

    const ANDROID_RESOLUTIONS = [
      { w: 412, h: 915 },
      { w: 390, h: 844 },
      { w: 393, h: 852 },
      { w: 360, h: 800 },
      { w: 375, h: 812 },
    ];

    const targetResolutions = isTargetAndroid ? ANDROID_RESOLUTIONS : isMac ? MAC_RESOLUTIONS : WIN_RESOLUTIONS;

    const fitResolution = isTargetAndroid
      ? targetResolutions[Math.floor(Math.random() * targetResolutions.length)]
      : targetResolutions.find((target) => target.w <= hostWidth && target.h <= hostHeight);

    if (fitResolution) {
      baseWidth = fitResolution.w;
      baseHeight = fitResolution.h;
    } else {
      baseWidth = isMac ? 1440 : 1366;
      baseHeight = isMac ? 900 : 768;
    }
  }

  if (overrides?.screen) {
    delete overrides.screen.hostWidth;
    delete overrides.screen.hostHeight;
  }

  const computedScreen = generateScreenBounds(baseWidth, baseHeight, osKey, overrides.screen || {});

  let platformVersion = osProfile.platform_version;
  if (osProfile.os === 'windows') {
    platformVersion = Math.random() < 0.5 ? '15.0.0' : '10.0.0';
  }

  const baseConfig: ProfileData = {
    navigator: {
      userAgent: ua,
      platform: osProfile.navigator_platform,
      language: 'en-US',
      vendor: 'Google Inc.',
      hardwareConcurrency: 8,
      deviceMemory: 8,
    },
    client_hints: {
      platform: osProfile.platform,
      platform_version: platformVersion,
      architecture: osKey === 'mac_apple_silicon' || osKey === 'android' ? 'arm' : 'x86',
      bitness: osKey === 'android' ? '' : '64',
      mobile: osKey === 'android',
      wow64: false,
      model: osKey === 'android' ? 'Pixel 7' : '',
      full_version: fullVersion,
    },
    hide_parse_html_unsafe: false,
    webgl: {
      vendor: webgl.vendor,
      renderer: webgl.renderer,
      unmaskedVendor: webgl.unmaskedVendor,
      unmaskedRenderer: webgl.unmaskedRenderer,
    },
    media_devices: isAndroid
      ? [
          { deviceId: '', kind: 'audioinput', label: '', groupId: '' },
          { deviceId: '', kind: 'videoinput', label: '', groupId: '' },
        ]
      : [{ deviceId: '', kind: 'audioinput', label: '', groupId: '' }],
    webrtc: {
      policy: 'default',
      publicCandidateDelayMs: 0,
    },
    webgpu: {
      architecture: isMac ? 'arm' : 'x86',
      isFallbackAdapter: false,
      vendor: isMac ? 'apple' : 'google',
    },
  };

  if (osKey === 'android') {
    baseConfig.mobile_emulation = {
      enabled: true,
      max_touch_points: 5,
      // Keep compositor device_scale_factor at 1.0 so Chromium renders at 1:1
      // with the Xvfb physical resolution. screen.devicePixelRatio below handles
      // the spoofed DPR that websites observe.
      device_scale_factor: 1.0,
    };
  }

  if (overrides?._resolutionMode !== 'default' && baseWidth && baseHeight) {
    baseConfig.screen = computedScreen;
  }

  baseConfig._resolutionMode = overrides?._resolutionMode || 'fit';

  if (osKey === 'mac' || osKey === 'mac_apple_silicon') {
    const baseNavigator = baseConfig.navigator;

    const gpuMemCores = (renderer: string) => {
      if (renderer.includes('M1')) return { mem: MAC_M1_MEM, cores: MAC_M1_CORES };
      if (renderer.includes('M2')) return { mem: MAC_M2_MEM, cores: MAC_M2_CORES };
      if (renderer.includes('M3')) return { mem: MAC_M3_MEM, cores: MAC_M3_CORES };
      return { mem: [8, 16], cores: [8] };
    };

    if (!baseNavigator) throw new Error('Generated profile is missing navigator data');
    const { mem, cores } = gpuMemCores(webgl.unmaskedRenderer);
    baseNavigator.deviceMemory = randomItem(mem);
    baseNavigator.hardwareConcurrency = randomItem(cores);
  } else if (osKey === 'android') {
    const baseNavigator = baseConfig.navigator;
    if (!baseNavigator) throw new Error('Generated profile is missing navigator data');
    baseNavigator.deviceMemory = randomItem([4, 6, 8]);
    baseNavigator.hardwareConcurrency = randomItem([4, 6, 8]);
  } else {
    const baseNavigator = baseConfig.navigator;
    if (!baseNavigator) throw new Error('Generated profile is missing navigator data');
    baseNavigator.deviceMemory = randomItem(WIN_MEM);
    baseNavigator.hardwareConcurrency = randomItem(WIN_CORES);
  }

  const { os: _os, chrome_version: _cv, ...safeOverrides } = overrides;

  if (safeOverrides.webgl) {
    if (safeOverrides.webgl.vendor && !safeOverrides.webgl.unmaskedVendor) {
      safeOverrides.webgl.unmaskedVendor = safeOverrides.webgl.vendor;
      if (safeOverrides.webgl.renderer) {
        safeOverrides.webgl.unmaskedRenderer = safeOverrides.webgl.renderer;
      }
    }
    safeOverrides.webgl.vendor = 'WebKit';
    safeOverrides.webgl.renderer = 'WebKit WebGL';
  }

  if (safeOverrides.screen) {
    delete safeOverrides.screen.width;
    delete safeOverrides.screen.height;
    delete safeOverrides.screen.availWidth;
    delete safeOverrides.screen.availHeight;
    delete safeOverrides.screen.innerWidth;
    delete safeOverrides.screen.innerHeight;
    delete safeOverrides.screen.outerWidth;
    delete safeOverrides.screen.outerHeight;
    delete safeOverrides.screen.availTop;
    delete safeOverrides.screen.availLeft;
  }

  const result = mergeDeep(baseConfig, safeOverrides) as ProfileData;

  if (result.timezone && typeof result.timezone === 'string') {
    result.timezone = { value: result.timezone, duration: 0 };
  }

  if (result.geolocation && typeof result.geolocation === 'object') {
    const geolocation = result.geolocation;

    result.geolocation = {
      latitude: geolocation.latitude ?? 0,
      longitude: geolocation.longitude ?? 0,
      accuracy: geolocation.accuracy ?? 100,
    };
  }

  const resultNavigator = result.navigator;
  if (!resultNavigator) throw new Error('Generated profile is missing navigator data');

  if (osKey === 'mac' || osKey === 'mac_apple_silicon') {
    resultNavigator.hardwareConcurrency = 8;
    const validChromeMem = [4, 8];
    if (!validChromeMem.includes(resultNavigator.deviceMemory ?? 0)) {
      resultNavigator.deviceMemory = 8;
    }
  } else if (osKey === 'android') {
    // Android Chrome reports deviceMemory capped at 8 and only powers of 2
    const validAndroidMem = [2, 4, 6, 8];
    if (!validAndroidMem.includes(resultNavigator.deviceMemory ?? 0)) {
      resultNavigator.deviceMemory = 6;
    }
  } else if (osKey === 'windows' || osKey === 'linux') {
    if ((resultNavigator.deviceMemory ?? 0) > 8) resultNavigator.deviceMemory = 8;
  }

  if (result.client_hints) {
    result.client_hints.architecture = osKey === 'mac_apple_silicon' || osKey === 'android' ? 'arm' : 'x86';
    result.client_hints.platform = osProfile.platform;
    result.client_hints.platform_version = result.client_hints.platform_version || osProfile.platform_version;
    result.client_hints.mobile = osKey === 'android';
    if (osKey === 'android') {
      result.client_hints.model = result.client_hints.model || 'Pixel 7';
      result.client_hints.bitness = '';
    }
  }

  resultNavigator.platform = osProfile.navigator_platform;

  result.hide_parse_html_unsafe = false;

  if (result.webgl?.unmaskedRenderer && result.webgl?.renderer) {
    const gpuModelMatch = result.webgl.unmaskedRenderer.match(/Apple (M\d+)/);
    if (gpuModelMatch) {
      const gpuModel = gpuModelMatch[1];
      result.webgl.renderer = result.webgl.renderer.replace(/Apple M\d+/, `Apple ${gpuModel}`);
    }
  }

  if (resultNavigator.language && !result.languages) {
    const lang = resultNavigator.language;
    const shortLang = lang.split('-')[0];
    result.languages = lang.includes('-') && shortLang && shortLang !== lang ? [lang, shortLang] : [lang];
  }

  delete resultNavigator.languages;

  delete result.resolution;
  delete result.user_agent;
  delete result.os;
  delete result.vendor;
  delete result.webgl_vendor;
  delete result.webgl_renderer;
  delete result.webgl_unmasked_vendor;
  delete result.webgl_unmasked_renderer;
  delete result.hardware_concurrency;
  delete result.device_memory;
  delete result.canvas_noise;
  delete result.canvas_seed;
  delete result.audio_noise;
  delete result.audio_seed;
  delete result.architecture;
  delete result.bitness;
  delete result.mobile;
  delete result.model;
  delete result.platform;
  delete result.platform_version;
  delete result.full_version;

  if (overrides._resolutionMode) {
    result._resolutionMode = overrides._resolutionMode;
  }

  for (const key of Object.keys(result)) {
    if (result[key] === null) {
      delete result[key];
    }
  }

  return stripChromiumManagedFingerprintFields(result);
}


export function getWebglConfigs(os: string): Array<ProfileData & { label: string }> {
  const profiles = UA_PROFILES.filter((profile) => profile.os === os);
  const configs = [];
  for (const profile of profiles) {
    for (const webglConfig of profile.webgl_configs) {
      const match = webglConfig.unmaskedRenderer.match(/ANGLE \((.+)\)/);
      const label = match?.[1] ?? webglConfig.unmaskedRenderer;
      configs.push({ label, ...webglConfig });
    }
  }
  return configs;
}


export function getAvailableOs(): Array<{ label: string; value: string }> {
  return [
    { value: 'mac_apple_silicon', label: 'macOS (Apple Silicon)' },
    { value: 'mac', label: 'macOS (Intel)' },
    { value: 'windows', label: 'Windows' },
    { value: 'linux', label: 'Linux' },
    { value: 'android', label: 'Android' },
  ];
}


export function generateScreenBounds(
  baseWidth: number | undefined,
  baseHeight: number | undefined,
  osKey: string,
  existingScreen: ProfileScreen = {},
): ProfileData {
  const width = baseWidth ?? 0;
  const height = baseHeight ?? 0;
  const isMac = osKey === 'mac' || osKey === 'mac_apple_silicon' || osKey === 'mac_intel';
  const isAndroid = osKey === 'android';

  let taskbarHeight = 40;
  if (isMac) {
    taskbarHeight = width === 1512 ? 33 : width === 1728 || width === 1710 ? 38 : 25;
  } else if (isAndroid) {
    taskbarHeight = 0;
  }

  const availTop = isMac ? taskbarHeight : 0;
  const availHeight = isAndroid ? height : height - taskbarHeight;
  // Android Chrome UI height is smaller (address bar ~56px on mobile)
  const chromeUIHeight = isMac ? 78 : isAndroid ? 56 : 87;

  const outerHeight = isAndroid ? height : availHeight;
  const innerHeight = outerHeight - chromeUIHeight;

  const result: ProfileData = {
    ...existingScreen,
    width,
    height,
    availWidth: width,
    availHeight,
    availTop,
    availLeft: 0,
    outerWidth: width,
    outerHeight,
    innerWidth: width,
    innerHeight,
  };

  if (existingScreen.devicePixelRatio !== undefined) result.devicePixelRatio = existingScreen.devicePixelRatio;
  else if (isAndroid) result.devicePixelRatio = 2.625;
  else if (isMac) result.devicePixelRatio = 2;
  if (existingScreen.colorDepth !== undefined) result.colorDepth = existingScreen.colorDepth;
  if (existingScreen.pixelDepth !== undefined) result.pixelDepth = existingScreen.pixelDepth;

  return result;
}

const LEGACY_ROOT_FIELDS = [
  'user_agent',
  'full_version',
  'brands',
  'full_version_list',
  'platform',
  'platform_version',
  'resolution',
  'os',
  'vendor',
  'architecture',
  'bitness',
  'mobile',
  'model',
  'chrome_version',
  'hardware_concurrency',
  'device_memory',
  'canvas_noise',
  'canvas_seed',
  'audio_noise',
  'audio_seed',
  'webgl_vendor',
  'webgl_renderer',
  'webgl_unmasked_vendor',
  'webgl_unmasked_renderer',
];


/**
 * Strip all version/OS-derived fields from a fingerprint object so that
 * generateFingerprint() always recomputes them from scratch and they stay
 * internally consistent.
 *
 * @param {object} fp - raw fingerprint object
 * @param {boolean} isOsChanged - if true, also wipe WebGL and hardware fields
 */
function cleanFingerprint(fp: ProfileData, isOsChanged = false): ProfileData {
  if (!fp || typeof fp !== 'object') return {};
  const result = JSON.parse(JSON.stringify(fp));

  for (const key of LEGACY_ROOT_FIELDS) delete result[key];

  if (result.client_hints) {
    delete result.client_hints.full_version;
    delete result.client_hints.platform;
    delete result.client_hints.platform_version;
  }

  if (result.navigator) {
    delete result.navigator.userAgent;
    delete result.navigator.appVersion;
    delete result.navigator.platform;
  }

  if (isOsChanged) {
    delete result.webgl;
    delete result.webgl2;
    delete result.mobile_emulation;
    if (result.client_hints) {
      delete result.client_hints.architecture;
      delete result.client_hints.bitness;
      delete result.client_hints.model;
    }
    if (result.navigator) {
      delete result.navigator.deviceMemory;
      delete result.navigator.hardwareConcurrency;
    }
    if (result.screen) delete result.screen.devicePixelRatio;
  }

  return result;
}


function normalizeCreateResolutionMode(fp: ProfileData): void {
  if (!fp || typeof fp !== 'object') return;
  if (fp._resolutionMode === 'default') {
    fp._resolutionMode = 'fit';
  }
}


/**
 * Resolve Chrome version tuple [majorVersion, fullVersion] from multiple sources
 * with priority: requestFp.chrome_version → user_agent → existingFp.client_hints.full_version
 */
function resolveChromeVersion(
  requestFp: ProfileData,
  userAgent?: string,
  existingFp: ProfileData | null = null,
): ChromeVersion | undefined {
  if (Array.isArray(requestFp?.chrome_version)) {
    const [majorVersion, fullVersion] = requestFp.chrome_version;
    if (majorVersion && fullVersion) return [majorVersion, fullVersion];
  }

  const ua = userAgent || requestFp?.user_agent;
  if (ua) {
    const match = ua.match(/Chrome\/(\d+)\./);
    if (match) {
      const major = match[1];
      if (!major) return undefined;
      const existingFull = existingFp?.client_hints?.full_version;
      const fullVersion = existingFull && existingFull.startsWith(`${major}.`) ? existingFull : `${major}.0.0.0`;
      return [major, fullVersion];
    }
  }

  const existingFull = existingFp?.client_hints?.full_version;
  if (existingFull) {
    const match = existingFull.match(/^(\d+)\./);
    if (match?.[1]) return [match[1], existingFull];
  }

  return undefined;
}


export function computeCreateFingerprint(input: ProfileData, defaultWidth: number, defaultHeight: number): ProfileData {
  const os = input.os || input.fingerprint?.os || 'linux';
  const requestFp = input.fingerprint || {};

  const chromeVersion = resolveChromeVersion(requestFp, input.userAgent ?? undefined);
  const cleanedFp = cleanFingerprint(requestFp, false);
  normalizeCreateResolutionMode(cleanedFp);

  const targetWidth = cleanedFp.screen?.width || input.screen?.width || defaultWidth;
  const targetHeight = cleanedFp.screen?.height || input.screen?.height || defaultHeight;
  if (targetWidth && targetHeight) {
    cleanedFp.screen = { ...(cleanedFp.screen || {}), width: targetWidth, height: targetHeight };
  }

  const overrides = {
    os,
    ...(chromeVersion ? { chrome_version: chromeVersion } : {}),
    ...cleanedFp,
  };

  return generateFingerprint(overrides);
}


export function computeUpdateFingerprint(
  existing: ProfileData,
  patch: ProfileData,
  _defaultWidth?: number,
  _defaultHeight?: number,
): ProfileData | null {
  const fingerprintChanged = Boolean(patch.fingerprint || patch.screen || patch.os || patch.userAgent);
  if (!fingerprintChanged) return null;

  const existingFp = existing.fingerprint || {};
  const isOsChanged = Boolean(patch.os && patch.os !== existing.os);
  const effectiveOs = patch.os ?? existing.os ?? 'linux';

  const stableExistingFp = cleanFingerprint(existingFp, isOsChanged);
  const requestFp = patch.fingerprint || {};
  const cleanedRequestFp = cleanFingerprint(requestFp, false);
  normalizeCreateResolutionMode(cleanedRequestFp);

  for (const key of Object.keys(requestFp)) {
    if (requestFp[key] === null) delete stableExistingFp[key];
  }

  const chromeVersion = resolveChromeVersion(requestFp, patch.userAgent ?? undefined, existingFp);

  const newWidth = patch.screen?.width || requestFp.screen?.width;
  const newHeight = patch.screen?.height || requestFp.screen?.height;
  if (newWidth && newHeight) {
    cleanedRequestFp.screen = {
      ...(cleanedRequestFp.screen || {}),
      width: newWidth,
      height: newHeight,
    };
  } else if (!cleanedRequestFp.screen?.width && stableExistingFp.screen?.width) {
    cleanedRequestFp.screen = cleanedRequestFp.screen || stableExistingFp.screen;
  }

  const overrides = {
    os: effectiveOs,
    ...(chromeVersion ? { chrome_version: chromeVersion } : {}),
    ...stableExistingFp,
    ...cleanedRequestFp,
  };

  return generateFingerprint(overrides);
}
