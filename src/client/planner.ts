// The planning stage on the client: editing your plan and previewing it with
// the same movement code the server uses (shared/plan.ts).
import { TURN } from '../shared/constants';
import type { MoveMods } from '../shared/movement';
import {
  beatReach, budgetPlan, clampPoint, emptyPlan, simulatePlan, type BudgetedPlan, type Plan, type PlanPreview,
} from '../shared/plan';

export class Planner {
  plan: Plan = emptyPlan();
  sel = 0;
  private cacheKey = '';
  private cache: PlanPreview | null = null;
  /** Set when the plan changed and needs sending. */
  dirty = false;
  /** Your AP (tenths) and ammo from the latest snapshot; plans are priced against them. */
  ap = 0;
  ammo = 0;

  /** The plan as it will run: priced with the same budgetPlan() the server charges with. */
  budgeted(): BudgetedPlan {
    return budgetPlan(this.plan, this.ap, this.ammo);
  }

  reset(): void {
    this.plan = emptyPlan();
    this.sel = 0;
    this.cacheKey = '';
    this.cache = null;
    this.dirty = false;
  }

  preview(start: { x: number; y: number }, mods: MoveMods): PlanPreview {
    const key = JSON.stringify([start.x, start.y, mods, this.plan, this.ap, this.ammo]);
    if (key !== this.cacheKey || !this.cache) {
      this.cache = simulatePlan(start, this.budgeted().plan, mods);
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

  /**
   * Left click: move there (kept inside the reach circle), then go to the next beat.
   * Returns false (and changes nothing) when you can't afford another move.
   */
  setMove(x: number, y: number, start: { x: number; y: number }, mods: MoveMods): boolean {
    const c = this.reach(start, mods);
    const dx = x - c.x;
    const dy = y - c.y;
    const d = Math.hypot(dx, dy);
    const k = d > c.r ? c.r / d : 1;
    const b = this.plan[this.sel];
    const before = b.to;
    b.to = clampPoint(c.x + dx * k, c.y + dy * k);
    if (!before && !this.affordable()) {
      b.to = null;
      return false;
    }
    this.changed();
    this.next();
    return true;
  }

  /**
   * Right click: shoot at that point during the selected beat. Again on the same spot removes it.
   * Returns false (and changes nothing) when you can't afford another shot.
   */
  setShot(x: number, y: number): boolean {
    const b = this.plan[this.sel];
    if (b.shoot && Math.hypot(b.shoot[0] - x, b.shoot[1] - y) < 20) {
      b.shoot = null;
    } else {
      const before = b.shoot;
      b.shoot = clampPoint(x, y);
      if (!before && !this.affordable()) {
        b.shoot = null;
        return false;
      }
    }
    this.changed();
    return true;
  }

  private affordable(): boolean {
    return this.budgeted().dropped === 0;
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
