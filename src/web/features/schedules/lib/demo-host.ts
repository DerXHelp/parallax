import { STANDARD_PROFILE_ID, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import {
  NO_HOST_FEATURES,
  type HostState,
  type ModelOption,
  type SessionSummary,
  type WorktreeInspection,
} from '@shared/model';
import type { Command } from '@shared/protocol';
import {
  sampleHostState,
  sampleId,
  sampleIntervalSchedule,
  sampleModelOption,
  sampleProfileSummary,
  sampleRateLimitInfo,
  sampleSchedule,
  sampleScheduleRun,
  sampleStatusFacts,
  sampleSummary,
  sampleWorktreeInspection,
  sampleWorktreeRef,
} from '@shared/samples';
import {
  fallbackRecurrence,
  onceDueAt,
  scheduleBranchName,
  type Schedule,
  type ScheduleOnce,
  type ScheduleRun,
} from '@shared/schedules';
import { startNewSessionDemo, type NewSessionDemo } from '@web/shell/new-session/demo-host';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import { onceAt } from './once';

/**
 * A computer with plans for the tests and the playground of the dialog "Schedules" (WP-160b): the
 * FakeHost of "New session" (folder tree, real HostConnection on `local`) with
 * `features.schedules`, a zone, two profiles (one allows bypass), model catalogs, plans with every
 * kind of history entry and their sessions. WP-161: a computer of stage 2 (`demoV2Options`) with
 * one-off plans, a reached limit, runs that keep their worktree and answers to `worktree.inspect` /
 * `worktree.remove`. Dev/test only – nothing in the app imports it.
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

// ---- WP-161: stage 2 – one-off plans, limits of a run, the worktrees of runs ----

export const DEMO_V2_PLANS = {
  done: sampleId('sc', 5),
  missed: sampleId('sc', 6),
  upcoming: sampleId('sc', 7),
};
/** Sessions of runs of "Check dependencies" that keep their worktree (the cleanup, §G). */
export const DEMO_RUNS = {
  merged: sampleId('en', 71),
  dirty: sampleId('en', 72),
  active: sampleId('en', 73),
  unpushed: sampleId('en', 74),
};
/** The standard profile's 5-hour window is used up until this many minutes from now. */
export const DEMO_RESET_MINUTES = 100;

/** What `worktree.inspect` finds in the run worktrees. */
export const DEMO_INSPECTIONS: ReadonlyMap<EntryId, WorktreeInspection> = new Map([
  [DEMO_RUNS.merged, sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 0, branchMerged: true })],
  [DEMO_RUNS.dirty, sampleWorktreeInspection({ dirtyFiles: 2, unpushedCommits: 0, branchMerged: false })],
  [DEMO_RUNS.active, sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 0, branchMerged: true })],
  [DEMO_RUNS.unpushed, sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 3, branchMerged: false })],
]);

/** A computer with `features.schedulesV2` whose standard profile reached its 5-hour window. */
export function demoV2HostState(now: number, patch: Partial<HostState> = {}): HostState {
  const resetsAt = iso(now, DEMO_RESET_MINUTES);
  return demoHostState({
    features: { ...NO_HOST_FEATURES, schedules: true, git: true, schedulesV2: true },
    accountLimits: {
      [STANDARD_PROFILE_ID]: sampleRateLimitInfo({
        status: 'rejected',
        rateLimitType: 'five_hour',
        utilization: 1,
        resetsAt,
        windows: { five_hour: { utilization: 1, resetsAt } },
        at: iso(now, -5),
      }),
    },
    ...patch,
  });
}

/** A one-off time `days` days from `now` (negative = ago) at `time` in the demo zone, with its instant. */
function onceOn(now: number, days: number, time: string): { once: ScheduleOnce; due: number } {
  const once = { date: onceAt(now + days * 86_400_000, DEMO_ZONE).date, time };
  return { once, due: onceDueAt(once, DEMO_ZONE).getTime() };
}

/**
 * The plans of stage 1 plus: a one-off plan done yesterday (deferred by its threshold, then by the
 * paid extra usage, then run and stopped after its maximum run time), one missed three days ago and
 * one tomorrow with a threshold and a maximum run time.
 */
export function demoV2Plans(now: number): { schedule: Schedule; runs: ScheduleRun[] }[] {
  const yesterday = onceOn(now, -1, '09:00');
  const missedDay = onceOn(now, -3, '06:30');
  const tomorrow = onceOn(now, 1, '09:00');
  const at = (ms: number, minutes = 0) => new Date(ms + minutes * 60_000).toISOString();
  const run = (n: number, p: Partial<ScheduleRun>): ScheduleRun =>
    sampleScheduleRun({ id: sampleId('sr', n), entryId: null, ...p });
  const started = at(yesterday.due, 102);
  const done = sampleSchedule({
    id: DEMO_V2_PLANS.done,
    name: 'Release notes',
    prompt: 'Write the release notes for the changes since the last tag.',
    once: yesterday.once,
    recurrence: fallbackRecurrence(yesterday.once),
    maxRuntimeMinutes: 60,
    startBelowPercent: 80,
    nextDueAt: null,
    completedAt: started,
  });
  const missed = sampleSchedule({
    id: DEMO_V2_PLANS.missed,
    name: 'Backup check',
    prompt: 'Check that last night’s backup is complete.',
    once: missedDay.once,
    recurrence: fallbackRecurrence(missedDay.once),
    nextDueAt: null,
    completedAt: at(missedDay.due, 60 * 5),
  });
  const upcoming = sampleSchedule({
    id: DEMO_V2_PLANS.upcoming,
    name: 'Dependency update',
    once: tomorrow.once,
    recurrence: fallbackRecurrence(tomorrow.once),
    maxRuntimeMinutes: 120,
    startBelowPercent: 70,
    nextDueAt: at(tomorrow.due),
  });
  return [
    ...demoPlans(now),
    {
      schedule: done,
      runs: [
        run(31, {
          dueAt: at(yesterday.due),
          at: at(yesterday.due),
          outcome: 'deferred',
          reason: 'limit',
          limitKind: 'threshold',
          limitUtilization: 0.86,
          limitUntil: at(yesterday.due, 40),
        }),
        run(32, {
          dueAt: at(yesterday.due),
          at: at(yesterday.due, 42),
          outcome: 'deferred',
          reason: 'limit',
          limitKind: 'overage',
          limitUntil: at(yesterday.due, 100),
        }),
        run(33, {
          dueAt: at(yesterday.due),
          at: started,
          outcome: 'started',
          entryId: DEMO_ENTRIES.run,
          stopped: { at: at(yesterday.due, 162), minutes: 60 },
        }),
      ],
    },
    {
      schedule: missed,
      runs: [
        run(41, {
          dueAt: at(missedDay.due),
          at: at(missedDay.due, 60 * 5),
          outcome: 'missed',
          missed: { count: 1, capped: false, from: at(missedDay.due), until: at(missedDay.due) },
        }),
      ],
    },
    { schedule: upcoming, runs: [] },
  ];
}

/**
 * The sessions of stage 1 plus four runs of "Check dependencies" with their worktree: merged and
 * clean, two changed files, still working (merged, clean), three commits not pushed.
 */
export function demoV2Summaries(now: number): SessionSummary[] {
  const runOf = (entryId: EntryId, hoursAgo: number, status: Partial<SessionSummary['status']> = {}) => {
    const dueAt = iso(now, -60 * hoursAgo);
    const branch = scheduleBranchName('Check dependencies', new Date(dueAt), DEMO_ZONE);
    const path = `D:\\work\\sample\\.claude\\worktrees\\${branch.replace('/', '-')}`;
    return sampleSummary({
      entryId,
      title: 'Check dependencies',
      cwd: path,
      gitBranch: branch,
      createdAt: dueAt,
      worktree: sampleWorktreeRef({ path, branch, createdAt: dueAt }),
      scheduledRun: { scheduleId: DEMO_PLANS.deps, dueAt, stopped: null },
      status: sampleStatusFacts(status),
    });
  };
  return [
    ...demoSummaries(),
    runOf(DEMO_RUNS.merged, 24 * 3),
    runOf(DEMO_RUNS.dirty, 24 * 2),
    runOf(DEMO_RUNS.active, 1, { runState: 'working' }),
    runOf(DEMO_RUNS.unpushed, 24),
  ];
}

export interface WorktreeDemoOptions {
  inspections?: ReadonlyMap<EntryId, WorktreeInspection>;
  /** Runs whose check fails (`worktree.inspect` refused). */
  checkFails?: ReadonlySet<EntryId>;
  /** Runs whose teardown fails with exit code 1 unless `skipTeardown`. */
  teardownFails?: ReadonlySet<EntryId>;
}

/**
 * `worktree.inspect` and `worktree.remove` like the server (the FakeHost has neither): refused for open
 * work without `force` (WORKTREE_DIRTY), SESSION_BUSY while the session still works, else the worktree
 * is marked removed. `session.close` ends the run (idle). Other commands: undefined (the default).
 */
export function demoWorktreeCommands(
  options: WorktreeDemoOptions = {},
): (cmd: Command, host: FakeHost) => FakeAck | undefined {
  const inspections = new Map(options.inspections ?? DEMO_INSPECTIONS);
  return (cmd, host) => {
    switch (cmd.name) {
      case 'worktree.inspect': {
        const found = inspections.get(cmd.entryId);
        if (options.checkFails?.has(cmd.entryId) === true || found === undefined) {
          return { ok: false, error: makeError('GIT_FAILED', { op: 'status', exitCode: 128 }) };
        }
        return { ok: true, result: found };
      }
      case 'session.close':
        host.patchSummary(cmd.entryId, {}, { runState: 'idle' });
        return { ok: true, result: {} };
      case 'worktree.remove': {
        const summary = host.summaries.get(cmd.entryId);
        if (summary === undefined) return { ok: false, error: makeError('ENTRY_NOT_FOUND') };
        if (summary.status.runState === 'working') return { ok: false, error: makeError('SESSION_BUSY') };
        const found =
          inspections.get(cmd.entryId) ?? sampleWorktreeInspection({ dirtyFiles: 0, unpushedCommits: 0 });
        const open = found.dirtyFiles > 0 || (cmd.deleteBranch && found.unpushedCommits > 0);
        if (open && !cmd.force) {
          return {
            ok: false,
            error: makeError('WORKTREE_DIRTY', {
              dirtyFiles: found.dirtyFiles,
              unpushedCommits: found.unpushedCommits,
            }),
          };
        }
        if (options.teardownFails?.has(cmd.entryId) === true && !cmd.skipTeardown) {
          return { ok: false, error: makeError('GIT_FAILED', { op: 'teardown', exitCode: 1 }) };
        }
        const worktree = summary.worktree;
        if (worktree !== null)
          host.patchSummary(cmd.entryId, { worktree: { ...worktree, removedAt: host.now() } });
        return { ok: true, result: {} };
      }
      default:
        return undefined;
    }
  };
}

export interface ScheduleDemoOptions {
  hostState?: HostState;
  plans?: { schedule: Schedule; runs?: ScheduleRun[] }[];
  summaries?: SessionSummary[];
  /** `profile.models` per profile id (missing = no catalog yet). */
  models?: Readonly<Record<string, ModelOption[]>>;
  /** The repository of a folder (`worktree.list`); null = none. */
  repoRootOf?: (cwd: string) => string | null;
  onCommand?: (cmd: Command, host: FakeHost) => FakeAck | Promise<FakeAck> | undefined;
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

/** A computer of stage 2 (WP-161): its plans, the runs with a worktree, `worktree.*` answered. */
export function demoV2Options(now: number, worktrees: WorktreeDemoOptions = {}): ScheduleDemoOptions {
  return {
    hostState: demoV2HostState(now),
    plans: demoV2Plans(now),
    summaries: demoV2Summaries(now),
    onCommand: demoWorktreeCommands(worktrees),
  };
}
