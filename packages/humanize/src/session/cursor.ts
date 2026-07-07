/**
 * session/cursor.ts
 * CursorState — persistent mouse position tracking across the entire session.
 * Eliminates "cursor teleport" pattern detectable by bot-detection systems.
 */

export interface CursorState {
  readonly x: number;
  readonly y: number;
  update(x: number, y: number): void;
}

export function createCursorState(initialX = 0, initialY = 0): CursorState {
  let x = initialX;
  let y = initialY;

  return {
    get x() {
      return x;
    },
    get y() {
      return y;
    },
    update(nx: number, ny: number) {
      x = nx;
      y = ny;
    },
  };
}
