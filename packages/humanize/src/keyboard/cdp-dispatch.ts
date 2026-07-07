/**
 * keyboard/cdp-dispatch.ts
 * CDP Input.dispatchKeyEvent — ensures isTrusted=true + native key codes.
 * This is the critical difference vs Puppeteer/Playwright high-level keyboard API.
 */

import type { RawDriver, CDPKeyEventParams } from "../adapters/types.js";

interface KeyCodeEntry {
  code: string;
  keyCode: number;
}

const SHIFT_SYMBOL_MAP: Record<string, KeyCodeEntry> = {
  "!": { code: "Digit1", keyCode: 49 },
  "@": { code: "Digit2", keyCode: 50 },
  "#": { code: "Digit3", keyCode: 51 },
  $: { code: "Digit4", keyCode: 52 },
  "%": { code: "Digit5", keyCode: 53 },
  "^": { code: "Digit6", keyCode: 54 },
  "&": { code: "Digit7", keyCode: 55 },
  "*": { code: "Digit8", keyCode: 56 },
  "(": { code: "Digit9", keyCode: 57 },
  ")": { code: "Digit0", keyCode: 48 },
  _: { code: "Minus", keyCode: 189 },
  "+": { code: "Equal", keyCode: 187 },
  "{": { code: "BracketLeft", keyCode: 219 },
  "}": { code: "BracketRight", keyCode: 221 },
  "|": { code: "Backslash", keyCode: 220 },
  ":": { code: "Semicolon", keyCode: 186 },
  '"': { code: "Quote", keyCode: 222 },
  "<": { code: "Comma", keyCode: 188 },
  ">": { code: "Period", keyCode: 190 },
  "?": { code: "Slash", keyCode: 191 },
  "~": { code: "Backquote", keyCode: 192 },
};

const SPECIAL_KEY_MAP: Record<string, KeyCodeEntry> = {
  Enter: { code: "Enter", keyCode: 13 },
  Backspace: { code: "Backspace", keyCode: 8 },
  Tab: { code: "Tab", keyCode: 9 },
  Escape: { code: "Escape", keyCode: 27 },
  Delete: { code: "Delete", keyCode: 46 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  Home: { code: "Home", keyCode: 36 },
  End: { code: "End", keyCode: 35 },
  Space: { code: "Space", keyCode: 32 },
  " ": { code: "Space", keyCode: 32 },
};

function resolveKeyEntry(char: string): KeyCodeEntry {
  if (char in SHIFT_SYMBOL_MAP) return SHIFT_SYMBOL_MAP[char]!;
  if (char in SPECIAL_KEY_MAP) return SPECIAL_KEY_MAP[char]!;
  const upper = char.toUpperCase();
  return {
    code: upper.length === 1 ? `Key${upper}` : upper,
    keyCode: upper.charCodeAt(0),
  };
}

const SHIFT_MODIFIERS = 8; // CDP modifier bitmask for Shift

export async function cdpDispatchKey(driver: RawDriver, char: string, type: "keyDown" | "keyUp" | "char" | "rawKeyDown", isShifted = false): Promise<void> {
  const entry = resolveKeyEntry(char);
  const modifiers = isShifted ? SHIFT_MODIFIERS : 0;

  const params: CDPKeyEventParams = {
    type,
    key: char === " " ? "Space" : char,
    code: entry.code,
    windowsVirtualKeyCode: entry.keyCode,
    nativeVirtualKeyCode: entry.keyCode,
    modifiers,
    ...(type === "char" ? { text: char, unmodifiedText: char.toLowerCase() } : {}),
  };

  await driver.dispatchKeyEvent(params);
}

export async function cdpTypeChar(driver: RawDriver, char: string, isShifted: boolean, dwellMs: number, sleep: (ms: number) => Promise<void>): Promise<void> {
  await cdpDispatchKey(driver, char, "rawKeyDown", isShifted);
  await cdpDispatchKey(driver, char, "char", isShifted);
  await sleep(dwellMs);
  await cdpDispatchKey(driver, char, "keyUp", isShifted);
}
