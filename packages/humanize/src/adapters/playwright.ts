/**
 * adapters/playwright.ts
 * Primary adapter — Playwright is the priority runtime.
 */

import type { Page } from "playwright-core";
import type { RawDriver, CDPKeyEventParams, BoundingBox } from "./types.js";

export function createPlaywrightAdapter(page: Page): RawDriver {
  let cdp: ReturnType<Page["context"]> extends { newCDPSession: (...a: any) => infer R } ? Awaited<R> | null : never = null as any;

  const getCdp = async () => {
    if (!cdp) cdp = (await page.context().newCDPSession(page)) as any;
    return cdp as { send(method: string, params?: unknown): Promise<unknown> };
  };

  return {
    mouseMove: (x, y) => page.mouse.move(x, y),
    mouseDown: (btn) => page.mouse.down({ button: btn ?? "left" }),
    mouseUp: (btn) => page.mouse.up({ button: btn ?? "left" }),
    mouseWheel: (dx, dy) => page.mouse.wheel(dx, dy),
    keyDown: (key) => page.keyboard.down(key),
    keyUp: (key) => page.keyboard.up(key),

    dispatchKeyEvent: async (params: CDPKeyEventParams): Promise<void> => {
      const session = await getCdp();
      await session.send("Input.dispatchKeyEvent", params as unknown);
    },

    getViewportSize: () => page.viewportSize(),

    getScrollPosition: () => page.evaluate<{ x: number; y: number }>("() => ({ x: window.scrollX, y: window.scrollY })"),

    getBoundingBox: async (selector: string): Promise<BoundingBox | null> => {
      try {
        const el = await page.$(selector);
        if (!el) return null;
        return el.boundingBox();
      } catch {
        return null;
      }
    },

    cdpSession: {
      send: async (method, params) => {
        const session = await getCdp();
        return session.send(method, params);
      },
    },
  };
}
