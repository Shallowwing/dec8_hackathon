// Client entry: screens, the three turn stages (answer, plan, shoot), and the support layer.
import { ABILITIES, ABILITY_IDS, SHOP, SHOP_IDS, type AbilityId } from '../shared/catalog';
import { ACTION_COST, KILL_AP, LIVING_AP_CAP, PLAYER, SCORE, TICK_RATE, TURN, fmtAp, teamDef } from '../shared/constants';
import type { MoveMods } from '../shared/movement';
import { simulatePlan, type Plan } from '../shared/plan';
import type { Difficulty, EndMsg, LobbyMsg, PubPlayer, ServerMsg, SnapMsg, Stage } from '../shared/protocol';
import { Input } from './input';
import { Net, newReqId } from './net';
import { Planner } from './planner';
import { celebrateAnswer, celebrateKill } from './celebrate';
import { Quiz } from './quiz';
import { draw, fitView, teamColor, toWorld, type PlanDraw, type View } from './render';
import { isMuted, onMuteChange, playCorrect, playKill, playWrong, setMuted, unlockAudio } from './sound';
import { World } from './world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DIFF = ['', 'Easy', 'Medium', 'Hard'];
/** Minimum room kept under the arena for the plan bar during a round. */
const PLAN_BAR_SPACE = 120;
/** Tallest the plan bar has been; on narrow screens it wraps and needs more room. */
let planBarSpace = PLAN_BAR_SPACE;
/** What a tap or left-click on the arena does while planning. Shoot is one-shot. */
let tool: 'move' | 'shoot' = 'move';
function setTool(t: 'move' | 'shoot'): void {
  tool = t;
  $('tool-move').classList.toggle('on', t === 'move');
  $('tool-shoot').classList.toggle('on', t === 'shoot');
}
const ROLL_HINT = 'Set where this beat moves first, then roll';

const canvas = $<HTMLCanvasElement>('game');
const ctx = canvas.getContext('2d')!;
const input = new Input(canvas);
const world = new World();
const planner = new Planner();

let myId: string | null = null;
let lobby: LobbyMsg | null = null;
let view: View = fitView(innerWidth, innerHeight);
let dpr = 1;
let armed: AbilityId | null = null;
let hoverId: string | null = null;
let endMsg: EndMsg | null = null;
let lastStageKey = '';
let lastPlanSent = 0;
/** Plans frozen at the start of the shooting stage, drawn faintly while they play out. */
let replayPlans: PlanDraw[] = [];

const net = new Net(onMessage, () => toast('Disconnected from the server. Refresh to rejoin.'));
const quiz = new Quiz($('quiz'), (issueId, a) => net.send({ t: 'q_ans', issueId, ...a }));

// ---------------------------------------------------------------- join

$<HTMLFormElement>('join-form').onsubmit = (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>('join-name').value.trim();
  const code = $<HTMLInputElement>('join-code').value.replace(/\s+/g, '').toUpperCase();
  if (!name || !code) return;
  localStorage.setItem('aa-name', name);
  $('join-error').textContent = '';
  net.open({ t: 'join', name, code });
  $<HTMLFormElement>('join-form').querySelector('button')!.disabled = true;
};
$<HTMLInputElement>('join-name').value = localStorage.getItem('aa-name') ?? '';
// A link like /?code=ABCDE fills the code in.
$<HTMLInputElement>('join-code').value = new URLSearchParams(location.search).get('code')?.toUpperCase() ?? '';
($<HTMLInputElement>('join-code').value ? $('join-name') : $('join-code')).focus();

// ---------------------------------------------------------------- messages

function onMessage(m: ServerMsg): void {
  switch (m.t) {
    case 'welcome':
      myId = m.id;
      $('join').classList.add('hidden');
      break;
    case 'lobby':
      lobby = m;
      renderLobby();
      break;
    case 'snap':
      world.onSnap(m);
      onSnap(m);
      break;
    case 'ev':
      world.addEvents(m.list, nameOf, (id) => teamColor(playerById(id)?.team ?? 0), myId);
      for (const e of m.list) {
        if (e.k === 'elim' && e.killer === myId && e.victim !== myId) celebrateMyKill(e.victim);
        if (e.k === 'elim' && e.victim === myId) {
          armed = null;
          toast('You were eliminated. You are now in the support layer.', true);
        }
        if (e.k === 'vote_closed' && e.team === world.latest?.you?.team && !world.latest.you.alive) {
          toast(e.passed ? 'Vote passed' : `Vote failed: ${reasonText(e.reason ?? '')}`, e.passed);
        }
      }
      break;
    case 'q':
      quiz.show(m.q);
      break;
    case 'q_result':
      quiz.onResult(m);
      celebrateResult(m);
      break;
    case 'q_cancel':
      quiz.cancel(m.issueId);
      break;
    case 'denied':
      if (m.action === 'join') {
        $('join-error').textContent = reasonText(m.reason);
        $<HTMLFormElement>('join-form').querySelector('button')!.disabled = false;
        // Removed by the teacher: back to the join screen.
        if (m.reason === 'removed_by_teacher') {
          myId = null;
          $('lobby').classList.add('hidden');
          $('join').classList.remove('hidden');
        }
      } else toast(reasonText(m.reason));
      break;
    case 'ok':
      if (m.action === 'cast') toast(m.detail === 'vote_opened' ? 'Vote opened for your team' : 'Cast!', true);
      if (m.action === 'buy') toast(`Bought ${SHOP[m.detail as keyof typeof SHOP]?.name ?? m.detail}`, true);
      break;
    case 'end':
      endMsg = m;
      renderEnd();
      break;
    case 'pong':
      break;
  }
}

// ---------------------------------------------------------------- reward moments
// Only ever triggered by the server's own result and event messages.

function celebrateResult(m: Extract<ServerMsg, { t: 'q_result' }>): void {
  if (!m.correct) {
    playWrong();
    return;
  }
  playCorrect();
  const label = m.reward > 0 ? `+${fmtAp(m.reward)} AP` : `+${SCORE.correctAnswer}`;
  const sub = m.reward > 0 ? `+${SCORE.correctAnswer} score` : 'score';
  void celebrateAnswer($('quiz'), label, sub, () => document.querySelector<HTMLElement>('#quizhead b'));
}

function celebrateMyKill(victimId: string): void {
  playKill();
  const v = world.players().find((p) => p.id === victimId);
  const at = v ? { x: v.x * view.scale + view.ox, y: v.y * view.scale + view.oy } : null;
  void celebrateKill(canvas, at, `+${SCORE.elimination}`, `+${fmtAp(KILL_AP)} AP`);
}

// Sound: unlocked by the first gesture (browsers require one); one mute state, two buttons.
addEventListener('pointerdown', unlockAudio, { once: true });
addEventListener('keydown', unlockAudio, { once: true });
const muteButtons = document.querySelectorAll<HTMLButtonElement>('.mute-toggle');
const showMute = (m: boolean): void =>
  muteButtons.forEach((b) => {
    b.classList.toggle('off', m);
    b.setAttribute('aria-pressed', String(m));
    b.title = m ? 'Sound off' : 'Sound on';
  });
muteButtons.forEach((b) => (b.onclick = () => setMuted(!isMuted())));
onMuteChange(showMute);
showMute(isMuted());

const REASONS: Record<string, string> = {
  round_in_progress: 'A round is in progress',
  need_players_on_two_teams: 'Need players on at least two teams',
  no_questions_loaded: 'No questions match the admin settings',
  insufficient_ap: 'Not enough AP',
  insufficient_pool: 'Not enough AP in the team pool',
  plan_trimmed: 'Not enough AP for your whole plan: the last actions were dropped',
  ammo_full: 'Ammo is full',
  invalid_target: 'Pick a living player',
  team_cast_limit: 'Your team has used its casts this turn',
  ability_cooldown: 'That ability is cooling down',
  target_already_blessed: 'That ally already has a blessing this turn',
  target_already_cursed: 'That enemy is already cursed this turn',
  target_curse_immune: 'That enemy was cursed last turn and is immune',
  blessings_target_allies: 'Blessings go on allies',
  curses_target_enemies: 'Curses go on enemies',
  vote_in_progress: 'Your team already has a vote open',
  shop_closed: 'The shop is closed while shooting',
  cast_closed: 'You can cast during the answer and plan stages',
  not_planning: 'Plans can only be changed in the plan stage',
  not_answer_stage: 'The answer stage is over',
  room_full: 'The room is full',
  no_such_game: 'No game with that code. Check it with your teacher',
  game_full: 'That game is full',
  removed_by_teacher: 'Your teacher removed you from the game',
  solo_mode: 'Everyone plays on their own in this game',
  eliminated_players_cannot_buy: 'You are eliminated',
  timeout: 'time ran out',
  rejected: 'voted down',
};
const reasonText = (r: string) => REASONS[r] ?? r.replace(/_/g, ' ');

function playerById(id: string): PubPlayer | undefined {
  return world.latest?.players.find((p) => p.id === id);
}
function nameOf(id: string): string {
  return playerById(id)?.name ?? lobby?.players.find((p) => p.id === id)?.name ?? '?';
}

// ---------------------------------------------------------------- lobby

function renderLobby(): void {
  if (!lobby) return;
  const inLobby = lobby.phase === 'lobby';
  $('lobby').classList.toggle('hidden', !inLobby || !myId);
  document.body.classList.toggle('in-lobby', inLobby && !!myId);
  if (!inLobby) {
    $('howto').classList.add('hidden');
    return;
  }
  endMsg = null;
  $('end').classList.add('hidden');
  const l = lobby;
  const me = l.players.find((p) => p.id === myId);
  const solo = l.settings.mode === 'solo';
  $('lobby-code').textContent = l.code;
  $('bank-info').textContent = `${l.bank.count} questions · ${l.bank.subjects.join(', ') || 'none'}${
    l.bank.curriculum ? ` · ${l.bank.curriculum}` : ''
  }`;
  $('lobby-count').textContent = String(l.players.length);
  $('lobby-pick').textContent = solo ? 'Everyone for themselves' : 'Pick your team';
  $('teams').dataset.n = String(solo ? 1 : l.settings.teamCount);
  if (solo) {
    $('teams').innerHTML = `<ul class="solo-list">${l.players
      .map((p) => `<li class="${p.id === myId ? 'me' : ''}">${esc(p.name)}</li>`)
      .join('')}</ul>`;
  } else $('teams').innerHTML = Array.from({ length: l.settings.teamCount }, (_, i) => teamDef(i))
    .map((t) => {
      const members = l.players.filter((p) => p.team === t.id);
      const mine = me?.team === t.id;
      return `<button type="button" class="team ${mine ? 'mine' : ''}" data-team="${t.id}" style="--c:${t.color}">
        <div class="team-head"><h4>${t.name}</h4><span class="team-n">${members.length}</span></div>
        <ul>${members
          .map(
            (p) =>
              `<li class="${p.id === myId ? 'me' : ''}">${esc(p.name)}</li>`,
          )
          .join('')}</ul>
        <span class="team-cta">${mine ? 'Your team' : 'Tap to join'}</span></button>`;
    })
    .join('');
  $('teams').querySelectorAll<HTMLElement>('.team').forEach((el) => {
    el.onclick = () => net.send({ t: 'team', team: Number(el.dataset.team) });
  });
  // The teacher sets the game up and starts it; students see what was chosen.
  $('lobby-mode').innerHTML = [
    solo ? 'Solo' : `${l.settings.teamCount} teams`,
    l.settings.maxTurns > 0 ? `${l.settings.maxTurns} turns` : 'No turn limit',
  ]
    .map((x) => `<span>${x}</span>`)
    .join('');
  $('lobby-note').textContent = l.teacherOnline
    ? 'Waiting for your teacher to start the game…'
    : 'Your teacher has closed the game page. Waiting for them to come back…';
}

// How to play: a modal behind the i button, so the lobby stays clean.
const howto = $('howto');
const setHowto = (open: boolean): void => void howto.classList.toggle('hidden', !open);
$('info-btn').onclick = () => setHowto(true);
$('howto-close').onclick = () => setHowto(false);
howto.onclick = (e) => {
  if (e.target === howto) setHowto(false);
};
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !howto.classList.contains('hidden')) setHowto(false);
});

// ---------------------------------------------------------------- stages

const BANNERS: Record<Stage, [string, string]> = {
  quiz: ['ANSWER', 'Answer as many as you can. Wrong answers cost time.'],
  plan: ['PLAN', 'Plan 5 beats. Enemies can’t see your plan.'],
  exec: ['SHOOT', 'Every plan plays out at once.'],
};

function onStageChange(s: SnapMsg): void {
  if (!s.stage) return;
  const [title, sub] = BANNERS[s.stage];
  const b = $('banner');
  b.innerHTML = `${title}<small>Turn ${s.turn}${s.maxTurns > 0 ? ` of ${s.maxTurns}` : ''} · ${sub}</small>`;
  b.classList.add('show');
  setTimeout(() => b.classList.remove('show'), 1400);
  if (s.stage === 'plan') {
    planner.reset();
    setTool('move');
    lastPlanSent = 0;
  }
  if (s.stage === 'exec') {
    // Freeze the plans so they can be drawn faintly while they play out.
    replayPlans = lastPlans.map((p) => ({ ...p, faint: true, sel: null }));
    armed = null;
  }
  if (s.stage === 'quiz') replayPlans = [];
}

function modsFrom(fx: AbilityId[]): MoveMods {
  return { canRoll: !fx.includes('root'), speedMult: fx.includes('haste') ? PLAYER.hasteMult : 1 };
}
const myMods = (s: SnapMsg): MoveMods => modsFrom(s.you?.fx ?? []);

/** The plans drawn during the last planning frame, kept for the replay. */
let lastPlans: PlanDraw[] = [];

/** Your plan and your teammates' plans, ready to draw. */
function currentPlans(s: SnapMsg): PlanDraw[] {
  const out: PlanDraw[] = [];
  for (const a of s.allyPlans) {
    const p = s.players.find((x) => x.id === a.id);
    if (p) out.push(planDraw(simulatePlan(p, a.plan, modsFrom(p.fx)), a.plan, p.team, false, 99));
  }
  const you = s.you;
  if (you?.alive) {
    const d = planDraw(planner.preview(you, myMods(s)), planner.budgeted().plan, you.team, true, you.ammo);
    out.push({ ...d, sel: planner.sel });
  }
  return out;
}

function planDraw(preview: PlanDraw['preview'], plan: Plan, team: number, mine: boolean, ammo: number): PlanDraw {
  return { preview, plan, color: teamColor(team), mine, ammo, sel: null, faint: false };
}

function onSnap(s: SnapMsg): void {
  const you = s.you;
  const live = s.phase === 'live';
  const living = live && !!you?.inRound && you.alive;
  const dead = live && !!you?.inRound && !you.alive;

  const key = `${s.phase}:${s.turn}:${s.stage}`;
  if (key !== lastStageKey) {
    if (s.phase === 'countdown') {
      quiz.reset();
      world.reset();
      world.onSnap(s);
      armed = null;
      replayPlans = [];
    }
    if (live) onStageChange(s);
    lastStageKey = key;
  }

  document.body.classList.toggle('is-dead', dead);
  // Living players answer on a full-screen card, so nothing else competes for attention.
  document.body.classList.toggle('answering', living && s.phase === 'live' && s.stage === 'quiz' && !!you?.inRound);
  $('hud').classList.toggle('hidden', !living);
  $('dead').classList.toggle('hidden', !dead);
  $('planbar').classList.toggle('hidden', !(living && s.stage === 'plan'));

  // The question card: centred while alive, docked in the support panel while out.
  const quizEl = $('quiz');
  if (dead && quizEl.parentElement !== $('dead-quiz-slot')) {
    $('dead-quiz-slot').appendChild(quizEl);
    quizEl.classList.add('docked');
  } else if (!dead && quizEl.parentElement !== document.body) {
    document.body.appendChild(quizEl);
    quizEl.classList.remove('docked');
  }

  const center = $('center');
  if (s.phase === 'countdown') {
    center.classList.remove('hidden');
    center.textContent = String(Math.ceil(s.ticksLeft / TICK_RATE));
  } else center.classList.add('hidden');

  renderTopbar(s);
  renderQuizHead(s, dead);
  if (living && you) renderVitals(s);
  if (living && s.stage === 'plan') {
    // Price the plan against the AP and ammo you have right now (purchases and AP Drain change them).
    planner.ap = you!.ap;
    planner.ammo = you!.ammo;
    renderPlanBar(s);
  }
  if (dead && s.pool) renderDead(s);
}

function renderTopbar(s: SnapMsg): void {
  $('topbar').classList.toggle('hidden', s.phase !== 'live');
  if (s.phase !== 'live' || !s.stage) return;
  const secs = Math.ceil(s.ticksLeft / TICK_RATE);
  const stage =
    s.stage === 'exec'
      ? `SHOOT · beat ${Math.min(TURN.beats, Math.floor(s.execTick / TURN.beatTicks) + 1)}/${TURN.beats}`
      : `${BANNERS[s.stage][0]} ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const turnText = s.maxTurns > 0 ? `Turn ${s.turn}/${s.maxTurns}` : `Turn ${s.turn}`;
  const timer = `<div class="timer"><span class="muted">${turnText}</span> ${stage}</div>`;
  // Solo games can have up to 30 "teams": the leaderboard says enough there.
  const chips = (s.teams.length > 4 ? [] : s.teams)
    .filter((t) => t.members > 0)
    .map(
      (t) =>
        `<div class="teamchip" style="--c:${teamDef(t.id).color}"><span class="dots">${'●'.repeat(t.alive)}${'○'.repeat(
          t.members - t.alive,
        )}</span> ${t.total}</div>`,
    )
    .join('');
  $('topbar').innerHTML = timer + chips;
  renderBoard(s);
  $('feed').innerHTML = world.feed.map((f) => `<div style="--c:${f.color}">${esc(f.text)}</div>`).join('');
}

/** Live leaderboard: every player in the round by score. */
function renderBoard(s: SnapMsg): void {
  const el = $('board');
  el.classList.toggle('hidden', s.phase !== 'live');
  const rows = [...s.players]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map(
      (p) =>
        `<div class="row ${p.alive ? '' : 'out'} ${p.id === myId ? 'me' : ''}" style="--c:${teamColor(p.team)}"><span class="dot"></span>${esc(p.name)}<b>${p.score}</b></div>`,
    )
    .join('');
  const html = `<h4>Leaderboard</h4>${rows}`;
  if (el.dataset.sig !== html) {
    el.dataset.sig = html;
    el.innerHTML = html;
  }
}

function renderQuizHead(s: SnapMsg, dead: boolean): void {
  const el = $('quizhead');
  const show = s.phase === 'live' && s.stage === 'quiz' && !!s.you?.inRound;
  el.classList.toggle('hidden', !show);
  el.classList.toggle('dead', dead);
  if (!show) return;
  const y = s.you!;
  const sig = `${y.difficulty}:${y.turnEarned}:${dead}`;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.innerHTML = `<span>${dead ? 'To team pool' : 'Earned'} <b>+${fmtAp(y.turnEarned)} AP</b></span>
    <span class="diff">${[1, 2, 3].map((d) => `<button data-d="${d}" class="${y.difficulty === d ? 'on' : ''}">${DIFF[d]}</button>`).join('')} <kbd>R</kbd></span>`;
  el.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    b.onclick = () => setDifficulty(Number(b.dataset.d) as Difficulty);
  });
}

function setDifficulty(d: Difficulty): void {
  net.send({ t: 'difficulty', difficulty: d });
}

function renderVitals(s: SnapMsg): void {
  const y = s.you!;
  $('score-num').textContent = String(y.score);
  $('ammo-num').textContent = `${y.ammo}${y.doubleShotCharges ? `  ×2 (${y.doubleShotCharges})` : ''}`;
  $('ap-num').textContent = fmtAp(y.ap);
  $('ap-cap').textContent = y.ap >= LIVING_AP_CAP ? 'full, spend it' : `/ ${fmtAp(LIVING_AP_CAP)}`;
  $('my-fx').innerHTML = y.fx
    .map((id) => `<span class="${ABILITIES[id].kind}">${ABILITIES[id].icon} ${ABILITIES[id].name}${id === 'shield' ? ` (${y.shieldCharges})` : ''}</span>`)
    .join('');
}

function renderPlanBar(s: SnapMsg): void {
  const y = s.you!;
  const prev = planner.preview(y, myMods(s));
  const budget = planner.budgeted();
  const shotIdxByBeat = new Map<number, number>();
  prev.shots.forEach((sh, i) => shotIdxByBeat.set(sh.beat, i));
  const costEl = $('plancost');
  const costHtml = `Plan costs <b>${fmtAp(budget.cost)} AP</b> · <b>${fmtAp(y.ap - budget.cost)}</b> left <span class="muted">· move ${fmtAp(ACTION_COST.move)} · shot ${fmtAp(ACTION_COST.shot)} · stay free</span>`;
  if (costEl.innerHTML !== costHtml) costEl.innerHTML = costHtml;
  const beats = budget.plan
    .map((b, i) => {
      const shotIdx = shotIdxByBeat.get(i);
      const noAmmo = shotIdx !== undefined && shotIdx >= y.ammo;
      const tags = [
        b.to ? (b.roll ? '<span class="roll">roll</span>' : 'move') : 'stay',
        b.shoot ? `<span class="shoot">${noAmmo ? 'shoot (no ammo)' : 'shoot'}</span>` : '',
      ].join(' ');
      return `<button class="beat ${planner.sel === i ? 'sel' : ''}" data-i="${i}"><b>${i + 1}</b><span class="tags">${tags}</span></button>`;
    })
    .join('');
  const beatsEl = $('beats');
  if (beatsEl.dataset.sig !== beats) {
    beatsEl.dataset.sig = beats;
    beatsEl.innerHTML = beats;
    beatsEl.querySelectorAll<HTMLButtonElement>('.beat').forEach((b) => (b.onclick = () => planner.select(Number(b.dataset.i))));
  }
  const shopSig = `${y.ap}:${y.ammo}`;
  const shop = $('shop');
  if (shop.dataset.sig !== shopSig) {
    shop.dataset.sig = shopSig;
    shop.innerHTML = SHOP_IDS.map((id) => {
      const it = SHOP[id];
      return `<button data-id="${id}" ${y.ap < it.cost * 10 ? 'disabled' : ''}>${it.name}<span class="cost">${it.cost} AP</span><div class="muted">${it.desc}</div></button>`;
    }).join('');
    shop.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.onclick = () => buy(b.dataset.id as keyof typeof SHOP)));
  }
  const ready = $('ready');
  ready.classList.toggle('on', y.ready);
  ready.innerHTML = y.ready ? 'Ready ✓ <kbd>Enter</kbd>' : 'Ready <kbd>Enter</kbd>';
}

$('ready').onclick = () => toggleReady();
$('tool-move').onclick = () => setTool('move');
$('tool-shoot').onclick = () => setTool(tool === 'shoot' ? 'move' : 'shoot');
$('tool-roll').onclick = () => {
  if (!planner.toggleRoll()) toast(ROLL_HINT);
};
$('tool-stay').onclick = () => planner.next();
$('tool-clear').onclick = () => planner.clearBeat();
function toggleReady(): void {
  const y = world.latest?.you;
  if (!y?.alive || world.latest?.stage !== 'plan') return;
  flushPlan(true);
  net.send({ t: 'ready', ready: !y.ready });
}

function buy(item: keyof typeof SHOP): void {
  const s = world.latest;
  if (!s?.you) return;
  let target: string | undefined;
  if (SHOP[item].target === 'ally') {
    const me = s.you;
    target = s.players
      .filter((p) => p.alive && p.team === me.team && p.id !== myId)
      .sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0]?.id;
    if (!target) return toast('No living ally to resupply');
  }
  net.send({ t: 'buy', reqId: newReqId(), item, ...(target ? { target } : {}) });
}

/** Sends the plan when it changed, at most every 150 ms (or now if forced). */
function flushPlan(force = false): void {
  if (!planner.dirty) return;
  if (!force && performance.now() - lastPlanSent < 150) return;
  planner.dirty = false;
  lastPlanSent = performance.now();
  net.send({ t: 'plan', plan: planner.plan });
}

// ---------------------------------------------------------------- support layer

function renderDead(s: SnapMsg): void {
  const pool = s.pool!;
  const canCastNow = s.stage === 'quiz' || s.stage === 'plan';
  $('pool-balance').textContent = fmtAp(pool.balance);
  $('pool-avail').textContent = pool.available !== pool.balance ? `${fmtAp(pool.available)} free (rest held by a vote)` : '';
  $('pool-contrib').textContent = pool.contributions.length
    ? 'Earned by: ' + pool.contributions.map((c) => `${nameOf(c.id)} ${fmtAp(c.amount)}`).join(' · ')
    : 'Answer questions to fill the pool. Each answer earns half the AP a living player gets.';

  const card = (id: AbilityId) => {
    const a = ABILITIES[id];
    const cd = pool.cooldowns[id] ?? 0;
    const can = canCastNow && pool.available >= a.cost * 10 && cd === 0 && pool.castsLeft > 0;
    const vote = a.voteRequired && pool.deadCount >= 2 ? ' · team vote' : '';
    return `<button class="ability ${armed === id ? 'armed' : ''}" data-id="${id}" ${can ? '' : 'disabled'}>
      <span class="icon">${a.icon}</span>
      <span><div class="name">${a.name}</div><div class="desc">${a.desc}${vote}</div>${cd ? `<div class="cd">ready in ${cd} turn${cd > 1 ? 's' : ''}</div>` : ''}</span>
      <span class="cost">${a.cost}</span></button>`;
  };
  const sig = JSON.stringify([pool.available, pool.cooldowns, pool.castsLeft, armed, pool.deadCount, canCastNow]);
  const panel = $('blessings');
  if (panel.dataset.sig !== sig) {
    panel.dataset.sig = sig;
    panel.innerHTML = ABILITY_IDS.filter((id) => ABILITIES[id].kind === 'blessing').map(card).join('');
    $('curses').innerHTML = ABILITY_IDS.filter((id) => ABILITIES[id].kind === 'curse').map(card).join('');
    document.querySelectorAll<HTMLButtonElement>('.ability').forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.id as AbilityId;
        armed = armed === id ? null : id;
        panel.dataset.sig = '';
      };
    });
  }
  $('cast-hint').textContent = armed
    ? `Click ${ABILITIES[armed].kind === 'blessing' ? 'an ally' : 'an enemy'} on the map to cast ${ABILITIES[armed].name}. Esc to cancel.`
    : canCastNow
      ? `${pool.castsLeft} cast${pool.castsLeft === 1 ? '' : 's'} left this turn. Effects last until this turn's shooting ends.`
      : 'Watching the shooting. You can cast again next turn.';

  const v = pool.vote;
  const voteEl = $('vote');
  voteEl.classList.toggle('hidden', !v);
  if (v) {
    const sigV = `${v.id}:${v.yes}:${v.no}:${v.youVoted}:${Math.ceil(v.ticksLeft / TICK_RATE)}`;
    if (voteEl.dataset.sig !== sigV) {
      voteEl.dataset.sig = sigV;
      voteEl.innerHTML = `<b>Vote:</b> ${esc(nameOf(v.proposerId))} wants ${ABILITIES[v.ability].name} on ${esc(nameOf(v.targetId))}
        <div class="muted">${v.yes} yes · ${v.no} no · ${v.eligible} voting · ${Math.ceil(v.ticksLeft / TICK_RATE)}s</div>
        ${v.youVoted ? '' : '<div class="row"><button data-y="1" class="primary">Yes</button><button data-y="0">No</button></div>'}`;
      voteEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
        b.onclick = () => net.send({ t: 'vote', voteId: v.id, yes: b.dataset.y === '1' });
      });
    }
  }
}

function targetable(): Set<string> | null {
  const s = world.latest;
  if (!armed || !s?.you || s.you.alive) return null;
  const blessing = ABILITIES[armed].kind === 'blessing';
  return new Set(s.players.filter((p) => p.alive && (p.team === s.you!.team) === blessing).map((p) => p.id));
}

// ---------------------------------------------------------------- mouse

canvas.addEventListener('pointerdown', (e) => {
  const s = world.latest;
  if (!s?.you) return;
  const w = toWorld(view, e.offsetX, e.offsetY);

  const t = targetable();
  if (t) {
    if (e.button !== 0) return;
    const hit = world.players().find((p) => t.has(p.id) && Math.hypot(p.x - w.x, p.y - w.y) < PLAYER.radius + 14);
    if (hit && armed) {
      net.send({ t: 'cast', reqId: newReqId(), ability: armed, target: hit.id });
      armed = null;
      $('blessings').dataset.sig = '';
    }
    return;
  }

  if (s.stage === 'plan' && s.you.alive) {
    // Right-click always shoots. A tap or left-click uses the selected tool; Shoot
    // goes back to Move after one shot, so "Shoot, tap target, tap destination" plans a beat.
    if (e.button === 2 || (e.button === 0 && tool === 'shoot')) {
      if (!planner.setShot(w.x, w.y)) toast(`Not enough AP: a shot costs ${fmtAp(ACTION_COST.shot)} AP`);
      setTool('move');
    } else if (e.button === 0 && !planner.setMove(w.x, w.y, s.you, myMods(s))) {
      toast(`Not enough AP: moving costs ${fmtAp(ACTION_COST.move)} AP a beat. Staying still is free`);
    }
  }
});

// ---------------------------------------------------------------- end

function renderEnd(): void {
  const m = endMsg;
  if (!m) return;
  $('hud').classList.add('hidden');
  $('dead').classList.add('hidden');
  $('quizhead').classList.add('hidden');
  quiz.reset();
  // Solo: every player is their own team, so the winner is a player.
  const solo = lobby?.settings.mode === 'solo';
  const winnerName =
    m.winner === null ? '' : solo ? esc(m.players.find((p) => p.team === m.winner)?.name ?? '?') : teamDef(m.winner).name;
  const title =
    m.winner === null ? 'Draw' : `<span class="team-name" style="--c:${teamDef(m.winner).color}">${winnerName}</span> wins`;
  const why =
    m.reason === 'elimination'
      ? solo ? 'One player left standing · the highest score wins' : 'One team left standing · the higher score wins'
      : m.reason === 'time'
        ? 'Turn limit reached · the higher score wins'
        : 'Scores were tied';
  const teams = m.teams
    .filter((t) => t.members > 0)
    .map(
      (t) =>
        `<tr><td class="team-name" style="--c:${teamDef(t.id).color}">${teamDef(t.id).name}</td><td>${t.eliminations}</td><td>${t.alive}</td><td>${t.academic}</td><td><b>${t.total}</b></td></tr>`,
    )
    .join('');
  const players = [...m.players]
    .sort((a, b) => b.score - a.score)
    .map(
      (p) =>
        `<tr><td class="team-name" style="--c:${teamDef(p.team).color}">${esc(p.name)}${p.alive ? '' : ' <span class="muted">out</span>'}</td><td><b>${p.score}</b></td><td>${p.kills}</td><td>${p.correct}/${p.correct + p.wrong}</td><td>${fmtAp(p.apEarned)}</td><td>${fmtAp(p.contributed)}</td></tr>`,
    )
    .join('');
  $('end-card').innerHTML = `<h2>${title}</h2><div class="muted">${why}</div>
    ${solo ? '' : `<table><tr><th>Team</th><th>Kills</th><th>Alive</th><th>From answers</th><th>Score</th></tr>${teams}</table>`}
    <table><tr><th>Player</th><th>Score</th><th>Kills</th><th>Correct</th><th>AP earned</th><th>To pool</th></tr>${players}</table>
    <p class="muted">Back to the lobby in a few seconds.</p>`;
  $('end').classList.remove('hidden');
}

// ---------------------------------------------------------------- keys

function handleKeys(): void {
  const s = world.latest;
  const keys = input.takePressed();
  if (!s || s.phase !== 'live' || !s.you?.inRound) return;
  for (const k of keys) {
    if (k === 'Escape') armed = null;
    const digit = /^Digit([1-6])$/.exec(k)?.[1];
    if (s.stage === 'quiz') {
      if (digit) quiz.pickKey(Number(digit));
      if (k === 'KeyR') setDifficulty(((s.you.difficulty % 3) + 1) as Difficulty);
      continue;
    }
    if (s.stage !== 'plan' || !s.you.alive) continue;
    if (digit) planner.select(Number(digit) - 1);
    if (k === 'Space' && !planner.toggleRoll()) toast(ROLL_HINT);
    if (k === 'Tab') planner.next();
    if (k === 'Backspace' || k === 'Delete') planner.clearBeat();
    if (k === 'Enter') toggleReady();
  }
}

// ---------------------------------------------------------------- loop

function resize(): void {
  dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  // Measure the plan bar now (even while hidden) so the arena doesn't jump when
  // the plan stage first opens. Rotating a phone re-measures it.
  const pb = $('planbar');
  const hidden = pb.classList.contains('hidden');
  pb.style.visibility = 'hidden';
  pb.classList.remove('hidden');
  planBarSpace = Math.max(PLAN_BAR_SPACE, pb.offsetHeight + 16);
  if (hidden) pb.classList.add('hidden');
  pb.style.visibility = '';
}
addEventListener('resize', resize);
resize();

function frame(): void {
  handleKeys();
  world.prune();
  quiz.frame();
  const s = world.latest;
  const you = s?.you;
  // The card only belongs to the answer stage; a lingering result must not cover the map.
  if (s?.stage !== 'quiz') $('quiz').classList.add('hidden');
  const planning = s?.stage === 'plan' && !!you?.alive;
  // The layout stays the same for the whole round, so the arena never jumps:
  // living players keep room for the plan bar, the eliminated for their side panel.
  const live = s?.phase === 'live' && !!you?.inRound;
  const deadNow = live && !you!.alive;
  const pb = $('planbar');
  if (!pb.classList.contains('hidden')) planBarSpace = Math.max(planBarSpace, pb.offsetHeight + 16);
  view = fitView(innerWidth, innerHeight, live && !deadNow ? planBarSpace : 0, deadNow ? Math.min(380, innerWidth * 0.5) : 0);
  if (planning) flushPlan();

  const t = targetable();
  hoverId = null;
  if (t) {
    const w = toWorld(view, input.pointer.sx, input.pointer.sy);
    hoverId = world.players().find((p) => t.has(p.id) && Math.hypot(p.x - w.x, p.y - w.y) < PLAYER.radius + 14)?.id ?? null;
  }
  canvas.style.cursor = t ? (hoverId ? 'pointer' : 'default') : planning ? 'crosshair' : 'default';

  let plans: PlanDraw[] = [];
  if (s?.stage === 'plan') plans = lastPlans = currentPlans(s);
  else if (s?.stage === 'exec') plans = replayPlans;
  draw(ctx, view, world, {
    myId,
    dead: !!you?.inRound && !you.alive && s?.phase === 'live',
    fogCenter: you?.alive && you.fx.includes('fog') ? { x: you.x, y: you.y } : null,
    targetable: t,
    hoverId,
    plans,
    reach: planning && s && you ? planner.reach(you, myMods(s)) : null,
  }, dpr);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- toast

let toastTimer = 0;
function toast(text: string, good = false): void {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('good', good);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2200);
}
