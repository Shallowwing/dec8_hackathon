// The Room ties the systems together: it receives validated messages, runs
// the tick and the turn stages, and sends snapshots. Game rules live in the
// modules it calls; keep this file as wiring.
//
// Every live turn: quiz (forced questions) → plan (secret plans, shop, casts)
// → exec (all plans play out at once) → next turn.
import { ABILITIES, SHOP, type AbilityId } from '../../shared/catalog';
import {
  DEATH_TRANSFER, FOG_RADIUS, KILL_AP, PLAYER, POOL_RULES, QUESTIONS, ROUND, SNAPSHOT_EVERY, TICK_RATE, TURN, ap, ms2t,
} from '../../shared/constants';
import { spawnPoint } from '../../shared/map';
import type { MoveMods } from '../../shared/movement';
import { budgetPlan, emptyPlan, planInput } from '../../shared/plan';
import type {
  BankInfo, ClientMsg, EndMsg, GameEvent, PoolView, PubPlayer, ServerMsg, SnapMsg, Stage, YouView,
} from '../../shared/protocol';
import { AbilityManager, hasEffect } from '../abilities/AbilityManager';
import { Combat } from '../combat/Combat';
import { VoteManager, type VoteResult } from '../dead/VoteManager';
import { Economy, rewardFor } from '../economy/Economy';
import { canStart, pickTeam, rebalance } from '../match/Teams';
import { QuestionService } from '../questions/QuestionService';
import type { Question } from '../questions/types';
import { RoundManager, decideOutcome, type Outcome } from '../round/RoundManager';
import { playerScore, teamScores } from '../round/scoring';
import { createPlayer, resetForRound, type PlayerState } from './types';

export interface RoomOptions {
  send(playerId: string, msg: ServerMsg): void;
  eligibleQuestions(): readonly Question[];
  bankInfo(): BankInfo;
  nowMs?: () => number;
  rng?: () => number;
}

export class Room {
  readonly players = new Map<string, PlayerState>();
  tick = 0;
  hostId: string | null = null;
  settings = { maxTurns: TURN.defaultTurns as number, teamCount: 2 };

  readonly round = new RoundManager();
  readonly economy = new Economy();
  readonly abilities = new AbilityManager();
  readonly votes = new VoteManager();
  readonly questions: QuestionService;
  readonly combat: Combat;
  private events: GameEvent[] = [];

  constructor(private readonly opts: RoomOptions) {
    this.questions = new QuestionService(opts.eligibleQuestions, opts.nowMs, opts.rng);
    this.combat = new Combat({ onEliminated: (v, k) => this.eliminate(v, k) });
  }

  get stage(): Stage | null {
    return this.round.phase === 'live' ? this.round.stage : null;
  }

  // ---- membership -------------------------------------------------------

  addPlayer(id: string, name: string): void {
    const p = createPlayer(id, name, pickTeam(this.connected(), this.settings.teamCount));
    this.players.set(id, p);
    if (!this.hostId) this.hostId = id;
    this.opts.send(id, { t: 'welcome', id, tickRate: TICK_RATE });
    this.broadcastLobby();
  }

  removePlayer(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    p.connected = false;
    if (this.round.phase === 'live' && p.alive) this.eliminate(p, null);
    for (const r of this.votes.removeVoter(id)) this.resolveVote(r);
    this.questions.forget(id);
    // Someone who leaves mid-round stays as an eliminated player until the
    // round ends, so their team still counts (and can lose by elimination).
    if (this.round.phase === 'lobby' || !p.inRound) this.players.delete(id);
    if (this.hostId === id) this.hostId = this.connected()[0]?.id ?? null;
    this.broadcastLobby();
  }

  private connected(): PlayerState[] {
    return [...this.players.values()].filter((p) => p.connected);
  }

  // ---- messages ---------------------------------------------------------

  handle(id: string, msg: ClientMsg): void {
    const p = this.players.get(id);
    if (!p || !p.connected) return;
    switch (msg.t) {
      case 'team':
        if (this.round.phase !== 'lobby') return this.deny(p, 'team', 'round_in_progress');
        if (msg.team < 0 || msg.team >= this.settings.teamCount) return this.deny(p, 'team', 'invalid_team');
        p.team = msg.team;
        return this.broadcastLobby();
      case 'settings':
        if (id !== this.hostId) return this.deny(p, 'settings', 'host_only');
        if (this.round.phase !== 'lobby') return this.deny(p, 'settings', 'round_in_progress');
        if (msg.maxTurns !== undefined) {
          // 0 = no turn limit.
          this.settings.maxTurns =
            msg.maxTurns <= 0 ? 0 : Math.min(TURN.maxTurns, Math.max(TURN.minTurns, Math.round(msg.maxTurns)));
        }
        if (msg.teamCount !== undefined) {
          this.settings.teamCount = Math.min(ROUND.maxTeams, Math.max(ROUND.minTeams, Math.round(msg.teamCount)));
          rebalance(this.connected(), this.settings.teamCount);
        }
        return this.broadcastLobby();
      case 'start':
        return this.startRound(p);
      case 'difficulty':
        p.difficulty = msg.difficulty;
        return;
      case 'q_ans':
        return this.onAnswer(p, msg.issueId, { choice: msg.choice, text: msg.text });
      case 'plan':
        if (this.stage !== 'plan' || !p.alive) return this.deny(p, 'plan', 'not_planning');
        // Store what they can pay for now, so teammates see the real plan.
        // It's priced again (and charged) when the shooting starts.
        p.plan = budgetPlan(msg.plan, p.ap, p.ammo).plan;
        p.ready = false;
        return;
      case 'ready':
        if (this.stage !== 'plan' || !p.alive) return this.deny(p, 'ready', 'not_planning');
        p.ready = msg.ready;
        return;
      case 'buy':
        return this.onBuy(p, msg);
      case 'cast':
        return this.onCast(p, msg);
      case 'vote':
        return this.onVote(p, msg.voteId, msg.yes);
      case 'ping':
        return this.opts.send(id, { t: 'pong', ts: msg.ts });
      case 'join':
        return;
    }
  }

  // ---- round flow -------------------------------------------------------

  private startRound(p: PlayerState): void {
    if (p.id !== this.hostId) return this.deny(p, 'start', 'host_only');
    if (this.round.phase !== 'lobby') return this.deny(p, 'start', 'round_in_progress');
    const check = canStart(this.players.values(), this.settings.teamCount);
    if (!check.ok) return this.deny(p, 'start', check.reason);
    if (this.opts.eligibleQuestions().length === 0) return this.deny(p, 'start', 'no_questions_loaded');

    const perTeam = new Map<number, number>();
    for (const pl of this.connected()) {
      const i = perTeam.get(pl.team) ?? 0;
      perTeam.set(pl.team, i + 1);
      resetForRound(pl, spawnPoint(pl.team, i));
    }
    this.economy.reset();
    this.abilities.reset();
    this.votes.clear();
    this.combat.reset();
    this.questions.resetRound();
    this.round.startCountdown(this.tick, this.settings.maxTurns);
    this.broadcastLobby();
  }

  private endRound(outcome: Outcome): void {
    this.round.end(this.tick);
    for (const c of this.questions.cancelAll()) this.opts.send(c.playerId, { t: 'q_cancel', issueId: c.issueId });
    this.closeVotes('round over');
    this.combat.reset();
    const teams = teamScores(this.players.values(), this.settings.teamCount);
    const msg: EndMsg = {
      t: 'end',
      winner: outcome.winner,
      reason: outcome.reason,
      teams,
      players: [...this.players.values()]
        .filter((p) => p.inRound)
        .map((p) => ({
          id: p.id, name: p.name, team: p.team, alive: p.alive, score: playerScore(p),
          kills: p.stats.kills, correct: p.stats.correct, wrong: p.stats.wrong,
          apEarned: p.stats.apEarned, contributed: p.stats.contributed,
        })),
    };
    this.broadcast(msg);
  }

  private eliminate(victim: PlayerState, killerId: string | null): void {
    if (!victim.alive) return;
    victim.alive = false;
    victim.hp = 0;
    victim.effects = {};
    victim.ready = false;
    const killer = killerId ? this.players.get(killerId) : undefined;
    if (killer && killer.team !== victim.team) {
      killer.stats.kills++;
      // Kill reward. A killer who died in the same instant pays it into their team pool.
      if (killer.alive) killer.stats.apEarned += this.economy.creditLiving(killer, KILL_AP);
      else if (killer.connected) killer.stats.contributed += this.economy.pool(killer.team).contribute(killer.id, KILL_AP, 'kill');
    }
    // Half of the unspent AP goes to the team pool the victim now belongs to.
    const transfer = Math.floor(victim.ap * DEATH_TRANSFER);
    victim.ap = 0;
    if (transfer > 0 && victim.connected) {
      victim.stats.contributed += this.economy.pool(victim.team).contribute(victim.id, transfer, 'death transfer');
    }
    this.events.push({ k: 'elim', victim: victim.id, killer: killer?.id ?? null });
  }

  /** One simulation step. Called TICK_RATE times per second. */
  update(): void {
    this.tick++;
    const changed = this.round.update(this.tick);
    if (changed === 'live') {
      this.beginStage('quiz');
      this.broadcastLobby();
    }
    if (changed === 'lobby') {
      for (const p of [...this.players.values()]) {
        if (!p.connected) this.players.delete(p.id);
        p.inRound = false;
        p.alive = false;
      }
      this.broadcastLobby();
    }

    if (this.round.phase === 'live') {
      this.updateStage();
      // A team can be wiped out at any time (shot, or everyone left): end at once.
      if (this.round.phase === 'live') {
        const outcome = decideOutcome(teamScores(this.players.values(), this.settings.teamCount), false);
        if (outcome) this.endRound(outcome);
      }
    }

    if (this.events.length) this.broadcast({ t: 'ev', list: this.events.splice(0) });
    if (this.tick % SNAPSHOT_EVERY === 0) this.sendSnapshots();
  }

  private updateStage(): void {
    switch (this.round.stage) {
      case 'quiz':
        for (const r of this.votes.tick(this.tick)) this.resolveVote(r);
        this.issueQuestions();
        this.sweepQuestions();
        if (this.round.stageOver(this.tick)) {
          for (const c of this.questions.cancelAll()) this.opts.send(c.playerId, { t: 'q_cancel', issueId: c.issueId });
          this.beginStage('plan');
        }
        return;
      case 'plan': {
        for (const r of this.votes.tick(this.tick)) this.resolveVote(r);
        const living = [...this.players.values()].filter((p) => p.inRound && p.alive && p.connected);
        const allReady = living.length > 0 && living.every((p) => p.ready);
        if (this.round.stageOver(this.tick) || allReady) this.beginStage('exec');
        return;
      }
      case 'exec': {
        const t = this.round.stageElapsed(this.tick) - 1;
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          const mods = this.modsFor(p);
          this.combat.stepPlayer(p, planInput(p.plan, t, p, mods, p.aim), mods);
        }
        this.combat.stepBullets(this.players, this.events);
        const over = this.round.stageOver(this.tick);
        const outcome = decideOutcome(
          teamScores(this.players.values(), this.settings.teamCount),
          over && this.round.isLastTurn(),
        );
        if (outcome) return this.endRound(outcome);
        if (over) {
          this.combat.reset();
          this.abilities.endTurn(this.players.values(), this.round.turn);
          this.round.turn++;
          this.beginStage('quiz');
        }
        return;
      }
    }
  }

  private beginStage(stage: Stage): void {
    this.round.enter(stage, this.tick);
    if (stage === 'quiz') {
      for (const p of this.players.values()) {
        p.turnEarned = 0;
        p.nextQuestionTick = this.tick;
      }
    }
    if (stage === 'plan') {
      for (const p of this.players.values()) {
        p.plan = emptyPlan();
        p.ready = false;
      }
    }
    if (stage === 'exec') {
      // Votes can't carry into the shooting stage.
      this.closeVotes('planning ended');
      // Everyone starts the shooting stage fresh, the same way the planner previews it.
      for (const p of this.players.values()) {
        p.rollTicks = 0;
        p.rollCd = 0;
        p.fireCd = 0;
        p.ready = false;
        if (p.alive) this.chargePlan(p);
      }
    }
    this.events.push({ k: 'stage', stage, turn: this.round.turn });
  }

  /**
   * Pays for the plan at the start of shooting. AP can have changed since it was
   * sent (a purchase, AP Drain), so it's priced again and trimmed to what's affordable.
   */
  private chargePlan(p: PlayerState): void {
    const b = budgetPlan(p.plan, p.ap, p.ammo);
    p.plan = b.plan;
    if (b.cost > 0 && !this.economy.debitLiving(p, b.cost)) {
      // Can't happen (budgetPlan never exceeds p.ap), but never run an unpaid plan.
      p.plan = emptyPlan();
    }
    if (b.dropped > 0) this.deny(p, 'plan', 'plan_trimmed');
  }

  private closeVotes(reason: string): void {
    for (const v of this.votes.clear()) {
      this.economy.pool(v.team).release(v.token, reason);
      this.events.push({ k: 'vote_closed', team: v.team, voteId: v.id, passed: false, reason: 'timeout' });
    }
  }

  // ---- questions --------------------------------------------------------

  /** The answer stage is forced: the next question arrives as soon as a player is free. */
  private issueQuestions(): void {
    for (const p of this.players.values()) {
      if (!p.inRound || !p.connected || this.tick < p.nextQuestionTick || this.questions.hasActive(p.id)) continue;
      const r = this.questions.request(p.id, p.difficulty);
      if (!r.ok) {
        // Locked out after a wrong answer: try again once the lockout ends.
        p.nextQuestionTick = this.tick + (r.retryInMs ? ms2t(r.retryInMs) : TICK_RATE);
        continue;
      }
      this.opts.send(p.id, { t: 'q', q: { ...r.issued, reward: rewardFor(r.issued.difficulty, p.alive) } });
    }
  }

  private onAnswer(p: PlayerState, issueId: string, input: { choice?: number; text?: string }): void {
    if (this.stage !== 'quiz' || !p.inRound) return this.deny(p, 'q_ans', 'not_answer_stage');
    const r = this.questions.answer(p.id, issueId, input);
    if (!r.ok) return this.deny(p, 'q_ans', r.reason);
    let reward = 0;
    if (r.correct) {
      p.stats.correct++;
      // Alive or dead is decided now, at answer time, not when the question was asked.
      const amount = rewardFor(r.difficulty, p.alive);
      if (p.alive) {
        reward = this.economy.creditLiving(p, amount);
        p.stats.apEarned += reward;
      } else {
        reward = this.economy.pool(p.team).contribute(p.id, amount);
        p.stats.contributed += reward;
      }
      p.turnEarned += reward;
      p.nextQuestionTick = this.tick + ms2t(QUESTIONS.nextDelayMs);
    } else {
      p.stats.wrong++;
      p.nextQuestionTick = this.tick + ms2t(r.lockoutMs);
    }
    this.opts.send(p.id, {
      t: 'q_result', issueId, correct: r.correct, reward, toPool: !p.alive,
      correctText: r.correctText, explanation: r.explanation, lockoutMs: r.lockoutMs, expired: r.expired,
    });
  }

  private sweepQuestions(): void {
    for (const e of this.questions.sweepExpired()) {
      const p = this.players.get(e.playerId);
      if (!p) continue;
      p.stats.wrong++;
      p.nextQuestionTick = this.tick + ms2t(QUESTIONS.wrongLockoutMs);
      this.opts.send(p.id, {
        t: 'q_result', issueId: e.issueId, correct: false, reward: 0, toPool: !p.alive,
        correctText: e.correctText, explanation: e.explanation, lockoutMs: QUESTIONS.wrongLockoutMs, expired: true,
      });
    }
  }

  // ---- living shop ------------------------------------------------------

  private onBuy(p: PlayerState, msg: Extract<ClientMsg, { t: 'buy' }>): void {
    if (this.stage !== 'quiz' && this.stage !== 'plan') return this.deny(p, 'buy', 'shop_closed');
    if (!p.inRound || !p.alive) return this.deny(p, 'buy', 'eliminated_players_cannot_buy');
    if (!this.economy.claimRequest(p.id, msg.reqId)) return; // duplicate: ignore silently
    const item = SHOP[msg.item];

    let target = p;
    if (item.target === 'ally') {
      const t = msg.target ? this.players.get(msg.target) : undefined;
      if (!t || t === p || t.team !== p.team || !t.alive || !t.inRound) return this.deny(p, 'buy', 'invalid_target');
      target = t;
    }
    if (target.ammo >= PLAYER.maxAmmo) return this.deny(p, 'buy', 'ammo_full');
    if (!this.economy.debitLiving(p, ap(item.cost))) return this.deny(p, 'buy', 'insufficient_ap');
    target.ammo = Math.min(PLAYER.maxAmmo, target.ammo + item.amount);
    this.opts.send(p.id, { t: 'ok', action: 'buy', detail: item.id });
  }

  // ---- dead layer -------------------------------------------------------

  private deadTeammates(team: number): PlayerState[] {
    return [...this.players.values()].filter((o) => o.team === team && o.inRound && !o.alive && o.connected);
  }

  private onCast(p: PlayerState, msg: Extract<ClientMsg, { t: 'cast' }>): void {
    if (this.stage !== 'quiz' && this.stage !== 'plan') return this.deny(p, 'cast', 'cast_closed');
    if (!this.economy.claimRequest(p.id, msg.reqId)) return;
    const pool = this.economy.pool(p.team);
    const target = this.players.get(msg.target);
    const turn = this.round.turn;
    const check = this.abilities.validate(p, target, msg.ability, turn, pool.available());
    if (!check.ok) return this.deny(p, 'cast', check.reason);
    const def = ABILITIES[msg.ability];
    const cost = ap(def.cost);

    const dead = this.deadTeammates(p.team);
    if (def.voteRequired && dead.length >= POOL_RULES.voteMinDead) {
      if (this.votes.get(p.team)) return this.deny(p, 'cast', 'vote_in_progress');
      const token = pool.reserve(p.id, cost, `vote ${def.id}`);
      if (!token) return this.deny(p, 'cast', 'insufficient_pool');
      const v = this.votes.open({
        team: p.team, ability: def.id, targetId: target!.id, proposerId: p.id,
        eligible: new Set(dead.map((d) => d.id)), token,
        expiresTick: this.tick + ms2t(POOL_RULES.voteDurationMs),
      })!;
      this.events.push({ k: 'vote_open', team: p.team, voteId: v.id, ability: def.id, target: target!.id, by: p.id });
      return this.opts.send(p.id, { t: 'ok', action: 'cast', detail: 'vote_opened' });
    }

    if (!pool.spend(p.id, cost, `cast ${def.id}`)) return this.deny(p, 'cast', 'insufficient_pool');
    this.applyAbility(p, target!, def.id);
    this.opts.send(p.id, { t: 'ok', action: 'cast', detail: def.id });
  }

  private onVote(p: PlayerState, voteId: string, yes: boolean): void {
    const r = this.votes.cast(p.id, p.team, voteId, yes);
    if (r === 'invalid') return this.deny(p, 'vote', 'invalid_vote');
    if (r) this.resolveVote(r);
  }

  private resolveVote(r: VoteResult): void {
    const { vote } = r;
    const pool = this.economy.pool(vote.team);
    const close = (passed: boolean, reason: string): void => {
      this.events.push({ k: 'vote_closed', team: vote.team, voteId: vote.id, passed, reason });
    };
    if (!r.passed) {
      pool.release(vote.token, `vote ${r.reason}`);
      return close(false, r.reason);
    }
    const caster =
      this.players.get(vote.proposerId) ?? [...vote.eligible].map((id) => this.players.get(id)).find(Boolean);
    const target = this.players.get(vote.targetId);
    // Things may have changed during the vote (target died, limits): check again.
    const check = caster
      ? this.abilities.validate(caster, target, vote.ability, this.round.turn)
      : { ok: false as const, reason: 'no_caster' };
    if (!check.ok) {
      pool.release(vote.token, 'vote passed but cast invalid');
      return close(false, check.reason);
    }
    pool.commit(vote.token, caster!.id, `vote ${vote.ability}`);
    this.applyAbility(caster!, target!, vote.ability);
    close(true, 'majority');
  }

  private applyAbility(caster: PlayerState, target: PlayerState, id: AbilityId): void {
    const drained = this.abilities.apply(target, id, caster.id, this.round.turn);
    this.abilities.markUsed(caster.team, id, this.round.turn);
    this.events.push({ k: 'ability', ability: id, by: caster.id, target: target.id, team: caster.team });
    if (id === 'drain') this.events.push({ k: 'drain', target: target.id, amount: drained });
  }

  // ---- helpers ----------------------------------------------------------

  modsFor(p: PlayerState): MoveMods {
    return { canRoll: !hasEffect(p, 'root'), speedMult: hasEffect(p, 'haste') ? PLAYER.hasteMult : 1 };
  }

  private deny(p: PlayerState, action: string, reason: string, retryInMs?: number): void {
    this.opts.send(p.id, { t: 'denied', action, reason, ...(retryInMs !== undefined ? { retryInMs } : {}) });
  }

  private broadcast(msg: ServerMsg): void {
    for (const p of this.players.values()) if (p.connected) this.opts.send(p.id, msg);
  }

  broadcastLobby(): void {
    this.broadcast({
      t: 'lobby',
      phase: this.round.phase,
      hostId: this.hostId,
      players: this.connected().map((p) => ({ id: p.id, name: p.name, team: p.team, inRound: p.inRound })),
      settings: { ...this.settings },
      bank: this.opts.bankInfo(),
    });
  }

  private activeFx(p: PlayerState): AbilityId[] {
    return (Object.keys(p.effects) as AbilityId[]).filter((id) => hasEffect(p, id));
  }

  private pub(p: PlayerState): PubPlayer {
    return {
      id: p.id, name: p.name, team: p.team, alive: p.alive,
      x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, aim: Math.round(p.aim * 1000) / 1000,
      hp: p.hp, rolling: p.rollTicks > 0, fx: this.activeFx(p), ready: p.ready, score: playerScore(p),
    };
  }

  private youView(p: PlayerState): YouView {
    return {
      id: p.id, team: p.team, inRound: p.inRound, alive: p.alive, hp: p.hp, ammo: p.ammo, ap: p.ap, score: playerScore(p),
      x: p.x, y: p.y, fx: this.activeFx(p),
      doubleShotCharges: p.effects.doubleShot?.charges ?? 0,
      shieldCharges: p.effects.shield?.charges ?? 0,
      difficulty: p.difficulty, ready: p.ready, turnEarned: p.turnEarned,
    };
  }

  private poolView(p: PlayerState): PoolView {
    const pool = this.economy.pool(p.team);
    const cd = this.abilities.cooldowns(p.team, this.round.turn);
    const v = this.votes.get(p.team);
    return {
      balance: pool.balance,
      available: pool.available(),
      contributions: pool.contributionsList(),
      cooldowns: cd.abilities,
      castsLeft: cd.castsLeft,
      deadCount: this.deadTeammates(p.team).length,
      vote: v
        ? {
            id: v.id, ability: v.ability, targetId: v.targetId, proposerId: v.proposerId,
            yes: v.yes.size, no: v.no.size, eligible: v.eligible.size,
            ticksLeft: Math.max(0, v.expiresTick - this.tick), youVoted: v.yes.has(p.id) || v.no.has(p.id),
          }
        : null,
    };
  }

  private sendSnapshots(): void {
    const all = [...this.players.values()].filter((p) => p.inRound);
    const pubs = all.map((p) => this.pub(p));
    const bullets = this.combat.bullets.map(
      (b) => [b.id, Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), b.team, b.homing ? 1 : 0] as const,
    ) as SnapMsg['bullets'];
    const teams = teamScores(this.players.values(), this.settings.teamCount);
    const ticksLeft = this.round.ticksLeft(this.tick);
    const stage = this.stage;
    const execTick = stage === 'exec' ? this.round.stageElapsed(this.tick) : 0;
    for (const p of this.players.values()) {
      if (!p.connected) continue;
      let players = pubs;
      // Fog is enforced here, not on the client: hidden enemies are never sent.
      if (p.alive && hasEffect(p, 'fog')) {
        players = pubs.filter((o) => o.team === p.team || Math.hypot(o.x - p.x, o.y - p.y) <= FOG_RADIUS);
      }
      // Teammates see each other's plans while planning. Enemy plans are never sent.
      const allyPlans =
        stage === 'plan' && p.inRound
          ? all.filter((o) => o.team === p.team && o.alive && o.id !== p.id).map((o) => ({ id: o.id, plan: o.plan }))
          : [];
      this.opts.send(p.id, {
        t: 'snap', tick: this.tick, phase: this.round.phase, stage, turn: this.round.turn,
        maxTurns: this.round.maxTurns, ticksLeft, execTick, players, bullets, teams,
        you: this.youView(p),
        pool: p.inRound && !p.alive && this.round.phase === 'live' ? this.poolView(p) : null,
        allyPlans,
      });
    }
  }
}
