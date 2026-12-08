import { ROUND, ms2t } from '../src/shared/constants';
import { emptyPlan, type Beat, type Plan } from '../src/shared/plan';
import type { ServerMsg, Stage } from '../src/shared/protocol';
import { Room } from '../src/server/game/Room';
import type { Question } from '../src/server/questions/types';

export function makeQuestion(id: string, over: Partial<Question> = {}): Question {
  return {
    id,
    type: 'mcq',
    prompt: `Question ${id}?`,
    choices: ['right', 'wrong a', 'wrong b', 'wrong c'],
    answerIndex: 0,
    subject: 'Maths',
    topic: 'Test',
    curriculum: 'Test curriculum',
    difficulty: 2,
    source: { name: 'Test bank' },
    verified: { by: 'tester', at: '2026-01-01' },
    ...over,
  };
}

export const rawQuestion = (over: Record<string, unknown> = {}) => ({
  id: 'q1',
  type: 'mcq',
  prompt: 'What is 2 + 2?',
  choices: ['4', '3', '5'],
  answerIndex: 0,
  subject: 'Maths',
  topic: 'Arithmetic',
  curriculum: 'KS3',
  difficulty: 1,
  source: { name: 'Test bank', url: 'https://example.org/q1' },
  verified: { by: 'Ms Test', at: '2026-01-01' },
  ...over,
});

/** A plan from a few beats; the rest stay put. */
export function planOf(...beats: Array<Partial<Beat>>): Plan {
  const p = emptyPlan();
  beats.forEach((b, i) => (p[i] = { to: null, shoot: null, roll: false, ...b }));
  return p;
}

export interface Harness {
  room: Room;
  clock: { now: number };
  inbox: Map<string, ServerMsg[]>;
  last<T extends ServerMsg['t']>(id: string, t: T): Extract<ServerMsg, { t: T }> | undefined;
  all<T extends ServerMsg['t']>(id: string, t: T): Array<Extract<ServerMsg, { t: T }>>;
  ticks(n: number): void;
  /** Runs ticks until the round reaches this stage (or the round ends). */
  toStage(stage: Stage): void;
  /** Waits for the next forced question and answers it right or wrong. Returns the q_result. */
  answer(id: string, correct: boolean): Extract<ServerMsg, { t: 'q_result' }> | undefined;
}

export function makeRoom(questions: Question[] = Array.from({ length: 60 }, (_, i) => makeQuestion(`q${i}`))): Harness {
  const inbox = new Map<string, ServerMsg[]>();
  const clock = { now: 1_000_000 };
  const answered = new Set<string>();
  const room = new Room({
    send: (id, msg) => {
      if (!inbox.has(id)) inbox.set(id, []);
      inbox.get(id)!.push(msg);
    },
    eligibleQuestions: () => questions,
    bankInfo: () => ({ count: questions.length, subjects: ['Maths'], curriculum: null }),
    nowMs: () => clock.now,
    rng: () => 0.42,
  });
  const all = <T extends ServerMsg['t']>(id: string, t: T) =>
    (inbox.get(id) ?? []).filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t);
  const h: Harness = {
    room,
    clock,
    inbox,
    all,
    last: (id, t) => all(id, t).at(-1),
    ticks(n) {
      for (let i = 0; i < n; i++) {
        clock.now += 1000 / 30;
        room.update();
      }
    },
    toStage(stage) {
      for (let i = 0; i < 5000; i++) {
        if (room.round.phase === 'live' && room.round.stage === stage) return;
        if (room.round.phase === 'ended') return;
        h.ticks(1);
      }
      throw new Error(`never reached stage ${stage}`);
    },
    answer(id, correct) {
      let q = h.last(id, 'q');
      for (let i = 0; i < 300 && (!q || answered.has(q.q.issueId)); i++) {
        h.ticks(1);
        q = h.last(id, 'q');
      }
      if (!q || answered.has(q.q.issueId)) return undefined;
      answered.add(q.q.issueId);
      // The client never sees the answer; the test bank marks it with the text "right".
      const choices = q.q.choices!;
      const right = choices.indexOf('right');
      clock.now += 1000;
      const before = all(id, 'q_result').length;
      room.handle(id, { t: 'q_ans', issueId: q.q.issueId, choice: correct ? right : (right + 1) % choices.length });
      const after = all(id, 'q_result');
      return after.length > before ? after.at(-1) : undefined;
    },
  };
  return h;
}

/** Room with players on two teams, past the countdown, in turn 1's answer stage. */
export function liveRoom(perTeam = 2, questions?: Question[]): Harness & { red: string[]; teal: string[] } {
  const h = makeRoom(questions);
  const red: string[] = [];
  const teal: string[] = [];
  for (let i = 0; i < perTeam * 2; i++) {
    const id = `p${i}`;
    h.room.addPlayer(id, id);
    h.room.handle(id, { t: 'team', team: i % 2 });
    (i % 2 === 0 ? red : teal).push(id);
  }
  const refused = h.room.start();
  if (refused) throw new Error(`round did not start: ${refused}`);
  h.ticks(ms2t(ROUND.countdownMs) + 1);
  if (h.room.round.phase !== 'live' || h.room.round.stage !== 'quiz') throw new Error('round did not start');
  return Object.assign(h, { red, teal });
}

export function kill(h: Harness, id: string): void {
  const p = h.room.players.get(id)!;
  // Same path as a real elimination.
  (h.room as unknown as { eliminate(p: unknown, k: string | null): void }).eliminate(p, null);
}
