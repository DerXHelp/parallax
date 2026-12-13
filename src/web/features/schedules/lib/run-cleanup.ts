import type { HostId, ScheduleId } from '@shared/common';
import { liveWorktree, type SessionSummary, type WorktreeInspection } from '@shared/model';
import { canSleep } from '@shared/status';
import { defaultCleanupOption, workLost, type CleanupOption, type WorkLoss } from '@web/lib/worktree-cleanup';
import type { SummaryEntry } from '@web/state/hooks';

/**
 * The worktrees of a plan's runs (WP-161 §G) as plain rules: which sessions count, which run still
 * works, what is preselected and what removing one does. The choice per run follows the rules of the
 * single cleanup (`@web/lib/worktree-cleanup`, ADR-250): the branch goes along only when it is merged
 * (nothing of it is lost), open work only when the user picked the run on purpose (`force`). Pure.
 */

/**
 * Sessions of `hostId` that are runs of the plan and still have their worktree (not removed), the
 * newest due time first.
 */
export function runWorktreesOf(
  entries: readonly SummaryEntry[],
  hostId: HostId,
  scheduleId: ScheduleId,
): SummaryEntry[] {
  return entries
    .filter(
      (entry) =>
        entry.hostId === hostId &&
        entry.summary.scheduledRun?.scheduleId === scheduleId &&
        liveWorktree(entry.summary.worktree) !== null,
    )
    .sort(
      (a, b) =>
        Date.parse(b.summary.scheduledRun?.dueAt ?? b.summary.createdAt) -
        Date.parse(a.summary.scheduledRun?.dueAt ?? a.summary.createdAt),
    );
}

/** Number of run worktrees per plan of one computer (the line "3 worktrees of runs"). */
export function runWorktreeCounts(
  entries: readonly SummaryEntry[],
  hostId: HostId,
): ReadonlyMap<ScheduleId, number> {
  const counts = new Map<ScheduleId, number>();
  for (const entry of entries) {
    const scheduleId = entry.summary.scheduledRun?.scheduleId;
    if (
      entry.hostId !== hostId ||
      scheduleId === undefined ||
      liveWorktree(entry.summary.worktree) === null
    ) {
      continue;
    }
    counts.set(scheduleId, (counts.get(scheduleId) ?? 0) + 1);
  }
  return counts;
}

/**
 * The run still works or waits for something (not archived): starting, working, handed off, or idle
 * with open decisions, background work, queued prompts or a planned wake-up – everything that keeps
 * an idle session from sleeping. A finished, idle run counts as not running.
 */
export function isRunActive(summary: Pick<SessionSummary, 'archived' | 'status'>, now: number): boolean {
  if (summary.archived) return false;
  const facts = summary.status;
  if (facts.runState === 'starting' || facts.runState === 'working' || facts.runState === 'external')
    return true;
  return facts.runState === 'idle' && !canSleep(facts, new Date(now));
}

/** Preselected: only merged, clean runs that do not work any more (WP-161 §G). */
export function isPreselected(inspection: WorktreeInspection | null, active: boolean): boolean {
  return !active && defaultCleanupOption(inspection) === 'all';
}

/** What removing this run's worktree does: the branch too only when merged; `force` for open files. */
export interface RunCleanupPlan {
  option: Exclude<CleanupOption, 'keep'>;
  deleteBranch: boolean;
  force: boolean;
  loss: WorkLoss;
}

/**
 * The removal of a picked run. Unknown inspection: the worktree only, without `force` – the computer
 * refuses (WORKTREE_DIRTY) if work is open. A merged branch goes along (nothing on it is lost); an
 * unmerged one stays, so only uncommitted files can be lost – those need `force` (the warning).
 */
export function runCleanupPlan(inspection: WorktreeInspection | null): RunCleanupPlan {
  const option = inspection?.branchMerged === true ? 'all' : 'worktree';
  const loss = workLost(option, inspection);
  return { option, deleteBranch: option === 'all', force: loss.files > 0 || loss.commits > 0, loss };
}
