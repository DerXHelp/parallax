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
 *
 * WP-161: `isWorking` and `isWaiting` apart – the maximum run time stops only a run that still works
 * (`isOverdue`; a sleeping "continue" counts as work, a planned turn of `/loop` too).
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

/** The run is in the external console (never stopped, never "waits"). */
function inConsole(run: ScheduledRunState): boolean {
  return run.entry.external !== null || run.facts.runState === 'external';
}

/**
 * WP-161: waits for the user – a decision, "Continue" after a restart, "Start anyway" after a failed
 * setup (never while in the external console); since when (null = its last activity), else undefined.
 * Questions in text count only once it no longer works (`runBlock`).
 */
function waitingSince(run: ScheduledRunState): string | null | undefined {
  const { facts } = run;
  if (!inConsole(run) && openDecisionCount(facts) > 0) return facts.decisions.oldestAt;
  if (facts.runState === 'interrupted' && facts.decisions.expired > 0) return null;
  if (run.worktreeSetup?.state === 'failed') return null;
  return undefined;
}

/** WP-161: the run waits for the user (a decision, "Continue", "Start anyway", questions in text). */
export function isWaiting(run: ScheduledRunState): boolean {
  return waitingSince(run) !== undefined || run.facts.openTextQuestions > 0;
}

/**
 * WP-161: the run works or is about to – starts, works, background tasks, queued prompts, a "continue"
 * (`wakeupAt`, `continueAt`), its worktree setup, the held start, an auto-retry, the external console.
 */
export function isWorking(run: ScheduledRunState, now: Date): boolean {
  const { entry, facts } = run;
  return (
    inConsole(run) ||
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
  );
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
  // Waits for the user: a decision, "Continue" after a restart, "Start anyway" after a failed setup.
  const since = waitingSince(run);
  if (since !== undefined) return waiting(since);
  // Works (or is about to).
  if (isWorking(run, now)) return { reason: 'previous_working', since: entry.createdAt, entryId: entry.id };
  // Questions in text wait for the user once the turn is over.
  if (facts.openTextQuestions > 0) return waiting(null);
  return null;
}

/**
 * WP-161 (§2 D): the run is past its maximum run time and must be stopped – not touched by the user
 * (`attended`), not stopped yet, not archived, not in the external console, and it still works (a planned
 * turn of `/loop` counts: it would start again by itself).
 */
export function isOverdue(run: ScheduledRunState, now: Date): boolean {
  const scheduled = run.entry.scheduledRun;
  if (scheduled === null || scheduled.attended || scheduled.stopped !== null) return false;
  if (scheduled.deadlineAt === null || Date.parse(scheduled.deadlineAt) > now.getTime()) return false;
  if (run.entry.archived || inConsole(run)) return false;
  return isWorking(run, now) || run.scheduledTurn;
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
