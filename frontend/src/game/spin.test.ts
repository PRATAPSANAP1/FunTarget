import { describe, expect, it } from 'vitest';
import { BALL_CYCLE, BALL_STEP, BallMotion, pictureAngle, spinProgress, wheelAngle, WheelMotion } from './spin';

const mod = (a: number) => ((a % 360) + 360) % 360;

describe('wheel motion', () => {
  it('always lands exactly on the server angle, from any start', () => {
    for (let from = 0; from < 360; from += 36) for (let to = 0; to < 360; to += 36) expect(mod(wheelAngle(from, to, 6, 1))).toBeCloseTo(to, 6);
  });
  it('turns clockwise', () => {
    for (let to = 0; to < 360; to += 36) expect(wheelAngle(108, to, 6, 1)).toBeLessThanOrEqual(108 - 6 * 360);
  });
  it('runs at full speed for the first half, then slows to a stop without reversing', () => {
    const v = Array.from({ length: 200 }, (_, i) => spinProgress((i + 1) / 200) - spinProgress(i / 200));
    expect(v.every((x) => x >= 0)).toBe(true);
    const peak = Math.max(...v);
    expect(v.slice(12, 100).every((x) => x > peak * 0.999)).toBe(true);
    expect(v.slice(101).every((x, i) => x < v[i + 100]!)).toBe(true);
    expect(v.at(-1)!).toBeLessThan(peak / 100);
  });
  it('turns as fast as the wheel in the video its sound is from', () => {
    const wheel = new WheelMotion();
    const spin = { key: 'a', finalAngle: 180, picture: 1, startsAt: 0, endsAt: 8000 };
    wheel.update(spin, 0);
    const speed = wheel.update(spin, 2000) - wheel.update(spin, 3000);
    expect(speed).toBeGreaterThan(290);
    expect(speed).toBeLessThan(380);
  });
  it('glides to another number chosen during the spin, without a jump or turning back', () => {
    for (const duration of [3000, 8000])
      for (const share of [0.05, 0.3, 0.5, 0.56])
        for (let to = 0; to < 360; to += 36) {
          const wheel = new WheelMotion();
          const spin = { key: 'a', finalAngle: 108, picture: 1, startsAt: 0, endsAt: duration };
          wheel.update(spin, 0);
          const changed = { ...spin, finalAngle: to };
          const before = wheel.update(spin, duration * share);
          wheel.retarget(changed, duration * share);
          expect(wheel.update(changed, duration * share)).toBeCloseTo(before, 6);
          let last = before;
          for (let t = duration * share + 10; t <= duration; t += 10) {
            const angle = wheel.update(changed, t);
            expect(angle).toBeLessThanOrEqual(last + 1e-9);
            expect(last - angle).toBeLessThan(6.5); // in 10 ms
            last = angle;
          }
          expect(Math.round(mod(wheel.update(changed, duration))) % 360).toBe(to);
        }
  });
  it('never turns back when the number is changed again and again', () => {
    const wheel = new WheelMotion();
    let spin = { key: 'a', finalAngle: 0, picture: 1, startsAt: 0, endsAt: 8000 };
    let last = wheel.update(spin, 0);
    for (let t = 10; t <= 8000; t += 10) {
      if (t <= 4000 && t % 500 === 0) wheel.retarget((spin = { ...spin, finalAngle: (spin.finalAngle + 72) % 360 }), t);
      const angle = wheel.update(spin, t);
      expect(angle).toBeLessThanOrEqual(last + 1e-9);
      last = angle;
    }
    expect(Math.round(mod(last)) % 360).toBe(spin.finalAngle);
  });
  it('has no jump in speed between its parts', () => {
    const d = (t: number) => (spinProgress(t + 1e-5) - spinProgress(t)) / 1e-5;
    expect(d(0.0599)).toBeCloseTo(d(0.0601), 1);
    expect(d(0.4999)).toBeCloseTo(d(0.5001), 1);
  });
  it('turns the ball from any picture to the chosen one', () => {
    for (const from of [1, 2, 3, 4])
      for (const picture of [1, 2, 3, 4]) {
        const ball = new BallMotion(pictureAngle(from));
        const spin = { key: 'a', finalAngle: 0, picture, startsAt: 1000, endsAt: 9000 };
        expect(ball.update(spin, 1000)).toBe(pictureAngle(from));
        // A falling angle moves the pictures from left to right.
        const step = (ball.update(spin, 4100) - ball.update(spin, 4110) + BALL_CYCLE) % BALL_CYCLE;
        expect(step).toBeGreaterThan(0);
        expect(step).toBeLessThan(BALL_STEP / 2);
        expect(ball.update(spin, 9000)).toBeCloseTo(pictureAngle(picture), 6);
      }
  });
});
