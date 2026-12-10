import { NO_HOST_FEATURES, type HostState, type ModelOption, type SessionSummary } from '@shared/model';
import type { Command } from '@shared/protocol';
import {
  sampleHostState,
  sampleId,
  sampleIntervalSchedule,
  sampleModelOption,
  sampleProfileSummary,
  sampleSchedule,
  sampleScheduleRun,
  sampleStatusFacts,
  sampleSummary,
} from '@shared/samples';
import type { Schedule, ScheduleRun } from '@shared/schedules';
import { startNewSessionDemo, type NewSessionDemo } from '@web/shell/new-session/demo-host';
import type { FakeAck, FakeHost } from '@web/state/fake-host';

/**
 * A computer with plans for the tests and the playground of the dialog "Schedules" (WP-160b): the
 * FakeHost of "New session" (folder tree, real HostConnection on `local`) with
 * `features.schedules`, a zone, two profiles (one allows bypass), model catalogs, plans with every
 * kind of history entry and their sessions. Dev/test only – nothing in the app imports it.
 */

export const DEMO_ZONE = 'Europe/Berlin';
export const WORK_PROFILE = sampleId('pf', 7);
export const DEMO_ENTRIES = {
  run: sampleId('en', 61),
  waiting: sampleId('en', 62),
  failed: sampleId('en', 63),
};
export const DEMO_PLANS = {
  deps: sampleId('sc', 1),
  tests: sampleId('sc', 2),
  stopped: sampleId('sc', 3),
  orphan: sampleId('sc', 4),
};

/** Catalog of the standard profile: haiku cannot use Auto. */
export const DEMO_MODELS: ModelOption[] = [
  sampleModelOption({ value: 'default', displayName: 'Default', supportsAutoMode: true }),
  sampleModelOption({ value: 'opus', displayName: 'Opus', supportsAutoMode: true }),
  sampleModelOption({ value: 'haiku', displayName: 'Haiku', supportsAutoMode: false }),
];

export function demoHostState(patch: Partial<HostState> = {}): HostState {
  return sampleHostState({
    features: { ...NO_HOST_FEATURES, schedules: true, git: true },
    timeZone: DEMO_ZONE,
    profiles: [
      sampleProfileSummary(),
      sampleProfileSummary({
        id: WORK_PROFILE,
        name: 'Work',
        color: 'blue',
        isDefault: false,
        builtin: false,
        allowsBypass: true,
        defaults: { model: 'opus', permissionMode: 'acceptEdits', effort: null },
      }),
    ],
    ...patch,
  });
}

const iso = (now: number, minutes: number) => new Date(now + minutes * 60_000).toISOString();

/** Plans relative to `now`: active weekly, interval with worktree, paused by the stop, missing profile. */
export function demoPlans(now: number): { schedule: Schedule; runs: ScheduleRun[] }[] {
  const deps = sampleSchedule({ id: DEMO_PLANS.deps, nextDueAt: iso(now, 90) });
  const tests = sampleIntervalSchedule({
    id: DEMO_PLANS.tests,
    paused: false,
    nextDueAt: null,
    deferred: { dueAt: iso(now, -5), until: iso(now, 47) },
  });
  const stopped = sampleSchedule({
    id: DEMO_PLANS.stopped,
    name: 'Nightly cleanup',
    cwd: 'D:\\work\\cleanup',
    recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], times: ['02:00'] },
    paused: true,
    pausedBy: 'stop',
    nextDueAt: null,
  });
  const orphan = sampleSchedule({
    id: DEMO_PLANS.orphan,
    name: 'Weekly report',
    profileId: sampleId('pf', 99),
    recurrence: { kind: 'weekly', days: [1], times: ['08:00', '16:00'] },
    nextDueAt: iso(now, 60 * 24 * 3),
  });
  const run = (n: number, minutes: number, p: Partial<ScheduleRun>): ScheduleRun =>
    sampleScheduleRun({ id: sampleId('sr', n), dueAt: iso(now, minutes), at: iso(now, minutes), ...p });
  return [
    {
      schedule: deps,
      runs: [
        run(1, -60 * 30, { outcome: 'started', entryId: DEMO_ENTRIES.run }),
        run(2, -60 * 26, {
          outcome: 'missed',
          entryId: null,
          missed: { count: 3, capped: false, from: iso(now, -60 * 28), until: iso(now, -60 * 26) },
        }),
        run(3, -60 * 6, {
          outcome: 'skipped',
          reason: 'previous_waiting',
          since: iso(now, -60 * 7),
          entryId: null,
        }),
        run(4, -60 * 5, {
          outcome: 'skipped',
          reason: 'previous_working',
          since: iso(now, -60 * 7),
          entryId: null,
        }),
        run(5, -60 * 4, { outcome: 'skipped', reason: 'limit', limitUntil: iso(now, 47), entryId: null }),
        run(6, -60 * 3, {
          outcome: 'deferred',
          reason: 'limit',
          limitUntil: iso(now, -60 * 2),
          entryId: null,
        }),
        run(7, -60 * 2, { outcome: 'queued', entryId: null }),
        run(8, -30, { outcome: 'manual', entryId: DEMO_ENTRIES.waiting }),
      ],
    },
    {
      schedule: tests,
      runs: [run(11, -5, { outcome: 'deferred', reason: 'limit', limitUntil: iso(now, 47), entryId: null })],
    },
    { schedule: stopped, runs: [] },
    {
      schedule: orphan,
      runs: [
        run(21, -60 * 24, {
          outcome: 'failed',
          entryId: DEMO_ENTRIES.failed,
          error: { code: 'PROFILE_NOT_FOUND', params: { profileId: sampleId('pf', 99) } },
        }),
      ],
    },
  ];
}

/** The sessions of the runs: one idle, one waiting for a permission, one failed. */
export function demoSummaries(): SessionSummary[] {
  return [
    sampleSummary({ entryId: DEMO_ENTRIES.run, title: 'Check dependencies', cwd: 'D:\\work\\sample' }),
    sampleSummary({
      entryId: DEMO_ENTRIES.waiting,
      title: 'Check dependencies (by hand)',
      cwd: 'D:\\work\\sample',
      status: sampleStatusFacts({
        runState: 'working',
        decisions: {
          permission: 1,
          question: 0,
          plan: 0,
          elicitation: 0,
          oldestKind: 'permission',
          oldestAt: null,
          expired: 0,
        },
      }),
    }),
    sampleSummary({
      entryId: DEMO_ENTRIES.failed,
      title: 'Weekly report',
      cwd: 'D:\\work\\sample',
      status: sampleStatusFacts({ runState: 'error' }),
    }),
  ];
}

export interface ScheduleDemoOptions {
  hostState?: HostState;
  plans?: { schedule: Schedule; runs?: ScheduleRun[] }[];
  summaries?: SessionSummary[];
  /** `profile.models` per profile id (missing = no catalog yet). */
  models?: Readonly<Record<string, ModelOption[]>>;
  /** The repository of a folder (`worktree.list`); null = none. */
  repoRootOf?: (cwd: string) => string | null;
  onCommand?: (cmd: Command, host: FakeHost) => FakeAck | undefined;
  immediate?: boolean;
}

export function startScheduleDemo(options: ScheduleDemoOptions = {}): NewSessionDemo {
  const demo = startNewSessionDemo({
    immediate: options.immediate ?? true,
    hostState: options.hostState ?? demoHostState(),
    summaries: options.summaries ?? demoSummaries(),
    ...(options.onCommand === undefined ? {} : { onCommand: options.onCommand }),
  });
  for (const [profileId, models] of Object.entries(options.models ?? {}))
    demo.host.profileModels.set(profileId, models);
  demo.host.repoRootOf = options.repoRootOf ?? (() => null);
  demo.host.setSchedules(options.plans ?? demoPlans(Date.now()));
  return demo;
}
