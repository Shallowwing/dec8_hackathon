// Sound effects, synthesised with Web Audio so there are no audio files to ship or
// license. A sword swish is band-passed noise swept upward; the ring is a handful of
// inharmonic sine partials, which is what makes struck metal sound like metal.
// Muting is remembered per device.

const MUTE_KEY = 'aa-muted';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let muted = localStorage.getItem(MUTE_KEY) === '1';
const listeners = new Set<(muted: boolean) => void>();

export function isMuted(): boolean {
  return muted;
}

export function setMuted(m: boolean): void {
  muted = m;
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  if (master && ctx) master.gain.setTargetAtTime(m ? 0 : 0.55, ctx.currentTime, 0.02);
  for (const fn of listeners) fn(m);
}

export function onMuteChange(fn: (muted: boolean) => void): void {
  listeners.add(fn);
}

/** Browsers only allow audio after a user gesture; call this from one (e.g. Join). */
export function unlockAudio(): void {
  audio();
}

function audio(): AudioContext | null {
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function noiseSource(ac: AudioContext): AudioBufferSourceNode {
  const src = ac.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  return src;
}

/** Air cut by a blade: a band of noise that sweeps up in pitch. */
function swish(ac: AudioContext, t: number, heavy: boolean): void {
  const dur = heavy ? 0.32 : 0.2;
  const src = noiseSource(ac);
  const bp = ac.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = heavy ? 1.2 : 2;
  bp.frequency.setValueAtTime(heavy ? 350 : 900, t);
  bp.frequency.exponentialRampToValueAtTime(heavy ? 3200 : 6500, t + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(heavy ? 0.9 : 0.6, t + dur * 0.55);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(master!);
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
}

/** Struck steel: inharmonic partials with fast attack and a long, uneven decay. */
function ring(ac: AudioContext, t: number, base: number, decay: number, level: number): void {
  const partials: Array<[number, number]> = [
    [1, 1],
    [2.76, 0.55],
    [5.4, 0.35],
    [8.93, 0.2],
  ];
  for (const [ratio, amp] of partials) {
    const o = ac.createOscillator();
    o.type = 'sine';
    o.frequency.value = base * ratio * (1 + (Math.random() - 0.5) * 0.004);
    const g = ac.createGain();
    const d = decay / Math.sqrt(ratio); // high partials die first
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level * amp, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(master!);
    o.start(t);
    o.stop(t + d + 0.05);
  }
}

/** A short roar: low-passed noise with a wobbling level, swelling and dying away. */
function crowd(ac: AudioContext, t: number): void {
  const dur = 1.6;
  const src = noiseSource(ac);
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1100;
  const bp = ac.createBiquadFilter();
  bp.type = 'peaking';
  bp.frequency.value = 600;
  bp.gain.value = 8;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.35, t + 0.25);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  // Many voices never shout in step: wobble the level a little.
  const lfo = ac.createOscillator();
  lfo.frequency.value = 7;
  const lfoGain = ac.createGain();
  lfoGain.gain.value = 0.08;
  lfo.connect(lfoGain).connect(g.gain);
  src.connect(lp).connect(bp).connect(g).connect(master!);
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
  lfo.start(t);
  lfo.stop(t + dur + 0.05);
}

/** Correct answer: a quick blade swish and a bright ring. */
export function playCorrect(): void {
  const ac = audio();
  if (!ac || muted) return;
  const t = ac.currentTime + 0.01;
  swish(ac, t, false);
  ring(ac, t + 0.12, 1320, 0.9, 0.22);
}

/** Your elimination of an enemy: a heavy slash, a deep ring, and the crowd. */
export function playKill(): void {
  const ac = audio();
  if (!ac || muted) return;
  const t = ac.currentTime + 0.01;
  swish(ac, t, true);
  ring(ac, t + 0.2, 520, 1.8, 0.32);
  ring(ac, t + 0.2, 1040, 1.1, 0.12);
  crowd(ac, t + 0.3);
}

/** Wrong answer: a dull clang, like a sword stopped by a shield. */
export function playWrong(): void {
  const ac = audio();
  if (!ac || muted) return;
  const t = ac.currentTime + 0.01;
  const src = noiseSource(ac);
  const lp = ac.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 700;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  src.connect(lp).connect(g).connect(master!);
  src.start(t, Math.random());
  src.stop(t + 0.15);
  ring(ac, t, 190, 0.35, 0.25);
}
