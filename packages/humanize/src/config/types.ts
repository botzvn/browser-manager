/**
 * config/types.ts
 * HumanConfig — full typed configuration for all humanize behaviors.
 * Merge of best-of-both: botzvn (biometrics) + CloakBrowser (runtime tunability).
 */

import type { KeyboardLayout } from "../core/finger-map.js";

export interface KeyboardConfig {
  speedPreset: "slow" | "normal" | "fast";
  meanIKI?: number;
  dwellScale?: number;
  typoRate: number;
  enableTypos: boolean;
  enableRollover: boolean;
  enableFatigue: boolean;
  enableRhythm: boolean;
  fatigueOnsetChars: number;
  useCdpDispatch: boolean;
  layout: KeyboardLayout;
}

export interface MouseConfig {
  minSteps: number;
  maxSteps: number;
  jitterRadius: number;
  dwellMin: number;
  dwellMax: number;
  overshootChance: number;
  overshootPxRange: [number, number];
  clickHoldMin: number;
  clickHoldMax: number;
  easing: "smoothstep" | "cubic";
}

export interface ScrollConfig {
  burstMin: number;
  burstMax: number;
  flickMin: number;
  flickMax: number;
  interBurstMin: number;
  interBurstMax: number;
  enableOvershoot: boolean;
  enableContentPause: boolean;
  enableDeltaXDrift: boolean;
  enableModifierVariance: boolean;
  targetZone: [number, number];
  profileOs: "mac" | "win" | "linux";
}

export interface ActionabilityConfig {
  timeout: number;
  checkStable: boolean;
  checkVisible: boolean;
  checkEnabled: boolean;
  checkReceivesEvents: boolean;
}

export interface SessionConfig {
  initialCursorX: number;
  initialCursorY: number;
  idleBetweenActions: boolean;
  idleDurationRange: [number, number];
}

export interface HumanConfig {
  keyboard: KeyboardConfig;
  mouse: MouseConfig;
  scroll: ScrollConfig;
  actionability: ActionabilityConfig;
  session: SessionConfig;
}
