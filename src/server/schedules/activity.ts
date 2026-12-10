/**
 * Is a run of a plan still active (WP-160 §4.4 step 3, §5.2)? Read from the session's real facts and
 * its entry – never from a flag of the planner, never from the summary. Active: it starts or works, has
 * background tasks or queued prompts, waits for a "continue", is in its worktree setup or before "Start
 * anyway", has open decisions or questions in text, waits for "Continue" after a restart
 * (`needs-resume`), runs in the external console or waits for an auto-retry. Not active: idle, done,
 * asleep without open work, error without auto-retry, interrupted, archived (removed entries are gone).
 *
 * `runBlock` also says why for the history: `previous_waiting` (the run waits for the user, since its
 * oldest decision or last activity) or `previous_working` (since its start).
 */
import type { EntryId } from '@shared/common';
import type { ScheduleId } from '@shared/schedules';
import { openDecisionCount } from '@shared/status';
import type { ScheduledRunState } from '../sessions/manager';

export interface RunBlock {
  reason: 'previous_working' | 'previous_waiting';
  /** Since when the run blocks (ISO). */
  since: string;
  /** The blocking run (the cause of a skipped notice). */
  entryId: EntryId;
}

function isFuture(iso: string | null, now: Date): boolean {
  return iso !== null && Date.parse(iso) > now.getTime();
}

/** Why one run blocks the next due time; null = not active. */
export function runBlock(run: ScheduledRunState, now: Date): RunBlock | null {
  const { entry, facts } = run;
  if (entry.archived) return null;
  const waiting = (since: string | null): RunBlock => ({
    reason: 'previous_waiting',
    since: since ?? entry.lastActivityAt,
    entryId: entry.id,
  });
  const working = (): RunBlock => ({ reason: 'previous_working', since: entry.createdAt, entryId: entry.id });
  const external = entry.external !== null || facts.runState === 'external';
  // Waits for the user: a decision, "Continue" after a restart, "Start anyway" after a failed setup.
  if (!external && openDecisionCount(facts) > 0) return waiting(facts.decisions.oldestAt);
  if (facts.runState === 'interrupted' && facts.decisions.expired > 0) return waiting(null);
  if (run.worktreeSetup?.state === 'failed') return waiting(null);
  // Works (or is about to).
  if (
    external ||
    facts.runState === 'starting' ||
    facts.runState === 'working' ||
    facts.backgroundTasks > 0 ||
    facts.queuedPrompts > 0 ||
    run.queued > 0 ||
    isFuture(facts.wakeupAt, now) ||
    entry.continueAt !== null ||
    run.worktreeSetup?.state === 'creating' ||
    run.worktreeSetup?.state === 'setup' ||
    run.heldStart ||
    run.retryScheduled
  ) {
    return working();
  }
  // Questions in text wait for the user once the turn is over.
  if (facts.openTextQuestions > 0) return waiting(null);
  return null;
}

/** WP-160 §5.2: the rule of step 3 for one run. */
export function isRunActive(run: ScheduledRunState, now: Date): boolean {
  return runBlock(run, now) !== null;
}

/**
 * Over every not archived run of the plan (parallel "Run now" runs too): a waiting one first (the oldest
 * wait), else the longest working one; null = none is active.
 */
export function blockingRun(
  runs: readonly ScheduledRunState[],
  scheduleId: ScheduleId,
  now: Date,
): RunBlock | null {
  let best: RunBlock | null = null;
  for (const run of runs) {
    if (run.entry.scheduledRun?.scheduleId !== scheduleId) continue;
    const block = runBlock(run, now);
    if (block === null) continue;
    if (
      best === null ||
      (block.reason === 'previous_waiting' && best.reason === 'previous_working') ||
      (block.reason === best.reason && Date.parse(block.since) < Date.parse(best.since))
    ) {
      best = block;
    }
  }
  return best;
}
