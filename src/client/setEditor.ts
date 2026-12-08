// The question set editor: a large panel where a teacher builds or edits one
// set. Each question is a card: the question text (code welcome: Tab indents,
// and a button adds a ``` block), choices with a tick for the right one or
// typed answers, subject and difficulty, with a live check against the
// server's rules. Two other tabs fill the cards from pasted text (a document
// or ChatGPT) or edit the whole set as JSON.
import { QUESTION_LIMITS, type CustomQuestionInput, type Difficulty } from '../shared/protocol';
import { AI_PROMPT, checkQuestion, parseQuestions } from './importQuestions';
import { richLine, richText } from './richText';

interface Card {
  type: 'mcq' | 'short';
  prompt: string;
  choices: string[];
  answerIndex: number;
  accepted: string[];
  subject: string;
  difficulty: Difficulty;
}

export interface EditorOptions {
  /** Shown in the header: "New question set" or "Edit set". */
  heading: string;
  name: string;
  questions: CustomQuestionInput[];
  /** Subjects to suggest. */
  subjects: string[];
  /** Text to start the Paste tab with (an opened file), which opens on that tab. */
  pasted?: string;
  onSave(name: string, questions: CustomQuestionInput[]): void;
  toast(text: string, good?: boolean): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const LETTERS = 'ABCDEF';
const DIFFS: Array<[Difficulty, string]> = [[1, 'Easy'], [2, 'Medium'], [3, 'Hard']];

let opts: EditorOptions | null = null;
let cards: Card[] = [];
let dirty = false;
/** Show every card's problem (after a save attempt); otherwise only cards touched. */
let showAll = false;
const touched = new Set<Card>();
let lastSubject = 'My questions';
let lastDifficulty: Difficulty = 2;

function fromInput(q: CustomQuestionInput): Card {
  return {
    type: q.type,
    prompt: q.prompt,
    choices: q.type === 'mcq' ? [...(q.choices ?? [])] : ['', '', '', ''],
    answerIndex: q.type === 'mcq' ? (q.answerIndex ?? -1) : -1,
    accepted: q.type === 'short' ? [...(q.accepted ?? [])] : [''],
    subject: q.subject,
    difficulty: q.difficulty,
  };
}

function blank(type: Card['type']): Card {
  return { type, prompt: '', choices: ['', '', '', ''], answerIndex: -1, accepted: [''], subject: lastSubject, difficulty: lastDifficulty };
}

/** The question as the server will get it: empty choices dropped (the right one keeps its place). */
function toInput(c: Card): CustomQuestionInput {
  const prompt = c.prompt.replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');
  const base = { prompt, subject: c.subject.trim(), difficulty: c.difficulty };
  if (c.type === 'short') return { type: 'short', ...base, accepted: c.accepted.map((a) => a.trim()).filter(Boolean) };
  const kept = c.choices.map((text, i) => ({ text: text.trim(), right: i === c.answerIndex })).filter((x) => x.text);
  return { type: 'mcq', ...base, choices: kept.map((x) => x.text), answerIndex: kept.findIndex((x) => x.right) };
}

const problemOf = (c: Card) => checkQuestion(toInput(c));

// ---------------------------------------------------------------- open / close

export function openSetEditor(o: EditorOptions): void {
  opts = o;
  cards = o.questions.map(fromInput);
  if (!cards.length && !o.pasted) cards.push(blank('mcq'));
  dirty = false;
  showAll = false;
  touched.clear();
  $('ed-heading').textContent = o.heading;
  $<HTMLInputElement>('ed-name').value = o.name;
  $('ed-subjects').innerHTML = o.subjects.map((s) => `<option value="${esc(s)}">`).join('');
  $<HTMLTextAreaElement>('ed-paste').value = o.pasted ?? '';
  $('ed-paste-preview').innerHTML = '';
  renderAll();
  showTab(o.pasted ? 'paste' : 'cards');
  if (o.pasted) previewPaste();
  $<HTMLDialogElement>('set-editor').showModal();
  growAll(); // boxes can only be measured once the panel is showing
}

function close(force = false): void {
  if (!force && dirty && !confirm('Close without saving your changes?')) return;
  opts = null;
  $<HTMLDialogElement>('set-editor').close();
}

function save(): void {
  if (!opts) return;
  if (tab === 'json' && !applyJson(true)) return;
  const name = $<HTMLInputElement>('ed-name').value.trim();
  if (!name) {
    $('ed-name').focus();
    return opts.toast('Give the set a name');
  }
  // Untouched blank cards are left out rather than refused.
  const used = cards.filter((c) => c.prompt.trim() || c.choices.some((x) => x.trim()) || c.accepted.some((x) => x.trim()));
  if (!used.length) return opts.toast('Add at least one question');
  const bad = used.filter((c) => problemOf(c));
  if (bad.length) {
    showAll = true;
    showTab('cards');
    renderAll();
    const first = document.querySelector('#ed-cards .qcard.invalid');
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return opts.toast(`${bad.length} question${bad.length === 1 ? ' needs' : 's need'} fixing first`);
  }
  opts.onSave(name, used.map(toInput));
  close(true);
}

// ---------------------------------------------------------------- tabs

let tab: 'cards' | 'paste' | 'json' = 'cards';

function showTab(t: typeof tab): void {
  if (tab === 'json' && t !== 'json' && jsonChanged && !applyJson(false)) return;
  tab = t;
  document.querySelectorAll<HTMLButtonElement>('#ed-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  $('ed-pane-cards').hidden = t !== 'cards';
  $('ed-pane-paste').hidden = t !== 'paste';
  $('ed-pane-json').hidden = t !== 'json';
  $('ed-add').hidden = t !== 'cards';
  if (t === 'cards') growAll();
  if (t === 'json') {
    $<HTMLTextAreaElement>('ed-json').value = JSON.stringify(cards.map(toInput), null, 2);
    $('ed-json-msg').textContent = '';
    jsonChanged = false;
  }
}

// ---------------------------------------------------------------- cards

function renderCount(): void {
  const n = cards.length;
  const bad = cards.filter((c) => problemOf(c)).length;
  $('ed-count').textContent = `${n} question${n === 1 ? '' : 's'}${bad ? ` · ${bad} unfinished` : ''}`;
}

function cardHtml(c: Card, i: number): string {
  const problem = problemOf(c);
  const show = problem && (showAll || touched.has(c));
  const seg = (on: boolean, act: string, label: string) => `<button type="button" class="${on ? 'on' : ''}" data-act="${act}">${label}</button>`;
  const answers =
    c.type === 'mcq'
      ? `<div class="qc-label">Choices <span class="muted">· click the circle next to the right answer</span></div>
        <div class="qc-choices">${c.choices
          .map(
            (ch, ci) => `<div class="qc-choice ${ci === c.answerIndex ? 'right' : ''}">
              <button type="button" class="qc-tick" data-act="right" data-c="${ci}" title="This is the right answer" aria-label="Mark choice ${LETTERS[ci]} as the right answer">${ci === c.answerIndex ? '✓' : LETTERS[ci]}</button>
              <input data-f="choice" data-c="${ci}" value="${esc(ch)}" maxlength="${QUESTION_LIMITS.choice}" placeholder="Choice ${LETTERS[ci]}${ci >= 2 ? ' (optional)' : ''}" />
              ${c.choices.length > 2 ? `<button type="button" class="qc-x" data-act="del-choice" data-c="${ci}" title="Remove choice" aria-label="Remove choice">&times;</button>` : ''}
            </div>`,
          )
          .join('')}</div>
        ${c.choices.length < QUESTION_LIMITS.choices ? '<button type="button" class="qc-more" data-act="add-choice">+ Add a choice</button>' : ''}`
      : `<div class="qc-label">Accepted answers <span class="muted">· any of these counts as right; capitals and spaces are ignored</span></div>
        <div class="qc-choices">${c.accepted
          .map(
            (a, ai) => `<div class="qc-choice right">
              <span class="qc-tick">✓</span>
              <input data-f="acc" data-c="${ai}" value="${esc(a)}" maxlength="${QUESTION_LIMITS.choice}" placeholder="${ai ? 'Another accepted answer' : 'The answer'}" />
              ${c.accepted.length > 1 ? `<button type="button" class="qc-x" data-act="del-acc" data-c="${ai}" title="Remove" aria-label="Remove answer">&times;</button>` : ''}
            </div>`,
          )
          .join('')}</div>
        ${c.accepted.length < QUESTION_LIMITS.accepted ? '<button type="button" class="qc-more" data-act="add-acc">+ Another accepted answer</button>' : ''}`;
  return `<div class="qcard ${show ? 'invalid' : ''}" data-i="${i}">
    <div class="qc-head">
      <b class="qc-num">${i + 1}</b>
      <div class="seg qc-type">${seg(c.type === 'mcq', 'type-mcq', 'Multiple choice')}${seg(c.type === 'short', 'type-short', 'Typed answer')}</div>
      <span class="qc-grow"></span>
      <button type="button" class="qc-icon" data-act="up" title="Move up" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button type="button" class="qc-icon" data-act="down" title="Move down" aria-label="Move down" ${i === cards.length - 1 ? 'disabled' : ''}>↓</button>
      <button type="button" class="qc-icon" data-act="dup" title="Duplicate" aria-label="Duplicate">⧉</button>
      <button type="button" class="qc-icon danger-text" data-act="del" title="Delete question" aria-label="Delete question">&times;</button>
    </div>
    <div class="qc-prompt-wrap">
      <textarea data-f="prompt" rows="2" maxlength="${QUESTION_LIMITS.prompt}" placeholder="Write the question. Enter adds a new line; Tab indents code.">${esc(c.prompt)}</textarea>
      <button type="button" class="qc-code" data-act="code" title="Add a code block: code inside it keeps its lines and spacing">&lt;/&gt; Code</button>
    </div>
    <div class="qc-preview" ${/`/.test(c.prompt) ? '' : 'hidden'}><span class="muted">Students see:</span><div class="qc-preview-body">${richText(c.prompt)}</div></div>
    ${answers}
    <div class="qc-foot">
      <input data-f="subject" list="ed-subjects" value="${esc(c.subject)}" maxlength="${QUESTION_LIMITS.subject}" placeholder="Subject" aria-label="Subject" />
      <div class="seg qc-diff">${DIFFS.map(([d, l]) => seg(c.difficulty === d, `diff-${d}`, l)).join('')}</div>
    </div>
    <div class="qc-error" ${show ? '' : 'hidden'}>${esc(problem ?? '')}</div>
  </div>`;
}

function renderAll(): void {
  $('ed-cards').innerHTML = cards.map(cardHtml).join('') || '<p class="muted">No questions yet. Add one below, or paste some in the Paste tab.</p>';
  $('ed-cards').querySelectorAll<HTMLTextAreaElement>('textarea').forEach(grow);
  renderCount();
}

/** Re-draws one card, keeping the caret where it was. */
function renderCard(i: number, focus?: string): void {
  const el = $('ed-cards').querySelector<HTMLElement>(`.qcard[data-i="${i}"]`);
  if (!el) return renderAll();
  const active = document.activeElement as HTMLInputElement | null;
  const sel = focus ?? (active && el.contains(active) ? selectorOf(active) : null);
  const pos = active?.selectionStart ?? null;
  el.outerHTML = cardHtml(cards[i], i);
  const fresh = $('ed-cards').querySelector<HTMLElement>(`.qcard[data-i="${i}"]`)!;
  fresh.querySelectorAll<HTMLTextAreaElement>('textarea').forEach(grow);
  if (sel) {
    const target = fresh.querySelector<HTMLInputElement>(sel);
    target?.focus();
    if (target && pos !== null && !focus) target.setSelectionRange(pos, pos);
  }
  renderCount();
}

function selectorOf(el: HTMLElement): string | null {
  const f = el.dataset.f;
  if (!f) return null;
  return el.dataset.c !== undefined ? `[data-f="${f}"][data-c="${el.dataset.c}"]` : `[data-f="${f}"]`;
}

function growAll(): void {
  $('ed-cards').querySelectorAll<HTMLTextAreaElement>('textarea').forEach(grow);
}

function grow(t: HTMLTextAreaElement): void {
  t.style.height = 'auto';
  t.style.height = `${t.scrollHeight + 2}px`;
}

/** Only the parts of a card that change while typing: its check, its preview, the count. */
function refreshLive(i: number): void {
  const el = $('ed-cards').querySelector<HTMLElement>(`.qcard[data-i="${i}"]`);
  if (!el) return;
  const c = cards[i];
  const problem = problemOf(c);
  const show = !!problem && (showAll || touched.has(c));
  el.classList.toggle('invalid', show);
  const err = el.querySelector<HTMLElement>('.qc-error')!;
  err.hidden = !show;
  err.textContent = problem ?? '';
  const prev = el.querySelector<HTMLElement>('.qc-preview')!;
  prev.hidden = !/`/.test(c.prompt);
  if (!prev.hidden) prev.querySelector('.qc-preview-body')!.innerHTML = richText(c.prompt);
  renderCount();
}

function cardIndex(el: Element): number {
  return Number((el.closest('.qcard') as HTMLElement | null)?.dataset.i ?? -1);
}

function onCardInput(e: Event): void {
  const t = e.target as HTMLInputElement | HTMLTextAreaElement;
  const i = cardIndex(t);
  const c = cards[i];
  if (!c || !t.dataset.f) return;
  const ci = Number(t.dataset.c);
  if (t.dataset.f === 'prompt') {
    c.prompt = t.value;
    grow(t as HTMLTextAreaElement);
  } else if (t.dataset.f === 'choice') c.choices[ci] = t.value;
  else if (t.dataset.f === 'acc') c.accepted[ci] = t.value;
  else if (t.dataset.f === 'subject') c.subject = lastSubject = t.value;
  dirty = true;
  refreshLive(i);
}

function onCardFocusOut(e: Event): void {
  const i = cardIndex(e.target as Element);
  const c = cards[i];
  // A card shows its problem once the teacher has left it.
  const next = (e as FocusEvent).relatedTarget as Element | null;
  if (c && !next?.closest?.(`.qcard[data-i="${i}"]`)) {
    touched.add(c);
    refreshLive(i);
  }
}

function onCardClick(e: Event): void {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act]');
  if (!b) return;
  const i = cardIndex(b);
  const c = cards[i];
  if (!c) return;
  const ci = Number(b.dataset.c);
  const act = b.dataset.act!;
  dirty = true;
  switch (act) {
    case 'type-mcq':
    case 'type-short':
      c.type = act === 'type-mcq' ? 'mcq' : 'short';
      // Carry the answer across: the right choice becomes the typed answer, and back.
      if (c.type === 'short' && c.answerIndex >= 0 && c.choices[c.answerIndex]?.trim() && !c.accepted.some((a) => a.trim())) c.accepted = [c.choices[c.answerIndex]];
      return renderCard(i);
    case 'right':
      c.answerIndex = ci;
      return renderCard(i, `[data-f="choice"][data-c="${ci}"]`);
    case 'add-choice':
      c.choices.push('');
      return renderCard(i, `[data-f="choice"][data-c="${c.choices.length - 1}"]`);
    case 'del-choice':
      c.choices.splice(ci, 1);
      if (c.answerIndex === ci) c.answerIndex = -1;
      else if (c.answerIndex > ci) c.answerIndex--;
      return renderCard(i);
    case 'add-acc':
      c.accepted.push('');
      return renderCard(i, `[data-f="acc"][data-c="${c.accepted.length - 1}"]`);
    case 'del-acc':
      c.accepted.splice(ci, 1);
      return renderCard(i);
    case 'code': {
      const t = b.closest('.qcard')!.querySelector<HTMLTextAreaElement>('textarea')!;
      const at = t.selectionStart ?? t.value.length;
      const before = t.value.slice(0, at);
      const lead = before && !before.endsWith('\n') ? '\n' : '';
      c.prompt = `${before}${lead}\`\`\`\n\n\`\`\`${t.value.slice(at).startsWith('\n') ? '' : '\n'}${t.value.slice(at)}`;
      const caret = before.length + lead.length + 4;
      renderCard(i, '[data-f="prompt"]');
      const fresh = $('ed-cards').querySelector<HTMLTextAreaElement>(`.qcard[data-i="${i}"] textarea`)!;
      fresh.setSelectionRange(caret, caret);
      return;
    }
    case 'up':
    case 'down': {
      const j = act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= cards.length) return;
      [cards[i], cards[j]] = [cards[j], cards[i]];
      return renderAll();
    }
    case 'dup':
      cards.splice(i + 1, 0, { ...c, choices: [...c.choices], accepted: [...c.accepted] });
      return renderAll();
    case 'del':
      if ((c.prompt.trim() || c.choices.some((x) => x.trim())) && !confirm('Delete this question?')) return;
      cards.splice(i, 1);
      return renderAll();
    default:
      if (act.startsWith('diff-')) {
        c.difficulty = lastDifficulty = Number(act.slice(5)) as Difficulty;
        return renderCard(i);
      }
  }
}

function onCardKey(e: KeyboardEvent): void {
  const t = e.target as HTMLTextAreaElement;
  if (t.dataset.f !== 'prompt' || e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
  // Tab indents (code), Shift+Tab takes an indent off the line.
  e.preventDefault();
  const start = t.selectionStart;
  const end = t.selectionEnd;
  if (e.shiftKey) {
    const lineStart = t.value.lastIndexOf('\n', start - 1) + 1;
    const n = t.value.slice(lineStart).match(/^ {1,4}/)?.[0].length ?? 0;
    if (!n) return;
    t.setRangeText('', lineStart, lineStart + n, 'end');
    t.setSelectionRange(Math.max(lineStart, start - n), Math.max(lineStart, end - n));
  } else t.setRangeText('    ', start, end, 'end');
  t.dispatchEvent(new Event('input', { bubbles: true }));
}

function addCard(type: Card['type']): void {
  cards.push(blank(type));
  dirty = true;
  renderAll();
  const el = $('ed-cards').querySelector<HTMLElement>(`.qcard[data-i="${cards.length - 1}"]`);
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el?.querySelector<HTMLTextAreaElement>('textarea')?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- paste tab

function pasteDefaults() {
  return {
    subject: $<HTMLInputElement>('ed-paste-subject').value.trim() || 'My questions',
    difficulty: Number($<HTMLSelectElement>('ed-paste-diff').value) as Difficulty,
  };
}

let pasted: CustomQuestionInput[] = [];

function previewPaste(): void {
  const r = parseQuestions($<HTMLTextAreaElement>('ed-paste').value, pasteDefaults());
  pasted = r.questions;
  const n = r.questions.length;
  const lines: string[] = [];
  if (n) {
    lines.push(`<div class="ok">Found ${n} question${n === 1 ? '' : 's'}:</div><ol class="ed-found">${r.questions
      .slice(0, 6)
      .map((q) => `<li>${richLine(q.prompt.split('\n')[0])} <span class="muted">→ ${esc(q.type === 'mcq' ? q.choices![q.answerIndex!] : q.accepted!.join(' / '))}</span></li>`)
      .join('')}${n > 6 ? `<li class="muted">and ${n - 6} more</li>` : ''}</ol>`);
  }
  if (r.problems.length) {
    lines.push(`<div class="bad">${r.problems.length} could not be read:</div><ul class="bad">${r.problems
      .slice(0, 5)
      .map((p) => `<li>${esc(p)}</li>`)
      .join('')}${r.problems.length > 5 ? `<li>and ${r.problems.length - 5} more</li>` : ''}</ul>`);
  }
  if (!n && !r.problems.length && $<HTMLTextAreaElement>('ed-paste').value.trim()) {
    lines.push('<div class="bad">No questions found. Open "Format help" to see what works.</div>');
  }
  $('ed-paste-preview').innerHTML = lines.join('');
  const add = $<HTMLButtonElement>('ed-paste-add');
  add.hidden = !n;
  add.textContent = `Add ${n} question${n === 1 ? '' : 's'} to the set`;
}

function addPasted(): void {
  if (!pasted.length) return;
  // A lone blank card from opening a new set is replaced, not kept.
  if (cards.length === 1 && !cards[0].prompt.trim() && !cards[0].choices.some((x) => x.trim())) cards = [];
  cards.push(...pasted.map(fromInput));
  const n = pasted.length;
  dirty = true;
  $<HTMLTextAreaElement>('ed-paste').value = '';
  previewPaste();
  showTab('cards');
  renderAll();
  opts?.toast(`Added ${n} question${n === 1 ? '' : 's'}. Check them below, then save.`, true);
}

// ---------------------------------------------------------------- JSON tab

let jsonChanged = false;

/** Replaces the cards with the JSON tab's questions. Returns false (and says why) if it can't. */
function applyJson(quiet: boolean): boolean {
  const text = $<HTMLTextAreaElement>('ed-json').value;
  if (!text.trim()) {
    cards = [];
    jsonChanged = false;
    renderAll();
    return true;
  }
  const r = parseQuestions(text, { subject: lastSubject, difficulty: lastDifficulty });
  if (r.problems.length) {
    $('ed-json-msg').innerHTML = `<span class="bad">${r.problems.map(esc).slice(0, 4).join('<br>')}</span>`;
    if (!quiet) opts?.toast('Fix the JSON first, or undo your change');
    return false;
  }
  cards = r.questions.map(fromInput);
  jsonChanged = false;
  dirty = true;
  renderAll();
  $('ed-json-msg').innerHTML = `<span class="ok">Applied: ${cards.length} question${cards.length === 1 ? '' : 's'}.</span>`;
  return true;
}

// ---------------------------------------------------------------- wiring (once)

export function initSetEditor(): void {
  const dlg = $<HTMLDialogElement>('set-editor');
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault(); // Esc asks first when there are changes
    close();
  });
  $('ed-close').onclick = () => close();
  $('ed-cancel').onclick = () => close();
  $('ed-save').onclick = save;
  $('ed-name').oninput = () => (dirty = true);
  document.querySelectorAll<HTMLButtonElement>('#ed-tabs button').forEach((b) => (b.onclick = () => showTab(b.dataset.tab as typeof tab)));

  const box = $('ed-cards');
  box.addEventListener('input', onCardInput);
  box.addEventListener('click', onCardClick);
  box.addEventListener('keydown', onCardKey);
  box.addEventListener('focusout', onCardFocusOut);
  $('ed-add-mcq').onclick = () => addCard('mcq');
  $('ed-add-short').onclick = () => addCard('short');

  let t = 0;
  $('ed-paste').oninput = () => {
    clearTimeout(t);
    t = window.setTimeout(previewPaste, 150);
  };
  $('ed-paste-subject').oninput = previewPaste;
  $('ed-paste-diff').onchange = previewPaste;
  $('ed-paste-add').onclick = addPasted;
  $('ed-help-btn').onclick = () => $('ed-help').toggleAttribute('hidden');
  $('ed-prompt').onclick = async () => {
    try {
      await navigator.clipboard.writeText(AI_PROMPT);
      opts?.toast('Copied. Paste it into ChatGPT, fill in the topic and age, then paste its answer here.', true);
    } catch {
      prompt('Copy this and paste it into ChatGPT:', AI_PROMPT);
    }
  };
  $<HTMLInputElement>('ed-file').onchange = async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 500_000) return opts?.toast('That file is too big for a question list');
    $<HTMLTextAreaElement>('ed-paste').value = await file.text();
    previewPaste();
  };

  $('ed-json').oninput = () => {
    jsonChanged = true;
    $('ed-json-msg').textContent = 'Not applied yet.';
  };
  $('ed-json-apply').onclick = () => applyJson(false);
  $('ed-json-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($<HTMLTextAreaElement>('ed-json').value);
      opts?.toast('JSON copied', true);
    } catch {
      opts?.toast('Select the text and copy it');
    }
  };
}
