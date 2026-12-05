import type { TaskRow } from '@shared/tasks';
import { FAILED_TASK_VISIBLE_MS, isFailedTask } from '@web/lib/header-tasks';

/**
 * Panel helpers of the task rows (WP-55, ADR-149/150), pure. The rows themselves – and the running
 * count the header shares – are `@shared/tasks` (CR3-02, WP-71: one model for panel, header and sidebar).
 */

/** Stop rule shared with the header's task card (WP-147): `@web/lib/task-rows`. */
export { TASK_STOP_BASH, canStopTask } from '@web/lib/task-rows';
/** Finished tasks stay visible (greyed out) this long. */
export const RECENT_TASK_MS = 10 * 60_000;

function startOf(row: TaskRow): number {
  const ms = row.startedAt === null ? Number.NaN : Date.parse(row.startedAt);
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

function endOf(row: TaskRow): number {
  const ms = row.endedAt === null ? Number.NaN : Date.parse(row.endedAt);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/**
 * The rows of the panel: running rows, the rows that finished within `RECENT_TASK_MS` before `now`
 * and failed rows within `FAILED_TASK_VISIBLE_MS` (as long as the header may show them, WP-147). Failed
 * rows come first (latest end first), then the running and the other finished ones in the order of
 * `buildTaskRows`.
 */
export function visibleTaskRows(rows: readonly TaskRow[], now: number): TaskRow[] {
  const failed: TaskRow[] = [];
  const rest: TaskRow[] = [];
  for (const row of rows) {
    if (isFailedTask(row)) {
      // Without an end time the failure is fresh (the notification is the end).
      if (row.endedAt === null || endOf(row) >= now - FAILED_TASK_VISIBLE_MS) failed.push(row);
    } else if (row.running || endOf(row) >= now - RECENT_TASK_MS) {
      rest.push(row);
    }
  }
  failed.sort((a, b) => endKey(b) - endKey(a));
  return [...failed, ...rest];
}

/** Sort key of a failed row: its end, a failure without an end time counts as now (first). */
function endKey(row: TaskRow): number {
  const ms = endOf(row);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/** Runtime of a finished task in ms (usage, else end − start), null when unknown. */
export function finishedDuration(row: TaskRow): number | null {
  if (row.usage !== null) return row.usage.durationMs;
  const start = startOf(row);
  const end = endOf(row);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}
