/*
 * Pure wheel motion. The server decides the final angle and the spin's start and end times;
 * this only works out where the wheel should be drawn at a given moment.
 * Angles are counter-clockwise degrees; 0 puts wheelOrder[0] under the pointer.
 */
const ACCEL = 0.06; // share of the spin spent speeding up
const COAST = 0.5; // full speed until here: clock 0, 59, 58, 57. Then it slows down from 56 and stops on 52.
const DECAY = 1; // 1 = slows evenly, as in SpinRotate.mp4, which the wheel's sound is from. Higher = longer, gentler coast to a stop

// Velocity rises smoothly over ACCEL, holds until COAST, then falls as (1-x)^DECAY. These are the areas under each part.
const AREA_UP = ACCEL / 2;
const AREA_FULL = COAST - ACCEL;
const AREA_DOWN = (1 - COAST) / (DECAY + 1);

/** Fraction of the total rotation completed at time fraction t. Monotonic, 0 to 1, no jump in speed. */
export function spinProgress(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const total = AREA_UP + AREA_FULL + AREA_DOWN;
  if (t < ACCEL) {
    const x = t / ACCEL; // integral of smoothstep 3x^2 - 2x^3
    return (ACCEL * (x ** 3 - x ** 4 / 2)) / total;
  }
  if (t < COAST) return (AREA_UP + t - ACCEL) / total;
  const x = (t - COAST) / (1 - COAST);
  return (AREA_UP + AREA_FULL + AREA_DOWN * (1 - (1 - x) ** (DECAY + 1))) / total;
}

/** Total rotation from the resting angle to the target: whole turns plus the remaining offset. Negative, so the wheel turns clockwise. */
export function spinDistance(fromAngle: number, finalAngle: number, turns: number): number {
  return -(turns * 360 + ((((fromAngle - finalAngle) % 360) + 360) % 360));
}

export const wheelAngle = (from: number, final: number, turns: number, t: number) => from + spinDistance(from, final, turns) * spinProgress(t);

export interface Spin {
  /** Round id: a new key starts a new spin. */
  key: string;
  finalAngle: number;
  /** Centre picture, 1 to 4. */
  picture: number;
  startsAt: number;
  endsAt: number;
}

/** Largest share by which SpinClock runs fast or slow to catch up with the server. Too little to see. */
const SLEW = 0.02;

/**
 * Server time for drawing one spin. The store corrects its clock with every message, each delayed differently by the network,
 * and at full speed 50 ms is half a number: the wheel would jerk. This follows the screen's own frames and eases towards the correction.
 */
export class SpinClock {
  private offset = NaN;
  private frame = 0;
  private time = -Infinity;

  /** `frame` is the frame's time and `target` is how far server time is now thought to be ahead of it, both in ms. Never goes back, except to correct more than a second. */
  at(frame: number, target: number): number {
    const error = target - this.offset;
    if (!(Math.abs(error) <= 1000)) {
      this.offset = target; // the first frame, or the device's clock was changed
      this.time = -Infinity;
    } else {
      const most = Math.max(0, frame - this.frame) * SLEW;
      this.offset += Math.min(most, Math.max(-most, error));
    }
    this.frame = frame;
    return (this.time = Math.max(this.time, frame + this.offset));
  }
}

/** Remembers where the wheel rests between rounds and follows the current spin. */
export class WheelMotion {
  angle = 0;
  private from = 0;
  private key = '';

  update(spin: Spin | null, now: number, reducedMotion = false): number {
    if (!spin) return this.angle;
    if (spin.key !== this.key) {
      this.key = spin.key;
      this.from = this.angle % 360;
    }
    const duration = spin.endsAt - spin.startsAt;
    const turns = reducedMotion ? 0 : Math.max(2, Math.round(duration / 1600)); // about 330 degrees a second at full speed, as in the video
    return (this.angle = wheelAngle(this.from, spin.finalAngle, turns, (now - spin.startsAt) / duration));
  }
}

/** The pictures around the ball, one every BALL_STEP degrees. The double bonus (3) is there twice, never next to itself. This is only what is seen: the server decides how often each one wins. */
export const BALL_FACES = [4, 3, 1, 2, 3];
/** Degrees from one picture to the next. Each badge is about 120 wide, so they nearly touch; less would cut their edges off. */
export const BALL_STEP = 120;
export const BALL_CYCLE = BALL_FACES.length * BALL_STEP;

/** Angle that brings a picture to the front. */
export const pictureAngle = (picture: number) => BALL_FACES.indexOf(picture) * BALL_STEP;

/** Where the centre ball is turned to, on its way from the picture it rests on to the one the server chose. The angle falls, so the pictures cross from left to right. */
export class BallMotion {
  private from = 0;
  private key = '';
  constructor(public angle = 0) {}

  update(spin: Spin | null, now: number, reducedMotion = false): number {
    if (!spin) return this.angle;
    if (spin.key !== this.key) {
      this.key = spin.key;
      this.from = this.angle;
    }
    const duration = spin.endsAt - spin.startsAt;
    const turns = reducedMotion ? 0 : Math.max(1, Math.round(duration / 4000)); // about two pictures a second, as in the video
    const distance = turns * BALL_CYCLE + ((this.from - pictureAngle(spin.picture) + BALL_CYCLE) % BALL_CYCLE);
    const angle = this.from - distance * spinProgress((now - spin.startsAt) / duration);
    return (this.angle = ((angle % BALL_CYCLE) + BALL_CYCLE) % BALL_CYCLE);
  }
}

/** How much of the blurred wheel to show at a speed in degrees per second. Above about 1000 a sharp wheel seems to turn backwards on a 60 Hz screen. */
export const blurAt = (speed: number) => Math.min(0.8, Math.max(0, (speed - 400) / 700));

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
