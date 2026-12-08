// A plan is what a player decides during the planning stage: one Beat per
// slice of the shooting stage. The server turns a plan into one InputCmd per
// tick with planInput(); the client runs the exact same code in
// simulatePlan() to draw the preview, so what you plan is what happens
// (apart from what other players do).
import { ACTION_COST, ARENA, BULLET, PLAYER, TURN } from './constants';
import { WALLS, type Rect } from './map';
import { DT, isSprinting, stepMove, type InputCmd, type MoveMods, type MoveState } from './movement';

export type Point = [x: number, y: number];

export interface Beat {
  /** Walk (or roll) toward this point. null = stay put. */
  to: Point | null;
  /** Fire one shot at this point, halfway through the beat. */
  shoot: Point | null;
  /** Roll toward `to` at the start of the beat (dodges bullets). */
  roll: boolean;
}

export type Plan = Beat[];

export const emptyBeat = (): Beat => ({ to: null, shoot: null, roll: false });
export const emptyPlan = (): Plan => Array.from({ length: TURN.beats }, emptyBeat);

const ARRIVE = 0.5;

/** Input for tick `t` of the shooting stage, given where the player is now. */
export function planInput(plan: Plan, t: number, s: MoveState, mods: MoveMods, lastAim: number): InputCmd {
  const beatIdx = Math.floor(t / TURN.beatTicks);
  const within = t % TURN.beatTicks;
  const idle: InputCmd = { seq: t, mx: 0, my: 0, aim: lastAim, fire: false, sprint: false, roll: false };
  const b = plan[beatIdx];
  if (!b) return idle;

  let mx = 0;
  let my = 0;
  let aim = lastAim;
  const sprint = !b.shoot;
  if (b.to) {
    const dx = b.to[0] - s.x;
    const dy = b.to[1] - s.y;
    const dist = Math.hypot(dx, dy);
    if (dist > ARRIVE) {
      // Slow down on the last step so the player stops on the point instead of overshooting.
      const step = PLAYER.speed * mods.speedMult * (sprint ? PLAYER.sprintMult : 1) * DT;
      const k = Math.min(1, dist / step);
      mx = (dx / dist) * k;
      my = (dy / dist) * k;
      aim = Math.atan2(dy, dx);
    }
  }
  const fire = !!b.shoot && within === TURN.fireAtTick;
  if (b.shoot) aim = Math.atan2(b.shoot[1] - s.y, b.shoot[0] - s.x);
  // A roll needs a direction, so only beats with a destination can roll.
  const roll = b.roll && within === 0 && !!b.to && (mx !== 0 || my !== 0);
  return { seq: t, mx, my, aim, fire, sprint, roll };
}

export interface PlannedShot {
  beat: number;
  x: number;
  y: number;
  aim: number;
}

export interface PlanPreview {
  /** Position after every tick of the shooting stage. */
  path: Array<{ x: number; y: number; rolling: boolean }>;
  /** Position at the start of each beat, and at the end. */
  beatStarts: Array<{ x: number; y: number }>;
  shots: PlannedShot[];
}

/** Runs a plan through the real movement code. Used for the preview. */
export function simulatePlan(
  start: { x: number; y: number }, plan: Plan, mods: MoveMods, walls: readonly Rect[] = WALLS,
): PlanPreview {
  const s: MoveState = { x: start.x, y: start.y, rollTicks: 0, rollCd: 0, rollDx: 0, rollDy: 0 };
  const path: PlanPreview['path'] = [];
  const beatStarts: PlanPreview['beatStarts'] = [];
  const shots: PlannedShot[] = [];
  let aim = 0;
  for (let t = 0; t < TURN.beats * TURN.beatTicks; t++) {
    if (t % TURN.beatTicks === 0) beatStarts.push({ x: s.x, y: s.y });
    const inp = planInput(plan, t, s, mods, aim);
    aim = inp.aim;
    stepMove(s, inp, mods, walls);
    // Same firing rule as the server: no shot while rolling or sprinting.
    if (inp.fire && s.rollTicks === 0 && !isSprinting(inp)) {
      shots.push({ beat: Math.floor(t / TURN.beatTicks), x: s.x, y: s.y, aim: inp.aim });
    }
    path.push({ x: s.x, y: s.y, rolling: s.rollTicks > 0 });
  }
  beatStarts.push({ x: s.x, y: s.y });
  return { path, beatStarts, shots };
}

export interface BudgetedPlan {
  /** The plan that will actually run: what the player can't pay for is removed. */
  plan: Plan;
  /** AP (tenths) it costs. */
  cost: number;
  /** Actions removed because the AP ran out. */
  dropped: number;
}

/**
 * Prices a plan against a player's AP and ammo, beat by beat in order: a move
 * costs ACTION_COST.move, a shot ACTION_COST.shot. Whatever can't be paid for is
 * removed (a dropped move takes its roll with it). Shots beyond the ammo stay in
 * the plan (they still slow you down) but cost nothing, because they won't fire.
 * The server charges `cost` when shooting starts; the planner previews the same
 * result, so the preview matches what happens.
 */
export function budgetPlan(plan: Plan, apLeft: number, ammo: number): BudgetedPlan {
  let left = apLeft;
  let bullets = ammo;
  let cost = 0;
  let dropped = 0;
  const out = plan.map((b): Beat => {
    const beat: Beat = { to: b.to, shoot: b.shoot, roll: b.roll };
    if (beat.to) {
      if (left >= ACTION_COST.move) {
        left -= ACTION_COST.move;
        cost += ACTION_COST.move;
      } else {
        beat.to = null;
        beat.roll = false;
        dropped++;
      }
    }
    if (beat.shoot && bullets > 0) {
      if (left >= ACTION_COST.shot) {
        left -= ACTION_COST.shot;
        cost += ACTION_COST.shot;
        bullets--;
      } else {
        beat.shoot = null;
        dropped++;
      }
    }
    return beat;
  });
  return { plan: out, cost, dropped };
}

/** Furthest a player can get in one beat, for the reach circle in the planner. */
export function beatReach(mods: MoveMods, shooting: boolean, rolling: boolean): number {
  const walk = PLAYER.speed * mods.speedMult * (shooting ? 1 : PLAYER.sprintMult) * DT;
  if (rolling && mods.canRoll) {
    return PLAYER.rollSpeed * PLAYER.rollTicks * DT + walk * (TURN.beatTicks - PLAYER.rollTicks);
  }
  return walk * TURN.beatTicks;
}

export const BULLET_RANGE = BULLET.speed * BULLET.lifeTicks * DT;

/** Keeps a point inside the arena. */
export function clampPoint(x: number, y: number): Point {
  return [Math.max(0, Math.min(ARENA.w, x)), Math.max(0, Math.min(ARENA.h, y))];
}
