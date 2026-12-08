// Canvas drawing: a top-down colosseum floor, stone cover, gladiators in team colours.
// Visual only. Positions, walls and shot lines come from the shared map and plan code,
// so what is drawn matches what the server simulates.
import { ABILITIES, type AbilityId } from '../shared/catalog';
import { ARENA, BULLET, FOG_RADIUS, PLAYER, TEAMS } from '../shared/constants';
import { WALLS, type Rect } from '../shared/map';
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

// Palette: sand, crimson, parchment, verdigris, plus a warm ink for outlines and text.
const SAND = '#F5C46B';
const PARCHMENT = '#FAEB95';
const VERDIGRIS = '#90DCCA';
const INK = '#3A2A22';
const STANDS_BG = '#E2A957';
const UNDERWORLD_BG = '#1F1B24';
const SKIN = '#D9925F';
const SKIN_LINE = '#9A5A35';
const STEEL = '#9AA0A8';
const STEEL_DARK = '#3C3F46';
const FONT = 'ui-sans-serif, system-ui, -apple-system, sans-serif';
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
/** Width of the stands drawn around the arena, in world units. */
const STANDS = 70;

export const teamColor = (t: number): string => TEAMS[t]?.color ?? '#ccc';

/** Fits the arena and its stands into the window, leaving room at the bottom and right for panels. */
export function fitView(cw: number, ch: number, bottomPad = 0, rightPad = 0): View {
  const w = cw - rightPad;
  const h = ch - bottomPad;
  const scale = Math.min(w / (ARENA.w + STANDS * 2), h / (ARENA.h + STANDS * 2));
  return { scale, ox: (w - ARENA.w * scale) / 2, oy: (h - ARENA.h * scale) / 2 };
}

export function toWorld(v: View, sx: number, sy: number): { x: number; y: number } {
  return { x: (sx - v.ox) / v.scale, y: (sy - v.oy) / v.scale };
}

function seeded(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

// ---------- static arena, drawn once ----------
let bgCache: HTMLCanvasElement | null = null;

function arenaBackground(): HTMLCanvasElement {
  if (bgCache) return bgCache;
  const k = 2;
  const W = ARENA.w + STANDS * 2;
  const H = ARENA.h + STANDS * 2;
  const cv = document.createElement('canvas');
  cv.width = W * k;
  cv.height = H * k;
  const g = cv.getContext('2d')!;
  g.scale(k, k);
  g.translate(STANDS, STANDS);
  const rnd = seeded(42);

  // Stands: stepped seating tiers, then an arcade of arches on the outer ring.
  const tiers = ['#E8B865', '#F1C77A', '#EBBE6E', '#F5CF85', '#EDC173'];
  tiers.forEach((col, i) => {
    const m = STANDS - i * (STANDS / tiers.length);
    g.fillStyle = col;
    g.beginPath();
    g.roundRect(-m, -m, ARENA.w + m * 2, ARENA.h + m * 2, 60 + m);
    g.fill();
    g.strokeStyle = 'rgba(160,105,50,.35)';
    g.lineWidth = 2;
    g.stroke();
  });
  const arch = (x: number, y: number, rot: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.fillStyle = '#B57A3E';
    g.beginPath(); g.roundRect(-9, -7, 18, 14, [7, 7, 1, 1]); g.fill();
    g.fillStyle = '#8E5A2C';
    g.beginPath(); g.roundRect(-6, -4, 12, 10, [5, 5, 0, 0]); g.fill();
    g.restore();
  };
  const edge = STANDS - 16;
  for (let x = 80; x < ARENA.w - 40; x += 70) {
    arch(x, -edge, 0);
    arch(x, ARENA.h + edge, Math.PI);
  }
  for (let y = 80; y < ARENA.h - 40; y += 70) {
    arch(-edge, y, -Math.PI / 2);
    arch(ARENA.w + edge, y, Math.PI / 2);
  }
  // Arena wall
  g.fillStyle = '#C98A45';
  g.beginPath(); g.roundRect(-10, -10, ARENA.w + 20, ARENA.h + 20, 34); g.fill();

  // Floor
  g.save();
  g.beginPath();
  g.roundRect(0, 0, ARENA.w, ARENA.h, 24);
  g.clip();
  const floor = g.createRadialGradient(ARENA.w / 2, ARENA.h / 2 - 80, 40, ARENA.w / 2, ARENA.h / 2, ARENA.w * 0.6);
  floor.addColorStop(0, '#FBE3A0');
  floor.addColorStop(0.6, SAND);
  floor.addColorStop(1, '#E9B25C');
  g.fillStyle = floor;
  g.fillRect(0, 0, ARENA.w, ARENA.h);

  // Flagstones on a jittered grid
  const cell = 80;
  const cols = Math.ceil(ARENA.w / cell) + 2;
  const rows = Math.ceil(ARENA.h / cell) + 2;
  const pts: Array<Array<{ x: number; y: number }>> = [];
  for (let j = 0; j < rows; j++) {
    pts.push([]);
    for (let i = 0; i < cols; i++) pts[j].push({ x: i * cell + (rnd() - 0.5) * 24, y: j * cell + (rnd() - 0.5) * 20 });
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      g.beginPath();
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.lineTo(d.x, d.y); g.closePath();
      const tone = rnd();
      g.fillStyle = tone < 0.3 ? 'rgba(255,240,190,.22)' : tone > 0.8 ? 'rgba(200,140,60,.12)' : 'rgba(0,0,0,0)';
      g.fill();
      g.strokeStyle = 'rgba(180,120,55,.28)';
      g.lineWidth = 2;
      g.stroke();
    }
  }
  // Cracks and pebbles
  g.strokeStyle = 'rgba(150,95,40,.35)';
  g.lineWidth = 1.5;
  for (let i = 0; i < 30; i++) {
    let x = rnd() * ARENA.w;
    let y = rnd() * ARENA.h;
    let ang = rnd() * Math.PI * 2;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      ang += (rnd() - 0.5) * 1.2;
      x += Math.cos(ang) * 16;
      y += Math.sin(ang) * 16;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let i = 0; i < 180; i++) {
    g.fillStyle = rnd() < 0.5 ? 'rgba(201,153,79,.5)' : 'rgba(250,235,149,.7)';
    g.beginPath();
    g.arc(rnd() * ARENA.w, rnd() * ARENA.h, 1.5 + rnd() * 2.5, 0, Math.PI * 2);
    g.fill();
  }
  // Centre ring and the shadow cast by the arena wall
  g.strokeStyle = 'rgba(160,105,50,.3)';
  g.lineWidth = 3;
  g.beginPath(); g.arc(ARENA.w / 2, ARENA.h / 2, 150, 0, Math.PI * 2); g.stroke();
  const shade = 40;
  for (const [x, y, w, h, x0, y0, x1, y1] of [
    [0, 0, ARENA.w, shade, 0, 0, 0, shade],
    [0, ARENA.h - shade, ARENA.w, shade, 0, ARENA.h, 0, ARENA.h - shade],
    [0, 0, shade, ARENA.h, 0, 0, shade, 0],
    [ARENA.w - shade, 0, shade, ARENA.h, ARENA.w, 0, ARENA.w - shade, 0],
  ]) {
    const gr = g.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, 'rgba(120,70,20,.3)');
    gr.addColorStop(1, 'rgba(120,70,20,0)');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
  }
  g.restore();

  for (const [i, r] of WALLS.entries()) drawWall(g, r, seeded(i * 97 + 13));
  bgCache = cv;
  return cv;
}

/** A sandstone block: shadow, body, mortar seams along its length, a lit top edge. */
function drawWall(g: CanvasRenderingContext2D, r: Rect, rnd: () => number): void {
  g.fillStyle = 'rgba(110,65,20,.28)';
  g.beginPath(); g.roundRect(r.x + 7, r.y + 9, r.w, r.h, 5); g.fill();
  g.fillStyle = '#EED08A';
  g.strokeStyle = '#C9994F';
  g.lineWidth = 3;
  g.beginPath(); g.roundRect(r.x, r.y, r.w, r.h, 5); g.fill(); g.stroke();
  g.fillStyle = 'rgba(250,235,149,.7)';
  g.fillRect(r.x + 3, r.y + 3, r.w - 6, Math.min(5, r.h / 4));
  g.strokeStyle = 'rgba(160,105,50,.5)';
  g.lineWidth = 1.5;
  const long = r.w >= r.h;
  const len = long ? r.w : r.h;
  const step = 38 + rnd() * 10;
  g.beginPath();
  for (let t = step; t < len - 10; t += step) {
    if (long) { g.moveTo(r.x + t, r.y + 3); g.lineTo(r.x + t, r.y + r.h - 3); }
    else { g.moveTo(r.x + 3, r.y + t); g.lineTo(r.x + r.w - 3, r.y + t); }
  }
  g.stroke();
  // one crack per block
  const cx = r.x + r.w * (0.25 + rnd() * 0.5);
  const cy = r.y + r.h * (0.25 + rnd() * 0.5);
  g.strokeStyle = 'rgba(150,95,40,.55)';
  g.beginPath();
  g.moveTo(cx - 6, cy - 4); g.lineTo(cx, cy + 2); g.lineTo(cx + 5, cy - 3);
  g.stroke();
}

// ---------- frame ----------
export function draw(ctx: CanvasRenderingContext2D, v: View, w: World, o: DrawOpts, dpr: number): void {
  const now = performance.now();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = o.dead ? UNDERWORLD_BG : STANDS_BG;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(v.scale * dpr, 0, 0, v.scale * dpr, v.ox * dpr, v.oy * dpr);

  // Eliminated players see the arena drained of colour; fighters stay in colour so they can be targeted.
  if (o.dead) ctx.filter = 'grayscale(0.85) brightness(0.5) sepia(0.25)';
  ctx.drawImage(arenaBackground(), -STANDS, -STANDS, ARENA.w + STANDS * 2, ARENA.h + STANDS * 2);
  ctx.filter = 'none';
  if (o.dead) {
    ctx.fillStyle = 'rgba(40,30,60,.25)';
    ctx.fillRect(-STANDS, -STANDS, ARENA.w + STANDS * 2, ARENA.h + STANDS * 2);
  }

  for (const p of w.players()) if (!p.alive) drawFallen(ctx, p);

  if (o.reach) {
    ctx.fillStyle = 'rgba(58,42,34,0.06)';
    ctx.strokeStyle = 'rgba(58,42,34,0.4)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(o.reach.x, o.reach.y, o.reach.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const p of o.plans) drawPlan(ctx, p);

  for (const [, x, y, vx, vy, team, homing] of w.bullets()) drawBolt(ctx, x, y, vx, vy, team, homing === 1);

  const alive = w.players().filter((p) => p.alive).sort((a, b) => a.y - b.y);
  for (const p of alive) drawPlayer(ctx, p, now, w.hitAt.get(p.id) ?? 0, p.id === o.myId, o);

  for (const f of w.fx) {
    const k = (now - f.born) / f.life;
    ctx.globalAlpha = Math.max(0, 1 - k);
    if (f.kind === 'hit') {
      ctx.fillStyle = 'rgba(255,246,210,.85)';
      ctx.beginPath();
      ctx.arc(f.x, f.y, 6 + k * 16, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = `700 ${f.kind === 'hit' ? 22 : 17}px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,246,210,.9)';
    ctx.strokeText(f.text, f.x, f.y - 22 - k * 24);
    ctx.fillStyle = f.kind === 'hit' ? '#C8432F' : f.kind === 'blocked' ? '#2F8F78' : '#8E5A2C';
    ctx.fillText(f.text, f.x, f.y - 22 - k * 24);
    ctx.globalAlpha = 1;
  }

  // Fog curse: everything outside a circle round you goes dark. The server
  // also stops sending hidden enemies, so this is only the visual.
  if (o.fogCenter) {
    const { x, y } = o.fogCenter;
    const g = ctx.createRadialGradient(x, y, FOG_RADIUS * 0.7, x, y, FOG_RADIUS);
    g.addColorStop(0, 'rgba(40,28,20,0)');
    g.addColorStop(1, 'rgba(40,28,20,0.94)');
    ctx.fillStyle = g;
    ctx.fillRect(-STANDS, -STANDS, ARENA.w + STANDS * 2, ARENA.h + STANDS * 2);
  }
}

/** A thrown bolt: dark shaft, pale core, team-coloured trail. */
function drawBolt(ctx: CanvasRenderingContext2D, x: number, y: number, vx: number, vy: number, team: number, homing: boolean): void {
  const sp = Math.hypot(vx, vy) || 1;
  const ux = vx / sp;
  const uy = vy / sp;
  const g = ctx.createLinearGradient(x - ux * 34, y - uy * 34, x, y);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(1, teamColor(team));
  ctx.lineCap = 'round';
  ctx.strokeStyle = g;
  ctx.lineWidth = BULLET.radius * 2;
  ctx.beginPath(); ctx.moveTo(x - ux * 34, y - uy * 34); ctx.lineTo(x, y); ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(x - ux * 14, y - uy * 14); ctx.lineTo(x + ux * 4, y + uy * 4); ctx.stroke();
  ctx.strokeStyle = '#FFF7D6';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x - ux * 12, y - uy * 12); ctx.lineTo(x + ux * 5, y + uy * 5); ctx.stroke();
  if (homing) {
    ctx.strokeStyle = VERDIGRIS;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.stroke();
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

/** Strokes a line twice, dark underneath, so pale team colours still read on sand. */
function haloStroke(ctx: CanvasRenderingContext2D, color: string, width: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(58,42,34,.45)';
  ctx.lineWidth = width + 3;
  ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawPlan(ctx: CanvasRenderingContext2D, d: PlanDraw): void {
  const { preview, color } = d;
  const off = '#8A7A6A';
  ctx.save();
  ctx.globalAlpha = d.faint ? 0.3 : d.mine ? 1 : 0.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Path: thin line walking, thick dashed while rolling.
  const pts = preview.path;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (a.x === b.x && a.y === b.y) continue;
    ctx.setLineDash(b.rolling ? [2, 6] : []);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    haloStroke(ctx, color, b.rolling ? 5 : 2.5);
  }
  ctx.setLineDash([]);

  // Shot lines, up to the first wall.
  preview.shots.forEach((s, i) => {
    const hasAmmo = i < d.ammo;
    const c = hasAmmo ? color : off;
    const e = shotEnd(s.x, s.y, s.aim);
    ctx.setLineDash(hasAmmo ? [10, 6] : [3, 6]);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
    haloStroke(ctx, c, 1.8);
    ctx.setLineDash([]);
    ctx.fillStyle = c;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(s.x, s.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // A cross where the shot will hit a wall, so a blocked shot is obvious.
    if (e.wall) {
      ctx.beginPath();
      ctx.moveTo(e.x - 6, e.y - 6);
      ctx.lineTo(e.x + 6, e.y + 6);
      ctx.moveTo(e.x + 6, e.y - 6);
      ctx.lineTo(e.x - 6, e.y + 6);
      haloStroke(ctx, c, 2.5);
      if (d.mine && Math.hypot(e.x - s.x, e.y - s.y) < 60) label(ctx, 'blocked', e.x, e.y - 12, 12);
    }
    if (!hasAmmo && d.mine) label(ctx, 'no ammo', s.x, s.y - 10, 12);
  });

  // Marker at the end of every beat, numbered.
  for (let i = 1; i < preview.beatStarts.length; i++) {
    const p = preview.beatStarts[i];
    const selected = d.sel === i - 1;
    ctx.fillStyle = selected ? INK : '#FFF6D2';
    ctx.strokeStyle = selected ? INK : color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, selected ? 10 : 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(58,42,34,.6)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = selected ? PARCHMENT : INK;
    ctx.font = `700 10px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i), p.x, p.y + 0.5);
    ctx.textBaseline = 'alphabetic';
  }

  // Ghost of where you end up.
  const end = preview.beatStarts.at(-1)!;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.arc(end.x, end.y, PLAYER.radius, 0, Math.PI * 2);
  haloStroke(ctx, color, 1.5);
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number): void {
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,246,210,.9)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = INK;
  ctx.fillText(text, x, y);
}

/** A dropped helmet and blade where a fighter fell. */
function drawFallen(ctx: CanvasRenderingContext2D, p: PubPlayer): void {
  const rot = ((p.id.charCodeAt(p.id.length - 1) * 37) % 360) * (Math.PI / 180);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(rot);
  ctx.globalAlpha = 0.7;
  ctx.fillStyle = 'rgba(110,65,20,.25)';
  ctx.beginPath(); ctx.ellipse(2, 3, 14, 11, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = STEEL_DARK;
  ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = teamColor(p.team);
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.strokeStyle = '#E8E8E8';
  ctx.beginPath(); ctx.moveTo(-15, 8); ctx.lineTo(13, -7); ctx.stroke();
  ctx.restore();
}

function drawPlayer(
  ctx: CanvasRenderingContext2D, p: PubPlayer, now: number, hitAt: number, isMe: boolean, o: DrawOpts,
): void {
  const c = teamColor(p.team);
  const r = PLAYER.radius;
  const flash = now - hitAt < 120;

  if (o.targetable?.has(p.id)) {
    const hov = p.id === o.hoverId;
    ctx.strokeStyle = hov ? INK : 'rgba(58,42,34,0.55)';
    if (o.dead) ctx.strokeStyle = hov ? PARCHMENT : 'rgba(250,235,149,0.6)';
    ctx.lineWidth = hov ? 3.5 : 2;
    ctx.setLineDash(hov ? [] : [6, 6]);
    ctx.lineDashOffset = -now / 40;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 12 + Math.sin(now / 150) * 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.globalAlpha = p.rolling ? 0.5 : 1;
  // Shadow and team ring (outlined dark so gold and lemon teams still read on sand).
  ctx.fillStyle = 'rgba(110,65,20,.28)';
  ctx.beginPath(); ctx.ellipse(3, 5, r + 1, r - 2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(0, 0, r + 3, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(58,42,34,.55)'; ctx.lineWidth = isMe ? 7 : 5.5; ctx.stroke();
  ctx.strokeStyle = c; ctx.lineWidth = isMe ? 4 : 3; ctx.stroke();

  ctx.rotate(p.aim);
  ctx.scale(r / 20, r / 20); // the sprite is authored for radius 20
  if (p.rolling) ctx.scale(0.85, 1.1);
  // sword arm (right side, +y when facing +x)
  ctx.fillStyle = SKIN; ctx.strokeStyle = SKIN_LINE; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(9, 13, 7, 5, 0.3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ECECEC'; ctx.strokeStyle = '#6E6E6E';
  ctx.beginPath(); ctx.moveTo(14, 10); ctx.lineTo(38, 9); ctx.lineTo(42, 11.5); ctx.lineTo(38, 14); ctx.lineTo(14, 13); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = SAND; ctx.fillRect(11, 7.5, 4, 8);
  // body and shoulders
  ctx.fillStyle = SKIN; ctx.strokeStyle = SKIN_LINE; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(-1, 0, 12, 18, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = STEEL; ctx.strokeStyle = '#5A5E66';
  ctx.beginPath(); ctx.ellipse(-2, 12, 8, 6, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = SAND; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(-1, 0, 10, Math.PI * 0.6, Math.PI * 1.4); ctx.stroke();
  // round shield (left side), team-coloured rim
  ctx.fillStyle = STEEL_DARK;
  ctx.beginPath(); ctx.arc(9, -15, 12, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = INK; ctx.lineWidth = 5.5; ctx.stroke();
  ctx.strokeStyle = c; ctx.lineWidth = 3.5; ctx.stroke();
  ctx.fillStyle = '#C9CDD3';
  ctx.beginPath(); ctx.arc(9, -15, 3.5, 0, Math.PI * 2); ctx.fill();
  // helmet with visor slit and team crest
  const hg = ctx.createRadialGradient(-2, -3, 2, 0, 0, 11);
  hg.addColorStop(0, '#D5D9DF'); hg.addColorStop(1, '#868C95');
  ctx.fillStyle = hg; ctx.strokeStyle = '#4E525A'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(1, 0, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#2E3036';
  ctx.beginPath(); ctx.arc(1, 0, 8, -0.6, 0.6); ctx.stroke();
  ctx.fillStyle = c; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.ellipse(-4, 0, 11, 3.6, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  if (flash) {
    ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  if (p.fx.includes('shield')) {
    ctx.save();
    ctx.shadowColor = PARCHMENT;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = PARCHMENT;
    ctx.lineWidth = 3.5;
    ctx.globalAlpha = 0.65 + Math.sin(now / 90) * 0.25;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const nameY = p.y - r - 12;
  ctx.font = `${isMe ? 700 : 600} 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = o.dead ? 'rgba(31,27,36,.9)' : 'rgba(255,246,210,.9)';
  const name = `${p.name}${p.ready ? '  ✓' : ''}`;
  ctx.strokeText(name, p.x, nameY);
  ctx.fillStyle = o.dead ? PARCHMENT : INK;
  ctx.fillText(name, p.x, nameY);
  const icons = (p.fx as AbilityId[]).map((id) => ABILITIES[id].icon).join(' ');
  if (icons) {
    ctx.font = `700 13px ${FONT}`;
    ctx.strokeText(icons, p.x, nameY - 15);
    ctx.fillStyle = o.dead ? VERDIGRIS : '#8E5A2C';
    ctx.fillText(icons, p.x, nameY - 15);
  }
}
