/**
 * core/finger-map.ts
 *
 * Keyboard layout models for multiple languages/locales.
 * Used for:
 *  - Fitts' Law flight time calculation (physical key distance)
 *  - Adjacent key typo simulation (realistic errors)
 *
 * Supported layouts:
 *  - QWERTY (English — default)
 *  - Vietnamese Telex
 *  - Vietnamese VNI
 *  - French AZERTY
 *  - German QWERTZ
 */

// ─── Finger Map Types ────────────────────────────────────────────────────────

export interface KeyInfo {
  hand: "L" | "R";
  finger: 0 | 1 | 2 | 3 | 4; // 0=pinky, 1=ring, 2=middle, 3=index, 4=thumb
  row: number;
  col: number;
}

export type FingerMap = Record<string, KeyInfo>;
export type AdjacentKeyMap = Record<string, string[]>;

// ─── QWERTY English ──────────────────────────────────────────────────────────

export const FINGER_MAP_QWERTY: FingerMap = (() => {
  const map: FingerMap = {};

  const rows = [
    { keys: "`1234567890-=", cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
    { keys: "qwertyuiop[]\\", cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
    { keys: "asdfghjkl;'", cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] },
    { keys: "zxcvbnm,./", cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  ];

  const leftFingers: Record<number, number[]> = {
    0: [0, 0, 1, 2, 3, 3],
    1: [0, 1, 2, 3, 3],
    2: [0, 1, 2, 3, 3],
    3: [0, 1, 2, 3, 3],
  };
  const rightFingers: Record<number, number[]> = {
    0: [3, 3, 2, 1, 0, 0, 0, 0],
    1: [3, 3, 2, 1, 0, 0, 0, 0],
    2: [3, 3, 2, 1, 0, 0],
    3: [3, 3, 2, 1, 0],
  };
  const leftBoundary = [5, 4, 4, 4];

  for (let row = 0; row < rows.length; row++) {
    const { keys, cols } = rows[row]!;
    const boundary = leftBoundary[row]!;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      const col = cols[i]!;
      const isLeft = col <= boundary;
      let finger: 0 | 1 | 2 | 3 | 4;
      if (isLeft) {
        const lf = leftFingers[row]!;
        finger = (lf[Math.min(col, lf.length - 1)] ?? 0) as 0 | 1 | 2 | 3 | 4;
      } else {
        const rf = rightFingers[row]!;
        const rIdx = col - boundary - 1;
        finger = (rf[Math.min(rIdx, rf.length - 1)] ?? 0) as 0 | 1 | 2 | 3 | 4;
      }
      map[key] = { hand: isLeft ? "L" : "R", finger, row, col };
    }
  }

  map[" "] = { hand: "R", finger: 4, row: 4, col: 5 };
  map["Space"] = { hand: "R", finger: 4, row: 4, col: 5 };
  map["Backspace"] = { hand: "R", finger: 0, row: 0, col: 14 };
  map["Enter"] = { hand: "R", finger: 0, row: 2, col: 12 };
  map["Tab"] = { hand: "L", finger: 0, row: 1, col: -1 };
  map["Shift"] = { hand: "L", finger: 0, row: 3, col: -1 };

  return map;
})();

export const ADJACENT_KEYS_QWERTY: AdjacentKeyMap = {
  q: ["w", "a", "1", "2"],
  w: ["q", "e", "a", "s", "2", "3"],
  e: ["w", "r", "s", "d", "3", "4"],
  r: ["e", "t", "d", "f", "4", "5"],
  t: ["r", "y", "f", "g", "5", "6"],
  y: ["t", "u", "g", "h", "6", "7"],
  u: ["y", "i", "h", "j", "7", "8"],
  i: ["u", "o", "j", "k", "8", "9"],
  o: ["i", "p", "k", "l", "9", "0"],
  p: ["o", "[", "l", ";", "0", "-"],
  a: ["q", "w", "s", "z"],
  s: ["a", "w", "e", "d", "z", "x"],
  d: ["s", "e", "r", "f", "x", "c"],
  f: ["d", "r", "t", "g", "c", "v"],
  g: ["f", "t", "y", "h", "v", "b"],
  h: ["g", "y", "u", "j", "b", "n"],
  j: ["h", "u", "i", "k", "n", "m"],
  k: ["j", "i", "o", "l", "m", ","],
  l: ["k", "o", "p", ";", ",", "."],
  z: ["a", "s", "x"],
  x: ["z", "s", "d", "c"],
  c: ["x", "d", "f", "v"],
  v: ["c", "f", "g", "b"],
  b: ["v", "g", "h", "n"],
  n: ["b", "h", "j", "m"],
  m: ["n", "j", "k", ","],
  "1": ["2", "q"],
  "2": ["1", "3", "q", "w"],
  "3": ["2", "4", "w", "e"],
  "4": ["3", "5", "e", "r"],
  "5": ["4", "6", "r", "t"],
  "6": ["5", "7", "t", "y"],
  "7": ["6", "8", "y", "u"],
  "8": ["7", "9", "u", "i"],
  "9": ["8", "0", "i", "o"],
  "0": ["9", "-", "o", "p"],
};

// ─── Vietnamese Telex Layout ──────────────────────────────────────────────────
// Telex input: aa→â, aw→ă, ee→ê, oo→ô, ow→ơ, uw→ư, dd→đ
// Tone marks: s→sắc, f→huyền, r→hỏi, x→ngã, j→nặng
// Adjacent keys include Telex trigger sequences

export const ADJACENT_KEYS_TELEX: AdjacentKeyMap = {
  ...ADJACENT_KEYS_QWERTY,
  a: ["q", "w", "s", "z", "a"], // double-a = â
  e: ["w", "r", "s", "d", "e"], // double-e = ê
  o: ["i", "p", "k", "l", "o"], // double-o = ô
  d: ["s", "e", "r", "f", "d"], // double-d = đ
  w: ["q", "e", "a", "s", "w"], // ow, aw, uw triggers
};

// ─── Vietnamese VNI Layout ────────────────────────────────────────────────────
// VNI: numbers add diacritics: a1=á, a2=à, a3=ả, a4=ã, a5=ạ, a6=â, a7=ă
// Adjacent keys for numbers in context of VNI input

export const ADJACENT_KEYS_VNI: AdjacentKeyMap = {
  ...ADJACENT_KEYS_QWERTY,
  "1": ["2", "q", "`"],
  "6": ["5", "7", "t", "y"], // â, ô, ê tone marker
  "7": ["6", "8", "y", "u"], // ă, ơ, ư tone marker
};

// ─── French AZERTY ───────────────────────────────────────────────────────────

export const ADJACENT_KEYS_AZERTY: AdjacentKeyMap = {
  a: ["z", "q", "1", "2"],
  z: ["a", "e", "q", "s", "2", "3"],
  e: ["z", "r", "s", "d", "3", "4"],
  r: ["e", "t", "d", "f", "4", "5"],
  t: ["r", "y", "f", "g", "5", "6"],
  y: ["t", "u", "g", "h", "6", "7"],
  u: ["y", "i", "h", "j", "7", "8"],
  i: ["u", "o", "j", "k", "8", "9"],
  o: ["i", "p", "k", "l", "9", "0"],
  p: ["o", "[", "l", "m", "0", ")"],
  q: ["a", "z", "s", "w"],
  s: ["q", "z", "e", "d", "w", "x"],
  d: ["s", "e", "r", "f", "x", "c"],
  f: ["d", "r", "t", "g", "c", "v"],
  g: ["f", "t", "y", "h", "v", "b"],
  h: ["g", "y", "u", "j", "b", "n"],
  j: ["h", "u", "i", "k", "n", ","],
  k: ["j", "i", "o", "l", ",", ";"],
  l: ["k", "o", "p", "m", ";", ":"],
  w: ["q", "s", "x"],
  x: ["w", "s", "d", "c"],
  c: ["x", "d", "f", "v"],
  v: ["c", "f", "g", "b"],
  b: ["v", "g", "h", "n"],
  n: ["b", "h", "j", ","],
  m: ["n", "j", "k", "l"],
};

// ─── German QWERTZ ───────────────────────────────────────────────────────────

export const ADJACENT_KEYS_QWERTZ: AdjacentKeyMap = {
  ...ADJACENT_KEYS_QWERTY,
  z: ["t", "u", "g", "h", "6", "7"], // z and y swapped
  y: ["a", "s", "x"],
};

// ─── Layout Registry ─────────────────────────────────────────────────────────

export type KeyboardLayout = "qwerty" | "telex" | "vni" | "azerty" | "qwertz";

export const LAYOUT_FINGER_MAP: Record<KeyboardLayout, FingerMap> = {
  qwerty: FINGER_MAP_QWERTY,
  telex: FINGER_MAP_QWERTY, // same physical layout, different input logic
  vni: FINGER_MAP_QWERTY,
  azerty: FINGER_MAP_QWERTY, // simplified — TODO: full AZERTY finger map
  qwertz: FINGER_MAP_QWERTY,
};

export const LAYOUT_ADJACENT_KEYS: Record<KeyboardLayout, AdjacentKeyMap> = {
  qwerty: ADJACENT_KEYS_QWERTY,
  telex: ADJACENT_KEYS_TELEX,
  vni: ADJACENT_KEYS_VNI,
  azerty: ADJACENT_KEYS_AZERTY,
  qwertz: ADJACENT_KEYS_QWERTZ,
};

export function getFingerInfo(char: string, layout: KeyboardLayout = "qwerty"): KeyInfo | null {
  const map = LAYOUT_FINGER_MAP[layout];
  const lower = char.toLowerCase();
  return map[lower] ?? map[char] ?? null;
}

export function getAdjacentKeys(char: string, layout: KeyboardLayout = "qwerty"): string[] {
  const map = LAYOUT_ADJACENT_KEYS[layout];
  return map[char.toLowerCase()] ?? [];
}
