/**
 * WP-141 (ADR-294): the run of a plan review – one per open plan decision (`EntryState.planReviews`).
 *
 * - Start (`decision.reviewPlan`): the broker's checks, a running process of the session, the
 *   profile's launch spec (env WITHOUT `PARALLAX_ENTRY_ID`, like a login – the review never shows as
 *   an event of the session) and the session's working folder (`workingDir`: the CLI's worktree,
 *   else `cwd`). Then `review.state: 'running'` (decision.upsert) and `AgentBackend.reviewPlan` in
 *   the background; the command resolves once it runs.
 * - End: `done` | `failed` | `cancelled` through `broker.finishPlanReview` – only while the decision
 *   is open and this run is still its current, running review (an older run never overwrites a
 *   newer one).
 * - Stop: `decision.cancelPlanReview` (→ `cancelled` at once), the wall-clock cap
 *   (`PLAN_REVIEW_TIMEOUT_MS` on the engine clock → `failed {reason: 'timeout'}`), the end of the
 *   decision (answered, withdrawn, the session's process ended – `broker.onDecisionClosed`) and the
 *   server shutdown (the record keeps `running` → `cancelled` when it is loaded again). Every stop
 *   aborts the backend call (the process tree is ended there); its late outcome is dropped.
 * - Log: metadata only (decision, model, duration, cost, number of findings, error code) – never the
 *   plan, quotes or comments.
 */
import type { Logger } from 'pino';
import type { DecisionId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { PlanReview } from '@shared/model';
import type { CommandOf } from '@shared/protocol';
import type { PlanReviewOutcome, PlanReviewRequest } from '../../backend/types';
import { deleteEnvVar } from '../../claude/env';
import {
  assertNotStopped,
  commandError,
  type EngineCore,
  type EntryState,
  type StopEpoch,
} from '../entryState';
import type { TimerHandle } from '../lib/timers';
import { finishedPlanReview, stoppedPlanReview } from './evaluate';
import {
  PLAN_REVIEW_MAX_BUDGET_USD,
  PLAN_REVIEW_MAX_TURNS,
  PLAN_REVIEW_TIMEOUT_MS,
  planReviewInstructions,
  planReviewOutputSchema,
  planReviewPrompt,
} from './prompt';

/**
 * Why Parallax stopped a run: `cancel` (the user), `timeout` (wall-clock cap), `closed` (the
 * decision ended), `shutdown` (the server stops).
 */
export type PlanReviewStopReason = 'cancel' | 'timeout' | 'closed' | 'shutdown';

/** A running review of one plan decision (`EntryState.planReviews`). */
export interface RunningPlanReview {
  readonly reviewId: string;
  readonly decisionId: DecisionId;
  /** Ends the run (idempotent): aborts the backend call; `cancel`/`timeout` write the end at once. */
  stop(reason: PlanReviewStopReason): void;
}

class PlanReviewRun implements RunningPlanReview {
  private ended: PlanReviewStopReason | 'finished' | null = null;
  private readonly controller = new AbortController();
  private readonly timer: TimerHandle;
  private readonly startedAtMs: number;

  constructor(
    private readonly core: EngineCore,
    private readonly s: EntryState,
    readonly decisionId: DecisionId,
    private readonly running: PlanReview,
    private readonly log: Logger,
  ) {
    this.startedAtMs = core.now().getTime();
    this.timer = core.timers.setTimeout(() => {
      this.stop('timeout');
    }, PLAN_REVIEW_TIMEOUT_MS);
  }

  get reviewId(): string {
    return this.running.id;
  }

  private durationMs(): number {
    return Math.max(0, this.core.now().getTime() - this.startedAtMs);
  }

  /** Off the entry's list, the wall-clock cap cancelled. */
  private release(): void {
    this.timer.cancel();
    if (this.s.planReviews.get(this.decisionId) === this) this.s.planReviews.delete(this.decisionId);
  }

  stop(reason: PlanReviewStopReason): void {
    if (this.ended !== null) return;
    this.ended = reason;
    this.release();
    this.controller.abort();
    this.log.info({ reason, durationMs: this.durationMs() }, 'plan review stopped');
    if (reason === 'cancel' || reason === 'timeout') {
      const review = stoppedPlanReview(this.running, reason, this.core.now().toISOString());
      this.s.broker.finishPlanReview(this.decisionId, this.running.id, review);
    }
  }

  async execute(request: Omit<PlanReviewRequest, 'signal'>): Promise<void> {
    let outcome: PlanReviewOutcome;
    try {
      outcome = await this.core.backend.reviewPlan({ ...request, signal: this.controller.signal });
    } catch (error) {
      // The port never rejects – a bug: reported, the run fails.
      this.core.reportError(error, 'plan review');
      outcome = {
        ok: false,
        cancelled: false,
        error: makeError('PLAN_REVIEW_FAILED', { reason: 'failed' }),
        costUsd: null,
      };
    }
    if (this.ended !== null) {
      this.log.debug({ stopped: this.ended, costUsd: outcome.costUsd }, 'plan review ended after its stop');
      return;
    }
    this.ended = 'finished';
    this.release();
    const { review, dropped } = finishedPlanReview(this.running, outcome, this.core.now().toISOString());
    const written = this.s.broker.finishPlanReview(this.decisionId, this.running.id, review);
    this.log.info(
      {
        state: review.state,
        model: review.model,
        durationMs: this.durationMs(),
        costUsd: review.costUsd,
        findings: review.findings.length,
        dropped,
        code: review.error?.code ?? null,
        reason: review.error?.params.reason ?? null,
        written,
      },
      'plan review ended',
    );
  }
}

/**
 * `decision.reviewPlan`: checks, launch spec and folder, then the running review (decision.upsert)
 * and the run in the background. Throws CommandError (the broker's checks, SESSION_NOT_RUNNING, the
 * launch spec's and the folder's errors).
 */
export async function startPlanReview(
  core: EngineCore,
  s: EntryState,
  cmd: CommandOf<'decision.reviewPlan'>,
  since: StopEpoch,
): Promise<void> {
  s.broker.checkPlanReview(cmd.decisionId);
  const runtime = s.runtime;
  if (runtime === null || runtime.closing || !runtime.alive) {
    throw commandError('SESSION_NOT_RUNNING', { entryId: s.id });
  }
  const cwd = s.workingDir;
  const launch = await core.claude.launchSpecFor(s.entry.profileId, s.id);
  await core.checkCwd(cwd);
  core.assertRunning();
  assertNotStopped(core, since, s.id);
  // No entry behind the process: hooks and the CLI never attribute it to the session.
  const env = { ...launch.env };
  deleteEnvVar(env, 'PARALLAX_ENTRY_ID');
  const running: PlanReview = {
    id: `rv_${core.ids.newUuid().replaceAll('-', '')}`,
    state: 'running',
    model: cmd.model,
    startedAt: core.now().toISOString(),
    finishedAt: null,
    verdict: '',
    findings: [],
    costUsd: null,
    error: null,
  };
  // The checks again: the decision may have ended, or another review begun, meanwhile.
  const decision = s.broker.beginPlanReview(cmd.decisionId, running);
  const log = core.log.child({
    module: 'planReview',
    entryId: s.id,
    decisionId: decision.id,
    reviewId: running.id,
  });
  const run = new PlanReviewRun(core, s, decision.id, running, log);
  s.planReviews.get(decision.id)?.stop('closed');
  s.planReviews.set(decision.id, run);
  log.info({ model: cmd.model, version: decision.version, language: cmd.language }, 'plan review started');
  run
    .execute({
      launch: { ...launch, env },
      cwd,
      model: cmd.model,
      instructions: planReviewInstructions(cmd.language),
      prompt: planReviewPrompt(decision.plan, decision.version),
      outputSchema: planReviewOutputSchema(),
      maxBudgetUsd: PLAN_REVIEW_MAX_BUDGET_USD,
      maxTurns: PLAN_REVIEW_MAX_TURNS,
    })
    .catch((error: unknown) => {
      core.reportError(error, 'plan review');
    });
}

/** `decision.cancelPlanReview`: the running review → `cancelled`; no-op when none runs. */
export function cancelPlanReview(s: EntryState, decisionId: DecisionId): void {
  s.planReviews.get(decisionId)?.stop('cancel');
}

/** Server shutdown: every run of the entry aborted (the record keeps `running` → `cancelled` on load). */
export function endPlanReviews(s: EntryState): void {
  for (const run of [...s.planReviews.values()]) run.stop('shutdown');
}
