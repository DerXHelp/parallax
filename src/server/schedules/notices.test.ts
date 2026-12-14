import { describe, expect, it } from 'vitest';
import { LIMITS, LOCAL_HOST_ID, type HostId } from '@shared/common';
import type { Entry, Settings } from '@shared/model';
import { WIN32_PATHS } from '@shared/paths';
import {
  SAMPLE_TIME,
  sampleId,
  sampleNotificationSettings,
  sampleSchedule,
  sampleSettings,
  sampleTime,
  sampleWorktreeRef,
} from '@shared/samples';
import type { ScheduleId } from '@shared/schedules';
import type { HostNotice } from '../sessions/manager';
import { createManualTimers } from '../sessions/lib/timers';
import { createScheduleNotices, NOTICE_HOLD_MS, type ScheduleNoticesOptions } from './notices';

const silent = { debug: () => undefined, info: () => undefined };

function setup(
  options: Partial<Omit<ScheduleNoticesOptions, 'runs'>> & {
    muted?: string[];
    runs?: Record<string, Pick<Entry, 'cwd' | 'worktree'>[]>;
  } = {},
) {
  const { muted, runs, ...p } = options;
  const timers = createManualTimers();
  const delivered: HostNotice[] = [];
  const state = {
    audience: true,
    settings: sampleSettings({ notifications: sampleNotificationSettings({ mutedProjects: muted ?? [] }) }),
  };
  let n = 0;
  const notices = createScheduleNotices({
    deliver: (notice) => delivered.push(notice),
    audience: () => state.audience,
    settings: (): Settings => state.settings,
    runs: (id: ScheduleId) => runs?.[id] ?? [],
    now: () => new Date(Date.parse(SAMPLE_TIME) + timers.elapsed()),
    timers,
    log: silent,
    newId: () => `notice-${(n += 1)}`,
    rules: WIN32_PATHS,
    ...p,
  });
  return { notices, delivered, timers, state };
}

const A = sampleSchedule({ id: sampleId('sc', 1), name: 'Plan A', cwd: 'D:\\work\\a' });
const B = sampleSchedule({ id: sampleId('sc', 2), name: 'Plan B', cwd: 'D:\\work\\b' });

describe('missed (WP-160 §4.10)', () => {
  it('one notice for all plans of a gap: the count over all, the names of the first five', () => {
    const { notices, delivered } = setup();
    const many = Array.from({ length: 7 }, (_, i) =>
      sampleSchedule({ id: sampleId('sc', 10 + i), name: `Plan ${i}` }),
    );
    notices.missed([
      { schedule: A, count: 3 },
      { schedule: B, count: 2 },
      ...many.map((schedule) => ({ schedule, count: 1 })),
    ]);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      kind: 'missed',
      count: 12,
      at: SAMPLE_TIME,
      scheduleIds: [A.id, B.id, ...many.map((s) => s.id)],
      names: ['Plan A', 'Plan B', 'Plan 0', 'Plan 1', 'Plan 2'],
      reason: null,
    });
    expect(delivered[0]?.names).toHaveLength(LIMITS.scheduleNoticeNamesMax);
  });

  it('caps the count, never below 1, nothing for an empty gap', () => {
    const { notices, delivered } = setup();
    notices.missed([]);
    notices.missed([{ schedule: A, count: LIMITS.scheduleMissedCountMax + 5 }]);
    notices.missed([{ schedule: A, count: 0 }]);
    expect(delivered.map((d) => d.count)).toEqual([LIMITS.scheduleMissedCountMax, 1]);
  });
});

describe('skipped', () => {
  const busy = {
    reason: 'previous_working' as const,
    since: sampleTime(-60),
    limitUntil: null,
    cause: `run:${sampleId('en', 1)}`,
  };

  it('only the first time per plan and cause; a new cause or a successful start reports again', () => {
    const { notices, delivered } = setup();
    notices.skipped(A, busy);
    notices.skipped(A, busy);
    notices.skipped(B, busy);
    expect(delivered.map((d) => [d.kind, d.scheduleIds[0], d.reason, d.since])).toEqual([
      ['skipped', A.id, 'previous_working', sampleTime(-60)],
      ['skipped', B.id, 'previous_working', sampleTime(-60)],
    ]);
    notices.skipped(A, {
      reason: 'limit',
      since: null,
      limitUntil: sampleTime(600),
      cause: `limit:${sampleTime(600)}`,
    });
    expect(delivered.at(-1)).toMatchObject({ reason: 'limit', limitUntil: sampleTime(600) });
    notices.resetSkips(A.id);
    notices.skipped(A, busy);
    expect(delivered).toHaveLength(4);
    notices.forget(B.id);
    notices.skipped(B, busy);
    expect(delivered).toHaveLength(5);
  });
});

describe('muted projects', () => {
  it('drop out by the folder of the plan or the repository of its runs (case-insensitive on Windows)', () => {
    const repo = sampleWorktreeRef({ repoRoot: 'D:\\work\\repo' });
    const { notices, delivered } = setup({
      muted: ['d:\\WORK\\a', 'D:\\work\\repo'],
      runs: { [B.id]: [{ cwd: repo.path, worktree: repo }] },
    });
    notices.failed(A);
    notices.failed(B);
    notices.missed([
      { schedule: A, count: 2 },
      { schedule: B, count: 1 },
    ]);
    const c = sampleSchedule({ id: sampleId('sc', 3), name: 'Plan C', cwd: 'D:\\work\\c' });
    notices.missed([
      { schedule: A, count: 2 },
      { schedule: c, count: 1 },
    ]);
    expect(delivered.map((d) => [d.kind, d.count, d.names])).toEqual([['missed', 1, ['Plan C']]]);
  });

  it('a muted skip still counts as reported (no notice after unmuting for the same cause)', () => {
    const s = setup({ muted: ['D:\\work\\a'] });
    const cause = { reason: 'previous_waiting' as const, since: null, limitUntil: null, cause: 'run:x' };
    s.notices.skipped(A, cause);
    s.state.settings = sampleSettings();
    s.notices.skipped(A, cause);
    expect(s.delivered).toEqual([]);
  });
});

describe('projects hidden while presenting (WP-164)', () => {
  const presenting = (active: boolean, paths: string[], hostId: HostId = LOCAL_HOST_ID): Settings =>
    sampleSettings({ presentation: { active, hiddenProjects: paths.map((path) => ({ hostId, path })) } });

  it('drop out like muted ones while active – by the folder of the plan or the repository of its runs', () => {
    const repo = sampleWorktreeRef({ repoRoot: 'D:\\work\\repo' });
    const s = setup({ runs: { [B.id]: [{ cwd: repo.path, worktree: repo }] } });
    s.state.settings = presenting(true, ['d:\\WORK\\a', 'D:\\work\\repo']);
    s.notices.failed(A);
    s.notices.failed(B);
    const c = sampleSchedule({ id: sampleId('sc', 3), name: 'Plan C', cwd: 'D:\\work\\c' });
    s.notices.missed([
      { schedule: A, count: 2 },
      { schedule: c, count: 1 },
    ]);
    s.notices.stopped(A, { entryId: sampleId('en', 7), minutes: 60 });
    expect(s.delivered.map((d) => [d.kind, d.names])).toEqual([['missed', ['Plan C']]]);
  });

  it('inactive, or hidden on another computer: unchanged', () => {
    const s = setup();
    s.state.settings = presenting(false, ['D:\\work\\a']);
    s.notices.failed(A);
    s.state.settings = presenting(true, ['D:\\work\\a'], 'computer-b');
    s.notices.failed(A);
    expect(s.delivered.map((d) => [d.kind, d.scheduleIds[0]])).toEqual([
      ['failed', A.id],
      ['failed', A.id],
    ]);
  });
});

describe('hold after the start', () => {
  it('waits for a window or a watcher up to the end of the hold, then goes out anyway', async () => {
    const s = setup();
    s.state.audience = false;
    s.notices.holdUntil(Date.parse(SAMPLE_TIME) + NOTICE_HOLD_MS);
    s.notices.failed(A);
    s.timers.advance(10_000);
    expect(s.delivered).toEqual([]);
    s.state.audience = true;
    s.timers.advance(2_000);
    expect(s.delivered.map((d) => d.kind)).toEqual(['failed']);

    s.state.audience = false;
    s.notices.failed(B);
    s.timers.advance(NOTICE_HOLD_MS);
    expect(s.delivered.map((d) => d.scheduleIds[0])).toEqual([A.id, B.id]);
    // After the hold: at once (the manager picks the channel there is).
    s.notices.failed(A);
    expect(s.delivered).toHaveLength(3);
    await Promise.resolve();
  });

  it('with a window right away nothing is held; dispose drops held notices', () => {
    const s = setup();
    s.notices.holdUntil(Date.parse(SAMPLE_TIME) + NOTICE_HOLD_MS);
    s.notices.failed(A);
    expect(s.delivered).toHaveLength(1);
    s.state.audience = false;
    s.notices.failed(B);
    s.notices.dispose();
    s.timers.advance(NOTICE_HOLD_MS);
    s.notices.failed(A);
    expect(s.delivered).toHaveLength(1);
  });
});

describe('ids', () => {
  it('every notice gets its own random id (randomUUID by default)', () => {
    const { notices, delivered } = setup({ newId: undefined });
    notices.failed(A);
    notices.failed(A);
    notices.missed([{ schedule: B, count: 1 }]);
    const ids = delivered.map((d) => d.id);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('stage 2 (WP-161)', () => {
  it('skipped for a limit: its kind, the threshold percentage only for the threshold', () => {
    const { notices, delivered } = setup();
    notices.skipped(A, {
      reason: 'limit',
      since: null,
      limitUntil: sampleTime(600),
      cause: `threshold:${sampleTime(600)}`,
      limitKind: 'threshold',
      thresholdPercent: 80,
    });
    notices.skipped(B, {
      reason: 'limit',
      since: null,
      limitUntil: sampleTime(600),
      cause: `limit:${sampleTime(600)}`,
      limitKind: 'overage',
      thresholdPercent: 80,
    });
    expect(delivered.map((d) => [d.scheduleIds[0], d.limitKind, d.thresholdPercent])).toEqual([
      [A.id, 'threshold', 80],
      [B.id, 'overage', null],
    ]);
  });

  it('stopped: one notice with the minutes and the session; muted projects get none', () => {
    const { notices, delivered } = setup({ muted: ['D:\\work\\b'] });
    const entryId = sampleId('en', 7);
    notices.stopped(A, { entryId, minutes: 60 });
    notices.stopped(B, { entryId, minutes: 60 });
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({
      kind: 'stopped',
      scheduleIds: [A.id],
      names: ['Plan A'],
      count: 1,
      stoppedMinutes: 60,
      entryId,
      reason: null,
      limitKind: null,
    });
  });
});
