import { describe, expect, it } from 'vitest';
import { QUESTIONS } from '../src/shared/constants';
import { QuestionBank } from '../src/server/questions/QuestionBank';
import { QuestionService } from '../src/server/questions/QuestionService';
import { checkShortAnswer, verifyQuestion } from '../src/server/questions/verify';
import { makeQuestion, rawQuestion } from './helpers';

describe('verifyQuestion', () => {
  it('accepts a complete question and drops unknown fields', () => {
    const v = verifyQuestion({ ...rawQuestion(), sneaky: 'x' });
    expect(v.ok).toBe(true);
    if (v.ok) expect((v.question as unknown as Record<string, unknown>).sneaky).toBeUndefined();
  });

  it.each([
    ['no verified field', { verified: undefined }],
    ['answerIndex out of range', { answerIndex: 3 }],
    ['duplicate choices', { choices: ['4', '4 ', '5'] }],
    ['non-http source url', { source: { name: 'x', url: 'javascript:alert(1)' } }],
    ['bad difficulty', { difficulty: 4 }],
    ['missing source', { source: undefined }],
    ['one choice', { choices: ['4'], answerIndex: 0 }],
  ])('rejects %s', (_, over) => {
    expect(verifyQuestion(rawQuestion(over)).ok).toBe(false);
  });

  it('needs accepted answers or a numeric answer for short questions', () => {
    const base = rawQuestion({ type: 'short', choices: undefined, answerIndex: undefined });
    expect(verifyQuestion(base).ok).toBe(false);
    expect(verifyQuestion({ ...base, acceptedAnswers: ['four'] }).ok).toBe(true);
    expect(verifyQuestion({ ...base, numeric: { value: 4, tolerance: 0 } }).ok).toBe(true);
  });
});

describe('checkShortAnswer', () => {
  const q = makeQuestion('s', { type: 'short', acceptedAnswers: ['Photosynthesis', 'H₂O'], numeric: { value: 9.8, tolerance: 0.05 } });
  it('ignores case, punctuation and spacing', () => {
    expect(checkShortAnswer(q, '  photosynthesis. ')).toBe(true);
    expect(checkShortAnswer(q, 'h2o')).toBe(true);
  });
  it('accepts numbers within tolerance only', () => {
    expect(checkShortAnswer(q, '9.82')).toBe(true);
    expect(checkShortAnswer(q, '9.9')).toBe(false);
  });
  it('rejects empty answers', () => expect(checkShortAnswer(q, '   ')).toBe(false));
});

describe('QuestionBank', () => {
  it('loads good questions, reports bad ones, and survives a failing source', async () => {
    const bank = new QuestionBank();
    const report = await bank.loadFrom([
      { id: 'a', name: 'A', kind: 'bank', load: async () => [rawQuestion(), rawQuestion({ id: 'q2', answerIndex: 9 })] },
      { id: 'b', name: 'B', kind: 'http', load: async () => { throw new Error('offline'); } },
    ]);
    expect(report.total).toBe(1);
    expect(report.sources[0]).toMatchObject({ loaded: 1, rejected: 1 });
    expect(report.sources[1].error).toBe('offline');
    expect(bank.all()[0]).toMatchObject({ id: 'a:q1', sourceId: 'a' });
  });
});

describe('QuestionService', () => {
  const make = (n = 20) => {
    const clock = { now: 0 };
    const qs = Array.from({ length: n }, (_, i) => makeQuestion(`q${i}`));
    const svc = new QuestionService(() => qs, () => clock.now, Math.random);
    return { clock, svc, qs };
  };
  const rightIndex = (choices: string[]) => choices.indexOf('right');

  it('never sends the answer to the client', () => {
    const { svc } = make();
    const r = svc.request('p', 2);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(JSON.stringify(r.issued)).not.toContain('answerIndex');
      expect(JSON.stringify(r.issued)).not.toContain('verified');
    }
  });

  it('accepts one answer per question; a second answer gets nothing', () => {
    const { svc, clock } = make();
    const r = svc.request('p', 2);
    if (!r.ok) throw new Error();
    clock.now += 1000;
    const a1 = svc.answer('p', r.issued.issueId, { choice: rightIndex(r.issued.choices!) });
    const a2 = svc.answer('p', r.issued.issueId, { choice: rightIndex(r.issued.choices!) });
    expect(a1).toMatchObject({ ok: true, correct: true });
    expect(a2).toEqual({ ok: false, reason: 'no_active_question' });
  });

  it('locks a player out after a wrong answer', () => {
    const { svc, clock } = make();
    const r = svc.request('p', 2);
    if (!r.ok) throw new Error();
    clock.now += 1000;
    svc.answer('p', r.issued.issueId, { choice: (rightIndex(r.issued.choices!) + 1) % 4 });
    expect(svc.request('p', 2)).toMatchObject({ ok: false, reason: 'locked_out' });
    clock.now += QUESTIONS.wrongLockoutMs;
    expect(svc.request('p', 2).ok).toBe(true);
  });

  it('treats instant answers as wrong (scripted answering)', () => {
    const { svc, clock } = make();
    const r = svc.request('p', 2);
    if (!r.ok) throw new Error();
    clock.now += QUESTIONS.minAnswerMs - 1;
    expect(svc.answer('p', r.issued.issueId, { choice: rightIndex(r.issued.choices!) })).toMatchObject({ correct: false, tooFast: true });
  });

  it('treats late answers as wrong, and sweeps forgotten ones', () => {
    const { svc, clock } = make();
    const r = svc.request('p', 2);
    if (!r.ok) throw new Error();
    clock.now += QUESTIONS.timeLimitMs + 1;
    expect(svc.sweepExpired()).toHaveLength(1);
    expect(svc.hasActive('p')).toBe(false);
  });

  it('rejects answers to an old question id', () => {
    const { svc } = make();
    svc.request('p', 2);
    expect(svc.answer('p', 'not-the-id', { choice: 0 })).toEqual({ ok: false, reason: 'stale_question' });
  });

  it('does not repeat a question until the bank runs out', () => {
    const { svc, clock } = make(15);
    const seen = new Set<string>();
    for (let i = 0; i < 15; i++) {
      const r = svc.request('p', 2);
      if (!r.ok) throw new Error(r.reason);
      seen.add(r.issued.prompt);
      clock.now += 1000;
      svc.answer('p', r.issued.issueId, { choice: rightIndex(r.issued.choices!) });
    }
    expect(seen.size).toBe(15);
    // Bank exhausted: the next one is not one of the last 10.
    const recent = [...seen].slice(-QUESTIONS.recentMemory);
    const r = svc.request('p', 2);
    if (!r.ok) throw new Error();
    expect(recent).not.toContain(r.issued.prompt);
  });
});
