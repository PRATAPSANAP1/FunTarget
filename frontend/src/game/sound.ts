/* The table's sounds. All are made in the browser but the recordings: the clock's tick, picking a chip, a bet going up, taking a win and the wheel.
   Those are files of their own (no-inline), as the site's rules do not let a page fetch data: addresses. */
import increaseUrl from '../assets/increase.wav?url&no-inline';
import moneyUrl from '../assets/money.wav?url&no-inline';
import takeUrl from '../assets/take.wav?url&no-inline';
import tickUrl from '../assets/tick.wav?url&no-inline';
import spinUrl from '../assets/spin.mp3?url&no-inline';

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

/** A recording, loaded at once so that its first use is heard. Playing it again cuts the last one short. */
function recording(url: string) {
  let buffer: AudioBuffer | undefined;
  let loading: Promise<AudioBuffer | void> | undefined;
  let source: AudioBufferSourceNode | undefined;
  const load = () =>
    (loading ??= fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${url} ${r.status}`))))
      .then((data) => context().decodeAudioData(data))
      .then((decoded) => (buffer = decoded))
      .catch(() => void (loading = undefined))); // the next use tries again
  void load();
  const playNow = () => {
    if (!buffer) return void load();
    source?.stop();
    source = context().createBufferSource();
    source.buffer = buffer;
    source.connect(context().destination);
    source.start();
  };
  return { load, play: playNow };
}
const tick = recording(tickUrl);
const money = recording(moneyUrl);
const increase = recording(increaseUrl);
const take = recording(takeUrl);
const wheel = recording(spinUrl);

/** The clock: the same tick every second. */
export function tickSound() {
  if (document.hidden) return;
  if (context().state !== 'running') return unlock(); // a sound queued now would play late
  tick.play();
}

const play = (sound: () => void) => void context().resume().then(sound).catch(() => {});

/** Picking a chip. */
export const moneySound = () => play(money.play);

/** One more chip on a number. */
export const increaseSound = () => play(increase.play);

/** A button press. */
export const clickSound = () =>
  play(() => {
    knock('square', 900, 0.2, 0.04);
    knock('triangle', 1500, 0.35, 0.06, 0.045);
  });

/** The Take button: a chime, then the coins being counted. */
export const takeSound = () => {
  const started = context().resume().then(take.load).then(take.play).catch(() => {});
  // Resolves when the sound starts, or soon after without it, so that a silent device still counts the win.
  return Promise.race([started, new Promise<void>((done) => setTimeout(done, 400))]);
};
/** When each of the nine coins is heard in that recording (TakeCoin.m4a without its silent start), in seconds. The loud knock at 1.22 is a clock, not a coin. */
export const TAKE_BEATS = [0.681, 0.84, 0.999, 1.159, 1.321, 1.479, 1.641, 1.799, 1.961];

/** Where in the wheel's recording its rattle ends and the chime begins, in seconds. */
const CHIME = 8.02;

/** Plays the wheel's recording so that its chime falls on the moment the wheel stops, from wherever the spin is now. Silent while the page is hidden. Returns what stops it. */
export function spinSound(endsAt: number, now: () => number) {
  let source: AudioBufferSourceNode | undefined;
  let over = false;
  const start = async () => {
    const ctx = context();
    await ctx.resume(); // waits for the first touch if the page has had none
    const buffer = await wheel.load();
    if (!buffer || over || source || document.hidden || now() >= endsAt) return;
    const at = CHIME - (endsAt - now()) / 1000;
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
