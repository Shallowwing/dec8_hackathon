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

/** How far a spawn must be from any wall's edge: a blob plus a little room. */
const SPAWN_CLEARANCE = 36;

function clearOfWalls(x: number, y: number): boolean {
  return WALLS.every((w) => {
    const cx = Math.max(w.x, Math.min(x, w.x + w.w));
    const cy = Math.max(w.y, Math.min(y, w.y + w.h));
    return Math.hypot(x - cx, y - cy) > SPAWN_CLEARANCE;
  });
}

/**
 * Spawns for one team, best first. Each team has its own zone along its edge
 * (left/right for teams 0/1, top/bottom for 2/3) so zones never meet. Inside
 * it, spots sit on a staggered grid (about 70 px between neighbours), filled
 * from the edge inwards and from the middle of the edge outwards; spots too
 * close to a wall are skipped. Every zone fits a full game of 30 students.
 */
function teamSpawns(team: number): Array<[number, number]> {
  const side = team < 2;
  // Rows run parallel to the edge: their depth from the edge, and the span along it.
  const depths = side ? [60, 120, 180, 240, 300] : [50, 110, 170, 230];
  const [lo, hi] = side ? [110, 890] : [400, 1200];
  const mid = (lo + hi) / 2;
  const step = 74;
  const out: Array<{ x: number; y: number; row: number; off: number }> = [];
  depths.forEach((depth, row) => {
    const start = row % 2 === 0 ? 0 : step / 2;
    for (let d = start; mid + d <= hi; d += step) {
      for (const along of d === 0 ? [mid] : [mid - d, mid + d]) {
        let [x, y] = side ? [depth, along] : [along, depth];
        if (team === 1 || team === 3) [x, y] = [ARENA.w - x, ARENA.h - y]; // point symmetry, like the walls
        if (clearOfWalls(x, y)) out.push({ x, y, row, off: Math.abs(along - mid) });
      }
    }
  });
  out.sort((p, q) => p.row - q.row || p.off - q.off);
  return out.map((p) => [p.x, p.y]);
}

const SPAWNS: Array<Array<[number, number]>> = [0, 1, 2, 3].map(teamSpawns);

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
  return { x, y };
}
