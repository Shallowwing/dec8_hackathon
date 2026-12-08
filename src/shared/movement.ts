// Movement is shared so the client can predict its own player with the exact
// rules the server uses. Never put movement rules anywhere else.
import { PLAYER, TICK_RATE } from './constants';
import { WALLS, type Rect } from './map';
import { moveCircle } from './physics';

export const DT = 1 / TICK_RATE;

export interface MoveState {
  x: number;
  y: number;
  rollTicks: number;
  rollCd: number;
  rollDx: number;
  rollDy: number;
}

/** One tick of player input. The client sends one per tick. */
export interface InputCmd {
  seq: number;
  mx: number;
  my: number;
  aim: number;
  fire: boolean;
  sprint: boolean;
  roll: boolean;
}

export interface MoveMods {
  canRoll: boolean;
  speedMult: number;
}

export const isRolling = (s: MoveState): boolean => s.rollTicks > 0;

/** True when this input would sprint (moving with sprint held). Sprinting blocks firing. */
export function isSprinting(inp: InputCmd): boolean {
  return inp.sprint && Math.hypot(inp.mx, inp.my) > 0.01;
}

export function stepMove(s: MoveState, inp: InputCmd, mods: MoveMods, walls: readonly Rect[] = WALLS): void {
  if (s.rollCd > 0) s.rollCd--;
  let dx = 0;
  let dy = 0;
  let mx = inp.mx;
  let my = inp.my;
  const len = Math.hypot(mx, my);
  if (len > 1) {
    mx /= len;
    my /= len;
  }

  if (s.rollTicks > 0) {
    dx = s.rollDx * PLAYER.rollSpeed * DT;
    dy = s.rollDy * PLAYER.rollSpeed * DT;
    s.rollTicks--;
  } else if (inp.roll && s.rollCd === 0 && mods.canRoll) {
    let rx = Math.cos(inp.aim);
    let ry = Math.sin(inp.aim);
    if (len > 0.01) {
      const l = Math.hypot(mx, my);
      rx = mx / l;
      ry = my / l;
    }
    s.rollDx = rx;
    s.rollDy = ry;
    s.rollCd = PLAYER.rollCooldownTicks;
    s.rollTicks = PLAYER.rollTicks - 1;
    dx = rx * PLAYER.rollSpeed * DT;
    dy = ry * PLAYER.rollSpeed * DT;
  } else {
    const sp = PLAYER.speed * mods.speedMult * (isSprinting(inp) ? PLAYER.sprintMult : 1) * DT;
    dx = mx * sp;
    dy = my * sp;
  }
  if (dx !== 0 || dy !== 0) moveCircle(s, dx, dy, PLAYER.radius, walls);
}
