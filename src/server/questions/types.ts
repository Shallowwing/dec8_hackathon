import type { Difficulty } from '../../shared/protocol';

export interface QuestionSourceRef {
  /** Where the question came from: the website, textbook or bank. */
  name: string;
  url?: string;
  /** Page, unit or item number inside the source. */
  reference?: string;
}

export interface Question {
  /** Unique within its source. The bank prefixes it with the source id. */
  id: string;
  type: 'mcq' | 'short';
  prompt: string;
  /** mcq only. */
  choices?: string[];
  /** mcq only: index into choices. */
  answerIndex?: number;
  /** short only: any of these is accepted (compared after normalising). */
  acceptedAnswers?: string[];
  /** short only: numeric answers within tolerance are accepted. */
  numeric?: { value: number; tolerance: number };
  subject: string;
  topic: string;
  curriculum: string;
  difficulty: Difficulty;
  source: QuestionSourceRef;
  /** Who checked the answer is right, and when. Unverified questions are never served. */
  verified: { by: string; at: string };
  explanation?: string;
  /** Set by the bank: which adapter loaded it. */
  sourceId?: string;
}

export interface BankFilter {
  sourceIds?: string[] | null;
  curriculum?: string | null;
  subjects?: string[] | null;
}
