import { ROUND } from '../../shared/constants';
import type { PlayerState } from '../game/types';

/** The team with the fewest players (lowest id on ties). */
export function pickTeam(players: Iterable<PlayerState>, teamCount: number): number {
  const counts = new Array(teamCount).fill(0);
  for (const p of players) if (p.team < teamCount) counts[p.team]++;
  let best = 0;
  for (let t = 1; t < teamCount; t++) if (counts[t] < counts[best]) best = t;
  return best;
}

/** After the team count shrinks, move players from removed teams to the smallest teams. */
export function rebalance(players: PlayerState[], teamCount: number): void {
  for (const p of players) {
    if (p.team >= teamCount) {
      p.team = -1;
      p.team = pickTeam(players.filter((o) => o.team >= 0), teamCount);
    }
  }
}

export function canStart(players: Iterable<PlayerState>, teamCount: number): { ok: true } | { ok: false; reason: string } {
  const filled = new Set<number>();
  for (const p of players) if (p.connected && p.team < teamCount) filled.add(p.team);
  if (filled.size < ROUND.minTeams) return { ok: false, reason: 'need_players_on_two_teams' };
  return { ok: true };
}
