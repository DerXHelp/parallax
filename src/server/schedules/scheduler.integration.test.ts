/**
 * WP-160 (ADR-315/316) – the planner through the real engine (FakeBackend, memory stores, virtual clock):
 * due times, grace, gaps, clock jumps, pause, checks, write-ahead, the start queue, start failures, the
 * emergency stop, history, commands and notices. The planner's wall clock moves with the timers
 * (`advance`) or alone (`jump`).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, STANDARD_PROFILE_ID, type ClientId, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { RateLimitInfo } from '@shared/model';
import {
  HOST_COMMAND_NAMES,
  REMOTE_ALLOWED_COMMANDS,
  REMOTE_MANAGE_COMMANDS,
  type ScheduleNotification,
} from '@shared/protocol';
import {
  SAMPLE_TIME,
  sampleEntry,
  sampleId,
  sampleIntervalSchedule,
  sampleNotificationSettings,
  sampleProfile,
  sampleProjectSettings,
  sampleRateLimitInfo,
  sampleSchedule,
  sampleScheduleRun,
  sampleSettings,
  sampleTime,
} from '@shared/samples';
import type { Schedule, ScheduleInput, ScheduleRun } from '@shared/schedules';
import { createTestRepo } from '../git/testRepo';
import { createMemoryCatalogStore } from '../sessions/catalogStore';
import { createMemoryCommandCatalogStore } from '../sessions/commandCatalog';
import type { EngineTerminal } from '../sessions/entryState';
import type { NativeToasts } from '../sessions/nativeToasts';
import { createMemoryProcessStore } from '../sessions/processStore';
import { HARNESS_CWD, type HarnessStores } from '../sessions/testing/harness';
import { createMemoryStores } from '../sessions/testing/memoryStores';
import {
  createScheduleHarness,
  type ScheduleHarness,
  type ScheduleHarnessOptions,
} from '../sessions/testing/scheduleHarness';
import { CommandError, type ClientPresence } from '../sync/ports';
import { SCHEDULE_COMMAND_NAMES } from './handlers';
import { NOTICE_HOLD_MS } from './notices';
import { SCHEDULE_START_GAP_MS, SCHEDULE_TICK_MS } from './scheduler';
import { createMemoryScheduleStore } from './store';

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

/** Server restart on the same stores and clock (`offsetMs`: the time the server was off). */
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
const RELAY: ClientId = sampleId('cl', 50);
const GONE = 'D:\\work\\gone';

const PLAN = sampleSchedule({ cwd: HARNESS_CWD, prompt: 'Reply with exactly: OK' });

function plan(n: number, p: Partial<Schedule> = {}): Schedule {
  return sampleSchedule({
    id: sampleId('sc', n),
    name: `Plan ${n}`,
    cwd: HARNESS_CWD,
    prompt: 'Reply with exactly: OK',
    ...p,
  });
}

function runs(s: ScheduleHarness, id = PLAN.id): ScheduleRun[] {
  return s.store.get().runs[id] ?? [];
}

function scheduleOf(s: ScheduleHarness, id = PLAN.id): Schedule | undefined {
  return s.store.get().schedules.find((schedule) => schedule.id === id);
}

function entryIds(s: ScheduleHarness): EntryId[] {
  return s.h.manager.listSummaries().map((summary) => summary.entryId);
}

function notices(s: ScheduleHarness): ScheduleNotification[] {
  return s.h.publisher.scheduleNotices.map((n) => n.notification);
}

/** [client, kind, count, names] of every schedule notice. */
function noticeRows(s: ScheduleHarness): [ClientId, string, number, string[]][] {
  return s.h.publisher.scheduleNotices.map((n) => [
    n.clientId,
    n.notification.kind,
    n.notification.count,
    n.notification.names,
  ]);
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

function relayClient(): ClientPresence {
  return {
    clientId: RELAY,
    presence: { focused: false, visible: false, viewingEntryId: null, typing: false },
    lastFocusAt: null,
    connectedAt: new Date(SAMPLE_TIME),
    origin: 'remote',
    kind: 'relay',
  };
}

function toastDouble(): {
  toasts: NativeToasts;
  shown: { notification: ScheduleNotification; silent: boolean }[];
} {
  const shown: { notification: ScheduleNotification; silent: boolean }[] = [];
  return {
    shown,
    toasts: {
      available: () => true,
      show: () => undefined,
      clear: () => undefined,
      showSchedule: (notification, options) => {
        shown.push({ notification, silent: options.silent });
      },
      idle: () => Promise.resolve(),
    },
  };
}

const rejected = (resetsAt: string, utilization: number | null = 1): RateLimitInfo =>
  sampleRateLimitInfo({
    status: 'rejected',
    resetsAt,
    utilization,
    windows: { five_hour: { utilization, resetsAt } },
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

/** A gate the test opens (a slow folder check). */
function gate(): { wait: Promise<void>; open(): void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

/** An engine terminal whose scripts end when the test says so (worktree setup). */
function scriptTerminal() {
  const runs: { entryId: EntryId; finish(code: number | null): void }[] = [];
  let next = 1;
  const terminal: EngineTerminal = {
    openClaude: () => Promise.resolve({ kind: 'failed', error: makeError('NOT_IMPLEMENTED') }),
    claudeState: () => 'ended',
    remoteEpoch: () => 0,
    runScript: (entryId) => {
      let finish: (code: number | null) => void = () => undefined;
      const exit = new Promise<number | null>((resolve) => {
        finish = resolve;
      });
      runs.push({
        entryId,
        finish: (code) => {
          finish(code);
        },
      });
      const terminalId = `tm_${(next++).toString(16).padStart(32, '0')}`;
      return Promise.resolve({ kind: 'started', terminalId, exit });
    },
    closeEntry: () => undefined,
  };
  return { terminal, runs };
}

describe('due times', () => {
  it('starts on time: a normal session with the plan as title and `scheduledRun`', async () => {
    const s = await setup({ schedules: { schedules: [PLAN] } });
    expect(entryIds(s)).toEqual([]);
    await s.advance(HOUR - SCHEDULE_TICK_MS);
    expect(entryIds(s)).toEqual([]);
    await s.advance(SCHEDULE_TICK_MS);
    const [summary] = s.h.manager.listSummaries();
    expect(summary).toMatchObject({
      title: PLAN.name,
      cwd: HARNESS_CWD,
      permissionMode: 'auto',
      scheduledRun: { scheduleId: PLAN.id, dueAt: sampleTime(3600) },
    });
    expect(runs(s)).toMatchObject([
      { outcome: 'started', dueAt: sampleTime(3600), entryId: summary?.entryId },
    ]);
    expect(scheduleOf(s)?.nextDueAt).toBe(sampleTime(3600 + 86_400));
    expect(s.h.backend.sessions[0]?.sent[0]?.content).toEqual([{ type: 'text', text: PLAN.prompt }]);
    // The new due time reached the windows.
    expect(s.h.publisher.hostStates.at(-1)?.schedules[0]).toMatchObject({
      id: PLAN.id,
      nextDueAt: sampleTime(3600 + 86_400),
      lastRun: { outcome: 'started' },
    });
  });

  it('grace: 4:59 late still runs, 5:01 late is missed (one notice)', async () => {
    const late = await setup({ clockStart: '2026-10-15T09:04:59.000Z', schedules: { schedules: [PLAN] } });
    expect(runs(late)).toMatchObject([{ outcome: 'started', dueAt: sampleTime(3600) }]);
    expect(entryIds(late)).toHaveLength(1);
    expect(scheduleOf(late)?.nextDueAt).toBe(sampleTime(3600 + 86_400));

    const missed = await setup({
      clockStart: '2026-10-15T09:05:01.000Z',
      presence: [windowClient()],
      schedules: { schedules: [PLAN] },
    });
    expect(entryIds(missed)).toEqual([]);
    expect(runs(missed)).toMatchObject([
      {
        outcome: 'missed',
        entryId: null,
        missed: { count: 1, capped: false, from: sampleTime(3600), until: sampleTime(3600) },
      },
    ]);
    expect(scheduleOf(missed)?.nextDueAt).toBe(sampleTime(3600 + 86_400));
    expect(noticeRows(missed)).toEqual([[WINDOW, 'missed', 1, [PLAN.name]]]);
  });

  it('a gap over several due times: one record per plan, ONE notice for all plans, the newest in the grace runs', async () => {
    const interval = sampleIntervalSchedule({
      cwd: HARNESS_CWD,
      worktree: null,
      prompt: 'Reply with exactly: OK',
      nextDueAt: sampleTime(0),
    });
    const s = await setup({
      clockStart: '2026-10-15T12:03:00.000Z',
      presence: [windowClient()],
      schedules: { schedules: [interval, PLAN] },
    });
    expect(runs(s, interval.id)).toMatchObject([
      { outcome: 'missed', missed: { count: 2, from: sampleTime(0), until: sampleTime(7200) } },
      { outcome: 'started', dueAt: sampleTime(4 * 3600) },
    ]);
    expect(runs(s)).toMatchObject([{ outcome: 'missed', missed: { count: 1, from: sampleTime(3600) } }]);
    expect(scheduleOf(s, interval.id)?.nextDueAt).toBe(sampleTime(6 * 3600));
    expect(entryIds(s)).toHaveLength(1);
    expect(noticeRows(s)).toEqual([[WINDOW, 'missed', 3, ['Run the tests', PLAN.name]]]);
  });

  it('a restart after the due time: within the grace it runs, later it is missed', async () => {
    const s = await setup({ schedules: { schedules: [PLAN] } });
    const again = await restart(s, { offsetMs: HOUR + 2 * MINUTE });
    expect(runs(again)).toMatchObject([{ outcome: 'started', dueAt: sampleTime(3600) }]);

    const t = await setup({ schedules: { schedules: [PLAN] } });
    const later = await restart(t, { offsetMs: 3 * HOUR });
    expect(runs(later)).toMatchObject([{ outcome: 'missed', missed: { count: 1 } }]);
    expect(entryIds(later)).toEqual([]);
  });

  it('after sleep the next tick sees the time: within the grace it runs, later it is missed', async () => {
    const s = await setup({ schedules: { schedules: [PLAN] }, presence: [windowClient()] });
    s.jump(3 * HOUR);
    await s.advance(SCHEDULE_TICK_MS);
    expect(runs(s)).toMatchObject([{ outcome: 'missed', missed: { count: 1, from: sampleTime(3600) } }]);
    expect(noticeRows(s)).toEqual([[WINDOW, 'missed', 1, [PLAN.name]]]);

    const t = await setup({ schedules: { schedules: [PLAN] } });
    t.jump(HOUR + MINUTE);
    await t.advance(SCHEDULE_TICK_MS);
    expect(runs(t)).toMatchObject([{ outcome: 'started', dueAt: sampleTime(3600) }]);
  });

  it('a clock set back recomputes the next due time from now', async () => {
    const s = await setup({ schedules: { schedules: [PLAN] } });
    s.jump(-DAY);
    await s.advance(SCHEDULE_TICK_MS);
    expect(scheduleOf(s)?.nextDueAt).toBe(sampleTime(3600 - 86_400));
    expect(runs(s)).toEqual([]);
    await passAt(s, sampleTime(3600 - 86_400));
    expect(runs(s)).toMatchObject([{ outcome: 'started', dueAt: sampleTime(3600 - 86_400) }]);
  });

  it('nothing is written or published per tick', async () => {
    const s = await setup({ schedules: { schedules: [PLAN] } });
    const writes = s.store.writes;
    const flushes = s.store.flushes;
    const published = s.h.publisher.hostStates.length;
    await s.advance(20 * MINUTE, MINUTE);
    expect(s.store.writes).toBe(writes);
    expect(s.store.flushes).toBe(flushes);
    expect(s.h.publisher.hostStates).toHaveLength(published);
  });

  it('a plan without a due time gets one from now (written once)', async () => {
    const s = await setup({ schedules: { schedules: [{ ...PLAN, nextDueAt: null }] } });
    expect(scheduleOf(s)?.nextDueAt).toBe(sampleTime(3600));
    expect(runs(s)).toEqual([]);
  });

  it('paused: never due; resuming counts from now without missed runs', async () => {
    const s = await setup({ schedules: { schedules: [PLAN] }, presence: [windowClient()] });
    expect(await s.h.cmd({ name: 'schedule.setPaused', scheduleId: PLAN.id, paused: true })).toEqual({
      nextDueAt: null,
    });
    expect(scheduleOf(s)).toMatchObject({ paused: true, pausedBy: 'user', nextDueAt: null });
    s.jump(3 * HOUR);
    await s.advance(SCHEDULE_TICK_MS);
    expect(runs(s)).toEqual([]);
    const resumed = await s.h.cmd({ name: 'schedule.setPaused', scheduleId: PLAN.id, paused: false });
    expect(resumed).toEqual({ nextDueAt: sampleTime(3600 + 86_400) });
    expect(scheduleOf(s)).toMatchObject({ paused: false, pausedBy: null });
    await s.advance(SCHEDULE_TICK_MS);
    expect(runs(s)).toEqual([]);
    expect(notices(s)).toEqual([]);
    expect(entryIds(s)).toEqual([]);
  });
});

describe('checks before a start', () => {
  it('a previous run waiting for the user skips the due time – one notice per cause; free again, it runs', async () => {
    const interval = sampleIntervalSchedule({
      cwd: HARNESS_CWD,
      worktree: null,
      permissionMode: 'default',
      prompt: 'fake:bash',
      nextDueAt: sampleTime(60),
    });
    const s = await setup({ schedules: { schedules: [interval] }, presence: [windowClient()] });
    await s.advance(MINUTE);
    const [first] = entryIds(s);
    if (first === undefined) throw new Error('no run');
    await s.h.waitFor(() => s.h.facts(first).decisions.permission === 1);
    await passAt(s, sampleTime(7200));
    await passAt(s, sampleTime(4 * 3600));
    expect(runs(s, interval.id)).toMatchObject([
      { outcome: 'started', entryId: first },
      { outcome: 'skipped', reason: 'previous_waiting', entryId: null, dueAt: sampleTime(7200) },
      { outcome: 'skipped', reason: 'previous_waiting', dueAt: sampleTime(4 * 3600) },
    ]);
    expect(noticeRows(s)).toEqual([[WINDOW, 'skipped', 1, ['Run the tests']]]);
    expect(notices(s)[0]).toMatchObject({ reason: 'previous_waiting', scheduleIds: [interval.id] });

    // Answered, the run is done: the next due time runs.
    const [decision] = await s.h.decisions(first);
    if (decision === undefined) throw new Error('no decision');
    await s.h.cmd({
      name: 'decision.respond',
      entryId: first,
      decisionId: decision.id,
      response: { kind: 'permission', response: { behavior: 'allow', remember: null, acceptEdits: false } },
    });
    await s.h.waitFor(() => s.h.facts(first).runState === 'idle');
    await passAt(s, sampleTime(6 * 3600));
    expect(runs(s, interval.id).at(-1)).toMatchObject({ outcome: 'started', dueAt: sampleTime(6 * 3600) });
    expect(entryIds(s)).toHaveLength(2);
  });

  it('a known limit defers the start to its reset + 2 min (checked again then)', async () => {
    const s = await setup({
      stores: limitStores(rejected(sampleTime(5400))),
      schedules: { schedules: [PLAN] },
    });
    await passAt(s, sampleTime(3600));
    expect(runs(s)).toMatchObject([
      {
        outcome: 'deferred',
        reason: 'limit',
        limitUntil: sampleTime(5400),
        dueAt: sampleTime(3600),
        entryId: null,
      },
    ]);
    expect(scheduleOf(s)).toMatchObject({
      deferred: { dueAt: sampleTime(3600), until: sampleTime(5520) },
      nextDueAt: sampleTime(3600 + 86_400),
    });
    expect(entryIds(s)).toEqual([]);
    await passAt(s, sampleTime(5460));
    expect(runs(s)).toHaveLength(1);
    await passAt(s, sampleTime(5520));
    expect(runs(s)).toMatchObject([{ outcome: 'deferred' }, { outcome: 'started', dueAt: sampleTime(3600) }]);
    expect(scheduleOf(s)?.deferred).toBeNull();
    expect(s.h.manager.listSummaries()[0]?.scheduledRun).toEqual({
      scheduleId: PLAN.id,
      stopped: null,
      dueAt: sampleTime(3600),
    });
  });

  it('a limit beyond the next due time skips (one notice); stale or on an API key it starts', async () => {
    const skipped = await setup({
      stores: limitStores(rejected(sampleTime(3600 + 86_400))),
      presence: [windowClient()],
      schedules: { schedules: [PLAN] },
    });
    await passAt(skipped, sampleTime(3600));
    expect(runs(skipped)).toMatchObject([
      { outcome: 'skipped', reason: 'limit', limitUntil: sampleTime(3600 + 86_400) },
    ]);
    expect(notices(skipped)).toMatchObject([
      { kind: 'skipped', reason: 'limit', limitUntil: sampleTime(3600 + 86_400) },
    ]);

    const stale = await setup({
      stores: limitStores(rejected(sampleTime(5400), 0.2)),
      schedules: { schedules: [PLAN] },
    });
    await passAt(stale, sampleTime(3600));
    expect(runs(stale)).toMatchObject([{ outcome: 'started' }]);

    const apiKey = await setup({
      stores: limitStores(rejected(sampleTime(5400))),
      profiles: [sampleProfile({ env: { ANTHROPIC_API_KEY: 'sk-example' } })],
      schedules: { schedules: [PLAN] },
    });
    await passAt(apiKey, sampleTime(3600));
    expect(runs(apiKey)).toMatchObject([{ outcome: 'started' }]);
  });

  it('a deferred start checks again: a run started meanwhile skips it', async () => {
    const waiting = { ...PLAN, permissionMode: 'default' as const, prompt: 'fake:bash' };
    const s = await setup({
      stores: limitStores(rejected(sampleTime(5400))),
      schedules: { schedules: [waiting] },
    });
    await passAt(s, sampleTime(3600));
    expect(runs(s)).toMatchObject([{ outcome: 'deferred' }]);
    const { entryId } = await s.h.cmd({ name: 'schedule.runNow', scheduleId: PLAN.id });
    await s.h.waitFor(() => s.h.facts(entryId).decisions.permission === 1);
    await passAt(s, sampleTime(5520));
    expect(runs(s).map((r) => [r.outcome, r.reason])).toEqual([
      ['deferred', 'limit'],
      ['manual', null],
      ['skipped', 'previous_waiting'],
    ]);
    expect(scheduleOf(s)?.deferred).toBeNull();
  });

  it('a deferred start across a restart: just past its time it runs, long past it is missed', async () => {
    const s = await setup({
      stores: limitStores(rejected(sampleTime(5400))),
      schedules: { schedules: [PLAN] },
    });
    await passAt(s, sampleTime(3600));
    const again = await restart(s, { offsetMs: Date.parse(sampleTime(5580)) - s.now().getTime() });
    expect(runs(again)).toMatchObject([
      { outcome: 'deferred' },
      { outcome: 'started', dueAt: sampleTime(3600) },
    ]);

    const t = await setup({
      stores: limitStores(rejected(sampleTime(5400))),
      schedules: { schedules: [PLAN] },
    });
    await passAt(t, sampleTime(3600));
    const later = await restart(t, { offsetMs: Date.parse(sampleTime(5520 + 8 * 60)) - t.now().getTime() });
    expect(runs(later)).toMatchObject([
      { outcome: 'deferred' },
      { outcome: 'missed', missed: { count: 1, from: sampleTime(3600), until: sampleTime(3600) } },
    ]);
    expect(scheduleOf(later)?.deferred).toBeNull();
    expect(entryIds(later)).toEqual([]);
  });
});

describe('write-ahead', () => {
  it('the `queued` record is on disk before the engine is called', async () => {
    const store = createMemoryScheduleStore({ schedules: [{ ...PLAN, nextDueAt: sampleTime(60) }] });
    const seen: { outcome: string | undefined; flushes: number }[] = [];
    const s = await setup({
      scheduleStore: store,
      checkCwd: () => {
        seen.push({ outcome: store.get().runs[PLAN.id]?.at(-1)?.outcome, flushes: store.flushes });
        return Promise.resolve();
      },
    });
    const before = store.flushes;
    await s.advance(MINUTE);
    expect(seen[0]?.outcome).toBe('queued');
    expect(seen[0]?.flushes).toBeGreaterThan(before);
    expect(runs(s)).toMatchObject([{ outcome: 'started' }]);
  });

  it('a `queued` record whose session exists becomes `started`', async () => {
    const run = sampleScheduleRun({ outcome: 'queued', dueAt: sampleTime(-600), entryId: null });
    const entry = sampleEntry({
      cwd: HARNESS_CWD,
      scheduledRun: {
        scheduleId: PLAN.id,
        runId: run.id,
        dueAt: run.dueAt,
        autoContinues: 0,
        autoContinueEnded: false,
        attended: false,
        workStartedAt: null,
        deadlineAt: null,
        stopped: null,
      },
    });
    const s = await setup({
      seed: { entries: [entry] },
      schedules: { schedules: [PLAN], runs: { [PLAN.id]: [run] } },
    });
    expect(runs(s)).toMatchObject([{ id: run.id, outcome: 'started', entryId: entry.id }]);
    expect(entryIds(s)).toEqual([entry.id]);
  });

  it('a `queued` record without a session starts within the grace (same record), else it is missed', async () => {
    const run = sampleScheduleRun({ outcome: 'queued', dueAt: sampleTime(-120), entryId: null });
    const s = await setup({ schedules: { schedules: [PLAN], runs: { [PLAN.id]: [run] } } });
    const [entryId] = entryIds(s);
    if (entryId === undefined) throw new Error('no run');
    expect(runs(s)).toMatchObject([{ id: run.id, outcome: 'started', entryId, dueAt: sampleTime(-120) }]);
    expect(s.h.summary(entryId).scheduledRun).toEqual({
      scheduleId: PLAN.id,
      dueAt: sampleTime(-120),
      stopped: null,
    });

    const old = sampleScheduleRun({ outcome: 'queued', dueAt: sampleTime(-600), entryId: null });
    const t = await setup({ schedules: { schedules: [PLAN], runs: { [PLAN.id]: [old] } } });
    expect(runs(t)).toMatchObject([
      { id: old.id, outcome: 'missed', missed: { count: 1, from: sampleTime(-600) } },
    ]);
    expect(entryIds(t)).toEqual([]);
  });

  it('a `queued` record of a paused plan is dropped; histories of unknown plans go', async () => {
    const run = sampleScheduleRun({ outcome: 'queued', dueAt: sampleTime(-60), entryId: null });
    const unknown = sampleId('sc', 77);
    const s = await setup({
      schedules: {
        schedules: [{ ...PLAN, paused: true, pausedBy: 'user', nextDueAt: null }],
        runs: { [PLAN.id]: [run], [unknown]: [sampleScheduleRun()] },
      },
    });
    expect(runs(s)).toEqual([]);
    expect(s.store.get().runs[unknown]).toBeUndefined();
    expect(entryIds(s)).toEqual([]);
  });
});

describe('the start queue', () => {
  it('several due starts go one after another, 30 s apart', async () => {
    const plans = [1, 2, 3].map((n) => plan(n, { nextDueAt: sampleTime(60) }));
    const s = await setup({ schedules: { schedules: plans } });
    await s.advance(MINUTE);
    expect(entryIds(s)).toHaveLength(1);
    expect(plans.map((p) => runs(s, p.id)[0]?.outcome)).toEqual(['started', 'queued', 'queued']);
    await s.advance(SCHEDULE_START_GAP_MS);
    expect(entryIds(s)).toHaveLength(2);
    await s.advance(SCHEDULE_START_GAP_MS);
    expect(plans.map((p) => runs(s, p.id)[0]?.outcome)).toEqual(['started', 'started', 'started']);
    expect(
      s.h.manager
        .listSummaries()
        .map((summary) => summary.createdAt)
        .sort(),
    ).toEqual([sampleTime(60), sampleTime(90), sampleTime(120)]);
  });

  it('pausing, a new time or deleting a plan drops its queued start (and its record)', async () => {
    const plans = [1, 2, 3, 4].map((n) => plan(n, { nextDueAt: sampleTime(60) }));
    const s = await setup({ schedules: { schedules: plans } });
    await s.advance(MINUTE);
    const [, b, c, d] = plans as [Schedule, Schedule, Schedule, Schedule];
    expect(runs(s, b.id)).toMatchObject([{ outcome: 'queued' }]);
    await s.h.cmd({ name: 'schedule.setPaused', scheduleId: b.id, paused: true });
    const {
      id: _id,
      createdAt: _c,
      updatedAt: _u,
      nextDueAt: _n,
      deferred: _d,
      problemsSeenAt: _p,
      pausedBy: _b,
      ...fields
    } = c;
    const edited = await s.h.cmd({
      name: 'schedule.save',
      schedule: {
        ...fields,
        id: c.id,
        recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6], times: ['09:00'] },
      },
    });
    expect(edited.nextDueAt).toBe(sampleTime(3600));
    await s.h.cmd({ name: 'schedule.delete', scheduleId: d.id });
    await s.advance(3 * MINUTE);
    expect(entryIds(s)).toHaveLength(1);
    expect(runs(s, b.id)).toEqual([]);
    expect(runs(s, c.id)).toEqual([]);
    expect(scheduleOf(s, d.id)).toBeUndefined();
    expect(s.store.get().runs[d.id]).toBeUndefined();
  });

  it('WP-167: a renamed plan keeps its queued start; it runs with the new prompt', async () => {
    const plans = [1, 2].map((n) => plan(n, { nextDueAt: sampleTime(60) }));
    const s = await setup({ schedules: { schedules: plans } });
    await s.advance(MINUTE);
    const [, b] = plans as [Schedule, Schedule];
    expect(runs(s, b.id)).toMatchObject([{ outcome: 'queued' }]);
    const { recurrence, cwd, profileId } = b;
    await s.h.cmd({
      name: 'schedule.save',
      schedule: input({ id: b.id, name: 'Renamed', prompt: 'New prompt', recurrence, cwd, profileId }),
    });
    await s.advance(SCHEDULE_START_GAP_MS);
    expect(runs(s, b.id)).toMatchObject([{ outcome: 'started' }]);
    expect(s.h.manager.listSummaries()).toHaveLength(2);
    const entryId = runs(s, b.id)[0]?.entryId ?? '';
    expect(JSON.stringify(s.h.session(entryId).sent)).toContain('New prompt');
  });

  it('a tick during a slow start never starts the plan twice; "Run now" meanwhile runs beside it', async () => {
    const slow = gate();
    let checks = 0;
    const s = await setup({
      schedules: { schedules: [{ ...PLAN, nextDueAt: sampleTime(30) }] },
      checkCwd: async () => {
        checks += 1;
        await slow.wait;
      },
    });
    s.timers.advance(SCHEDULE_TICK_MS);
    await s.h.settle();
    expect(checks).toBe(1);
    for (let i = 0; i < 4; i += 1) {
      s.timers.advance(SCHEDULE_TICK_MS);
      await s.h.settle();
    }
    expect(checks).toBe(1);
    expect(runs(s)).toMatchObject([{ outcome: 'queued' }]);
    const manual = s.h.cmd({ name: 'schedule.runNow', scheduleId: PLAN.id });
    await s.h.settle();
    expect(checks).toBe(2);
    slow.open();
    const { entryId } = await manual;
    await s.settle();
    expect(runs(s).map((r) => r.outcome)).toEqual(['started', 'manual']);
    expect(runs(s)[1]?.entryId).toBe(entryId);
    expect(entryIds(s)).toHaveLength(2);
  });
});

describe('start failures', () => {
  it('folder, profile, mode, worktree outside a repository, status error → failed, one notice each', async () => {
    const plans = [
      plan(1, { cwd: GONE, nextDueAt: sampleTime(60) }),
      plan(2, { profileId: sampleId('pf', 9), nextDueAt: sampleTime(60) }),
      plan(3, { permissionMode: 'bypassPermissions', nextDueAt: sampleTime(60) }),
      plan(4, { worktree: {}, nextDueAt: sampleTime(60) }),
    ];
    const s = await setup({
      presence: [windowClient()],
      schedules: { schedules: plans },
      checkCwd: (cwd) =>
        cwd === GONE
          ? Promise.reject(new CommandError(makeError('CWD_NOT_FOUND', { path: cwd })))
          : Promise.resolve(),
    });
    await s.advance(MINUTE + 3 * SCHEDULE_START_GAP_MS);
    expect(
      plans.map((p) => [runs(s, p.id)[0]?.outcome, runs(s, p.id)[0]?.entryId, runs(s, p.id)[0]?.error?.code]),
    ).toEqual([
      ['failed', null, 'CWD_NOT_FOUND'],
      ['failed', null, 'PROFILE_NOT_FOUND'],
      ['failed', null, 'MODE_NOT_ALLOWED'],
      ['failed', null, 'NOT_A_GIT_REPO'],
    ]);
    expect(entryIds(s)).toEqual([]);
    expect(noticeRows(s)).toEqual(plans.map((p) => [WINDOW, 'failed', 1, [p.name]]));
  });

  it('a failed start (status error) is recorded as failed with its session', async () => {
    const s = await setup({ schedules: { schedules: [{ ...PLAN, nextDueAt: sampleTime(60) }] } });
    s.h.claude.setLaunchError(makeError('CLAUDE_NOT_FOUND'));
    await s.advance(MINUTE);
    expect(runs(s)).toMatchObject([{ outcome: 'failed', error: { code: 'CLAUDE_NOT_FOUND' } }]);
    expect(runs(s)[0]?.entryId).not.toBeNull();
  });

  it('a worktree run: the next free branch name; a failed setup is notified once', async () => {
    const repo = await createTestRepo();
    await repo.git(['branch', 'scheduled/check-dependencies-20261015-0801']);
    const { terminal, runs: scripts } = scriptTerminal();
    const worktreePlan = { ...PLAN, cwd: repo.root, worktree: {}, nextDueAt: sampleTime(60) };
    const s = await setup({ terminal, presence: [windowClient()], schedules: { schedules: [worktreePlan] } });
    await s.h.cmd({
      name: 'settings.update',
      patch: { projects: { [repo.root]: sampleProjectSettings({ setup: 'exit 3', ports: false }) } },
    });
    await s.advance(MINUTE);
    const [entryId] = entryIds(s);
    if (entryId === undefined) throw new Error('no run');
    expect(s.h.stores.registry.get(entryId)?.worktree?.branch).toBe(
      'scheduled/check-dependencies-20261015-0801-2',
    );
    await s.h.waitFor(() => scripts.length === 1, 20_000);
    scripts[0]?.finish(3);
    await s.h.waitFor(() => s.h.summary(entryId).worktreeSetup?.state === 'failed', 20_000);
    await s.advance(SCHEDULE_TICK_MS);
    await s.advance(SCHEDULE_TICK_MS);
    expect(noticeRows(s)).toEqual([[WINDOW, 'failed', 1, [PLAN.name]]]);
    expect(runs(s)).toMatchObject([{ outcome: 'started', entryId }]);
  });
});

describe('sessions of a plan', () => {
  it('Entry.scheduledRun is written at once and survives a restart; deleting the plan leaves its sessions', async () => {
    const s = await setup({ schedules: { schedules: [{ ...PLAN, nextDueAt: sampleTime(60) }] } });
    await s.advance(MINUTE);
    const [entryId] = entryIds(s);
    if (entryId === undefined) throw new Error('no run');
    const [run] = runs(s);
    expect(s.h.stores.registry.get(entryId)?.scheduledRun).toEqual({
      scheduleId: PLAN.id,
      runId: run?.id,
      dueAt: sampleTime(60),
      autoContinues: 0,
      autoContinueEnded: false,
      attended: false,
      // WP-161: its first `working`; the plan has no maximum run time (no deadline).
      workStartedAt: expect.any(String) as unknown,
      deadlineAt: null,
      stopped: null,
    });
    const again = await restart(s);
    expect(again.h.summary(entryId).scheduledRun).toEqual({
      scheduleId: PLAN.id,
      dueAt: sampleTime(60),
      stopped: null,
    });
    expect(runs(again)).toMatchObject([{ outcome: 'started', entryId }]);

    await again.h.cmd({ name: 'schedule.delete', scheduleId: PLAN.id });
    expect(again.store.get()).toMatchObject({ schedules: [], runs: {} });
    expect(entryIds(again)).toEqual([entryId]);
    expect(again.h.summary(entryId).scheduledRun).toEqual({
      scheduleId: PLAN.id,
      dueAt: sampleTime(60),
      stopped: null,
    });
  });

  it(`the history keeps the newest ${LIMITS.scheduleRunsMax} runs`, async () => {
    const history = Array.from({ length: LIMITS.scheduleRunsMax }, (_, i) =>
      sampleScheduleRun({ id: sampleId('sr', i + 1), outcome: 'skipped', reason: 'limit', entryId: null }),
    );
    const s = await setup({
      schedules: { schedules: [{ ...PLAN, nextDueAt: sampleTime(60) }], runs: { [PLAN.id]: history } },
    });
    await s.advance(MINUTE);
    expect(runs(s)).toHaveLength(LIMITS.scheduleRunsMax);
    expect(runs(s)[0]?.id).toBe(sampleId('sr', 2));
    expect(runs(s).at(-1)).toMatchObject({ outcome: 'started' });
  });
});

describe('emergency stop', () => {
  it('pauses every plan (stop), drops queued and deferred starts, writes at once; resumed by hand', async () => {
    const plans = [
      plan(1, { nextDueAt: sampleTime(60) }),
      plan(2, { nextDueAt: sampleTime(60) }),
      plan(3, { deferred: { dueAt: sampleTime(-60), until: sampleTime(600) } }),
      plan(4, { paused: true, pausedBy: 'user', nextDueAt: null }),
    ];
    const s = await setup({ schedules: { schedules: plans } });
    await s.advance(MINUTE);
    expect(runs(s, sampleId('sc', 2))).toMatchObject([{ outcome: 'queued' }]);
    const flushes = s.store.flushes;
    await s.h.manager.stopWork();
    expect(s.store.flushes).toBeGreaterThan(flushes);
    expect(s.store.get().schedules.map((p) => [p.paused, p.pausedBy, p.nextDueAt, p.deferred])).toEqual([
      [true, 'stop', null, null],
      [true, 'stop', null, null],
      [true, 'stop', null, null],
      [true, 'user', null, null],
    ]);
    expect(runs(s, sampleId('sc', 2))).toEqual([]);
    expect(s.h.publisher.hostStates.at(-1)?.schedules.every((p) => p.paused)).toBe(true);
    await s.advance(15 * MINUTE, MINUTE);
    expect(entryIds(s)).toHaveLength(1);

    await s.h.cmd({ name: 'schedule.setAllPaused', paused: false });
    expect(s.store.get().schedules.map((p) => [p.paused, p.pausedBy, p.nextDueAt])).toEqual(
      plans.map(() => [false, null, sampleTime(3600)]),
    );
  });

  it('editing a plan paused by the stop keeps `stop`', async () => {
    const stopped = plan(1, { paused: true, pausedBy: 'stop', nextDueAt: null });
    const s = await setup({ schedules: { schedules: [stopped] } });
    // WP-167: also from a form that was opened before the stop (it still says "not paused").
    await s.h.cmd({ name: 'schedule.save', schedule: input({ id: stopped.id, paused: false }) });
    expect(scheduleOf(s, stopped.id)).toMatchObject({
      paused: true,
      pausedBy: 'stop',
      name: 'Nightly check',
    });
  });
});

describe('commands', () => {
  it('save, get, edit, markSeen, delete – HostState.schedules and timeZone follow', async () => {
    const s = await setup();
    const saved = await s.h.cmd({ name: 'schedule.save', schedule: input() });
    expect(saved).toEqual({
      scheduleId: expect.stringMatching(/^sc_[0-9a-f]{32}$/) as string,
      nextDueAt: sampleTime(3600),
    });
    const state = s.h.publisher.hostStates.at(-1);
    expect(state?.timeZone).toBe('UTC');
    expect(state?.schedules).toMatchObject([
      {
        id: saved.scheduleId,
        name: 'Nightly check',
        promptPreview: 'Check the build',
        lastRun: null,
        problems: 0,
      },
    ]);
    const got = await s.h.cmd({ name: 'schedule.get', scheduleId: saved.scheduleId });
    expect(got).toMatchObject({
      schedule: { prompt: 'Check the build', createdAt: sampleTime(), paused: false },
      runs: [],
    });

    s.jump(MINUTE);
    const edited = await s.h.cmd({
      name: 'schedule.save',
      schedule: input({ id: saved.scheduleId, name: 'Renamed', paused: true }),
    });
    // WP-167: only `schedule.setPaused` pauses or resumes an existing plan.
    expect(edited).toEqual({ scheduleId: saved.scheduleId, nextDueAt: sampleTime(3600) });
    expect(scheduleOf(s, saved.scheduleId)).toMatchObject({
      name: 'Renamed',
      paused: false,
      pausedBy: null,
      createdAt: sampleTime(),
      updatedAt: sampleTime(60),
    });
    await s.h.cmd({ name: 'schedule.markSeen', scheduleId: saved.scheduleId });
    expect(scheduleOf(s, saved.scheduleId)?.problemsSeenAt).toBe(sampleTime(60));
    await s.h.cmd({ name: 'schedule.delete', scheduleId: saved.scheduleId });
    expect(s.h.publisher.hostStates.at(-1)?.schedules).toEqual([]);
  });

  it('refusals: unknown plan, folder, profile, mode, worktree outside a repository', async () => {
    const s = await setup({
      checkCwd: (cwd) =>
        cwd === GONE
          ? Promise.reject(new CommandError(makeError('CWD_NOT_FOUND', { path: cwd })))
          : Promise.resolve(),
    });
    const missing = sampleId('sc', 99);
    const notFound = makeError('SCHEDULE_NOT_FOUND', { scheduleId: missing });
    expect(await s.h.cmdError({ name: 'schedule.save', schedule: input({ id: missing }) })).toEqual(notFound);
    expect(await s.h.cmdError({ name: 'schedule.get', scheduleId: missing })).toEqual(notFound);
    expect(await s.h.cmdError({ name: 'schedule.delete', scheduleId: missing })).toEqual(notFound);
    expect(await s.h.cmdError({ name: 'schedule.setPaused', scheduleId: missing, paused: true })).toEqual(
      notFound,
    );
    expect(await s.h.cmdError({ name: 'schedule.runNow', scheduleId: missing })).toEqual(notFound);
    expect(await s.h.cmdError({ name: 'schedule.markSeen', scheduleId: missing })).toEqual(notFound);
    expect(await s.h.cmdError({ name: 'schedule.save', schedule: input({ cwd: GONE }) })).toMatchObject({
      code: 'CWD_NOT_FOUND',
    });
    expect(
      await s.h.cmdError({ name: 'schedule.save', schedule: input({ profileId: sampleId('pf', 9) }) }),
    ).toMatchObject({
      code: 'PROFILE_NOT_FOUND',
    });
    expect(
      await s.h.cmdError({ name: 'schedule.save', schedule: input({ permissionMode: 'bypassPermissions' }) }),
    ).toMatchObject({
      code: 'MODE_NOT_ALLOWED',
    });
    expect(await s.h.cmdError({ name: 'schedule.save', schedule: input({ worktree: {} }) })).toEqual(
      makeError('NOT_A_GIT_REPO', { path: HARNESS_CWD }),
    );
    expect(s.store.get().schedules).toEqual([]);
  });

  it(`at most ${LIMITS.schedulesMax} plans; editing one still works`, async () => {
    const plans = Array.from({ length: LIMITS.schedulesMax }, (_, i) => plan(i + 1));
    const s = await setup({ schedules: { schedules: plans } });
    expect(await s.h.cmdError({ name: 'schedule.save', schedule: input() })).toEqual(
      makeError('SCHEDULE_LIMIT_REACHED', { max: LIMITS.schedulesMax }),
    );
    await s.h.cmd({ name: 'schedule.save', schedule: input({ id: sampleId('sc', 1) }) });
    expect(scheduleOf(s, sampleId('sc', 1))?.name).toBe('Nightly check');
  });

  it('runNow: manual, also when paused, without the checks; a failed start answers with its error (no notice)', async () => {
    const s = await setup({
      stores: limitStores(rejected(sampleTime(5400))),
      presence: [windowClient()],
      schedules: {
        schedules: [{ ...PLAN, paused: true, pausedBy: 'user', nextDueAt: null }, plan(2, { cwd: GONE })],
      },
      checkCwd: (cwd) =>
        cwd === GONE
          ? Promise.reject(new CommandError(makeError('CWD_NOT_FOUND', { path: cwd })))
          : Promise.resolve(),
    });
    const { entryId } = await s.h.cmd({ name: 'schedule.runNow', scheduleId: PLAN.id });
    expect(runs(s)).toMatchObject([{ outcome: 'manual', entryId, dueAt: sampleTime() }]);
    expect(s.h.summary(entryId)).toMatchObject({ title: PLAN.name, scheduledRun: { scheduleId: PLAN.id } });
    expect(scheduleOf(s)?.paused).toBe(true);
    expect(await s.h.cmdError({ name: 'schedule.runNow', scheduleId: sampleId('sc', 2) })).toMatchObject({
      code: 'CWD_NOT_FOUND',
    });
    expect(runs(s, sampleId('sc', 2))).toMatchObject([{ outcome: 'failed', entryId: null }]);
    expect(notices(s)).toEqual([]);
  });

  it('the remote lists: a paired computer reads and starts, managing needs the higher level', () => {
    const allowed: readonly string[] = REMOTE_ALLOWED_COMMANDS;
    const manage: readonly string[] = REMOTE_MANAGE_COMMANDS;
    const host: readonly string[] = HOST_COMMAND_NAMES;
    for (const name of SCHEDULE_COMMAND_NAMES) expect(host).toContain(name);
    for (const name of ['schedule.get', 'schedule.runNow', 'schedule.markSeen'])
      expect(allowed).toContain(name);
    for (const name of ['schedule.save', 'schedule.delete', 'schedule.setPaused', 'schedule.setAllPaused']) {
      expect(allowed).not.toContain(name);
      expect(manage).toContain(name);
    }
  });
});

describe('notices through the manager', () => {
  it('the first minute after the start waits for a window; one connecting gets the notice', async () => {
    const { toasts, shown } = toastDouble();
    const s = await setup({
      clockStart: '2026-10-15T11:00:00.000Z',
      toasts,
      schedules: { schedules: [PLAN] },
    });
    expect(runs(s)).toMatchObject([{ outcome: 'missed' }]);
    expect(notices(s)).toEqual([]);
    await s.advance(10_000, 2_000);
    expect(notices(s)).toEqual([]);
    s.h.publisher.setPresence([windowClient()]);
    await s.advance(2_000, 2_000);
    expect(noticeRows(s)).toEqual([[WINDOW, 'missed', 1, [PLAN.name]]]);
    expect(shown).toEqual([]);
  });

  it('nobody connects: after the hold the native toast (with the sound of the event error)', async () => {
    const { toasts, shown } = toastDouble();
    const s = await setup({
      clockStart: '2026-10-15T11:00:00.000Z',
      toasts,
      schedules: { schedules: [PLAN] },
    });
    await s.advance(NOTICE_HOLD_MS - 2_000, 2_000);
    expect(shown).toEqual([]);
    await s.advance(2_000, 2_000);
    expect(shown).toMatchObject([
      { notification: { kind: 'missed', delivery: 'system', windowNotified: false }, silent: false },
    ]);
    expect(notices(s)).toEqual([]);
  });

  it('the watcher of the controlling computer gets it (system), no local toast', async () => {
    const { toasts, shown } = toastDouble();
    const s = await setup({
      clockStart: '2026-10-15T11:00:00.000Z',
      toasts,
      presence: [relayClient()],
      schedules: { schedules: [PLAN] },
    });
    expect(s.h.publisher.scheduleNotices).toMatchObject([
      { clientId: RELAY, notification: { kind: 'missed', delivery: 'system', windowNotified: false } },
    ]);
    expect(shown).toEqual([]);
  });

  it('"Do not disturb" and the toast of event error off: only the hint in the window, never a toast', async () => {
    for (const notifications of [
      sampleNotificationSettings({ doNotDisturb: true }),
      sampleNotificationSettings({
        events: {
          ...sampleNotificationSettings().events,
          error: { toast: false, sound: true, soundId: 'alert' },
        },
      }),
    ]) {
      const { toasts, shown } = toastDouble();
      const s = await setup({
        clockStart: '2026-10-15T11:00:00.000Z',
        toasts,
        presence: [windowClient()],
        seed: { settings: sampleSettings({ notifications }) },
        schedules: { schedules: [PLAN] },
      });
      expect(s.h.publisher.scheduleNotices).toMatchObject([
        { clientId: WINDOW, notification: { delivery: 'in_app' } },
      ]);
      expect(shown).toEqual([]);
    }
  });

  it('muted projects get no notice, the history still records', async () => {
    const s = await setup({
      clockStart: '2026-10-15T11:00:00.000Z',
      presence: [windowClient()],
      seed: {
        settings: sampleSettings({
          notifications: sampleNotificationSettings({ mutedProjects: [HARNESS_CWD] }),
        }),
      },
      schedules: { schedules: [PLAN] },
    });
    expect(runs(s)).toMatchObject([{ outcome: 'missed' }]);
    expect(notices(s)).toEqual([]);
  });
});
