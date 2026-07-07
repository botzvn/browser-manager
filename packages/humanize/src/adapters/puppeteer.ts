/**
 * adapters/puppeteer.ts
 * Puppeteer adapter implementing RawDriver.
 */

import type { RawDriver, CDPKeyEventParams, BoundingBox } from "./types.js";

type PuppeteerPage = {
  mouse: {
    move(x: number, y: number): Promise<void>;
    down(options?: { button?: string }): Promise<void>;
    up(options?: { button?: string }): Promise<void>;
    wheel(options: { deltaX?: number; deltaY?: number }): Promise<void>;
  };
  keyboard: {
    down(key: string): Promise<void>;
    up(key: string): Promise<void>;
  };
  viewport(): { width: number; height: number } | null;
  evaluate<T>(fn: string | (() => T)): Promise<T>;
  $(selector: string): Promise<{ boundingBox(): Promise<BoundingBox | null> } | null>;
  createCDPSession(): Promise<{
    send(method: string, params?: unknown): Promise<unknown>;
  }>;
};

export function createPuppeteerAdapter(page: PuppeteerPage): RawDriver {
  let cdpPromise: ReturnType<PuppeteerPage["createCDPSession"]> | null = null;

  const getCdp = () => {
    if (!cdpPromise) cdpPromise = page.createCDPSession();
    return cdpPromise;
  };

  return {
    mouseMove: (x, y) => page.mouse.move(x, y),
    mouseDown: (btn) => page.mouse.down({ button: btn ?? "left" }),
    mouseUp: (btn) => page.mouse.up({ button: btn ?? "left" }),
    mouseWheel: (dx, dy) => page.mouse.wheel({ deltaX: dx, deltaY: dy }),
    keyDown: (key) => page.keyboard.down(key),
    keyUp: (key) => page.keyboard.up(key),

    dispatchKeyEvent: async (params: CDPKeyEventParams): Promise<void> => {
      const session = await getCdp();
      await session.send("Input.dispatchKeyEvent", params as unknown);
    },

    getViewportSize: () => page.viewport(),

    getScrollPosition: () => page.evaluate<{ x: number; y: number }>("() => ({ x: window.scrollX, y: window.scrollY })"),

    getBoundingBox: async (selector: string): Promise<BoundingBox | null> => {
      const el = await page.$(selector);
      if (!el) return null;
      return el.boundingBox();
    },

    cdpSession: {
      send: async (method, params) => {
        const session = await getCdp();
        return session.send(method, params);
      },
    },
  };
}
