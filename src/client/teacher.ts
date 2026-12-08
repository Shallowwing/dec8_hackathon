// The teacher's page: create a game (or rejoin it after a refresh), choose the
// mode and questions, manage students, start and stop rounds, and watch the
// scores live. The server checks every action; this page only asks.
import { fmtAp, teamDef } from '../shared/constants';
import type {
  CustomQuestionInput, Difficulty, EndMsg, QuestionSet, ServerMsg, SnapMsg, TeacherMsg, TeacherStateMsg,
} from '../shared/protocol';
import { AI_PROMPT, parseQuestions, type ImportResult } from './importQuestions';
import { MAX_GAME_QUESTIONS, SetLibrary, exportSet, type GameSetChoice } from './questionSets';
import { Net } from './net';
import { draw, fitView } from './render';
import { World } from './world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DIFF = ['', 'Easy', 'Medium', 'Hard'];
const STAGES: Record<string, string> = { quiz: 'Answering', plan: 'Planning', exec: 'Shooting' };
const SAVED = 'aa-teacher-game';

let state: TeacherStateMsg | null = null;
let connected = false;
/** The arena as the server shows it to spectators: positions, bullets, scores. No plans. */
const world = new World();

const REASONS: Record<string, string> = {
  wrong_password: 'Wrong password',
  server_full: 'The server is running as many games as it can. Try again later',
  round_in_progress: 'Not while a round is running',
  need_players_on_two_teams: 'Students need to be on at least two teams',
  need_two_players: 'Solo needs at least two students',
  no_questions: 'There are no questions to use. Tick the Fun quiz or one of your question sets',
  not_running: 'No round is running',
  solo_mode: 'Not in solo mode',
  no_such_player: 'That student has left',
  no_such_question: 'That question is already gone',
  invalid_team: 'That team does not exist',
};
const reasonText = (r: string) =>
  r.startsWith('question_invalid: ') ? `Check the question: ${r.slice(18)}` : (REASONS[r] ?? r.replace(/_/g, ' '));

function toast(text: string, good = false): void {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('good', good);
  t.classList.add('show');
  clearTimeout((t as unknown as { timer?: number }).timer);
  (t as unknown as { timer?: number }).timer = window.setTimeout(() => t.classList.remove('show'), 2600);
}

const send = (m: TeacherMsg) => net.send(m);

// ---------------------------------------------------------------- connection

const net = new Net(onMessage, () => {
  connected = false;
  render();
  // Try to get the game back (the server keeps it while the teacher is away).
  setTimeout(rejoinOrCreateScreen, 1500);
});

function saved(): { code: string; key: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED) ?? 'null');
    return v && typeof v.code === 'string' && typeof v.key === 'string' ? v : null;
  } catch {
    return null;
  }
}

function rejoinOrCreateScreen(): void {
  const s = saved();
  if (s) net.open({ t: 'teach_join', code: s.code, key: s.key });
  else showCreate();
}

function showCreate(): void {
  $('create').classList.remove('hidden');
  $('game-ui').classList.add('hidden');
  $<HTMLButtonElement>('create-form').querySelector('button')!.disabled = false;
}

$<HTMLFormElement>('create-form').onsubmit = (e) => {
  e.preventDefault();
  $('create-error').textContent = '';
  $<HTMLButtonElement>('create-form').querySelector('button')!.disabled = true;
  const pw = $<HTMLInputElement>('create-password');
  net.open({ t: 'teach_create', ...(pw.classList.contains('hidden') ? {} : { password: pw.value }) });
};

function onMessage(m: ServerMsg): void {
  switch (m.t) {
    case 'teacher':
      connected = true;
      localStorage.setItem(SAVED, JSON.stringify({ code: m.code, key: m.key }));
      $('create').classList.add('hidden');
      $('game-ui').classList.remove('hidden');
      break;
    case 'teach_state':
      state = m;
      if (m.phase === 'lobby') world.reset();
      render();
      break;
    case 'snap':
      world.onSnap(m);
      break;
    case 'ev': {
      const players = world.latest?.players ?? [];
      const p = (id: string) => players.find((x) => x.id === id);
      world.addEvents(m.list, (id) => p(id)?.name ?? '?', (id) => teamDef(p(id)?.team ?? 0).color, null);
      break;
    }
    case 'denied':
      if (m.action === 'teach_join') {
        // The game is gone (server restarted, or it sat empty too long).
        localStorage.removeItem(SAVED);
        showCreate();
      } else if (m.action === 'teach_create') {
        if (m.reason === 'wrong_password') $('create-password').classList.remove('hidden');
        $('create-error').textContent = reasonText(m.reason);
        $<HTMLButtonElement>('create-form').querySelector('button')!.disabled = false;
      } else if (m.action === 'teach_add_q') {
        if (syncing) syncRefused.push(reasonText(m.reason));
        else $('q-error').textContent = reasonText(m.reason);
      } else toast(reasonText(m.reason));
      break;
  }
}

// ---------------------------------------------------------------- render

function render(): void {
  const s = state;
  if (!s) return;
  const lobby = s.phase === 'lobby';
  $('t-code').textContent = s.code;
  const online = s.players.filter((p) => p.connected);
  $('t-status').textContent = !connected
    ? 'Reconnecting…'
    : lobby
      ? `In the lobby · ${online.length} student${online.length === 1 ? '' : 's'} joined`
      : s.phase === 'countdown'
        ? `Starting in ${s.secondsLeft}…`
        : s.phase === 'ended'
          ? 'Round over · back to the lobby in a few seconds'
          : `Turn ${s.turn}${s.settings.maxTurns ? ` of ${s.settings.maxTurns}` : ''} · ${STAGES[s.stage ?? 'quiz']} · ${s.secondsLeft}s`;

  $('live').classList.toggle('hidden', lobby);
  $('arena-view').classList.toggle('hidden', lobby);
  $('setup').classList.toggle('locked', !lobby);
  renderSettings(s, lobby);
  renderStudents(s, lobby);
  renderQuestions(s);
  if (!lobby) renderLive(s);
  renderResult(s.lastResult, s);
}

function renderSettings(s: TeacherStateMsg, lobby: boolean): void {
  const solo = s.settings.mode === 'solo';
  document.querySelectorAll<HTMLButtonElement>('#mode button').forEach((b) => {
    b.classList.toggle('on', b.dataset.mode === s.settings.mode);
    b.disabled = !lobby;
  });
  $('mode-help').textContent = solo
    ? 'Every student plays on their own. The highest score wins when one student is left.'
    : 'Students play in teams. The team with the higher score wins when one team is left.';
  $('teams-field').classList.toggle('hidden', solo);
  $('team-tools').classList.toggle('hidden', solo || !lobby);
  setSelect('team-count', String(s.settings.teamCount), !lobby);
  setSelect('max-turns', String(s.settings.maxTurns), !lobby);
  const start = $<HTMLButtonElement>('start');
  start.disabled = !lobby;
  const online = s.players.filter((p) => p.connected).length;
  $('start-note').textContent = !lobby
    ? 'A round is running.'
    : s.questions.count === 0
      ? 'No questions selected yet.'
      : online < 2
        ? 'Waiting for at least two students.'
        : `${online} students · ${s.questions.count} questions ready.`;
}

function setSelect(id: string, value: string, disabled: boolean): void {
  const el = $<HTMLSelectElement>(id);
  if (![...el.options].some((o) => o.value === value)) el.add(new Option(value, value));
  if (document.activeElement !== el) el.value = value;
  el.disabled = disabled;
}

function renderStudents(s: TeacherStateMsg, lobby: boolean): void {
  const online = s.players.filter((p) => p.connected);
  // Uneven teams: say so, with the sizes, so the teacher can fix it before starting.
  const sizes = Array.from({ length: s.settings.teamCount }, (_, t) => online.filter((p) => p.team === t).length);
  const uneven = s.settings.mode === 'teams' && lobby && online.length > 1 && Math.max(...sizes) - Math.min(...sizes) > 1;
  $('balance-note').classList.toggle('hidden', !uneven);
  if (uneven) {
    $('balance-note').textContent = `Teams are uneven: ${sizes.map((n, t) => `${teamDef(t).name} ${n}`).join(' · ')}. Press Shuffle or Balance by score.`;
  }
  $('student-count').textContent = online.length ? `(${online.length})` : '';
  $('students-empty').classList.toggle('hidden', online.length > 0);
  const solo = s.settings.mode === 'solo';
  const teamOptions = (team: number) =>
    Array.from({ length: s.settings.teamCount }, (_, i) => `<option value="${i}" ${i === team ? 'selected' : ''}>${teamDef(i).name}</option>`).join('');
  const row = (p: TeacherStateMsg['players'][number]) => `<li>
      <span class="dot" style="--c:${solo && !lobby ? teamDef(p.team).color : solo ? 'var(--edge)' : teamDef(p.team).color}"></span>
      <span class="name">${esc(p.name)}</span>
      ${!solo && lobby ? `<select data-team-for="${p.id}" aria-label="Team">${teamOptions(p.team)}</select>` : ''}
      <button type="button" class="kick" data-kick="${p.id}" title="Remove from the game" aria-label="Remove ${esc(p.name)}">&times;</button>
    </li>`;
  let html: string;
  if (solo) html = `<ul class="t-students">${online.map(row).join('')}</ul>`;
  else {
    html = Array.from({ length: s.settings.teamCount }, (_, t) => {
      const members = online.filter((p) => p.team === t);
      return `<div class="t-team" style="--c:${teamDef(t).color}"><h4>${teamDef(t).name} <span class="muted">${members.length}</span></h4>
        <ul class="t-students">${members.map(row).join('') || '<li class="muted">nobody</li>'}</ul></div>`;
    }).join('');
  }
  const el = $('students');
  // Don't rebuild while the teacher has a team menu open.
  if (el.dataset.sig === html || el.contains(document.activeElement)) return;
  el.dataset.sig = html;
  el.innerHTML = html;
  el.querySelectorAll<HTMLSelectElement>('select[data-team-for]').forEach((sel) => {
    sel.onchange = () => {
      send({ t: 'teach_team', id: sel.dataset.teamFor!, team: Number(sel.value) });
      sel.blur();
    };
  });
  el.querySelectorAll<HTMLButtonElement>('[data-kick]').forEach((b) => {
    b.onclick = () => {
      const p = s.players.find((x) => x.id === b.dataset.kick);
      if (p && confirm(`Remove ${p.name} from the game?`)) send({ t: 'teach_kick', id: p.id });
    };
  });
}

function renderQuestions(s: TeacherStateMsg): void {
  const q = s.questions;
  const choice = lib.choice(s.code);
  $('q-count').textContent = `· ${q.count} in this game`;
  renderSets(s, choice);
  $('bank-subjects').classList.toggle('hidden', !choice.fun);
  const picked = new Set((q.subjects ?? []).map((x) => x.toLowerCase()));
  const subjHtml =
    q.available
      .map((sub) => `<label><input type="checkbox" value="${esc(sub)}" ${picked.has(sub.toLowerCase()) ? 'checked' : ''}/> ${esc(sub)}</label>`)
      .join('') || '<span class="muted">The question bank is empty.</span>';
  const subjects = $('subjects');
  if (subjects.dataset.sig !== subjHtml) {
    subjects.dataset.sig = subjHtml;
    subjects.innerHTML = subjHtml;
    subjects.querySelectorAll<HTMLInputElement>('input').forEach((box) => {
      box.onchange = () => {
        const list = [...subjects.querySelectorAll<HTMLInputElement>('input:checked')].map((b) => b.value);
        send({ t: 'teach_settings', subjects: list.length ? list : null });
      };
    });
  }
  $('subject-list').innerHTML = q.available.map((sub) => `<option value="${esc(sub)}">`).join('');
}

/** The set list: the built-in Fun quiz, then this browser's sets, each with a tick for this game. */
function renderSets(s: TeacherStateMsg, choice: GameSetChoice): void {
  const sets = lib.all();
  const row = (on: boolean, data: string, name: string, info: string, tools: string) =>
    `<div class="set-row ${on ? 'on' : ''}"><label><input type="checkbox" ${data} ${on ? 'checked' : ''}/><span>${name}</span></label><small>${info}</small>${tools}</div>`;
  const html =
    row(choice.fun, 'data-fun', 'Fun quiz <span class="tag">built in</span>', `${s.questions.bankCount} questions`, '') +
    sets
      .map((set) =>
        row(
          choice.sets.includes(set.id),
          `data-set="${set.id}"`,
          esc(set.name),
          `${set.questions.length} question${set.questions.length === 1 ? '' : 's'}`,
          `<button type="button" data-view="${set.id}">View</button><button type="button" data-export="${set.id}" title="Download as a file to share">Export</button><button type="button" class="kick" data-delset="${set.id}" title="Delete set" aria-label="Delete set">&times;</button>`,
        ),
      )
      .join('');
  const el = $('sets');
  if (el.dataset.sig !== html) {
    el.dataset.sig = html;
    el.innerHTML = html;
    el.querySelector<HTMLInputElement>('[data-fun]')!.onchange = (e) => changeChoice({ fun: (e.target as HTMLInputElement).checked });
    el.querySelectorAll<HTMLInputElement>('input[data-set]').forEach((box) => {
      box.onchange = () => {
        const c = lib.choice(s.code);
        const id = box.dataset.set!;
        changeChoice({ sets: box.checked ? [...c.sets, id] : c.sets.filter((x) => x !== id) });
      };
    });
    el.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => (b.onclick = () => openSetView(b.dataset.view!)));
    el.querySelectorAll<HTMLButtonElement>('[data-export]').forEach((b) => (b.onclick = () => downloadSet(b.dataset.export!)));
    el.querySelectorAll<HTMLButtonElement>('[data-delset]').forEach((b) => (b.onclick = () => deleteSet(b.dataset.delset!)));
  }
  $('set-list').innerHTML = sets.map((set) => `<option value="${esc(set.name)}">`).join('');
  const { cut } = lib.questionsFor(choice);
  $('sets-note').textContent = syncing
    ? 'Updating the game…'
    : !choice.fun && !choice.sets.length
      ? 'Tick at least one set to start a game.'
      : cut
        ? `Only the first ${MAX_GAME_QUESTIONS} questions of your ticked sets fit in one game.`
        : syncNote;
  if (viewing) renderSetView();
}

function renderLive(s: TeacherStateMsg): void {
  const solo = s.settings.mode === 'solo';
  $('live-title').textContent =
    s.phase === 'countdown' ? 'Starting…' : s.phase === 'ended' ? 'Round over' : `Turn ${s.turn} · ${STAGES[s.stage ?? 'quiz']}`;
  $<HTMLButtonElement>('stop').disabled = s.phase === 'ended';
  $('live-teams').innerHTML = solo
    ? ''
    : s.teams
        .filter((t) => t.members > 0)
        .map(
          (t) =>
            `<div class="t-teamchip" style="--c:${teamDef(t.id).color}"><b>${teamDef(t.id).name}</b> ${t.total} pts · ${t.alive}/${t.members} alive</div>`,
        )
        .join('');
  $('live-rows').innerHTML = s.players
    .filter((p) => p.inRound)
    .sort((a, b) => b.score - a.score)
    .map((p) => {
      const total = p.correct + p.wrong;
      const status = !p.connected ? 'left' : p.alive ? 'alive' : 'out (supporting)';
      return `<tr class="${p.alive ? '' : 'out'}"><td><span class="dot" style="--c:${teamDef(p.team).color}"></span>${esc(p.name)}</td>
        <td>${status}</td><td><b>${p.score}</b></td><td>${p.kills}</td><td>${p.correct}/${total}</td>
        <td>${total ? Math.round((100 * p.correct) / total) + '%' : '–'}</td><td>${p.alive ? fmtAp(p.ap) : '–'}</td></tr>`;
    })
    .join('');
}

function renderResult(r: EndMsg | null, s: TeacherStateMsg): void {
  const el = $('result');
  el.classList.toggle('hidden', !r);
  if (!r) return;
  const solo = s.settings.mode === 'solo';
  const winner =
    r.winner === null
      ? 'Draw'
      : `${esc(solo ? (r.players.find((p) => p.team === r.winner)?.name ?? '?') : teamDef(r.winner).name)} won`;
  const rows = [...r.players]
    .sort((a, b) => b.score - a.score)
    .map((p) => {
      const total = p.correct + p.wrong;
      return `<tr><td><span class="dot" style="--c:${teamDef(p.team).color}"></span>${esc(p.name)}</td><td><b>${p.score}</b></td><td>${p.kills}</td>
        <td>${p.correct}/${total}</td><td>${total ? Math.round((100 * p.correct) / total) + '%' : '–'}</td></tr>`;
    })
    .join('');
  const html = `<h2>Last round: ${winner}</h2>
    <table class="t-table"><thead><tr><th>Student</th><th>Score</th><th>Kills</th><th>Correct</th><th>Accuracy</th></tr></thead><tbody>${rows}</tbody></table>`;
  if (el.dataset.sig !== html) {
    el.dataset.sig = html;
    el.innerHTML = html;
  }
}

// ---------------------------------------------------------------- controls

document.querySelectorAll<HTMLButtonElement>('#mode button').forEach((b) => {
  b.onclick = () => send({ t: 'teach_settings', settings: { mode: b.dataset.mode as 'teams' | 'solo' } });
});
$<HTMLSelectElement>('team-count').onchange = (e) =>
  send({ t: 'teach_settings', settings: { teamCount: Number((e.target as HTMLSelectElement).value) } });
$<HTMLSelectElement>('max-turns').onchange = (e) =>
  send({ t: 'teach_settings', settings: { maxTurns: Number((e.target as HTMLSelectElement).value) } });
$('start').onclick = () => send({ t: 'teach_start' });
$('stop').onclick = () => {
  if (confirm('Stop the game for everyone? This round will not count.')) send({ t: 'teach_stop' });
};
$('shuffle').onclick = () => send({ t: 'teach_shuffle', by: 'random' });
$('balance').onclick = () => send({ t: 'teach_shuffle', by: 'score' });
$('fullscreen').onclick = () => {
  const el = $('arena-view');
  if (document.fullscreenElement) void document.exitFullscreen();
  else void el.requestFullscreen?.();
};
document.addEventListener('fullscreenchange', () => {
  $('fullscreen').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
});
$('copy-link').onclick = async () => {
  if (!state) return;
  const link = `${location.origin}/?code=${state.code}`;
  try {
    await navigator.clipboard.writeText(link);
    toast(`Copied ${link}`, true);
  } catch {
    prompt('Copy this link for your class:', link);
  }
};

// ---- writing a question

let qType: 'mcq' | 'short' = 'mcq';
const CHOICES = 4;
$('q-choices').innerHTML = Array.from(
  { length: CHOICES },
  (_, i) => `<label class="q-choice"><input type="radio" name="q-right" value="${i}" ${i === 0 ? 'checked' : ''} title="The right answer"/>
    <input class="q-choice-text" maxlength="200" placeholder="${i < 2 ? `Choice ${i + 1}` : `Choice ${i + 1} (optional)`}" /></label>`,
).join('');

function setQType(t: 'mcq' | 'short'): void {
  qType = t;
  document.querySelectorAll<HTMLButtonElement>('#q-type button').forEach((b) => b.classList.toggle('on', b.dataset.type === t));
  $('q-choices').classList.toggle('hidden', t !== 'mcq');
  $('q-accepted').classList.toggle('hidden', t !== 'short');
}
document.querySelectorAll<HTMLButtonElement>('#q-type button').forEach((b) => {
  b.onclick = () => setQType(b.dataset.type as 'mcq' | 'short');
});

$<HTMLFormElement>('q-form').onsubmit = (e) => {
  e.preventDefault();
  $('q-error').textContent = '';
  const prompt = $<HTMLTextAreaElement>('q-prompt').value.trim();
  const subject = $<HTMLInputElement>('q-subject').value.trim();
  const difficulty = Number($<HTMLSelectElement>('q-diff').value) as Difficulty;
  let q: CustomQuestionInput;
  if (qType === 'mcq') {
    const inputs = [...document.querySelectorAll<HTMLInputElement>('.q-choice-text')];
    const rightIdx = Number(document.querySelector<HTMLInputElement>('input[name="q-right"]:checked')?.value ?? 0);
    // Blank choices are skipped; the right answer's index moves with them.
    const filled = inputs.map((el, i) => ({ text: el.value.trim(), right: i === rightIdx })).filter((c) => c.text);
    if (filled.length < 2) return void ($('q-error').textContent = 'Write at least two choices.');
    const answerIndex = filled.findIndex((c) => c.right);
    if (answerIndex < 0) return void ($('q-error').textContent = 'Tick the right answer next to a filled-in choice.');
    q = { type: 'mcq', prompt, subject, difficulty, choices: filled.map((c) => c.text), answerIndex };
  } else {
    const accepted = $<HTMLInputElement>('q-accepted').value.split(',').map((x) => x.trim()).filter(Boolean);
    if (!accepted.length) return void ($('q-error').textContent = 'Write at least one accepted answer.');
    q = { type: 'short', prompt, subject, difficulty, accepted };
  }
  if (!state) return;
  const set = lib.addTo($<HTMLInputElement>('q-set').value.trim() || 'My questions', [q]);
  const c = lib.choice(state.code);
  changeChoice({ sets: c.sets.includes(set.id) ? c.sets : [...c.sets, set.id] });
  $<HTMLTextAreaElement>('q-prompt').value = '';
  document.querySelectorAll<HTMLInputElement>('.q-choice-text').forEach((el) => (el.value = ''));
  $<HTMLInputElement>('q-accepted').value = '';
  toast(`Added to "${set.name}"`, true);
};

// ---- question sets (saved in this browser) and keeping the game in step with the ticked ones

const lib = new SetLibrary(localStorage);
let viewing: string | null = null;

/** Teacher messages sent a few at a time, so big changes stay under the server's rate limit. */
const outbox: TeacherMsg[] = [];
let pumping = false;
let onDrained: (() => void) | null = null;
function sendPaced(list: TeacherMsg[], done?: () => void): void {
  outbox.push(...list);
  if (done) onDrained = done;
  if (pumping) return;
  pumping = true;
  const pump = () => {
    const m = outbox.shift();
    if (!m) {
      pumping = false;
      const d = onDrained;
      onDrained = null;
      d?.();
      return;
    }
    send(m);
    setTimeout(pump, 25);
  };
  pump();
}

let syncing = false;
let syncAgain = false;
let syncRefused: string[] = [];
let syncNote = '';

function changeChoice(change: Partial<GameSetChoice>): void {
  if (!state) return;
  lib.setChoice(state.code, { ...lib.choice(state.code), ...change });
  syncGame();
}

/**
 * Makes the game's questions match the ticked sets: the right questionSet, and
 * the teacher questions on the server equal to the ticked sets' questions.
 * Questions already there in the same order are kept; the rest is replaced.
 */
function syncGame(): void {
  if (!state) return;
  if (syncing) return void (syncAgain = true);
  const c = lib.choice(state.code);
  const { questions } = lib.questionsFor(c);
  const questionSet: QuestionSet = c.fun ? (questions.length ? 'both' : 'bank') : 'custom';
  const cur = state.questions.custom;
  let keep = 0;
  while (keep < cur.length && keep < questions.length && cur[keep].prompt === questions[keep].prompt) keep++;
  const msgs: TeacherMsg[] = [
    { t: 'teach_settings', questionSet },
    ...cur.slice(keep).map((x): TeacherMsg => ({ t: 'teach_del_q', id: x.id })),
    ...questions.slice(keep).map((q): TeacherMsg => ({ t: 'teach_add_q', q })),
  ];
  syncing = true;
  syncRefused = [];
  syncNote = '';
  render();
  sendPaced(msgs, () =>
    setTimeout(() => {
      syncing = false;
      if (syncRefused.length) syncNote = `The server refused ${syncRefused.length} question${syncRefused.length === 1 ? '' : 's'}: ${syncRefused[0]}`;
      if (syncAgain) {
        syncAgain = false;
        syncGame();
      } else render();
    }, 500),
  );
}

function openSetView(id: string): void {
  viewing = id;
  renderSetView();
}

function renderSetView(): void {
  const set = viewing ? lib.get(viewing) : undefined;
  $('set-view').classList.toggle('hidden', !set);
  if (!set) return void (viewing = null);
  const name = $<HTMLInputElement>('set-view-name');
  if (document.activeElement !== name) name.value = set.name;
  const html = set.questions
    .map((q, i) => {
      const answer = q.type === 'mcq' ? (q.choices?.[q.answerIndex ?? 0] ?? '') : (q.accepted ?? []).join(' / ');
      return `<li><div><b>${esc(q.prompt)}</b><small class="muted">${esc(q.subject)} · ${DIFF[q.difficulty]} · answer: ${esc(answer)}</small></div>
      <button type="button" class="kick" data-delq="${i}" title="Delete" aria-label="Delete question">&times;</button></li>`;
    })
    .join('') || '<li class="muted">No questions left in this set.</li>';
  const list = $('set-view-list');
  if (list.dataset.sig !== html) {
    list.dataset.sig = html;
    list.innerHTML = html;
    list.querySelectorAll<HTMLButtonElement>('[data-delq]').forEach((b) => {
      b.onclick = () => {
        const fresh = lib.get(set.id);
        if (!fresh) return;
        lib.update(set.id, { questions: fresh.questions.filter((_, i) => i !== Number(b.dataset.delq)) });
        afterSetEdit(set.id);
      };
    });
  }
}

/** A set changed: update the game if it uses that set. */
function afterSetEdit(id: string): void {
  if (state && lib.choice(state.code).sets.includes(id)) syncGame();
  else render();
}

$<HTMLInputElement>('set-view-name').onchange = (e) => {
  if (!viewing) return;
  const name = (e.target as HTMLInputElement).value.trim();
  if (name) lib.update(viewing, { name: name.slice(0, 60) });
  render();
};
$('set-view-close').onclick = () => {
  viewing = null;
  renderSetView();
};

function downloadSet(id: string): void {
  const set = lib.get(id);
  if (!set) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([exportSet(set)], { type: 'application/json' }));
  a.download = `${set.name.replace(/[^\w\- ]+/g, '').trim() || 'questions'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function deleteSet(id: string): void {
  const set = lib.get(id);
  if (!set || !confirm(`Delete the set "${set.name}" (${set.questions.length} questions) from this browser? Export it first to keep a copy.`)) return;
  const used = state ? lib.choice(state.code).sets.includes(id) : false;
  lib.remove(id);
  if (viewing === id) viewing = null;
  if (state && used) changeChoice({ sets: lib.choice(state.code).sets.filter((x) => x !== id) });
  else render();
}

// ---- making a new set from pasted text or a file

let parsed: ImportResult = { questions: [], problems: [] };

function reparse(): void {
  parsed = parseQuestions($<HTMLTextAreaElement>('imp-text').value, {
    subject: $<HTMLInputElement>('imp-subject').value.trim() || 'My questions',
    difficulty: Number($<HTMLSelectElement>('imp-diff').value) as Difficulty,
  });
  const n = parsed.questions.length;
  const lines: string[] = [];
  if (n) lines.push(`<div class="ok">Found ${n} question${n === 1 ? '' : 's'}</div>`);
  if (parsed.problems.length) {
    lines.push(
      `<div class="bad">${parsed.problems.length} could not be used:</div><ul class="bad">${parsed.problems
        .slice(0, 5)
        .map((p) => `<li>${esc(p)}</li>`)
        .join('')}${parsed.problems.length > 5 ? `<li>and ${parsed.problems.length - 5} more</li>` : ''}</ul>`,
    );
  }
  if (!n && !parsed.problems.length && $<HTMLTextAreaElement>('imp-text').value.trim()) {
    lines.push('<div class="bad">No questions found. Open "Format help" to see what works.</div>');
  }
  $('imp-preview').innerHTML = lines.join('');
  const save = $<HTMLButtonElement>('imp-save');
  save.classList.toggle('hidden', !n);
  save.textContent = `Save set (${n} question${n === 1 ? '' : 's'})`;
}

let reparseTimer = 0;
$('imp-text').oninput = () => {
  clearTimeout(reparseTimer);
  reparseTimer = window.setTimeout(reparse, 150);
};
$('imp-subject').oninput = reparse;
$('imp-diff').onchange = reparse;

async function loadFile(file: File): Promise<void> {
  if (file.size > 500_000) return toast('That file is too big for a question list');
  const text = await file.text();
  $<HTMLTextAreaElement>('imp-text').value = text;
  // Name the set after the exported set's name, or the file.
  const nameBox = $<HTMLInputElement>('set-name');
  if (!nameBox.value.trim()) {
    let name = file.name.replace(/\.[^.]+$/, '');
    try {
      const v = JSON.parse(text);
      if (v && typeof v.name === 'string') name = v.name;
    } catch {}
    nameBox.value = name.slice(0, 60);
  }
  reparse();
}
$<HTMLInputElement>('imp-file').onchange = (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void loadFile(file);
  input.value = '';
};
const impText = $('imp-text');
impText.ondragover = (e) => {
  e.preventDefault();
  impText.classList.add('drag');
};
impText.ondragleave = () => impText.classList.remove('drag');
impText.ondrop = (e) => {
  e.preventDefault();
  impText.classList.remove('drag');
  const file = e.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
};

$('imp-help-btn').onclick = () => $('imp-help').classList.toggle('hidden');
$('imp-prompt').onclick = async () => {
  try {
    await navigator.clipboard.writeText(AI_PROMPT);
    toast('Copied. Paste it into ChatGPT, fill in the topic and age, then paste its answer here.', true);
  } catch {
    prompt('Copy this and paste it into ChatGPT:', AI_PROMPT);
  }
};

$('imp-save').onclick = () => {
  if (!state || !parsed.questions.length) return;
  const set = lib.create($<HTMLInputElement>('set-name').value, parsed.questions);
  $<HTMLTextAreaElement>('imp-text').value = '';
  $<HTMLInputElement>('set-name').value = '';
  reparse();
  $<HTMLDetailsElement>('new-set').open = false;
  // Use the new set in this game, instead of the Fun quiz (tick it again to mix them).
  changeChoice({ fun: false, sets: [...lib.choice(state.code).sets, set.id] });
  toast(`Saved "${set.name}" and switched this game to it. Tick the Fun quiz too to mix them.`, true);
};

// ---------------------------------------------------------------- arena screen

const canvas = $<HTMLCanvasElement>('arena');
const ctx = canvas.getContext('2d')!;
const STAGE_NAME: Record<string, string> = { quiz: 'Answer', plan: 'Plan', exec: 'Shoot' };

function arenaFrame(): void {
  const s = world.latest;
  if (!$('arena-view').classList.contains('hidden') && s && state) {
    const box = $('arena-stage');
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = box.clientWidth;
    const h = box.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    world.prune();
    // A spectator: no player of our own, no plans, nothing to target.
    draw(ctx, fitView(w, h), world, {
      myId: null, dead: false, fogCenter: null, targetable: null, hoverId: null, plans: [], reach: null,
    }, dpr);
    renderArenaSide(s, state);
  }
  requestAnimationFrame(arenaFrame);
}
requestAnimationFrame(arenaFrame);

let sideSig = '';
function renderArenaSide(s: SnapMsg, st: TeacherStateMsg): void {
  const secs = Math.ceil(s.ticksLeft / 30);
  const turn = s.maxTurns > 0 ? `Turn ${s.turn}/${s.maxTurns}` : `Turn ${s.turn}`;
  const top =
    s.phase === 'countdown'
      ? `Starting in ${secs}`
      : s.phase === 'ended'
        ? 'Round over'
        : `${turn} · ${STAGE_NAME[s.stage ?? 'quiz']}${s.stage === 'exec' ? '' : ` · ${secs}s`}`;
  const feed = world.feed.map((f) => `<div style="--c:${f.color}">${esc(f.text)}</div>`).join('');
  const solo = st.settings.mode === 'solo';
  // Team balance: who is still standing and each team's share of the points.
  const teams = s.teams.filter((t) => t.members > 0);
  const maxScore = Math.max(1, ...teams.map((t) => t.total));
  const teamHtml = solo
    ? ''
    : teams
        .map(
          (t) => `<div class="t-sideteam" style="--c:${teamDef(t.id).color}">
          <div class="top"><span>${teamDef(t.id).name}</span><b>${t.total}</b></div>
          <small>${t.alive}/${t.members} standing · ${t.eliminations} kills · ${t.academic} from answers</small>
          <div class="t-bar"><i style="width:${Math.round((100 * t.total) / maxScore)}%"></i></div></div>`,
        )
        .join('');
  const board = [...s.players]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .map(
      (p, i) =>
        `<li class="${p.alive ? '' : 'out'}"><span class="rank">${i + 1}</span><span class="dot" style="--c:${teamDef(p.team).color}"></span><span class="nm">${esc(p.name)}</span><b>${p.score}</b></li>`,
    )
    .join('');
  const sig = top + feed + teamHtml + board;
  if (sig === sideSig) return;
  sideSig = sig;
  $('arena-top').textContent = top;
  $('arena-feed').innerHTML = feed;
  $('side-teams').innerHTML = teamHtml;
  $('side-board').innerHTML = board;
}

rejoinOrCreateScreen();
