import type { QuestionSource } from './sources/QuestionSource';
import type { BankFilter, Question } from './types';
import { verifyQuestion } from './verify';

export interface LoadReport {
  sources: Array<{ id: string; name: string; kind: string; loaded: number; rejected: number; error?: string }>;
  rejected: Array<{ sourceId: string; id?: string; errors: string[] }>;
  total: number;
}

/** All verified questions currently loaded, tagged with the source they came from. */
export class QuestionBank {
  private questions: Question[] = [];
  lastReport: LoadReport = { sources: [], rejected: [], total: 0 };

  /** Replaces the bank with questions from these sources. One failing source doesn't stop the others. */
  async loadFrom(sources: QuestionSource[]): Promise<LoadReport> {
    const next: Question[] = [];
    const seen = new Set<string>();
    const report: LoadReport = { sources: [], rejected: [], total: 0 };
    for (const src of sources) {
      const entry = { id: src.id, name: src.name, kind: src.kind, loaded: 0, rejected: 0 } as LoadReport['sources'][number];
      try {
        for (const raw of await src.load()) {
          const v = verifyQuestion(raw);
          if (!v.ok) {
            entry.rejected++;
            report.rejected.push({ sourceId: src.id, id: v.id, errors: v.errors });
            continue;
          }
          const id = `${src.id}:${v.question.id}`;
          if (seen.has(id)) {
            entry.rejected++;
            report.rejected.push({ sourceId: src.id, id: v.question.id, errors: ['duplicate id in source'] });
            continue;
          }
          seen.add(id);
          next.push({ ...v.question, id, sourceId: src.id });
          entry.loaded++;
        }
      } catch (e) {
        entry.error = (e as Error).message;
      }
      report.sources.push(entry);
    }
    this.questions = next;
    report.total = next.length;
    this.lastReport = report;
    return report;
  }

  /** For tests and tools: set questions directly (still verified). */
  setVerified(list: Question[]): void {
    this.questions = list;
  }

  all(): readonly Question[] {
    return this.questions;
  }

  filter(f: BankFilter): Question[] {
    const subjects = f.subjects?.length ? new Set(f.subjects.map((s) => s.toLowerCase())) : null;
    const sources = f.sourceIds?.length ? new Set(f.sourceIds) : null;
    const curriculum = f.curriculum?.toLowerCase() ?? null;
    return this.questions.filter(
      (q) =>
        (!sources || sources.has(q.sourceId ?? '')) &&
        (!curriculum || q.curriculum.toLowerCase() === curriculum) &&
        (!subjects || subjects.has(q.subject.toLowerCase())),
    );
  }

  stats(list: readonly Question[] = this.questions) {
    const by = (key: (q: Question) => string) => {
      const m: Record<string, number> = {};
      for (const q of list) m[key(q)] = (m[key(q)] ?? 0) + 1;
      return m;
    };
    return {
      total: list.length,
      bySubject: by((q) => q.subject),
      byCurriculum: by((q) => q.curriculum),
      byDifficulty: by((q) => String(q.difficulty)),
      bySource: by((q) => q.sourceId ?? '?'),
      byTopic: by((q) => `${q.subject} / ${q.topic}`),
    };
  }
}
