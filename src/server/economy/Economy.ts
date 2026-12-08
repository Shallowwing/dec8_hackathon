// The AP economy. Personal AP for living players, team pools for dead ones,
// and duplicate-request protection for every purchase.
import { DEAD_REWARD_MULT, LIVING_AP_CAP, REWARD_AP, ap } from '../../shared/constants';
import type { Difficulty } from '../../shared/protocol';
import { TeamPool } from '../dead/TeamPool';
import type { PlayerState } from '../game/types';

export function rewardFor(difficulty: Difficulty, alive: boolean): number {
  const base = ap(REWARD_AP[difficulty]);
  return alive ? base : Math.floor(base * DEAD_REWARD_MULT);
}

export class Economy {
  private pools = new Map<number, TeamPool>();
  private claimed = new Set<string>();

  pool(team: number): TeamPool {
    let p = this.pools.get(team);
    if (!p) this.pools.set(team, (p = new TeamPool(team)));
    return p;
  }

  /**
   * Each purchase carries a client-made request id. Returns false if this
   * player already sent this id, so a double click or a replayed message
   * can't buy twice.
   */
  claimRequest(playerId: string, reqId: string): boolean {
    const key = `${playerId}\u0000${reqId}`;
    if (this.claimed.has(key)) return false;
    this.claimed.add(key);
    return true;
  }

  /** Adds AP up to the living cap. Returns how much was actually added. */
  creditLiving(p: PlayerState, amount: number): number {
    const before = p.ap;
    p.ap = Math.min(LIVING_AP_CAP, p.ap + amount);
    return p.ap - before;
  }

  debitLiving(p: PlayerState, amount: number): boolean {
    if (!Number.isInteger(amount) || amount <= 0) throw new Error(`invalid AP amount ${amount}`);
    if (p.ap < amount) return false;
    p.ap -= amount;
    return true;
  }

  reset(): void {
    this.pools.clear();
    this.claimed.clear();
  }
}
