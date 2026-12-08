// Teacher-run games: codes, many games at once, teacher-only controls, solo
// mode and the teacher's own questions.
import { describe, expect, it } from 'vitest';
import { ARENA, MAX_PLAYERS, PLAYER, ROUND, ms2t } from '../src/shared/constants';
import { WALLS, soloSpawn, spawnPoint } from '../src/shared/map';
import type { CustomQuestionInput, ServerMsg } from '../src/shared/protocol';
import { CODE_ALPHABET, CODE_LENGTH, cleanCode, parseClientMsg } from '../src/server/net/validate';
import { GameRegistry } from '../src/server/rooms/GameRegistry';
import { IDLE_GAME_MS } from '../src/server/rooms/Game';
import type { Question } from '../src/server/questions/types';
import { makeQuestion } from './helpers';

function setup(bankQuestions: Question[] = Array.from({ length: 30 }, (_, i) => makeQuestion(`q${i}`))) {
  const inbox = new Map<string, ServerMsg[]>();
  const disconnected: string[] = [];
  const clock = { now: 1_000_000 };
  let n = 0;
  const reg = new GameRegistry(
    {
      send: (id, msg) => {
        if (!inbox.has(id)) inbox.set(id, []);
        inbox.get(id)!.push(msg);
      },
      disconnect: (id) => disconnected.push(id),
      bank: { eligible: () => bankQuestions, curriculum: () => null },
      nowMs: () => clock.now,
      rng: () => 0.42,
    },
    // Predictable codes for the tests.
    () => ['ABCDE', 'FGHJK', 'MNPQR'][n++ % 3],
  );
  const last = <T extends ServerMsg['t']>(id: string, t: T) =>
    (inbox.get(id) ?? []).filter((m): m is Extract<ServerMsg, { t: T }> => m.t === t).at(-1);
  const tick = (k: number) => {
    for (let i = 0; i < k; i++) {
      clock.now += 1000 / 30;
      reg.update();
    }
  };
  return { reg, inbox, last, tick, clock, disconnected };
}

const mcq = (over: Partial<CustomQuestionInput> = {}): CustomQuestionInput => ({
  type: 'mcq', prompt: 'What is 7 x 8?', choices: ['56', '54', '64'], answerIndex: 0, subject: 'Maths', difficulty: 2, ...over,
});

describe('game codes', () => {
  it('codes are 5 easy-to-read characters, and students can type them in lower case', () => {
    expect(CODE_LENGTH).toBe(5);
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/);
    expect(cleanCode(' abc de ')).toBe('ABCDE');
    expect(cleanCode('ABC0E')).toBeNull();
    expect(cleanCode('ABCD')).toBeNull();
  });

  it('a student must give a valid code to join', () => {
    expect(parseClientMsg('{"t":"join","name":"Ann"}')).toBeNull();
    expect(parseClientMsg('{"t":"join","name":"Ann","code":"no!"}')).toBeNull();
    expect(parseClientMsg('{"t":"join","name":"Ann","code":"abcde"}')).toEqual({ t: 'join', name: 'Ann', code: 'ABCDE' });
  });

  it('several games run at once, each with its own code and players', () => {
    const { reg, tick } = setup();
    const a = reg.create()!;
    const b = reg.create()!;
    expect(a.code).not.toBe(b.code);
    expect(reg.get(a.code)).toBe(a);
    a.room.addPlayer('s1', 'Ann');
    b.room.addPlayer('s2', 'Bo');
    expect([...a.room.players.keys()]).toEqual(['s1']);
    expect([...b.room.players.keys()]).toEqual(['s2']);
    tick(3);
    expect(a.room.tick).toBe(3);
    expect(b.room.tick).toBe(3);
  });

  it('a code collision picks another code', () => {
    let calls = 0;
    const reg = new GameRegistry(
      { send: () => {}, disconnect: () => {}, bank: { eligible: () => [], curriculum: () => null } },
      () => (calls++ < 3 ? 'ABCDE' : 'FGHJK'),
    );
    expect(reg.create()!.code).toBe('ABCDE');
    expect(reg.create()!.code).toBe('FGHJK');
  });

  it('the teacher can rejoin only with the right key', () => {
    const { reg, last } = setup();
    const g = reg.create()!;
    g.attachTeacher('t1');
    const key = last('t1', 'teacher')!.key;
    expect(key.length).toBeGreaterThanOrEqual(20);
    expect(g.keyMatches(key)).toBe(true);
    expect(g.keyMatches(key.slice(1) + 'x')).toBe(false);
    expect(g.keyMatches('short')).toBe(false);
  });

  it('empty games are cleaned up after a while; games with people stay', () => {
    const { reg, tick, clock } = setup();
    const empty = reg.create()!;
    const busy = reg.create()!;
    busy.room.addPlayer('s1', 'Ann');
    clock.now += IDLE_GAME_MS + 1;
    tick(1);
    expect(reg.get(empty.code)).toBeUndefined();
    expect(reg.get(busy.code)).toBe(busy);
  });
});

describe('teacher controls', () => {
  function lobby(n = 4) {
    const s = setup();
    const g = s.reg.create()!;
    g.attachTeacher('t1');
    for (let i = 0; i < n; i++) g.room.addPlayer(`s${i}`, `S${i}`);
    return { ...s, g };
  }

  it('students cannot start the game or change settings: those messages do not exist for them', () => {
    expect(parseClientMsg('{"t":"start"}')).toBeNull();
    expect(parseClientMsg('{"t":"settings","maxTurns":5}')).toBeNull();
  });

  it('the teacher starts the game; students land in the round', () => {
    const { g, tick } = lobby();
    g.handleTeacher({ t: 'teach_start' });
    tick(ms2t(ROUND.countdownMs) + 1);
    expect(g.room.round.phase).toBe('live');
    expect([...g.room.players.values()].every((p) => p.inRound && p.alive)).toBe(true);
  });

  it('the lobby tells students whether the teacher is there, and shows the code', () => {
    const { g, last } = lobby(1);
    expect(last('s0', 'lobby')).toMatchObject({ code: g.code, teacherOnline: true });
    g.detachTeacher('t1');
    expect(last('s0', 'lobby')!.teacherOnline).toBe(false);
  });

  it('settings change in the lobby only', () => {
    const { g, last, tick } = lobby();
    g.handleTeacher({ t: 'teach_settings', settings: { maxTurns: 8, teamCount: 3 } });
    expect(g.room.settings).toMatchObject({ maxTurns: 8, teamCount: 3 });
    g.handleTeacher({ t: 'teach_start' });
    tick(2);
    g.handleTeacher({ t: 'teach_settings', settings: { maxTurns: 5 } });
    expect(g.room.settings.maxTurns).toBe(8);
    expect(last('t1', 'denied')).toMatchObject({ action: 'teach_settings', reason: 'round_in_progress' });
  });

  it('stop sends everyone back to the lobby', () => {
    const { g, tick, last } = lobby();
    g.handleTeacher({ t: 'teach_start' });
    tick(ms2t(ROUND.countdownMs) + 5);
    g.handleTeacher({ t: 'teach_stop' });
    expect(g.room.round.phase).toBe('lobby');
    expect([...g.room.players.values()].some((p) => p.inRound)).toBe(false);
    expect(last('s0', 'lobby')!.phase).toBe('lobby');
  });

  it('kick removes the student and closes their connection', () => {
    const { g, disconnected, last } = lobby();
    g.handleTeacher({ t: 'teach_kick', id: 's2' });
    expect(g.room.players.has('s2')).toBe(false);
    expect(disconnected).toEqual(['s2']);
    expect(last('s2', 'denied')).toMatchObject({ reason: 'removed_by_teacher' });
  });

  it('the teacher can move a student and shuffle teams evenly', () => {
    const { g } = lobby(6);
    g.handleTeacher({ t: 'teach_team', id: 's0', team: 1 });
    expect(g.room.players.get('s0')!.team).toBe(1);
    g.handleTeacher({ t: 'teach_settings', settings: { teamCount: 3 } });
    g.handleTeacher({ t: 'teach_shuffle' });
    const counts = [0, 0, 0];
    for (const p of g.room.players.values()) counts[p.team]++;
    expect(counts).toEqual([2, 2, 2]);
  });

  it('the dashboard shows every student with their stats', () => {
    const { g, last } = lobby(2);
    g.sendState();
    const st = last('t1', 'teach_state')!;
    expect(st.code).toBe(g.code);
    expect(st.players.map((p) => p.name).sort()).toEqual(['S0', 'S1']);
    expect(st.questions.count).toBe(30);
  });
});

describe('solo mode', () => {
  it('every student is their own team, spread around the edge, and the highest score wins', () => {
    const { reg, tick, last } = setup();
    const g = reg.create()!;
    g.attachTeacher('t1');
    for (let i = 0; i < 3; i++) g.room.addPlayer(`s${i}`, `S${i}`);
    g.handleTeacher({ t: 'teach_settings', settings: { mode: 'solo' } });
    // Everyone waits together in the lobby.
    expect(new Set([...g.room.players.values()].map((p) => p.team))).toEqual(new Set([0]));
    g.handleTeacher({ t: 'teach_start' });
    tick(ms2t(ROUND.countdownMs) + 1);
    const ps = [...g.room.players.values()];
    expect(new Set(ps.map((p) => p.team)).size).toBe(3);
    expect(g.room.roundTeams).toBe(3);

    // s2 has answered more; s0 and s1 get knocked out. One is left: highest score wins.
    ps[2].stats.correct = 5;
    const kill = (id: string) =>
      (g.room as unknown as { eliminate(p: unknown, k: string | null): void }).eliminate(g.room.players.get(id), null);
    kill('s0');
    tick(1);
    expect(g.room.round.phase).toBe('live');
    kill('s1');
    tick(1);
    expect(last('s0', 'end')).toMatchObject({ winner: ps[2].team, reason: 'elimination' });
    expect(g.lastResult).not.toBeNull();
  });

  it('solo needs two students', () => {
    const { reg, last } = setup();
    const g = reg.create()!;
    g.attachTeacher('t1');
    g.room.addPlayer('s0', 'S0');
    g.handleTeacher({ t: 'teach_settings', settings: { mode: 'solo' } });
    g.handleTeacher({ t: 'teach_start' });
    expect(last('t1', 'denied')).toMatchObject({ reason: 'need_two_players' });
  });

  const clearOfWalls = (p: { x: number; y: number }) => {
    for (const w of WALLS) {
      const cx = Math.max(w.x, Math.min(p.x, w.x + w.w));
      const cy = Math.max(w.y, Math.min(p.y, w.y + w.h));
      expect(Math.hypot(p.x - cx, p.y - cy)).toBeGreaterThan(PLAYER.radius);
    }
    expect(p.x).toBeGreaterThanOrEqual(PLAYER.radius);
    expect(p.y).toBeGreaterThanOrEqual(PLAYER.radius);
    expect(p.x).toBeLessThanOrEqual(ARENA.w - PLAYER.radius);
    expect(p.y).toBeLessThanOrEqual(ARENA.h - PLAYER.radius);
  };
  const apart = (pts: Array<{ x: number; y: number }>, gap: number) => {
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThan(gap);
    }
  };

  it('team spawns are inside the arena, clear of walls, and apart, even with every student on one team', () => {
    // Every team can hold a full game, and two teams' spawns never overlap.
    const all = [0, 1, 2, 3].flatMap((team) => Array.from({ length: MAX_PLAYERS }, (_, i) => spawnPoint(team, i)));
    all.forEach(clearOfWalls);
    apart(all, PLAYER.radius * 2);
    // The arena is point-symmetric, so teams 0/1 and 2/3 mirror each other.
    for (let i = 0; i < MAX_PLAYERS; i++) {
      expect(spawnPoint(1, i)).toEqual({ x: ARENA.w - spawnPoint(0, i).x, y: ARENA.h - spawnPoint(0, i).y });
      expect(spawnPoint(3, i)).toEqual({ x: ARENA.w - spawnPoint(2, i).x, y: ARENA.h - spawnPoint(2, i).y });
    }
  });

  it('solo spawns are inside the arena, clear of walls, and apart from each other for a full game', () => {
    for (let n = 2; n <= MAX_PLAYERS; n++) {
      const pts = Array.from({ length: n }, (_, i) => soloSpawn(i, n));
      pts.forEach(clearOfWalls);
      apart(pts, PLAYER.radius * 3);
    }
    // Two players face each other across the middle, like a duel.
    expect(soloSpawn(0, 2)).toEqual({ x: 80, y: 500 });
    expect(soloSpawn(1, 2)).toEqual({ x: 1520, y: 500 });
  });
});

describe("the teacher's questions", () => {
  function game() {
    const s = setup([
      makeQuestion('m1', { subject: 'Maths' }),
      makeQuestion('s1', { subject: 'Science' }),
      makeQuestion('s2', { subject: 'Science' }),
    ]);
    const g = s.reg.create()!;
    g.attachTeacher('t1');
    return { ...s, g };
  }

  it('a teacher can pick subjects from the bank', () => {
    const { g } = game();
    g.handleTeacher({ t: 'teach_settings', subjects: ['science'] });
    expect(g.questions.eligible().map((q) => q.subject)).toEqual(['Science', 'Science']);
    g.handleTeacher({ t: 'teach_settings', subjects: ['Not a subject'] });
    expect(g.questions.eligible()).toHaveLength(3); // unknown subjects are ignored, so nothing is filtered out
  });

  it('their own questions are checked, added to this game only, and can be the only ones used', () => {
    const { g, reg } = game();
    const other = reg.create()!;
    g.handleTeacher({ t: 'teach_add_q', q: mcq() });
    g.handleTeacher({ t: 'teach_add_q', q: { type: 'short', prompt: 'Capital of France?', accepted: ['Paris'], subject: 'Geography', difficulty: 1 } });
    expect(g.questions.eligible()).toHaveLength(3); // a new game uses the bank (the Fun quiz) until the teacher picks otherwise
    g.handleTeacher({ t: 'teach_settings', questionSet: 'both' });
    expect(g.questions.eligible()).toHaveLength(5);
    expect(other.questions.eligible()).toHaveLength(3);
    g.handleTeacher({ t: 'teach_settings', questionSet: 'custom' });
    expect(g.questions.eligible().map((q) => q.prompt)).toEqual(['What is 7 x 8?', 'Capital of France?']);
    expect(g.state().questions.custom[0]).toMatchObject({ answer: '56', subject: 'Maths' });
  });

  it('a broken question is refused with the reason', () => {
    const { g, last } = game();
    g.handleTeacher({ t: 'teach_add_q', q: mcq({ answerIndex: 7 }) });
    expect(last('t1', 'denied')!.reason).toMatch(/^question_invalid: .*answerIndex/);
    expect(g.questions.custom).toHaveLength(0);
  });

  it('questions can be deleted', () => {
    const { g } = game();
    g.handleTeacher({ t: 'teach_add_q', q: mcq() });
    const id = g.questions.custom[0].id;
    g.handleTeacher({ t: 'teach_del_q', id });
    expect(g.questions.custom).toHaveLength(0);
    expect(g.questions.eligible()).toHaveLength(3);
  });

  it("students get the teacher's questions in the round, without the answer", () => {
    const { g, tick, inbox } = game();
    g.handleTeacher({ t: 'teach_add_q', q: mcq() });
    g.handleTeacher({ t: 'teach_settings', questionSet: 'custom' });
    g.room.addPlayer('s0', 'A');
    g.room.addPlayer('s1', 'B');
    g.handleTeacher({ t: 'teach_start' });
    tick(ms2t(ROUND.countdownMs) + 3);
    const q = (inbox.get('s0') ?? []).find((m) => m.t === 'q');
    expect(q && q.t === 'q' && q.q.prompt).toBe('What is 7 x 8?');
    expect(JSON.stringify(q)).not.toContain('answerIndex');
  });

  it('teacher messages are shape-checked', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'teach_add_q', q: mcq({ choices: 'nope' as unknown as string[] }) }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'teach_settings', settings: { mode: 'chaos' } }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'teach_join', code: 'ABCDE', key: 'has spaces' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'teach_add_q', q: mcq({ prompt: 'x'.repeat(1001) }) }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'teach_settings', questionSet: 'everything' }))).toBeNull();
  });

  it('the Fun quiz uses only the bank, even when the teacher has their own questions', () => {
    const { g } = game();
    g.handleTeacher({ t: 'teach_add_q', q: mcq() });
    g.handleTeacher({ t: 'teach_settings', questionSet: 'both' });
    g.handleTeacher({ t: 'teach_settings', questionSet: 'bank' });
    expect(g.questions.eligible().map((q) => q.prompt)).not.toContain('What is 7 x 8?');
    expect(g.state().questions).toMatchObject({ questionSet: 'bank', bankCount: 3, count: 3 });
  });

  it("a game set to the teacher's questions can't start without any", () => {
    const { g, last } = game();
    g.room.addPlayer('s0', 'A');
    g.room.addPlayer('s1', 'B');
    g.handleTeacher({ t: 'teach_settings', questionSet: 'custom' });
    g.handleTeacher({ t: 'teach_start' });
    expect(last('t1', 'denied')!.reason).toBe('no_questions');
  });
});

describe("the teacher's arena screen", () => {
  function live() {
    const s = setup();
    const g = s.reg.create()!;
    g.attachTeacher('t1');
    for (let i = 0; i < 4; i++) {
      g.room.addPlayer(`s${i}`, `S${i}`);
      g.handleTeacher({ t: 'teach_team', id: `s${i}`, team: i % 2 });
    }
    g.handleTeacher({ t: 'teach_start' });
    s.tick(ms2t(ROUND.countdownMs) + 1);
    return { ...s, g };
  }

  it('sees every player, but never plans, AP, ammo or the team pool', () => {
    const { g, tick, inbox } = live();
    // Move to planning and give someone a plan.
    while (g.room.stage !== 'plan') tick(1);
    g.room.players.get('s0')!.ap = 50;
    g.room.handle('s0', { t: 'plan', plan: [{ to: [300, 300], shoot: [900, 500], roll: false }] });
    tick(4);
    const snaps = (inbox.get('t1') ?? []).filter((m): m is Extract<ServerMsg, { t: 'snap' }> => m.t === 'snap');
    const snap = snaps.at(-1)!;
    expect(snap.players).toHaveLength(4);
    expect(snap.allyPlans).toEqual([]);
    expect(snap.you).toBeNull();
    expect(snap.pool).toBeNull();
    const text = JSON.stringify(snaps);
    // No plan contents anywhere (beats have "to" and "shoot" fields).
    expect(text).not.toMatch(/"shoot"|"to":/);
    expect(text).not.toContain('"ammo"');
    expect(text).not.toContain('"ap"');
  });

  it('gets the hit and elimination events', () => {
    const { g, tick, inbox } = live();
    (g.room as unknown as { eliminate(p: unknown, k: string | null): void }).eliminate(g.room.players.get('s0'), 's1');
    tick(1);
    const evs = (inbox.get('t1') ?? []).filter((m) => m.t === 'ev');
    expect(JSON.stringify(evs)).toContain('"elim"');
  });

  it('gets no arena snapshots while in the lobby', () => {
    const { reg, tick, inbox } = setup();
    const g = reg.create()!;
    g.attachTeacher('t1');
    g.room.addPlayer('s0', 'A');
    tick(10);
    expect((inbox.get('t1') ?? []).some((m) => m.t === 'snap')).toBe(false);
  });
});

describe('balancing teams', () => {
  it("'Balance by score' spreads the strongest students across teams", () => {
    const { reg } = setup();
    const g = reg.create()!;
    g.attachTeacher('t1');
    const scores = [50, 40, 30, 20];
    scores.forEach((sc, i) => {
      g.room.addPlayer(`s${i}`, `S${i}`);
      g.room.players.get(`s${i}`)!.stats.correct = sc / 10;
    });
    g.handleTeacher({ t: 'teach_shuffle', by: 'score' });
    const team = (id: string) => g.room.players.get(id)!.team;
    // Snake draft: 1st and 4th together, 2nd and 3rd together.
    expect(team('s0')).toBe(team('s3'));
    expect(team('s1')).toBe(team('s2'));
    expect(team('s0')).not.toBe(team('s1'));
  });
});
