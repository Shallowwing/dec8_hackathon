// The planning stage on the client: editing your plan and previewing it with
// the same movement code the server uses (shared/plan.ts).
import { TURN } from '../shared/constants';
import type { MoveMods } from '../shared/movement';
import { beatReach, clampPoint, emptyPlan, simulatePlan, type Plan, type PlanPreview } from '../shared/plan';

export class Planner {
  plan: Plan = emptyPlan();
  sel = 0;
  private cacheKey = '';
  private cache: PlanPreview | null = null;
  /** Set when the plan changed and needs sending. */
  dirty = false;

  reset(): void {
    this.plan = emptyPlan();
    this.sel = 0;
    this.cacheKey = '';
    this.cache = null;
    this.dirty = false;
  }

  preview(start: { x: number; y: number }, mods: MoveMods): PlanPreview {
    const key = JSON.stringify([start.x, start.y, mods, this.plan]);
    if (key !== this.cacheKey || !this.cache) {
      this.cache = simulatePlan(start, this.plan, mods);
      this.cacheKey = key;
    }
    return this.cache;
  }

  /** Reach circle for the selected beat: where it starts and how far it can go. */
  reach(start: { x: number; y: number }, mods: MoveMods): { x: number; y: number; r: number } {
    const p = this.preview(start, mods).beatStarts[this.sel];
    const b = this.plan[this.sel];
    return { x: p.x, y: p.y, r: beatReach(mods, !!b.shoot, b.roll) };
  }

  /** Left click: move there (kept inside the reach circle), then go to the next beat. */
  setMove(x: number, y: number, start: { x: number; y: number }, mods: MoveMods): void {
    const c = this.reach(start, mods);
    const dx = x - c.x;
    const dy = y - c.y;
    const d = Math.hypot(dx, dy);
    const k = d > c.r ? c.r / d : 1;
    this.plan[this.sel].to = clampPoint(c.x + dx * k, c.y + dy * k);
    this.changed();
    this.next();
  }

  /** Right click: shoot at that point during the selected beat. Again on the same spot removes it. */
  setShot(x: number, y: number): void {
    const b = this.plan[this.sel];
    if (b.shoot && Math.hypot(b.shoot[0] - x, b.shoot[1] - y) < 20) b.shoot = null;
    else b.shoot = clampPoint(x, y);
    this.changed();
  }

  /** Returns false when the beat has no destination to roll toward. */
  toggleRoll(): boolean {
    const b = this.plan[this.sel];
    if (!b.to && !b.roll) return false;
    b.roll = !b.roll;
    this.changed();
    return true;
  }

  clearBeat(): void {
    this.plan[this.sel] = { to: null, shoot: null, roll: false };
    this.changed();
  }

  next(): void {
    this.sel = Math.min(TURN.beats - 1, this.sel + 1);
  }

  select(i: number): void {
    if (i >= 0 && i < TURN.beats) this.sel = i;
  }

  private changed(): void {
    this.dirty = true;
  }
}
