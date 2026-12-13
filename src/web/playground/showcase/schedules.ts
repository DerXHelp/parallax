import { STANDARD_PROFILE_ID, type EntryId } from '@shared/common';
import { sampleId } from '@shared/samples';
import {
  fallbackRecurrence,
  nextOccurrence,
  onceDueAt,
  scheduleSummaryOf,
  type Schedule,
  type ScheduledRunSummary,
  type ScheduleRun,
  type ScheduleSummary,
} from '@shared/schedules';
import { SHOWCASE_ROOTS } from './files';

/**
 * WP-160: the plans of the showcase (Thursday 14:37, zone Europe/Berlin). Three runs are sessions
 * of the scenario – the Lighthouse check of 14:00 waits for a permission (mode "Ask"), the dependency
 * update of Wednesday 11:00 is done, the flaky hunt of 10:00 found its cause and its plan is paused –
 * and the weekly report missed last Friday (the computer was off; seen, so no problem marker). Due
 * times are relative to the scenario's clock like every showcase time; the sessions start at them.
 * WP-161: a one-off plan for tomorrow 07:30 with a maximum run time and the 5-hour threshold.
 */

export const SHOWCASE_ZONE = 'Europe/Berlin';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Minutes before the clock of each run's due time (the run sessions start then). */
export const SHOWCASE_RUN_MINUTES_AGO = {
  lighthouse: 37,
  deps: 27 * 60 + 37,
  flaky: 4 * 60 + 37,
} as const;
type RunKey = keyof typeof SHOWCASE_RUN_MINUTES_AGO;

/** Last Friday 16:00 – six days minus 1 h 23 min before Thursday 14:37. */
const MISSED_MINUTES_AGO = 6 * 24 * 60 - 83;

export const SHOWCASE_SCHEDULE_IDS = {
  lighthouse: sampleId('sc', 0x681),
  deps: sampleId('sc', 0x682),
  flaky: sampleId('sc', 0x683),
  report: sampleId('sc', 0x684),
  release: sampleId('sc', 0x685),
} as const;

/** WP-161: `YYYY-MM-DD` of `ms` in the showcase's zone. */
function zonedDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SHOWCASE_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

interface ShowcasePlan {
  schedule: Schedule;
  runs: ScheduleRun[];
}

function plan(
  now: number,
  p: Omit<
    Schedule,
    | 'nextDueAt'
    | 'deferred'
    | 'pausedBy'
    | 'problemsSeenAt'
    | 'once'
    | 'maxRuntimeMinutes'
    | 'startBelowPercent'
    | 'completedAt'
  > &
    Partial<Schedule>,
): Schedule {
  const nextDueAt = p.paused
    ? null
    : (nextOccurrence(p.recurrence, new Date(now), SHOWCASE_ZONE)?.toISOString() ?? null);
  return {
    nextDueAt,
    deferred: null,
    pausedBy: p.paused ? 'user' : null,
    problemsSeenAt: null,
    once: null,
    maxRuntimeMinutes: null,
    startBelowPercent: null,
    completedAt: null,
    ...p,
  };
}

function startedRun(now: number, key: RunKey, entryId: EntryId, index: number): ScheduleRun {
  const due = iso(now - SHOWCASE_RUN_MINUTES_AGO[key] * MINUTE);
  return {
    id: sampleId('sr', 0x681 + index),
    dueAt: due,
    at: due,
    outcome: 'started',
    reason: null,
    since: null,
    missed: null,
    limitUntil: null,
    limitKind: null,
    limitUtilization: null,
    stopped: null,
    entryId,
    error: null,
  };
}

/**
 * The plans with their history (FakeHost `setSchedules`); the run sessions by key. In list order: the
 * screenshot shows the first three whole (waiting run, one-off plan, missed due time).
 */
export function showcasePlans(now: number, entries: Readonly<Record<RunKey, EntryId>>): ShowcasePlan[] {
  const created = iso(now - 24 * DAY);
  const missedAt = now - MISSED_MINUTES_AGO * MINUTE;
  // Monday 08:12: the computer is on again, the planner reports the gap.
  const reportedAt = missedAt + 2 * DAY + 16 * 60 * MINUTE + 12 * MINUTE;
  return [
    {
      schedule: plan(now, {
        id: SHOWCASE_SCHEDULE_IDS.lighthouse,
        name: 'Lighthouse-Check der Startseite',
        cwd: SHOWCASE_ROOTS.shop,
        profileId: STANDARD_PROFILE_ID,
        prompt:
          'Miss die Startseite mit Lighthouse (mobil, Produktionsbuild). Liegt ein Wert unter 90, finde die Ursache und behebe sie.',
        model: 'sonnet',
        permissionMode: 'default',
        worktree: null,
        recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['14:00'] },
        paused: false,
        createdAt: created,
        updatedAt: created,
      }),
      runs: [startedRun(now, 'lighthouse', entries.lighthouse, 0)],
    },
    releasePlan(now, created),
    {
      schedule: plan(now, {
        id: SHOWCASE_SCHEDULE_IDS.report,
        name: 'Wochenbericht Infrastruktur',
        cwd: SHOWCASE_ROOTS.infra,
        profileId: STANDARD_PROFILE_ID,
        prompt:
          'Fasse die Änderungen der Woche im Terraform-Repo zusammen: neue Ressourcen, geschätzte Kosten, offene Pull Requests.',
        model: null,
        permissionMode: 'auto',
        worktree: null,
        recurrence: { kind: 'weekly', days: [5], times: ['16:00'] },
        paused: false,
        createdAt: created,
        updatedAt: created,
        problemsSeenAt: iso(reportedAt + 5 * MINUTE),
      }),
      runs: [
        {
          id: sampleId('sr', 0x684),
          dueAt: iso(missedAt),
          at: iso(reportedAt),
          outcome: 'missed',
          reason: null,
          since: null,
          missed: { count: 1, capped: false, from: iso(missedAt), until: iso(missedAt) },
          limitUntil: null,
          limitKind: null,
          limitUtilization: null,
          stopped: null,
          entryId: null,
          error: null,
        },
      ],
    },
    {
      schedule: plan(now, {
        id: SHOWCASE_SCHEDULE_IDS.flaky,
        name: 'Flaky-Tests aufspüren',
        cwd: SHOWCASE_ROOTS.api,
        profileId: STANDARD_PROFILE_ID,
        prompt:
          'Lass die Testsuite fünfmal hintereinander laufen. Schlägt ein Test nur manchmal fehl, finde die Ursache und behebe sie.',
        model: 'sonnet',
        permissionMode: 'auto',
        worktree: null,
        recurrence: { kind: 'interval', everyHours: 2, from: '08:00', until: '18:00', days: [1, 2, 3, 4, 5] },
        paused: true,
        createdAt: created,
        updatedAt: iso(now - (SHOWCASE_RUN_MINUTES_AGO.flaky - 50) * MINUTE),
      }),
      runs: [startedRun(now, 'flaky', entries.flaky, 2)],
    },
    {
      schedule: plan(now, {
        id: SHOWCASE_SCHEDULE_IDS.deps,
        name: 'Abhängigkeiten aktualisieren',
        cwd: SHOWCASE_ROOTS.api,
        profileId: STANDARD_PROFILE_ID,
        prompt:
          'Aktualisiere die Python-Abhängigkeiten auf die neuesten kompatiblen Versionen, lass alle Tests laufen und fasse die Änderungen zusammen.',
        model: 'haiku',
        permissionMode: 'auto',
        worktree: null,
        recurrence: { kind: 'weekly', days: [3], times: ['11:00'] },
        paused: false,
        createdAt: created,
        updatedAt: created,
      }),
      runs: [startedRun(now, 'deps', entries.deps, 1)],
    },
  ];
}

/** WP-161: one-off, tomorrow 07:30 in its own worktree, at most 1 h, only below 80 % of the 5-hour window. */
function releasePlan(now: number, created: string): ShowcasePlan {
  const once = { date: zonedDate(now + DAY), time: '07:30' };
  return {
    schedule: plan(now, {
      id: SHOWCASE_SCHEDULE_IDS.release,
      name: 'Release 2.4 vorbereiten',
      cwd: SHOWCASE_ROOTS.shop,
      profileId: STANDARD_PROFILE_ID,
      prompt:
        'Erstelle den Release-Zweig 2.4, aktualisiere CHANGELOG und Versionsnummern und prüfe, ob alle Tests grün sind.',
      model: 'sonnet',
      permissionMode: 'auto',
      worktree: {},
      recurrence: fallbackRecurrence(once),
      paused: false,
      createdAt: created,
      updatedAt: created,
      once,
      nextDueAt: onceDueAt(once, SHOWCASE_ZONE).toISOString(),
      maxRuntimeMinutes: 60,
      startBelowPercent: 80,
    }),
    runs: [],
  };
}

/** `HostState.schedules` of the plans. */
export function showcaseScheduleSummaries(
  now: number,
  entries: Readonly<Record<RunKey, EntryId>>,
): ScheduleSummary[] {
  return showcasePlans(now, entries).map(({ schedule, runs }) => scheduleSummaryOf(schedule, runs));
}

/** `SessionSummary.scheduledRun` of a run session (the badge "Geplant · 14:00"). */
export function showcaseScheduledRun(now: number, key: RunKey): ScheduledRunSummary {
  return {
    scheduleId: SHOWCASE_SCHEDULE_IDS[key],
    dueAt: iso(now - SHOWCASE_RUN_MINUTES_AGO[key] * MINUTE),
    stopped: null,
  };
}
