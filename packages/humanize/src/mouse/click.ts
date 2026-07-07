/**
 * mouse/click.ts
 * humanClick — move to element → actionability check → dwell → CDP mousedown/up
 */

import type { BoundingBox, RawDriver } from "../adapters/types.js";
import type { HumanConfig } from "../config/types.js";
import { clamp, gaussianRandom, sleep } from "../core/math.js";
import { humanMove } from "./move.js";
import type { CursorState } from "../session/cursor.js";

export type ClickType = "left" | "right" | "double";

export interface ClickOptions {
  clickType?: ClickType;
}

function randomLandingOffset(box: BoundingBox): { x: number; y: number } {
  return {
    x: box.x + box.width * (0.25 + Math.random() * 0.5),
    y: box.y + box.height * (0.25 + Math.random() * 0.5),
  };
}

export async function humanClick(driver: RawDriver, cursor: CursorState, box: BoundingBox, config: HumanConfig, options: ClickOptions = {}): Promise<void> {
  const { clickType = "left" } = options;
  const { clickHoldMin, clickHoldMax } = config.mouse;

  const { x: targetX, y: targetY } = randomLandingOffset(box);

  await humanMove(driver, cursor, targetX, targetY, config);

  const dwellMs = clamp(
    Math.round(gaussianRandom((config.mouse.dwellMin + config.mouse.dwellMax) / 2, (config.mouse.dwellMax - config.mouse.dwellMin) / 4)),
    config.mouse.dwellMin,
    config.mouse.dwellMax,
  );
  await sleep(dwellMs);

  const holdMs = clamp(Math.round(gaussianRandom((clickHoldMin + clickHoldMax) / 2, (clickHoldMax - clickHoldMin) / 4)), clickHoldMin, clickHoldMax);

  const button = clickType === "right" ? "right" : "left";

  if (clickType === "double") {
    await driver.mouseDown(button);
    await sleep(holdMs);
    await driver.mouseUp(button);
    await sleep(clamp(Math.round(gaussianRandom(80, 20)), 50, 150));
    await driver.mouseDown(button);
    await sleep(holdMs);
    await driver.mouseUp(button);
  } else {
    await driver.mouseDown(button);
    await sleep(holdMs);
    await driver.mouseUp(button);
  }
}
