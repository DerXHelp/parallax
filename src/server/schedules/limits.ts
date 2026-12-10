/**
 * A known limit at the due time (WP-160 §4.4 step 4, ADR-316): the profile's account limits
 * (`HostState.accountLimits`, ADR-114) say `rejected` with `resetsAt` in the future AND the utilization of
 * its own window (`windows[rateLimitType]`, else `utilization`) is ≥ 1 or unknown. The second condition
 * matters: `mergeUsage` keeps the status of the last event but takes `resetsAt` of the current window
 * from the usage query – an old `rejected` looks current after the reset, its utilization does not.
 * Slightly below 1 (rounding) the run starts into the limit and the automatic continue takes over.
 *
 * Profiles with an API key never defer (they have no subscription window).
 */
import type { RateLimitInfo } from '@shared/model';
import { getEnvVar } from '../lib/windows';
import type { ProfileLimitFacts } from '../sessions/manager';

/** A deferred start waits until the reset plus this margin. */
export const LIMIT_DEFER_MARGIN_MS = 120_000;

/** `resetsAt` of a limit that is known to block a start now; null = none. */
export function knownLimit(info: RateLimitInfo | null, now: Date): string | null {
  if (info?.status !== 'rejected' || info.resetsAt === null) return null;
  if (!(Date.parse(info.resetsAt) > now.getTime())) return null;
  const own = info.rateLimitType === null ? undefined : info.windows[info.rateLimitType];
  const utilization = own === undefined ? info.utilization : own.utilization;
  if (utilization !== null && utilization < 1) return null;
  return info.resetsAt;
}

/** The profile runs on an API key: its last session said so, or its env sets one. */
export function usesApiKey(facts: Pick<ProfileLimitFacts, 'apiKeySource' | 'env'>): boolean {
  if (facts.apiKeySource !== null && facts.apiKeySource !== 'none') return true;
  return facts.env !== null && (getEnvVar(facts.env, 'ANTHROPIC_API_KEY') ?? '') !== '';
}

export type LimitDecision =
  | { kind: 'none' }
  /** Start at `until` (the reset plus the margin, before the next due time). */
  | { kind: 'defer'; limitUntil: string; until: string }
  /** The reset comes after the next due time. */
  | { kind: 'skip'; limitUntil: string };

/** Step 4 for one due time; `nextDueAt` = the plan's next due time (null = none). */
export function limitDecision(facts: ProfileLimitFacts, nextDueAt: string | null, now: Date): LimitDecision {
  if (usesApiKey(facts)) return { kind: 'none' };
  const limitUntil = knownLimit(facts.limit, now);
  if (limitUntil === null) return { kind: 'none' };
  const until = new Date(Date.parse(limitUntil) + LIMIT_DEFER_MARGIN_MS).toISOString();
  if (nextDueAt === null || Date.parse(until) < Date.parse(nextDueAt))
    return { kind: 'defer', limitUntil, until };
  return { kind: 'skip', limitUntil };
}
