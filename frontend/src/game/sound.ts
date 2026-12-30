/* The table's sounds, made in the browser so there is nothing to download. */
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

let tock = false;
/** A watch: tick, tock, tick, tock. */
export function tickSound() {
  if (document.hidden) return;
  if (context().state !== 'running') return unlock(); // a sound queued now would play late
  tock = !tock;
  knock('square', tock ? 2400 : 1900, 0.12, 0.03);
  knock('triangle', tock ? 5200 : 4300, 0.15, 0.015);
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

/** A win: a rising run of notes that ends on a held chord. */
export const winSound = () =>
  play(() => {
    [523, 659, 784, 1047, 1319].forEach((pitch, i) => note(pitch, 0.22, 0.3, i * 0.11));
    [1047, 1319, 1568].forEach((pitch) => note(pitch, 0.16, 1.1, 0.6));
  });
