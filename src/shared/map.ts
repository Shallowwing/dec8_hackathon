import { ARENA } from './constants';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// One half of the arena. The other half is a 180° rotation, so neither side
// has an advantage.
const HALF: Rect[] = [
  { x: 300, y: 170, w: 40, h: 220 },
  { x: 300, y: 610, w: 200, h: 40 },
  { x: 540, y: 300, w: 64, h: 64 },
  { x: 560, y: 760, w: 64, h: 64 },
  { x: 650, y: 130, w: 300, h: 30 },
  { x: 170, y: 460, w: 30, h: 80 },
];
const CENTER: Rect[] = [{ x: 760, y: 420, w: 80, h: 160 }];

const rotate = (r: Rect): Rect => ({ x: ARENA.w - r.x - r.w, y: ARENA.h - r.y - r.h, w: r.w, h: r.h });

/** Walls block movement and bullets. They are the arena's cover. */
export const WALLS: readonly Rect[] = [...CENTER, ...HALF, ...HALF.map(rotate)];

const SPAWNS: Array<Array<[number, number]>> = [
  [[80, 500], [80, 380], [80, 620], [80, 260], [80, 740]],
  [[1520, 500], [1520, 620], [1520, 380], [1520, 740], [1520, 260]],
  [[800, 60], [620, 60], [980, 60], [440, 60], [1160, 60]],
  [[800, 940], [980, 940], [620, 940], [1160, 940], [440, 940]],
];

/**
 * Solo mode: n players spread evenly around the arena's edge, starting at the
 * middle of the left side (so two players face each other like teams 0 and 1).
 */
export function soloSpawn(i: number, n: number): { x: number; y: number } {
  const m = 80;
  const w = ARENA.w - 2 * m;
  const h = ARENA.h - 2 * m;
  const per = 2 * (w + h);
  // Distance along the inset edge, going down the left side first from its middle.
  let d = (((i / Math.max(1, n)) * per + h / 2) % per + per) % per;
  // Left side top→bottom, bottom side left→right, right side bottom→top, top side right→left.
  if (d < h) return { x: m, y: m + d };
  d -= h;
  if (d < w) return { x: m + d, y: m + h };
  d -= w;
  if (d < h) return { x: m + w, y: m + h - d };
  d -= h;
  return { x: m + w - d, y: m };
}

export function spawnPoint(team: number, index: number): { x: number; y: number } {
  const list = SPAWNS[team % SPAWNS.length];
  const [x, y] = list[index % list.length];
  // Extra players beyond the list get nudged so they don't stack.
  const ring = Math.floor(index / list.length);
  return { x: x + (team === 0 ? ring * 64 : team === 1 ? -ring * 64 : 0), y };
}
