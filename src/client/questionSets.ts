// A teacher's question sets: named lists of their own questions, kept in this
// browser (there is no database) so they can be reused in every game. Sets can
// be exported as a .json file and imported again, by this teacher or another.
// The server never stores sets: a game gets copies of the questions in the sets
// the teacher ticks, and checks each one like any other teacher question.
import type { CustomQuestionInput } from '../shared/protocol';

export interface QuestionSetData {
  id: string;
  name: string;
  questions: CustomQuestionInput[];
  updated: number;
}

/** Which sets a game uses, remembered per game code so a refresh keeps the ticks. */
export interface GameSetChoice {
  fun: boolean;
  sets: string[];
}

/** Most questions one game can hold (RoomQuestions.MAX_CUSTOM). */
export const MAX_GAME_QUESTIONS = 200;
const KEY = 'batlhoot-question-sets';
const CHOICE_KEY = 'batlhoot-game-sets:';

export class SetLibrary {
  constructor(private readonly store: Pick<Storage, 'getItem' | 'setItem'>, private readonly now = () => Date.now()) {}

  all(): QuestionSetData[] {
    try {
      const v = JSON.parse(this.store.getItem(KEY) ?? '[]');
      return Array.isArray(v) ? v.filter((s) => s && typeof s.id === 'string' && Array.isArray(s.questions)) : [];
    } catch {
      return [];
    }
  }

  get(id: string): QuestionSetData | undefined {
    return this.all().find((s) => s.id === id);
  }

  private write(list: QuestionSetData[]): void {
    this.store.setItem(KEY, JSON.stringify(list));
  }

  /** Saves a new set. A name already in use gets a number added. */
  create(name: string, questions: CustomQuestionInput[]): QuestionSetData {
    const list = this.all();
    const base = name.trim().slice(0, 60) || 'My questions';
    let unique = base;
    for (let n = 2; list.some((s) => s.name.toLowerCase() === unique.toLowerCase()); n++) unique = `${base} (${n})`;
    const set = { id: `s${this.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: unique, questions, updated: this.now() };
    this.write([...list, set]);
    return set;
  }

  update(id: string, change: Partial<Pick<QuestionSetData, 'name' | 'questions'>>): void {
    this.write(this.all().map((s) => (s.id === id ? { ...s, ...change, updated: this.now() } : s)));
  }

  /** Adds questions to a set by name, making the set if it doesn't exist. */
  addTo(name: string, questions: CustomQuestionInput[]): QuestionSetData {
    const found = this.all().find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (!found) return this.create(name, questions);
    this.update(found.id, { questions: [...found.questions, ...questions] });
    return this.get(found.id)!;
  }

  remove(id: string): void {
    this.write(this.all().filter((s) => s.id !== id));
  }

  choice(code: string): GameSetChoice {
    try {
      const v = JSON.parse(this.store.getItem(CHOICE_KEY + code) ?? 'null');
      if (v && typeof v.fun === 'boolean' && Array.isArray(v.sets)) return v;
    } catch {}
    return { fun: true, sets: [] };
  }

  setChoice(code: string, c: GameSetChoice): void {
    this.store.setItem(CHOICE_KEY + code, JSON.stringify(c));
  }

  /** The questions a game gets from the ticked sets, in order, up to the game's limit. */
  questionsFor(c: GameSetChoice): { questions: CustomQuestionInput[]; cut: number } {
    const all = this.all()
      .filter((s) => c.sets.includes(s.id))
      .flatMap((s) => s.questions);
    return { questions: all.slice(0, MAX_GAME_QUESTIONS), cut: Math.max(0, all.length - MAX_GAME_QUESTIONS) };
  }
}

/** A set as a file to share: our own JSON, which parseQuestions reads back. */
export function exportSet(set: QuestionSetData): string {
  return JSON.stringify({ name: set.name, questions: set.questions }, null, 2);
}
