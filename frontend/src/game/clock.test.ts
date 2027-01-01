import { describe, expect, it } from 'vitest';
import { ServerClock } from './clock';

describe('server clock', () => {
  it('ignores a message that arrives late', () => {
    const clock = new ServerClock();
    expect(clock.hear(10_000, 5_010)).toBe(4_990);
    expect(clock.hear(11_000, 6_860)).toBe(4_990); // 850 ms late
    expect(clock.hear(12_000, 7_003)).toBe(4_997); // faster than any before
  });
  it('follows a change of the device clock: a large one at once, a small one after ten messages', () => {
    const clock = new ServerClock();
    clock.hear(10_000, 10_000);
    expect(clock.hear(11_000, 71_000)).toBe(-60_000);
    for (let i = 0; i < 9; i++) clock.hear(12_000 + i, 73_000 + i);
    expect(clock.hear(13_000, 74_000)).toBe(-61_000);
  });
});
