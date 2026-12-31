/* The table's sounds. All are made in the browser but the tick of the clock, which is a recording. */
import tickUrl from '../assets/tick.wav?url&no-inline'; // a file of its own: the site's rules do not let a page fetch data: addresses
import { spinClicks, spinProgress } from './spin';

let audio: AudioContext | undefined;
const context = () => (audio ??= new AudioContext());

// Browsers keep sound off until the page is touched.
const unlock = () => void context().resume().catch(() => {});
addEventListener('pointerdown', unlock);
addEventListener('keydown', unlock);

/** One short knock: a pitch that fades out within `length` seconds. */
function knock(type: OscillatorType, pitch: number, volume: number, length: number, delay = 0) {
  const ctx = context();
  const start = ctx.currentTime + delay;
  const tone = ctx.createOscillator();
  const gain = ctx.createGain();
  tone.type = type;
  tone.frequency.setValueAtTime(pitch, start);
  tone.frequency.exponentialRampToValueAtTime(pitch / 2, start + length);
  gain.gain.setValueAtTime(volume, start);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  tone.connect(gain).connect(ctx.destination);
  tone.start(start);
  tone.stop(start + length);
}

/** A bell-like note at a steady pitch. */
function note(pitch: number, volume: number, length: number, delay: number) {
  const ctx = context();
  const start = ctx.currentTime + delay;
  const tone = ctx.createOscillator();
  const gain = ctx.createGain();
  tone.type = 'triangle';
  tone.frequency.value = pitch;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  tone.connect(gain).connect(ctx.destination);
  tone.start(start);
  tone.stop(start + length);
}

let tick: AudioBuffer | undefined;
let loading: Promise<void> | undefined;
const loadTick = () =>
  (loading ??= fetch(tickUrl)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`tick ${r.status}`))))
    .then((data) => context().decodeAudioData(data))
    .then((buffer) => void (tick = buffer))
    .catch(() => void (loading = undefined))); // the next second tries again

/** The clock: the same recorded tick every second. */
export function tickSound() {
  if (!tick) void loadTick();
  if (document.hidden) return;
  const ctx = context();
  if (ctx.state !== 'running') return unlock(); // a sound queued now would play late
  if (!tick) return;
  const source = ctx.createBufferSource();
  source.buffer = tick;
  source.connect(ctx.destination);
  source.start();
}

const play = (sound: () => void) => void context().resume().then(sound).catch(() => {});

/** A button press. */
export const clickSound = () =>
  play(() => {
    knock('square', 900, 0.2, 0.04);
    knock('triangle', 1500, 0.35, 0.06, 0.045);
  });

/** The Take button: one light, high tick. */
export const takeSound = () =>
  play(() => {
    knock('square', 3200, 0.2, 0.025);
    knock('triangle', 2600, 0.4, 0.05);
  });

/** The sound of one whole spin: air rushing by with the wheel's speed, and a click for each wall that passes the pointer. */
function spinBuffer(ctx: AudioContext, total: number, seconds: number) {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.ceil(seconds * rate), rate);
  const out = buffer.getChannelData(0);
  const BLOCK = 256;
  const top = spinProgress(0.31) - spinProgress(0.3); // full speed
  let low = 0;
  let lower = 0;
  let speed = 0;
  for (let i = 0; i < out.length; i++) {
    if (i % BLOCK === 0) speed = (spinProgress(i / out.length + 0.005) - spinProgress(i / out.length - 0.005)) / top;
    // Noise through two soft filters that open as the wheel gets faster.
    const open = 0.015 + 0.07 * speed;
    low += open * (Math.random() * 2 - 1 - low);
    lower += open * (low - lower);
    out[i] = lower * speed * 1.1;
  }
  const click = Float32Array.from({ length: Math.floor(0.03 * rate) }, (_, i) => {
    const t = i / rate;
    return Math.exp(-t * 190) * (Math.sin(2 * Math.PI * 1500 * t) + 0.5 * Math.sin(2 * Math.PI * 3400 * t));
  });
  for (const at of spinClicks(total, seconds)) {
    const first = Math.floor(at * rate);
    const near = spinProgress(at / seconds + 0.005) - spinProgress(at / seconds - 0.005);
    const volume = 0.34 - 0.18 * Math.min(1, near / top); // many clicks together are louder than one
    for (let i = 0; i < click.length && first + i < out.length; i++) out[first + i]! += volume * click[i]!;
  }
  return buffer;
}

/** Plays a spin's sound in step with the wheel, from wherever it is now. Silent while the page is hidden. Returns what stops it. */
export function spinSound(total: number, startsAt: number, endsAt: number, now: () => number) {
  let source: AudioBufferSourceNode | undefined;
  let buffer: AudioBuffer | undefined;
  let over = false;
  const start = async () => {
    const ctx = context();
    await ctx.resume(); // waits for the first touch if the page has had none
    if (over || source || document.hidden || now() >= endsAt) return;
    buffer ??= spinBuffer(ctx, total, (endsAt - startsAt) / 1000);
    const at = (now() - startsAt) / 1000;
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(ctx.currentTime + Math.max(0, -at), Math.max(0, at));
  };
  const stop = () => {
    source?.stop();
    source = undefined;
  };
  const onVisible = () => (document.hidden ? stop() : void start().catch(() => {}));
  document.addEventListener('visibilitychange', onVisible);
  void start().catch(() => {});
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', onVisible);
    stop();
  };
}

/** A win: a rising run of notes that ends on a held chord. */
export const winSound = () =>
  play(() => {
    [523, 659, 784, 1047, 1319].forEach((pitch, i) => note(pitch, 0.22, 0.3, i * 0.11));
    [1047, 1319, 1568].forEach((pitch) => note(pitch, 0.16, 1.1, 0.6));
  });
