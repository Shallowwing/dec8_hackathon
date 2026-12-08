import type { AbilityId } from '../../shared/catalog';
import { PLAYER } from '../../shared/constants';
import type { MoveState } from '../../shared/movement';
import { emptyPlan, type Plan } from '../../shared/plan';
import type { Difficulty } from '../../shared/protocol';

/** An active blessing or curse. Every effect ends when the turn's shooting stage ends. */
export interface Effect {
  by: string;
  /** Double Shot: shots left. Shield: bullets left to block. */
  charges?: number;
}

export interface PlayerStats {
  kills: number;
  correct: number;
  wrong: number;
  /** AP earned while alive (tenths). */
  apEarned: number;
  /** AP put into the team pool while dead, plus death transfer (tenths). */
  contributed: number;
  damage: number;
}

export interface PlayerState extends MoveState {
  id: string;
  name: string;
  team: number;
  connected: boolean;
  /** Took part in the current round (false for people who joined mid-round). */
  inRound: boolean;
  alive: boolean;
  hp: number;
  ammo: number;
  /** Personal AP in tenths. Only meaningful while alive. */
  ap: number;
  aim: number;
  fireCd: number;
  plan: Plan;
  ready: boolean;
  difficulty: Difficulty;
  /** Tick when the next question may be issued (answer stage). */
  nextQuestionTick: number;
  /** AP earned in this turn's answer stage (tenths), for the HUD. */
  turnEarned: number;
  effects: Partial<Record<AbilityId, Effect>>;
  /** Can't be cursed while the current turn is <= this (set after a curse). */
  curseImmuneTurn: number;
  stats: PlayerStats;
}

export const emptyStats = (): PlayerStats => ({ kills: 0, correct: 0, wrong: 0, apEarned: 0, contributed: 0, damage: 0 });

export function createPlayer(id: string, name: string, team: number): PlayerState {
  return {
    id, name, team,
    connected: true, inRound: false, alive: false,
    hp: PLAYER.maxHp, ammo: PLAYER.startAmmo, ap: 0, aim: 0, fireCd: 0,
    x: 0, y: 0, rollTicks: 0, rollCd: 0, rollDx: 0, rollDy: 0,
    plan: emptyPlan(), ready: false, difficulty: 2, nextQuestionTick: 0, turnEarned: 0,
    effects: {}, curseImmuneTurn: 0,
    stats: emptyStats(),
  };
}

export function resetForRound(p: PlayerState, spawn: { x: number; y: number }): void {
  p.inRound = true;
  p.alive = true;
  p.hp = PLAYER.maxHp;
  p.ammo = PLAYER.startAmmo;
  p.ap = 0;
  p.aim = spawn.x > 800 ? Math.PI : 0;
  p.fireCd = 0;
  p.x = spawn.x;
  p.y = spawn.y;
  p.rollTicks = 0;
  p.rollCd = 0;
  p.plan = emptyPlan();
  p.ready = false;
  p.nextQuestionTick = 0;
  p.turnEarned = 0;
  p.effects = {};
  p.curseImmuneTurn = 0;
  p.stats = emptyStats();
}
