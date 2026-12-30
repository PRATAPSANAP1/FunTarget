/*
 * Pure wheel motion. The server decides the final angle and the spin's start and end times;
 * this only works out where the wheel should be drawn at a given moment.
 * Angles are counter-clockwise degrees; 0 puts wheelOrder[0] under the pointer.
 */
const ACCEL = 0.16; // share of the spin spent speeding up
const DECAY = 2.2; // higher = longer, gentler coast to a stop

// Velocity rises smoothly over ACCEL, then falls as (1-x)^DECAY. These are the areas under each part.
const AREA_UP = ACCEL / 2;
const AREA_DOWN = (1 - ACCEL) / (DECAY + 1);

/** Fraction of the total rotation completed at time fraction t. Monotonic, 0 to 1, no jump in speed. */
export function spinProgress(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const total = AREA_UP + AREA_DOWN;
  if (t < ACCEL) {
    const x = t / ACCEL; // integral of smoothstep 3x^2 - 2x^3
    return (ACCEL * (x ** 3 - x ** 4 / 2)) / total;
  }
  const x = (t - ACCEL) / (1 - ACCEL);
  return (AREA_UP + AREA_DOWN * (1 - (1 - x) ** (DECAY + 1))) / total;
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
  startsAt: number;
  endsAt: number;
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
    const turns = reducedMotion ? 0 : Math.max(2, Math.round(duration / 375));
    return (this.angle = wheelAngle(this.from, spin.finalAngle, turns, (now - spin.startsAt) / duration));
  }
}

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
