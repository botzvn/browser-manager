/**
 * actionability/wait.ts
 * waitForActionable — retry loop with exponential backoff.
 * Ensures element is visible and stable before interacting.
 */

import type { RawDriver } from "../adapters/types.js";
import type { ActionabilityConfig } from "../config/types.js";
import { sleep } from "../core/math.js";
import { ElementNotFoundError, ElementNotVisibleError, ElementNotStableError } from "./errors.js";

const BACKOFF_SEQUENCE = [100, 250, 500, 1000];

export async function waitForActionable(driver: RawDriver, selector: string, config: ActionabilityConfig): Promise<void> {
  const deadline = Date.now() + config.timeout;
  let attempt = 0;
  let prevBox: { x: number; y: number } | null = null;

  while (Date.now() < deadline) {
    const box = await driver.getBoundingBox(selector);

    if (!box) {
      if (!config.checkVisible) {
        throw new ElementNotFoundError(selector);
      }
      const delay = BACKOFF_SEQUENCE[Math.min(attempt, BACKOFF_SEQUENCE.length - 1)] ?? 1000;
      await sleep(delay);
      attempt++;
      continue;
    }

    if (config.checkVisible) {
      const hasSize = box.width > 0 && box.height > 0;
      if (!hasSize) {
        const delay = BACKOFF_SEQUENCE[Math.min(attempt, BACKOFF_SEQUENCE.length - 1)] ?? 1000;
        await sleep(delay);
        attempt++;
        continue;
      }
    }

    if (config.checkStable && prevBox) {
      const moved = Math.abs(prevBox.x - box.x) > 2 || Math.abs(prevBox.y - box.y) > 2;
      if (moved) {
        prevBox = { x: box.x, y: box.y };
        await sleep(100);
        attempt++;
        continue;
      }
    }

    prevBox = { x: box.x, y: box.y };
    if (config.checkStable && attempt === 0) {
      await sleep(80);
      attempt++;
      continue;
    }

    return;
  }

  const finalBox = await driver.getBoundingBox(selector);
  if (!finalBox) throw new ElementNotFoundError(selector);
  throw new ElementNotStableError(selector);
}
