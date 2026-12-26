/**
 * A known limit at the due time (WP-160 §4.4 step 4, ADR-316): the profile's account limits
 * (`HostState.accountLimits`, ADR-114) say `rejected` with `resetsAt` in the future AND the utilization of
 * its own window (`windows[rateLimitType]`, else `utilization`) is ≥ 1 or unknown. The second condition
 * matters: `mergeUsage` keeps the status of the last event but takes `resetsAt` of the current window
 * from the usage query – an old `rejected` looks current after the reset, its utilization does not.
 * Slightly below 1 (rounding) the run starts into the limit and the automatic continue takes over.
 *
 * WP-161 (§2 B): plans never start into paid extra usage – every window with a utilization ≥ 1 and a
 * future reset is a limit until that reset, also when the CLI would go on (`reachedLimit`, the latest
 * reset of all). With a window `overage` (extra usage is on) its kind is `overage`. The plan's threshold
 * (`startBelowPercent`) is checked against the 5-hour window, only while its reset is in the future
 * (`thresholdReached`); an unknown or expired value starts the run.
 *
 * Profiles with an API key never defer (they have no subscription window).
 */
import type { RateLimitInfo } from '@shared/model';
import type { ScheduleLimitKind } from '@shared/schedules';
import { getEnvVar } from '../../lib/windows';

/** WP-160: what the planner knows of a profile's limit (§4.4 step 4). */
export interface ProfileLimitFacts {
  /** The profile's account limits (ADR-114); null = none known. */
  limit: RateLimitInfo | null;
  /** `apiKeySource` of the profile's most recent entry that reported one; null = none did. */
  apiKeySource: string | null;
  /** The profile's own env; null = the profile does not exist. */
  env: Readonly<Record<string, string>> | null;
}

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

/** The window of the usage query that stands for paid extra usage (`extra_usage`, backend/overview.ts). */
export const OVERAGE_WINDOW = 'overage';
/** The window of the plan's threshold. */
export const FIVE_HOUR_WINDOW = 'five_hour';

export interface ReachedLimit {
  /** The latest reset of every reached window (ISO). */
  until: string;
  /** `overage`: a window `overage` exists (extra usage would cost money). */
  kind: 'limit' | 'overage';
}

/**
 * WP-161: the limit a scheduled start must not run into – `knownLimit` and every window with a
 * utilization ≥ 1 and a future reset, until the latest of them; null = none.
 */
export function reachedLimit(info: RateLimitInfo | null, now: Date): ReachedLimit | null {
  if (info === null) return null;
  let until = knownLimit(info, now);
  for (const window of Object.values(info.windows)) {
    if (window.utilization === null || window.utilization < 1 || window.resetsAt === null) continue;
    const reset = Date.parse(window.resetsAt);
    if (!(reset > now.getTime())) continue;
    if (until === null || reset > Date.parse(until)) until = window.resetsAt;
  }
  if (until === null) return null;
  return { until, kind: info.windows[OVERAGE_WINDOW] === undefined ? 'limit' : 'overage' };
}

export interface ThresholdReached {
  /** The reset of the 5-hour window (ISO). */
  until: string;
  /** Its utilization (0–1). */
  utilization: number;
}

/**
 * WP-161: the 5-hour window is at or above `percent` – only with a known utilization and a future reset
 * (an unknown or expired value never holds a start back); null = below, unknown or no threshold.
 */
export function thresholdReached(
  info: RateLimitInfo | null,
  percent: number | null,
  now: Date,
): ThresholdReached | null {
  if (info === null || percent === null) return null;
  const window =
    info.windows[FIVE_HOUR_WINDOW] ??
    (info.rateLimitType === FIVE_HOUR_WINDOW
      ? { utilization: info.utilization, resetsAt: info.resetsAt }
      : undefined);
  if (window === undefined || window.utilization === null || window.resetsAt === null) return null;
  if (!(Date.parse(window.resetsAt) > now.getTime())) return null;
  if (window.utilization < percent / 100) return null;
  return { until: window.resetsAt, utilization: Math.min(1, Math.max(0, window.utilization)) };
}

/** Which limit holds a start back: its kind and (threshold only) the window's utilization. */
interface LimitCause {
  limitKind: ScheduleLimitKind;
  limitUtilization: number | null;
}

export type LimitDecision =
  | { kind: 'none' }
  /** Start at `until` (the reset plus the margin, before the next due time). */
  | ({ kind: 'defer'; limitUntil: string; until: string } & LimitCause)
  /** The reset comes after the next due time. */
  | ({ kind: 'skip'; limitUntil: string } & LimitCause);

/**
 * Step 4 for one due time; `nextDueAt` = the plan's next due time (null = none: a one-off plan always
 * defers). A reached limit first, then the plan's threshold (`startBelowPercent`, WP-161).
 */
export function limitDecision(
  facts: ProfileLimitFacts,
  nextDueAt: string | null,
  now: Date,
  startBelowPercent: number | null = null,
): LimitDecision {
  if (usesApiKey(facts)) return { kind: 'none' };
  const reached = reachedLimit(facts.limit, now);
  const threshold = reached === null ? thresholdReached(facts.limit, startBelowPercent, now) : null;
  let limitUntil: string;
  let cause: LimitCause;
  if (reached !== null) {
    limitUntil = reached.until;
    cause = { limitKind: reached.kind, limitUtilization: null };
  } else if (threshold !== null) {
    limitUntil = threshold.until;
    cause = { limitKind: 'threshold', limitUtilization: threshold.utilization };
  } else {
    return { kind: 'none' };
  }
  const until = new Date(Date.parse(limitUntil) + LIMIT_DEFER_MARGIN_MS).toISOString();
  if (nextDueAt === null || Date.parse(until) < Date.parse(nextDueAt))
    return { kind: 'defer', limitUntil, until, ...cause };
  return { kind: 'skip', limitUntil, ...cause };
}
