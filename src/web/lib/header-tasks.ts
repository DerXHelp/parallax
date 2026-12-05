import type { TaskRow } from '@shared/tasks';

/**
 * WP-147 (ADR-301): the tasks the session header shows as chips, pure. Failed tasks first (until the
 * user saw them in the task panel, at most FAILED_TASK_VISIBLE_MS after their end; latest end first),
 * then the running ones in the order of `buildTaskRows` (oldest start first). The same list feeds the
 * "+N" list and the counter pill of a narrow header.
 */

/** A failed task stays in the header this long after its end unless the user saw it before. */
export const FAILED_TASK_VISIBLE_MS = 60 * 60_000;
/** A running task without a progress report for this long shows its quiet time as a warning. */
export const TASK_QUIET_MS = 2 * 60_000;

export interface HeaderTask {
  row: TaskRow;
  state: 'running' | 'failed';
}

/** The name of a task in header and panel: its description, else the agent type, else its id. */
export function taskName(row: TaskRow): string {
  if (row.description !== '') return row.description;
  return row.subagentType ?? row.taskId;
}

/** The task ended as failed (the CLI's `failed`; a stopped or killed task is what the user did). */
export function isFailedTask(row: TaskRow): boolean {
  return !row.running && row.status === 'failed';
}

function msOf(iso: string | null): number {
  return iso === null ? Number.NaN : Date.parse(iso);
}

/** Sort key of a failure: its end; without an end time it is fresh (first). */
function endKey(row: TaskRow): number {
  const ms = msOf(row.endedAt);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/** The chips of the header: unseen recent failures, then the running tasks. */
export function headerTasks(rows: readonly TaskRow[], seen: ReadonlySet<string>, now: number): HeaderTask[] {
  const failed = rows
    .filter((row) => isFailedTask(row) && !seen.has(row.taskId))
    .filter((row) => {
      const end = msOf(row.endedAt);
      // Without an end time the failure is fresh (the notification is the end).
      return !Number.isFinite(end) || end >= now - FAILED_TASK_VISIBLE_MS;
    })
    .sort((a, b) => endKey(b) - endKey(a))
    .map((row): HeaderTask => ({ row, state: 'failed' }));
  const running = rows.filter((row) => row.running).map((row): HeaderTask => ({ row, state: 'running' }));
  return [...failed, ...running];
}

/** Counter pill of a narrow header: running agents, shells, the rest – and the failures. */
export interface HeaderTaskCounts {
  agents: number;
  shells: number;
  other: number;
  failed: number;
}

export function headerTaskCounts(tasks: readonly HeaderTask[]): HeaderTaskCounts {
  const counts: HeaderTaskCounts = { agents: 0, shells: 0, other: 0, failed: 0 };
  for (const { row, state } of tasks) {
    if (state === 'failed') counts.failed += 1;
    else if (row.kind === 'agent') counts.agents += 1;
    else if (row.kind === 'bash') counts.shells += 1;
    else counts.other += 1;
  }
  return counts;
}

/**
 * Milliseconds since the task's last progress report when that is longer than TASK_QUIET_MS (running
 * tasks with a known report only), else null. A long tool call reports nothing meanwhile – the UI says
 * "no activity for …", never "stuck".
 */
export function taskQuietFor(row: TaskRow, now: number): number | null {
  if (!row.running) return null;
  const at = msOf(row.activityAt);
  if (!Number.isFinite(at)) return null;
  const quiet = now - at;
  return quiet >= TASK_QUIET_MS ? quiet : null;
}

/**
 * How many chips fit into `available` px: the first `k` chips (widths in order, `gap` between all
 * items) plus – when some stay hidden – the "+N" button (`moreWidth`). 0 = not even one chip fits;
 * the header then shows the counter pill.
 */
export function fittingChipCount(
  widths: readonly number[],
  available: number,
  gap: number,
  moreWidth: number,
): number {
  let used = 0;
  let fit = 0;
  for (const [index, width] of widths.entries()) {
    used += (index === 0 ? 0 : gap) + width;
    const rest = widths.length - (index + 1);
    const need = used + (rest > 0 ? gap + moreWidth : 0);
    if (need > available + 0.5) break;
    fit = index + 1;
  }
  return fit;
}
