/**
 * core/bezier.ts
 * Cubic Bézier curve math for mouse movement trajectories.
 */

import { gaussianRandom } from "./math.js";

export interface Point {
  x: number;
  y: number;
}

export function bezierPoint(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

export function bezierPointXY(t: number, p0: Point, p1: Point, p2: Point, p3: Point): Point {
  return {
    x: bezierPoint(t, p0.x, p1.x, p2.x, p3.x),
    y: bezierPoint(t, p0.y, p1.y, p2.y, p3.y),
  };
}

/**
 * Smoothstep easing: slow → fast → slow
 */
export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Cubic ease-in-out: more pronounced acceleration at boundaries.
 * Slightly more natural than smoothstep for fast cursor movements.
 */
export function cubicEaseInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Generate randomized Bézier control points for a given start→end pair.
 * Spread is proportional to distance — longer moves have more curvature.
 */
export function randomControlPoints(start: Point, end: Point): [Point, Point] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const spread = dist * 0.3;

  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;

  const cp1: Point = {
    x: midX + gaussianRandom(0, spread * 0.5) - dx * 0.15,
    y: midY + gaussianRandom(0, spread * 0.5) - dy * 0.3,
  };
  const cp2: Point = {
    x: midX + gaussianRandom(0, spread * 0.3) + dx * 0.15,
    y: midY + gaussianRandom(0, spread * 0.3) + dy * 0.1,
  };

  return [cp1, cp2];
}
