// The exploit checklist from docs/DESIGN.md, as tests against a real Room.
import { describe, expect, it } from 'vitest';
import { ABILITIES, SHOP } from '../src/shared/catalog';
import { DEAD_REWARD_MULT, LIVING_AP_CAP, POOL_CAP, POOL_RULES, REWARD_AP, SCORE, SNAPSHOT_EVERY, ap, ms2t } from '../src/shared/constants';
import { TeamPool } from '../src/server/dead/TeamPool';
import { teamScores } from '../src/server/round/scoring';
import { kill, liveRoom, planOf } from './helpers';

const sumLedger = (pool: TeamPool) =>
  pool.log.reduce((s, t) => s + (t.kind === 'contribute' ? t.amount : t.kind === 'spend' || t.kind === 'commit' ? -t.amount : 0), 0);

describe('TeamPool', () => {
  it('never goes below zero or above the cap, and the ledger matches the balance', () => {
    const pool = new TeamPool(0);
    pool.contribute('a', POOL_CAP + 50);
    expect(pool.balance).toBe(POOL_CAP);
    expect(pool.spend('a', POOL_CAP + 1, 'x')).toBe(false);
    expect(pool.spend('a', 30, 'x')).toBe(true);
    expect(pool.balance).toBe(sumLedger(pool));
  });

  it('reserved AP cannot be spent by anyone else', () => {
    const pool = new TeamPool(0);
    pool.contribute('a', 100);
    const token = pool.reserve('a', 80, 'vote')!;
    expect(pool.spend('b', 30, 'x')).toBe(false);
    expect(pool.reserve('b', 30, 'x')).toBeNull();
    pool.release(token);
    expect(pool.spend('b', 30, 'x')).toBe(true);
    expect(pool.commit(token, 'a', 'x')).toBe(false); // a released token can't be committed later
  });

  it('rejects fractional and negative amounts', () => {
    const pool = new TeamPool(0);
    expect(() => pool.contribute('a', 1.5)).toThrow();
    expect(() => pool.spend('a', -5, 'x')).toThrow();
  });
});

describe('answer rewards', () => {
  it('a living player earns full AP, a dead player exactly half into the team pool', () => {
    const h = liveRoom();
    const [alive, dead] = h.red;
    expect(h.answer(alive, true)).toMatchObject({ correct: true, reward: ap(REWARD_AP[2]), toPool: false });
    kill(h, dead);
    const r = h.answer(dead, true)!;
    expect(r).toMatchObject({ correct: true, toPool: true });
    expect(r.reward).toBe(ap(REWARD_AP[2]) * DEAD_REWARD_MULT);
    expect(h.room.economy.pool(0).balance).toBe(r.reward);
    expect(h.room.players.get(dead)!.ap).toBe(0);
  });

  it('answering the same question twice pays once', () => {
    const h = liveRoom();
    const id = h.red[0];
    h.ticks(1);
    const q = h.last(id, 'q')!.q;
    h.clock.now += 1000;
    const right = q.choices!.indexOf('right');
    h.room.handle(id, { t: 'q_ans', issueId: q.issueId, choice: right });
    h.room.handle(id, { t: 'q_ans', issueId: q.issueId, choice: right });
    expect(h.all(id, 'q_result')).toHaveLength(1);
    expect(h.room.players.get(id)!.ap).toBe(ap(REWARD_AP[2]));
  });

  it('living AP stops at the cap', () => {
    const h = liveRoom();
    const id = h.red[0];
    for (let i = 0; i < 12; i++) h.answer(id, true);
    expect(h.room.players.get(id)!.ap).toBe(LIVING_AP_CAP);
  });

  it('half of unspent AP moves to the pool on death', () => {
    const h = liveRoom();
    const id = h.red[0];
    h.answer(id, true);
    h.answer(id, true); // 6 AP
    kill(h, id);
    expect(h.room.economy.pool(0).balance).toBe(ap(3));
  });
});

describe('living shop', () => {
  it('a repeated request id buys only once', () => {
    const h = liveRoom();
    const id = h.red[0];
    for (let i = 0; i < 3; i++) h.answer(id, true); // 9 AP
    h.room.players.get(id)!.ammo = 0;
    h.room.handle(id, { t: 'buy', reqId: 'same', item: 'ammo' });
    h.room.handle(id, { t: 'buy', reqId: 'same', item: 'ammo' });
    expect(h.room.players.get(id)!.ammo).toBe(SHOP.ammo.amount);
    expect(h.room.players.get(id)!.ap).toBe(ap(9 - SHOP.ammo.cost));
  });

  it('cannot buy without enough AP, and the eliminated cannot buy at all', () => {
    const h = liveRoom();
    h.room.handle(h.red[0], { t: 'buy', reqId: 'a', item: 'ammo' });
    expect(h.last(h.red[0], 'denied')?.reason).toBe('insufficient_ap');
    kill(h, h.red[1]);
    h.room.handle(h.red[1], { t: 'buy', reqId: 'b', item: 'ammo' });
    expect(h.last(h.red[1], 'denied')?.reason).toBe('eliminated_players_cannot_buy');
  });

  it('resupply only targets a living teammate', () => {
    const h = liveRoom();
    const id = h.red[0];
    for (let i = 0; i < 2; i++) h.answer(id, true);
    h.room.handle(id, { t: 'buy', reqId: 'r1', item: 'resupply', target: h.teal[0] });
    expect(h.last(id, 'denied')?.reason).toBe('invalid_target');
    h.room.handle(id, { t: 'buy', reqId: 'r2', item: 'resupply', target: h.red[1] });
    expect(h.last(id, 'ok')?.detail).toBe('resupply');
  });
});

describe('dead layer', () => {
  /** 3v3 with two red players dead and a filled pool. */
  const setup = () => {
    const h = liveRoom(3);
    const [, d1, d2] = h.red;
    kill(h, d1);
    kill(h, d2);
    h.room.economy.pool(0).contribute(d1, ap(10));
    return { h, d1, d2, ally: h.red[0], enemy: h.teal[0] };
  };

  it('living players cannot cast and dead players cannot plan, move or shoot', () => {
    const { h, d1, ally } = setup();
    h.room.handle(ally, { t: 'cast', reqId: 'c', ability: 'shield', target: ally });
    expect(h.last(ally, 'denied')?.reason).toBe('only_eliminated_players_can_cast');
    h.toStage('plan');
    const p = h.room.players.get(d1)!;
    const before = { x: p.x, y: p.y };
    h.room.handle(d1, { t: 'plan', plan: planOf({ to: [p.x + 100, p.y], shoot: [800, 500] }) });
    expect(h.last(d1, 'denied')?.reason).toBe('not_planning');
    h.toStage('exec');
    h.ticks(30);
    expect({ x: p.x, y: p.y }).toEqual(before);
    expect(h.room.combat.bullets.filter((b) => b.owner === d1)).toHaveLength(0);
  });

  it('no casting while the shooting plays out', () => {
    const { h, d1, ally } = setup();
    h.toStage('exec');
    h.room.handle(d1, { t: 'cast', reqId: 'x', ability: 'haste', target: ally });
    expect(h.last(d1, 'denied')?.reason).toBe('cast_closed');
  });

  it('a team can only cast a limited number of times per turn', () => {
    const { h, d1, d2, ally } = setup();
    h.room.economy.pool(0).contribute(d1, ap(30));
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'haste', target: ally });
    h.room.handle(d2, { t: 'cast', reqId: 'b', ability: 'drain', target: h.teal[0] });
    h.room.handle(d1, { t: 'cast', reqId: 'c', ability: 'root', target: h.teal[1] });
    expect(POOL_RULES.castsPerTurn).toBe(2);
    expect(h.last(d1, 'denied')?.reason).toBe('team_cast_limit');
  });

  it('two dead teammates cannot spend the same AP', () => {
    const { h, d1, d2, ally, enemy } = setup();
    // 10 AP in the pool: an 8 AP drain leaves 2, so the second drain must fail.
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'drain', target: enemy });
    h.room.handle(d2, { t: 'cast', reqId: 'b', ability: 'shield', target: ally });
    expect(h.room.economy.pool(0).balance).toBe(ap(2));
    expect(h.last(d2, 'denied')?.reason).toBe('insufficient_pool');
    expect(h.room.economy.pool(0).balance).toBe(sumLedger(h.room.economy.pool(0)));
  });

  it('blessings only on allies, curses only on enemies', () => {
    const { h, d1, ally, enemy } = setup();
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'shield', target: enemy });
    expect(h.last(d1, 'denied')?.reason).toBe('blessings_target_allies');
    h.room.handle(d1, { t: 'cast', reqId: 'b', ability: 'drain', target: ally });
    expect(h.last(d1, 'denied')?.reason).toBe('curses_target_enemies');
  });

  it('the same enemy cannot be cursed twice in a turn, or in the next turn', () => {
    const { h, d1, enemy } = setup();
    h.room.economy.pool(0).contribute(d1, ap(20));
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'root', target: enemy });
    expect(h.last(d1, 'ok')?.detail).toBe('root');
    h.room.handle(d1, { t: 'cast', reqId: 'b', ability: 'drain', target: enemy });
    expect(h.last(d1, 'denied')?.reason).toBe('target_already_cursed');
    h.toStage('exec');
    h.toStage('quiz'); // turn 2
    h.room.handle(d1, { t: 'cast', reqId: 'c', ability: 'drain', target: enemy });
    expect(h.last(d1, 'denied')?.reason).toBe('target_curse_immune');
    h.toStage('exec');
    h.toStage('quiz'); // turn 3
    h.room.handle(d1, { t: 'cast', reqId: 'd', ability: 'drain', target: enemy });
    expect(h.last(d1, 'ok')?.detail).toBe('drain');
  });

  it('an ability waits its cooldown in turns', () => {
    const { h, d1, ally } = setup();
    h.room.economy.pool(0).contribute(d1, ap(20));
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'doubleShot', target: ally });
    h.toStage('exec');
    h.toStage('quiz');
    h.room.handle(d1, { t: 'cast', reqId: 'b', ability: 'doubleShot', target: ally });
    expect(h.last(d1, 'denied')?.reason).toBe('ability_cooldown');
  });

  it('an open vote is closed and refunded when the shooting starts', () => {
    const { h, d1, enemy } = setup();
    h.room.economy.pool(0).contribute(d1, ap(10));
    h.toStage('plan');
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'fog', target: enemy });
    expect(h.room.votes.get(0)).toBeDefined();
    h.toStage('exec');
    expect(h.room.votes.get(0)).toBeUndefined();
    expect(h.room.economy.pool(0).available()).toBe(ap(20));
  });

  it('an expensive curse needs a vote, and its AP is held while voting', () => {
    const { h, d1, d2, enemy } = setup();
    h.room.economy.pool(0).contribute(d1, ap(ABILITIES.fog.cost - 10)); // exactly the fog cost in total
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'fog', target: enemy });
    expect(h.last(d1, 'ok')?.detail).toBe('vote_opened');
    const pool = h.room.economy.pool(0);
    expect(pool.balance).toBe(ap(ABILITIES.fog.cost));
    expect(pool.available()).toBe(0);
    // While it's held, a teammate can't spend the same AP on something else.
    h.room.handle(d2, { t: 'cast', reqId: 'b', ability: 'drain', target: h.teal[1] });
    expect(h.last(d2, 'denied')?.reason).toBe('insufficient_pool');
    // The second vote passes it (2 of 2 dead teammates).
    h.room.handle(d2, { t: 'vote', voteId: h.room.votes.get(0)!.id, yes: true });
    expect(pool.balance).toBe(0);
    expect(h.room.players.get(enemy)!.effects.fog).toBeDefined();
    expect(pool.balance).toBe(sumLedger(pool));
  });

  it('a vote that times out gives the AP back', () => {
    const { h, d1, enemy } = setup();
    h.room.economy.pool(0).contribute(d1, ap(10));
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'fog', target: enemy });
    h.ticks(ms2t(POOL_RULES.voteDurationMs) + 1);
    const pool = h.room.economy.pool(0);
    expect(h.room.votes.get(0)).toBeUndefined();
    expect(pool.balance).toBe(ap(20));
    expect(pool.available()).toBe(ap(20));
  });

  it('a voter cannot vote twice, and outsiders cannot vote', () => {
    const { h, d1, enemy } = setup();
    h.room.economy.pool(0).contribute(d1, ap(10));
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'fog', target: enemy });
    const voteId = h.room.votes.get(0)!.id;
    h.room.handle(d1, { t: 'vote', voteId, yes: true });
    expect(h.last(d1, 'denied')?.reason).toBe('invalid_vote');
    h.room.handle(h.red[0], { t: 'vote', voteId, yes: true });
    expect(h.last(h.red[0], 'denied')?.reason).toBe('invalid_vote');
  });

  it('fogged players are not sent enemies outside their circle', () => {
    const { h, d1, enemy } = setup();
    h.room.economy.pool(0).contribute(d1, ap(10));
    h.room.handle(d1, { t: 'cast', reqId: 'a', ability: 'fog', target: enemy });
    h.room.handle(h.red[2], { t: 'vote', voteId: h.room.votes.get(0)!.id, yes: true });
    h.ticks(SNAPSHOT_EVERY.still); // the next snapshot while answering
    const snap = h.last(enemy, 'snap')!;
    const reds = snap.players.filter((p) => p.team === 0 && p.alive);
    expect(reds).toHaveLength(0); // red's survivor spawns far away
  });
});

describe('scoring', () => {
  it('a kill is worth 200 and a correct answer 10, for living and dead players alike', () => {
    const h = liveRoom(2);
    const [a, b] = h.red;
    h.room.players.get(a)!.stats.kills = 1;
    h.answer(a, true);
    kill(h, b);
    h.answer(b, true);
    const [red] = teamScores(h.room.players.values(), 2);
    expect(red.total).toBe(SCORE.elimination + 2 * SCORE.correctAnswer);
  });

  it('when one team is left, the higher score wins, even if it is the eliminated team', () => {
    const h = liveRoom(2);
    // Teal answered a lot (5 x 10 = 50); red has nothing yet.
    for (const id of h.teal) h.room.players.get(id)!.stats.correct = 5;
    kill(h, h.teal[0]);
    kill(h, h.teal[1]);
    h.ticks(1);
    expect(h.last(h.red[0], 'end')).toMatchObject({ winner: 1, reason: 'elimination' });
  });

  it('when one team is left with the higher score, it wins', () => {
    const h = liveRoom(2);
    h.room.players.get(h.red[0])!.stats.kills = 2;
    kill(h, h.teal[0]);
    kill(h, h.teal[1]);
    h.ticks(1);
    expect(h.last(h.red[0], 'end')).toMatchObject({ winner: 0, reason: 'elimination' });
  });

  it('equal scores at the end are a draw', () => {
    const h = liveRoom(1);
    kill(h, h.teal[0]);
    h.ticks(1);
    expect(h.last(h.red[0], 'end')).toMatchObject({ winner: null, reason: 'draw' });
  });

  it('the round goes on while two teams are standing when there is no turn limit', () => {
    const h = liveRoom(1);
    expect(h.room.round.maxTurns).toBe(0);
    for (let t = 0; t < 4; t++) {
      h.toStage('exec');
      h.toStage('quiz');
    }
    expect(h.room.round.phase).toBe('live');
    expect(h.room.round.turn).toBe(5);
  });

  it('a team that leaves mid-round ends the round, and leavers are cleared afterwards', () => {
    const h = liveRoom(1);
    h.answer(h.red[0], true);
    h.room.removePlayer(h.teal[0]);
    h.ticks(1);
    expect(h.last(h.red[0], 'end')).toMatchObject({ winner: 0, reason: 'elimination' });
    h.ticks(ms2t(8_000) + 2);
    expect(h.room.round.phase).toBe('lobby');
    expect(h.room.players.has(h.teal[0])).toBe(false);
  });
});
