import { extractQuestions, type QuestionSource } from './QuestionSource';

/**
 * An approved question-bank API that serves questions in our schema as JSON.
 * This is NOT a scraper: it only reads a structured endpoint an administrator
 * listed in config/sources.json, and every question still goes through
 * verifyQuestion() (including the "verified" field) before it is served.
 *
 * For a site with a different format, copy this class and convert its fields
 * to our schema in load(); never guess at answers.
 */
export class HttpBankSource implements QuestionSource {
  readonly kind = 'http' as const;
  constructor(
    readonly id: string,
    readonly name: string,
    private readonly url: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 8000,
  ) {
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new Error(`source ${id}: only https URLs are allowed`);
  }

  async load(): Promise<unknown[]> {
    const res = await this.fetchImpl(this.url, {
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`source ${this.id}: HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 5_000_000) throw new Error(`source ${this.id}: response too large`);
    return extractQuestions(JSON.parse(text));
  }
}
