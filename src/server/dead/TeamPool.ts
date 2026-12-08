// A team's shared AP pool, owned by its eliminated players. All changes go
// through these methods and are logged, so the balance always equals
// contributions minus spending. Node runs one message at a time, so a check
// and the spend after it can't be split by another player's message;
// reservations hold AP while a vote is open.
import { POOL_CAP } from '../../shared/constants';

export interface PoolTx {
  seq: number;
  kind: 'contribute' | 'spend' | 'reserve' | 'commit' | 'release';
  playerId: string | null;
  amount: number;
  memo: string;
}

export class TeamPool {
  balance = 0;
  readonly log: PoolTx[] = [];
  private reservations = new Map<string, number>();
  private contributions = new Map<string, number>();
  private seq = 0;
  private nextToken = 1;

  constructor(readonly team: number, readonly cap: number = POOL_CAP) {}

  get reserved(): number {
    let s = 0;
    for (const v of this.reservations.values()) s += v;
    return s;
  }

  /** AP that can be spent right now (balance minus open reservations). */
  available(): number {
    return this.balance - this.reserved;
  }

  /** Adds AP up to the cap. Returns how much was actually added. */
  contribute(playerId: string, amount: number, memo = 'answer'): number {
    assertAmount(amount, true);
    const accepted = Math.max(0, Math.min(amount, this.cap - this.balance));
    if (accepted === 0) return 0;
    this.balance += accepted;
    this.contributions.set(playerId, (this.contributions.get(playerId) ?? 0) + accepted);
    this.record('contribute', playerId, accepted, memo);
    return accepted;
  }

  spend(playerId: string, amount: number, memo: string): boolean {
    assertAmount(amount);
    if (this.available() < amount) return false;
    this.balance -= amount;
    this.record('spend', playerId, amount, memo);
    return true;
  }

  /** Holds AP aside (for a vote). Returns a token, or null if not enough is available. */
  reserve(playerId: string, amount: number, memo: string): string | null {
    assertAmount(amount);
    if (this.available() < amount) return null;
    const token = `r${this.nextToken++}`;
    this.reservations.set(token, amount);
    this.record('reserve', playerId, amount, memo);
    return token;
  }

  commit(token: string, playerId: string | null, memo: string): boolean {
    const amount = this.reservations.get(token);
    if (amount === undefined) return false;
    this.reservations.delete(token);
    this.balance -= amount;
    this.record('commit', playerId, amount, memo);
    return true;
  }

  release(token: string, memo = 'released'): boolean {
    const amount = this.reservations.get(token);
    if (amount === undefined) return false;
    this.reservations.delete(token);
    this.record('release', null, amount, memo);
    return true;
  }

  contributionsList(): Array<{ id: string; amount: number }> {
    return [...this.contributions].map(([id, amount]) => ({ id, amount })).sort((a, b) => b.amount - a.amount);
  }

  totalContributed(): number {
    let s = 0;
    for (const v of this.contributions.values()) s += v;
    return s;
  }

  private record(kind: PoolTx['kind'], playerId: string | null, amount: number, memo: string): void {
    this.log.push({ seq: ++this.seq, kind, playerId, amount, memo });
  }
}

function assertAmount(n: number, allowZero = false): void {
  if (!Number.isInteger(n) || n < 0 || (!allowZero && n === 0)) throw new Error(`invalid AP amount ${n}`);
}
