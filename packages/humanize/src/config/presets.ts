/**
 * config/presets.ts
 * Built-in presets + deep merge utility.
 */

import type { HumanConfig } from "./types.js";

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export const defaultConfig: HumanConfig = {
  keyboard: {
    speedPreset: "normal",
    typoRate: 0.02,
    enableTypos: true,
    enableRollover: true,
    enableFatigue: true,
    enableRhythm: true,
    fatigueOnsetChars: 80,
    useCdpDispatch: true,
    layout: "qwerty",
  },
  mouse: {
    minSteps: 10,
    maxSteps: 60,
    jitterRadius: 1.2,
    dwellMin: 200,
    dwellMax: 800,
    overshootChance: 0.25,
    overshootPxRange: [8, 25] as [number, number],
    clickHoldMin: 50,
    clickHoldMax: 180,
    easing: "cubic",
  },
  scroll: {
    burstMin: 15,
    burstMax: 40,
    flickMin: 80,
    flickMax: 450,
    interBurstMin: 40,
    interBurstMax: 300,
    enableOvershoot: true,
    enableContentPause: true,
    enableDeltaXDrift: true,
    enableModifierVariance: true,
    targetZone: [0.2, 0.8] as [number, number],
    profileOs: "mac",
  },
  actionability: {
    timeout: 10000,
    checkStable: true,
    checkVisible: true,
    checkEnabled: true,
    checkReceivesEvents: false,
  },
  session: {
    initialCursorX: 0,
    initialCursorY: 0,
    idleBetweenActions: false,
    idleDurationRange: [200, 800] as [number, number],
  },
};

export const carefulConfig: HumanConfig = {
  ...defaultConfig,
  keyboard: { ...defaultConfig.keyboard, speedPreset: "slow", typoRate: 0.03 },
  mouse: {
    ...defaultConfig.mouse,
    dwellMin: 400,
    dwellMax: 1200,
    overshootChance: 0.35,
  } as HumanConfig["mouse"],
  scroll: {
    ...defaultConfig.scroll,
    interBurstMin: 80,
    interBurstMax: 500,
  } as HumanConfig["scroll"],
};

export const fastConfig: HumanConfig = {
  ...defaultConfig,
  keyboard: {
    ...defaultConfig.keyboard,
    speedPreset: "fast",
    typoRate: 0.01,
    enableRollover: true,
  },
  mouse: {
    ...defaultConfig.mouse,
    dwellMin: 80,
    dwellMax: 300,
    overshootChance: 0.15,
  } as HumanConfig["mouse"],
  scroll: {
    ...defaultConfig.scroll,
    interBurstMin: 20,
    interBurstMax: 150,
  } as HumanConfig["scroll"],
};

export const PRESETS = {
  default: defaultConfig,
  careful: carefulConfig,
  fast: fastConfig,
} as const;

export type PresetName = keyof typeof PRESETS;

export function mergeConfig(base: HumanConfig, override: DeepPartial<HumanConfig>): HumanConfig {
  return {
    keyboard: { ...base.keyboard, ...(override.keyboard ?? {}) },
    mouse: { ...base.mouse, ...(override.mouse ?? {}) } as HumanConfig["mouse"],
    scroll: { ...base.scroll, ...(override.scroll ?? {}) } as HumanConfig["scroll"],
    actionability: { ...base.actionability, ...(override.actionability ?? {}) },
    session: { ...base.session, ...(override.session ?? {}) } as HumanConfig["session"],
  };
}
