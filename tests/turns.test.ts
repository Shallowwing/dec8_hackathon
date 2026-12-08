// The turn structure: forced answering, secret planning, simultaneous shooting.
import { describe, expect, it } from 'vitest';
import { ABILITIES } from '../src/shared/catalog';
import { ACTION_COST, KILL_AP, PLAYER, QUESTIONS, SCORE, SNAPSHOT_EVERY, TURN, ap, ms2t } from '../src/shared/constants';
import { budgetPlan, simulatePlan } from '../src/shared/plan';
import { STAGE_TICKS } from '../src/server/round/RoundManager';
import { kill, liveRoom, planOf } from './helpers';

describe('answer stage (forced)', () => {
  it('every player gets a question without asking, living and dead', () => {
    const h = liveRoom();
    kill(h, h.red[1]);
    h.ticks(1);
    for (const id of [...h.red, ...h.teal]) expect(h.last(id, 'q')).toBeDefined();
  });

  it('the next question comes right after a correct answer', () => {
    const h = liveRoom();
    const id = h.red[0];
    const first = h.answer(id, true)!;
    expect(first.correct).toBe(true);
    const n = h.all(id, 'q').length;
    h.ticks(ms2t(QUESTIONS.nextDelayMs) + 1);
    expect(h.all(id, 'q').length).toBe(n + 1);
  });

  it('a wrong answer costs time before the next question', () => {
    const h = liveRoom();
    const id = h.red[0];
    h.answer(id, false);
    const n = h.all(id, 'q').length;
    h.ticks(ms2t(QUESTIONS.wrongLockoutMs) - 10);
    expect(h.all(id, 'q').length).toBe(n);
    h.ticks(15);
    expect(h.all(id, 'q').length).toBe(n + 1);
  });

  it('there is no way to ask for or skip questions; answering outside the stage is denied', () => {
    const h = liveRoom();
    const id = h.red[0];
    h.toStage('plan');
    const q = h.last(id, 'q')!;
    h.room.handle(id, { t: 'q_ans', issueId: q.q.issueId, choice: 0 });
    expect(h.last(id, 'denied')?.reason).toBe('not_answer_stage');
  });

  it('a question still open when the stage ends is cancelled, not counted wrong', () => {
    const h = liveRoom();
    const id = h.red[0];
    h.ticks(STAGE_TICKS.quiz - 30);
    const open = h.last(id, 'q')!;
    const wrong = h.room.players.get(id)!.stats.wrong;
    expect(h.room.questions.hasActive(id)).toBe(true);
    h.toStage('plan');
    expect(h.last(id, 'q_cancel')?.issueId).toBe(open.q.issueId);
    expect(h.room.players.get(id)!.stats.wrong).toBe(wrong);
  });

  it('players choose the difficulty of their next question', () => {
    const qs = [
      ...Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, difficulty: 1 as const })),
      ...Array.from({ length: 10 }, (_, i) => ({ id: `h${i}`, difficulty: 3 as const })),
    ].map((o) => ({ ...makeQ(o.id), difficulty: o.difficulty }));
    const h = liveRoom(1, qs);
    const id = h.red[0];
    h.room.handle(id, { t: 'difficulty', difficulty: 3 });
    h.answer(id, true);
    h.ticks(ms2t(QUESTIONS.nextDelayMs) + 1);
    expect(h.last(id, 'q')!.q.difficulty).toBe(3);
  });
});

describe('plan stage', () => {
  it('plans are only accepted while planning, and only from living players', () => {
    const h = liveRoom();
    const [a, b] = h.red;
    h.room.handle(a, { t: 'plan', plan: planOf({ to: [200, 500] }) });
    expect(h.last(a, 'denied')?.reason).toBe('not_planning');
    h.toStage('plan');
    kill(h, b);
    h.room.handle(b, { t: 'plan', plan: planOf({ to: [200, 500] }) });
    expect(h.last(b, 'denied')?.reason).toBe('not_planning');
  });

  it('teammates see each other’s plans; enemies never do', () => {
    const h = liveRoom();
    h.toStage('plan');
    h.room.players.get(h.red[0])!.ap = ap(5);
    const plan = planOf({ to: [300, 300] });
    h.room.handle(h.red[0], { t: 'plan', plan });
    h.ticks(SNAPSHOT_EVERY.still); // the next planning snapshot
    const allySnap = h.last(h.red[1], 'snap')!;
    const enemySnap = h.last(h.teal[0], 'snap')!;
    expect(allySnap.allyPlans.find((a) => a.id === h.red[0])?.plan).toEqual(plan);
    expect(enemySnap.allyPlans.some((a) => a.id === h.red[0])).toBe(false);
  });

  it('starts shooting early when every living player is ready', () => {
    const h = liveRoom(1);
    h.toStage('plan');
    for (const id of [...h.red, ...h.teal]) h.room.handle(id, { t: 'ready', ready: true });
    h.ticks(1);
    expect(h.room.round.stage).toBe('exec');
  });

  it('changing your plan takes your ready flag back', () => {
    const h = liveRoom(1);
    h.toStage('plan');
    h.room.handle(h.red[0], { t: 'ready', ready: true });
    h.room.handle(h.red[0], { t: 'plan', plan: planOf({ to: [200, 500] }) });
    expect(h.room.players.get(h.red[0])!.ready).toBe(false);
  });
});

describe('shooting stage', () => {
  /** Two players in open floor, in the plan stage. */
  const duel = () => {
    const h = liveRoom(1);
    h.toStage('plan');
    const red = h.room.players.get(h.red[0])!;
    const teal = h.room.players.get(h.teal[0])!;
    // Plenty of AP, so plans in these tests run in full.
    Object.assign(red, { x: 700, y: 900, ap: ap(20) });
    Object.assign(teal, { x: 900, y: 900, ap: ap(20) });
    return { h, red, teal };
  };
  const runExec = (h: ReturnType<typeof duel>['h']) => {
    h.toStage('exec');
    h.ticks(STAGE_TICKS.exec);
  };

  it('players end exactly where the planner preview says', () => {
    const { h, red } = duel();
    const plan = planOf({ to: [760, 820] }, { to: [600, 700], roll: true }, {}, { to: [640, 760], shoot: [900, 900] });
    const preview = simulatePlan({ x: red.x, y: red.y }, plan, { canRoll: true, speedMult: 1 });
    h.room.handle(red.id, { t: 'plan', plan });
    runExec(h);
    const end = preview.beatStarts.at(-1)!;
    expect(red.x).toBeCloseTo(end.x, 6);
    expect(red.y).toBeCloseTo(end.y, 6);
  });

  it('one hit kills: the killer gets 2 AP and 200 score, and the last team left ends the round', () => {
    const { h, red, teal } = duel();
    const apBefore = red.ap;
    h.room.handle(red.id, { t: 'plan', plan: planOf({ shoot: [900, 900] }) });
    runExec(h);
    expect(teal.alive).toBe(false);
    expect(red.ammo).toBe(PLAYER.startAmmo - 1);
    expect(red.ap - apBefore).toBe(KILL_AP - ACTION_COST.shot);
    expect(h.last(red.id, 'end')).toMatchObject({ winner: 0, reason: 'elimination' });
    expect(h.last(red.id, 'end')!.players.find((p) => p.id === red.id)!.score).toBe(SCORE.elimination);
  });

  it('no ammo, no bullet', () => {
    const { h, red, teal } = duel();
    red.ammo = 0;
    h.room.handle(red.id, { t: 'plan', plan: planOf({ shoot: [900, 900] }) });
    runExec(h);
    expect(teal.hp).toBe(PLAYER.maxHp);
  });

  it('a rolling player is not hit, a player who walks out of the line is not hit', () => {
    const { h, red, teal } = duel();
    h.room.handle(red.id, { t: 'plan', plan: planOf({ shoot: [900, 900] }) });
    h.toStage('exec');
    // Hold the target in a roll on the spot while the bullet passes.
    Object.assign(teal, { rollTicks: 999, rollDx: 0, rollDy: 0 });
    h.ticks(STAGE_TICKS.exec);
    expect(teal.hp).toBe(PLAYER.maxHp);
    expect(h.all(red.id, 'ev').flatMap((m) => m.list).some((e) => e.k === 'dodge')).toBe(true);
  });

  it('walking out of the line of fire avoids the shot', () => {
    const { h, red, teal } = duel();
    h.room.handle(red.id, { t: 'plan', plan: planOf({ shoot: [900, 900] }) });
    // Step down out of the line (there is a wall just above at y 840-870).
    h.room.handle(teal.id, { t: 'plan', plan: planOf({ to: [900, 984] }) });
    runExec(h);
    expect(teal.hp).toBe(PLAYER.maxHp);
  });

  it('a shield blocks two bullets, then the third hits', () => {
    const { h, red, teal } = duel();
    red.ammo = 3;
    teal.effects.shield = { by: 'x', charges: 2 };
    h.room.handle(red.id, { t: 'plan', plan: planOf({ shoot: [900, 900] }, { shoot: [900, 900] }, { shoot: [900, 900] }) });
    runExec(h);
    expect(teal.alive).toBe(false);
    expect(h.all(red.id, 'ev').flatMap((m) => m.list).filter((e) => e.k === 'blocked')).toHaveLength(2);
  });

  it('walls stop planned shots', () => {
    const { h, red, teal } = duel();
    Object.assign(red, { x: 700, y: 500 });
    Object.assign(teal, { x: 900, y: 500 });
    h.room.handle(red.id, { t: 'plan', plan: planOf({ shoot: [900, 500] }) });
    runExec(h);
    expect(teal.hp).toBe(PLAYER.maxHp);
  });

  it('effects end with the shooting stage and the next turn starts with answering', () => {
    const { h, teal } = duel();
    teal.effects.haste = { by: 'x' };
    runExec(h);
    h.ticks(1);
    expect(h.room.round.stage).toBe('quiz');
    expect(h.room.round.turn).toBe(2);
    expect(teal.effects).toEqual({});
  });

  it('after the last turn the score decides', () => {
    const h = liveRoom(1);
    h.room.round.maxTurns = 1;
    h.room.players.get(h.red[0])!.stats.correct = 2;
    h.toStage('exec');
    h.ticks(STAGE_TICKS.exec + 1);
    expect(h.last(h.red[0], 'end')).toMatchObject({ winner: 0, reason: 'time' });
  });

  it('a curse cast while planning (Anchor) stops the target rolling', () => {
    const h = liveRoom(2);
    h.toStage('plan');
    const [, dead] = h.red;
    kill(h, dead);
    h.room.economy.pool(0).contribute(dead, ap(ABILITIES.root.cost));
    const teal = h.room.players.get(h.teal[0])!;
    h.room.handle(dead, { t: 'cast', reqId: 'r', ability: 'root', target: teal.id });
    expect(teal.effects.root).toBeDefined();
    const start = { x: teal.x, y: teal.y };
    const plan = planOf({ to: [teal.x, teal.y - 200], roll: true });
    h.room.handle(teal.id, { t: 'plan', plan });
    h.toStage('exec');
    h.ticks(TURN.beatTicks);
    // Walked, not rolled: no further than a sprinting walk in one beat.
    const walk = PLAYER.speed * PLAYER.sprintMult * (TURN.beatTicks / 30);
    expect(start.y - teal.y).toBeLessThanOrEqual(walk + 0.01);
  });
});

function makeQ(id: string) {
  return {
    id, type: 'mcq' as const, prompt: `Q ${id}?`, choices: ['right', 'w1', 'w2'], answerIndex: 0,
    subject: 'S', topic: 'T', curriculum: 'C', difficulty: 2 as const,
    source: { name: 'x' }, verified: { by: 'y', at: '2026-01-01' },
  };
}

describe('action costs', () => {
  const plan = () => planOf({ to: [760, 900], shoot: [900, 600] }, { to: [800, 900] }, { shoot: [900, 600] });

  it('moving costs 1 AP per beat and a shot 3 AP, charged when shooting starts', () => {
    const h = liveRoom(1);
    h.toStage('plan');
    const red = h.room.players.get(h.red[0])!;
    red.ap = ap(10);
    h.room.handle(red.id, { t: 'plan', plan: plan() });
    expect(red.ap).toBe(ap(10)); // nothing is spent while planning
    h.toStage('exec');
    // 2 moves + 2 shots = 2 + 6 = 8 AP.
    expect(red.ap).toBe(ap(2));
  });

  it('what you cannot pay for is dropped, beat by beat in order', () => {
    const b = budgetPlan(plan(), ap(5), 5);
    // Beat 1: move (1) + shot (3) = 4. Beat 2: move (1) = 5. Beat 3: shot (3) can't be paid.
    expect(b.cost).toBe(ap(5));
    expect(b.dropped).toBe(1);
    expect(b.plan[2].shoot).toBeNull();
    expect(b.plan[0].shoot).not.toBeNull();
  });

  it('a dropped move takes its roll with it, and staying still is free', () => {
    const b = budgetPlan(planOf({ to: [760, 900], roll: true }, {}, {}), 0, 3);
    expect(b.cost).toBe(0);
    expect(b.plan[0]).toEqual({ to: null, shoot: null, roll: false });
  });

  it('shots with no ammo left cost nothing', () => {
    const b = budgetPlan(planOf({ shoot: [1, 1] }, { shoot: [1, 1] }), ap(20), 1);
    expect(b.cost).toBe(ACTION_COST.shot);
  });

  it('the plan is priced again at the start of shooting if AP dropped since', () => {
    const h = liveRoom(1);
    h.toStage('plan');
    const red = h.room.players.get(h.red[0])!;
    red.ap = ap(10);
    h.room.handle(red.id, { t: 'plan', plan: plan() });
    red.ap = ap(1); // e.g. spent in the shop, or AP Drain
    h.toStage('exec');
    expect(red.ap).toBe(0);
    expect(red.plan[0].to).not.toBeNull();
    expect(red.plan[0].shoot).toBeNull();
    expect(h.last(red.id, 'denied')).toMatchObject({ action: 'plan', reason: 'plan_trimmed' });
  });

  it('Ammo gives 2 bullets for 3 AP', () => {
    const h = liveRoom(1);
    h.toStage('plan');
    const red = h.room.players.get(h.red[0])!;
    red.ap = ap(3);
    h.room.handle(red.id, { t: 'buy', reqId: 'r1', item: 'ammo' });
    expect(red.ammo).toBe(PLAYER.startAmmo + 2);
    expect(red.ap).toBe(0);
  });
});

describe('snapshot rate', () => {
  // Snapshots are most of the server's traffic: send few while nothing moves.
  it('sends 5 a second while answering and planning, 15 while shooting, and one at once on a stage change', () => {
    const h = liveRoom();
    const id = h.red[0];
    const count = () => h.all(id, 'snap').length;

    let before = count();
    h.ticks(30);
    expect(count() - before).toBe(30 / SNAPSHOT_EVERY.still);

    h.toStage('plan');
    expect(h.last(id, 'snap')!.stage).toBe('plan'); // sent on the tick the stage changed
    before = count();
    h.ticks(30);
    expect(count() - before).toBe(30 / SNAPSHOT_EVERY.still);

    h.toStage('exec');
    expect(h.last(id, 'snap')!.stage).toBe('exec');
    before = count();
    h.ticks(30);
    expect(count() - before).toBe(30 / SNAPSHOT_EVERY.moving);
  });
});
