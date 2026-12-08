// Client view of the game: snapshots blended for smooth playback, and
// short-lived effects. The server is always right; this only draws it.
import { TICK_MS } from '../shared/constants';
import type { BulletView, GameEvent, PubPlayer, SnapMsg } from '../shared/protocol';

/** Players are drawn this far in the past so there are always two snapshots to blend. */
const INTERP_MS = 100;

interface Timed {
  at: number;
  snap: SnapMsg;
}

export interface Fx {
  kind: 'hit' | 'blocked' | 'dodge';
  x: number;
  y: number;
  born: number;
  life: number;
  text: string;
}

export class World {
  snaps: Timed[] = [];
  latest: SnapMsg | null = null;
  fx: Fx[] = [];
  /** Time each player was last hit, for the flash. */
  hitAt = new Map<string, number>();
  feed: Array<{ text: string; at: number; color: string }> = [];

  onSnap(s: SnapMsg): void {
    const now = performance.now();
    this.snaps.push({ at: now, snap: s });
    while (this.snaps.length > 2 && this.snaps[1].at < now - INTERP_MS - 200) this.snaps.shift();
    this.latest = s;
  }

  /** Players, blended between the two snapshots around (now - INTERP_MS). */
  players(): PubPlayer[] {
    if (!this.snaps.length) return [];
    const t = performance.now() - INTERP_MS;
    let a = this.snaps[0];
    let b = this.snaps[this.snaps.length - 1];
    for (let i = 0; i < this.snaps.length - 1; i++) {
      if (this.snaps[i].at <= t && this.snaps[i + 1].at >= t) {
        a = this.snaps[i];
        b = this.snaps[i + 1];
        break;
      }
    }
    const span = b.at - a.at;
    const k = span > 0 ? Math.max(0, Math.min(1, (t - a.at) / span)) : 1;
    const prev = new Map(a.snap.players.map((p) => [p.id, p]));
    return b.snap.players.map((p) => {
      const o = prev.get(p.id);
      if (!o || !p.alive || Math.hypot(p.x - o.x, p.y - o.y) > 120) return p;
      let da = p.aim - o.aim;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      return { ...p, x: o.x + (p.x - o.x) * k, y: o.y + (p.y - o.y) * k, aim: o.aim + da * k };
    });
  }

  /** Bullets moved forward from the latest snapshot by elapsed time. */
  bullets(): BulletView[] {
    const last = this.snaps.at(-1);
    if (!last) return [];
    const dt = Math.min(TICK_MS * 4, performance.now() - last.at) / 1000;
    return last.snap.bullets.map(([id, x, y, vx, vy, team, h]) => [id, x + vx * dt, y + vy * dt, vx, vy, team, h]);
  }

  addEvents(list: GameEvent[], name: (id: string) => string, color: (id: string) => string, myId: string | null): void {
    const now = performance.now();
    for (const e of list) {
      switch (e.k) {
        case 'hit':
          this.hitAt.set(e.target, now);
          this.fx.push({ kind: 'hit', x: e.x, y: e.y, born: now, life: 700, text: 'HIT' });
          break;
        case 'blocked':
          this.fx.push({ kind: 'blocked', x: e.x, y: e.y, born: now, life: 600, text: 'BLOCKED' });
          break;
        case 'dodge':
          this.fx.push({ kind: 'dodge', x: e.x, y: e.y, born: now, life: 500, text: 'dodge' });
          break;
        case 'elim': {
          const who = name(e.victim);
          const text = e.killer ? `${name(e.killer)} eliminated ${who}` : `${who} was eliminated`;
          this.feed.push({ text, at: now, color: color(e.victim) });
          break;
        }
        case 'ability':
          this.feed.push({ text: `${name(e.by)} cast ${e.ability} on ${name(e.target)}`, at: now, color: color(e.by) });
          break;
        case 'drain':
          if (e.target === myId) this.feed.push({ text: `You lost ${e.amount / 10} AP to a drain`, at: now, color: '#E65747' });
          break;
        default:
          break;
      }
    }
    if (this.feed.length > 6) this.feed.splice(0, this.feed.length - 6);
  }

  prune(): void {
    const now = performance.now();
    this.fx = this.fx.filter((f) => now - f.born < f.life);
    this.feed = this.feed.filter((f) => now - f.at < 6000);
  }

  reset(): void {
    this.snaps = [];
    this.latest = null;
    this.fx = [];
    this.feed = [];
    this.hitAt.clear();
  }
}
