import { LIMITS, type ProfileId } from '@shared/common';
import type { HostState, RateLimitInfo } from '@shared/model';
import { pathFlavorOf, pathRules } from '@shared/paths';
import {
  calendarDateSchema,
  instantOfWallTime,
  minutesOf,
  timeOfDaySchema,
  validateOnce,
  wallTimeOf,
  type ScheduleOnce,
} from '@shared/schedules';

/**
 * One-off plans in the form (WP-161 §A, §B): a time in the computer's zone from an instant, the quick
 * picks ("In 1 h", "Today …", "Tomorrow 09:00", "After the limit reset (≈ 17:42)") and the reached limit
 * of a profile's account. Pure – the clock and the zone are parameters.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** "After the limit reset": the reset plus this margin (like the server's deferral, WP-160 §4.4). */
export const AFTER_RESET_MARGIN_MS = 2 * MINUTE_MS;
/** "Today …": the first of these times at least `TODAY_MIN_LEAD_MS` ahead. */
export const TODAY_SLOTS = ['12:00', '18:00', '22:00'] as const;
const TODAY_MIN_LEAD_MS = 30 * MINUTE_MS;
/** "Tomorrow …". */
export const TOMORROW_TIME = '09:00';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function dateText(day: { year: number; month: number; day: number }): string {
  return `${pad(day.year, 4)}-${pad(day.month)}-${pad(day.day)}`;
}

/** The one-off time of the instant `at` in `zone`, rounded up to the next full minute. */
export function onceAt(at: number, zone: string): ScheduleOnce {
  const wall = wallTimeOf(new Date(Math.ceil(at / MINUTE_MS) * MINUTE_MS), zone);
  return { date: dateText(wall), time: `${pad(wall.hour)}:${pad(wall.minute)}` };
}

/** The draft's date and time as a one-off time; null while one of them is not valid. */
export function parseOnce(date: string, time: string): ScheduleOnce | null {
  if (!calendarDateSchema.safeParse(date).success || !timeOfDaySchema.safeParse(time).success) return null;
  return { date, time };
}

/** The calendar day `offset` days after the one of `at` in `zone`. */
function dayAfter(at: number, zone: string, offset: number): { year: number; month: number; day: number } {
  const wall = wallTimeOf(new Date(at), zone);
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + offset));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** The days the native date field offers: today to `LIMITS.onceMaxDaysAhead` days ahead (in `zone`). */
export function onceDateRange(now: number, zone: string): { min: string; max: string } {
  return {
    min: dateText(dayAfter(now, zone, 0)),
    max: dateText(dayAfter(now, zone, LIMITS.onceMaxDaysAhead)),
  };
}

export type OncePickKind = 'inOneHour' | 'today' | 'tomorrow' | 'afterReset';

export interface OncePick {
  kind: OncePickKind;
  once: ScheduleOnce;
}

/**
 * The quick picks at `now` in `zone`: in an hour, the next sensible time today (none late in the
 * evening), tomorrow 09:00 and – with a reached limit of the profile (`limitReset`, epoch ms) – its
 * reset plus two minutes. Only picks the server would take (`validateOnce`).
 */
export function oncePicks(now: number, zone: string, limitReset: number | null): OncePick[] {
  const picks: OncePick[] = [{ kind: 'inOneHour', once: onceAt(now + HOUR_MS, zone) }];
  const today = dayAfter(now, zone, 0);
  const slot = TODAY_SLOTS.find((time) => {
    const minutes = minutesOf(time);
    const at = instantOfWallTime({ ...today, hour: Math.floor(minutes / 60), minute: minutes % 60 }, zone);
    return at.getTime() >= now + TODAY_MIN_LEAD_MS;
  });
  if (slot !== undefined) picks.push({ kind: 'today', once: { date: dateText(today), time: slot } });
  picks.push({ kind: 'tomorrow', once: { date: dateText(dayAfter(now, zone, 1)), time: TOMORROW_TIME } });
  if (limitReset !== null) {
    picks.push({ kind: 'afterReset', once: onceAt(limitReset + AFTER_RESET_MARGIN_MS, zone) });
  }
  const at = new Date(now);
  return picks.filter((pick) => validateOnce(pick.once, at, zone) === null);
}

/**
 * The newest limit report of the profile's account: profiles sharing a config folder share one
 * sign-in (like the limits at the bottom of the sidebar, WP41-05). null = nothing known.
 */
export function profileLimitInfo(hostState: HostState, profileId: ProfileId): RateLimitInfo | null {
  const rules = pathRules(pathFlavorOf(hostState.platform));
  const keyOf = (dir: string | null | undefined): string | null => {
    const trimmed = dir?.trim() ?? '';
    return trimmed === '' ? null : rules.key(trimmed);
  };
  const profile = hostState.profiles.find((candidate) => candidate.id === profileId);
  if (profile === undefined) return hostState.accountLimits[profileId] ?? null;
  const account = keyOf(profile.configDir);
  let newest: RateLimitInfo | null = null;
  for (const candidate of hostState.profiles) {
    if (keyOf(candidate.configDir) !== account) continue;
    const info = hostState.accountLimits[candidate.id];
    if (info !== undefined && (newest === null || Date.parse(info.at) > Date.parse(newest.at))) newest = info;
  }
  return newest;
}

/**
 * The end of a reached limit at `now` (epoch ms), the latest one: a window used up (≥ 100 %, also
 * paid extra usage – plans never start into it, WP-161 §B) with a future reset, or a refused event
 * whose own window's use is unknown. null = no reached limit known.
 */
export function reachedLimitUntil(info: RateLimitInfo | null, now: number): number | null {
  if (info === null) return null;
  let until: number | null = null;
  const consider = (utilization: number | null, resetsAt: string | null, refused: boolean) => {
    if (resetsAt === null) return;
    const at = Date.parse(resetsAt);
    if (!Number.isFinite(at) || at <= now) return;
    const reached = utilization === null ? refused : utilization >= 1;
    if (reached && (until === null || at > until)) until = at;
  };
  for (const window of Object.values(info.windows)) consider(window.utilization, window.resetsAt, false);
  const own = info.rateLimitType === null ? undefined : info.windows[info.rateLimitType];
  consider(own === undefined ? info.utilization : own.utilization, info.resetsAt, info.status === 'rejected');
  return until;
}
