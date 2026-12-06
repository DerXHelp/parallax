import { describe, expect, it } from 'vitest';
import type { TaskRow } from '@shared/tasks';
import {
  FAILED_TASK_VISIBLE_MS,
  TASK_QUIET_MS,
  fittingChipCount,
  headerTaskCounts,
  headerTasks,
  isFailedTask,
  taskQuietFor,
} from './header-tasks';

const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString();

function row(taskId: string, patch: Partial<TaskRow> = {}): TaskRow {
  return {
    taskId,
    kind: 'agent',
    taskType: 'local_agent',
    status: 'running',
    running: true,
    description: taskId,
    subagentType: null,
    summary: null,
    usage: null,
    startedAt: iso(60_000),
    endedAt: null,
    outputFile: null,
    activity: null,
    activityAt: null,
    itemId: null,
    command: null,
    ...patch,
  };
}

const failed = (taskId: string, msAgo: number | null) =>
  row(taskId, { status: 'failed', running: false, endedAt: msAgo === null ? null : iso(msAgo) });

describe('headerTasks (WP-147)', () => {
  it('unseen failures first (latest first, at most an hour), then the running tasks in their order', () => {
    const rows = [
      row('a'),
      failed('old', 30 * 60_000),
      row('stopped', { status: 'stopped', running: false, endedAt: iso(1000) }),
      failed('new', 5 * 60_000),
      failed('expired', FAILED_TASK_VISIBLE_MS + 1),
      failed('fresh', null),
      row('b', { kind: 'bash' }),
    ];
    const tasks = headerTasks(rows, new Set(), NOW);
    expect(tasks.map(({ row: r, state }) => `${r.taskId}:${state}`)).toEqual([
      'fresh:failed',
      'new:failed',
      'old:failed',
      'a:running',
      'b:running',
    ]);
    // Seen in the task panel: gone from the header.
    expect(headerTasks(rows, new Set(['new', 'fresh']), NOW).map(({ row: r }) => r.taskId)).toEqual([
      'old',
      'a',
      'b',
    ]);
  });

  it('isFailedTask: only the CLI\'s "failed" – stopped and killed are what the user did', () => {
    expect(isFailedTask(failed('x', 0))).toBe(true);
    expect(isFailedTask(row('y', { status: 'killed', running: false }))).toBe(false);
    expect(isFailedTask(row('z', { status: 'failed', running: true }))).toBe(false);
  });

  it('headerTaskCounts: running agents, shells, the rest and the failures', () => {
    const tasks = headerTasks(
      [row('a'), row('b'), row('s', { kind: 'bash' }), row('w', { kind: 'workflow' }), failed('f', 0)],
      new Set(),
      NOW,
    );
    expect(headerTaskCounts(tasks)).toEqual({ agents: 2, shells: 1, other: 1, failed: 1 });
  });
});

describe('taskQuietFor (WP-147)', () => {
  it('the time since the last report once it is TASK_QUIET_MS or more; running tasks with a report only', () => {
    expect(taskQuietFor(row('a', { activityAt: iso(TASK_QUIET_MS - 1) }), NOW)).toBeNull();
    expect(taskQuietFor(row('a', { activityAt: iso(TASK_QUIET_MS) }), NOW)).toBe(TASK_QUIET_MS);
    expect(taskQuietFor(row('a'), NOW)).toBeNull();
    expect(taskQuietFor(failed('f', 0), NOW)).toBeNull();
  });
});

describe('fittingChipCount (WP-147)', () => {
  it('as many chips as fit – with room for "+N" while some stay hidden; 0 = the pill', () => {
    // 3 chips of 100 px, gap 6, "+N" 30 px.
    const widths = [100, 100, 100];
    expect(fittingChipCount(widths, 312, 6, 30)).toBe(3);
    expect(fittingChipCount(widths, 311, 6, 30)).toBe(2);
    expect(fittingChipCount(widths, 242, 6, 30)).toBe(2);
    expect(fittingChipCount(widths, 241, 6, 30)).toBe(1);
    expect(fittingChipCount(widths, 135, 6, 30)).toBe(0);
    expect(fittingChipCount([100], 100, 6, 30)).toBe(1);
    expect(fittingChipCount([], 500, 6, 30)).toBe(0);
  });
});
