/**
 * keyboard/type.ts
 * humanType — full biometric-grade typing simulation.
 *
 * Layers (from botzvn actionHelpers.js, enhanced):
 *  1. QWERTY/multi-layout finger map (physical key positions)
 *  2. Fitts' Law flight time (distance-based inter-key interval)
 *  3. Gaussian dwell time (key hold duration)
 *  4. Key rollover (30% chance overlap with previous key)
 *  5. Word/sentence rhythm pauses
 *  6. Adjacent-key typo simulation + backspace correction
 *  7. Burst rhythm (3–8 chars/burst, micro-pause between bursts)
 *  8. Fatigue drift (gradual slowdown after N chars)
 *  9. Speed presets (slow/normal/fast)
 * 10. CDP direct dispatch (isTrusted=true, native key codes) — from Cloak
 */

import type { RawDriver } from "../adapters/types.js";
import type { HumanConfig } from "../config/types.js";
import { cdpDispatchKey, cdpTypeChar } from "./cdp-dispatch.js";
import { getAdjacentKeys, getFingerInfo } from "../core/finger-map.js";
import { clamp, gaussianRandom, poissonDelay, sleep } from "../core/math.js";

// ─── Speed Presets ───────────────────────────────────────────────────────────

const SPEED_PRESETS = {
  slow: { meanIKI: 220, dwellScale: 1.2 },
  normal: { meanIKI: 140, dwellScale: 1.0 },
  fast: { meanIKI: 85, dwellScale: 0.85 },
};

// ─── Fitts' Law Flight Time ───────────────────────────────────────────────────

function calcFlightTime(prevChar: string | null, nextChar: string, baseIKI: number, layout: HumanConfig["keyboard"]["layout"]): number {
  if (!prevChar) return baseIKI * (0.8 + Math.random() * 0.6);

  const prevInfo = getFingerInfo(prevChar, layout);
  const nextInfo = getFingerInfo(nextChar, layout);

  if (!prevInfo || !nextInfo) {
    return Math.max(30, gaussianRandom(baseIKI, baseIKI * 0.2));
  }

  const rowDist = Math.abs(prevInfo.row - nextInfo.row);
  const colDist = Math.abs(prevInfo.col - nextInfo.col);
  const distance = Math.sqrt(rowDist ** 2 + colDist ** 2);
  const fittsTime = 40 + 30 * Math.log2(distance + 1);

  let modifier = 1.0;

  if (prevChar.toLowerCase() === nextChar.toLowerCase()) {
    return Math.max(40, gaussianRandom(baseIKI * 0.9, 15));
  }

  if (prevInfo.hand === nextInfo.hand && prevInfo.finger === nextInfo.finger) {
    modifier = 1.4 + Math.random() * 0.3;
  } else if (prevInfo.hand === nextInfo.hand) {
    modifier = 1.1 + Math.random() * 0.15;
  } else {
    modifier = 0.75 + Math.random() * 0.15;
  }

  const rawTime = fittsTime * modifier;
  return Math.max(25, Math.round(gaussianRandom(rawTime, rawTime * 0.15)));
}

// ─── Dwell Time ──────────────────────────────────────────────────────────────

function calcDwellTime(char: string, dwellScale: number): number {
  if (char === " " || char === "Enter") {
    return clamp(Math.round(gaussianRandom(110, 30) * dwellScale), 50, 280);
  }
  return clamp(Math.round(gaussianRandom(92, 22) * dwellScale), 40, 220);
}

// ─── Rhythm Pause ────────────────────────────────────────────────────────────

function calcRhythmPause(char: string): number {
  if (char === " ") return clamp(Math.round(gaussianRandom(60, 35)), 10, 200);
  if (".!?".includes(char)) return clamp(Math.round(gaussianRandom(280, 120)), 80, 600);
  if (",;:".includes(char)) return clamp(Math.round(gaussianRandom(100, 50)), 30, 300);
  if (char === "\n") return clamp(Math.round(gaussianRandom(400, 150)), 150, 900);
  return 0;
}

// ─── Main humanType ──────────────────────────────────────────────────────────

const SHIFT_CHARS = new Set('~!@#$%^&*()_+{}|:"<>?');

export async function humanType(driver: RawDriver, text: string, config: HumanConfig): Promise<void> {
  if (!text || text.length === 0) return;

  const {
    speedPreset,
    meanIKI: meanIKIOverride,
    dwellScale: dwellScaleOverride,
    typoRate,
    enableTypos,
    enableRollover,
    enableFatigue,
    enableRhythm,
    fatigueOnsetChars,
    useCdpDispatch,
    layout,
  } = config.keyboard;

  const preset = SPEED_PRESETS[speedPreset];
  const baseIKI = meanIKIOverride ?? preset.meanIKI;
  const dwellScale = dwellScaleOverride ?? preset.dwellScale;

  let burstCounter = 0;
  let burstLength = Math.floor(3 + Math.random() * 6);
  let fatigueMultiplier = 1.0;
  const totalChars = text.length;

  let prevKeyDown: { key: string; shift: boolean } | null = null;
  let prevChar: string | null = null;

  await sleep(clamp(Math.round(gaussianRandom(150, 60)), 50, 400));

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    const isUpperCase = char !== char.toLowerCase() && char === char.toUpperCase();
    const needsShift = isUpperCase || SHIFT_CHARS.has(char);

    if (enableFatigue && i > fatigueOnsetChars) {
      const progress = (i - fatigueOnsetChars) / Math.max(1, totalChars - fatigueOnsetChars);
      fatigueMultiplier = 1.0 + progress * 0.2;
      if (Math.random() < 0.05) fatigueMultiplier = 0.85;
    }

    let flightMs = calcFlightTime(prevChar, char, baseIKI, layout) * fatigueMultiplier;

    if (enableRhythm && prevChar) flightMs += calcRhythmPause(prevChar);

    burstCounter++;
    if (burstCounter >= burstLength) {
      flightMs += clamp(Math.round(gaussianRandom(40, 20)), 15, 100);
      burstCounter = 0;
      burstLength = Math.floor(3 + Math.random() * 6);
    }

    if (i > 10 && Math.random() < 0.03) {
      await sleep(clamp(Math.round(gaussianRandom(350, 120)), 150, 700));
    }

    const dwellMs = calcDwellTime(char, dwellScale);

    if (enableRollover && prevKeyDown && Math.random() < 0.3) {
      const overlap = clamp(Math.round(gaussianRandom(22, 8)), 8, 45);
      await sleep(Math.max(0, flightMs - overlap));

      if (useCdpDispatch) {
        if (needsShift) await cdpDispatchKey(driver, "Shift", "keyDown");
        await cdpTypeChar(driver, char, needsShift, Math.max(10, dwellMs - overlap), sleep);
      } else {
        if (needsShift) await driver.keyDown("Shift");
        await driver.keyDown(char);
        await sleep(Math.min(overlap, 15));
        await driver.keyUp(prevKeyDown.key);
        if (prevKeyDown.shift) await driver.keyUp("Shift");
        await sleep(Math.max(10, dwellMs - overlap));
        await driver.keyUp(char);
        if (needsShift) await driver.keyUp("Shift");
      }
      prevKeyDown = null;
    } else {
      if (prevKeyDown?.key && !useCdpDispatch) {
        await driver.keyUp(prevKeyDown.key);
        if (prevKeyDown.shift) await driver.keyUp("Shift");
      }

      await sleep(Math.max(10, Math.round(flightMs)));

      if (enableTypos && Math.random() < typoRate) {
        const adj = getAdjacentKeys(char, layout);
        if (adj.length > 0) {
          const typoChar = adj[Math.floor(Math.random() * adj.length)]!;
          const typoDwell = calcDwellTime(typoChar, dwellScale);

          if (useCdpDispatch) {
            await cdpTypeChar(driver, typoChar, false, typoDwell, sleep);
          } else {
            await driver.keyDown(typoChar);
            await sleep(typoDwell);
            await driver.keyUp(typoChar);
          }

          await sleep(clamp(Math.round(gaussianRandom(200, 70)), 80, 400));

          const bsDwell = calcDwellTime("Backspace", dwellScale);
          if (useCdpDispatch) {
            await cdpTypeChar(driver, "Backspace", false, bsDwell, sleep);
          } else {
            await driver.keyDown("Backspace");
            await sleep(bsDwell);
            await driver.keyUp("Backspace");
          }

          await sleep(clamp(Math.round(gaussianRandom(90, 30)), 40, 180));
        }
      }

      if (useCdpDispatch) {
        if (needsShift) await cdpDispatchKey(driver, "Shift", "keyDown");
        await cdpTypeChar(driver, char, needsShift, dwellMs, sleep);
        if (needsShift) await cdpDispatchKey(driver, "Shift", "keyUp");
        prevKeyDown = null;
      } else {
        if (needsShift) {
          await driver.keyDown("Shift");
          await sleep(clamp(Math.round(gaussianRandom(30, 12)), 10, 60));
        }
        await driver.keyDown(char);
        await sleep(Math.max(15, dwellMs));
        prevKeyDown = { key: char, shift: needsShift };
      }
    }

    prevChar = char;
  }

  if (prevKeyDown?.key && !useCdpDispatch) {
    await driver.keyUp(prevKeyDown.key);
    if (prevKeyDown.shift) await driver.keyUp("Shift");
  }

  await sleep(clamp(Math.round(gaussianRandom(120, 50)), 40, 300));
}
