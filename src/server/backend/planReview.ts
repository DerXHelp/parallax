/**
 * WP-141 (ADR-294): the messages of a plan reviewer → `PlanReviewOutcome`. Pure and tolerant (zod):
 * only `system/init` (model), an `assistant` error and the first `result` count; everything else is
 * ignored. Mapping of the result: `success` → `structured_output`; `error_max_budget_usd` → budget,
 * `error_max_turns` → turns, `error_max_structured_output_retries` → output (PLAN_REVIEW_FAILED);
 * any other failure → the existing mapping (startup failure, assistant error such as login, rate
 * limit or model, API status) or PLAN_REVIEW_FAILED {reason: 'failed'}. No result: the signal
 * fired → cancelled, else PLAN_REVIEW_FAILED {reason: 'process'}. Never logs or keeps texts.
 */
import { z } from 'zod';
import {
  errorCodeForAssistantError,
  errorCodeForStartupFailure,
  makeError,
  type ErrorPayload,
  type PlanReviewFailedReason,
} from '@shared/errors';
import type { PlanReviewOutcome } from './types';

const initSchema = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('init'),
  model: z.string().optional().catch(undefined),
});

const assistantErrorSchema = z.looseObject({
  type: z.literal('assistant'),
  error: z.string(),
});

const modelUsageSchema = z.record(
  z.string(),
  z.looseObject({ costUSD: z.number().optional().catch(undefined) }),
);

const resultSchema = z.looseObject({
  type: z.literal('result'),
  subtype: z.string(),
  is_error: z.boolean().optional().catch(undefined),
  total_cost_usd: z.number().optional().catch(undefined),
  structured_output: z.unknown().optional(),
  startup_failure_reason: z.string().optional().catch(undefined),
  api_error_status: z.number().nullish().catch(undefined),
  modelUsage: modelUsageSchema.optional().catch(undefined),
});
type ReviewResult = z.infer<typeof resultSchema>;

const CAPPED_SUBTYPES: Readonly<Record<string, PlanReviewFailedReason>> = {
  error_max_budget_usd: 'budget',
  error_max_turns: 'turns',
  error_max_structured_output_retries: 'output',
};

function failed(reason: PlanReviewFailedReason): ErrorPayload {
  return makeError('PLAN_REVIEW_FAILED', { reason });
}

/** The model that cost most in `modelUsage` (null without one). */
function costliestModel(usage: ReviewResult['modelUsage']): string | null {
  let best: { model: string; cost: number } | null = null;
  for (const [model, entry] of Object.entries(usage ?? {})) {
    const cost = entry.costUSD ?? 0;
    if (best === null || cost > best.cost) best = { model, cost };
  }
  return best?.model ?? null;
}

/** Collects what decides the outcome of one review run. */
export class PlanReviewTracker {
  private initModel: string | null = null;
  private assistantError: string | null = null;
  private result: ReviewResult | null = null;
  private processFailed = false;

  /** A `result` arrived (the run is over; later messages are ignored). */
  get finished(): boolean {
    return this.result !== null;
  }

  message(raw: unknown): void {
    if (this.result !== null) return;
    const result = resultSchema.safeParse(raw);
    if (result.success) {
      this.result = result.data;
      return;
    }
    const init = initSchema.safeParse(raw);
    if (init.success) {
      this.initModel = init.data.model ?? this.initModel;
      return;
    }
    const assistant = assistantErrorSchema.safeParse(raw);
    if (assistant.success) this.assistantError = assistant.data.error;
  }

  /** The CLI could not start, or the iterator failed (an `error` event of the session). */
  processError(): void {
    this.processFailed = true;
  }

  /** The outcome once the process ended; `cancelled` = the request's signal fired. */
  outcome(cancelled: boolean, requestedModel: string | null): PlanReviewOutcome {
    const r = this.result;
    if (r === null) {
      return cancelled
        ? { ok: false, cancelled: true, error: failed('failed'), costUsd: null }
        : { ok: false, cancelled: false, error: failed('process'), costUsd: null };
    }
    const costUsd =
      r.total_cost_usd !== undefined && Number.isFinite(r.total_cost_usd) && r.total_cost_usd >= 0
        ? r.total_cost_usd
        : null;
    if (r.subtype === 'success' && r.is_error !== true) {
      const model = this.initModel ?? costliestModel(r.modelUsage) ?? requestedModel;
      return { ok: true, output: r.structured_output ?? null, model, costUsd };
    }
    return { ok: false, cancelled: false, error: this.errorOf(r), costUsd };
  }

  private errorOf(r: ReviewResult): ErrorPayload {
    const capped = Object.hasOwn(CAPPED_SUBTYPES, r.subtype) ? CAPPED_SUBTYPES[r.subtype] : undefined;
    if (capped !== undefined) return failed(capped);
    if (r.startup_failure_reason !== undefined) {
      const reason = r.startup_failure_reason;
      return makeError(errorCodeForStartupFailure(reason), { reason: reason.slice(0, 200) });
    }
    if (this.assistantError !== null) {
      const error = this.assistantError;
      return makeError(errorCodeForAssistantError(error), { reason: error.slice(0, 200) });
    }
    if (r.api_error_status !== undefined && r.api_error_status !== null) {
      return makeError('API_ERROR', { status: r.api_error_status });
    }
    return failed(this.processFailed ? 'process' : 'failed');
  }
}
