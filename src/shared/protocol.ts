// Every message between client and server. The server validates every
// ClientMsg in src/server/net/validate.ts before it reaches game code.
import type { AbilityId, ShopItemId } from './catalog';
import type { Plan } from './plan';

export type Phase = 'lobby' | 'countdown' | 'live' | 'ended';
/** The three stages of every turn while the round is live. */
export type Stage = 'quiz' | 'plan' | 'exec';
export type Difficulty = 1 | 2 | 3;

export type ClientMsg =
  | { t: 'join'; name: string }
  | { t: 'team'; team: number }
  | { t: 'settings'; maxTurns?: number; teamCount?: number }
  | { t: 'start' }
  | { t: 'difficulty'; difficulty: Difficulty }
  | { t: 'q_ans'; issueId: string; choice?: number; text?: string }
  | { t: 'plan'; plan: Plan }
  | { t: 'ready'; ready: boolean }
  | { t: 'buy'; reqId: string; item: ShopItemId; target?: string }
  | { t: 'cast'; reqId: string; ability: AbilityId; target: string }
  | { t: 'vote'; voteId: string; yes: boolean }
  | { t: 'ping'; ts: number };

export interface BankInfo {
  count: number;
  subjects: string[];
  curriculum: string | null;
}

export interface LobbyMsg {
  t: 'lobby';
  phase: Phase;
  hostId: string | null;
  players: Array<{ id: string; name: string; team: number; inRound: boolean }>;
  settings: { maxTurns: number; teamCount: number };
  bank: BankInfo;
}

/** What everyone can see about a player. */
export interface PubPlayer {
  id: string;
  name: string;
  team: number;
  alive: boolean;
  x: number;
  y: number;
  aim: number;
  hp: number;
  rolling: boolean;
  fx: AbilityId[];
  /** Locked in their plan this turn. */
  ready: boolean;
  /** Leaderboard score. */
  score: number;
}

/** What only you can see about yourself. */
export interface YouView {
  id: string;
  team: number;
  inRound: boolean;
  alive: boolean;
  hp: number;
  ammo: number;
  ap: number;
  score: number;
  x: number;
  y: number;
  fx: AbilityId[];
  doubleShotCharges: number;
  shieldCharges: number;
  difficulty: Difficulty;
  ready: boolean;
  /** AP earned in this turn's answer stage. */
  turnEarned: number;
}

export interface VoteView {
  id: string;
  ability: AbilityId;
  targetId: string;
  proposerId: string;
  yes: number;
  no: number;
  eligible: number;
  ticksLeft: number;
  youVoted: boolean;
}

/** Only sent to eliminated players: their team's shared pool. */
export interface PoolView {
  balance: number;
  available: number;
  contributions: Array<{ id: string; amount: number }>;
  /** Turns until each ability can be cast again. */
  cooldowns: Partial<Record<AbilityId, number>>;
  castsLeft: number;
  vote: VoteView | null;
  deadCount: number;
}

export interface TeamView {
  id: number;
  alive: number;
  members: number;
  eliminations: number;
  /** Score from correct answers. */
  academic: number;
  total: number;
}

export type BulletView = [id: number, x: number, y: number, vx: number, vy: number, team: number, homing: 0 | 1];

export interface SnapMsg {
  t: 'snap';
  tick: number;
  phase: Phase;
  stage: Stage | null;
  turn: number;
  maxTurns: number;
  /** Ticks left in the countdown, the current stage, or the end screen. */
  ticksLeft: number;
  /** During the shooting stage: ticks since it started. */
  execTick: number;
  players: PubPlayer[];
  bullets: BulletView[];
  teams: TeamView[];
  you: YouView | null;
  pool: PoolView | null;
  /** Living teammates' plans, during the planning stage. Enemy plans are never sent. */
  allyPlans: Array<{ id: string; plan: Plan }>;
}

export type GameEvent =
  | { k: 'hit'; target: string; by: string; dmg: number; x: number; y: number }
  | { k: 'blocked'; target: string; x: number; y: number }
  | { k: 'dodge'; target: string; x: number; y: number }
  | { k: 'elim'; victim: string; killer: string | null }
  | { k: 'ability'; ability: AbilityId; by: string; target: string; team: number }
  | { k: 'drain'; target: string; amount: number }
  | { k: 'stage'; stage: Stage; turn: number }
  | { k: 'vote_open'; team: number; voteId: string; ability: AbilityId; target: string; by: string }
  | { k: 'vote_closed'; team: number; voteId: string; passed: boolean; reason?: string };

export interface IssuedQuestionView {
  issueId: string;
  type: 'mcq' | 'short';
  prompt: string;
  choices?: string[];
  subject: string;
  topic: string;
  difficulty: Difficulty;
  source: string;
  expiresInMs: number;
  reward: number;
}

export interface EndMsg {
  t: 'end';
  winner: number | null;
  /** elimination: one team left (the higher score still wins). time: the turn limit ran out. */
  reason: 'elimination' | 'time' | 'draw';
  teams: TeamView[];
  players: Array<{
    id: string; name: string; team: number; alive: boolean; score: number;
    kills: number; correct: number; wrong: number; apEarned: number; contributed: number;
  }>;
}

export type ServerMsg =
  | { t: 'welcome'; id: string; tickRate: number }
  | LobbyMsg
  | SnapMsg
  | { t: 'ev'; list: GameEvent[] }
  | { t: 'q'; q: IssuedQuestionView }
  | {
      t: 'q_result'; issueId: string; correct: boolean; reward: number; toPool: boolean;
      correctText: string; explanation?: string; lockoutMs: number; expired: boolean;
    }
  /** The answer stage ended with this question still open: no penalty. */
  | { t: 'q_cancel'; issueId: string }
  | { t: 'denied'; action: string; reason: string; retryInMs?: number }
  | { t: 'ok'; action: string; detail?: string }
  | EndMsg
  | { t: 'pong'; ts: number };
