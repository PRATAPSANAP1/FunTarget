import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { commit, createSeed, decryptSeed, derivePicture, deriveResult, encryptSeed } from '../src/game/fairness.js';
import { finalAngleFor, gameConfigSchema, INITIAL_GAME_CONFIG, isChipAmount, payoutFor, rewardFor, scoreSelections, WHEEL_ORDER } from '../src/game/rules.js';

const nines = Array(10).fill(9);

describe('reward calculation', () => {
  const fixtures = [
    { name: 'single winning number', selections: [[7, 100]], winner: 7, multipliers: nines, reward: 900 },
    { name: 'losing number', selections: [[3, 100]], winner: 7, multipliers: nines, reward: 0 },
    { name: 'several numbers, one wins', selections: [[1, 50], [7, 10], [9, 500]], winner: 7, multipliers: nines, reward: 90 },
    { name: 'zero is a real number', selections: [[0, 5]], winner: 0, multipliers: nines, reward: 45 },
    { name: 'per-number multiplier', selections: [[0, 10], [5, 10]], winner: 0, multipliers: [12, ...Array(9).fill(8)], reward: 120 },
    { name: 'fractional multiplier rounds down', selections: [[2, 3]], winner: 2, multipliers: Array(10).fill(2.5), reward: 7 },
    { name: 'no floating point drift', selections: [[2, 10]], winner: 2, multipliers: Array(10).fill(1.1), reward: 11 },
    { name: 'large amounts stay exact', selections: [[4, 1_000_000_000]], winner: 4, multipliers: Array(10).fill(9.99), reward: 9_990_000_000 },
  ] as const;
  it.each(fixtures)('$name', ({ selections, winner, multipliers, reward }) => {
    const s = selections.map(([number, amount]) => ({ number, amount: BigInt(amount) }));
    expect(scoreSelections(s, winner, [...multipliers])).toBe(BigInt(reward));
  });
  it('computes a quote with the same function', () => expect(rewardFor(25n, 9)).toBe(225n));
});

describe('chips and config', () => {
  it('accepts only amounts the chips can make', () => {
    expect(isChipAmount(16, [1, 5, 10])).toBe(true);
    expect(isChipAmount(150, [100, 500])).toBe(false);
    expect(isChipAmount(50, [100, 500])).toBe(false);
  });
  it('rejects duplicate chips and sorts the rest', () => {
    expect(() => gameConfigSchema.parse({ ...INITIAL_GAME_CONFIG, chips: [5, 5] })).toThrow();
    expect(gameConfigSchema.parse({ ...INITIAL_GAME_CONFIG, chips: [10, 1] }).chips).toEqual([1, 10]);
  });
});

describe('wheel mapping', () => {
  it('gives every number its own segment', () => {
    expect(new Set(WHEEL_ORDER.map(finalAngleFor)).size).toBe(10);
    expect(finalAngleFor(WHEEL_ORDER[3])).toBe(108);
  });
});

describe('centre picture', () => {
  it('pays 18 for a coin on the double bonus and 9 on the others', () => {
    const paid = (picture: number | null) => scoreSelections([{ number: 7, amount: 1n }], 7, payoutFor(nines, picture));
    expect([1, 2, 3, 4, null].map(paid)).toEqual([9n, 9n, 18n, 9n, 9n]);
  });
  it('follows the chance and shares the rest equally', () => {
    const count = (chance: number) => {
      const c = [0, 0, 0, 0, 0];
      for (let i = 0; i < 40_000; i++) c[derivePicture(createSeed(), `r${i}`, chance)]!++;
      return c.slice(1).map((x) => x / 40_000);
    };
    const [a, b, bonus, d] = count(10);
    expect(bonus).toBeGreaterThan(0.09);
    expect(bonus).toBeLessThan(0.11);
    for (const x of [a, b, d]) expect(Math.abs(x! - 0.3)).toBeLessThan(0.015);
    expect(count(0)[2]).toBe(0);
    expect(count(100)[2]).toBe(1);
  });
});

describe('result generation', () => {
  it('is deterministic for a seed and matches its commitment', () => {
    const seed = createSeed();
    expect(deriveResult(seed, 'round')).toBe(deriveResult(seed, 'round'));
    expect(commit(seed, 'round')).toBe(createHash('sha256').update(`${seed}:round`).digest('hex'));
  });
  it('is uniform over 0-9 (chi-squared)', () => {
    const N = 100_000;
    const counts = Array(10).fill(0);
    for (let i = 0; i < N; i++) counts[deriveResult(createSeed(), `r${i}`)]++;
    const chi2 = counts.reduce((s, c) => s + (c - N / 10) ** 2 / (N / 10), 0);
    // 9 degrees of freedom: a fair generator exceeds 33.7 once in 10,000 runs.
    expect(chi2).toBeLessThan(33.7);
  });
  it('encrypts seeds bound to their round', () => {
    const seed = createSeed();
    const box = encryptSeed(seed, 'a');
    expect(box).not.toContain(seed);
    expect(decryptSeed(box, 'a')).toBe(seed);
    expect(() => decryptSeed(box, 'b')).toThrow();
  });
});
