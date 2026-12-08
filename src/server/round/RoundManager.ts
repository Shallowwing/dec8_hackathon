// Round phases: lobby → countdown → live → ended → lobby.
// While live, every turn runs three stages: quiz → plan → exec.
import { EXEC_TICKS, ROUND, TURN, ms2t } from '../../shared/constants';
import type { Phase, Stage, TeamView } from '../../shared/protocol';

export interface Outcome {
  winner: number | null;
  reason: 'elimination' | 'time' | 'draw';
}

export const STAGE_TICKS: Record<Stage, number> = {
  quiz: ms2t(TURN.quizMs),
  plan: ms2t(TURN.planMs),
  exec: EXEC_TICKS,
};

export class RoundManager {
  phase: Phase = 'lobby';
  stage: Stage = 'quiz';
  turn = 0;
  maxTurns: number = TURN.defaultTurns;
  private phaseTick = 0;
  private stageTick = 0;

  startCountdown(tick: number, maxTurns: number): void {
    this.phase = 'countdown';
    this.phaseTick = tick;
    this.maxTurns = maxTurns;
    this.turn = 0;
  }

  /** Advances the countdown and end screen. Returns the new phase when it changes. */
  update(tick: number): Phase | null {
    if (this.phase === 'countdown' && tick - this.phaseTick >= ms2t(ROUND.countdownMs)) {
      this.phase = 'live';
      this.phaseTick = tick;
      this.turn = 1;
      this.enter('quiz', tick);
      return 'live';
    }
    if (this.phase === 'ended' && tick - this.phaseTick >= ms2t(ROUND.endScreenMs)) {
      this.phase = 'lobby';
      this.phaseTick = tick;
      return 'lobby';
    }
    return null;
  }

  enter(stage: Stage, tick: number): void {
    this.stage = stage;
    this.stageTick = tick;
  }

  /** Ticks since the current stage started. */
  stageElapsed(tick: number): number {
    return tick - this.stageTick;
  }

  stageOver(tick: number): boolean {
    return this.stageElapsed(tick) >= STAGE_TICKS[this.stage];
  }

  /** maxTurns 0 means no limit. */
  isLastTurn(): boolean {
    return this.maxTurns > 0 && this.turn >= this.maxTurns;
  }

  /** The teacher stopped the round. */
  toLobby(tick: number): void {
    this.phase = 'lobby';
    this.phaseTick = tick;
  }

  end(tick: number): void {
    this.phase = 'ended';
    this.phaseTick = tick;
  }

  ticksLeft(tick: number): number {
    if (this.phase === 'countdown') return Math.max(0, this.phaseTick + ms2t(ROUND.countdownMs) - tick);
    if (this.phase === 'live') return Math.max(0, STAGE_TICKS[this.stage] - this.stageElapsed(tick));
    if (this.phase === 'ended') return Math.max(0, this.phaseTick + ms2t(ROUND.endScreenMs) - tick);
    return 0;
  }
}

/**
 * The round ends when at most one team has anyone alive (or the optional turn
 * limit runs out). Either way the team with the higher score wins, even if
 * it is not the team left standing. Equal top scores are a draw.
 * Only teams that started the round count.
 */
export function decideOutcome(teams: TeamView[], timeUp: boolean): Outcome | null {
  const playing = teams.filter((t) => t.members > 0);
  const standing = playing.filter((t) => t.alive > 0);
  const over = standing.length <= 1 && playing.length >= 2;
  if (!over && !timeUp) return null;
  const best = Math.max(...playing.map((t) => t.total));
  const top = playing.filter((t) => t.total === best);
  if (top.length !== 1) return { winner: null, reason: 'draw' };
  return { winner: top[0].id, reason: over ? 'elimination' : 'time' };
}
