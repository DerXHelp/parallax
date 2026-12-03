/**
 * WP-141 (ADR-294): the reviewer's answer and the end of a run → the `PlanReview` the windows see.
 * Tolerant (zod): an invalid finding is dropped (counted), at most `LIMITS.planReviewFindings`, texts
 * capped to the limits, an empty comment drops its finding; ids `rf1`, `rf2` … in the kept order. An
 * answer that is not an object with a `verdict` text or a `findings` list is unusable →
 * PLAN_REVIEW_FAILED {reason: 'output'}. Pure.
 */
import { z } from 'zod';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import { planReviewSeveritySchema, type PlanReview, type PlanReviewFinding } from '@shared/model';
import type { PlanReviewOutcome } from '../../backend/types';

export interface ParsedPlanReview {
  verdict: string;
  findings: PlanReviewFinding[];
  /** Findings that were invalid, empty or beyond the limit. */
  dropped: number;
}

const answerSchema = z.looseObject({
  verdict: z.unknown().optional(),
  findings: z.unknown().optional(),
});

const findingSchema = z.looseObject({
  severity: z
    .string()
    .transform((value) => value.trim().toLowerCase())
    .pipe(planReviewSeveritySchema),
  quote: z.string().catch(''),
  comment: z.string(),
});

/** The structured output of the reviewer; null = unusable. */
export function parsePlanReviewOutput(output: unknown): ParsedPlanReview | null {
  const answer = answerSchema.safeParse(output);
  if (!answer.success) return null;
  const { verdict, findings } = answer.data;
  if (typeof verdict !== 'string' && !Array.isArray(findings)) return null;
  const raw: readonly unknown[] = Array.isArray(findings) ? findings : [];
  const kept: PlanReviewFinding[] = [];
  let dropped = 0;
  for (const candidate of raw) {
    const parsed = findingSchema.safeParse(candidate);
    const comment = parsed.success ? parsed.data.comment.trim() : '';
    if (!parsed.success || comment === '' || kept.length >= LIMITS.planReviewFindings) {
      dropped += 1;
      continue;
    }
    kept.push({
      id: `rf${String(kept.length + 1)}`,
      severity: parsed.data.severity,
      quote: parsed.data.quote.trim().slice(0, LIMITS.planAnnotationQuoteChars),
      comment: comment.slice(0, LIMITS.planAnnotationChars),
      state: 'open',
    });
  }
  return {
    verdict: typeof verdict === 'string' ? verdict.trim().slice(0, LIMITS.planReviewVerdictChars) : '',
    findings: kept,
    dropped,
  };
}

/**
 * The finished review of the run `running` for the backend's outcome: `done` (findings, verdict,
 * cost, the result's model), `failed` (error, cost) or `cancelled`. `dropped` for the log.
 */
export function finishedPlanReview(
  running: PlanReview,
  outcome: PlanReviewOutcome,
  at: string,
): { review: PlanReview; dropped: number } {
  const costUsd =
    outcome.costUsd !== null && Number.isFinite(outcome.costUsd) && outcome.costUsd >= 0
      ? outcome.costUsd
      : null;
  const base: PlanReview = { ...running, finishedAt: at, costUsd };
  if (!outcome.ok) {
    return outcome.cancelled
      ? { review: { ...base, state: 'cancelled' }, dropped: 0 }
      : { review: { ...base, state: 'failed', error: outcome.error }, dropped: 0 };
  }
  const parsed = parsePlanReviewOutput(outcome.output);
  if (parsed === null) {
    return {
      review: { ...base, state: 'failed', error: makeError('PLAN_REVIEW_FAILED', { reason: 'output' }) },
      dropped: 0,
    };
  }
  const model = outcome.model === null ? running.model : outcome.model.slice(0, LIMITS.modelChars);
  return {
    review: { ...base, state: 'done', model, verdict: parsed.verdict, findings: parsed.findings },
    dropped: parsed.dropped,
  };
}

/** A run Parallax stopped itself: `cancelled` (the user) or `failed` after the wall-clock cap. */
export function stoppedPlanReview(running: PlanReview, reason: 'cancel' | 'timeout', at: string): PlanReview {
  return reason === 'cancel'
    ? { ...running, state: 'cancelled', finishedAt: at }
    : {
        ...running,
        state: 'failed',
        finishedAt: at,
        error: makeError('PLAN_REVIEW_FAILED', { reason: 'timeout' }),
      };
}
