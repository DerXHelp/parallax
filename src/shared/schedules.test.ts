import { describe, expect, it } from 'vitest';
import { LIMITS, STANDARD_PROFILE_ID, isValidGitRefName } from './common';
import {
  sampleId,
  sampleIntervalSchedule,
  sampleSchedule,
  sampleScheduleRun,
  sampleScheduleSummary,
  sampleTime,
} from './samples';
import {
  calendarDateSchema,
  dueTimesBetween,
  fallbackRecurrence,
  instantOfWallTime,
  intervalRecurrenceSchema,
  isScheduleDone,
  nextDueOf,
  onceDueAt,
  scheduledRunSchema,
  scheduledRunSummarySchema,
  scheduleRunSchema,
  validateOnce,
  isScheduleProblem,
  isValidTimeZone,
  minutesOf,
  nextOccurrence,
  occurrencesBetween,
  scheduleBranchName,
  scheduleInputSchema,
  scheduleRecurrenceSchema,
  SCHEDULE_RUN_OUTCOMES,
  scheduleSchema,
  schedulesFileSchema,
  scheduleSummaryOf,
  scheduleSummarySchema,
  timesFarEnoughApart,
  timesOfDay,
  wallTimeOf,
  weeklyRecurrenceSchema,
  type ScheduleRecurrence,
} from './schedules';

const BERLIN = 'Europe/Berlin';
const SAMPLE_PLAN = sampleSchedule().id;
const SAMPLE_RUN = sampleScheduleRun().id;
const NEW_YORK = 'America/New_York';
const UTC = 'UTC';

const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];

function weekly(times: string[], days: number[] = EVERY_DAY): ScheduleRecurrence {
  return { kind: 'weekly', days, times };
}

function interval(everyHours: number, from: string, until: string, days: number[] = WEEKDAYS): ScheduleRecurrence {
  return { kind: 'interval', everyHours, from, until, days };
}

/** `nextOccurrence` with ISO strings in and out. */
function next(recurrence: ScheduleRecurrence, after: string, timeZone: string): string | null {
  return nextOccurrence(recurrence, new Date(after), timeZone)?.toISOString() ?? null;
}

/** `occurrencesBetween` with ISO strings in and out. */
function between(
  recurrence: ScheduleRecurrence,
  after: string,
  until: string,
  timeZone: string,
  max = 100,
): { times: string[]; capped: boolean } {
  const result = occurrencesBetween(recurrence, new Date(after), new Date(until), timeZone, max);
  return { times: result.times.map((time) => time.toISOString()), capped: result.capped };
}

function instant(
  wall: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): string {
  return instantOfWallTime(wall, timeZone).toISOString();
}

/** A valid form input (`schedule.save`) without the defaulted fields. */
function input(p: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'Nightly check',
    cwd: 'D:\\work\\sample',
    profileId: STANDARD_PROFILE_ID,
    prompt: 'Check the dependencies.',
    recurrence: weekly(['09:00'], WEEKDAYS),
    ...p,
  };
}

describe('recurrence schemas', () => {
  it('accepts a weekly plan with up to four times', () => {
    expect(weeklyRecurrenceSchema.safeParse(weekly(['09:00'], WEEKDAYS)).success).toBe(true);
    expect(weeklyRecurrenceSchema.safeParse(weekly(['00:00', '06:00', '12:00', '18:00'])).success).toBe(true);
    // Times need not be sorted; `timesOfDay` sorts them.
    expect(weeklyRecurrenceSchema.safeParse(weekly(['18:00', '09:00'])).success).toBe(true);
  });

  it.each([
    ['no day', []],
    ['a duplicate day', [1, 1]],
    ['unsorted days', [3, 1]],
    ['day 0', [0, 1]],
    ['day 8', [7, 8]],
    ['a fractional day', [1.5]],
    ['more than seven days', [1, 2, 3, 4, 5, 6, 7, 7]],
  ])('rejects weekdays with %s', (_label, days) => {
    expect(weeklyRecurrenceSchema.safeParse(weekly(['09:00'], days)).success).toBe(false);
    expect(intervalRecurrenceSchema.safeParse(interval(2, '08:00', '18:00', days)).success).toBe(false);
  });

  it('accepts all seven days and a single day', () => {
    expect(weeklyRecurrenceSchema.safeParse(weekly(['09:00'], EVERY_DAY)).success).toBe(true);
    expect(weeklyRecurrenceSchema.safeParse(weekly(['09:00'], [7])).success).toBe(true);
  });

  it.each([
    ['no time', []],
    ['five times', ['00:00', '05:00', '10:00', '15:00', '20:00']],
    ['a duplicate time', ['09:00', '09:00']],
    ['a time 24:00', ['24:00']],
    ['a time without leading zero', ['9:00']],
    ['a time with seconds', ['09:00:00']],
    ['minute 60', ['09:60']],
    ['two times 59 minutes apart', ['09:00', '09:59']],
    ['two times 40 minutes apart across midnight', ['23:30', '00:10']],
  ])('rejects a weekly plan with %s', (_label, times) => {
    expect(weeklyRecurrenceSchema.safeParse(weekly(times)).success).toBe(false);
  });

  it('accepts times exactly 60 minutes apart, also across midnight', () => {
    expect(weeklyRecurrenceSchema.safeParse(weekly(['09:00', '10:00'])).success).toBe(true);
    expect(weeklyRecurrenceSchema.safeParse(weekly(['23:00', '00:00'])).success).toBe(true);
    expect(LIMITS.scheduleTimesMax).toBe(4);
  });

  it('accepts an interval of 1 to 12 hours with from before until', () => {
    expect(intervalRecurrenceSchema.safeParse(interval(1, '08:00', '18:00')).success).toBe(true);
    expect(intervalRecurrenceSchema.safeParse(interval(12, '00:00', '23:59')).success).toBe(true);
    expect(intervalRecurrenceSchema.safeParse(interval(2, '08:00', '08:01')).success).toBe(true);
  });

  it.each([
    ['every 0 hours', interval(0, '08:00', '18:00')],
    ['every 13 hours', interval(13, '08:00', '18:00')],
    ['every 1.5 hours', interval(1.5, '08:00', '18:00')],
    ['from equal to until', interval(2, '08:00', '08:00')],
    ['from after until (across midnight)', interval(2, '22:00', '02:00')],
    ['an invalid from', interval(2, '8:00', '18:00')],
  ])('rejects an interval %s', (_label, recurrence) => {
    expect(intervalRecurrenceSchema.safeParse(recurrence).success).toBe(false);
  });

  it('discriminates by kind', () => {
    expect(scheduleRecurrenceSchema.parse(weekly(['09:00'], WEEKDAYS)).kind).toBe('weekly');
    expect(scheduleRecurrenceSchema.parse(interval(2, '08:00', '18:00')).kind).toBe('interval');
    expect(scheduleRecurrenceSchema.safeParse({ kind: 'monthly', days: [1], times: ['09:00'] }).success).toBe(false);
    // The interval refinement holds inside the union too.
    expect(scheduleRecurrenceSchema.safeParse(interval(2, '18:00', '08:00')).success).toBe(false);
    expect(scheduleRecurrenceSchema.safeParse(weekly(['23:30', '00:10'])).success).toBe(false);
  });
});

describe('timesFarEnoughApart / minutesOf / timesOfDay', () => {
  it('computes minutes since midnight', () => {
    expect(minutesOf('00:00')).toBe(0);
    expect(minutesOf('09:30')).toBe(570);
    expect(minutesOf('23:59')).toBe(1439);
  });

  it.each([
    [[], true],
    [['09:00'], true],
    [['09:00', '10:00'], true],
    [['10:00', '09:00'], true],
    [['09:00', '09:59'], false],
    [['10:00', '09:30'], false],
    [['23:00', '00:00'], true],
    [['23:30', '00:10'], false],
    [['00:00', '23:01'], false],
    [['00:00', '06:00', '12:00', '18:00'], true],
    [['00:00', '06:00', '06:30'], false],
    [['09:00', '09:00'], false],
  ])('%j → %s', (times, expected) => {
    expect(timesFarEnoughApart(times)).toBe(expected);
  });

  it('lists the times of a weekly plan ascending', () => {
    expect(timesOfDay(weekly(['18:00', '06:00', '12:00']))).toEqual(['06:00', '12:00', '18:00']);
  });

  it('lists the times of an interval including until', () => {
    expect(timesOfDay(interval(2, '08:00', '18:00'))).toEqual(['08:00', '10:00', '12:00', '14:00', '16:00', '18:00']);
    expect(timesOfDay(interval(2, '08:00', '17:00'))).toEqual(['08:00', '10:00', '12:00', '14:00', '16:00']);
    expect(timesOfDay(interval(3, '07:30', '13:30'))).toEqual(['07:30', '10:30', '13:30']);
    expect(timesOfDay(interval(12, '00:00', '23:59'))).toEqual(['00:00', '12:00']);
    expect(timesOfDay(interval(12, '08:00', '18:00'))).toEqual(['08:00']);
  });
});

describe('scheduleInputSchema', () => {
  it('fills the defaults', () => {
    const parsed = scheduleInputSchema.parse(input());
    expect(parsed).toMatchObject({ model: null, permissionMode: null, worktree: null, paused: false });
    expect(parsed.id).toBeUndefined();
  });

  it('keeps given values', () => {
    const parsed = scheduleInputSchema.parse(
      input({
        id: sampleId('sc', 3),
        model: 'haiku',
        permissionMode: 'auto',
        worktree: { baseRef: 'main' },
        paused: true,
      }),
    );
    expect(parsed).toMatchObject({
      id: sampleId('sc', 3),
      model: 'haiku',
      permissionMode: 'auto',
      worktree: { baseRef: 'main' },
      paused: true,
    });
    expect(scheduleInputSchema.parse(input({ worktree: {} })).worktree).toEqual({});
  });

  it('trims the name and checks its length after trimming', () => {
    expect(scheduleInputSchema.parse(input({ name: '  Nightly  ' })).name).toBe('Nightly');
    const longest = 'n'.repeat(LIMITS.scheduleNameChars);
    expect(scheduleInputSchema.parse(input({ name: `  ${longest}  ` })).name).toBe(longest);
    expect(scheduleInputSchema.safeParse(input({ name: `${longest}x` })).success).toBe(false);
    expect(scheduleInputSchema.safeParse(input({ name: '' })).success).toBe(false);
    expect(scheduleInputSchema.safeParse(input({ name: ' \t ' })).success).toBe(false);
    expect(LIMITS.scheduleNameChars).toBe(80);
  });

  it('checks the prompt', () => {
    expect(scheduleInputSchema.safeParse(input({ prompt: '' })).success).toBe(false);
    expect(scheduleInputSchema.safeParse(input({ prompt: '  \n\t ' })).success).toBe(false);
    expect(scheduleInputSchema.parse(input({ prompt: '  go  ' })).prompt).toBe('  go  ');
    const longest = 'p'.repeat(LIMITS.schedulePromptChars);
    expect(scheduleInputSchema.safeParse(input({ prompt: longest })).success).toBe(true);
    expect(scheduleInputSchema.safeParse(input({ prompt: `${longest}p` })).success).toBe(false);
  });

  it.each([
    ['an empty folder', { cwd: '' }],
    ['an unknown profile id', { profileId: 'pf_nope' }],
    ['a model that looks like a flag', { model: '-x' }],
    ['an unknown permission mode', { permissionMode: 'everything' }],
    ['an invalid base ref', { worktree: { baseRef: 'a..b' } }],
    ['an invalid recurrence', { recurrence: weekly(['23:30', '00:10']) }],
    ['an invalid id', { id: 'sc_1' }],
  ])('rejects %s', (_label, patch) => {
    expect(scheduleInputSchema.safeParse(input(patch)).success).toBe(false);
  });
});

describe('schedule, run and file schemas', () => {
  it('accepts the samples', () => {
    expect(scheduleSchema.parse(sampleSchedule())).toEqual(sampleSchedule());
    expect(scheduleSchema.parse(sampleIntervalSchedule())).toEqual(sampleIntervalSchedule());
    expect(scheduleSummarySchema.parse(sampleScheduleSummary())).toEqual(sampleScheduleSummary());
  });

  it('fills the defaults of a schedule', () => {
    const stored: Record<string, unknown> = { ...sampleSchedule() };
    delete stored.pausedBy;
    delete stored.nextDueAt;
    delete stored.deferred;
    delete stored.problemsSeenAt;
    expect(scheduleSchema.parse(stored)).toMatchObject({
      pausedBy: null,
      nextDueAt: null,
      deferred: null,
      problemsSeenAt: null,
    });
  });

  it('defaults an empty file', () => {
    expect(schedulesFileSchema.parse({ schemaVersion: 1 })).toEqual({ schemaVersion: 1, schedules: [], runs: {} });
    expect(schedulesFileSchema.safeParse({ schemaVersion: 2 }).success).toBe(false);
  });

  it('limits the plans per file', () => {
    const plans = (n: number) => Array.from({ length: n }, (_, i) => sampleSchedule({ id: sampleId('sc', i + 1) }));
    expect(schedulesFileSchema.safeParse({ schemaVersion: 1, schedules: plans(LIMITS.schedulesMax) }).success).toBe(true);
    expect(schedulesFileSchema.safeParse({ schemaVersion: 1, schedules: plans(LIMITS.schedulesMax + 1) }).success).toBe(
      false,
    );
    expect(LIMITS.schedulesMax).toBe(50);
  });

  it('limits the history per plan and keys it by plan id', () => {
    const runs = (n: number) => Array.from({ length: n }, (_, i) => sampleScheduleRun({ id: sampleId('sr', i + 1) }));
    const file = (records: Record<string, unknown>) => ({ schemaVersion: 1, runs: records });
    expect(schedulesFileSchema.safeParse(file({ [sampleId('sc')]: runs(LIMITS.scheduleRunsMax) })).success).toBe(true);
    expect(schedulesFileSchema.safeParse(file({ [sampleId('sc')]: runs(LIMITS.scheduleRunsMax + 1) })).success).toBe(
      false,
    );
    expect(schedulesFileSchema.safeParse(file({ plan: runs(1) })).success).toBe(false);
    expect(LIMITS.scheduleRunsMax).toBe(50);
  });

  it('marks skipped, missed and failed runs as problems', () => {
    const problems = SCHEDULE_RUN_OUTCOMES.filter((outcome) => isScheduleProblem({ outcome }));
    expect(problems).toEqual(['skipped', 'missed', 'failed']);
  });
});

describe('scheduleSummaryOf', () => {
  const runsOfEveryOutcome = SCHEDULE_RUN_OUTCOMES.map((outcome, i) =>
    sampleScheduleRun({ id: sampleId('sr', i + 1), outcome, at: sampleTime(i * 3600), dueAt: sampleTime(i * 3600) }),
  );

  it('drops the prompt and keeps a preview', () => {
    const summary = scheduleSummaryOf(sampleSchedule(), []);
    expect('prompt' in summary).toBe(false);
    expect(summary.promptPreview).toBe(sampleSchedule().prompt);
    expect(summary).toMatchObject({ id: sampleSchedule().id, name: sampleSchedule().name, lastRun: null, problems: 0 });
    expect(scheduleSummarySchema.parse(summary)).toEqual(summary);
  });

  it('cuts a long prompt to the preview length', () => {
    const prompt = `${'a'.repeat(LIMITS.schedulePromptPreviewChars)}${'b'.repeat(50)}`;
    const summary = scheduleSummaryOf(sampleSchedule({ prompt }), []);
    expect(summary.promptPreview).toBe('a'.repeat(LIMITS.schedulePromptPreviewChars));
    expect(scheduleSummarySchema.safeParse(summary).success).toBe(true);
  });

  it('never cuts a surrogate pair in half', () => {
    const prompt = `${'a'.repeat(LIMITS.schedulePromptPreviewChars - 1)}😀 rest`;
    const summary = scheduleSummaryOf(sampleSchedule({ prompt }), []);
    expect(summary.promptPreview).toBe('a'.repeat(LIMITS.schedulePromptPreviewChars - 1));
  });

  it('takes the newest (last) run as lastRun', () => {
    const summary = scheduleSummaryOf(sampleSchedule(), runsOfEveryOutcome);
    expect(summary.lastRun).toEqual(runsOfEveryOutcome.at(-1));
  });

  it('counts all problems when none were seen', () => {
    expect(scheduleSummaryOf(sampleSchedule(), runsOfEveryOutcome).problems).toBe(3);
  });

  it('counts only problems written after problemsSeenAt', () => {
    // Outcomes in order: queued 0 h, started 1 h, manual 2 h, deferred 3 h, skipped 4 h, missed 5 h, failed 6 h.
    const after = (seconds: number) =>
      scheduleSummaryOf(sampleSchedule({ problemsSeenAt: sampleTime(seconds) }), runsOfEveryOutcome).problems;
    expect(after(-1)).toBe(3);
    expect(after(4 * 3600 - 1)).toBe(3);
    expect(after(4 * 3600)).toBe(2);
    expect(after(5 * 3600 + 1)).toBe(1);
    expect(after(6 * 3600)).toBe(0);
  });
});

describe('time in a zone', () => {
  it('knows valid IANA zones', () => {
    expect(isValidTimeZone(BERLIN)).toBe(true);
    expect(isValidTimeZone(NEW_YORK)).toBe(true);
    expect(isValidTimeZone(UTC)).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('Not a zone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('reads the wall time in a zone', () => {
    const date = new Date('2026-12-10T12:34:56.789Z');
    expect(wallTimeOf(date, UTC)).toEqual({ year: 2026, month: 12, day: 10, hour: 12, minute: 34, weekday: 4 });
    expect(wallTimeOf(date, BERLIN)).toEqual({ year: 2026, month: 12, day: 10, hour: 13, minute: 34, weekday: 4 });
    expect(wallTimeOf(date, NEW_YORK)).toEqual({ year: 2026, month: 12, day: 10, hour: 7, minute: 34, weekday: 4 });
    expect(wallTimeOf(new Date('2026-07-01T12:00:00Z'), BERLIN)).toMatchObject({ hour: 14 });
    expect(wallTimeOf(new Date('2026-07-01T12:00:00Z'), NEW_YORK)).toMatchObject({ hour: 8 });
  });

  it('reads midnight as hour 0 across day, month and year boundaries', () => {
    expect(wallTimeOf(new Date('2026-12-10T23:30:00Z'), BERLIN)).toEqual({
      year: 2026,
      month: 12,
      day: 11,
      hour: 0,
      minute: 30,
      weekday: 5,
    });
    expect(wallTimeOf(new Date('2026-12-31T23:00:00Z'), BERLIN)).toEqual({
      year: 2027,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      weekday: 5,
    });
    expect(wallTimeOf(new Date('2027-01-01T03:00:00Z'), NEW_YORK)).toEqual({
      year: 2026,
      month: 12,
      day: 31,
      hour: 22,
      minute: 0,
      weekday: 4,
    });
    expect(wallTimeOf(new Date('2026-12-13T12:00:00Z'), UTC).weekday).toBe(7);
  });

  it('finds the instant of an ordinary wall time', () => {
    expect(instant({ year: 2026, month: 12, day: 10, hour: 9, minute: 0 }, BERLIN)).toBe('2026-12-10T08:00:00.000Z');
    expect(instant({ year: 2026, month: 7, day: 1, hour: 9, minute: 0 }, BERLIN)).toBe('2026-07-01T07:00:00.000Z');
    expect(instant({ year: 2026, month: 12, day: 10, hour: 9, minute: 0 }, NEW_YORK)).toBe('2026-12-10T14:00:00.000Z');
    expect(instant({ year: 2026, month: 7, day: 1, hour: 9, minute: 0 }, NEW_YORK)).toBe('2026-07-01T13:00:00.000Z');
    expect(instant({ year: 2026, month: 12, day: 10, hour: 9, minute: 0 }, UTC)).toBe('2026-12-10T09:00:00.000Z');
    expect(instant({ year: 2027, month: 1, day: 1, hour: 0, minute: 0 }, BERLIN)).toBe('2026-12-31T23:00:00.000Z');
  });

  it('shifts a wall time in the spring gap like a clock', () => {
    // Berlin 2026-03-29: 02:00 CET → 03:00 CEST at 01:00Z.
    expect(instant({ year: 2026, month: 3, day: 29, hour: 1, minute: 59 }, BERLIN)).toBe('2026-03-29T00:59:00.000Z');
    expect(instant({ year: 2026, month: 3, day: 29, hour: 2, minute: 0 }, BERLIN)).toBe('2026-03-29T01:00:00.000Z');
    expect(instant({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, BERLIN)).toBe('2026-03-29T01:30:00.000Z');
    expect(instant({ year: 2026, month: 3, day: 29, hour: 3, minute: 0 }, BERLIN)).toBe('2026-03-29T01:00:00.000Z');
    expect(instant({ year: 2026, month: 3, day: 29, hour: 3, minute: 30 }, BERLIN)).toBe('2026-03-29T01:30:00.000Z');
    // New York 2026-03-08: 02:00 EST → 03:00 EDT at 07:00Z.
    expect(instant({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, NEW_YORK)).toBe('2026-03-08T07:30:00.000Z');
  });

  it('takes the first instant of a doubled autumn wall time', () => {
    // Berlin 2026-10-25: 03:00 CEST → 02:00 CET at 01:00Z.
    expect(instant({ year: 2026, month: 10, day: 25, hour: 1, minute: 30 }, BERLIN)).toBe('2026-10-24T23:30:00.000Z');
    expect(instant({ year: 2026, month: 10, day: 25, hour: 2, minute: 0 }, BERLIN)).toBe('2026-10-25T00:00:00.000Z');
    expect(instant({ year: 2026, month: 10, day: 25, hour: 2, minute: 30 }, BERLIN)).toBe('2026-10-25T00:30:00.000Z');
    expect(instant({ year: 2026, month: 10, day: 25, hour: 3, minute: 0 }, BERLIN)).toBe('2026-10-25T02:00:00.000Z');
    // New York 2026-11-01: 02:00 EDT → 01:00 EST at 06:00Z.
    expect(instant({ year: 2026, month: 11, day: 1, hour: 1, minute: 30 }, NEW_YORK)).toBe('2026-11-01T05:30:00.000Z');
  });

  it.each([BERLIN, NEW_YORK, UTC])('round-trips wall time and instant in %s', (timeZone) => {
    const instants = [
      '2026-01-01T00:00:00.000Z',
      '2026-03-28T23:15:00.000Z',
      '2026-06-15T10:45:00.000Z',
      '2026-12-31T23:59:00.000Z',
    ];
    for (const iso of instants) {
      expect(instantOfWallTime(wallTimeOf(new Date(iso), timeZone), timeZone).toISOString()).toBe(iso);
    }
  });
});

describe('nextOccurrence: weekly', () => {
  const weekdays9 = weekly(['09:00'], WEEKDAYS);

  it('finds a later time on the same day', () => {
    // 2026-12-10 is a Thursday.
    expect(next(weekdays9, '2026-12-10T07:00:00.000Z', BERLIN)).toBe('2026-12-10T08:00:00.000Z');
    expect(next(weekdays9, '2026-12-10T07:59:59.999Z', BERLIN)).toBe('2026-12-10T08:00:00.000Z');
    expect(next(weekly(['09:00', '17:00']), '2026-12-10T10:00:00.000Z', BERLIN)).toBe('2026-12-10T16:00:00.000Z');
  });

  it('is strictly after the given instant', () => {
    expect(next(weekdays9, '2026-12-10T08:00:00.000Z', BERLIN)).toBe('2026-12-11T08:00:00.000Z');
    expect(next(weekdays9, '2026-12-10T09:00:00.000Z', UTC)).toBe('2026-12-11T09:00:00.000Z');
  });

  it('skips to the next allowed weekday', () => {
    // Friday after 09:00 → Monday.
    expect(next(weekdays9, '2026-12-11T09:00:00.000Z', BERLIN)).toBe('2026-12-14T08:00:00.000Z');
    // Saturday → Monday.
    expect(next(weekdays9, '2026-12-12T00:00:00.000Z', UTC)).toBe('2026-12-14T09:00:00.000Z');
    // Once a week: Wednesday right on the time → the next Wednesday.
    expect(next(weekly(['09:00'], [3]), '2026-12-09T08:00:00.000Z', BERLIN)).toBe('2026-12-16T08:00:00.000Z');
  });

  it('uses the weekday of the zone, not of UTC', () => {
    // Friday 00:30 in Berlin is still Thursday in UTC.
    expect(next(weekly(['00:30'], [5]), '2026-12-10T22:00:00.000Z', BERLIN)).toBe('2026-12-10T23:30:00.000Z');
    // Thursday 22:00 in New York is already Friday in UTC.
    expect(next(weekly(['22:00'], [4]), '2026-12-10T12:00:00.000Z', NEW_YORK)).toBe('2026-12-11T03:00:00.000Z');
    // The same plan in UTC: Thursday 22:00 UTC.
    expect(next(weekly(['22:00'], [4]), '2026-12-10T12:00:00.000Z', UTC)).toBe('2026-12-10T22:00:00.000Z');
  });

  it('crosses month and year boundaries', () => {
    expect(next(weekly(['09:00']), '2026-11-30T09:00:00.000Z', BERLIN)).toBe('2026-12-01T08:00:00.000Z');
    expect(next(weekly(['09:00']), '2026-12-31T08:00:00.000Z', BERLIN)).toBe('2027-01-01T08:00:00.000Z');
    // Thursday 2026-12-31 → Monday 2027-01-04.
    expect(next(weekly(['09:00'], [1]), '2026-12-31T08:00:00.000Z', BERLIN)).toBe('2027-01-04T08:00:00.000Z');
    expect(next(weekly(['09:00']), '2026-12-31T20:00:00.000Z', NEW_YORK)).toBe('2027-01-01T14:00:00.000Z');
    expect(next(weekly(['00:00']), '2026-12-31T23:59:00.000Z', UTC)).toBe('2027-01-01T00:00:00.000Z');
  });

  it('shifts a time in the spring gap and runs it once', () => {
    const plan = weekly(['02:30']);
    expect(next(plan, '2026-03-28T12:00:00.000Z', BERLIN)).toBe('2026-03-29T01:30:00.000Z');
    expect(next(plan, '2026-03-29T01:30:00.000Z', BERLIN)).toBe('2026-03-30T00:30:00.000Z');
    expect(next(plan, '2026-03-07T12:00:00.000Z', NEW_YORK)).toBe('2026-03-08T07:30:00.000Z');
    expect(next(plan, '2026-03-08T07:30:00.000Z', NEW_YORK)).toBe('2026-03-09T06:30:00.000Z');
  });

  it('counts times that fall together on the spring day once', () => {
    // 02:30 shifts to 03:30 CEST, the same instant as 03:30.
    expect(between(weekly(['02:30', '03:30']), '2026-03-28T12:00:00.000Z', '2026-03-30T12:00:00.000Z', BERLIN)).toEqual({
      times: ['2026-03-29T01:30:00.000Z', '2026-03-30T00:30:00.000Z', '2026-03-30T01:30:00.000Z'],
      capped: false,
    });
  });

  it('runs a doubled autumn time only the first time', () => {
    const plan = weekly(['02:30']);
    expect(next(plan, '2026-10-24T12:00:00.000Z', BERLIN)).toBe('2026-10-25T00:30:00.000Z');
    expect(next(plan, '2026-10-25T00:30:00.000Z', BERLIN)).toBe('2026-10-26T01:30:00.000Z');
    // Between the two 02:30.
    expect(next(plan, '2026-10-25T00:45:00.000Z', BERLIN)).toBe('2026-10-26T01:30:00.000Z');
    expect(between(plan, '2026-10-24T12:00:00.000Z', '2026-10-26T12:00:00.000Z', BERLIN).times).toEqual([
      '2026-10-25T00:30:00.000Z',
      '2026-10-26T01:30:00.000Z',
    ]);
    const nyPlan = weekly(['01:30']);
    expect(next(nyPlan, '2026-10-31T12:00:00.000Z', NEW_YORK)).toBe('2026-11-01T05:30:00.000Z');
    expect(next(nyPlan, '2026-11-01T05:30:00.000Z', NEW_YORK)).toBe('2026-11-02T06:30:00.000Z');
  });
});

describe('nextOccurrence: interval', () => {
  const sample = sampleIntervalSchedule().recurrence;

  it('runs every two hours from 08:00 up to and including 18:00', () => {
    expect(sample).toEqual(interval(2, '08:00', '18:00', WEEKDAYS));
    // Thursday 2026-12-10, Berlin (UTC+1).
    expect(between(sample, '2026-12-09T23:00:00.000Z', '2026-12-10T23:00:00.000Z', BERLIN)).toEqual({
      times: [
        '2026-12-10T07:00:00.000Z',
        '2026-12-10T09:00:00.000Z',
        '2026-12-10T11:00:00.000Z',
        '2026-12-10T13:00:00.000Z',
        '2026-12-10T15:00:00.000Z',
        '2026-12-10T17:00:00.000Z',
      ],
      capped: false,
    });
  });

  it('finds the next time inside the window', () => {
    expect(next(sample, '2026-12-10T08:30:00.000Z', BERLIN)).toBe('2026-12-10T09:00:00.000Z');
    expect(next(sample, '2026-12-10T07:00:00.000Z', BERLIN)).toBe('2026-12-10T09:00:00.000Z');
    expect(next(sample, '2026-12-10T06:00:00.000Z', BERLIN)).toBe('2026-12-10T07:00:00.000Z');
  });

  it('continues with from on the next day after until', () => {
    expect(next(sample, '2026-12-10T17:00:00.000Z', BERLIN)).toBe('2026-12-11T07:00:00.000Z');
    // until 17:00 is not on the grid: the last run is 16:00.
    expect(next(interval(2, '08:00', '17:00'), '2026-12-10T15:00:00.000Z', BERLIN)).toBe('2026-12-11T07:00:00.000Z');
  });

  it('skips days that are not allowed', () => {
    // Friday after the last run → Monday 08:00.
    expect(next(sample, '2026-12-11T17:00:00.000Z', BERLIN)).toBe('2026-12-14T07:00:00.000Z');
    // Saturday → Monday.
    expect(next(sample, '2026-12-12T10:00:00.000Z', BERLIN)).toBe('2026-12-14T07:00:00.000Z');
    expect(next(sample, '2026-12-12T10:00:00.000Z', NEW_YORK)).toBe('2026-12-14T13:00:00.000Z');
    expect(next(sample, '2026-12-12T10:00:00.000Z', UTC)).toBe('2026-12-14T08:00:00.000Z');
  });

  it('crosses the year boundary', () => {
    expect(next(interval(12, '00:00', '23:59', EVERY_DAY), '2026-12-31T12:00:00.000Z', UTC)).toBe(
      '2027-01-01T00:00:00.000Z',
    );
    // Thursday 2026-12-31 18:00 New York → Friday 2027-01-01 08:00.
    expect(next(sample, '2026-12-31T23:00:00.000Z', NEW_YORK)).toBe('2027-01-01T13:00:00.000Z');
  });

  it('counts hours that fall together on the spring day once', () => {
    // Berlin 2026-03-29 (Sunday): 01:00 CET, 02:00 → 03:00 CEST, 03:00 CEST, 04:00 CEST.
    expect(
      between(interval(1, '01:00', '04:00', [7]), '2026-03-28T12:00:00.000Z', '2026-03-29T12:00:00.000Z', BERLIN).times,
    ).toEqual(['2026-03-29T00:00:00.000Z', '2026-03-29T01:00:00.000Z', '2026-03-29T02:00:00.000Z']);
  });

  it('runs the doubled autumn hour once', () => {
    // Berlin 2026-10-25 (Sunday): 01:00 CEST, 02:00 CEST (first), 03:00 CET, 04:00 CET.
    expect(
      between(interval(1, '01:00', '04:00', [7]), '2026-10-24T12:00:00.000Z', '2026-10-25T12:00:00.000Z', BERLIN).times,
    ).toEqual([
      '2026-10-24T23:00:00.000Z',
      '2026-10-25T00:00:00.000Z',
      '2026-10-25T02:00:00.000Z',
      '2026-10-25T03:00:00.000Z',
    ]);
  });
});

describe('occurrencesBetween', () => {
  const daily = weekly(['09:00']);

  it('lists the times in (after, until]', () => {
    const result = between(daily, '2026-12-01T09:00:00.000Z', '2026-12-04T09:00:00.000Z', UTC);
    expect(result).toEqual({
      times: ['2026-12-02T09:00:00.000Z', '2026-12-03T09:00:00.000Z', '2026-12-04T09:00:00.000Z'],
      capped: false,
    });
  });

  it('caps at max', () => {
    expect(between(daily, '2026-12-01T00:00:00.000Z', '2026-12-10T09:00:00.000Z', UTC, 3)).toEqual({
      times: ['2026-12-01T09:00:00.000Z', '2026-12-02T09:00:00.000Z', '2026-12-03T09:00:00.000Z'],
      capped: true,
    });
  });

  it('is not capped when the count equals max', () => {
    const result = between(daily, '2026-12-01T00:00:00.000Z', '2026-12-10T09:00:00.000Z', UTC, 10);
    expect(result.times).toHaveLength(10);
    expect(result.times.at(-1)).toBe('2026-12-10T09:00:00.000Z');
    expect(result.capped).toBe(false);
  });

  it('handles max 0 and empty ranges', () => {
    expect(between(daily, '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', UTC, 0)).toEqual({
      times: [],
      capped: true,
    });
    expect(between(daily, '2026-12-01T10:00:00.000Z', '2026-12-02T08:59:00.000Z', UTC, 0)).toEqual({
      times: [],
      capped: false,
    });
    expect(between(daily, '2026-12-10T00:00:00.000Z', '2026-12-01T00:00:00.000Z', UTC)).toEqual({
      times: [],
      capped: false,
    });
  });

  it('spans weeks over allowed days only', () => {
    // Mondays and Fridays in December 2026 (Berlin, UTC+1).
    const result = between(weekly(['09:00'], [1, 5]), '2026-11-30T23:00:00.000Z', '2026-12-31T23:00:00.000Z', BERLIN);
    expect(result.times).toEqual([
      '2026-12-04T08:00:00.000Z',
      '2026-12-07T08:00:00.000Z',
      '2026-12-11T08:00:00.000Z',
      '2026-12-14T08:00:00.000Z',
      '2026-12-18T08:00:00.000Z',
      '2026-12-21T08:00:00.000Z',
      '2026-12-25T08:00:00.000Z',
      '2026-12-28T08:00:00.000Z',
    ]);
  });
});

describe('scheduleBranchName', () => {
  const due = new Date('2026-12-10T08:00:00.000Z');

  it('builds scheduled/<slug>-<YYYYMMDD>-<HHMM> in the given zone', () => {
    expect(scheduleBranchName('Check dependencies', due, BERLIN)).toBe('scheduled/check-dependencies-20261210-0900');
    expect(scheduleBranchName('Check dependencies', due, UTC)).toBe('scheduled/check-dependencies-20261210-0800');
    expect(scheduleBranchName('Check dependencies', due, NEW_YORK)).toBe('scheduled/check-dependencies-20261210-0300');
  });

  it('takes the date of the zone across midnight', () => {
    const late = new Date('2026-12-31T23:30:00.000Z');
    expect(scheduleBranchName('Plan', late, BERLIN)).toBe('scheduled/plan-20270101-0030');
    expect(scheduleBranchName('Plan', late, NEW_YORK)).toBe('scheduled/plan-20261231-1830');
    expect(scheduleBranchName('Plan', late, UTC)).toBe('scheduled/plan-20261231-2330');
  });

  it('spells out umlauts and drops accents', () => {
    expect(scheduleBranchName('Abhängigkeiten prüfen', due, BERLIN)).toBe(
      'scheduled/abhaengigkeiten-pruefen-20261210-0900',
    );
    expect(scheduleBranchName('Größe & Maß', due, BERLIN)).toBe('scheduled/groesse-mass-20261210-0900');
    expect(scheduleBranchName('ÄÖÜ', due, BERLIN)).toBe('scheduled/aeoeue-20261210-0900');
    expect(scheduleBranchName('Café Résumé', due, BERLIN)).toBe('scheduled/cafe-resume-20261210-0900');
  });

  it('replaces special characters by single hyphens', () => {
    expect(scheduleBranchName('  Run: tests / lint!! (v2)  ', due, BERLIN)).toBe(
      'scheduled/run-tests-lint-v2-20261210-0900',
    );
    expect(scheduleBranchName('a..b~c^d:e?f*g[h\\i@{j', due, BERLIN)).toBe('scheduled/a-b-c-d-e-f-g-h-i-j-20261210-0900');
  });

  it('keeps the slug at most 40 characters without a trailing hyphen', () => {
    expect(scheduleBranchName('a'.repeat(100), due, BERLIN)).toBe(`scheduled/${'a'.repeat(40)}-20261210-0900`);
    const words = scheduleBranchName('word '.repeat(20), due, BERLIN);
    const slug = words.slice('scheduled/'.length, -'-20261210-0900'.length);
    expect(slug).toBe('word-word-word-word-word-word-word-word');
    expect(slug.length).toBeLessThanOrEqual(40);
  });

  it('falls back to plan for an empty slug', () => {
    expect(scheduleBranchName('!!!', due, BERLIN)).toBe('scheduled/plan-20261210-0900');
    expect(scheduleBranchName('', due, BERLIN)).toBe('scheduled/plan-20261210-0900');
    expect(scheduleBranchName('日本語', due, BERLIN)).toBe('scheduled/plan-20261210-0900');
  });

  it('appends a suffix above 1', () => {
    expect(scheduleBranchName('Plan', due, BERLIN, 1)).toBe('scheduled/plan-20261210-0900');
    expect(scheduleBranchName('Plan', due, BERLIN, 2)).toBe('scheduled/plan-20261210-0900-2');
    expect(scheduleBranchName('Plan', due, BERLIN, 12)).toBe('scheduled/plan-20261210-0900-12');
  });

  it.each([
    'Check dependencies',
    'Abhängigkeiten prüfen',
    '-leading',
    'trailing.lock',
    '.hidden',
    'x'.repeat(300),
    '日本語',
    '../../etc',
  ])('returns a valid git ref name for %j', (name) => {
    expect(isValidGitRefName(scheduleBranchName(name, due, BERLIN))).toBe(true);
    expect(isValidGitRefName(scheduleBranchName(name, due, NEW_YORK, 3))).toBe(true);
  });
});

describe('WP-161: one-off plans', () => {
  const once = { date: '2026-12-24', time: '18:30' };

  it('accepts real calendar days only', () => {
    expect(calendarDateSchema.safeParse('2026-12-24').success).toBe(true);
    expect(calendarDateSchema.safeParse('2028-02-29').success).toBe(true);
    expect(calendarDateSchema.safeParse('2027-02-29').success).toBe(false);
    expect(calendarDateSchema.safeParse('2026-04-31').success).toBe(false);
    expect(calendarDateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(calendarDateSchema.safeParse('26-12-24').success).toBe(false);
  });

  it('computes the instant in the zone, also in the spring gap', () => {
    expect(onceDueAt(once, BERLIN).toISOString()).toBe('2026-12-24T17:30:00.000Z');
    expect(onceDueAt(once, NEW_YORK).toISOString()).toBe('2026-12-24T23:30:00.000Z');
    expect(onceDueAt({ date: '2027-03-28', time: '02:30' }, BERLIN).toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });

  it('derives a weekly fallback with its weekday and time', () => {
    expect(fallbackRecurrence(once)).toEqual({ kind: 'weekly', days: [4], times: ['18:30'] });
    expect(fallbackRecurrence({ date: '2026-12-27', time: '07:00' })).toEqual({
      kind: 'weekly',
      days: [7],
      times: ['07:00'],
    });
    expect(scheduleRecurrenceSchema.safeParse(fallbackRecurrence(once)).success).toBe(true);
  });

  it('validates the time: at least a minute ahead, at most a year', () => {
    const now = new Date('2026-12-24T17:00:00.000Z');
    expect(validateOnce(once, now, BERLIN)).toBeNull();
    expect(validateOnce(once, new Date('2026-12-24T17:29:30.000Z'), BERLIN)).toBe('past');
    expect(validateOnce(once, new Date('2026-12-25T00:00:00.000Z'), BERLIN)).toBe('past');
    expect(validateOnce({ date: '2027-12-26', time: '09:00' }, now, BERLIN)).toBe('too_far');
  });

  it('never reads the fallback recurrence: a time ten days ahead stays ten days ahead', () => {
    const plan = { once: { date: '2027-01-08', time: '09:00' }, recurrence: weekly(['09:00'], [5]), completedAt: null };
    const after = new Date('2026-12-29T12:00:00.000Z');
    expect(nextDueOf(plan, after, BERLIN)?.toISOString()).toBe('2027-01-08T08:00:00.000Z');
    expect(dueTimesBetween(plan, after, new Date('2027-01-05T00:00:00.000Z'), BERLIN, 10)).toEqual({
      times: [],
      capped: false,
    });
  });

  it('has no next time once done or past', () => {
    const plan = { once, recurrence: fallbackRecurrence(once), completedAt: null };
    expect(nextDueOf(plan, new Date('2026-12-24T17:30:00.000Z'), BERLIN)).toBeNull();
    expect(nextDueOf({ ...plan, completedAt: sampleTime() }, new Date('2026-12-01T00:00:00.000Z'), BERLIN)).toBeNull();
    expect(isScheduleDone({ once, completedAt: sampleTime() })).toBe(true);
    expect(isScheduleDone({ once, completedAt: null })).toBe(false);
    expect(isScheduleDone({ once: null, completedAt: sampleTime() })).toBe(false);
  });

  it('finds the one-off time in a range, capped by max', () => {
    const plan = { once, recurrence: fallbackRecurrence(once), completedAt: null };
    const after = new Date('2026-12-24T00:00:00.000Z');
    const until = new Date('2026-12-25T00:00:00.000Z');
    expect(dueTimesBetween(plan, after, until, BERLIN, 5).times.map((t) => t.toISOString())).toEqual([
      '2026-12-24T17:30:00.000Z',
    ]);
    expect(dueTimesBetween(plan, after, until, BERLIN, 0)).toEqual({ times: [], capped: true });
  });

  it('keeps recurring plans on their recurrence', () => {
    const plan = { once: null, recurrence: weekly(['09:00'], WEEKDAYS), completedAt: null };
    expect(nextDueOf(plan, new Date('2026-12-24T12:00:00.000Z'), BERLIN)?.toISOString()).toBe(
      '2026-12-25T08:00:00.000Z',
    );
  });
});

describe('WP-161: stage 2 fields', () => {
  it('leaves the new input fields missing when an older web sends none', () => {
    const parsed = scheduleInputSchema.parse(input());
    expect('once' in parsed).toBe(false);
    expect('maxRuntimeMinutes' in parsed).toBe(false);
    expect('startBelowPercent' in parsed).toBe(false);
  });

  it('accepts and clears the new input fields', () => {
    const parsed = scheduleInputSchema.parse(
      input({ once: { date: '2026-12-24', time: '18:30' }, maxRuntimeMinutes: 60, startBelowPercent: 80 }),
    );
    expect(parsed).toMatchObject({ once: { date: '2026-12-24', time: '18:30' }, maxRuntimeMinutes: 60, startBelowPercent: 80 });
    expect(scheduleInputSchema.parse(input({ once: null, maxRuntimeMinutes: null })).once).toBeNull();
  });

  it('accepts only the offered maximum run times and thresholds', () => {
    expect(scheduleInputSchema.safeParse(input({ maxRuntimeMinutes: 45 })).success).toBe(false);
    expect(scheduleInputSchema.safeParse(input({ maxRuntimeMinutes: 480 })).success).toBe(true);
    expect(scheduleInputSchema.safeParse(input({ startBelowPercent: 45 })).success).toBe(false);
    expect(scheduleInputSchema.safeParse(input({ startBelowPercent: 82 })).success).toBe(false);
    expect(scheduleInputSchema.safeParse(input({ startBelowPercent: 95 })).success).toBe(true);
  });

  it('fills the defaults of a stored plan, a run and a run session from stage 1', () => {
    const { once: _o, maxRuntimeMinutes: _m, startBelowPercent: _s, completedAt: _c, ...stage1 } = sampleSchedule();
    expect(scheduleSchema.parse(stage1)).toEqual(sampleSchedule());
    const { limitKind: _k, limitUtilization: _u, stopped: _st, ...run1 } = sampleScheduleRun();
    expect(scheduleRunSchema.parse(run1)).toEqual(sampleScheduleRun());
    expect(
      scheduledRunSchema.parse({ scheduleId: SAMPLE_PLAN, runId: SAMPLE_RUN, dueAt: sampleTime() }),
    ).toMatchObject({ attended: false, workStartedAt: null, deadlineAt: null, stopped: null });
  });

  it('carries the stop into the summary of a run session', () => {
    const stopped = { at: sampleTime(), minutes: 60 };
    expect(
      scheduledRunSummarySchema.parse({ scheduleId: SAMPLE_PLAN, dueAt: sampleTime(), stopped, attended: true }),
    ).toEqual({ scheduleId: SAMPLE_PLAN, dueAt: sampleTime(), stopped });
  });
});

describe('WP-161: an older web reads the new data', () => {
  // The schemas of stage 1: the same objects without the fields of stage 2 (zod drops unknown keys).
  const stage1Summary = scheduleSummarySchema.omit({
    once: true,
    maxRuntimeMinutes: true,
    startBelowPercent: true,
    completedAt: true,
  });
  const stage1Run = scheduleRunSchema.omit({ limitKind: true, limitUtilization: true, stopped: true });

  it('parses a done one-off plan with a stopped run as a weekly plan without a next time', () => {
    const once = { date: '2026-12-24', time: '18:30' };
    const run = sampleScheduleRun({
      reason: 'limit',
      limitKind: 'overage',
      stopped: { at: sampleTime(), minutes: 60 },
    });
    const summary = sampleScheduleSummary({
      once,
      recurrence: fallbackRecurrence(once),
      completedAt: sampleTime(),
      nextDueAt: null,
      maxRuntimeMinutes: 60,
      startBelowPercent: 80,
      lastRun: run,
    });
    const parsed = stage1Summary.parse(JSON.parse(JSON.stringify(summary)));
    expect(parsed.recurrence).toEqual({ kind: 'weekly', days: [4], times: ['18:30'] });
    expect(parsed.nextDueAt).toBeNull();
    expect('once' in parsed).toBe(false);
    expect(stage1Run.parse(JSON.parse(JSON.stringify(run))).reason).toBe('limit');
  });
});
