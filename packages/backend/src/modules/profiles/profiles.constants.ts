import type { ChromeVersion, UserAgentProfile, WebGLConfig } from './profiles.interface.js';

export type { ChromeVersion, UserAgentProfile, WebGLConfig };

export const UA_PROFILES: readonly UserAgentProfile[] = Object.freeze([
  {
    navigator_platform: 'MacIntel',
    os: 'mac',
    platform: 'macOS',
    platform_version: '15.2.0',
    webgl_configs: [
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Intel, Intel(R) Iris Plus Graphics, OpenGL 4.1)',
        unmaskedVendor: 'Google Inc. (Intel)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 630, OpenGL 4.1)',
        unmaskedVendor: 'Google Inc. (Intel)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (ATI Technologies Inc., AMD Radeon Pro 5500M OpenGL Engine, OpenGL 4.1)',
        unmaskedVendor: 'Google Inc. (ATI Technologies Inc.)',
        vendor: 'WebKit',
      },
    ],
    user_agent: (majorVersion, _fullVersion) =>
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorVersion}.0.0.0 Safari/537.36`,
  },
  {
    navigator_platform: 'MacIntel',
    os: 'mac_apple_silicon',
    platform: 'macOS',
    platform_version: '15.2.0',
    webgl_configs: [
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)',
        unmaskedVendor: 'Google Inc. (Apple)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',
        unmaskedVendor: 'Google Inc. (Apple)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)',
        unmaskedVendor: 'Google Inc. (Apple)',
        vendor: 'WebKit',
      },
    ],
    user_agent: (majorVersion, _fullVersion) =>
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorVersion}.0.0.0 Safari/537.36`,
  },
  {
    navigator_platform: 'Win32',
    os: 'windows',
    platform: 'Windows',
    platform_version: '10.0.0',
    webgl_configs: [
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
        unmaskedVendor: 'Google Inc. (NVIDIA)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
        unmaskedVendor: 'Google Inc. (NVIDIA)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)',
        unmaskedVendor: 'Google Inc. (Intel)',
        vendor: 'WebKit',
      },
    ],
    user_agent: (majorVersion, _fullVersion) =>
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorVersion}.0.0.0 Safari/537.36`,
  },
  {
    navigator_platform: 'Linux x86_64',
    os: 'linux',
    platform: 'Linux',
    platform_version: '',
    webgl_configs: [
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (NVIDIA, Vulkan 1.3.0 (NVIDIA GeForce RTX 3060), GLSL 4.60)',
        unmaskedVendor: 'Google Inc. (NVIDIA)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (AMD, Vulkan 1.3.255 (AMD RADV NAVI22), GLSL 4.60)',
        unmaskedVendor: 'Google Inc. (AMD)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Intel, Vulkan 1.3.255 (Intel(R) UHD Graphics 620 (KBL GT2)), GLSL 4.60)',
        unmaskedVendor: 'Google Inc. (Intel)',
        vendor: 'WebKit',
      },
    ],
    user_agent: (majorVersion, _fullVersion) =>
      `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorVersion}.0.0.0 Safari/537.36`,
  },
  {
    navigator_platform: 'Linux armv8l',
    os: 'android',
    platform: 'Android',
    platform_version: '13',
    webgl_configs: [
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)',
        unmaskedVendor: 'Google Inc. (Qualcomm)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (Qualcomm, Adreno (TM) 730, OpenGL ES 3.2)',
        unmaskedVendor: 'Google Inc. (Qualcomm)',
        vendor: 'WebKit',
      },
      {
        renderer: 'WebKit WebGL',
        unmaskedRenderer: 'ANGLE (ARM, Mali-G715 MC11, OpenGL ES 3.2)',
        unmaskedVendor: 'Google Inc. (ARM)',
        vendor: 'WebKit',
      },
    ],
    user_agent: (majorVersion, _fullVersion) =>
      `Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${majorVersion}.0.0.0 Mobile Safari/537.36`,
  },
]);

export const CHROME_VERSIONS: readonly ChromeVersion[] = Object.freeze([
  ['140', '140.0.7239.90'],
  ['141', '141.0.7322.52'],
  ['142', '142.0.7393.86'],
  ['143', '143.0.7336.84'],
  ['144', '144.0.7512.54'],
  ['145', '145.0.7632.119'],
  ['146', '146.0.7680.154'],
  ['148', '148.0.7778.215'],
  ['149', '149.0.7827.200'],
]);

export const MAC_M1_CORES: readonly number[] = Object.freeze([8]);
export const MAC_M1_MEM: readonly number[] = Object.freeze([8, 16]);
export const MAC_M2_CORES: readonly number[] = Object.freeze([8]);
export const MAC_M2_MEM: readonly number[] = Object.freeze([8, 16]);
export const MAC_M3_CORES: readonly number[] = Object.freeze([8]);
export const MAC_M3_MEM: readonly number[] = Object.freeze([8, 16]);
export const WIN_CORES: readonly number[] = Object.freeze([4, 6, 8, 10, 12, 16, 20, 24]);
export const WIN_MEM: readonly number[] = Object.freeze([4, 8, 16, 32, 64]);
