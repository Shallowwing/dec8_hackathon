// How to play (tutorial.html): fills in the numbers from the shared constants so
// the guide never drifts from the game, lists the abilities, and hides any
// video or picture that hasn't been added yet (they live in public/tutorial/).
import { ABILITIES, ABILITY_IDS, SHOP } from '../shared/catalog';
import {
  ACTION_COST, KILL_AP, LIVING_AP_CAP, PLAYER, POOL_RULES, QUESTIONS, REWARD_AP, SCORE, TICK_RATE, TURN, fmtAp,
} from '../shared/constants';

const secs = (ms: number): string => String(Math.round(ms / 100) / 10);

const VALUES: Record<string, string> = {
  quizSecs: secs(TURN.quizMs),
  rewardEasy: String(REWARD_AP[1]),
  rewardMedium: String(REWARD_AP[2]),
  rewardHard: String(REWARD_AP[3]),
  lockoutSecs: secs(QUESTIONS.wrongLockoutMs),
  apCap: fmtAp(LIVING_AP_CAP),
  beats: String(TURN.beats),
  moveCost: fmtAp(ACTION_COST.move),
  rollSecs: secs((PLAYER.rollTicks / TICK_RATE) * 1000),
  shotCost: fmtAp(ACTION_COST.shot),
  killAp: `+${fmtAp(KILL_AP)}`,
  killScore: `+${SCORE.elimination}`,
  answerScore: `+${SCORE.correctAnswer}`,
  startAmmo: String(PLAYER.startAmmo),
  maxAmmo: String(PLAYER.maxAmmo),
  ammoAmount: String(SHOP.ammo.amount),
  ammoCost: String(SHOP.ammo.cost),
  resupplyAmount: String(SHOP.resupply.amount),
  resupplyCost: String(SHOP.resupply.cost),
  castsPerTurn: String(POOL_RULES.castsPerTurn),
};

document.querySelectorAll<HTMLElement>('[data-v]').forEach((el) => {
  el.textContent = VALUES[el.dataset.v ?? ''] ?? '?';
});

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const list = document.getElementById('abilities-list');
if (list) {
  const group = (kind: 'blessing' | 'curse', title: string) =>
    `<h3>${title}</h3><dl>${ABILITY_IDS.filter((id) => ABILITIES[id].kind === kind)
      .map((id) => {
        const a = ABILITIES[id];
        return `<div><dt><span class="icon">${esc(a.icon)}</span> ${esc(a.name)} <span class="cost">${a.cost} AP</span></dt><dd>${esc(a.desc)}${
          a.voteRequired ? '. Needs a team vote when 2 or more teammates are out' : ''
        }</dd></div>`;
      })
      .join('')}</dl>`;
  list.innerHTML = group('blessing', 'Blessings (teammates)') + group('curse', 'Curses (enemies)');
}

// A video or picture that isn't there yet would show a broken box. Hide it instead.
document.querySelectorAll<HTMLVideoElement>('.clip video').forEach((v) => {
  const hide = () => v.closest('.clip')?.classList.add('hidden');
  v.addEventListener('error', hide);
  if (v.error) hide();
});
document.querySelectorAll<HTMLImageElement>('.clip img').forEach((img) => {
  const hide = () => img.closest('.clip')?.classList.add('hidden');
  img.addEventListener('error', hide);
  if (img.complete && img.naturalWidth === 0) hide();
});
