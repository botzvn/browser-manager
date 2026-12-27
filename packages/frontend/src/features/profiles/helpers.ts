import { UA_FULL_VERSIONS, UA_OS_STRINGS, UA_VERSIONS } from './constants';

import type { CreateProfilePayload, ProfileData, ProfileForm } from './types';
import type { ProfileFormMappingResult, ProxyCheckResult, WebglOption } from './types';

const DEFAULT_UA_VERSION = UA_VERSIONS[0] || '149';

type StoredWebrtc = {
  policy?: string;
  fillIp?: string;
};

type StoredFingerprint = Record<string, unknown> & {
  clientHints?: {
    fullVersion?: string;
    platform?: string;
    platformVersion?: string;
    architecture?: string;
    bitness?: string;
    mobile?: boolean;
    wow64?: boolean;
    model?: string;
  };
  webrtc?: StoredWebrtc;
  canvas?: unknown;
  audio?: unknown;
  clientRects?: unknown;
  networkInfo?: unknown;
  webgl?: {
    renderer?: string;
    unmaskedRenderer?: string;
  };
  navigator?: {
    hardwareConcurrency?: number | string;
    deviceMemory?: number | string;
  };
  screen?: {
    width?: number;
    height?: number;
  };
  resolutionMode?: string;
};


export function osToUAKey(os: string): string {
  if (os === 'mac' || os === 'mac_apple_silicon') return 'mac';
  if (os === 'linux') return 'linux';
  if (os === 'android') return 'android';
  return 'win';
}


export function generateUA(os: string, ver: string): string {
  const uaKey = osToUAKey(os);
  const osStr = UA_OS_STRINGS[uaKey] || UA_OS_STRINGS.win;
  const mobile = uaKey === 'android' ? 'Mobile ' : '';
  return `Mozilla/5.0 (${osStr}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver}.0.0.0 ${mobile}Safari/537.36`;
}


export function detectDefaultOS(): string {
  return 'windows';
}


export function getDefaultHardware(os: string): { concurrency: number; memory: number } {
  if (os === 'mac_apple_silicon') return { concurrency: 8, memory: 8 };
  if (os === 'mac') return { concurrency: 4, memory: 8 };
  if (os === 'windows' || os === 'linux') return { concurrency: 8, memory: 8 };
  if (os === 'android' || os === 'ios') return { concurrency: 4, memory: 6 };
  return { concurrency: 8, memory: 8 };
}


export function getDefaultProfileForm(): ProfileForm {
  const defaultOs = detectDefaultOS();
  const defaultUaFullVersion = UA_FULL_VERSIONS[DEFAULT_UA_VERSION]?.[0] ?? '';

  return {
    browser_type: 'chrome',
    concurrency_config: null,
    device_memory: getDefaultHardware(defaultOs).memory,
    group_id: '',
    hardware_concurrency: getDefaultHardware(defaultOs).concurrency,
    media_saving_mode: 'off',
    memory_mode: 'off',
    name: '',
    native_display_strategy: 'isolated_slots',
    notes: '',
    os: defaultOs,
    platform_2fa: '',
    platform_password: '',
    platform_tabs: '',
    platform_url: '',
    platform_username: '',
    proxy_host: '',
    proxy_password: '',
    proxy_port: undefined,
    proxy_reset_url: '',
    proxy_type: 'http',
    proxy_username: '',
    rendering_mode: 'inherit',
    rendering_strategy: 'fixed-frame-rate',
    resource_saving_mode: 'maximum',
    runtime_mode: 'dedicated_process',
    runtime_scale: 0.5,
    runtime_scale_mode: 'off',
    tags: '',
    timer_throttling_mode: 'off',
    ua_full_version: defaultUaFullVersion,
    ua_version: DEFAULT_UA_VERSION,
    user_agent: generateUA(defaultOs, DEFAULT_UA_VERSION),
    blocked_urls: [],
    fingerprint_options: {
      language: 'based_on_ip',
      location: 'based_on_ip',
      resolution: 'auto_fit',
      timezone: 'based_on_ip',
      webrtc: 'Default',
      webrtc_ip: '',
      hardware: {
        audioContext: false,
        canvas: false,
        clientRects: false,
        mediaDevices: false,
        networkInfo: false,
        speechVoices: false,
        webgl: false,
      },
    },
    startup_args: [],
  };
}


function mapStoredWebrtcToForm(storedWebrtc?: StoredWebrtc): {
  webrtcLabel: string;
  webrtcIp: string;
} {
  let webrtcLabel = 'Default';
  let webrtcIp = '';

  if (storedWebrtc?.policy) {
    const webrtcPolicyMap: Record<string, string> = {
      altered: 'Altered',
      default: 'Default',
      disable: 'Off',
      disable_non_proxied_udp: 'Disable UDP',
      manual: 'Manual',
      public: 'Real',
    };

    webrtcLabel = webrtcPolicyMap[storedWebrtc.policy] || 'Default';
    webrtcIp = storedWebrtc.fillIp || '';
  }

  return { webrtcLabel, webrtcIp };
}


export function mapProfileToForm(profile: ProfileData): ProfileFormMappingResult {
  const storedFingerprint = (profile.fingerprint || {}) as StoredFingerprint;
  const uaMatch = (profile.user_agent || '').match(/Chrome\/(\d+)/);
  const uaVersion = uaMatch ? uaMatch[1] : DEFAULT_UA_VERSION;
  const storedFull = storedFingerprint.clientHints?.fullVersion;
  const uaFullVersion =
    storedFull && storedFull.startsWith(`${uaVersion}.`) ? storedFull : (UA_FULL_VERSIONS[uaVersion]?.[0] ?? '');

  const extWebgl = storedFingerprint.webgl || {};
  const storedUnmaskedRenderer = extWebgl.unmaskedRenderer || extWebgl.renderer || '';
  const { webrtcLabel, webrtcIp } = mapStoredWebrtcToForm(storedFingerprint.webrtc);
  const extHwConcurr = storedFingerprint.navigator?.hardwareConcurrency;
  const extDeviceMem = storedFingerprint.navigator?.deviceMemory;

  let resolutionMode: 'default' | 'auto_fit' | 'custom' = 'default';
  let customResolution: string | undefined = undefined;

  if (storedFingerprint.screen?.width && storedFingerprint.screen?.height) {
    const w = storedFingerprint.screen.width;
    const h = storedFingerprint.screen.height;
    customResolution = `${w}x${h}`;

    if (storedFingerprint.resolutionMode === 'custom') {
      resolutionMode = 'custom';
    } else if (storedFingerprint.resolutionMode === 'fit') {
      resolutionMode = 'auto_fit';
    } else if (storedFingerprint.resolutionMode === 'default') {
      resolutionMode = 'default';
    } else {
      // Legacy fallback if flag doesn't exist but has screen config
      const STANDARD_RES = [
        '2560x1600',
        '2560x1440',
        '1920x1080',
        '1728x1117',
        '1512x982',
        '1440x900',
        '1600x900',
        '1536x864',
        '1366x768',
        '1280x720',
      ];

      if (!STANDARD_RES.includes(customResolution)) {
        resolutionMode = 'custom';
      } else {
        resolutionMode = 'auto_fit';
      }
    }
  } else {
    // No screen object means we are using the default (no spoof) behavior
    resolutionMode = 'default';
  }

  return {
    storedUnmaskedRenderer,
    form: {
      blocked_urls: profile.blocked_urls || [],
      browser_type: profile.browser_type || 'chrome',
      concurrency_config: profile.concurrency_config ?? null,
      device_memory: extDeviceMem ? Number(extDeviceMem) : getDefaultHardware(profile.os || 'windows').memory,
      group_id: profile.group_id || '',
      hardware_concurrency: extHwConcurr
        ? Number(extHwConcurr)
        : getDefaultHardware(profile.os || 'windows').concurrency,
      media_saving_mode: profile.media_saving_mode || 'off',
      memory_mode: profile.memory_mode || 'off',
      name: profile.name,
      native_display_strategy: profile.nativeDisplayStrategy || 'isolated_slots',
      notes: profile.notes || '',
      os: profile.os,
      platform_2fa: profile.platform_2fa || '',
      platform_password: profile.platform_password || '',
      platform_tabs: profile.platform_tabs || '',
      platform_url: profile.platform_url || '',
      platform_username: profile.platform_username || '',
      proxy_host: profile.proxy_host || '',
      proxy_password: profile.proxy_password || '',
      proxy_port: profile.proxy_port || undefined,
      proxy_reset_url: profile.proxy_reset_url || '',
      proxy_type: profile.proxy_type || 'http',
      proxy_username: profile.proxy_username || '',
      rendering_mode: profile.rendering_mode || 'inherit',
      rendering_strategy: profile.rendering_strategy || 'adaptive',
      resource_saving_mode: profile.resource_saving_mode || profile.performance_mode || 'off',
      runtime_mode: profile.runtimeMode || 'dedicated_process',
      runtime_scale: profile.runtime_scale || 0.5,
      runtime_scale_mode: profile.runtime_scale_mode || 'off',
      startup_args: profile.startup_args || [],
      tags: profile.tags || '',
      timer_throttling_mode: profile.timer_throttling_mode || 'off',
      ua_full_version: uaFullVersion,
      ua_version: uaVersion,
      user_agent: profile.user_agent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      fingerprint_options: {
        custom_resolution: customResolution,
        language: 'based_on_ip',
        location: 'based_on_ip',
        resolution: resolutionMode,
        timezone: 'based_on_ip',
        webrtc: webrtcLabel,
        webrtc_ip: webrtcIp,
        hardware: {
          audioContext: !!storedFingerprint.audio,
          canvas: !!storedFingerprint.canvas,
          clientRects: !!storedFingerprint.clientRects,
          mediaDevices: false,
          networkInfo: !!storedFingerprint.networkInfo,
          speechVoices: false,
          webgl: false,
        },
      },
    },
  };
}


export function buildRandomizedProfileIdentity(
  os: string,
): Pick<ProfileForm, 'ua_version' | 'ua_full_version' | 'user_agent' | 'hardware_concurrency' | 'device_memory'> {
  const randomVer = UA_VERSIONS[Math.floor(Math.random() * UA_VERSIONS.length)];
  const hw = getDefaultHardware(os || 'windows');

  return {
    device_memory: hw.memory,
    hardware_concurrency: hw.concurrency,
    ua_full_version: UA_FULL_VERSIONS[randomVer]?.[0] ?? '',
    ua_version: randomVer,
    user_agent: generateUA(os, randomVer),
  };
}


export function parseProxyPaste(
  text: string,
  fallbackType: string,
): {
  host: string;
  port?: number;
  username?: string;
  password?: string;
  proxy_type?: string;
} | null {
  const raw = text.trim();
  if (!raw) return null;

  let host = '';
  let port = '';
  let username = '';
  let password = '';
  let type = fallbackType || 'http';

  try {
    if (raw.includes('://')) {
      const url = new URL(raw);
      type = url.protocol.replace(':', '');
      host = url.hostname;
      port = url.port;
      username = decodeURIComponent(url.username);
      password = decodeURIComponent(url.password);
    } else if (raw.includes('@')) {
      const [auth, server] = raw.split('@');
      const [u, p] = auth.split(':');
      const [h, prt] = server.split(':');
      username = u;
      password = p;
      host = h;
      port = prt;
    } else {
      const parts = raw.split(':');
      if (parts.length === 4) {
        if (!Number.isNaN(Number(parts[1]))) {
          host = parts[0];
          port = parts[1];
          username = parts[2];
          password = parts[3];
        } else if (!Number.isNaN(Number(parts[3]))) {
          username = parts[0];
          password = parts[1];
          host = parts[2];
          port = parts[3];
        }
      } else if (parts.length === 2) {
        host = parts[0];
        port = parts[1];
      } else {
        return null;
      }
    }
  } catch {
    return null;
  }

  if (!host) return null;

  const result: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    proxy_type?: string;
  } = { host };

  if (port) {
    result.port = parseInt(port, 10) || undefined;
  }
  if (username) {
    result.username = username;
  }
  if (password) {
    result.password = password;
  }
  if (['http', 'https', 'socks5'].includes(type)) {
    result.proxy_type = type;
  }

  return result;
}


export function buildProfilePayload({
  form,
  proxyCheck,
  selectedGpu,
}: {
  form: ProfileForm;
  proxyCheck: ProxyCheckResult | null;
  selectedGpu: WebglOption | null;
}): CreateProfilePayload {
  const { fingerprint_options, ua_os: _uaOs, ua_version: _uaVersion, ua_full_version, ...rest } = form;
  const fpOverrides: Record<string, unknown> = {};
  const webrtcConfig: Record<string, unknown> = {};

  const fpOpts = fingerprint_options || {
    language: 'based_on_ip',
    location: 'based_on_ip',
    timezone: 'based_on_ip',
    webrtc: 'Default',
    webrtc_ip: '',
  };

  if (fpOpts.webrtc === 'Off') webrtcConfig.policy = 'disable';
  else if (fpOpts.webrtc === 'Real' || fpOpts.webrtc === 'Chuyển tiếp') webrtcConfig.policy = 'public';
  else if (fpOpts.webrtc === 'Disable UDP' || fpOpts.webrtc === 'Cấm dùng')
    webrtcConfig.policy = 'disable_non_proxied_udp';
  else if (fpOpts.webrtc === 'Altered' || fpOpts.webrtc === 'Thay thế') webrtcConfig.policy = 'altered';
  else if (fpOpts.webrtc === 'Manual') {
    webrtcConfig.policy = 'manual';
    webrtcConfig.fillIp = fpOpts.webrtc_ip || '';
  } else {
    // "Default" và mọi unknown value đều dùng "default" — pass all ICE candidates (typ host/srflx/relay)
    webrtcConfig.policy = 'default';
  }

  fpOverrides.webrtc = webrtcConfig;

  if (fpOpts.timezone === 'based_on_ip' && proxyCheck?.timezone) {
    fpOverrides.timezone = proxyCheck.timezone;
  }

  if (fpOpts.location === 'based_on_ip' && proxyCheck?.latitude && proxyCheck?.longitude) {
    fpOverrides.geolocation = {
      accuracy: 100,
      latitude: proxyCheck.latitude,
      longitude: proxyCheck.longitude,
    };
  } else if (fpOpts.location === 'block') {
    fpOverrides.geolocation = null;
  }

  if (fpOpts.language === 'based_on_ip' && proxyCheck?.languages) {
    fpOverrides.languages = proxyCheck.languages;
  } else if (fpOpts.language === 'custom' && fpOpts.custom_language) {
    fpOverrides.languages = fpOpts.custom_language;
  } else if (fpOpts.language === 'real') {
    fpOverrides.languages = 'REAL';
  }

  if (fpOpts.display_language === 'custom' && fpOpts.custom_display_language) {
    fpOverrides.displayLanguage = fpOpts.custom_display_language;
  } else if (fpOpts.display_language === 'real') {
    fpOverrides.displayLanguage = 'REAL';
  }

  const resolution = !fpOpts.resolution || fpOpts.resolution === 'predefined' ? 'auto_fit' : fpOpts.resolution;

  if (resolution === 'auto_fit') {
    if (typeof window !== 'undefined' && window.screen) {
      fpOverrides.screen = {
        hostHeight: window.screen.height,
        hostWidth: window.screen.width,
      };

      fpOverrides.resolutionMode = 'fit';
    }
  } else if (resolution === 'default') {
    fpOverrides.resolutionMode = 'default';
    // Do not attach screen payload, allowing API and Chrome to fallback to real hardware bounds
  } else if (resolution === 'custom' && fpOpts.custom_resolution) {
    fpOverrides.resolutionMode = 'custom';
    const [w, h] = fpOpts.custom_resolution.split('x').map(Number);
    if (w && h) {
      const availH = h - (form.os === 'mac' ? 44 : 40);

      // Dynamic Chrome UI height logic matching API:
      // If code runs in a browser environment, we can check navigator.platform
      // "Mac" -> 78px, "Win" -> 87px
      let uiHeight = 87;
      if (typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac')) {
        uiHeight = 78;
      }

      fpOverrides.screen = {
        width: w,
        height: h,
        availWidth: w,
        availHeight: availH,
        innerWidth: w,
        innerHeight: h - uiHeight, // outerHeight is h, minus UI offset
        outerWidth: w,
        outerHeight: h,
        devicePixelRatio: 1.0,
      };
    }
  }

  if (fpOpts.fonts === 'custom' && fpOpts.custom_fonts) {
    fpOverrides.fonts = fpOpts.custom_fonts
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }

  // NOTE: Do NOT set full_version at root fingerprint level.
  // Pass chrome_version as [major, fullVersion] so backend routes it correctly
  // into client_hints.full_version via generateFingerprint().
  if (ua_full_version && _uaVersion) {
    fpOverrides.chromeVersion = [_uaVersion, ua_full_version];
  }

  if (fpOpts.hardware?.canvas) fpOverrides.canvas = { noise: 0.5 };
  else fpOverrides.canvas = null;

  if (fpOpts.hardware?.audioContext) fpOverrides.audio = { noise: 0.02 };
  else fpOverrides.audio = null;

  if (fpOpts.hardware?.clientRects) fpOverrides.clientRects = { heightScale: 1.05 };
  else fpOverrides.clientRects = null;
  if (fpOpts.hardware?.networkInfo) {
    fpOverrides.networkInfo = {
      downlink: parseFloat((Math.random() * 9 + 1).toFixed(1)),
      rtt: [50, 100, 150, 200, 250][Math.floor(Math.random() * 5)],
    };
  }

  if (selectedGpu) {
    fpOverrides.webgl = {
      renderer: selectedGpu.renderer,
      unmaskedRenderer: selectedGpu.unmaskedRenderer,
      unmaskedVendor: selectedGpu.unmaskedVendor,
      vendor: selectedGpu.vendor,
    };
  }

  // Inject core hardware metrics inside fingerprint so backend and Chrome generator can see and respect them
  fpOverrides.navigator = {
    deviceMemory: form.device_memory,
    hardwareConcurrency: form.hardware_concurrency,
  };

  // startup_args is a root-level profile field, NOT stored in fingerprint.
  // Do not write into fpOverrides to avoid polluting the fingerprint object.

  const payload: CreateProfilePayload = { ...rest };

  if (Object.keys(fpOverrides).length > 0) {
    payload.fingerprint = fpOverrides;
  }

  return payload;
}
