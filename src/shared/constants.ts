// Every gameplay number lives here or in catalog.ts. Change balance here, nowhere else.
// See docs/DESIGN.md for why each number is what it is.

/** Simulation ticks per second. All gameplay timers are counted in ticks. */
export const TICK_RATE = 30;
export const TICK_MS = 1000 / TICK_RATE;
/**
 * Server sends a snapshot every N ticks. Snapshots are most of the server's
 * traffic, and nothing moves while players answer or plan, so those stages
 * send far fewer. A stage change always sends one at once.
 */
export const SNAPSHOT_EVERY = {
  /** Shooting and the countdown: things move, so 15 per second. */
  moving: 2,
  /** Answering, planning, the end screen: only timers, Ready and plans change. 5 per second. */
  still: 6,
  /** Lobby: 1 per second. */
  lobby: 30,
} as const;
export const ms2t = (ms: number): number => Math.round(ms / TICK_MS);

/**
 * AP is stored as integers in tenths so dead-player half rewards stay exact.
 * Always convert with ap() when writing a cost, and fmtAp() when showing one.
 */
export const AP_SCALE = 10;
export const ap = (n: number): number => Math.round(n * AP_SCALE);
export const fmtAp = (units: number): string => {
  const v = units / AP_SCALE;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

export const ARENA = { w: 1600, h: 1000 } as const;

/**
 * A round is a series of turns. Each turn: answer questions (forced), plan
 * your moves, then every plan plays out at the same time.
 */
export const TURN = {
  quizMs: 20_000,
  planMs: 25_000,
  /** Steps in a plan. Each beat: move somewhere, optionally shoot, optionally roll. */
  beats: 5,
  beatTicks: 24, // 0.8 s
  /** Tick inside a beat when a planned shot fires. */
  fireAtTick: 12,
  /** Ticks after the last beat where players stand still and bullets finish flying. */
  tailTicks: 15,
  /** 0 = no limit: the round only ends when one team is left. */
  defaultTurns: 0,
  minTurns: 3,
  maxTurns: 30,
} as const;
export const EXEC_TICKS = TURN.beats * TURN.beatTicks + TURN.tailTicks;

export const PLAYER = {
  radius: 28,
  /** One hit kills. */
  maxHp: 1,
  speed: 210, // px per second
  /** Beats without a shot move this much faster. Shooting slows you down. */
  sprintMult: 1.45,
  hasteMult: 1.25,
  rollSpeed: 540,
  rollTicks: 9, // ~300 ms at the start of a beat; invulnerable to bullets while rolling
  /** Longer than a beat, so you can't roll in two beats in a row. */
  rollCooldownTicks: 40,
  startAmmo: 3,
  maxAmmo: 10,
  fireCooldownTicks: 8,
} as const;

export const BULLET = {
  speed: 860,
  radius: 4,
  damage: 1,
  lifeTicks: 45,
  homingTurnRate: 4.0, // radians per second
  homingRange: 420,
  doubleShotSpread: 0.07, // radians each side
} as const;

export const QUESTIONS = {
  timeLimitMs: 15_000,
  /** A wrong answer costs this much of the answer stage. */
  wrongLockoutMs: 3_000,
  /** Pause after a right answer so the result can be read. */
  nextDelayMs: 700,
  /** Answers faster than this count as wrong (stops scripted answering). */
  minAnswerMs: 400,
  /** A player is not shown any of their last N questions again. */
  recentMemory: 10,
} as const;

/** AP for a correct answer by difficulty, for a living player. */
export const REWARD_AP: Record<1 | 2 | 3, number> = { 1: 2, 2: 3, 3: 4 };
/** Dead players earn exactly this fraction (into the team pool). */
export const DEAD_REWARD_MULT = 0.5;
/** Living players cannot hold more than this (stops hoarding). */
export const LIVING_AP_CAP = ap(20);
/**
 * What planned actions cost, charged when the shooting stage starts (see
 * budgetPlan in plan.ts). Moving costs per beat with a destination (a roll is
 * part of that move); a shot costs per bullet actually fired, so a shot with no
 * ammo left is free. Staying still is free.
 */
export const ACTION_COST = { move: ap(1), shot: ap(3) } as const;
/** A team's dead pool cannot hold more than this. */
export const POOL_CAP = ap(40);
/** Share of a player's unspent AP that moves to the team pool when they die. */
export const DEATH_TRANSFER = 0.5;
/** AP the killer gets for an elimination. */
export const KILL_AP = ap(2);

/**
 * Leaderboard score. A player's score = 200 per elimination + 10 per correct
 * answer (alive or dead). A team's score is the sum of its players'. When only
 * one team is left standing, the team with the higher score wins.
 */
export const SCORE = {
  elimination: 200,
  correctAnswer: 10,
} as const;

export const ROUND = {
  countdownMs: 3_000,
  endScreenMs: 8_000,
  minTeams: 2,
  maxTeams: 4,
} as const;

export const POOL_RULES = {
  /** Most blessings + curses one team can cast per turn. */
  castsPerTurn: 2,
  voteDurationMs: 10_000,
  /** Votes are only needed when at least this many teammates are dead. */
  voteMinDead: 2,
} as const;

export const FOG_RADIUS = 220;

export interface TeamDef {
  id: number;
  name: string;
  color: string;
}

// Palette: #E65747 red, #90DCCA teal, #F5C46B gold, #FAEB95 pale yellow.
export const TEAMS: readonly TeamDef[] = [
  { id: 0, name: 'Red', color: '#E65747' },
  { id: 1, name: 'Teal', color: '#90DCCA' },
  { id: 2, name: 'Gold', color: '#F5C46B' },
  { id: 3, name: 'Lemon', color: '#FAEB95' },
];

/**
 * Any team's name and colour. Teams mode uses the four above. Solo mode gives
 * every student a team of their own, so beyond four the colours are spread
 * around the colour wheel (golden-angle steps keep neighbours distinct).
 */
export function teamDef(i: number): TeamDef {
  return TEAMS[i] ?? { id: i, name: `Team ${i + 1}`, color: `hsl(${Math.round((i * 137.508) % 360)} 62% 58%)` };
}

/** Most students in one game. */
export const MAX_PLAYERS = 30;
