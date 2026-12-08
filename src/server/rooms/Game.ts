// One game: a Room students join with a code, the teacher who runs it, and the
// questions it draws from. Teacher messages are handled here; student messages
// go straight to the Room.
import { timingSafeEqual } from 'node:crypto';
import { TICK_RATE } from '../../shared/constants';
import type { EndMsg, ServerMsg, TeacherMsg, TeacherStateMsg } from '../../shared/protocol';
import { Room } from '../game/Room';
import { playerScore, teamScores } from '../round/scoring';
import { RoomQuestions, type BankAccess } from './RoomQuestions';

export interface GameDeps {
  send(connId: string, msg: ServerMsg): void;
  /** Closes a student's connection (after a kick). */
  disconnect(connId: string): void;
  bank: BankAccess;
  nowMs?: () => number;
  rng?: () => number;
}

export class Game {
  readonly room: Room;
  readonly questions: RoomQuestions;
  /** Connection id of the teacher, while they have the game open. */
  teacherId: string | null = null;
  lastResult: EndMsg | null = null;
  /** When the game last had anyone in it (for cleanup). */
  lastActiveMs: number;

  constructor(readonly code: string, private readonly key: string, private readonly deps: GameDeps) {
    const now = deps.nowMs ?? Date.now;
    this.lastActiveMs = now();
    this.questions = new RoomQuestions(deps.bank, code, now);
    this.room = new Room({
      code,
      send: deps.send,
      teacherOnline: () => this.teacherId !== null,
      // The teacher watches the arena: positions and scores only, never plans.
      spectators: () => (this.teacherId ? [this.teacherId] : []),
      onRoundEnd: (r) => {
        this.lastResult = r;
        this.sendState();
      },
      eligibleQuestions: () => this.questions.eligible(),
      bankInfo: () => this.questions.bankInfo(),
      nowMs: deps.nowMs,
      rng: deps.rng,
    });
  }

  /** Checks a teacher's rejoin key without leaking timing. */
  keyMatches(key: string): boolean {
    const a = Buffer.from(key);
    const b = Buffer.from(this.key);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  attachTeacher(connId: string): void {
    this.teacherId = connId;
    this.deps.send(connId, { t: 'teacher', code: this.code, key: this.key });
    this.room.broadcastLobby();
    this.sendState();
  }

  detachTeacher(connId: string): void {
    if (this.teacherId !== connId) return;
    this.teacherId = null;
    this.room.broadcastLobby();
  }

  handleTeacher(msg: TeacherMsg): void {
    const r = this.room;
    let refused: string | null = null;
    switch (msg.t) {
      case 'teach_settings':
        if (msg.settings) refused = r.configure(msg.settings);
        if (!refused && msg.subjects !== undefined) this.questions.setSubjects(msg.subjects);
        if (!refused && msg.questionSet !== undefined) this.questions.questionSet = msg.questionSet;
        if (!refused) r.broadcastLobby(); // the question count in the lobby changes
        break;
      case 'teach_add_q': {
        const res = this.questions.add(msg.q);
        if (!res.ok) refused = `question_invalid: ${res.errors.join('; ')}`;
        else r.broadcastLobby();
        break;
      }
      case 'teach_del_q':
        if (!this.questions.remove(msg.id)) refused = 'no_such_question';
        else r.broadcastLobby();
        break;
      case 'teach_start':
        refused = r.start();
        if (!refused) this.lastResult = null;
        break;
      case 'teach_stop':
        refused = r.stop();
        break;
      case 'teach_kick':
        if (!r.players.has(msg.id)) refused = 'no_such_player';
        else {
          this.deps.send(msg.id, { t: 'denied', action: 'join', reason: 'removed_by_teacher' });
          r.removePlayer(msg.id);
          this.deps.disconnect(msg.id);
        }
        break;
      case 'teach_team':
        refused = r.setTeam(msg.id, msg.team);
        break;
      case 'teach_shuffle':
        refused = r.shuffle(msg.by);
        break;
      case 'teach_create':
      case 'teach_join':
        return;
    }
    if (refused && this.teacherId) this.deps.send(this.teacherId, { t: 'denied', action: msg.t, reason: refused });
    this.sendState();
  }

  /** One room tick; also keeps the teacher's dashboard fresh (2 times a second). */
  update(): void {
    this.room.update();
    if (this.room.tick % (TICK_RATE / 2) === 0) this.sendState();
    if (this.teacherId || [...this.room.players.values()].some((p) => p.connected)) {
      this.lastActiveMs = (this.deps.nowMs ?? Date.now)();
    }
  }

  sendState(): void {
    if (this.teacherId) this.deps.send(this.teacherId, this.state());
  }

  state(): TeacherStateMsg {
    const r = this.room;
    const players = [...r.players.values()].map((p) => ({
      id: p.id, name: p.name, team: p.team, connected: p.connected, inRound: p.inRound, alive: p.alive,
      score: playerScore(p), kills: p.stats.kills, correct: p.stats.correct, wrong: p.stats.wrong, ap: p.ap,
    }));
    const ticks = r.round.ticksLeft(r.tick);
    return {
      t: 'teach_state',
      code: this.code,
      phase: r.round.phase,
      stage: r.stage,
      turn: r.round.turn,
      secondsLeft: Math.ceil(ticks / TICK_RATE),
      settings: { ...r.settings },
      roundTeams: r.round.phase === 'lobby' ? r.teamCount : r.roundTeams,
      players,
      teams: teamScores(r.players.values(), r.teamCount),
      questions: {
        available: this.questions.available(),
        subjects: this.questions.subjects,
        questionSet: this.questions.questionSet,
        bankCount: this.questions.bankCount(),
        custom: this.questions.customViews(),
        count: this.questions.eligible().length,
      },
      lastResult: this.lastResult,
    };
  }
}

/** How long an empty game (no teacher, no students) is kept before it's removed. */
export const IDLE_GAME_MS = 30 * 60_000;
