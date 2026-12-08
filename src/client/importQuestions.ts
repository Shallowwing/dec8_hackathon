// Turns questions a teacher pastes or opens (JSON, Markdown or plain text, for
// example a quiz written by ChatGPT) into CustomQuestionInput. Pure: no DOM, so
// it is tested directly. The server still checks every question it is sent.
import type { CustomQuestionInput, Difficulty } from '../shared/protocol';

export interface ImportDefaults {
  subject: string;
  difficulty: Difficulty;
}

export interface ImportResult {
  questions: CustomQuestionInput[];
  /** One line per question that could not be used, saying why. */
  problems: string[];
}

/** The same limits the server applies (net/validate.ts). */
const LIMITS = { prompt: 500, choice: 200, subject: 80, choices: 6, accepted: 10 };

/** A prompt to paste into ChatGPT (or similar) so its answer imports cleanly. */
export const AI_PROMPT = `Write 15 quiz questions about [TOPIC] for students aged [AGE].
Use exactly this format, with a blank line between questions and nothing else:

1. Question text?
A) first choice
B) second choice
C) third choice
D) fourth choice
Answer: B

For a question students type the answer to, leave out the choices and list accepted answers separated by semicolons:

2. Question text?
Answer: answer; another accepted spelling

You may add "Subject: ..." and "Difficulty: easy, medium or hard" lines under any question.`;

export function parseQuestions(text: string, defaults: ImportDefaults): ImportResult {
  const body = stripFences(text).trim();
  if (!body) return { questions: [], problems: [] };
  if (body.startsWith('[') || body.startsWith('{')) {
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch (e) {
      return { questions: [], problems: [`This looks like JSON but it does not parse: ${(e as Error).message}`] };
    }
    return fromJson(data, defaults);
  }
  return fromText(body, defaults);
}

// ---------------------------------------------------------------- shared helpers

/** Chat answers often wrap the quiz in a ``` code block. */
function stripFences(s: string): string {
  const m = s.match(/```[a-z]*\s*\n([\s\S]*?)```/i);
  return m ? m[1] : s;
}

/** Removes Markdown emphasis and code marks, and squeezes spaces. */
function plain(s: string): string {
  return s.replace(/\*\*|__|`/g, '').replace(/^\*(.*)\*$/, '$1').replace(/\s+/g, ' ').trim();
}

function difficultyOf(v: unknown, fallback: Difficulty): Difficulty {
  if (v === 1 || v === 2 || v === 3) return v;
  const s = String(v ?? '').trim().toLowerCase();
  if (/^(1|e|easy|low)/.test(s)) return 1;
  if (/^(2|m|med|medium|normal)/.test(s)) return 2;
  if (/^(3|h|hard|high|difficult)/.test(s)) return 3;
  return fallback;
}

/** "B", "b)", "(B)", "Option B", "B. 56" → 1. Only letters that name a choice count. */
function letterIndex(s: string, count: number): number {
  const m = plain(s).match(/^(?:option\s+|choice\s+)?\(?([a-f])(?:[).:\]]|$|\s)/i);
  if (!m) return -1;
  const i = m[1].toLowerCase().charCodeAt(0) - 97;
  return i < count ? i : -1;
}

const norm = (s: string) => plain(s).toLowerCase().replace(/[.!]$/, '');

/** Works out which choice an answer names: a letter, or the choice's own text. */
function answerToIndex(answer: string, choices: string[]): number {
  const byText = choices.findIndex((c) => norm(c) === norm(answer));
  if (byText >= 0) return byText;
  const byLetter = letterIndex(answer, choices.length);
  if (byLetter >= 0) return byLetter;
  // "B) 56" or "56 (B)": look for a choice's text inside the answer.
  const inside = choices.findIndex((c) => norm(c).length > 0 && norm(answer).includes(norm(c)));
  return inside;
}

function splitAccepted(s: string): string[] {
  return s.split(/\s*[;|]\s*|,\s+|\s+or\s+/i).map(plain).filter(Boolean);
}

/** Final checks with readable reasons; returns the question or a problem. */
function finish(
  n: number,
  raw: { prompt: string; choices: string[]; answer: number; accepted: string[]; subject: string; difficulty: Difficulty },
): CustomQuestionInput | string {
  const label = `Question ${n}${raw.prompt ? ` ("${raw.prompt.slice(0, 40)}${raw.prompt.length > 40 ? '…' : ''}")` : ''}`;
  if (!raw.prompt) return `${label}: no question text`;
  if (raw.prompt.length > LIMITS.prompt) return `${label}: longer than ${LIMITS.prompt} characters`;
  const subject = raw.subject.slice(0, LIMITS.subject) || 'My questions';
  if (raw.choices.length) {
    if (raw.choices.length < 2) return `${label}: needs at least two choices`;
    if (raw.choices.length > LIMITS.choices) return `${label}: more than ${LIMITS.choices} choices`;
    if (raw.choices.some((c) => !c)) return `${label}: has an empty choice`;
    if (raw.choices.some((c) => c.length > LIMITS.choice)) return `${label}: a choice is longer than ${LIMITS.choice} characters`;
    if (raw.answer < 0) return `${label}: no right answer marked (add a line like "Answer: B")`;
    return { type: 'mcq', prompt: raw.prompt, choices: raw.choices, answerIndex: raw.answer, subject, difficulty: raw.difficulty };
  }
  const accepted = raw.accepted.slice(0, LIMITS.accepted).map((a) => a.slice(0, LIMITS.choice));
  if (!accepted.length) return `${label}: no choices and no answer`;
  return { type: 'short', prompt: raw.prompt, accepted, subject, difficulty: raw.difficulty };
}

// ---------------------------------------------------------------- JSON

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = (o: Obj, keys: string[]): unknown => {
  for (const k of keys) {
    const hit = Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase());
    if (hit !== undefined && o[hit] !== undefined && o[hit] !== null && o[hit] !== '') return o[hit];
  }
  return undefined;
};

function fromJson(data: unknown, d: ImportDefaults): ImportResult {
  let list: unknown = data;
  if (isObj(data)) list = pick(data, ['questions', 'items', 'quiz', 'data']) ?? [data];
  if (!Array.isArray(list)) return { questions: [], problems: ['Could not find a list of questions in this JSON'] };
  const out: ImportResult = { questions: [], problems: [] };
  const topSubject = isObj(data) ? pick(data, ['subject', 'topic', 'title']) : undefined;
  list.forEach((item, i) => {
    if (!isObj(item)) return void out.problems.push(`Question ${i + 1}: not an object`);
    const prompt = plain(String(pick(item, ['prompt', 'question', 'q', 'text', 'title']) ?? ''));
    let choices: string[] = [];
    let marked = -1;
    const rawChoices = pick(item, ['choices', 'options', 'answers', 'alternatives']);
    if (Array.isArray(rawChoices)) {
      rawChoices.forEach((c, ci) => {
        if (isObj(c)) {
          choices.push(plain(String(pick(c, ['text', 'answer', 'option', 'label', 'value']) ?? '')));
          if (pick(c, ['correct', 'isCorrect', 'is_correct', 'right']) === true) marked = ci;
        } else choices.push(plain(String(c)));
      });
    } else if (isObj(rawChoices)) {
      // {"A": "54", "B": "56"}
      choices = Object.values(rawChoices).map((c) => plain(String(c)));
    }
    // Strip "A) " labels the choices may carry.
    choices = choices.map((c) => c.replace(/^\(?[a-f][).:]\s+/i, ''));
    let answer = marked;
    const idx = pick(item, ['answerIndex', 'correctIndex', 'correct_index', 'answer_index']);
    if (answer < 0 && typeof idx === 'number') answer = idx;
    const ans = pick(item, ['answer', 'correct', 'correctAnswer', 'correct_answer', 'solution', 'right']);
    let accepted: string[] = [];
    const acc = pick(item, ['accepted', 'acceptedAnswers', 'accepted_answers']);
    if (Array.isArray(acc)) accepted = acc.map((a) => plain(String(a))).filter(Boolean);
    if (choices.length && answer < 0 && ans !== undefined) {
      if (typeof ans === 'number') {
        // A number is a choice's text when one matches ("answer": 56), else a 0-based index like answerIndex.
        const asText = choices.findIndex((c) => norm(c) === String(ans));
        answer = asText >= 0 ? asText : ans;
      } else answer = answerToIndex(String(ans), choices);
    }
    if (!choices.length && !accepted.length && ans !== undefined) {
      accepted = Array.isArray(ans) ? ans.map((a) => plain(String(a))).filter(Boolean) : splitAccepted(String(ans));
    }
    if (answer >= choices.length) answer = -1;
    const r = finish(i + 1, {
      prompt, choices, answer, accepted,
      subject: plain(String(pick(item, ['subject', 'topic', 'category']) ?? topSubject ?? d.subject)),
      difficulty: difficultyOf(pick(item, ['difficulty', 'level']), d.difficulty),
    });
    if (typeof r === 'string') out.problems.push(r);
    else out.questions.push(r);
  });
  return out;
}

// ---------------------------------------------------------------- Markdown / plain text

interface Draft {
  prompt: string;
  /** Numbered or "Q:"-prefixed. Unmarked text with no choices or answer is chatter ("Here is your quiz!"), not a question. */
  marked: boolean;
  choices: string[];
  right: number;
  answer: string | null;
  subject: string | null;
  difficulty: Difficulty | null;
}

const RE = {
  // "1. ", "1) ", "Q1: ", "Question 1 - ", "**1.** ", "### 1. "
  numbered: /^(?:#{1,6}\s*)?(?:\*\*)?(?:q(?:uestion)?\s*)?\d{1,3}\s*(?:[.):\-–]|\*\*)\s*(?:\*\*)?\s*(.*)$/i,
  qPrefix: /^(?:#{1,6}\s*)?(?:\*\*)?q(?:uestion)?\s*(?:\*\*)?\s*[:.]\s*(?:\*\*)?\s*(.+)$/i,
  // "A) 56", "a. 56", "(A) 56", "- A) 56", "- [x] 56", "- 56"
  option: /^(?:[-*+•]\s+)?(?:\[([ xX✓✔])\]\s*)?(?:\(?([a-fA-F])[).:\]]\s+)?(.+)$/,
  lettered: /^(?:[-*+•]\s+)?(?:\[[ xX✓✔]\]\s*)?\(?[a-fA-F][).:\]]\s+\S/,
  bullet: /^(?:[-*+•]\s+)(?:\[[ xX✓✔]\]\s*)?\S/,
  answer: /^(?:\*\*)?(?:correct\s+|right\s+)?(?:answers?|ans|solution|key)\s*(?:\*\*)?\s*[:=：\-–]\s*(?:\*\*)?\s*(.+)$/i,
  subject: /^(?:\*\*)?(?:subject|topic|category)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+)$/i,
  difficulty: /^(?:\*\*)?(?:difficulty|level)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+)$/i,
  ignore: /^(?:\*\*)?(?:explanation|why|reason|hint|note)s?\s*(?:\*\*)?\s*[:：]/i,
  heading: /^#{1,6}\s+(.+)$/,
  correctMark: /\s*(?:\(correct\)|\[correct\]|✓|✔|✅|\*)\s*$/i,
};

function fromText(body: string, d: ImportDefaults): ImportResult {
  const drafts: Draft[] = [];
  let cur: Draft | null = null;
  let section: string | null = null; // a "# Science" heading sets the subject of what follows
  const start = (prompt: string, marked: boolean) => {
    cur = { prompt, marked, choices: [], right: -1, answer: null, subject: null, difficulty: null };
    drafts.push(cur);
  };

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^[-*_=]{3,}$/.test(line)) continue; // blank lines and --- rules
    const c = cur as Draft | null;
    let m: RegExpMatchArray | null;

    if ((m = line.match(RE.answer)) && c) { c.answer = m[1]; continue; }
    if ((m = line.match(RE.subject))) { if (c) c.subject = plain(m[1]); else section = plain(m[1]); continue; }
    if ((m = line.match(RE.difficulty)) && c) { c.difficulty = difficultyOf(plain(m[1]), d.difficulty); continue; }
    if (RE.ignore.test(line)) continue;

    // Choices: lettered lines always; plain bullets only while the question has no answer yet.
    const isLettered = RE.lettered.test(line);
    if (c && c.answer === null && (isLettered || (RE.bullet.test(line) && !RE.numbered.test(line)))) {
      const om = line.match(RE.option)!;
      let text = om[3];
      let right = !!om[1] && om[1] !== ' ';
      const bold = /^\*\*.+\*\*$/.test(text.trim());
      if (RE.correctMark.test(text) && !/\*\*$/.test(text.trim())) { right = true; text = text.replace(RE.correctMark, ''); }
      text = plain(text);
      if (bold && c.right < 0) right = true; // a choice in bold is the marked one
      if (right) c.right = c.choices.length;
      c.choices.push(text);
      continue;
    }

    // A new question: numbered, "Q:"-prefixed, or any text once the last question has choices or an answer.
    const numbered = line.match(RE.numbered);
    const prefixed = line.match(RE.qPrefix);
    if (numbered && numbered[1].trim()) { start(plain(numbered[1]), true); continue; }
    if (prefixed) { start(plain(prefixed[1]), true); continue; }
    const heading = line.match(RE.heading);
    if (heading && !/\?\s*$/.test(heading[1])) { section = plain(heading[1]).slice(0, LIMITS.subject); cur = null; continue; }
    const text = plain(heading ? heading[1] : line);
    if (!c || c.choices.length || c.answer !== null) start(text, false);
    else c.prompt = `${c.prompt} ${text}`.trim(); // the question goes on over several lines
  }

  const out: ImportResult = { questions: [], problems: [] };
  drafts
    .filter((q) => q.marked || q.choices.length || q.answer !== null)
    .forEach((q, i) => {
    let answer = q.right;
    let accepted: string[] = [];
    if (q.answer !== null) {
      if (q.choices.length) {
        const a = answerToIndex(q.answer, q.choices);
        if (a >= 0) answer = a;
      } else accepted = splitAccepted(q.answer);
    }
    const r = finish(i + 1, {
      prompt: q.prompt, choices: q.choices, answer, accepted,
      subject: q.subject ?? section ?? d.subject,
      difficulty: q.difficulty ?? d.difficulty,
    });
    if (typeof r === 'string') out.problems.push(r);
    else out.questions.push(r);
  });
  return out;
}
