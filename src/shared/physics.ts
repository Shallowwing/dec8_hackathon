import { ARENA } from './constants';
import type { Rect } from './map';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export interface Vec {
  x: number;
  y: number;
}

/** Push a circle out of every wall and keep it inside the arena. */
export function resolveCircleWalls(p: Vec, r: number, walls: readonly Rect[]): void {
  for (const w of walls) {
    const nx = clamp(p.x, w.x, w.x + w.w);
    const ny = clamp(p.y, w.y, w.y + w.h);
    const dx = p.x - nx;
    const dy = p.y - ny;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) continue;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2);
      p.x = nx + (dx / d) * r;
      p.y = ny + (dy / d) * r;
    } else {
      // Centre is inside the rectangle: leave by the shortest side.
      const left = p.x - w.x;
      const right = w.x + w.w - p.x;
      const top = p.y - w.y;
      const bottom = w.y + w.h - p.y;
      const m = Math.min(left, right, top, bottom);
      if (m === left) p.x = w.x - r;
      else if (m === right) p.x = w.x + w.w + r;
      else if (m === top) p.y = w.y - r;
      else p.y = w.y + w.h + r;
    }
  }
  p.x = clamp(p.x, r, ARENA.w - r);
  p.y = clamp(p.y, r, ARENA.h - r);
}

/** Move a circle by (dx, dy) in small steps so fast moves can't pass through walls. */
export function moveCircle(p: Vec, dx: number, dy: number, r: number, walls: readonly Rect[]): void {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (r * 0.5)));
  for (let i = 0; i < steps; i++) {
    p.x += dx / steps;
    p.y += dy / steps;
    resolveCircleWalls(p, r, walls);
  }
}

/** First hit of segment (x0,y0)→(x1,y1) with a rectangle grown by pad, as t in [0,1], or null. */
export function segRect(x0: number, y0: number, x1: number, y1: number, r: Rect, pad = 0): number | null {
  let tmin = 0;
  let tmax = 1;
  const d = [x1 - x0, y1 - y0];
  const o = [x0, y0];
  const lo = [r.x - pad, r.y - pad];
  const hi = [r.x + r.w + pad, r.y + r.h + pad];
  for (let a = 0; a < 2; a++) {
    if (Math.abs(d[a]) < 1e-9) {
      if (o[a] < lo[a] || o[a] > hi[a]) return null;
    } else {
      let t1 = (lo[a] - o[a]) / d[a];
      let t2 = (hi[a] - o[a]) / d[a];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

/** First hit of a segment with a circle, as t in [0,1], or null. 0 if it starts inside. */
export function segCircle(
  x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, r: number,
): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const fx = x0 - cx;
  const fy = y0 - cy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a < 1e-9) return null;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}
