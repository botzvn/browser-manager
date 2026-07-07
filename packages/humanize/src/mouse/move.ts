/**
 * mouse/move.ts
 * humanMove — Bézier cursor movement with persistent state tracking.
 *
 * Features:
 *  - Cubic/smoothstep easing (configurable)
 *  - Random Bézier control points (different curve each call)
 *  - Micro-jitter via Gaussian noise on intermediate steps
 *  - Overshoot + correction (25% chance by default)
 *  - Cursor state updated after every step — no teleporting
 */

import type { RawDriver } from "../adapters/types.js";
import type { CursorState } from "../session/cursor.js";
import type { HumanConfig } from "../config/types.js";
import { bezierPoint, smoothstep, cubicEaseInOut, randomControlPoints } from "../core/bezier.js";
import { gaussianRandom, clamp, sleep } from "../core/math.js";

export async function humanMove(driver: RawDriver, cursor: CursorState, targetX: number, targetY: number, config: HumanConfig): Promise<void> {
  const viewport = driver.getViewportSize() ?? { width: 1280, height: 800 };
  const { minSteps, maxSteps, jitterRadius, overshootChance, overshootPxRange, easing } = config.mouse;

  const start = { x: cursor.x, y: cursor.y };
  const end = { x: targetX, y: targetY };

  const dist = Math.sqrt((end.x - start.x) ** 2 + (end.y - start.y) ** 2);

  if (dist < 2) return;

  const numSteps = clamp(Math.round(dist / 15), minSteps, maxSteps);
  const [cp1, cp2] = randomControlPoints(start, end);

  const easeFn = easing === "cubic" ? cubicEaseInOut : smoothstep;

  for (let i = 0; i <= numSteps; i++) {
    const rawT = i / numSteps;
    const t = easeFn(rawT);

    let x = bezierPoint(t, start.x, cp1.x, cp2.x, end.x);
    let y = bezierPoint(t, start.y, cp1.y, cp2.y, end.y);

    if (i > 0 && i < numSteps) {
      x += gaussianRandom(0, jitterRadius);
      y += gaussianRandom(0, jitterRadius);
    }

    const fx = clamp(Math.round(x), 0, viewport.width);
    const fy = clamp(Math.round(y), 0, viewport.height);

    await driver.mouseMove(fx, fy);
    cursor.update(fx, fy);

    await sleep(8 + Math.round(Math.random() * 10));
  }

  if (Math.random() < overshootChance) {
    const [minPx, maxPx] = overshootPxRange;
    const oPx = minPx + Math.random() * (maxPx - minPx);
    const oX = clamp(Math.round(targetX + gaussianRandom(0, oPx * 0.5) * (Math.random() < 0.5 ? 1 : -1)), 0, viewport.width);
    const oY = clamp(Math.round(targetY + gaussianRandom(0, oPx * 0.4) * (Math.random() < 0.5 ? 1 : -1)), 0, viewport.height);

    await driver.mouseMove(oX, oY);
    cursor.update(oX, oY);
    await sleep(clamp(Math.round(gaussianRandom(80, 30)), 40, 150));

    await driver.mouseMove(Math.round(targetX), Math.round(targetY));
    cursor.update(Math.round(targetX), Math.round(targetY));
  }
}
