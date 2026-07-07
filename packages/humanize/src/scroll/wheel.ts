/**
 * scroll/wheel.ts
 * humanScroll — exponential decay burst + Poisson inter-burst delay.
 *
 * Features from botzvn (superior to Cloak's uniform chunks):
 *  - Exponential decay micro-burst (simulates OS wheel event coalescing)
 *  - Poisson inter-flick delay (bursty human timing)
 *  - DeltaX drift (real trackpad behavior, 45% of events)
 *  - OS-specific modifier variance (macOS Ctrl = pinch/zoom guard)
 *  - Overshoot + correction for long scrolls
 *  - Content-aware pause hook (for lazy-loaded content)
 */

import type { RawDriver } from "../adapters/types.js";
import type { CursorState } from "../session/cursor.js";
import type { HumanConfig } from "../config/types.js";
import { gaussianRandom, clamp, poissonDelay, sleep, rand, randInt } from "../core/math.js";

export interface ScrollOptions {
  distance: number;
  direction: "up" | "down" | "left" | "right";
  onMidPause?: () => Promise<void>;
  signal?: AbortSignal;
}

export function generateExponentialDecayBurst(totalDelta: number, burstSize: number, random: () => number = Math.random): number[] {
  const events: number[] = [];
  const total = Math.round(Math.abs(totalDelta));
  if (total === 0) return events;
  const sign = totalDelta > 0 ? 1 : -1;

  const eventCount = Math.min(Math.max(1, Math.floor(burstSize)), total);
  const decayRate = 0.78 + random() * 0.12;
  const weights: number[] = [];
  let amplitude = 1;
  for (let i = 0; i < eventCount; i++) {
    weights.push(Math.max(0.02, amplitude * (0.85 + random() * 0.3)));
    amplitude *= decayRate;
  }

  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  let remaining = total;
  for (let i = 0; i < eventCount; i++) {
    const remainingEvents = eventCount - i - 1;
    const proportional = Math.round((total * weights[i]!) / weightTotal);
    const delta = i === eventCount - 1 ? remaining : clamp(proportional, 1, Math.max(1, remaining - remainingEvents));
    events.push(sign * delta);
    remaining -= delta;
  }

  return events;
}

export async function humanScroll(driver: RawDriver, cursor: CursorState, options: ScrollOptions, config: HumanConfig): Promise<void> {
  const { burstMin, burstMax, flickMin, flickMax, interBurstMin, interBurstMax, enableOvershoot, enableDeltaXDrift, enableModifierVariance, enableContentPause, profileOs } = config.scroll;

  const { distance, direction, onMidPause, signal } = options;

  const isVertical = direction === "up" || direction === "down";
  const sign = direction === "down" || direction === "right" ? 1 : -1;

  let remaining = Math.abs(distance);
  let sentTotal = 0;
  let flickCount = 0;

  while (remaining > 0) {
    if (signal?.aborted) return;
    const burstSize = randInt(burstMin, burstMax);
    const burstDelta = Math.min(remaining, rand(flickMin, flickMax));
    const events = generateExponentialDecayBurst(burstDelta * sign, burstSize);

    for (const rawDelta of events) {
      if (signal?.aborted) return;
      let deltaX = 0;
      let deltaY = 0;

      if (enableModifierVariance && profileOs === "mac" && Math.random() < 0.02) {
        await sleep(rand(8, 20));
        continue;
      }

      if (isVertical) {
        deltaY = rawDelta;
        if (enableDeltaXDrift && Math.random() < 0.45) {
          deltaX = gaussianRandom(0, 2);
        }
      } else {
        deltaX = rawDelta;
        if (enableDeltaXDrift && Math.random() < 0.3) {
          deltaY = gaussianRandom(0, 1.5);
        }
      }

      await driver.mouseWheel(Math.round(deltaX), Math.round(deltaY));

      await sleep(rand(8, 22));
    }

    const burstActual = events.reduce((s, e) => s + Math.abs(e), 0);
    remaining -= burstActual;
    sentTotal += burstActual;
    flickCount++;

    if (remaining <= 0) break;

    const poissonMs = poissonDelay(30);
    const interBurstMs = rand(interBurstMin, interBurstMax) + poissonMs;
    await sleep(interBurstMs);
    if (signal?.aborted) return;

    if (enableContentPause && flickCount % 3 === 0 && Math.random() < 0.35) {
      await sleep(rand(300, 900));
      if (onMidPause) await onMidPause();
    }
  }

  if (enableOvershoot && distance > 300 && Math.random() < 0.35) {
    const overshootDelta = rand(20, 60) * sign;
    await sleep(rand(60, 140));
    await driver.mouseWheel(0, -Math.round(overshootDelta));
    await sleep(rand(80, 200));
    await driver.mouseWheel(0, Math.round(overshootDelta * 0.8));
  }
}
