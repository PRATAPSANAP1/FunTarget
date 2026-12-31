import { describe, expect, it } from 'vitest';
import { IdleSpins } from './idle';

const play = (idle: IdleSpins, bets: number[]) =>
  bets.map((bet, i) => {
    idle.closed(`r${i}`);
    return idle.finished(`r${i}`, bet);
  });

describe('idle spins', () => {
  it('logs out after three spins in a row without a bet', () => {
    expect(play(new IdleSpins(), [0, 0, 0])).toEqual([false, false, true]);
  });
  it('starts again after a bet', () => {
    expect(play(new IdleSpins(), [0, 0, 5, 0, 0, 0])).toEqual([false, false, false, false, false, true]);
  });
  it('does not count a round joined after betting closed', () => {
    const idle = new IdleSpins();
    expect(idle.finished('late', 0)).toBe(false);
    expect(play(idle, [0, 0, 0])).toEqual([false, false, true]);
  });
});
