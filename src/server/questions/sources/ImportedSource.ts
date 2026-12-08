import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { verifyQuestion, type VerifyResult } from '../verify';
import type { Question } from '../types';
import { extractQuestions, type QuestionSource } from './QuestionSource';

export interface ImportReport {
  accepted: number;
  replaced: number;
  rejected: Array<{ index: number; id?: string; errors: string[] }>;
}

/**
 * Questions an administrator imported through the admin page. Used when a
 * curriculum site has no API: someone exports or types up verified questions
 * and imports them here. Stored in data/ (git-ignored).
 */
export class ImportedSource implements QuestionSource {
  readonly kind = 'imported' as const;
  constructor(readonly id: string, readonly name: string, private readonly file: string) {}

  async load(): Promise<unknown[]> {
    try {
      return extractQuestions(JSON.parse(await readFile(this.file, 'utf8')));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  /** Verifies each question; only valid ones are saved. Same id replaces the old one. */
  async import(raw: unknown[]): Promise<ImportReport> {
    const existing = new Map<string, Question>();
    for (const q of await this.load()) {
      const v = verifyQuestion(q);
      if (v.ok) existing.set(v.question.id, v.question);
    }
    const report: ImportReport = { accepted: 0, replaced: 0, rejected: [] };
    raw.forEach((q, index) => {
      const v: VerifyResult = verifyQuestion(q);
      if (!v.ok) {
        report.rejected.push({ index, id: v.id, errors: v.errors });
        return;
      }
      if (existing.has(v.question.id)) report.replaced++;
      else report.accepted++;
      existing.set(v.question.id, v.question);
    });
    if (report.accepted || report.replaced) {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify({ questions: [...existing.values()] }, null, 2));
      await rename(tmp, this.file);
    }
    return report;
  }
}
