import type { TaskKind, TaskRow } from '@shared/tasks';
import { isFailedTask } from '@web/lib/header-tasks';

/**
 * Panel helpers of the task rows (WP-55, ADR-149/150), pure. The rows themselves – and the running
 * count the header shares – are `@shared/tasks` (CR3-02, WP-71: one model for panel, header and sidebar).
 * WP-154 (ADR-305): no time windows any more – the panel keeps every task of the conversation and
 * filters them by status and kind.
 */

/** Stop rule shared with the header's task card (WP-147): `@web/lib/task-rows`. */
export { TASK_STOP_BASH, canStopTask } from '@web/lib/task-rows';

/** Status of a row for the filter: running, failed (the CLI's `failed`) or done (any other end). */
export type TaskState = 'running' | 'failed' | 'done';
export type TaskStatusFilter = 'all' | TaskState;
/** Kind filter: null = every kind. */
export type TaskKindFilter = TaskKind | null;

export interface TaskFilter {
  status: TaskStatusFilter;
  kind: TaskKindFilter;
}

export const TASK_STATUS_FILTERS: readonly TaskStatusFilter[] = ['all', 'running', 'failed', 'done'];
/** Order of the kind chips. */
export const TASK_KINDS: readonly TaskKind[] = ['agent', 'bash', 'workflow', 'other'];

export function isTaskStatusFilter(value: string): value is TaskStatusFilter {
  return (TASK_STATUS_FILTERS as readonly string[]).includes(value);
}

export function isTaskKind(value: string): value is TaskKind {
  return (TASK_KINDS as readonly string[]).includes(value);
}

export function taskState(row: TaskRow): TaskState {
  if (row.running) return 'running';
  return isFailedTask(row) ? 'failed' : 'done';
}

function matchesStatus(row: TaskRow, status: TaskStatusFilter): boolean {
  return status === 'all' || taskState(row) === status;
}

function matchesKind(row: TaskRow, kind: TaskKindFilter): boolean {
  return kind === null || row.kind === kind;
}

/** The rows the filter lets through, in the order of `buildTaskRows` (running first, then latest end first). */
export function filterTaskRows(rows: readonly TaskRow[], filter: TaskFilter): TaskRow[] {
  return rows.filter((row) => matchesStatus(row, filter.status) && matchesKind(row, filter.kind));
}

export interface TaskFacets {
  /** Rows per status chip – within the chosen kind. */
  status: Readonly<Record<TaskStatusFilter, number>>;
  /** Rows per kind chip – within the chosen status. */
  kind: Readonly<Record<TaskKind, number>>;
  /** The kinds the conversation has at all (chip order). */
  kinds: readonly TaskKind[];
}

/** The counts of the filter chips: each group counts within the other group's choice. */
export function taskFacets(rows: readonly TaskRow[], filter: TaskFilter): TaskFacets {
  const status: Record<TaskStatusFilter, number> = { all: 0, running: 0, failed: 0, done: 0 };
  const kind: Record<TaskKind, number> = { agent: 0, bash: 0, workflow: 0, other: 0 };
  const present = new Set<TaskKind>();
  for (const row of rows) {
    present.add(row.kind);
    if (matchesKind(row, filter.kind)) {
      status.all += 1;
      status[taskState(row)] += 1;
    }
    if (matchesStatus(row, filter.status)) kind[row.kind] += 1;
  }
  return { status, kind, kinds: TASK_KINDS.filter((value) => present.has(value)) };
}

function comparable(text: string): string {
  return text
    .replace(/[\s.…:]+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * The summary only repeats the description – the CLI sends the description as the summary of a shell
 * (WP-154) – and adds nothing to the card.
 */
export function summaryRepeatsTitle(row: TaskRow): boolean {
  return row.summary !== null && comparable(row.summary) === comparable(row.description);
}

/** The command adds nothing: it is the description (a shell without one). */
export function commandRepeatsTitle(row: TaskRow): boolean {
  return row.command !== null && comparable(row.command) === comparable(row.description);
}

function startOf(row: TaskRow): number {
  const ms = row.startedAt === null ? Number.NaN : Date.parse(row.startedAt);
  return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
}

function endOf(row: TaskRow): number {
  const ms = row.endedAt === null ? Number.NaN : Date.parse(row.endedAt);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

/** Runtime of a finished task in ms (usage, else end − start), null when unknown. */
export function finishedDuration(row: TaskRow): number | null {
  if (row.usage !== null) return row.usage.durationMs;
  const start = startOf(row);
  const end = endOf(row);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
}
