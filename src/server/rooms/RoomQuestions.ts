// The questions one game draws from: the server's bank (after the admin's
// filter, shown to teachers as the "Fun quiz"), narrowed to the subjects the
// teacher picked, and/or questions the teacher wrote or imported for this game. Teacher questions live only as long as the game,
// and go through the same verifyQuestion() as every other question.
import type { BankInfo, CustomQuestionInput, CustomQuestionView, QuestionSet } from '../../shared/protocol';
import { correctAnswerText, verifyQuestion } from '../questions/verify';
import type { Question } from '../questions/types';

/** Most questions a teacher can add to one game. */
export const MAX_CUSTOM = 200;

export interface BankAccess {
  /** The admin-filtered bank. A new array whenever it changes. */
  eligible(): readonly Question[];
  curriculum(): string | null;
}

export class RoomQuestions {
  /** null = every subject. */
  subjects: string[] | null = null;
  /** The bank, the teacher's own questions, or both. */
  questionSet: QuestionSet = 'bank';
  readonly custom: Question[] = [];
  private nextId = 1;
  private cache: Question[] = [];
  private cacheKey: unknown[] = [];

  constructor(private readonly bank: BankAccess, private readonly code: string, private readonly now = () => Date.now()) {}

  /** What rounds in this game draw from. */
  eligible(): readonly Question[] {
    const base = this.bank.eligible();
    const key = [base, this.subjects, this.questionSet, this.custom.length, this.nextId];
    if (key.some((k, i) => k !== this.cacheKey[i])) {
      const subs = this.subjects ? new Set(this.subjects.map((s) => s.toLowerCase())) : null;
      const fromBank = this.questionSet === 'custom' ? [] : base.filter((q) => !subs || subs.has(q.subject.toLowerCase()));
      this.cache = [...fromBank, ...(this.questionSet === 'bank' ? [] : this.custom)];
      this.cacheKey = key;
    }
    return this.cache;
  }

  bankCount(): number {
    return this.bank.eligible().length;
  }

  /** Subjects the bank offers, for the teacher to pick from. */
  available(): string[] {
    return [...new Set(this.bank.eligible().map((q) => q.subject))].sort();
  }

  setSubjects(list: string[] | null): void {
    const known = new Set(this.available().map((s) => s.toLowerCase()));
    const picked = list?.filter((s) => known.has(s.toLowerCase())) ?? null;
    this.subjects = picked && picked.length ? picked : null;
  }

  /** Adds a teacher's question. Returns the reasons when it doesn't pass verification. */
  add(input: CustomQuestionInput): { ok: true; id: string } | { ok: false; errors: string[] } {
    if (this.custom.length >= MAX_CUSTOM) return { ok: false, errors: [`at most ${MAX_CUSTOM} questions per game`] };
    const id = `teacher-${this.nextId}`;
    const raw = {
      id,
      type: input.type,
      prompt: input.prompt,
      ...(input.type === 'mcq'
        ? { choices: input.choices, answerIndex: input.answerIndex }
        : { acceptedAnswers: input.accepted }),
      subject: input.subject,
      topic: 'Set by the teacher',
      curriculum: this.bank.curriculum() ?? 'Teacher questions',
      difficulty: input.difficulty,
      // The teacher wrote it and vouches for the answer.
      source: { name: `Teacher, game ${this.code}` },
      verified: { by: 'Teacher', at: new Date(this.now()).toISOString() },
    };
    const v = verifyQuestion(raw);
    if (!v.ok) return { ok: false, errors: v.errors };
    this.nextId++;
    this.custom.push(v.question);
    return { ok: true, id };
  }

  remove(id: string): boolean {
    const i = this.custom.findIndex((q) => q.id === id);
    if (i < 0) return false;
    this.custom.splice(i, 1);
    this.nextId++; // invalidates the cache even when the count comes back to the same number
    return true;
  }

  customViews(): CustomQuestionView[] {
    return this.custom.map((q) => ({
      id: q.id, type: q.type, prompt: q.prompt, answer: correctAnswerText(q), subject: q.subject, difficulty: q.difficulty,
    }));
  }

  bankInfo(): BankInfo {
    const list = this.eligible();
    const subjects = [...new Set(list.map((q) => q.subject))].sort();
    return { count: list.length, subjects, curriculum: this.bank.curriculum() };
  }
}
