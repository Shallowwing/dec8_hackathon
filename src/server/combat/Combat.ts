// Shooting-stage combat: one input per tick from each player's plan,
// firing, bullets, damage. The server is the only place damage and ammo change.
import { ARENA, BULLET, PLAYER } from '../../shared/constants';
import { WALLS } from '../../shared/map';
import { DT, isRolling, isSprinting, stepMove, type InputCmd, type MoveMods } from '../../shared/movement';
import { clamp, segCircle, segRect } from '../../shared/physics';
import type { GameEvent } from '../../shared/protocol';
import { hasEffect } from '../abilities/AbilityManager';
import type { PlayerState } from '../game/types';

export interface Bullet {
  id: number;
  owner: string;
  team: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  homing: boolean;
  dodged: Set<string>;
}

export interface CombatHooks {
  onEliminated(victim: PlayerState, killerId: string | null): void;
}

export class Combat {
  bullets: Bullet[] = [];
  private nextId = 1;

  constructor(private readonly hooks: CombatHooks) {}

  /** Moves one player by one tick of input and fires if the input says so. */
  stepPlayer(p: PlayerState, inp: InputCmd, mods: MoveMods): void {
    if (!p.alive) return;
    if (p.fireCd > 0) p.fireCd--;
    p.aim = inp.aim;
    stepMove(p, inp, mods);
    this.tryFire(p, inp);
  }

  private tryFire(p: PlayerState, inp: InputCmd): void {
    if (!inp.fire || p.fireCd > 0 || p.ammo <= 0) return;
    if (isRolling(p) || isSprinting(inp)) return;
    p.ammo--;
    p.fireCd = PLAYER.fireCooldownTicks;
    const homing = hasEffect(p, 'homing');
    const ds = p.effects.doubleShot;
    if (ds && (ds.charges ?? 0) > 0) {
      ds.charges = (ds.charges ?? 1) - 1;
      this.spawn(p, p.aim - BULLET.doubleShotSpread, homing);
      this.spawn(p, p.aim + BULLET.doubleShotSpread, homing);
    } else {
      this.spawn(p, p.aim, homing);
    }
  }

  private spawn(p: PlayerState, angle: number, homing: boolean): void {
    this.bullets.push({
      id: this.nextId++,
      owner: p.id,
      team: p.team,
      // Start at the player's centre: the first step travels out of the body,
      // and a gun pressed against a wall hits the wall instead of skipping it.
      x: p.x,
      y: p.y,
      vx: Math.cos(angle) * BULLET.speed,
      vy: Math.sin(angle) * BULLET.speed,
      life: BULLET.lifeTicks,
      homing,
      dodged: new Set([p.id]),
    });
  }

  stepBullets(players: Map<string, PlayerState>, events: GameEvent[]): void {
    const alive = [...players.values()].filter((p) => p.alive);
    const keep: Bullet[] = [];
    for (const b of this.bullets) {
      if (b.homing) this.steer(b, alive);
      const nx = b.x + b.vx * DT;
      const ny = b.y + b.vy * DT;

      type Hit = { t: number; wall: true } | { t: number; wall: false; p: PlayerState };
      const hits: Hit[] = [];
      for (const w of WALLS) {
        const t = segRect(b.x, b.y, nx, ny, w, BULLET.radius);
        if (t !== null) hits.push({ t, wall: true });
      }
      for (const p of alive) {
        // p.alive is re-checked: an earlier bullet this tick may have killed them.
        if (!p.alive || p.team === b.team || b.dodged.has(p.id)) continue;
        const t = segCircle(b.x, b.y, nx, ny, p.x, p.y, PLAYER.radius + BULLET.radius);
        if (t !== null) hits.push({ t, wall: false, p });
      }
      hits.sort((a, c) => a.t - c.t);

      let gone = false;
      for (const h of hits) {
        if (h.wall) {
          gone = true;
          break;
        }
        const p = h.p;
        const hx = Math.round(b.x + (nx - b.x) * h.t);
        const hy = Math.round(b.y + (ny - b.y) * h.t);
        if (isRolling(p)) {
          b.dodged.add(p.id);
          events.push({ k: 'dodge', target: p.id, x: hx, y: hy });
          continue;
        }
        gone = true;
        const shield = p.effects.shield;
        if (shield && (shield.charges ?? 0) > 0) {
          shield.charges = (shield.charges ?? 1) - 1;
          events.push({ k: 'blocked', target: p.id, x: hx, y: hy });
          break;
        }
        const dmg = Math.min(BULLET.damage, p.hp);
        p.hp -= dmg;
        const shooter = players.get(b.owner);
        if (shooter) shooter.stats.damage += dmg;
        events.push({ k: 'hit', target: p.id, by: b.owner, dmg, x: hx, y: hy });
        if (p.hp <= 0) this.hooks.onEliminated(p, b.owner);
        break;
      }
      if (gone) continue;
      b.x = nx;
      b.y = ny;
      b.life--;
      if (b.life > 0 && b.x >= 0 && b.y >= 0 && b.x <= ARENA.w && b.y <= ARENA.h) keep.push(b);
    }
    this.bullets = keep;
  }

  private steer(b: Bullet, alive: PlayerState[]): void {
    let best: PlayerState | null = null;
    let bestD: number = BULLET.homingRange;
    for (const p of alive) {
      if (p.team === b.team) continue;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best) return;
    const cur = Math.atan2(b.vy, b.vx);
    let diff = Math.atan2(best.y - b.y, best.x - b.x) - cur;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const turn = clamp(diff, -BULLET.homingTurnRate * DT, BULLET.homingTurnRate * DT);
    const a = cur + turn;
    b.vx = Math.cos(a) * BULLET.speed;
    b.vy = Math.sin(a) * BULLET.speed;
  }

  reset(): void {
    this.bullets = [];
  }
}
