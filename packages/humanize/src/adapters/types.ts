/**
 * adapters/types.ts
 *
 * RawDriver — the single adapter contract.
 * All human-input modules depend ONLY on this interface, never on Puppeteer or Playwright directly.
 */

export interface CDPKeyEventParams {
  type: "keyDown" | "keyUp" | "char" | "rawKeyDown";
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  nativeVirtualKeyCode: number;
  modifiers?: number;
  text?: string;
  unmodifiedText?: string;
  isKeypad?: boolean;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CDPSessionLike {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface RawDriver {
  mouseMove(x: number, y: number): Promise<void>;
  mouseDown(button?: "left" | "right" | "middle"): Promise<void>;
  mouseUp(button?: "left" | "right" | "middle"): Promise<void>;
  mouseWheel(deltaX: number, deltaY: number): Promise<void>;

  keyDown(key: string): Promise<void>;
  keyUp(key: string): Promise<void>;

  dispatchKeyEvent(params: CDPKeyEventParams): Promise<void>;

  getViewportSize(): { width: number; height: number } | null;
  getScrollPosition(): Promise<{ x: number; y: number }>;
  getBoundingBox(selector: string): Promise<BoundingBox | null>;

  cdpSession?: CDPSessionLike;
}
