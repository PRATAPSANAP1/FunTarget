import { describe, expect, it } from 'vitest';
import { BALL_CYCLE, BALL_STEP, BallMotion, pictureAngle, spinClicks, spinProgress, wheelAngle } from './spin';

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
  it('has no jump in speed between its parts', () => {
    const d = (t: number) => (spinProgress(t + 1e-5) - spinProgress(t)) / 1e-5;
    expect(d(0.0599)).toBeCloseTo(d(0.0601), 1);
    expect(d(0.4999)).toBeCloseTo(d(0.5001), 1);
  });
  it('clicks fast at full speed, then slower and slower until it stops', () => {
    const clicks = spinClicks(18 * 360 + 72, 8);
    const gaps = clicks.slice(1).map((t, i) => t - clicks[i]!);
    expect(Math.min(...gaps)).toBeGreaterThan(0.044);
    expect(gaps[40]!).toBeLessThan(0.07);
    expect(gaps.at(-1)!).toBeGreaterThan(0.2);
    expect(clicks.at(-1)!).toBeLessThan(8);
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
