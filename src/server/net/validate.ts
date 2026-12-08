// Every client message is parsed here before it reaches game code. Anything
// with the wrong shape returns null and is dropped. Game rules (can this
// player buy this?) are checked later in Room; this file only checks shape.
import { ABILITY_IDS, SHOP_IDS, type AbilityId, type ShopItemId } from '../../shared/catalog';
import { TURN } from '../../shared/constants';
import { clampPoint, type Beat, type Plan, type Point } from '../../shared/plan';
import { QUESTION_LIMITS, type ClientMsg, type CustomQuestionInput, type Difficulty, type GameSettings } from '../../shared/protocol';

/** Largest message we accept, in bytes. A full plan is ~400 bytes; a teacher's question with code up to ~5 KB. */
export const MAX_MESSAGE_BYTES = 8192;

/** Game codes: 5 characters, no 0/O/1/I/L so they're easy to read off a board. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

/** Codes are typed by students: accept lower case and stray spaces. */
export function cleanCode(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 20) return null;
  const c = v.replace(/\s+/g, '').toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isId = (v: unknown, max = 64): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[\w-]+$/.test(v);

/** Control characters, zero-width characters and bidi overrides. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g;

/** Trims a display name to 1-16 visible characters with no control characters. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFKC').replace(CONTROL_CHARS, '').trim();
  const chars = [...s].slice(0, 16).join('');
  return chars.length ? chars : null;
}

const isDiff = (v: unknown): v is Difficulty => v === 1 || v === 2 || v === 3;

/** Plain text from a teacher: control characters removed, trimmed, length-capped. */
function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFKC').replace(CONTROL_CHARS, ' ').trim();
  return s.length && s.length <= max ? s : null;
}

/**
 * A teacher's question text, which may run over several lines and hold code:
 * line breaks and indentation are kept (tabs become 4 spaces), every other
 * control character goes, and runs of blank lines are squeezed.
 */
export function cleanMultiline(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .split('\n')
    .map((line) => line.replace(CONTROL_CHARS, ' ').replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
  return s.trim().length && s.length <= max ? s : null;
}

function parseCustomQuestion(v: unknown): CustomQuestionInput | null {
  if (!isObj(v) || (v.type !== 'mcq' && v.type !== 'short') || !isDiff(v.difficulty)) return null;
  const prompt = cleanMultiline(v.prompt, QUESTION_LIMITS.prompt);
  const subject = cleanText(v.subject, QUESTION_LIMITS.subject);
  if (!prompt || !subject) return null;
  const list = (x: unknown, max: number): string[] | null => {
    if (!Array.isArray(x) || x.length > max) return null;
    const out = x.map((s) => cleanText(s, QUESTION_LIMITS.choice));
    return out.every((s): s is string => s !== null) ? out : null;
  };
  if (v.type === 'mcq') {
    const choices = list(v.choices, QUESTION_LIMITS.choices);
    if (!choices || !Number.isInteger(v.answerIndex)) return null;
    return { type: 'mcq', prompt, subject, difficulty: v.difficulty, choices, answerIndex: v.answerIndex as number };
  }
  const accepted = list(v.accepted, QUESTION_LIMITS.accepted);
  return accepted ? { type: 'short', prompt, subject, difficulty: v.difficulty, accepted } : null;
}

function parseSettings(v: unknown): Partial<GameSettings> | null {
  if (!isObj(v)) return null;
  const out: Partial<GameSettings> = {};
  if (v.mode !== undefined) {
    if (v.mode !== 'teams' && v.mode !== 'solo') return null;
    out.mode = v.mode;
  }
  for (const k of ['teamCount', 'maxTurns'] as const) {
    if (v[k] === undefined) continue;
    if (!Number.isInteger(v[k])) return null;
    out[k] = v[k] as number;
  }
  return out;
}

function parsePoint(v: unknown): Point | null | undefined {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length !== 2 || !isFiniteNum(v[0]) || !isFiniteNum(v[1])) return undefined;
  return clampPoint(v[0], v[1]);
}

/** A plan: up to TURN.beats beats. Missing beats are filled with "stay put". */
function parsePlan(v: unknown): Plan | null {
  if (!Array.isArray(v) || v.length > TURN.beats) return null;
  const out: Beat[] = [];
  for (const b of v) {
    if (!isObj(b) || typeof b.roll !== 'boolean') return null;
    const to = parsePoint(b.to);
    const shoot = parsePoint(b.shoot);
    if (to === undefined || shoot === undefined) return null;
    out.push({ to, shoot, roll: b.roll && to !== null });
  }
  while (out.length < TURN.beats) out.push({ to: null, shoot: null, roll: false });
  return out;
}

export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m) || typeof m.t !== 'string') return null;

  switch (m.t) {
    case 'join': {
      const name = cleanName(m.name);
      const code = cleanCode(m.code);
      return name && code ? { t: 'join', name, code } : null;
    }
    case 'team':
      return Number.isInteger(m.team) ? { t: 'team', team: m.team as number } : null;

    // ---- teacher ----
    case 'teach_create':
      if (m.password !== undefined && (typeof m.password !== 'string' || m.password.length > 200)) return null;
      return { t: 'teach_create', ...(m.password !== undefined ? { password: m.password as string } : {}) };
    case 'teach_join': {
      const code = cleanCode(m.code);
      return code && isId(m.key, 64) ? { t: 'teach_join', code, key: m.key } : null;
    }
    case 'teach_settings': {
      const out: Extract<ClientMsg, { t: 'teach_settings' }> = { t: 'teach_settings' };
      if (m.settings !== undefined) {
        const s = parseSettings(m.settings);
        if (!s) return null;
        out.settings = s;
      }
      if (m.subjects !== undefined) {
        if (m.subjects === null) out.subjects = null;
        else {
          if (!Array.isArray(m.subjects) || m.subjects.length > 50) return null;
          const subs = m.subjects.map((s) => cleanText(s, 80));
          if (!subs.every((s): s is string => s !== null)) return null;
          out.subjects = subs;
        }
      }
      if (m.questionSet !== undefined) {
        if (m.questionSet !== 'bank' && m.questionSet !== 'custom' && m.questionSet !== 'both') return null;
        out.questionSet = m.questionSet;
      }
      return out;
    }
    case 'teach_add_q': {
      const q = parseCustomQuestion(m.q);
      return q ? { t: 'teach_add_q', q } : null;
    }
    case 'teach_del_q':
      return isId(m.id) ? { t: 'teach_del_q', id: m.id } : null;
    case 'teach_start':
    case 'teach_stop':
      return { t: m.t };
    case 'teach_shuffle':
      if (m.by !== undefined && m.by !== 'random' && m.by !== 'score') return null;
      return { t: 'teach_shuffle', ...(m.by ? { by: m.by as 'random' | 'score' } : {}) };
    case 'teach_kick':
      return isId(m.id) ? { t: 'teach_kick', id: m.id } : null;
    case 'teach_team':
      return isId(m.id) && Number.isInteger(m.team) ? { t: 'teach_team', id: m.id, team: m.team as number } : null;
    case 'difficulty':
      return m.difficulty === 1 || m.difficulty === 2 || m.difficulty === 3
        ? { t: 'difficulty', difficulty: m.difficulty as Difficulty }
        : null;
    case 'plan': {
      const plan = parsePlan(m.plan);
      return plan ? { t: 'plan', plan } : null;
    }
    case 'ready':
      return typeof m.ready === 'boolean' ? { t: 'ready', ready: m.ready } : null;
    case 'q_ans': {
      if (!isId(m.issueId)) return null;
      const out: Extract<ClientMsg, { t: 'q_ans' }> = { t: 'q_ans', issueId: m.issueId };
      if (m.choice !== undefined) {
        if (!Number.isInteger(m.choice)) return null;
        out.choice = m.choice as number;
      }
      if (m.text !== undefined) {
        if (typeof m.text !== 'string' || m.text.length > 200) return null;
        out.text = m.text;
      }
      return out;
    }
    case 'buy': {
      if (!isId(m.reqId, 40) || !SHOP_IDS.includes(m.item as ShopItemId)) return null;
      if (m.target !== undefined && !isId(m.target)) return null;
      return { t: 'buy', reqId: m.reqId, item: m.item as ShopItemId, ...(m.target ? { target: m.target as string } : {}) };
    }
    case 'cast':
      if (!isId(m.reqId, 40) || !ABILITY_IDS.includes(m.ability as AbilityId) || !isId(m.target)) return null;
      return { t: 'cast', reqId: m.reqId, ability: m.ability as AbilityId, target: m.target };
    case 'vote':
      if (!isId(m.voteId) || typeof m.yes !== 'boolean') return null;
      return { t: 'vote', voteId: m.voteId, yes: m.yes };
    case 'ping':
      return isFiniteNum(m.ts) ? { t: 'ping', ts: m.ts } : null;
    default:
      return null;
  }
}
