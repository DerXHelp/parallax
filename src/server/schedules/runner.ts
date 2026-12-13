/**
 * Starts one run of a plan (WP-160 §4.4 step 5, §5.2) through `SessionManager.startScheduledRun` – the
 * core of `session.create` with title = the plan's name, prompt, profile, model and mode, `clientId` null
 * and `Entry.scheduledRun`. With the worktree option a new worktree on `scheduled/<slug>-<YYYYMMDD-HHMM>`
 * (`scheduleBranchName`, the computer's zone); an existing branch (BRANCH_EXISTS – e.g. the second start
 * after a crash) takes the ending `-2`, `-3`, …
 *
 * Never throws: a start that created nothing answers with its error (`entryId` null); a created entry
 * whose start failed (status `error`) answers with both.
 */
import type { EntryId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import { scheduleBranchName, type Schedule, type ScheduleRunId } from '@shared/schedules';
import type { ScheduledRunInput, SessionManager } from '../sessions/manager';
import type { ScriptArrival } from '../sessions/worktrees';
import { CommandError } from '../sync/ports';

/** Branch endings tried after BRANCH_EXISTS (`-2` … `-<n>`). */
export const BRANCH_SUFFIX_MAX = 20;

export interface RunStart {
  schedule: Schedule;
  runId: ScheduleRunId;
  /** The due time (a manual run: now) – `Entry.scheduledRun.dueAt` and the branch's stamp. */
  dueAt: Date;
  /** Stop epoch and origin taken when the start was queued (or the command arrived). */
  arrival: ScriptArrival;
  /** The computer's zone (branch name). */
  timeZone: string;
}

export interface RunStartResult {
  entryId: EntryId | null;
  /** null = started (or waiting for its worktree setup). */
  error: ErrorPayload | null;
}

/** The manager's input for one run (`suffix` > 1: the branch ending). */
export function runInput(start: RunStart, suffix = 1): ScheduledRunInput {
  const { schedule } = start;
  return {
    cwd: schedule.cwd,
    profileId: schedule.profileId,
    title: schedule.name,
    model: schedule.model,
    permissionMode: schedule.permissionMode,
    prompt: schedule.prompt,
    worktree:
      schedule.worktree === null
        ? null
        : {
            branch: scheduleBranchName(schedule.name, start.dueAt, start.timeZone, suffix),
            ...(schedule.worktree.baseRef === undefined ? {} : { baseRef: schedule.worktree.baseRef }),
          },
    scheduledRun: {
      scheduleId: schedule.id,
      runId: start.runId,
      dueAt: start.dueAt.toISOString(),
      autoContinues: 0,
      autoContinueEnded: false,
      attended: false,
      workStartedAt: null,
      deadlineAt: null,
      stopped: null,
    },
  };
}

export async function startRun(
  engine: Pick<SessionManager, 'startScheduledRun'>,
  start: RunStart,
): Promise<RunStartResult> {
  const tries = start.schedule.worktree === null ? 1 : BRANCH_SUFFIX_MAX;
  let last: ErrorPayload = makeError('INTERNAL_ERROR');
  for (let suffix = 1; suffix <= tries; suffix += 1) {
    try {
      const result = await engine.startScheduledRun(runInput(start, suffix), start.arrival);
      return { entryId: result.entryId, error: result.error };
    } catch (error) {
      last = error instanceof CommandError ? error.error : makeError('INTERNAL_ERROR');
      if (last.code !== 'BRANCH_EXISTS') return { entryId: null, error: last };
    }
  }
  return { entryId: null, error: last };
}
