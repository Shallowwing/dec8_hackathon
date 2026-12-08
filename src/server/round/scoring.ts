import { SCORE } from '../../shared/constants';
import type { TeamView } from '../../shared/protocol';
import type { PlayerState } from '../game/types';

/** A player's leaderboard score: 200 per elimination, 10 per correct answer. */
export function playerScore(p: PlayerState): number {
  return p.stats.kills * SCORE.elimination + p.stats.correct * SCORE.correctAnswer;
}

/** Team score = the sum of its players' scores. Only players in the round count. */
export function teamScores(players: Iterable<PlayerState>, teamCount: number): TeamView[] {
  const teams: TeamView[] = Array.from({ length: teamCount }, (_, id) => ({
    id, alive: 0, members: 0, eliminations: 0, academic: 0, total: 0,
  }));
  for (const p of players) {
    if (!p.inRound || p.team >= teamCount) continue;
    const t = teams[p.team];
    t.members++;
    if (p.alive) t.alive++;
    t.eliminations += p.stats.kills;
    t.academic += p.stats.correct * SCORE.correctAnswer;
    t.total += playerScore(p);
  }
  return teams;
}
