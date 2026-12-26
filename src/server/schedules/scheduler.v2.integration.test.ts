/**
 * WP-161 (ADR-319/320) – stage 2 of the planner through the real engine (FakeBackend, memory stores,
 * virtual clock): one-off plans (on time, missed, deferred again and again, done, resumed after their
 * time, `save` of an older web), paid extra usage and the threshold of the 5-hour window, the maximum
 * run time (stopped while unattended; never after a decision or an own prompt; a limit wait shifts it).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STANDARD_PROFILE_ID, type ClientId, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { RateLimitInfo } from '@shared/model';
import type { ScheduleNotification } from '@shared/protocol';
import { SAMPLE_TIME, sampleId, sampleRateLimitInfo, sampleSchedule, sampleTime } from '@shared/samples';
import {
  fallbackRecurrence,
  type Schedule,
  type ScheduleInput,
  type ScheduleOnce,
  type ScheduleRun,
} from '@shared/schedules';
import { createMemoryCatalogStore } from '../sessions/catalogStore';
import { createMemoryCommandCatalogStore } from '../sessions/commandCatalog';
import { createMemoryProcessStore } from '../sessions/processStore';
import { HARNESS_CWD, type HarnessStores } from '../sessions/testing/harness';
import { createMemoryStores } from '../sessions/testing/memoryStores';
import {
  createScheduleHarness,
  type ScheduleHarness,
  type ScheduleHarnessOptions,
} from '../sessions/testing/scheduleHarness';
import type { ClientPresence } from '../sync/ports';
import { SCHEDULE_TICK_MS } from './scheduler';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const harnesses: ScheduleHarness[] = [];

afterEach(async () => {
  for (const s of harnesses.splice(0)) {
    await s.close();
    expect(s.h.errors).toEqual([]);
  }
});

async function setup(options: ScheduleHarnessOptions = {}): Promise<ScheduleHarness> {
  const s = await createScheduleHarness(options);
  harnesses.push(s);
  return s;
}

async function restart(
  s: ScheduleHarness,
  next: Partial<ScheduleHarnessOptions> = {},
): Promise<ScheduleHarness> {
  harnesses.splice(harnesses.indexOf(s), 1);
  const again = await s.restart(next);
  harnesses.push(again);
  return again;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WINDOW: ClientId = sampleId('cl', 1);
/** Thursday 2026-10-15 09:00 UTC = sampleTime(3600). */
const ONCE: ScheduleOnce = { date: '2026-10-15', time: '09:00' };
const PLAN_ID = sampleId('sc', 1);

function plan(p: Partial<Schedule> = {}): Schedule {
  return sampleSchedule({
    id: PLAN_ID,
    name: 'Plan 1',
    cwd: HARNESS_CWD,
    prompt: 'Reply with exactly: OK',
    ...p,
  });
}

/** A one-off plan at ONCE (as `save` stores it). */
function oncePlan(p: Partial<Schedule> = {}): Schedule {
  return plan({ once: ONCE, recurrence: fallbackRecurrence(ONCE), nextDueAt: sampleTime(3600), ...p });
}

function runs(s: ScheduleHarness, id = PLAN_ID): ScheduleRun[] {
  return s.store.get().runs[id] ?? [];
}

function scheduleOf(s: ScheduleHarness, id = PLAN_ID): Schedule | undefined {
  return s.store.get().schedules.find((schedule) => schedule.id === id);
}

function entryIds(s: ScheduleHarness): EntryId[] {
  return s.h.manager.listSummaries().map((summary) => summary.entryId);
}

function notices(s: ScheduleHarness): ScheduleNotification[] {
  return s.h.publisher.scheduleNotices.map((n) => n.notification);
}

/** The planner's wall clock to `iso` (no timer fires), then one tick. */
async function passAt(s: ScheduleHarness, iso: string): Promise<void> {
  s.jump(Date.parse(iso) - s.now().getTime());
  await s.advance(SCHEDULE_TICK_MS);
}

function windowClient(): ClientPresence {
  return {
    clientId: WINDOW,
    presence: { focused: false, visible: false, viewingEntryId: null, typing: false },
    lastFocusAt: null,
    connectedAt: new Date(SAMPLE_TIME),
  };
}

const rejected = (resetsAt: string): RateLimitInfo =>
  sampleRateLimitInfo({
    status: 'rejected',
    resetsAt,
    utilization: 1,
    windows: { five_hour: { utilization: 1, resetsAt } },
  });

/** The 5-hour window at `utilization` (allowed), optionally with paid extra usage on. */
const fiveHour = (utilization: number, resetsAt: string, overage = false): RateLimitInfo =>
  sampleRateLimitInfo({
    status: 'allowed',
    resetsAt,
    utilization,
    windows: {
      five_hour: { utilization, resetsAt },
      ...(overage ? { overage: { utilization: 0.1, resetsAt: sampleTime((30 * DAY) / 1000) } } : {}),
    },
  });

/** Engine stores whose account limits know `limit` for the standard profile. */
function limitStores(limit: RateLimitInfo): HarnessStores {
  return {
    ...createMemoryStores({}, { now: () => new Date(SAMPLE_TIME) }),
    processes: createMemoryProcessStore(),
    catalogs: createMemoryCatalogStore({ limits: { [STANDARD_PROFILE_ID]: limit } }),
    commandCatalogs: createMemoryCommandCatalogStore(),
  };
}

function input(p: Partial<ScheduleInput> = {}): ScheduleInput {
  return {
    name: 'Nightly check',
    cwd: HARNESS_CWD,
    profileId: STANDARD_PROFILE_ID,
    prompt: 'Check the build',
    model: null,
    permissionMode: 'auto',
    worktree: null,
    recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['09:00'] },
    paused: false,
    ...p,
  };
}

/** The only run's session. */
function onlyEntry(s: ScheduleHarness): EntryId {
  const [entryId] = entryIds(s);
  if (entryId === undefined) throw new Error('no run');
  return entryId;
}

describe('one-off plans (§2 A)', () => {
  it('runs once on time, then it is done: no next due time, never again', async () => {
    const s = await setup({ schedules: { schedules: [oncePlan()] } });
    await s.advance(HOUR);
    expect(runs(s)).toMatchObject([{ outcome: 'started', dueAt: sampleTime(3600) }]);
    expect(entryIds(s)).toHaveLength(1);
    expect(scheduleOf(s)).toMatchObject({ completedAt: sampleTime(3600), nextDueAt: null, deferred: null });
    expect(s.h.publisher.hostStates.at(-1)?.schedules[0]).toMatchObject({ id: PLAN_ID, nextDueAt: null });
    // The fallback recurrence (Thursdays 09:00) never runs it again.
    await passAt(s, sampleTime(3600 + 7 * 86_400));
    expect(runs(s)).toHaveLength(1);
    expect(entryIds(s)).toHaveLength(1);
  });

  it('missed beyond the grace: one record and a notice, done – never run late', async () => {
    const s = await setup({
      clockStart: '2026-10-15T09:06:00.000Z',
      presence: [windowClient()],
      schedules: { schedules: [oncePlan()] },
    });
    expect(runs(s)).toMatchObject([
      { outcome: 'missed', missed: { count: 1, from: sampleTime(3600), until: sampleTime(3600) } },
    ]);
    expect(scheduleOf(s)).toMatchObject({ completedAt: '2026-10-15T09:06:00.000Z', nextDueAt: null });
    expect(notices(s)).toMatchObject([{ kind: 'missed', count: 1, scheduleIds: [PLAN_ID] }]);
    await s.advance(10 * MINUTE);
    expect(entryIds(s)).toEqual([]);
    expect(runs(s)).toHaveLength(1);
  });

  it('WP-167: a deferred plan keeps its start when only its name or prompt changes', async () => {
    const reset = sampleTime(3600 + 7_200);
    const s = await setup({
      stores: limitStores(rejected(reset)),
      schedules: { schedules: [oncePlan()] },
    });
    await passAt(s, sampleTime(3600));
    const deferred = scheduleOf(s)?.deferred;
    expect(deferred).toMatchObject({ dueAt: sampleTime(3600) });
    await s.advance(HOUR);
    await s.h.cmd({
      name: 'schedule.save',
      schedule: input({ id: PLAN_ID, name: 'Renamed', prompt: 'New prompt', once: ONCE }),
    });
    await s.advance(SCHEDULE_TICK_MS);
    expect(scheduleOf(s)).toMatchObject({ name: 'Renamed', completedAt: null, deferred });
    expect(runs(s).map((r) => r.outcome)).toEqual(['deferred']);
    await passAt(s, sampleTime(3600 + 7_200 + 120));
    expect(runs(s).map((r) => r.outcome)).toEqual(['deferred', 'started']);
    expect(JSON.stringify(s.h.session(onlyEntry(s)).sent)).toContain('New prompt');
  });

  it('a limit defers it again and again (never skipped); after the last reset it runs and is done', async () => {
    // The reset lies beyond the fallback recurrence's next time: a recurring plan would skip.
    const s = await setup({
      stores: limitStores(rejected(sampleTime(3600 + 8 * 86_400))),
      schedules: { schedules: [oncePlan()] },
    });
    await passAt(s, sampleTime(3600));
    expect(runs(s)).toMatchObject([{ outcome: 'deferred', reason: 'limit', limitKind: 'limit' }]);
    expect(scheduleOf(s)).toMatchObject({
      completedAt: null,
      nextDueAt: null,
      deferred: { dueAt: sampleTime(3600), until: sampleTime(3600 + 8 * 86_400 + 120) },
    });

    // A new limit meanwhile (the restart reads it): deferred once more.
    s.h.stores.catalogs.setLimit(STANDARD_PROFILE_ID, rejected(sampleTime(3600 + 9 * 86_400)));
    const again = await restart(s);
    await passAt(again, sampleTime(3600 + 8 * 86_400 + 120));
    expect(runs(again).map((r) => r.outcome)).toEqual(['deferred', 'deferred']);
    expect(scheduleOf(again)).toMatchObject({
      completedAt: null,
      deferred: { dueAt: sampleTime(3600), until: sampleTime(3600 + 9 * 86_400 + 120) },
    });
    expect(entryIds(again)).toEqual([]);

    await passAt(again, sampleTime(3600 + 9 * 86_400 + 120));
    expect(runs(again).map((r) => r.outcome)).toEqual(['deferred', 'deferred', 'started']);
    expect(runs(again).at(-1)).toMatchObject({ dueAt: sampleTime(3600) });
    expect(scheduleOf(again)).toMatchObject({
      // The pass one tick after the wall clock jumped there.
      completedAt: sampleTime(3600 + 9 * 86_400 + 150),
      nextDueAt: null,
      deferred: null,
    });
    expect(entryIds(again)).toHaveLength(1);
  });

  it('resumed after its time (also within the grace): missed, done, nothing starts', async () => {
    const paused = oncePlan({ paused: true, pausedBy: 'user', nextDueAt: null });
    const s = await setup({
      clockStart: '2026-10-15T09:02:00.000Z',
      presence: [windowClient()],
      schedules: { schedules: [paused] },
    });
    await s.h.cmd({ name: 'schedule.setPaused', scheduleId: PLAN_ID, paused: false });
    await s.settle();
    expect(runs(s)).toMatchObject([{ outcome: 'missed', missed: { count: 1, from: sampleTime(3600) } }]);
    expect(scheduleOf(s)).toMatchObject({
      paused: false,
      completedAt: '2026-10-15T09:02:00.000Z',
      nextDueAt: null,
    });
    expect(notices(s)).toMatchObject([{ kind: 'missed', scheduleIds: [PLAN_ID] }]);
    await s.advance(5 * MINUTE);
    expect(entryIds(s)).toEqual([]);
    expect(runs(s)).toHaveLength(1);
  });

  it('resumed before its time: it runs on time', async () => {
    const paused = oncePlan({ paused: true, pausedBy: 'user', nextDueAt: null });
    const s = await setup({ schedules: { schedules: [paused] } });
    await s.h.cmd({ name: 'schedule.setPaused', scheduleId: PLAN_ID, paused: false });
    expect(scheduleOf(s)?.nextDueAt).toBe(sampleTime(3600));
    await s.advance(HOUR);
    expect(runs(s)).toMatchObject([{ outcome: 'started' }]);
  });

  it('save: a new one-off time is checked; an older web keeps once and the run fields; the same time stays done', async () => {
    const done = oncePlan({
      completedAt: sampleTime(3600),
      nextDueAt: null,
      maxRuntimeMinutes: 30,
      startBelowPercent: 80,
    });
    const s = await setup({ clockStart: '2026-10-15T10:00:00.000Z', schedules: { schedules: [done] } });

    // An older web sends no stage-2 fields (and a recurrence of its own): everything stays.
    const old = await s.h.cmd({ name: 'schedule.save', schedule: input({ id: PLAN_ID, name: 'Renamed' }) });
    expect(old).toEqual({ scheduleId: PLAN_ID, nextDueAt: null });
    expect(scheduleOf(s)).toMatchObject({
      name: 'Renamed',
      once: ONCE,
      recurrence: fallbackRecurrence(ONCE),
      maxRuntimeMinutes: 30,
      startBelowPercent: 80,
      completedAt: sampleTime(3600),
    });

    // A changed one-off time must lie ahead (at most 365 days).
    expect(
      await s.h.cmdError({
        name: 'schedule.save',
        schedule: input({ id: PLAN_ID, once: { date: '2026-10-15', time: '09:30' } }),
      }),
    ).toEqual(makeError('VALIDATION_FAILED', { field: 'once', reason: 'past' }));
    expect(
      await s.h.cmdError({
        name: 'schedule.save',
        schedule: input({ id: PLAN_ID, once: { date: '2027-10-20', time: '09:00' } }),
      }),
    ).toEqual(makeError('VALIDATION_FAILED', { field: 'once', reason: 'too_far' }));
    expect(scheduleOf(s)?.completedAt).toBe(sampleTime(3600));

    // A new time starts over; null clears the stage-2 fields.
    const next: ScheduleOnce = { date: '2026-10-16', time: '07:30' };
    const moved = await s.h.cmd({
      name: 'schedule.save',
      schedule: input({ id: PLAN_ID, once: next, maxRuntimeMinutes: null, startBelowPercent: 60 }),
    });
    expect(moved).toEqual({ scheduleId: PLAN_ID, nextDueAt: '2026-10-16T07:30:00.000Z' });
    expect(scheduleOf(s)).toMatchObject({
      once: next,
      recurrence: fallbackRecurrence(next),
      completedAt: null,
      maxRuntimeMinutes: null,
      startBelowPercent: 60,
    });

    // once null: a recurring plan again (its recurrence from the form).
    const recurring = await s.h.cmd({ name: 'schedule.save', schedule: input({ id: PLAN_ID, once: null }) });
    expect(recurring).toEqual({ scheduleId: PLAN_ID, nextDueAt: '2026-10-16T09:00:00.000Z' });
    expect(scheduleOf(s)).toMatchObject({ once: null, completedAt: null, startBelowPercent: 60 });

    // A new one-off plan.
    const created = await s.h.cmd({
      name: 'schedule.save',
      schedule: input({ name: 'Once', once: { date: '2026-10-15', time: '12:00' } }),
    });
    expect(created.nextDueAt).toBe('2026-10-15T12:00:00.000Z');
  });

  it('"Run now" of a done plan: a manual run, the plan stays done', async () => {
    const done = oncePlan({ completedAt: sampleTime(3600), nextDueAt: null });
    const s = await setup({ clockStart: '2026-10-15T10:00:00.000Z', schedules: { schedules: [done] } });
    const { entryId } = await s.h.cmd({ name: 'schedule.runNow', scheduleId: PLAN_ID });
    expect(runs(s)).toMatchObject([{ outcome: 'manual', entryId }]);
    expect(scheduleOf(s)).toMatchObject({ completedAt: sampleTime(3600), nextDueAt: null });
  });
});

describe('extra usage and the threshold (§2 B)', () => {
  it('a reached window while extra usage is on defers (kind overage) – plans never start into paid usage', async () => {
    const s = await setup({
      stores: limitStores(fiveHour(1, sampleTime(5400), true)),
      schedules: { schedules: [plan()] },
    });
    await passAt(s, sampleTime(3600));
    expect(runs(s)).toMatchObject([
      {
        outcome: 'deferred',
        reason: 'limit',
        limitKind: 'overage',
        limitUntil: sampleTime(5400),
        limitUtilization: null,
      },
    ]);
    expect(scheduleOf(s)?.deferred).toEqual({ dueAt: sampleTime(3600), until: sampleTime(5520) });
    expect(entryIds(s)).toEqual([]);
  });

  it('the threshold: deferred, or skipped beyond the next due time (notice with the percentage)', async () => {
    const deferred = await setup({
      stores: limitStores(fiveHour(0.85, sampleTime(5400))),
      schedules: { schedules: [plan({ startBelowPercent: 80 })] },
    });
    await passAt(deferred, sampleTime(3600));
    expect(runs(deferred)).toMatchObject([
      {
        outcome: 'deferred',
        reason: 'limit',
        limitKind: 'threshold',
        limitUtilization: 0.85,
        limitUntil: sampleTime(5400),
      },
    ]);
    expect(entryIds(deferred)).toEqual([]);

    const skipped = await setup({
      stores: limitStores(fiveHour(0.9, sampleTime(3600 + 86_400))),
      presence: [windowClient()],
      schedules: { schedules: [plan({ startBelowPercent: 80 })] },
    });
    await passAt(skipped, sampleTime(3600));
    expect(runs(skipped)).toMatchObject([
      { outcome: 'skipped', reason: 'limit', limitKind: 'threshold', limitUtilization: 0.9 },
    ]);
    expect(notices(skipped)).toMatchObject([
      { kind: 'skipped', reason: 'limit', limitKind: 'threshold', thresholdPercent: 80 },
    ]);
  });

  it('the threshold: below it, an expired value or none – the run starts', async () => {
    const below = await setup({
      stores: limitStores(fiveHour(0.5, sampleTime(5400))),
      schedules: { schedules: [plan({ startBelowPercent: 80 })] },
    });
    await passAt(below, sampleTime(3600));
    expect(runs(below)).toMatchObject([{ outcome: 'started' }]);

    const expired = await setup({
      stores: limitStores(fiveHour(0.95, sampleTime(1800))),
      schedules: { schedules: [plan({ startBelowPercent: 80 })] },
    });
    await passAt(expired, sampleTime(3600));
    expect(runs(expired)).toMatchObject([{ outcome: 'started', limitKind: null }]);

    const without = await setup({
      stores: limitStores(fiveHour(0.95, sampleTime(5400))),
      schedules: { schedules: [plan()] },
    });
    await passAt(without, sampleTime(3600));
    expect(runs(without)).toMatchObject([{ outcome: 'started' }]);
  });
});

describe('the maximum run time (§2 D)', () => {
  /** A plan due in one minute with `prompt` and at most 15 minutes. */
  const limited = (prompt: string, p: Partial<Schedule> = {}): Schedule =>
    plan({ nextDueAt: sampleTime(60), prompt, maxRuntimeMinutes: 15, ...p });

  it('an unattended run still working after the maximum is stopped: history, notice, summary; the session stays', async () => {
    const s = await setup({
      presence: [windowClient()],
      schedules: { schedules: [limited('fake:long-bash')] },
    });
    await s.advance(MINUTE);
    const entryId = onlyEntry(s);
    await s.h.waitFor(() => s.h.facts(entryId).runState === 'working');
    expect(s.h.stores.registry.get(entryId)?.scheduledRun).toMatchObject({
      attended: false,
      workStartedAt: sampleTime(60),
      deadlineAt: sampleTime(60 + 15 * 60),
      stopped: null,
    });
    await s.advance(14 * MINUTE);
    expect(runs(s)[0]?.stopped).toBeNull();
    expect(s.h.facts(entryId).runState).toBe('working');

    await s.advance(MINUTE + SCHEDULE_TICK_MS);
    await s.h.waitFor(() => s.h.facts(entryId).runState !== 'working');
    await s.settle();
    const stopped = runs(s)[0]?.stopped;
    expect(stopped).toEqual({ at: expect.any(String) as unknown, minutes: 15 });
    expect(Date.parse(stopped?.at ?? '')).toBeGreaterThanOrEqual(Date.parse(sampleTime(60 + 15 * 60)));
    expect(s.h.summary(entryId).scheduledRun).toEqual({
      scheduleId: PLAN_ID,
      dueAt: sampleTime(60),
      stopped,
    });
    expect(s.h.stores.registry.get(entryId)?.scheduledRun?.stopped).toEqual(stopped);
    expect(notices(s)).toMatchObject([
      { kind: 'stopped', scheduleIds: [PLAN_ID], stoppedMinutes: 15, entryId },
    ]);
    expect(entryIds(s)).toEqual([entryId]);
    expect(s.h.summary(entryId).archived).toBe(false);
    // Once only.
    await s.advance(5 * MINUTE);
    expect(notices(s)).toHaveLength(1);
  });

  it('a `/loop` run is stopped at its deadline even between its turns', async () => {
    const s = await setup({ schedules: { schedules: [limited('/loop 5m check the build')] } });
    await s.advance(MINUTE);
    const entryId = onlyEntry(s);
    await s.h.waitFor(() => s.h.facts(entryId).runState === 'idle');
    await s.advance(15 * MINUTE + SCHEDULE_TICK_MS);
    await s.settle();
    expect(runs(s)[0]?.stopped).toMatchObject({ minutes: 15 });
    expect(s.h.summary(entryId).scheduledRun?.stopped).toMatchObject({ minutes: 15 });
  });

  it('never stopped once the user took part: an open decision, an own prompt', async () => {
    const decision = await setup({
      schedules: { schedules: [limited('fake:bash', { permissionMode: 'default' })] },
    });
    await decision.advance(MINUTE);
    const waiting = onlyEntry(decision);
    await decision.h.waitFor(() => decision.h.facts(waiting).decisions.permission === 1);
    await decision.settle();
    expect(decision.h.stores.registry.get(waiting)?.scheduledRun?.attended).toBe(true);
    await decision.advance(20 * MINUTE);
    expect(runs(decision)[0]?.stopped).toBeNull();
    expect(decision.h.facts(waiting).decisions.permission).toBe(1);

    const own = await setup({ schedules: { schedules: [limited('fake:long-bash')] } });
    await own.advance(MINUTE);
    const working = onlyEntry(own);
    await own.h.waitFor(() => own.h.facts(working).runState === 'working');
    await own.h.cmd({
      name: 'session.sendPrompt',
      entryId: working,
      prompt: { text: 'Reply with exactly: OK' },
    });
    expect(own.h.stores.registry.get(working)?.scheduledRun?.attended).toBe(true);
    await own.advance(20 * MINUTE);
    expect(runs(own)[0]?.stopped).toBeNull();
    expect(own.h.facts(working).runState).toBe('working');
  });

  it('never stopped after a prompt typed in the Claude app (Remote Control)', async () => {
    const s = await setup({ schedules: { schedules: [limited('fake:remote-prompt Is the build green?')] } });
    await s.h.cmd({ name: 'settings.update', patch: { remoteControl: { newSessions: 'on' } } });
    await s.advance(MINUTE);
    const entryId = onlyEntry(s);
    await s.h.waitFor(() => s.h.summary(entryId).remoteControl.state === 'connected');
    await s.h.waitFor(() => s.h.stores.registry.get(entryId)?.scheduledRun?.attended === true);
    const users = (await s.h.manager.loadView(entryId))?.items.flatMap((i) =>
      i.kind === 'user_message' ? [[i.source, i.text.text]] : [],
    );
    expect(users).toEqual([
      ['local', 'fake:remote-prompt Is the build green?'],
      ['remote', 'Is the build green?'],
    ]);
    await s.advance(20 * MINUTE);
    expect(runs(s)[0]?.stopped).toBeNull();
  });

  it('only reading the session does not count as taking part', async () => {
    const s = await setup({ schedules: { schedules: [limited('fake:long-bash')] } });
    await s.advance(MINUTE);
    const entryId = onlyEntry(s);
    await s.h.waitFor(() => s.h.facts(entryId).runState === 'working');
    await s.h.cmd({ name: 'session.setUnread', entryId, unread: false });
    await s.h.cmd({
      name: 'session.setDraft',
      entryId,
      draft: { text: 'later', attachments: [], pastes: [] },
    });
    expect(s.h.stores.registry.get(entryId)?.scheduledRun?.attended).toBe(false);
    await s.advance(15 * MINUTE + SCHEDULE_TICK_MS);
    await s.settle();
    expect(runs(s)[0]?.stopped).toMatchObject({ minutes: 15 });
  });

  it('the wait for a limit shifts the deadline', async () => {
    const s = await setup({ schedules: { schedules: [limited('fake:ratelimit')] } });
    await s.advance(MINUTE);
    const entryId = onlyEntry(s);
    await s.h.waitFor(() => s.h.stores.registry.get(entryId)?.continueAt !== null);
    // Limited until one minute later: the deadline moves by that minute.
    expect(s.h.stores.registry.get(entryId)).toMatchObject({
      continueAt: sampleTime(120),
      scheduledRun: { workStartedAt: sampleTime(60), deadlineAt: sampleTime(60 + 15 * 60 + 60) },
    });
  });

  it('a plan without a maximum, or one changed to none, stops nothing', async () => {
    const s = await setup({
      schedules: { schedules: [limited('fake:long-bash', { maxRuntimeMinutes: null })] },
    });
    await s.advance(MINUTE);
    const entryId = onlyEntry(s);
    await s.h.waitFor(() => s.h.facts(entryId).runState === 'working');
    expect(s.h.stores.registry.get(entryId)?.scheduledRun?.deadlineAt).toBeNull();
    await s.advance(30 * MINUTE);
    expect(s.h.facts(entryId).runState).toBe('working');

    const t = await setup({ schedules: { schedules: [limited('fake:long-bash')] } });
    await t.advance(MINUTE);
    const other = onlyEntry(t);
    await t.h.waitFor(() => t.h.facts(other).runState === 'working');
    await t.h.cmd({ name: 'schedule.save', schedule: input({ id: PLAN_ID, maxRuntimeMinutes: null }) });
    await t.advance(20 * MINUTE);
    expect(runs(t)[0]?.stopped).toBeNull();
    expect(t.h.facts(other).runState).toBe('working');
  });
});
