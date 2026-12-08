import { describe, expect, it } from 'vitest';
import { ARENA, TURN } from '../src/shared/constants';
import { parseClientMsg } from '../src/server/net/validate';

const beat = (o: Record<string, unknown> = {}) => ({ to: null, shoot: null, roll: false, ...o });
const planMsg = (beats: unknown[]) => JSON.stringify({ t: 'plan', plan: beats });

describe('message validation', () => {
  it.each([
    ['not json', '{'],
    ['unknown type', '{"t":"give_me_ap"}'],
    ['old real-time input', '{"t":"input","i":{"seq":1,"mx":1,"my":0,"aim":0,"fire":true,"sprint":false,"roll":false}}'],
    ['asking for a question (they are forced)', '{"t":"q_req","difficulty":1}'],
    ['bad difficulty', '{"t":"difficulty","difficulty":9}'],
    ['unknown shop item', '{"t":"buy","reqId":"a","item":"nuke"}'],
    ['unknown ability', '{"t":"cast","reqId":"a","ability":"instakill","target":"p1"}'],
    ['huge message', `{"t":"join","name":"${'x'.repeat(5000)}"}`],
    ['too many beats', planMsg(Array.from({ length: TURN.beats + 1 }, () => beat()))],
    ['a beat with a string coordinate', planMsg([beat({ to: ['1', 2] })])],
    ['a beat with three coordinates', planMsg([beat({ shoot: [1, 2, 3] })])],
    ['a beat without roll', planMsg([{ to: null, shoot: null }])],
    ['ready that is not a boolean', '{"t":"ready","ready":"yes"}'],
  ])('drops %s', (_, raw) => expect(parseClientMsg(raw)).toBeNull());

  it('clamps plan points into the arena and fills missing beats', () => {
    const m = parseClientMsg(planMsg([beat({ to: [-50, 99999], shoot: [5, 5] })]));
    expect(m?.t).toBe('plan');
    if (m?.t !== 'plan') return;
    expect(m.plan).toHaveLength(TURN.beats);
    expect(m.plan[0].to).toEqual([0, ARENA.h]);
    expect(m.plan[4]).toEqual({ to: null, shoot: null, roll: false });
  });

  it('a roll with nowhere to go is dropped', () => {
    const m = parseClientMsg(planMsg([beat({ roll: true })]));
    expect(m?.t === 'plan' && m.plan[0].roll).toBe(false);
  });

  it('cleans player names', () => {
    expect(parseClientMsg('{"t":"join","name":"  Ann\\u0000ie  ","code":"ABCDE"}')).toEqual({ t: 'join', name: 'Annie', code: 'ABCDE' });
    expect(parseClientMsg('{"t":"join","name":"   ","code":"ABCDE"}')).toBeNull();
  });
});
