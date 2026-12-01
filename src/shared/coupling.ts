/**
 * Lifetime of a coupling of "Several computers" (WP-120, normative: docs/wp/WP-76.md §B.15.1, ADR-259).
 * The only place that calculates with `LIMITS.coupling*Days`: the sharing computer enforces it, both
 * sides show it.
 */
import { LIMITS } from './common';

const DAY_MS = 24 * 60 * 60 * 1000;
/** `pairedAt` further in the future than this: the clock is not believable (refuse, never delete). */
export const COUPLING_CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

export interface CouplingTimes {
  pairedAt: string;
  lastSeenAt: string | null;
}

/** `valid`; `expired` (90 days, or 30 days without contact); `clock` = the clock is before the pairing. */
export const COUPLING_VALIDITIES = ['valid', 'expired', 'clock'] as const;
export type CouplingValidity = (typeof COUPLING_VALIDITIES)[number];

/** `min(pairedAt + 90 d, max(pairedAt, lastSeenAt) + 30 d)`; a `lastSeenAt` in the future counts as now. */
export function couplingExpiresAt(times: CouplingTimes, now: Date): Date {
  const paired = Date.parse(times.pairedAt);
  const seen = times.lastSeenAt === null ? paired : Math.min(Date.parse(times.lastSeenAt), now.getTime());
  return new Date(
    Math.min(
      paired + LIMITS.couplingMaxDays * DAY_MS,
      Math.max(paired, seen) + LIMITS.couplingIdleDays * DAY_MS,
    ),
  );
}

export function couplingValidity(times: CouplingTimes, now: Date): CouplingValidity {
  if (Date.parse(times.pairedAt) > now.getTime() + COUPLING_CLOCK_TOLERANCE_MS) return 'clock';
  return now.getTime() >= couplingExpiresAt(times, now).getTime() ? 'expired' : 'valid';
}

/** Whole days until `expiresAt`, rounded up; 0 = over. */
export function couplingDaysLeft(expiresAt: string, now: Date): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now.getTime()) / DAY_MS));
}

/** Both sides warn in the last LIMITS.couplingWarnDays days. */
export function couplingEndsSoon(expiresAt: string, now: Date): boolean {
  return Date.parse(expiresAt) - now.getTime() <= LIMITS.couplingWarnDays * DAY_MS;
}
