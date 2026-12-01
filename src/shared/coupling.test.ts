import { describe, expect, it } from 'vitest';
import { couplingDaysLeft, couplingEndsSoon, couplingExpiresAt, couplingValidity } from './coupling';

const PAIRED = '2026-12-01T08:00:00.000Z';
const at = (days: number, ms = 0): Date => new Date(Date.parse(PAIRED) + days * 86_400_000 + ms);
const times = (lastSeen: Date | null): { pairedAt: string; lastSeenAt: string | null } => ({
  pairedAt: PAIRED,
  lastSeenAt: lastSeen?.toISOString() ?? null,
});

describe('lifetime of a coupling (WP-76 §B.15.1)', () => {
  it('ends 30 days after the pairing without any contact', () => {
    expect(couplingExpiresAt(times(null), at(1))).toEqual(at(30));
    expect(couplingValidity(times(null), at(30, -1))).toBe('valid');
    expect(couplingValidity(times(null), at(30))).toBe('expired');
  });

  it('contact extends the 30 days, never the 90', () => {
    expect(couplingExpiresAt(times(at(20)), at(21))).toEqual(at(50));
    expect(couplingExpiresAt(times(at(60)), at(61))).toEqual(at(90));
    expect(couplingExpiresAt(times(at(89)), at(89))).toEqual(at(90));
    expect(couplingValidity(times(at(89)), at(90, -1))).toBe('valid');
    expect(couplingValidity(times(at(89)), at(90))).toBe('expired');
  });

  it('a contact before the pairing or in the future gives nothing', () => {
    expect(couplingExpiresAt(times(at(-5)), at(1))).toEqual(at(30));
    expect(couplingExpiresAt(times(at(80)), at(10))).toEqual(at(40));
  });

  it('a clock before the pairing is not believable, small steps are', () => {
    expect(couplingValidity(times(null), at(0, -5 * 60_000))).toBe('valid');
    expect(couplingValidity(times(null), at(0, -5 * 60_000 - 1))).toBe('clock');
    expect(couplingValidity(times(null), at(-400))).toBe('clock');
  });

  it('warns in the last 7 days', () => {
    const end = at(90).toISOString();
    expect(couplingEndsSoon(end, at(83, -1))).toBe(false);
    expect(couplingEndsSoon(end, at(83))).toBe(true);
    expect(couplingEndsSoon(end, at(95))).toBe(true);
    expect(couplingDaysLeft(end, at(83))).toBe(7);
    expect(couplingDaysLeft(end, at(89, 1))).toBe(1);
    expect(couplingDaysLeft(end, at(90))).toBe(0);
    expect(couplingDaysLeft(end, at(95))).toBe(0);
  });
});
