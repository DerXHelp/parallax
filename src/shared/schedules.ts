/**
 * WP-160 (ADR-315/316): scheduled sessions, stage 1 – recurring plans. A plan starts a new session in
 * a folder at fixed times (weekdays + times of day, or every n hours within a day window), evaluated in
 * the local time of the computer that runs it (IANA zone as a parameter, never the runtime's zone).
 *
 * Pure: zod schemas and time rules only (no Node APIs). The server keeps `schedules.json`, the web
 * shows `HostState.schedules` and computes previews with `HostState.timeZone`.
 *
 * Time rules (docs/wp/WP-160.md §4.3): a wall time that does not exist on a DST day shifts by the gap
 * like a clock (02:30 → 03:30); occurrences that fall together count once; a wall time that exists
 * twice (autumn) runs at its first instant.
 */
import { z } from 'zod';
import {
  LIMITS,
  entryIdSchema,
  gitRefNameSchema,
  isValidGitRefName,
  isoDateTimeSchema,
  modelNameSchema,
  permissionModeSchema,
  profileIdSchema,
  scheduleIdSchema,
  scheduleRunIdSchema,
} from './common';
import { errorPayloadSchema } from './errors';

export { scheduleIdSchema, scheduleRunIdSchema, type ScheduleId, type ScheduleRunId } from './common';

// ---- Recurrence ----

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const weekdaySchema = z.number().int().min(1).max(7);
export type Weekday = z.infer<typeof weekdaySchema>;

/** `HH:MM`, 24 hours. */
export const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export type TimeOfDay = z.infer<typeof timeOfDaySchema>;

const MINUTES_PER_DAY = 24 * 60;
/** Stage 1: at most hourly (WP-160 §1, goal 4). */
export const SCHEDULE_MIN_GAP_MINUTES = 60;

/** Minutes since midnight of `HH:MM` (no validation). */
export function minutesOf(time: TimeOfDay): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

function timeOf(minutes: number): TimeOfDay {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const weekdaysSchema = z
  .array(weekdaySchema)
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, { error: 'duplicate weekday' })
  .refine((days) => days.every((day, i) => i === 0 || (days[i - 1] ?? 0) < day), { error: 'weekdays not sorted' });

/** Two times of one plan at least `SCHEDULE_MIN_GAP_MINUTES` apart, also across midnight. */
export function timesFarEnoughApart(times: readonly TimeOfDay[]): boolean {
  const sorted = times.map(minutesOf).sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    if ((sorted[i] ?? 0) - (sorted[i - 1] ?? 0) < SCHEDULE_MIN_GAP_MINUTES) return false;
  }
  if (sorted.length > 1) {
    const first = sorted[0] ?? 0;
    const last = sorted[sorted.length - 1] ?? 0;
    if (first + MINUTES_PER_DAY - last < SCHEDULE_MIN_GAP_MINUTES) return false;
  }
  return true;
}

export const weeklyRecurrenceSchema = z.object({
  kind: z.literal('weekly'),
  days: weekdaysSchema,
  times: z
    .array(timeOfDaySchema)
    .min(1)
    .max(LIMITS.scheduleTimesMax)
    .refine((times) => new Set(times).size === times.length, { error: 'duplicate time' })
    .refine(timesFarEnoughApart, { error: 'times closer than 60 minutes' }),
});

export const intervalRecurrenceSchema = z
  .object({
    kind: z.literal('interval'),
    everyHours: z.number().int().min(1).max(12),
    /** First run of the day window (inclusive). */
    from: timeOfDaySchema,
    /** Last possible run of the day window (inclusive); the window never spans midnight. */
    until: timeOfDaySchema,
    days: weekdaysSchema,
  })
  .refine((r) => minutesOf(r.from) < minutesOf(r.until), { error: 'from must be before until' });

export const scheduleRecurrenceSchema = z.discriminatedUnion('kind', [
  weeklyRecurrenceSchema,
  intervalRecurrenceSchema,
]);
export type ScheduleRecurrence = z.infer<typeof scheduleRecurrenceSchema>;

/** The times of day of a recurrence, ascending. */
export function timesOfDay(recurrence: ScheduleRecurrence): TimeOfDay[] {
  if (recurrence.kind === 'weekly') {
    return [...recurrence.times].sort((a, b) => minutesOf(a) - minutesOf(b));
  }
  const times: TimeOfDay[] = [];
  const until = minutesOf(recurrence.until);
  for (let m = minutesOf(recurrence.from); m <= until; m += recurrence.everyHours * 60) times.push(timeOf(m));
  return times;
}

// ---- Plans, runs, the file ----

/** What the form sends (`schedule.save`); `id` missing = a new plan. */
export const scheduleInputSchema = z.object({
  id: scheduleIdSchema.optional(),
  name: z.string().trim().min(1).max(LIMITS.scheduleNameChars),
  /** Exact string of the folder (never normalized, like `Entry.cwd`). */
  cwd: z.string().min(1).max(LIMITS.pathChars),
  profileId: profileIdSchema,
  prompt: z.string().min(1).max(LIMITS.schedulePromptChars).refine((text) => text.trim() !== '', { error: 'empty prompt' }),
  /** null = the profile's default model. */
  model: modelNameSchema.nullable().default(null),
  /** null = the profile's default mode; the form preselects `auto` (WP-160 §4.2). */
  permissionMode: permissionModeSchema.nullable().default(null),
  /** null = in the folder; set = every run in a new worktree from `baseRef` (missing = current branch). */
  worktree: z.object({ baseRef: gitRefNameSchema.optional() }).nullable().default(null),
  recurrence: scheduleRecurrenceSchema,
  paused: z.boolean().default(false),
});
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

export const schedulePausedBySchema = z.enum(['user', 'stop']);
export type SchedulePausedBy = z.infer<typeof schedulePausedBySchema>;

export const scheduleSchema = scheduleInputSchema.omit({ id: true }).extend({
  id: scheduleIdSchema,
  /** Why it is paused (`paused` true): by the user or by the emergency stop (WP-160 §4.12). */
  pausedBy: schedulePausedBySchema.nullable().default(null),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  /** The next due time; null while paused. */
  nextDueAt: isoDateTimeSchema.nullable().default(null),
  /** A start moved to the end of a known limit (§4.4 step 4). */
  deferred: z.object({ dueAt: isoDateTimeSchema, until: isoDateTimeSchema }).nullable().default(null),
  /** History entries skipped/missed/failed after this count as problems (sidebar, list). */
  problemsSeenAt: isoDateTimeSchema.nullable().default(null),
});
export type Schedule = z.infer<typeof scheduleSchema>;

/**
 * The outcome of one due time. `queued`: written before the start (write-ahead, §5.2) – resolved at
 * the next server start if it is still there. New values need a fallback in older webs (R0-16).
 */
export const SCHEDULE_RUN_OUTCOMES = ['queued', 'started', 'manual', 'deferred', 'skipped', 'missed', 'failed'] as const;
export const scheduleRunOutcomeSchema = z.enum(SCHEDULE_RUN_OUTCOMES);
export type ScheduleRunOutcome = z.infer<typeof scheduleRunOutcomeSchema>;

/** Why a due time was skipped or deferred. */
export const SCHEDULE_SKIP_REASONS = ['previous_working', 'previous_waiting', 'limit'] as const;
export const scheduleSkipReasonSchema = z.enum(SCHEDULE_SKIP_REASONS);
export type ScheduleSkipReason = z.infer<typeof scheduleSkipReasonSchema>;

export const scheduleRunSchema = z.object({
  id: scheduleRunIdSchema,
  /** The due time (for `manual`: when the user started it). */
  dueAt: isoDateTimeSchema,
  /** When this entry was written. */
  at: isoDateTimeSchema,
  outcome: scheduleRunOutcomeSchema,
  reason: scheduleSkipReasonSchema.nullable().default(null),
  /** `previous_*`: since when the previous run blocks (its last activity or start). */
  since: isoDateTimeSchema.nullable().default(null),
  /** `missed`: the due times of one gap (`count` may be capped, `capped`). */
  missed: z
    .object({
      count: z.number().int().min(1),
      capped: z.boolean().default(false),
      from: isoDateTimeSchema,
      until: isoDateTimeSchema,
    })
    .nullable()
    .default(null),
  /** `limit`: the end of the known limit. */
  limitUntil: isoDateTimeSchema.nullable().default(null),
  /** The session of `started`/`manual` (and of a `failed` start that created one). */
  entryId: entryIdSchema.nullable().default(null),
  error: errorPayloadSchema.nullable().default(null),
});
export type ScheduleRun = z.infer<typeof scheduleRunSchema>;

/** Is this history entry a problem (sidebar marker, list)? */
export function isScheduleProblem(run: Pick<ScheduleRun, 'outcome'>): boolean {
  return run.outcome === 'skipped' || run.outcome === 'missed' || run.outcome === 'failed';
}

/** `schedules.json` (home): the plans and their recent history. */
export const SCHEDULES_FILE = 'schedules.json';
export const schedulesFileSchema = z.object({
  schemaVersion: z.literal(1),
  schedules: z.array(scheduleSchema).max(LIMITS.schedulesMax).default([]),
  runs: z.record(scheduleIdSchema, z.array(scheduleRunSchema).max(LIMITS.scheduleRunsMax)).default({}),
});
export type SchedulesFile = z.infer<typeof schedulesFileSchema>;

/** A plan in `HostState.schedules`: without the prompt (up to 20 000 chars; `schedule.get` has it). */
export const scheduleSummarySchema = scheduleSchema.omit({ prompt: true }).extend({
  promptPreview: z.string().max(LIMITS.schedulePromptPreviewChars),
  lastRun: scheduleRunSchema.nullable().default(null),
  /** Problems (skipped/missed/failed) after `problemsSeenAt`. */
  problems: z.number().int().nonnegative().default(0),
});
export type ScheduleSummary = z.infer<typeof scheduleSummarySchema>;

/** The prompt's start for the list (never half a surrogate pair at the cut). */
function previewOf(prompt: string): string {
  const cut = prompt.slice(0, LIMITS.schedulePromptPreviewChars);
  const last = cut.charCodeAt(cut.length - 1);
  return cut.length < prompt.length && last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

/** The plan as in `HostState.schedules`; `runs` oldest first (the newest is `lastRun`). */
export function scheduleSummaryOf(schedule: Schedule, runs: readonly ScheduleRun[]): ScheduleSummary {
  const { prompt, ...rest } = schedule;
  const seen = schedule.problemsSeenAt === null ? null : Date.parse(schedule.problemsSeenAt);
  const problems = runs.filter((run) => isScheduleProblem(run) && (seen === null || Date.parse(run.at) > seen)).length;
  return {
    ...rest,
    promptPreview: previewOf(prompt),
    lastRun: runs.at(-1) ?? null,
    problems,
  };
}

/** `Entry.scheduledRun`: this session is a run of a plan. */
export const scheduledRunSchema = z.object({
  scheduleId: scheduleIdSchema,
  runId: scheduleRunIdSchema,
  dueAt: isoDateTimeSchema,
  /** Automatic "continue after the limit" sent for this run (at most 3, WP-160 §4.7). */
  autoContinues: z.number().int().min(0).max(3).default(0),
  /** An own prompt of the user ended the automatic continue for this run for good. */
  autoContinueEnded: z.boolean().default(false),
});
export type ScheduledRun = z.infer<typeof scheduledRunSchema>;

/** `SessionSummary.scheduledRun`: the badge "Scheduled · 09:00". */
export const scheduledRunSummarySchema = scheduledRunSchema.pick({ scheduleId: true, dueAt: true });
export type ScheduledRunSummary = z.infer<typeof scheduledRunSummarySchema>;

// ---- Time in a zone (Intl; no runtime zone) ----

/** A wall-clock time in some zone; `month` 1–12, `weekday` ISO. */
export interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: Weekday;
}

const WEEKDAYS: Readonly<Record<string, Weekday>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Is `timeZone` an IANA zone this runtime knows? */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The wall-clock time of `date` in `timeZone` (seconds dropped). */
export function wallTimeOf(date: Date, timeZone: string): WallTime {
  const parts = formatterFor(timeZone).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: WEEKDAYS[get('weekday')] ?? 1,
  };
}

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

/** Offset of `timeZone` at the instant `ms` (wall time read as UTC minus the instant), minutes. */
function offsetMinutesAt(ms: number, timeZone: string): number {
  const wall = wallTimeOf(new Date(ms), timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  return Math.round((asUtc - Math.floor(ms / MS_PER_MINUTE) * MS_PER_MINUTE) / MS_PER_MINUTE);
}

/**
 * The instant of a wall time in `timeZone`. Exists twice → the first instant; does not exist (DST
 * gap) → shifted by the gap like a clock (the offset before the change).
 */
export function instantOfWallTime(
  wall: Pick<WallTime, 'year' | 'month' | 'day' | 'hour' | 'minute'>,
  timeZone: string,
): Date {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const before = offsetMinutesAt(asUtc - MS_PER_DAY, timeZone);
  const after = offsetMinutesAt(asUtc + MS_PER_DAY, timeZone);
  const valid: number[] = [];
  for (const offset of new Set([before, after])) {
    const candidate = asUtc - offset * MS_PER_MINUTE;
    const back = wallTimeOf(new Date(candidate), timeZone);
    if (
      back.year === wall.year &&
      back.month === wall.month &&
      back.day === wall.day &&
      back.hour === wall.hour &&
      back.minute === wall.minute
    ) {
      valid.push(candidate);
    }
  }
  if (valid.length > 0) return new Date(Math.min(...valid));
  return new Date(asUtc - before * MS_PER_MINUTE);
}

/** The calendar day `offset` days after the given one (proleptic Gregorian, via UTC). */
function addDays(day: { year: number; month: number; day: number }, offset: number) {
  const date = new Date(Date.UTC(day.year, day.month - 1, day.day + offset));
  const weekday = ((date.getUTCDay() + 6) % 7) + 1;
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday };
}

/** Days searched ahead: one week plus slack for DST shifts. */
const SEARCH_DAYS = 9;

/** The first due time strictly after `after` (null only for an invalid recurrence). */
export function nextOccurrence(recurrence: ScheduleRecurrence, after: Date, timeZone: string): Date | null {
  const start = wallTimeOf(after, timeZone);
  const times = timesOfDay(recurrence).map(minutesOf);
  for (let offset = -1; offset <= SEARCH_DAYS; offset++) {
    const day = addDays(start, offset);
    if (!recurrence.days.includes(day.weekday)) continue;
    let best: number | null = null;
    for (const minutes of times) {
      const instant = instantOfWallTime(
        { year: day.year, month: day.month, day: day.day, hour: Math.floor(minutes / 60), minute: minutes % 60 },
        timeZone,
      ).getTime();
      if (instant > after.getTime() && (best === null || instant < best)) best = instant;
    }
    if (best !== null) return new Date(best);
  }
  return null;
}

/**
 * The due times in `(after, until]`, at most `max` (then `capped`). Used for missed gaps and the
 * preview of the form.
 */
export function occurrencesBetween(
  recurrence: ScheduleRecurrence,
  after: Date,
  until: Date,
  timeZone: string,
  max: number,
): { times: Date[]; capped: boolean } {
  const times: Date[] = [];
  let cursor = after;
  for (;;) {
    const next = nextOccurrence(recurrence, cursor, timeZone);
    if (next === null || next.getTime() > until.getTime()) return { times, capped: false };
    if (times.length >= max) return { times, capped: true };
    times.push(next);
    cursor = next;
  }
}

// ---- Worktree branch of a run ----

const SLUG_MAX = 40;
const UMLAUTS: Readonly<Record<string, string>> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** `scheduled/<name-slug>-<YYYYMMDD>-<HHMM>` in the computer's zone; `suffix` > 1 appends `-<n>`. */
export function scheduleBranchName(name: string, due: Date, timeZone: string, suffix = 1): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[äöüß]/g, (ch) => UMLAUTS[ch] ?? ch)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, SLUG_MAX)
      .replace(/-+$/g, '') || 'plan';
  const wall = wallTimeOf(due, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${String(wall.year)}${pad(wall.month)}${pad(wall.day)}-${pad(wall.hour)}${pad(wall.minute)}`;
  const branch = `scheduled/${slug}-${stamp}${suffix > 1 ? `-${String(suffix)}` : ''}`;
  return isValidGitRefName(branch) ? branch : `scheduled/plan-${stamp}`;
}
