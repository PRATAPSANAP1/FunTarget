import { describe, expect, it } from 'vitest';
import { spinProgress, wheelAngle } from './spin';

const mod = (a: number) => ((a % 360) + 360) % 360;

describe('wheel motion', () => {
  it('always lands exactly on the server angle, from any start', () => {
    for (let from = 0; from < 360; from += 36) for (let to = 0; to < 360; to += 36) expect(mod(wheelAngle(from, to, 6, 1))).toBeCloseTo(to, 6);
  });
  it('turns clockwise', () => {
    for (let to = 0; to < 360; to += 36) expect(wheelAngle(108, to, 6, 1)).toBeLessThanOrEqual(108 - 6 * 360);
  });
  it('speeds up, then slows down, and never reverses', () => {
    const v = Array.from({ length: 200 }, (_, i) => spinProgress((i + 1) / 200) - spinProgress(i / 200));
    expect(v.every((x) => x >= 0)).toBe(true);
    const peak = v.indexOf(Math.max(...v));
    expect(peak).toBeGreaterThan(10);
    expect(peak).toBeLessThan(60);
    expect(v.at(-1)!).toBeLessThan(v[peak]! / 100);
  });
  it('has no jump in speed where acceleration ends', () => {
    const d = (t: number) => (spinProgress(t + 1e-5) - spinProgress(t)) / 1e-5;
    expect(d(0.1599)).toBeCloseTo(d(0.1601), 1);
  });
});
