// Team votes for expensive abilities. The proposer's AP is reserved in the
// pool while the vote is open, so nobody else can spend it in the meantime.
import type { AbilityId } from '../../shared/catalog';

export interface PendingVote {
  id: string;
  team: number;
  ability: AbilityId;
  targetId: string;
  proposerId: string;
  eligible: Set<string>;
  yes: Set<string>;
  no: Set<string>;
  token: string;
  expiresTick: number;
}

export interface VoteResult {
  vote: PendingVote;
  passed: boolean;
  reason: 'majority' | 'rejected' | 'timeout';
}

export class VoteManager {
  private byTeam = new Map<number, PendingVote>();
  private nextId = 1;

  get(team: number): PendingVote | undefined {
    return this.byTeam.get(team);
  }

  open(v: Omit<PendingVote, 'id' | 'yes' | 'no'>): PendingVote | null {
    if (this.byTeam.has(v.team)) return null;
    const vote: PendingVote = { ...v, id: `v${this.nextId++}`, yes: new Set([v.proposerId]), no: new Set() };
    this.byTeam.set(v.team, vote);
    return vote;
  }

  /** Returns the result if this vote decided it, null if still open, 'invalid' if not allowed. */
  cast(playerId: string, team: number, voteId: string, yes: boolean): VoteResult | null | 'invalid' {
    const v = this.byTeam.get(team);
    if (!v || v.id !== voteId || !v.eligible.has(playerId)) return 'invalid';
    if (v.yes.has(playerId) || v.no.has(playerId)) return 'invalid';
    (yes ? v.yes : v.no).add(playerId);
    return this.settle(v);
  }

  tick(tick: number): VoteResult[] {
    const out: VoteResult[] = [];
    for (const v of this.byTeam.values()) {
      if (tick >= v.expiresTick) {
        this.byTeam.delete(v.team);
        out.push({ vote: v, passed: false, reason: 'timeout' });
      }
    }
    return out;
  }

  /** A voter left: they no longer count toward the majority. */
  removeVoter(playerId: string): VoteResult[] {
    const out: VoteResult[] = [];
    for (const v of [...this.byTeam.values()]) {
      if (!v.eligible.delete(playerId)) continue;
      v.yes.delete(playerId);
      v.no.delete(playerId);
      const r = v.eligible.size === 0 ? this.close(v, false, 'rejected') : this.settle(v);
      if (r) out.push(r);
    }
    return out;
  }

  /** Ends every open vote (round over). Caller releases the reservations. */
  clear(): PendingVote[] {
    const all = [...this.byTeam.values()];
    this.byTeam.clear();
    return all;
  }

  private settle(v: PendingVote): VoteResult | null {
    const n = v.eligible.size;
    if (v.yes.size * 2 > n) return this.close(v, true, 'majority');
    if (v.no.size * 2 >= n) return this.close(v, false, 'rejected');
    return null;
  }

  private close(v: PendingVote, passed: boolean, reason: VoteResult['reason']): VoteResult {
    this.byTeam.delete(v.team);
    return { vote: v, passed, reason };
  }
}
