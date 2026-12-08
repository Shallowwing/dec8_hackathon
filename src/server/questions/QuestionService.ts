// Hands out questions and checks answers. Answers never leave the server
// until the player has answered. Each issued question can be answered once.
import { randomUUID } from 'node:crypto';
import { QUESTIONS } from '../../shared/constants';
import type { Difficulty } from '../../shared/protocol';
import type { Question } from './types';
import { checkShortAnswer, correctAnswerText } from './verify';

interface Active {
  issueId: string;
  q: Question;
  issuedAt: number;
  /** order[i] = index in q.choices shown at position i. */
  order: number[];
}

export interface IssuedQuestion {
  issueId: string;
  type: Question['type'];
  prompt: string;
  choices?: string[];
  subject: string;
  topic: string;
  difficulty: Difficulty;
  source: string;
  expiresInMs: number;
}

export type RequestResult =
  | { ok: true; issued: IssuedQuestion }
  | { ok: false; reason: 'locked_out' | 'question_active' | 'no_questions'; retryInMs?: number };

export type AnswerInput = { choice?: number; text?: string };

export type AnswerResult =
  | { ok: false; reason: 'no_active_question' | 'stale_question' }
  | {
      ok: true;
      correct: boolean;
      expired: boolean;
      tooFast: boolean;
      difficulty: Difficulty;
      questionId: string;
      correctText: string;
      explanation?: string;
      lockoutMs: number;
    };

export interface ExpiredQuestion {
  playerId: string;
  issueId: string;
  correctText: string;
  explanation?: string;
}

export class QuestionService {
  private active = new Map<string, Active>();
  private seen = new Map<string, Set<string>>();
  private recent = new Map<string, string[]>();
  private lockedUntil = new Map<string, number>();

  constructor(
    private readonly eligible: () => readonly Question[],
    private readonly now: () => number = Date.now,
    private readonly rng: () => number = Math.random,
  ) {}

  hasActive(playerId: string): boolean {
    return this.active.has(playerId);
  }

  request(playerId: string, difficulty: Difficulty = 2): RequestResult {
    const now = this.now();
    const lock = this.lockedUntil.get(playerId) ?? 0;
    if (now < lock) return { ok: false, reason: 'locked_out', retryInMs: lock - now };
    if (this.active.has(playerId)) return { ok: false, reason: 'question_active' };

    const q = this.pick(playerId, difficulty);
    if (!q) return { ok: false, reason: 'no_questions' };

    const order = q.type === 'mcq' ? this.shuffle(q.choices!.map((_, i) => i)) : [];
    const a: Active = { issueId: randomUUID(), q, issuedAt: now, order };
    this.active.set(playerId, a);
    this.markSeen(playerId, q.id);
    return {
      ok: true,
      issued: {
        issueId: a.issueId,
        type: q.type,
        prompt: q.prompt,
        ...(q.type === 'mcq' ? { choices: order.map((i) => q.choices![i]) } : {}),
        subject: q.subject,
        topic: q.topic,
        difficulty: q.difficulty,
        source: q.source.name,
        expiresInMs: QUESTIONS.timeLimitMs,
      },
    };
  }

  answer(playerId: string, issueId: string, input: AnswerInput): AnswerResult {
    const a = this.active.get(playerId);
    if (!a) return { ok: false, reason: 'no_active_question' };
    if (a.issueId !== issueId) return { ok: false, reason: 'stale_question' };
    // Consume first: a second answer to the same question can never be rewarded.
    this.active.delete(playerId);

    const now = this.now();
    const elapsed = now - a.issuedAt;
    const expired = elapsed > QUESTIONS.timeLimitMs;
    const tooFast = elapsed < QUESTIONS.minAnswerMs;
    const correct = !expired && !tooFast && this.check(a, input);
    const lockoutMs = correct ? 0 : QUESTIONS.wrongLockoutMs;
    if (lockoutMs) this.lockedUntil.set(playerId, now + lockoutMs);
    return {
      ok: true,
      correct,
      expired,
      tooFast,
      difficulty: a.q.difficulty,
      questionId: a.q.id,
      correctText: correctAnswerText(a.q),
      explanation: a.q.explanation,
      lockoutMs,
    };
  }

  /** Resolves questions past their time limit as wrong. Call regularly. */
  sweepExpired(): ExpiredQuestion[] {
    const now = this.now();
    const out: ExpiredQuestion[] = [];
    for (const [playerId, a] of this.active) {
      if (now - a.issuedAt > QUESTIONS.timeLimitMs) {
        this.active.delete(playerId);
        this.lockedUntil.set(playerId, now + QUESTIONS.wrongLockoutMs);
        out.push({ playerId, issueId: a.issueId, correctText: correctAnswerText(a.q), explanation: a.q.explanation });
      }
    }
    return out;
  }

  /**
   * End of an answer stage: drop open questions without counting them wrong,
   * and clear lockouts. Returns what was dropped so players can be told.
   */
  cancelAll(): Array<{ playerId: string; issueId: string }> {
    const out = [...this.active].map(([playerId, a]) => ({ playerId, issueId: a.issueId }));
    this.active.clear();
    this.lockedUntil.clear();
    return out;
  }

  /** New round: drop open questions and lockouts. Seen-history is kept so players don't get repeats. */
  resetRound(): void {
    this.active.clear();
    this.lockedUntil.clear();
  }

  forget(playerId: string): void {
    this.active.delete(playerId);
    this.seen.delete(playerId);
    this.recent.delete(playerId);
    this.lockedUntil.delete(playerId);
  }

  private check(a: Active, input: AnswerInput): boolean {
    if (a.q.type === 'mcq') {
      const c = input.choice;
      return Number.isInteger(c) && c! >= 0 && c! < a.order.length && a.order[c!] === a.q.answerIndex;
    }
    return typeof input.text === 'string' && checkShortAnswer(a.q, input.text);
  }

  private pick(playerId: string, difficulty: Difficulty): Question | null {
    const pool = this.eligible();
    if (pool.length === 0) return null;
    // Asked difficulty first, then the nearest others.
    const order = ([1, 2, 3] as Difficulty[]).sort((a, b) => Math.abs(a - difficulty) - Math.abs(b - difficulty) || a - b);
    const seen = this.seen.get(playerId) ?? new Set<string>();

    const fresh = (d: Difficulty) => pool.filter((q) => q.difficulty === d && !seen.has(q.id));
    for (const d of order) {
      const c = fresh(d);
      if (c.length) return c[Math.floor(this.rng() * c.length)];
    }
    // Everything has been seen: start over, but still avoid the most recent ones.
    const recent = new Set(this.recent.get(playerId) ?? []);
    seen.clear();
    for (const id of recent) seen.add(id);
    for (const d of order) {
      const c = fresh(d);
      if (c.length) return c[Math.floor(this.rng() * c.length)];
    }
    // Bank smaller than the recent window: anything except the very last one.
    const last = this.recent.get(playerId)?.at(-1);
    const c = pool.filter((q) => q.id !== last);
    const list = c.length ? c : pool;
    return list[Math.floor(this.rng() * list.length)];
  }

  private markSeen(playerId: string, qid: string): void {
    let s = this.seen.get(playerId);
    if (!s) this.seen.set(playerId, (s = new Set()));
    s.add(qid);
    const r = this.recent.get(playerId) ?? [];
    r.push(qid);
    if (r.length > QUESTIONS.recentMemory) r.shift();
    this.recent.set(playerId, r);
  }

  private shuffle<T>(a: T[]): T[] {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}
