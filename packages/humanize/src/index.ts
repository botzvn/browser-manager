/**
 * @botzvn/humanize
 *
 * Humanize browser interactions — biometric-grade anti-detect mouse, keyboard & scroll.
 * Combines best-of-both botzvn (Fitts' Law, key rollover, exponential scroll bursts)
 * and CloakBrowser (CDP isTrusted dispatch, cursor tracking, element-aware scroll, actionability).
 *
 * Supports: Playwright (primary), Puppeteer, custom RawDriver implementations.
 *
 * @example
 * ```typescript
 * import { createPlaywrightAdapter, createHumanSession } from '@botzvn/humanize';
 *
 * const human = createHumanSession(createPlaywrightAdapter(page), {
 *   keyboard: { speedPreset: 'normal', layout: 'telex' },
 *   scroll: { profileOs: 'mac' },
 * });
 *
 * await human.click('#search');
 * await human.type('hello world');
 * await human.scroll({ distance: 400, direction: 'down' });
 * await human.scrollTo('#footer');
 * ```
 */

import { waitForActionable } from "./actionability/wait.js";
import { createPuppeteerAdapter } from "./adapters/puppeteer.js";
import type { BoundingBox, RawDriver } from "./adapters/types.js";
import { createPlaywrightAdapter } from "./adapters/playwright.js";
import type { HumanConfig } from "./config/types.js";
import type { DeepPartial } from "./config/presets.js";
import { defaultConfig, mergeConfig } from "./config/presets.js";
import { humanType } from "./keyboard/type.js";
import { humanMove } from "./mouse/move.js";
import { humanClick } from "./mouse/click.js";
import type { ClickOptions } from "./mouse/click.js";
import { humanScroll } from "./scroll/wheel.js";
import type { ScrollOptions } from "./scroll/wheel.js";
import { humanScrollIntoView } from "./scroll/into-view.js";
import type { CursorState } from "./session/cursor.js";
import { createCursorState } from "./session/cursor.js";

export interface HumanSession {
  move(x: number, y: number): Promise<void>;
  hover(selector: string): Promise<void>;
  click(selector: string, options?: ClickOptions): Promise<void>;
  type(text: string, configOverride?: DeepPartial<HumanConfig>): Promise<void>;
  scroll(options: ScrollOptions): Promise<void>;
  scrollTo(selector: string): Promise<void>;
  readonly config: HumanConfig;
  readonly cursor: CursorState;
  readonly driver: RawDriver;
}

export function createHumanSession(driver: RawDriver, configOverride?: DeepPartial<HumanConfig>): HumanSession {
  const config = mergeConfig(defaultConfig, configOverride ?? {});
  const cursor = createCursorState(config.session.initialCursorX, config.session.initialCursorY);

  return {
    move: (x, y) => humanMove(driver, cursor, x, y, config),

    hover: async (selector) => {
      await waitForActionable(driver, selector, config.actionability);
      const box = await driver.getBoundingBox(selector);
      if (!box) throw new Error(`[humanize] hover: element not found: ${selector}`);
      const tx = box.x + box.width * (0.25 + Math.random() * 0.5);
      const ty = box.y + box.height * (0.25 + Math.random() * 0.5);
      await humanMove(driver, cursor, tx, ty, config);
    },

    click: async (selector, options) => {
      await waitForActionable(driver, selector, config.actionability);
      const box = await driver.getBoundingBox(selector);
      if (!box) throw new Error(`[humanize] click: element not found: ${selector}`);
      await humanClick(driver, cursor, box, config, options);
    },

    type: (text, override) => humanType(driver, text, override ? mergeConfig(config, override) : config),

    scroll: (options) => humanScroll(driver, cursor, options, config),

    scrollTo: (selector) => humanScrollIntoView(driver, cursor, selector, config),

    get config() {
      return config;
    },
    get cursor() {
      return cursor;
    },
    get driver() {
      return driver;
    },
  };
}

export { createPlaywrightAdapter, createPuppeteerAdapter };
export { defaultConfig, carefulConfig, fastConfig, PRESETS, mergeConfig } from "./config/presets.js";
export { waitForActionable } from "./actionability/index.js";
export { ActionabilityError, ElementNotFoundError, ElementNotVisibleError, ElementNotStableError } from "./actionability/index.js";
export type { RawDriver, CDPKeyEventParams, BoundingBox, CDPSessionLike } from "./adapters/types.js";
export type { HumanConfig, KeyboardConfig, MouseConfig, ScrollConfig, ActionabilityConfig, SessionConfig } from "./config/types.js";
export type { DeepPartial, PresetName } from "./config/presets.js";
export type { CursorState } from "./session/index.js";
export type { ClickOptions, ClickType } from "./mouse/index.js";
export type { ScrollOptions } from "./scroll/index.js";
export type { KeyboardLayout } from "./core/finger-map.js";
