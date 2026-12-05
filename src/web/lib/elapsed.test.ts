import { describe, expect, it } from 'vitest';
import { elapsedClock, roundedElapsed } from './elapsed';

describe('elapsedClock (WP-147)', () => {
  it('minutes and seconds, hours once there are any; nothing negative', () => {
    expect(elapsedClock(7_400)).toBe('0:07');
    expect(elapsedClock(181_000)).toBe('3:01');
    expect(elapsedClock(59 * 60_000 + 59_999)).toBe('59:59');
    expect(elapsedClock(3_723_000)).toBe('1:02:03');
    expect(elapsedClock(-5)).toBe('0:00');
    expect(elapsedClock(Number.NaN)).toBe('0:00');
  });
});

describe('roundedElapsed (WP-147)', () => {
  it('whole seconds below a minute (at least one), then whole minutes', () => {
    expect(roundedElapsed(0)).toBe(1000);
    expect(roundedElapsed(12_400)).toBe(12_000);
    expect(roundedElapsed(59_400)).toBe(59_000);
    expect(roundedElapsed(59_600)).toBe(60_000);
    expect(roundedElapsed(187_000)).toBe(180_000);
    expect(roundedElapsed(Number.NaN)).toBe(1000);
  });
});
