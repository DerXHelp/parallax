import type { Language } from '@shared/common';
import type { RateLimitInfo } from '@shared/model';
import { isScheduleDone, wallTimeOf, type ScheduleSummary } from '@shared/schedules';
import { formatDate } from '@web/i18n/format';

/**
 * WP-160 (§4.8, §4.9): what the shell shows of the plans – the summary over every computer (the line
 * at the top of the sidebar, the clock button of the rail) and the due time of a run (its badge "Scheduled
 * · 09:00"). Pure: language and zone are parameters (no zone = the window's, like every time of the UI).
 * WP-161: a done one-off plan is no longer "scheduled" (its problems still count); the end of a known
 * limit for "after the limit reset" (`knownLimitReset`).
 */

/** The kind of the open problems: one kind for all of them, else `mixed` ("2 problems"). */
export type ScheduleProblemKind = 'missed' | 'skipped' | 'failed' | 'mixed';

export interface SchedulesOverview {
  /** Plans over all computers (paused ones too; WP-161: not the done one-off plans). */
  count: number;
  /** Epoch ms of the next start over the active plans (a deferred start counts); null = none. */
  nextAt: number | null;
  /** Problems since the user last looked (`ScheduleSummary.problems`, summed – done plans too). */
  problems: number;
  /** null without problems. */
  problemKind: ScheduleProblemKind | null;
}

/**
 * The kind of a plan's problems: known only when it has exactly one and that one is its last entry
 * (`problems` counts the entries after `problemsSeenAt`, so the newest one is among them).
 */
function problemKindOf(plan: ScheduleSummary): ScheduleProblemKind {
  const outcome = plan.lastRun?.outcome;
  if (plan.problems === 1 && (outcome === 'missed' || outcome === 'skipped' || outcome === 'failed')) {
    return outcome;
  }
  return 'mixed';
}

function nextStartOf(plan: ScheduleSummary): number | null {
  if (plan.paused || isScheduleDone(plan)) return null;
  let next: number | null = null;
  for (const at of [plan.nextDueAt, plan.deferred?.until ?? null]) {
    if (at === null) continue;
    const ms = Date.parse(at);
    if (Number.isFinite(ms) && (next === null || ms < next)) next = ms;
  }
  return next;
}

/**
 * The summary of the plans of every computer that has them (one list per computer). WP-161: a done one-off
 * plan (`isScheduleDone`) stays in the list until the user deletes it, but it is no longer scheduled – it
 * counts neither in "Scheduled (n)" nor for the next start; a missed one still counts as a problem.
 */
export function summarizeSchedules(lists: readonly (readonly ScheduleSummary[])[]): SchedulesOverview {
  let count = 0;
  let nextAt: number | null = null;
  let problems = 0;
  let problemKind: ScheduleProblemKind | null = null;
  for (const list of lists) {
    for (const plan of list) {
      if (!isScheduleDone(plan)) count++;
      const next = nextStartOf(plan);
      if (next !== null && (nextAt === null || next < nextAt)) nextAt = next;
      if (plan.problems <= 0) continue;
      problems += plan.problems;
      const kind = problemKindOf(plan);
      problemKind = problemKind === null || problemKind === kind ? kind : 'mixed';
    }
  }
  return { count, nextAt, problems, problemKind };
}

/** A share of a window from which on its limit counts as reached (utilization is a fraction 0–1). */
const REACHED = 1;

function futureMs(iso: string | null, now: number): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > now ? ms : null;
}

/**
 * WP-161 (§2 B, C): the end of a limit known to hold at `now` (epoch ms) – "After the limit reset (≈ 17:42)"
 * offers it; the server checks again when it is due. Candidates: the session's own `rateLimitedUntil`
 * while it lies ahead; the profile's last info (`HostState.accountLimits`) when it says `rejected` with a
 * reset ahead and its own window at ≥ 100 % or unknown (like the server's `knownLimit`), and every window
 * at ≥ 100 % with a reset ahead (extra usage: a plan never starts into it; within a window the usage only
 * grows, so an old value with a future reset is a valid lower bound). The latest of them – every reached
 * window has to be over; null = no limit known.
 */
export function knownLimitReset(
  sessionUntil: string | null,
  profile: RateLimitInfo | null,
  now: number,
): string | null {
  const candidates: number[] = [];
  const own = futureMs(sessionUntil, now);
  if (own !== null) candidates.push(own);
  if (profile !== null) {
    const reset = futureMs(profile.resetsAt, now);
    const window = profile.rateLimitType === null ? undefined : profile.windows[profile.rateLimitType];
    const utilization = window === undefined ? profile.utilization : window.utilization;
    if (profile.status === 'rejected' && reset !== null && (utilization === null || utilization >= REACHED)) {
      candidates.push(reset);
    }
    for (const value of Object.values(profile.windows)) {
      const at = futureMs(value.resetsAt, now);
      if (at !== null && value.utilization !== null && value.utilization >= REACHED) candidates.push(at);
    }
  }
  return candidates.length === 0 ? null : new Date(Math.max(...candidates)).toISOString();
}

/** IANA zone of this window (what `Intl` uses without a zone). */
export function windowTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Days within which a weekday names a day unambiguously (a week away it would read as today). */
const WEEKDAY_SPAN_DAYS = 6;
const MS_PER_DAY = 86_400_000;

/** The calendar day of `ms` in `timeZone`, as a day count (only differences matter). */
function dayNumber(ms: number, timeZone: string): number {
  const wall = wallTimeOf(new Date(ms), timeZone);
  return Date.UTC(wall.year, wall.month - 1, wall.day) / MS_PER_DAY;
}

/**
 * A due time in words, seen from `now`: `today` = the day of `now` ("09:00"), `week` = up to six days
 * before or after ("Mon 09:00"), `date` = further away ("15.12. 09:00" – a run is kept until the user
 * archives it, and a weekday weeks ago would mislead). `weekday`, `date` and `time` are always there
 * (the tooltip names the full due time).
 */
export interface DueParts {
  when: 'today' | 'week' | 'date';
  /** Short weekday: "Mo" / "Mon". */
  weekday: string;
  /** Day and month: "15.12." / "12/15". */
  date: string;
  /** Time of day in the language's style: "09:00" / "9:00 AM". */
  time: string;
}

export function dueParts(
  at: string | number,
  now: number,
  language: Language,
  timeZone: string = windowTimeZone(),
): DueParts {
  const ms = typeof at === 'number' ? at : Date.parse(at);
  const days = Math.abs(dayNumber(ms, timeZone) - dayNumber(now, timeZone));
  let when: DueParts['when'] = 'date';
  if (days === 0) when = 'today';
  else if (days <= WEEKDAY_SPAN_DAYS) when = 'week';
  return {
    when,
    weekday: formatDate(ms, { weekday: 'short', timeZone }, language),
    date: formatDate(ms, { day: 'numeric', month: 'numeric', timeZone }, language),
    time: formatDate(ms, { timeStyle: 'short', timeZone }, language),
  };
}
