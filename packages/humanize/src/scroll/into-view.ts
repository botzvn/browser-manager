/**
 * scroll/into-view.ts
 * humanScrollIntoView — element-aware scrolling.
 * Uses element's actual position in viewport (from Cloak) + burst pattern (from botzvn).
 */

import type { RawDriver } from "../adapters/types.js";
import type { CursorState } from "../session/cursor.js";
import type { HumanConfig } from "../config/types.js";
import { sleep, rand } from "../core/math.js";
import { humanScroll } from "./wheel.js";

export async function humanScrollIntoView(driver: RawDriver, cursor: CursorState, selector: string, config: HumanConfig): Promise<void> {
  const { targetZone } = config.scroll;
  const viewport = driver.getViewportSize() ?? { width: 1280, height: 800 };

  const zoneTop = viewport.height * (targetZone[0] ?? 0.2);
  const zoneBottom = viewport.height * (targetZone[1] ?? 0.8);

  const maxIterations = 15;

  for (let i = 0; i < maxIterations; i++) {
    const box = await driver.getBoundingBox(selector);

    if (!box) {
      await sleep(200);
      continue;
    }

    const topEdge = box.y;
    const bottomEdge = box.y + box.height;

    const isInZone = topEdge >= zoneTop && bottomEdge <= zoneBottom;
    if (isInZone) return;

    const elementCenter = box.y + box.height / 2;
    const viewportCenter = viewport.height / 2;
    const delta = elementCenter - viewportCenter;

    const scrollChunk = Math.min(Math.abs(delta), rand(120, 280)) * (delta > 0 ? 1 : -1);

    await humanScroll(
      driver,
      cursor,
      {
        distance: Math.abs(scrollChunk),
        direction: scrollChunk > 0 ? "down" : "up",
      },
      config,
    );

    await sleep(rand(80, 180));
  }
}
