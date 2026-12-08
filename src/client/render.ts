// Canvas drawing. Flat shapes, team colours, nothing else.
import { ABILITIES, type AbilityId } from '../shared/catalog';
import { ARENA, BULLET, FOG_RADIUS, PLAYER, TEAMS } from '../shared/constants';
import { WALLS } from '../shared/map';
import { segRect } from '../shared/physics';
import { BULLET_RANGE, type Plan, type PlanPreview } from '../shared/plan';
import type { PubPlayer } from '../shared/protocol';
import type { World } from './world';

export interface View {
  scale: number;
  ox: number;
  oy: number;
}

export interface PlanDraw {
  preview: PlanPreview;
  plan: Plan;
  color: string;
  mine: boolean;
  /** Shots after this many are drawn as "no ammo". */
  ammo: number;
  /** Selected beat (yours only). */
  sel: number | null;
  /** Faint: plans being replayed during the shooting stage. */
  faint: boolean;
}

export interface DrawOpts {
  myId: string | null;
  /** Eliminated: the arena is drawn muted, from above. */
  dead: boolean;
  fogCenter: { x: number; y: number } | null;
  /** Player ids that can be clicked as an ability target. */
  targetable: Set<string> | null;
  hoverId: string | null;
  plans: PlanDraw[];
  reach: { x: number; y: number; r: number } | null;
}

const BG = '#14161B';
const FLOOR = '#1B1E25';
const GRID = '#222630';
const WALL = '#3A4050';
const WALL_EDGE = '#4A5266';
const FONT = 'Inter, system-ui, sans-serif';

export const teamColor = (t: number): string => TEAMS[t]?.color ?? '#ccc';

/** Fits the arena into the window, leaving room at the bottom and right for panels. */
export function fitView(cw: number, ch: number, bottomPad = 0, rightPad = 0): View {
  const w = cw - rightPad;
  const h = ch - bottomPad;
  const scale = Math.min(w / ARENA.w, h / ARENA.h);
  return { scale, ox: (w - ARENA.w * scale) / 2, oy: (h - ARENA.h * scale) / 2 };
}

export function toWorld(v: View, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - v.ox) / v.scale, y: (sy - v.oy) / v.scale };
}

export function draw(ctx: CanvasRenderingContext2D, v: View, w: World, o: DrawOpts, dpr: number): void {
  const now = performance.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(v.scale * dpr, 0, 0, v.scale * dpr, v.ox * dpr, v.oy * dpr);

  ctx.fillStyle = FLOOR;
  ctx.fillRect(0, 0, ARENA.w, ARENA.h);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 100; x < ARENA.w; x += 100) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, ARENA.h);
  }
  for (let y = 100; y < ARENA.h; y += 100) {
    ctx.moveTo(0, y);
    ctx.lineTo(ARENA.w, y);
  }
  ctx.stroke();

  for (const r of WALLS) {
    ctx.fillStyle = WALL;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = WALL_EDGE;
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
  }

  if (o.reach) {
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(o.reach.x, o.reach.y, o.reach.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const p of o.plans) drawPlan(ctx, p);

  for (const [, x, y, vx, vy, team, homing] of w.bullets()) {
    const sp = Math.hypot(vx, vy) || 1;
    const tx = x - (vx / sp) * 26;
    const ty = y - (vy / sp) * 26;
    const g = ctx.createLinearGradient(tx, ty, x, y);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, teamColor(team));
    ctx.strokeStyle = g;
    ctx.lineWidth = BULLET.radius * 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.fillStyle = homing ? '#fff' : teamColor(team);
    ctx.beginPath();
    ctx.arc(x, y, BULLET.radius, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const p of w.players()) {
    if (p.alive) drawPlayer(ctx, p, now, w.hitAt.get(p.id) ?? 0, p.id === o.myId, o);
  }

  for (const f of w.fx) {
    const k = (now - f.born) / f.life;
    ctx.globalAlpha = 1 - k;
    if (f.kind === 'hit') {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(f.x, f.y, 6 + k * 14, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = f.kind === 'hit' ? '#fff' : f.kind === 'blocked' ? '#90DCCA' : '#F5C46B';
    ctx.font = `600 ${f.kind === 'hit' ? 20 : 16}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(f.text, f.x, f.y - 22 - k * 24);
    ctx.globalAlpha = 1;
  }

  // Fog curse: everything outside a circle round you goes dark. The server
  // also stops sending hidden enemies, so this is only the visual.
  if (o.fogCenter) {
    const { x, y } = o.fogCenter;
    const g = ctx.createRadialGradient(x, y, FOG_RADIUS * 0.7, x, y, FOG_RADIUS);
    g.addColorStop(0, 'rgba(10,11,14,0)');
    g.addColorStop(1, 'rgba(10,11,14,0.94)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, ARENA.w, ARENA.h);
  }

  if (o.dead) {
    ctx.fillStyle = 'rgba(40, 50, 80, 0.28)';
    ctx.fillRect(0, 0, ARENA.w, ARENA.h);
  }
}

/** Where a shot from (x, y) at this angle stops: the first wall, or full range. */
function shotEnd(x: number, y: number, aim: number): { x: number; y: number; wall: boolean } {
  const ex = x + Math.cos(aim) * BULLET_RANGE;
  const ey = y + Math.sin(aim) * BULLET_RANGE;
  let best = 1;
  for (const r of WALLS) {
    const t = segRect(x, y, ex, ey, r, BULLET.radius);
    if (t !== null && t < best) best = t;
  }
  return { x: x + (ex - x) * best, y: y + (ey - y) * best, wall: best < 1 };
}

function drawPlan(ctx: CanvasRenderingContext2D, d: PlanDraw): void {
  const { preview, color } = d;
  ctx.save();
  ctx.globalAlpha = d.faint ? 0.25 : d.mine ? 1 : 0.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Path: thin line walking, thick dashed while rolling.
  const pts = preview.path;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a.x === b.x && a.y === b.y) continue;
    ctx.strokeStyle = color;
    ctx.lineWidth = b.rolling ? 5 : 2.5;
    ctx.setLineDash(b.rolling ? [2, 6] : []);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Shot lines, up to the first wall.
  preview.shots.forEach((s, i) => {
    const hasAmmo = i < d.ammo;
    const e = shotEnd(s.x, s.y, s.aim);
    ctx.strokeStyle = hasAmmo ? color : '#6b7280';
    ctx.lineWidth = 1.5;
    ctx.setLineDash(hasAmmo ? [10, 6] : [3, 6]);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = hasAmmo ? color : '#6b7280';
    ctx.beginPath();
    ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
    ctx.fill();
    // A cross where the shot will hit a wall, so a blocked shot is obvious.
    if (e.wall) {
      ctx.strokeStyle = hasAmmo ? color : '#6b7280';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(e.x - 6, e.y - 6);
      ctx.lineTo(e.x + 6, e.y + 6);
      ctx.moveTo(e.x + 6, e.y - 6);
      ctx.lineTo(e.x - 6, e.y + 6);
      ctx.stroke();
      if (d.mine && Math.hypot(e.x - s.x, e.y - s.y) < 60) {
        ctx.font = `600 12px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = color;
        ctx.fillText('blocked', e.x, e.y - 12);
      }
    }
    if (!hasAmmo && d.mine) {
      ctx.font = `600 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('no ammo', s.x, s.y - 10);
    }
  });

  // Marker at the end of every beat, numbered.
  for (let i = 1; i < preview.beatStarts.length; i++) {
    const p = preview.beatStarts[i];
    const selected = d.sel === i - 1;
    ctx.fillStyle = selected ? '#fff' : '#14161B';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, selected ? 10 : 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = selected ? '#14161B' : color;
    ctx.font = `700 10px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i), p.x, p.y + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  // Ghost of where you end up.
  const end = preview.beatStarts.at(-1)!;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.arc(end.x, end.y, PLAYER.radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawPlayer(
  ctx: CanvasRenderingContext2D, p: PubPlayer, now: number, hitAt: number, isMe: boolean, o: DrawOpts,
): void {
  const c = teamColor(p.team);
  const r = PLAYER.radius;
  const flash = now - hitAt < 120;

  if (o.targetable?.has(p.id)) {
    ctx.strokeStyle = p.id === o.hoverId ? '#fff' : 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 12 + Math.sin(now / 150) * 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.globalAlpha = p.rolling ? 0.45 : 1;
  ctx.fillStyle = flash ? '#fff' : c;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.aim);
  ctx.fillRect(r - 4, -4, 14, 8);
  ctx.restore();
  ctx.globalAlpha = 1;

  if (isMe) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (p.fx.includes('shield')) {
    ctx.strokeStyle = '#90DCCA';
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.6 + Math.sin(now / 90) * 0.25;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.font = `500 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(233,236,242,0.85)';
  ctx.fillText(`${p.name}${p.ready ? '  ✓' : ''}`, p.x, p.y - r - 10);
  const icons = (p.fx as AbilityId[]).map((id) => ABILITIES[id].icon).join(' ');
  if (icons) {
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = '#FAEB95';
    ctx.fillText(icons, p.x, p.y - r - 25);
  }
}
