/** WP-160/161: the runs of plans as the planner sees, starts and stops them (split from manager.ts in WP-167). */
import type { EntryId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { ScheduleRunStopped } from '@shared/schedules';
import { openDecisionCount, type StatusFacts } from '@shared/status';
import { CommandError } from '../../sync/ports';
import { createSessionCore, type CommandEngine, type NewSessionInput } from '../commands';
import type { EntryState } from '../entryState';
import { stopEntryWork } from '../stopWork';
import type { EngineContext } from './context';
import type { HostStatePublisher } from './hostState';
import type { ScheduledRunState, SessionManager } from './types';

/** WP-160: the error of a scheduled run whose start failed (status `error`). */
function startErrorOf(s: EntryState): ErrorPayload {
  const last = s.entry.lastError;
  if (last === null) return makeError(s.facts.errorCode ?? 'CLAUDE_PROCESS_CRASHED');
  return {
    code: last.code,
    params: last.params,
    ...(last.message === undefined ? {} : { message: last.message }),
  };
}

export interface ScheduledRuns extends Pick<
  SessionManager,
  'startScheduledRun' | 'scheduledRuns' | 'stopScheduledRun'
> {
  /** After every change of the facts: attended, first work, deadline. */
  track(s: EntryState, next: StatusFacts, at: Date): void;
}

export function createScheduledRuns(
  ctx: EngineContext,
  engine: CommandEngine,
  hostState: HostStatePublisher,
): ScheduledRuns {
  const { log, now, reportError, run: serverRun, states } = ctx;
  const { core } = engine;

  /**
   * WP-161 (§2 D): a scheduled run is attended once a decision or questions in text are open (the user
   * takes part); its deadline counts from its first `working` (the plan's maximum run time, if any).
   */
  const trackScheduledRun = (s: EntryState, next: StatusFacts, at: Date): void => {
    if (s.entry.scheduledRun === null) return;
    if (openDecisionCount(next) > 0 || next.openTextQuestions > 0) s.markAttended();
    const run = s.entry.scheduledRun;
    if (run.workStartedAt !== null || next.runState !== 'working') return;
    const minutes =
      hostState.schedules().schedules.find((plan) => plan.id === run.scheduleId)?.maxRuntimeMinutes ?? null;
    const deadlineAt = minutes === null ? null : new Date(at.getTime() + minutes * 60_000).toISOString();
    s.patch((e) =>
      e.scheduledRun?.workStartedAt !== null
        ? e
        : { ...e, scheduledRun: { ...e.scheduledRun, workStartedAt: at.toISOString(), deadlineAt } },
    );
  };

  /** WP-160: what the planner sees of one run (null = an ordinary session). */
  const runStateOf = (s: EntryState): ScheduledRunState | null =>
    s.entry.scheduledRun === null
      ? null
      : {
          entry: s.entry,
          facts: s.facts,
          queued: s.queue.count(),
          retryScheduled: s.retryTimer !== null,
          worktreeSetup: s.worktreeSetup,
          heldStart: s.heldStart !== null || s.entry.pendingStart !== null,
          scheduledTurn: s.runtime?.scheduled ?? false,
        };

  return {
    track: trackScheduledRun,
    async startScheduledRun(input, arrival) {
      core.assertRunning();
      if (core.stopEpoch() !== arrival.since) {
        throw new CommandError(makeError('SESSION_NOT_RUNNING', { reason: 'stopped' }));
      }
      const cmd: NewSessionInput = {
        cwd: input.cwd,
        profileId: input.profileId,
        title: input.title,
        ...(input.model === null ? {} : { model: input.model }),
        ...(input.permissionMode === null ? {} : { permissionMode: input.permissionMode }),
        prompt: { text: input.prompt, attachments: [], pastes: [] },
        ...(input.worktree === null
          ? {}
          : {
              worktree: {
                mode: 'new',
                branch: input.worktree.branch,
                ...(input.worktree.baseRef === undefined ? {} : { baseRef: input.worktree.baseRef }),
              },
            }),
        scheduledRun: input.scheduledRun,
      };
      try {
        const { entryId } = await createSessionCore(engine, cmd, { clientId: null, arrival });
        const s = states.get(entryId);
        return { entryId, error: s?.facts.runState === 'error' ? startErrorOf(s) : null };
      } catch (error) {
        if (error instanceof CommandError) throw error;
        reportError(error, 'startScheduledRun');
        throw new CommandError(
          makeError('INTERNAL_ERROR', {}, error instanceof Error ? error.message : undefined),
        );
      }
    },
    scheduledRuns: () =>
      [...states.values()].flatMap((s) => {
        const run = runStateOf(s);
        return run === null ? [] : [run];
      }),
    async stopScheduledRun(entryId: EntryId, minutes, due) {
      const s = states.get(entryId);
      if (s === undefined || serverRun.shuttingDown) return null;
      const stopped = await stopEntryWork(core, s, (): ScheduleRunStopped | null => {
        const run = runStateOf(s);
        if (serverRun.shuttingDown || run === null || !due(run, now())) return null;
        const stop: ScheduleRunStopped = { at: now().toISOString(), minutes };
        // First: the stop hint ("Stopped by Parallax") is on the entry before its process ends.
        s.patch((e) =>
          e.scheduledRun === null ? e : { ...e, scheduledRun: { ...e.scheduledRun, stopped: stop } },
        );
        return stop;
      });
      if (stopped !== null) {
        log.warn({ entryId, minutes }, 'scheduled run stopped after the maximum run time of its plan');
        s.flush();
      }
      return stopped;
    },
  };
}
