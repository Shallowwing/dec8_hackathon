// Reward moments, drawn only after the server confirms them (a correct q_result, or
// an elim event naming you as the killer). A bronze blade cuts across, the thing it
// cuts splits for a moment, laurel leaves fly out of the cut, and the reward appears
// inside a laurel wreath: the Roman sign of victory. No blood: it is a school game.
// Everything here is decoration on top of the DOM; nothing reads or changes game state.

export const LAUREL = '#5E9E4F';
export const LEAF_LIGHT = '#A8D58A';
export const LEAF_DARK = '#3F7A3A';

const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Above every HUD element: wreaths and the question-card split. */
function topLayer(): HTMLElement {
  let el = document.getElementById('fx-top');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fx-top';
    el.className = 'fx-layer fx-top';
    document.body.appendChild(el);
  }
  return el;
}

/**
 * A layer in the card's own stacking position, so the split card stays under the
 * timer and header exactly as the card does. Removed when the effect ends.
 */
function besideLayer(card: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = 'fx-layer';
  const z = getComputedStyle(card).zIndex;
  if (z !== 'auto') el.style.zIndex = z;
  card.after(el);
  return el;
}

/** Just above the arena canvas and below the HUD, so the HUD stays put while the arena splits. */
function worldLayer(canvas: HTMLCanvasElement): HTMLElement {
  let el = document.getElementById('fx-world');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fx-world';
    el.className = 'fx-layer';
    canvas.after(el);
  }
  return el;
}

interface Pt {
  x: number;
  y: number;
}

/** A line through `at`, pointing along `dir` (unit), described for drawing and clipping. */
interface Cut {
  at: Pt;
  dir: Pt;
  normal: Pt;
}

function cutThrough(at: Pt, angleDeg: number): Cut {
  const a = (angleDeg * Math.PI) / 180;
  const dir = { x: Math.cos(a), y: Math.sin(a) };
  return { at, dir, normal: { x: -dir.y, y: dir.x } };
}

/** clip-path polygon for one side of the cut, in the element's own pixel space. */
function halfPolygon(c: Cut, side: 1 | -1, origin: Pt): string {
  const L = 4000;
  const p = { x: c.at.x - origin.x, y: c.at.y - origin.y };
  const pts = [
    { x: p.x - c.dir.x * L, y: p.y - c.dir.y * L },
    { x: p.x + c.dir.x * L, y: p.y + c.dir.y * L },
    { x: p.x + c.dir.x * L + c.normal.x * L * side, y: p.y + c.dir.y * L + c.normal.y * L * side },
    { x: p.x - c.dir.x * L + c.normal.x * L * side, y: p.y - c.dir.y * L + c.normal.y * L * side },
  ];
  return `polygon(${pts.map((q) => `${q.x.toFixed(1)}px ${q.y.toFixed(1)}px`).join(', ')})`;
}

/** A long thin element lying along the cut, centred on `at`. */
function lineEl(c: Cut, length: number, thickness: number, className: string): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  const angle = (Math.atan2(c.dir.y, c.dir.x) * 180) / Math.PI;
  Object.assign(el.style, {
    left: `${c.at.x - length / 2}px`,
    top: `${c.at.y - thickness / 2}px`,
    width: `${length}px`,
    height: `${thickness}px`,
    transform: `rotate(${angle}deg)`,
  });
  return el;
}

/** The blade: a bronze streak with a bright tip that sweeps along the cut. */
async function blade(layer: HTMLElement, c: Cut, length: number, thickness: number, ms: number): Promise<void> {
  const el = lineEl(c, length, thickness, 'fx-blade');
  layer.appendChild(el);
  const sweep = el.animate(
    [
      { clipPath: 'inset(0 100% 0 0)', opacity: 1 },
      { clipPath: 'inset(0 0 0 0)', opacity: 1, offset: 0.7 },
      { clipPath: 'inset(0 0 0 100%)', opacity: 0.2 },
    ],
    { duration: ms * 1.6, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' },
  );
  await sweep.finished.catch(() => undefined);
  el.remove();
}

/** Laurel leaves thrown out of both sides of the cut. */
function leaves(layer: HTMLElement, c: Cut, count: number, spread: number, dist: number, size: number): void {
  for (let i = 0; i < count; i++) {
    const along = (Math.random() - 0.5) * spread;
    const side = i % 2 ? 1 : -1;
    const start = { x: c.at.x + c.dir.x * along, y: c.at.y + c.dir.y * along };
    const d = dist * (0.45 + Math.random() * 0.75);
    const drift = (Math.random() - 0.5) * dist * 0.6;
    const dx = c.normal.x * d * side + c.dir.x * drift;
    const dy = c.normal.y * d * side + c.dir.y * drift + dist * 0.25; // leaves fall a little
    const leaf = document.createElement('div');
    leaf.className = 'fx-leaf';
    const w = size * (0.75 + Math.random() * 0.5);
    Object.assign(leaf.style, { left: `${start.x - w / 2}px`, top: `${start.y - w / 4}px`, width: `${w}px`, height: `${w / 2}px` });
    if (i % 3 === 0) leaf.style.background = `linear-gradient(135deg, ${LEAF_LIGHT}, ${LAUREL})`;
    layer.appendChild(leaf);
    const r0 = Math.random() * 360;
    const r1 = r0 + (Math.random() - 0.5) * 540;
    const ms = 650 + Math.random() * 450;
    leaf
      .animate(
        [
          { transform: `translate(0,0) rotate(${r0}deg) scale(.4)`, opacity: 0 },
          { transform: `translate(${dx * 0.35}px, ${dy * 0.25}px) rotate(${(r0 + r1) / 2}deg) scale(1)`, opacity: 1, offset: 0.2 },
          { transform: `translate(${dx}px, ${dy}px) rotate(${r1}deg) scale(.9)`, opacity: 0 },
        ],
        { duration: ms, easing: 'cubic-bezier(.15,.7,.3,1)', fill: 'forwards' },
      )
      .finished.then(() => leaf.remove(), () => leaf.remove());
  }
}

/** A laurel wreath (two branches meeting at the bottom) around a parchment disc. */
function wreathSvg(): string {
  const parts: string[] = [];
  const R = 44;
  const branch = (from: number, to: number, flip: 1 | -1) => {
    const n = 9;
    const a0 = (from * Math.PI) / 180;
    const a1 = (to * Math.PI) / 180;
    const sx = Math.cos(a0) * R;
    const sy = Math.sin(a0) * R;
    const ex = Math.cos(a1) * R;
    const ey = Math.sin(a1) * R;
    parts.push(`<path d="M${sx.toFixed(1)} ${sy.toFixed(1)} A${R} ${R} 0 0 ${flip === 1 ? 1 : 0} ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${LEAF_DARK}" stroke-width="2.2" stroke-linecap="round"/>`);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const a = a0 + (a1 - a0) * t;
      const out = i % 2 ? 1 : -1; // alternate outside and inside the stem
      const x = Math.cos(a) * (R + out * 5);
      const y = Math.sin(a) * (R + out * 5);
      const tangent = (a * 180) / Math.PI + 90 * flip;
      const rot = tangent + out * 28 * flip;
      const s = 1 - t * 0.35; // smaller toward the tips
      parts.push(
        `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${(10 * s).toFixed(1)}" ry="${(4.4 * s).toFixed(1)}" transform="rotate(${rot.toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${i % 3 === 1 ? LEAF_LIGHT : LAUREL}" stroke="${LEAF_DARK}" stroke-width="1"/>`,
      );
    }
  };
  branch(100, 245, 1);
  branch(80, -65, -1);
  // A ribbon where the branches meet.
  parts.push(`<path d="M-7 44 L0 50 L7 44 L4 56 L0 52 L-4 56 Z" fill="#E65747" stroke="#B33D30" stroke-width="1"/>`);
  return `<svg viewBox="-62 -62 124 124" aria-hidden="true"><circle r="39" fill="#FFF6D2" stroke="#D9A955" stroke-width="2"/>${parts.join('')}</svg>`;
}

function wreathEl(label: string, sub: string, size: number): HTMLElement {
  const el = document.createElement('div');
  el.className = 'fx-wreath';
  el.style.width = el.style.height = `${size}px`;
  el.style.setProperty('--s', String(size / 130));
  // "+3 AP": a big number with the unit set small beside it, so it fits inside the wreath.
  const m = /^(.*?)\s+(AP)$/.exec(label);
  const main = m ? `${m[1]}<small>${m[2]}</small>` : label;
  el.innerHTML = `${wreathSvg()}<div class="fx-wreath-text"><b>${main}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
  return el;
}

/** Pop the wreath in at `at`; then either fly it into `target` or float it up and away. */
async function showWreath(at: Pt, label: string, sub: string, size: number, holdMs: number, target: () => HTMLElement | null): Promise<void> {
  const layer = topLayer();
  const el = wreathEl(label, sub, size);
  Object.assign(el.style, { left: `${at.x - size / 2}px`, top: `${at.y - size / 2}px` });
  layer.appendChild(el);
  await el
    .animate(
      [
        { transform: 'scale(.2) rotate(-25deg)', opacity: 0 },
        { transform: 'scale(1.12) rotate(4deg)', opacity: 1, offset: 0.65 },
        { transform: 'scale(1) rotate(0)', opacity: 1 },
      ],
      { duration: reduced() ? 200 : 380, easing: 'cubic-bezier(.2,.9,.3,1.2)', fill: 'forwards' },
    )
    .finished.catch(() => undefined);
  await wait(holdMs);
  const t = target();
  const tr = t?.getBoundingClientRect();
  if (t && tr && tr.width > 0 && !reduced()) {
    const dx = tr.left + tr.width / 2 - at.x;
    const dy = tr.top + tr.height / 2 - at.y;
    await el
      .animate(
        [
          { transform: 'translate(0,0) scale(1)', opacity: 1 },
          { transform: `translate(${dx}px, ${dy}px) scale(.22)`, opacity: 0.2 },
        ],
        { duration: 480, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' },
      )
      .finished.catch(() => undefined);
    // Look the element up again: the header re-renders when the snapshot lands.
    const again = target();
    if (again) {
      again.classList.remove('fx-bump');
      void again.offsetWidth;
      again.classList.add('fx-bump');
    }
  } else {
    await el
      .animate(
        [
          { transform: 'translateY(0) scale(1)', opacity: 1 },
          { transform: `translateY(${reduced() ? 0 : -40}px) scale(.95)`, opacity: 0 },
        ],
        { duration: 420, easing: 'ease-in', fill: 'forwards' },
      )
      .finished.catch(() => undefined);
  }
  el.remove();
}

/**
 * Correct answer: a quick slash across the question card, which splits for a
 * moment, then "+3 AP" in a wreath flies into the Earned counter.
 */
export async function celebrateAnswer(card: HTMLElement, label: string, sub: string, target: () => HTMLElement | null): Promise<void> {
  const rect = card.getBoundingClientRect();
  const visible = rect.width > 0 && rect.height > 0 && !card.classList.contains('hidden');
  const centre = visible ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 };
  const size = Math.max(120, Math.min(190, innerWidth * 0.3));
  const wreath = showWreath({ x: centre.x, y: Math.min(centre.y, innerHeight * 0.45) }, label, sub, size, 380, target);
  if (!visible || reduced()) return wreath;

  const layer = besideLayer(card);
  const cut = cutThrough(centre, -28);
  const diag = Math.hypot(rect.width, rect.height);
  const halves = ([-1, 1] as const).map((side) => {
    const h = card.cloneNode(true) as HTMLElement;
    h.removeAttribute('id');
    h.classList.add('fx-half');
    Object.assign(h.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      maxHeight: 'none',
      margin: '0',
      transform: 'none',
      clipPath: halfPolygon(cut, side, { x: rect.left, y: rect.top }),
    });
    layer.appendChild(h);
    return { h, side };
  });
  card.style.visibility = 'hidden';
  const seam = lineEl(cut, diag + 40, 12, 'fx-seam');
  layer.insertBefore(seam, layer.firstChild);
  void blade(layer, cut, diag + 80, 5, 150);
  await wait(110);
  leaves(topLayer(), cut, 22, Math.min(diag * 0.7, 700), 170, 20);
  const gap = 7;
  await Promise.all(
    halves.map(({ h, side }) =>
      h
        .animate(
          [
            { transform: 'translate(0,0)' },
            { transform: `translate(${cut.normal.x * gap * side}px, ${cut.normal.y * gap * side}px)`, offset: 0.35 },
            { transform: `translate(${cut.normal.x * gap * side}px, ${cut.normal.y * gap * side}px)`, offset: 0.6 },
            { transform: 'translate(0,0)' },
          ],
          { duration: 360, easing: 'ease-out', fill: 'forwards' },
        )
        .finished.catch(() => undefined),
    ),
  );
  layer.remove();
  card.style.visibility = '';
  return wreath;
}

/**
 * Your kill: the whole arena splits along a blade stroke through the victim, then
 * "+200" in a big wreath. The HUD stays on top and unsplit.
 */
export async function celebrateKill(canvas: HTMLCanvasElement, at: Pt | null, label: string, sub: string): Promise<void> {
  const centre = at ?? { x: innerWidth / 2, y: innerHeight / 2 };
  const size = Math.max(170, Math.min(240, innerWidth * 0.4));
  const wreath = showWreath({ x: innerWidth / 2, y: innerHeight * 0.4 }, label, sub, size, 1000, () => null);
  if (reduced()) return wreath;

  const layer = worldLayer(canvas);
  const cut = cutThrough(centre, -32);
  const diag = Math.hypot(innerWidth, innerHeight) * 2;
  // Two frozen copies of the arena, one per side of the cut.
  const halves = ([-1, 1] as const).map((side) => {
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    c.getContext('2d')?.drawImage(canvas, 0, 0);
    c.className = 'fx-half fx-arena-half';
    c.style.clipPath = halfPolygon(cut, side, { x: 0, y: 0 });
    layer.appendChild(c);
    return { c, side };
  });
  const seam = lineEl(cut, diag, 26, 'fx-seam fx-seam-big');
  layer.insertBefore(seam, layer.firstChild);
  void blade(layer, cut, diag, 9, 190);
  await wait(150);
  leaves(layer, cut, 34, Math.min(innerWidth, 900), 260, 22);
  const gap = 16;
  await Promise.all(
    halves.map(({ c, side }) =>
      c
        .animate(
          [
            { transform: 'translate(0,0)', opacity: 1 },
            { transform: `translate(${cut.normal.x * gap * side}px, ${cut.normal.y * gap * side}px)`, opacity: 1, offset: 0.25 },
            { transform: `translate(${cut.normal.x * gap * side}px, ${cut.normal.y * gap * side}px)`, opacity: 1, offset: 0.62 },
            { transform: 'translate(0,0)', opacity: 1, offset: 0.86 },
            { transform: 'translate(0,0)', opacity: 0 },
          ],
          { duration: 640, easing: 'ease-out', fill: 'forwards' },
        )
        .finished.catch(() => undefined),
    ),
  );
  for (const { c } of halves) c.remove();
  seam.remove();
  return wreath;
}
