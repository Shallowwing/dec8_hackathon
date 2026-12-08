// The question card. The same card is docked at the bottom while alive and
// inside the support panel while eliminated.
import { fmtAp } from '../shared/constants';
import type { IssuedQuestionView, ServerMsg } from '../shared/protocol';
import { richLine, richText } from './richText';

type Result = Extract<ServerMsg, { t: 'q_result' }>;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const DIFF = ['', 'Easy', 'Medium', 'Hard'];

export class Quiz {
  q: IssuedQuestionView | null = null;
  private shownAt = 0;
  private picked: number | null = null;
  result: Result | null = null;
  private resultAt = 0;
  lockedUntil = 0;

  constructor(
    private readonly el: HTMLElement,
    private readonly answer: (issueId: string, a: { choice?: number; text?: string }) => void,
  ) {}

  get open(): boolean {
    return !!this.q;
  }

  show(q: IssuedQuestionView): void {
    this.q = q;
    this.shownAt = performance.now();
    this.picked = null;
    this.result = null;
    this.render();
    if (q.type === 'short') this.el.querySelector<HTMLInputElement>('input')?.focus();
  }

  onResult(r: Result): void {
    if (this.q && this.q.issueId !== r.issueId) return;
    this.result = r;
    this.resultAt = performance.now();
    this.lockedUntil = performance.now() + r.lockoutMs;
    this.q = null;
    this.render();
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  /** The answer stage ended before this question was answered: no penalty. */
  cancel(issueId: string): void {
    if (this.q?.issueId !== issueId) return;
    this.q = null;
    this.render();
  }

  /** 1-based key press for multiple choice. */
  pickKey(n: number): boolean {
    if (!this.q || this.q.type !== 'mcq' || this.picked !== null) return false;
    if (n < 1 || n > (this.q.choices?.length ?? 0)) return false;
    this.choose(n - 1);
    return true;
  }

  private choose(i: number): void {
    if (!this.q || this.picked !== null) return;
    this.picked = i;
    this.answer(this.q.issueId, { choice: i });
    this.render();
  }

  reset(): void {
    this.q = null;
    this.result = null;
    this.picked = null;
    this.lockedUntil = 0;
    this.render();
  }

  /** Called every frame: timer bar and fading the result away. */
  frame(): void {
    if (this.q) {
      const left = Math.max(0, 1 - (performance.now() - this.shownAt) / this.q.expiresInMs);
      const bar = this.el.querySelector<HTMLElement>('.timebar i');
      if (bar) bar.style.width = `${left * 100}%`;
    } else if (this.result && performance.now() - this.resultAt > 3500) {
      this.result = null;
      this.render();
    }
    this.el.classList.toggle('hidden', !this.q && !this.result);
  }

  private render(): void {
    const q = this.q;
    if (q) {
      const head = `<div class="meta"><span>${esc(q.subject)} · ${esc(q.topic)} · ${DIFF[q.difficulty]}</span><span>+${fmtAp(q.reward)} AP</span></div>
        <div class="prompt${q.prompt.includes('```') ? ' has-code' : ''}">${richText(q.prompt)}</div>`;
      const body =
        q.type === 'mcq'
          ? `<div class="choices">${q.choices!
              .map((c, i) => `<button class="choice" data-i="${i}" ${this.picked !== null ? 'disabled' : ''}><kbd>${i + 1}</kbd><span>${richLine(c)}</span></button>`)
              .join('')}</div>`
          : `<form><input maxlength="100" placeholder="Type your answer, Enter to submit" autocomplete="off" /><button class="primary">Answer</button></form>`;
      this.el.innerHTML = `${head}${body}<div class="timebar"><i></i></div><div class="src">Source: ${esc(q.source)}</div>`;
      this.el.querySelectorAll<HTMLButtonElement>('.choice').forEach((b) => (b.onclick = () => this.choose(Number(b.dataset.i))));
      const form = this.el.querySelector('form');
      if (form) {
        form.onsubmit = (e) => {
          e.preventDefault();
          const input = form.querySelector('input')!;
          if (!input.value.trim() || !this.q) return;
          input.disabled = true;
          this.answer(this.q.issueId, { text: input.value });
        };
      }
      return;
    }
    const r = this.result;
    if (!r) {
      this.el.innerHTML = '';
      return;
    }
    const msg = r.correct
      ? `Correct  +${fmtAp(r.reward)} AP${r.toPool ? ' to the team pool' : ''}${r.reward === 0 ? ' (full)' : ''}`
      : `${r.expired ? 'Out of time' : 'Wrong'}  −${Math.round(r.lockoutMs / 1000)} s`;
    this.el.innerHTML = `<div class="result ${r.correct ? 'ok' : 'bad'}">${msg}</div>
      ${r.correct ? '' : `<div class="explain">Answer: <b>${richLine(r.correctText)}</b>${r.explanation ? ` · ${esc(r.explanation)}` : ''}</div>`}`;
  }
}
