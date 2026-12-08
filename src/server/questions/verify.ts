// Question verification. Every question from every source passes through
// verifyQuestion() before it can be served. Anything that fails is rejected
// with reasons, never silently "fixed".
import { QUESTION_LIMITS, type Difficulty } from '../../shared/protocol';
import type { Question } from './types';

export type VerifyResult = { ok: true; question: Question } | { ok: false; id?: string; errors: string[] };

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export function verifyQuestion(raw: unknown): VerifyResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['not an object'] };
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id : undefined;

  if (!str(r.id, 64) || !/^[\w.-]+$/.test(r.id)) errors.push('id: 1-64 chars of letters, digits, _ . -');
  if (r.type !== 'mcq' && r.type !== 'short') errors.push('type: must be "mcq" or "short"');
  if (!str(r.prompt, QUESTION_LIMITS.prompt) || r.prompt.trim().length < QUESTION_LIMITS.minPrompt) {
    errors.push(`prompt: ${QUESTION_LIMITS.minPrompt}-${QUESTION_LIMITS.prompt} chars`);
  }
  for (const k of ['subject', 'topic', 'curriculum'] as const) {
    if (!str(r[k], 80)) errors.push(`${k}: required, max 80 chars`);
  }
  if (r.difficulty !== 1 && r.difficulty !== 2 && r.difficulty !== 3) errors.push('difficulty: 1, 2 or 3');

  const src = r.source as Record<string, unknown> | undefined;
  if (!src || typeof src !== 'object' || !str(src.name, 120)) errors.push('source.name: required');
  else {
    if (src.url !== undefined && !isHttpUrl(src.url)) errors.push('source.url: must be an http(s) URL');
    if (src.reference !== undefined && !str(src.reference, 200)) errors.push('source.reference: max 200 chars');
  }

  const ver = r.verified as Record<string, unknown> | undefined;
  if (!ver || typeof ver !== 'object' || !str(ver.by, 80)) errors.push('verified.by: required (who checked it)');
  else if (!str(ver.at, 40) || Number.isNaN(Date.parse(ver.at))) errors.push('verified.at: required ISO date');

  if (r.explanation !== undefined && !str(r.explanation, 400)) errors.push('explanation: max 400 chars');

  if (r.type === 'mcq') {
    const c = r.choices;
    if (!Array.isArray(c) || c.length < 2 || c.length > 6 || !c.every((x) => str(x, 200))) {
      errors.push('choices: 2-6 non-empty strings');
    } else {
      const norm = c.map((x: string) => x.trim().toLowerCase());
      if (new Set(norm).size !== norm.length) errors.push('choices: must be unique');
      if (!Number.isInteger(r.answerIndex) || (r.answerIndex as number) < 0 || (r.answerIndex as number) >= c.length) {
        errors.push('answerIndex: must point at one of the choices');
      }
    }
  } else if (r.type === 'short') {
    const acc = r.acceptedAnswers;
    const num = r.numeric as Record<string, unknown> | undefined;
    const hasAcc = acc !== undefined;
    const hasNum = num !== undefined;
    if (!hasAcc && !hasNum) errors.push('short answers need acceptedAnswers and/or numeric');
    if (hasAcc && (!Array.isArray(acc) || acc.length === 0 || !acc.every((x) => str(x, 100) && normalizeAnswer(x) !== ''))) {
      errors.push('acceptedAnswers: non-empty strings');
    }
    if (hasNum && (typeof num !== 'object' || !isFiniteNum(num.value) || !isFiniteNum(num.tolerance) || (num.tolerance as number) < 0)) {
      errors.push('numeric: { value: number, tolerance: number >= 0 }');
    }
  }

  if (errors.length) return { ok: false, id, errors };

  // Build a clean copy so unknown fields never reach the game.
  const q: Question = {
    id: r.id as string,
    type: r.type as Question['type'],
    prompt: (r.prompt as string).trim(),
    subject: (r.subject as string).trim(),
    topic: (r.topic as string).trim(),
    curriculum: (r.curriculum as string).trim(),
    difficulty: r.difficulty as Difficulty,
    source: {
      name: (src!.name as string).trim(),
      ...(src!.url ? { url: src!.url as string } : {}),
      ...(src!.reference ? { reference: src!.reference as string } : {}),
    },
    verified: { by: (ver!.by as string).trim(), at: ver!.at as string },
  };
  if (r.explanation) q.explanation = r.explanation as string;
  if (q.type === 'mcq') {
    q.choices = (r.choices as string[]).map((x) => x.trim());
    q.answerIndex = r.answerIndex as number;
  } else {
    if (r.acceptedAnswers) q.acceptedAnswers = (r.acceptedAnswers as string[]).map((x) => x.trim());
    if (r.numeric) q.numeric = { value: num(r.numeric, 'value'), tolerance: num(r.numeric, 'tolerance') };
  }
  return { ok: true, question: q };
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (o: unknown, k: string): number => (o as Record<string, number>)[k];

function isHttpUrl(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Lowercase, unify unicode (₂ → 2), drop punctuation, collapse spaces. */
export function normalizeAnswer(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    // Keep a decimal point between digits (9.8), drop all other punctuation.
    .replace(/[.,!?;:'"`()]/g, (c, off: number, str: string) => (c === '.' && /\d/.test(str[off - 1] ?? '') && /\d/.test(str[off + 1] ?? '') ? c : ''))
    .replace(/\s+/g, ' ')
    .trim();
}

export function checkShortAnswer(q: Question, input: string): boolean {
  const given = normalizeAnswer(input);
  if (!given) return false;
  if (q.numeric) {
    const n = Number(given.replace(/,/g, '').replace(/\s/g, ''));
    if (Number.isFinite(n) && Math.abs(n - q.numeric.value) <= q.numeric.tolerance + 1e-9) return true;
  }
  return (q.acceptedAnswers ?? []).some((a) => normalizeAnswer(a) === given);
}

export function correctAnswerText(q: Question): string {
  if (q.type === 'mcq') return q.choices![q.answerIndex!];
  return q.acceptedAnswers?.[0] ?? String(q.numeric?.value ?? '');
}
