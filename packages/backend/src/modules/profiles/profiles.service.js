import { mergeDeep } from "../../utils/common.js";
import { CHROME_VERSIONS, MAC_M1_CORES, MAC_M1_MEM, MAC_M2_CORES, MAC_M2_MEM, MAC_M3_CORES, MAC_M3_MEM, UA_PROFILES, WIN_CORES, WIN_MEM } from "./profiles.constants.js";

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export const RESOURCE_SAVING_MODES = Object.freeze(["off", "light", "balanced", "maximum"]);

export function normalizeResourceSavingMode(value) {
  const normalized = String(value || "off")
    .trim()
    .toLowerCase();
  return RESOURCE_SAVING_MODES.includes(normalized) ? normalized : "off";
}

export function mapOldPerformanceMode(value) {
  const normalized = String(value || "off")
    .trim()
    .toLowerCase();
  if (normalized === "balanced") return "light";
  if (normalized === "low") return "balanced";
  if (normalized === "ultra") return "maximum";
  return normalizeResourceSavingMode(value);
}

export const PERFORMANCE_MODES = RESOURCE_SAVING_MODES;
export function normalizePerformanceMode(value) {
  return mapOldPerformanceMode(value);
}

export const RENDERING_MODES = Object.freeze(["inherit", "off", "light", "balanced", "maximum"]);
export const RENDERING_STRATEGIES = Object.freeze(["adaptive", "fixed-frame-rate"]);
export const MEMORY_MODES = Object.freeze(["inherit", "off", "light", "balanced", "maximum"]);

export function normalizeRenderingMode(value) {
  const normalized = String(value || "inherit")
    .trim()
    .toLowerCase();
  return RENDERING_MODES.includes(normalized) ? normalized : "inherit";
}

export function normalizeRenderingStrategy(value) {
  const normalized = String(value || "adaptive")
    .trim()
    .toLowerCase();
  return RENDERING_STRATEGIES.includes(normalized) ? normalized : "adaptive";
}

export function normalizeMemoryMode(value) {
  const normalized = String(value || "inherit")
    .trim()
    .toLowerCase();
  return MEMORY_MODES.includes(normalized) ? normalized : "inherit";
}

function isSoftwareWebglConfig(webgl) {
  return /SwiftShader|Subzero|0x0000C0DE/i.test(webgl?.unmaskedRenderer || "");
}

export function stripChromiumManagedFingerprintFields(fingerprint = {}) {
  if (!fingerprint || typeof fingerprint !== "object") return fingerprint;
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

export function generateFingerprint(overrides = {}) {
  let defaultOsKey = "windows";
  if (process.platform === "darwin") {
    defaultOsKey = process.arch === "arm64" ? "mac_apple_silicon" : "mac";
  } else if (process.platform === "linux") {
    defaultOsKey = "linux";
  }

  let osKey = overrides.os || defaultOsKey;

  if (osKey === "mac" && overrides.webgl?.unmaskedRenderer?.includes("Apple")) {
    osKey = "mac_apple_silicon";
  } else if (osKey === "mac_apple_silicon" && overrides.webgl?.unmaskedRenderer && !overrides.webgl.unmaskedRenderer.includes("Apple")) {
    osKey = "mac";
  }

  if (osKey === "mac" && !overrides.webgl?.unmaskedRenderer) {
    if (Math.random() < 0.8) {
      osKey = "mac_apple_silicon";
    }
  }

  const osProfile = UA_PROFILES.find((p) => p.os === osKey) || UA_PROFILES.find((p) => p.os === defaultOsKey) || randomItem(UA_PROFILES);

  let majorVersion, fullVersion;
  const uaFromOverride = overrides?.navigator?.userAgent;

  if (overrides.chrome_version && Array.isArray(overrides.chrome_version)) {
    majorVersion = overrides.chrome_version[0];
    fullVersion = overrides.chrome_version[1];
  }

  if (!majorVersion && uaFromOverride) {
    const m = uaFromOverride.match(/Chrome\/(\d+)\./);
    if (m) {
      majorVersion = m[1];
      const poolEntry = CHROME_VERSIONS.find(([maj]) => maj === majorVersion);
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
  const isMac = osProfile.os === "mac" || osProfile.os === "mac_apple_silicon";

  let baseWidth, baseHeight;

  if (overrides?.screen?.width && overrides?.screen?.height && !overrides?.screen?.hostWidth) {
    baseWidth = overrides.screen.width;
    baseHeight = overrides.screen.height;
  } else if (overrides?.resolution && typeof overrides.resolution === "string") {
    const [w, h] = overrides.resolution.split("x").map(Number);
    if (!isNaN(w) && !isNaN(h)) {
      baseWidth = w;
      baseHeight = h;
    }
  } else {
    const hostWidth = overrides?.screen?.hostWidth || 1920;
    const hostHeight = overrides?.screen?.hostHeight || 1080;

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

    const targetResolutions = isMac ? MAC_RESOLUTIONS : WIN_RESOLUTIONS;
    const fitRes = targetResolutions.find((r) => r.w <= hostWidth && r.h <= hostHeight);

    if (fitRes) {
      baseWidth = fitRes.w;
      baseHeight = fitRes.h;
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
  if (osProfile.os === "windows") {
    platformVersion = Math.random() < 0.5 ? "15.0.0" : "10.0.0";
  }

  const baseConfig = {
    navigator: {
      userAgent: ua,
      platform: osProfile.navigator_platform,
      language: "en-US",
      vendor: "Google Inc.",
      hardwareConcurrency: 8,
      deviceMemory: 8,
    },
    client_hints: {
      platform: osProfile.platform,
      platform_version: platformVersion,
      architecture: osProfile.os === "mac_apple_silicon" ? "arm" : "x86",
      bitness: "64",
      mobile: false,
      wow64: false,
      model: "",
      full_version: fullVersion,
    },
    hide_parse_html_unsafe: false,
    webgl: {
      vendor: webgl.vendor,
      renderer: webgl.renderer,
      unmaskedVendor: webgl.unmaskedVendor,
      unmaskedRenderer: webgl.unmaskedRenderer,
    },
  };

  if (overrides?._resolutionMode !== "default" && baseWidth && baseHeight) {
    baseConfig.screen = computedScreen;
  }

  baseConfig._resolutionMode = overrides?._resolutionMode || "fit";

  if (osKey === "mac" || osKey === "mac_apple_silicon") {
    const gpuMemCores = (renderer) => {
      if (renderer.includes("M1")) return { mem: MAC_M1_MEM, cores: MAC_M1_CORES };
      if (renderer.includes("M2")) return { mem: MAC_M2_MEM, cores: MAC_M2_CORES };
      if (renderer.includes("M3")) return { mem: MAC_M3_MEM, cores: MAC_M3_CORES };
      return { mem: [8, 16], cores: [8] };
    };
    const { mem, cores } = gpuMemCores(webgl.unmaskedRenderer);
    baseConfig.navigator.deviceMemory = randomItem(mem);
    baseConfig.navigator.hardwareConcurrency = randomItem(cores);
  } else {
    baseConfig.navigator.deviceMemory = randomItem(WIN_MEM);
    baseConfig.navigator.hardwareConcurrency = randomItem(WIN_CORES);
  }

  const { os: _os, chrome_version: _cv, ...safeOverrides } = overrides;

  if (safeOverrides.webgl) {
    if (safeOverrides.webgl.vendor && !safeOverrides.webgl.unmaskedVendor) {
      safeOverrides.webgl.unmaskedVendor = safeOverrides.webgl.vendor;
      if (safeOverrides.webgl.renderer) {
        safeOverrides.webgl.unmaskedRenderer = safeOverrides.webgl.renderer;
      }
    }
    safeOverrides.webgl.vendor = "WebKit";
    safeOverrides.webgl.renderer = "WebKit WebGL";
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

  const result = mergeDeep(baseConfig, safeOverrides);

  if (result.timezone && typeof result.timezone === "string") {
    result.timezone = { value: result.timezone, duration: 0 };
  }

  if (result.geolocation && typeof result.geolocation === "object") {
    result.geolocation = {
      latitude: result.geolocation.latitude ?? 0,
      longitude: result.geolocation.longitude ?? 0,
      accuracy: result.geolocation.accuracy ?? 100,
    };
  }

  if (osKey === "mac" || osKey === "mac_apple_silicon") {
    result.navigator.hardwareConcurrency = 8;
    const validChromeMem = [4, 8];
    if (!validChromeMem.includes(result.navigator.deviceMemory)) {
      result.navigator.deviceMemory = 8;
    }
  } else if (osKey === "windows" || osKey === "linux") {
    if (result.navigator.deviceMemory > 8) result.navigator.deviceMemory = 8;
  }

  if (result.client_hints) {
    result.client_hints.architecture = osKey === "mac_apple_silicon" ? "arm" : "x86";
    result.client_hints.platform = osProfile.platform;
    result.client_hints.platform_version = result.client_hints.platform_version || osProfile.platform_version;
  }

  if (result.navigator) {
    result.navigator.platform = osProfile.navigator_platform;
  }

  result.hide_parse_html_unsafe = false;

  if (result.webgl?.unmaskedRenderer && result.webgl?.renderer) {
    const gpuModelMatch = result.webgl.unmaskedRenderer.match(/Apple (M\d+)/);
    if (gpuModelMatch) {
      const gpuModel = gpuModelMatch[1];
      result.webgl.renderer = result.webgl.renderer.replace(/Apple M\d+/, `Apple ${gpuModel}`);
    }
  }

  if (result.navigator && result.navigator.language && !result.languages) {
    const lang = result.navigator.language;
    const shortLang = lang.split("-")[0];
    result.languages = lang.includes("-") && shortLang !== lang ? [lang, shortLang] : [lang];
  }

  if (result.navigator) {
    delete result.navigator.languages;
  }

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

export function getWebglConfigs(os) {
  const profiles = UA_PROFILES.filter((p) => p.os === os);
  const configs = [];
  for (const profile of profiles) {
    for (const cfg of profile.webgl_configs) {
      const match = cfg.unmaskedRenderer.match(/ANGLE \((.+)\)/);
      const label = match ? match[1] : cfg.unmaskedRenderer;
      configs.push({ label, ...cfg });
    }
  }
  return configs;
}

export function getAvailableOs() {
  return [
    { value: "mac_apple_silicon", label: "macOS (Apple Silicon)" },
    { value: "mac", label: "macOS (Intel)" },
    { value: "windows", label: "Windows" },
    { value: "linux", label: "Linux" },
  ];
}

export function generateScreenBounds(baseWidth, baseHeight, osKey, existingScreen = {}) {
  const isMac = osKey === "mac" || osKey === "mac_apple_silicon";

  let taskbarHeight = 40;
  if (isMac) {
    taskbarHeight = baseWidth === 1512 || baseWidth === 1728 || baseWidth === 1710 ? 38 : 25;
  }

  const availTop = isMac ? taskbarHeight : 0;
  const availHeight = baseHeight - taskbarHeight;
  const chromeUIHeight = isMac ? 78 : 87;

  const outerHeight = baseHeight;
  const innerHeight = outerHeight - chromeUIHeight;

  const result = {
    ...existingScreen,
    width: baseWidth,
    height: baseHeight,
    availWidth: baseWidth,
    availHeight,
    availTop,
    availLeft: 0,
    outerWidth: baseWidth,
    outerHeight,
    innerWidth: baseWidth,
    innerHeight,
  };

  if (existingScreen.devicePixelRatio !== undefined) result.devicePixelRatio = existingScreen.devicePixelRatio;
  if (existingScreen.colorDepth !== undefined) result.colorDepth = existingScreen.colorDepth;
  if (existingScreen.pixelDepth !== undefined) result.pixelDepth = existingScreen.pixelDepth;

  return result;
}

const LEGACY_ROOT_FIELDS = [
  "user_agent",
  "full_version",
  "brands",
  "full_version_list",
  "platform",
  "platform_version",
  "resolution",
  "os",
  "vendor",
  "architecture",
  "bitness",
  "mobile",
  "model",
  "chrome_version",
  "hardware_concurrency",
  "device_memory",
  "canvas_noise",
  "canvas_seed",
  "audio_noise",
  "audio_seed",
  "webgl_vendor",
  "webgl_renderer",
  "webgl_unmasked_vendor",
  "webgl_unmasked_renderer",
];

/**
 * Strip all version/OS-derived fields from a fingerprint object so that
 * generateFingerprint() always recomputes them from scratch and they stay
 * internally consistent.
 *
 * @param {object} fp - raw fingerprint object
 * @param {boolean} isOsChanged - if true, also wipe WebGL and hardware fields
 */
function cleanFingerprint(fp, isOsChanged = false) {
  if (!fp || typeof fp !== "object") return {};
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

function normalizeCreateResolutionMode(fp) {
  if (!fp || typeof fp !== "object") return;
  if (fp._resolutionMode === "default") {
    fp._resolutionMode = "fit";
  }
}

/**
 * Resolve Chrome version tuple [majorVersion, fullVersion] from multiple sources
 * with priority: requestFp.chrome_version → user_agent → existingFp.client_hints.full_version
 */
function resolveChromeVersion(requestFp, userAgent, existingFp = null) {
  if (Array.isArray(requestFp?.chrome_version)) {
    const [maj, fv] = requestFp.chrome_version;
    if (maj && fv) return [maj, fv];
  }

  const ua = userAgent || requestFp?.user_agent;
  if (ua) {
    const m = ua.match(/Chrome\/(\d+)\./);
    if (m) {
      const major = m[1];
      const existingFull = existingFp?.client_hints?.full_version;
      const fv = existingFull && existingFull.startsWith(`${major}.`) ? existingFull : `${major}.0.0.0`;
      return [major, fv];
    }
  }

  const existingFull = existingFp?.client_hints?.full_version;
  if (existingFull) {
    const m = existingFull.match(/^(\d+)\./);
    if (m) return [m[1], existingFull];
  }

  return undefined;
}

export function computeCreateFingerprint(input, defaultWidth, defaultHeight) {
  const os = input.os || input.fingerprint?.os || "linux";
  const requestFp = input.fingerprint || {};

  const chromeVersion = resolveChromeVersion(requestFp, input.userAgent);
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

export function computeUpdateFingerprint(existing, patch) {
  const fingerprintChanged = Boolean(patch.fingerprint || patch.screen || patch.os || patch.userAgent);
  if (!fingerprintChanged) return null;

  const existingFp = existing.fingerprint || {};
  const isOsChanged = Boolean(patch.os && patch.os !== existing.os);
  const effectiveOs = patch.os ?? existing.os ?? "linux";

  const stableExistingFp = cleanFingerprint(existingFp, isOsChanged);
  const requestFp = patch.fingerprint || {};
  const cleanedRequestFp = cleanFingerprint(requestFp, false);
  normalizeCreateResolutionMode(cleanedRequestFp);

  for (const key of Object.keys(requestFp)) {
    if (requestFp[key] === null) delete stableExistingFp[key];
  }

  const chromeVersion = resolveChromeVersion(requestFp, patch.userAgent, existingFp);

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
