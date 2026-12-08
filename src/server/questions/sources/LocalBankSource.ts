import { readFile } from 'node:fs/promises';
import { extractQuestions, type QuestionSource } from './QuestionSource';

/** A verified question bank stored as a JSON file in the repo (questions/*.json). */
export class LocalBankSource implements QuestionSource {
  readonly kind = 'bank' as const;
  constructor(readonly id: string, readonly name: string, private readonly file: string) {}

  async load(): Promise<unknown[]> {
    return extractQuestions(JSON.parse(await readFile(this.file, 'utf8')));
  }
}
