// The question-source adapter. Every place questions can come from implements
// this. To add a new academic website or bank, write a new adapter that returns
// raw question objects in our schema (docs/question-schema.md); the bank runs
// them through verifyQuestion() so a bad source can't serve wrong answers.

export type SourceKind = 'bank' | 'imported' | 'http';

export interface QuestionSource {
  readonly id: string;
  readonly name: string;
  readonly kind: SourceKind;
  /** Returns raw, unverified question objects. */
  load(): Promise<unknown[]>;
}

/** Accepts either a bare array or { questions: [...] }. */
export function extractQuestions(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object' && Array.isArray((json as { questions?: unknown }).questions)) {
    return (json as { questions: unknown[] }).questions;
  }
  throw new Error('expected an array of questions or { "questions": [...] }');
}
