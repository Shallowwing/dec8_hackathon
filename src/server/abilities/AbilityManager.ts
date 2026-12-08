// Blessings and curses: who may cast what on whom, per-turn limits, and effects.
// The caller handles paying from the pool; this module decides if a cast is
// allowed and applies it. Every effect lasts until the end of the turn's
// shooting stage.
import { ABILITIES, DOUBLE_SHOT_CHARGES, DRAIN_AMOUNT, SHIELD_CHARGES, type AbilityId } from '../../shared/catalog';
import { POOL_RULES, ap } from '../../shared/constants';
import type { PlayerState } from '../game/types';

export type CastCheck = { ok: true } | { ok: false; reason: string };

export class AbilityManager {
  /** team → ability → first turn it can be cast again. */
  private readyTurn = new Map<number, Map<AbilityId, number>>();
  /** team → casts made this turn. */
  private casts = new Map<number, number>();

  /**
   * @param available pool AP that can be spent, or undefined to skip the
   *   balance check (when the AP is already reserved by a vote).
   */
  validate(
    caster: PlayerState, target: PlayerState | undefined, id: AbilityId, turn: number, available?: number,
  ): CastCheck {
    const def = ABILITIES[id];
    if (!def) return { ok: false, reason: 'unknown_ability' };
    if (!caster.inRound) return { ok: false, reason: 'not_in_round' };
    if (caster.alive) return { ok: false, reason: 'only_eliminated_players_can_cast' };
    if (!target || !target.inRound || !target.alive) return { ok: false, reason: 'invalid_target' };
    if (def.kind === 'blessing' && target.team !== caster.team) return { ok: false, reason: 'blessings_target_allies' };
    if (def.kind === 'curse' && target.team === caster.team) return { ok: false, reason: 'curses_target_enemies' };
    if ((this.casts.get(caster.team) ?? 0) >= POOL_RULES.castsPerTurn) return { ok: false, reason: 'team_cast_limit' };
    if (turn < (this.readyTurn.get(caster.team)?.get(id) ?? 0)) return { ok: false, reason: 'ability_cooldown' };
    if (def.kind === 'blessing') {
      if (hasKind(target, 'blessing')) return { ok: false, reason: 'target_already_blessed' };
    } else {
      if (hasKind(target, 'curse')) return { ok: false, reason: 'target_already_cursed' };
      if (turn <= target.curseImmuneTurn) return { ok: false, reason: 'target_curse_immune' };
    }
    if (available !== undefined && available < ap(def.cost)) return { ok: false, reason: 'insufficient_pool' };
    return { ok: true };
  }

  /** Applies the effect. Returns AP drained (AP Drain only), else 0. */
  apply(target: PlayerState, id: AbilityId, casterId: string, turn: number): number {
    if (id === 'drain') {
      const amount = Math.min(target.ap, ap(DRAIN_AMOUNT));
      target.ap -= amount;
      target.curseImmuneTurn = turn + 1;
      return amount;
    }
    const charges = id === 'doubleShot' ? DOUBLE_SHOT_CHARGES : id === 'shield' ? SHIELD_CHARGES : undefined;
    target.effects[id] = { by: casterId, ...(charges !== undefined ? { charges } : {}) };
    return 0;
  }

  markUsed(team: number, id: AbilityId, turn: number): void {
    this.casts.set(team, (this.casts.get(team) ?? 0) + 1);
    let m = this.readyTurn.get(team);
    if (!m) this.readyTurn.set(team, (m = new Map()));
    m.set(id, turn + ABILITIES[id].cooldownTurns);
  }

  /** End of a turn: effects end, cursed players are immune next turn, cast counts reset. */
  endTurn(players: Iterable<PlayerState>, turn: number): void {
    for (const p of players) {
      if (hasKind(p, 'curse')) p.curseImmuneTurn = turn + 1;
      p.effects = {};
    }
    this.casts.clear();
  }

  cooldowns(team: number, turn: number): { castsLeft: number; abilities: Partial<Record<AbilityId, number>> } {
    const abilities: Partial<Record<AbilityId, number>> = {};
    for (const [id, t] of this.readyTurn.get(team) ?? []) if (t > turn) abilities[id] = t - turn;
    return { castsLeft: Math.max(0, POOL_RULES.castsPerTurn - (this.casts.get(team) ?? 0)), abilities };
  }

  reset(): void {
    this.readyTurn.clear();
    this.casts.clear();
  }
}

export function hasEffect(p: PlayerState, id: AbilityId): boolean {
  const e = p.effects[id];
  return !!e && (e.charges === undefined || e.charges > 0);
}

function hasKind(p: PlayerState, kind: 'blessing' | 'curse'): boolean {
  return (Object.keys(p.effects) as AbilityId[]).some((id) => ABILITIES[id].kind === kind && hasEffect(p, id));
}
