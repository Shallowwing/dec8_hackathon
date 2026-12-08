// Every client message is parsed here before it reaches game code. Anything
// with the wrong shape returns null and is dropped. Game rules (can this
// player buy this?) are checked later in Room; this file only checks shape.
import { ABILITY_IDS, SHOP_IDS, type AbilityId, type ShopItemId } from '../../shared/catalog';
import { TURN } from '../../shared/constants';
import { clampPoint, type Beat, type Plan, type Point } from '../../shared/plan';
import type { ClientMsg, Difficulty } from '../../shared/protocol';

/** Largest message we accept, in bytes. A full plan is ~400 bytes. */
export const MAX_MESSAGE_BYTES = 2048;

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
      return name ? { t: 'join', name } : null;
    }
    case 'team':
      return Number.isInteger(m.team) ? { t: 'team', team: m.team as number } : null;
    case 'settings': {
      const out: Extract<ClientMsg, { t: 'settings' }> = { t: 'settings' };
      if (m.maxTurns !== undefined) {
        if (!Number.isInteger(m.maxTurns)) return null;
        out.maxTurns = m.maxTurns as number;
      }
      if (m.teamCount !== undefined) {
        if (!Number.isInteger(m.teamCount)) return null;
        out.teamCount = m.teamCount as number;
      }
      return out;
    }
    case 'start':
      return { t: 'start' };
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
