// What the administrator controls: which question sources are loaded
// (config/sources.json) and which source, curriculum and subjects a round
// draws from (data/admin.json, set from the admin page).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { BankInfo } from '../../shared/protocol';
import { QuestionBank, type LoadReport } from '../questions/QuestionBank';
import { HttpBankSource } from '../questions/sources/HttpBankSource';
import { ImportedSource, type ImportReport } from '../questions/sources/ImportedSource';
import { LocalBankSource } from '../questions/sources/LocalBankSource';
import type { QuestionSource } from '../questions/sources/QuestionSource';
import type { BankFilter, Question } from '../questions/types';

export interface SourceConfig {
  id: string;
  kind: 'bank' | 'imported' | 'http';
  name: string;
  file?: string;
  url?: string;
  enabled?: boolean;
}

export interface AdminSettings {
  sourceIds: string[] | null;
  curriculum: string | null;
  subjects: string[] | null;
}

const DEFAULT_SETTINGS: AdminSettings = { sourceIds: null, curriculum: null, subjects: null };

export function buildSource(c: SourceConfig, root: string): QuestionSource {
  if (!/^[\w-]{1,32}$/.test(c.id)) throw new Error(`source id "${c.id}": 1-32 letters, digits, _ or -`);
  switch (c.kind) {
    case 'bank':
      if (!c.file) throw new Error(`source ${c.id}: "file" is required`);
      return new LocalBankSource(c.id, c.name, resolve(root, c.file));
    case 'imported':
      if (!c.file) throw new Error(`source ${c.id}: "file" is required`);
      return new ImportedSource(c.id, c.name, resolve(root, c.file));
    case 'http':
      if (!c.url) throw new Error(`source ${c.id}: "url" is required`);
      return new HttpBankSource(c.id, c.name, c.url);
    default:
      throw new Error(`source ${(c as SourceConfig).id}: unknown kind`);
  }
}

export class QuestionAdmin {
  readonly bank = new QuestionBank();
  settings: AdminSettings = { ...DEFAULT_SETTINGS };
  private sources: QuestionSource[] = [];
  private configErrors: string[] = [];
  private eligibleCache: Question[] = [];

  constructor(
    private readonly root: string,
    private readonly sourcesFile = resolve(root, 'config/sources.json'),
    private readonly settingsFile = resolve(root, 'data/admin.json'),
  ) {}

  async init(): Promise<LoadReport> {
    try {
      this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(await readFile(this.settingsFile, 'utf8')) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[admin] bad ${this.settingsFile}:`, (e as Error).message);
    }
    return this.reload();
  }

  /** Re-reads config/sources.json and every source. */
  async reload(): Promise<LoadReport> {
    this.configErrors = [];
    this.sources = [];
    let configs: SourceConfig[] = [];
    try {
      const json = JSON.parse(await readFile(this.sourcesFile, 'utf8'));
      configs = Array.isArray(json?.sources) ? json.sources : [];
    } catch (e) {
      this.configErrors.push(`config/sources.json: ${(e as Error).message}`);
    }
    for (const c of configs) {
      if (c.enabled === false) continue;
      try {
        this.sources.push(buildSource(c, this.root));
      } catch (e) {
        this.configErrors.push((e as Error).message);
      }
    }
    const report = await this.bank.loadFrom(this.sources);
    this.refreshEligible();
    return report;
  }

  async updateSettings(next: Partial<AdminSettings>): Promise<void> {
    const clean = (v: unknown): string[] | null =>
      Array.isArray(v) && v.length ? v.filter((x) => typeof x === 'string' && x.length <= 80).slice(0, 50) : null;
    if ('sourceIds' in next) this.settings.sourceIds = clean(next.sourceIds);
    if ('subjects' in next) this.settings.subjects = clean(next.subjects);
    if ('curriculum' in next) {
      this.settings.curriculum =
        typeof next.curriculum === 'string' && next.curriculum.trim() ? next.curriculum.trim().slice(0, 80) : null;
    }
    await mkdir(dirname(this.settingsFile), { recursive: true });
    const tmp = `${this.settingsFile}.tmp`;
    await writeFile(tmp, JSON.stringify(this.settings, null, 2));
    await rename(tmp, this.settingsFile);
    this.refreshEligible();
  }

  /** Imports into the first "imported" source, then reloads the bank. */
  async importQuestions(raw: unknown[]): Promise<ImportReport> {
    const target = this.sources.find((s): s is ImportedSource => s instanceof ImportedSource);
    if (!target) throw new Error('no source of kind "imported" in config/sources.json');
    const report = await target.import(raw);
    await this.reload();
    return report;
  }

  /** The questions a round can draw from, after the admin's filter. */
  eligible(): readonly Question[] {
    return this.eligibleCache;
  }

  bankInfo(): BankInfo {
    const subjects = [...new Set(this.eligibleCache.map((q) => q.subject))].sort();
    return { count: this.eligibleCache.length, subjects, curriculum: this.settings.curriculum };
  }

  state() {
    return {
      settings: this.settings,
      configErrors: this.configErrors,
      sources: this.bank.lastReport.sources,
      rejected: this.bank.lastReport.rejected.slice(0, 100),
      all: this.bank.stats(),
      eligible: this.bank.stats(this.eligibleCache),
    };
  }

  private refreshEligible(): void {
    const f: BankFilter = this.settings;
    this.eligibleCache = this.bank.filter(f);
  }
}
