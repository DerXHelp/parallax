import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import { planReviewSchema } from '@shared/model';
import { samplePlanReview, sampleTime } from '@shared/samples';
import { finishedPlanReview, parsePlanReviewOutput, stoppedPlanReview } from './evaluate';

const RUNNING = samplePlanReview({
  state: 'running',
  model: 'claude-sonnet-5-5',
  finishedAt: null,
  verdict: '',
  findings: [],
  costUsd: null,
});
const AT = sampleTime(9);

const finding = (p: Record<string, unknown> = {}): Record<string, unknown> => ({
  severity: 'high',
  quote: 'Create hello.txt',
  comment: 'greeting.txt exists already.',
  ...p,
});

describe('parsePlanReviewOutput (WP-141)', () => {
  it('keeps valid findings in order with ids rf1, rf2 …, state open, trimmed texts', () => {
    expect(
      parsePlanReviewOutput({
        verdict: '  Not ready yet.  ',
        findings: [finding(), finding({ severity: 'Low', quote: '  ', comment: ' Add a test. ' })],
      }),
    ).toEqual({
      verdict: 'Not ready yet.',
      findings: [
        {
          id: 'rf1',
          severity: 'high',
          quote: 'Create hello.txt',
          comment: 'greeting.txt exists already.',
          state: 'open',
        },
        { id: 'rf2', severity: 'low', quote: '', comment: 'Add a test.', state: 'open' },
      ],
      dropped: 0,
    });
  });

  it('drops invalid findings and empty comments (counted), a missing quote is general', () => {
    const parsed = parsePlanReviewOutput({
      verdict: 'Ok.',
      findings: [
        finding({ severity: 'critical' }),
        finding({ comment: '   ' }),
        finding({ comment: 7 }),
        'text',
        null,
        { severity: 'medium', comment: 'No quote given.' },
      ],
    });
    expect(parsed?.dropped).toBe(5);
    expect(parsed?.findings).toEqual([
      { id: 'rf1', severity: 'medium', quote: '', comment: 'No quote given.', state: 'open' },
    ]);
  });

  it('caps: at most LIMITS.planReviewFindings findings, texts at their limits', () => {
    const parsed = parsePlanReviewOutput({
      verdict: 'v'.repeat(LIMITS.planReviewVerdictChars + 50),
      findings: Array.from({ length: LIMITS.planReviewFindings + 3 }, (_, i) =>
        finding({
          quote: 'q'.repeat(LIMITS.planAnnotationQuoteChars + 1),
          comment: `${String(i)}${'c'.repeat(LIMITS.planAnnotationChars)}`,
        }),
      ),
    });
    expect(parsed?.findings).toHaveLength(LIMITS.planReviewFindings);
    expect(parsed?.dropped).toBe(3);
    expect(parsed?.verdict).toHaveLength(LIMITS.planReviewVerdictChars);
    expect(parsed?.findings[0]?.quote).toHaveLength(LIMITS.planAnnotationQuoteChars);
    expect(parsed?.findings[0]?.comment).toHaveLength(LIMITS.planAnnotationChars);
    expect(parsed?.findings.at(-1)?.id).toBe(`rf${String(LIMITS.planReviewFindings)}`);
  });

  it('tolerant: a missing verdict or findings list; unusable without both or when not an object', () => {
    expect(parsePlanReviewOutput({ findings: [finding()] })).toMatchObject({ verdict: '', dropped: 0 });
    expect(parsePlanReviewOutput({ verdict: 'Sound.' })).toEqual({
      verdict: 'Sound.',
      findings: [],
      dropped: 0,
    });
    for (const output of [null, undefined, 'text', 42, [finding()], {}, { verdict: 1, findings: 'x' }]) {
      expect(parsePlanReviewOutput(output)).toBeNull();
    }
  });
});

describe('finishedPlanReview / stoppedPlanReview (WP-141)', () => {
  it('done: findings, verdict, cost and the model of the result – valid for the contract', () => {
    const { review, dropped } = finishedPlanReview(
      RUNNING,
      {
        ok: true,
        output: { verdict: 'Fix one thing.', findings: [finding(), finding({ severity: 'nope' })] },
        model: 'claude-sonnet-5-5-20261101',
        costUsd: 0.31,
      },
      AT,
    );
    expect(dropped).toBe(1);
    expect(review).toEqual({
      ...RUNNING,
      state: 'done',
      model: 'claude-sonnet-5-5-20261101',
      finishedAt: AT,
      verdict: 'Fix one thing.',
      findings: [
        {
          id: 'rf1',
          severity: 'high',
          quote: 'Create hello.txt',
          comment: 'greeting.txt exists already.',
          state: 'open',
        },
      ],
      costUsd: 0.31,
    });
    expect(planReviewSchema.parse(review)).toEqual(review);
  });

  it('done without a model of the result keeps the requested one; unusable output → failed output', () => {
    expect(
      finishedPlanReview(
        RUNNING,
        { ok: true, output: { verdict: 'Ok.', findings: [] }, model: null, costUsd: null },
        AT,
      ).review,
    ).toMatchObject({ state: 'done', model: 'claude-sonnet-5-5', costUsd: null, findings: [] });
    expect(
      finishedPlanReview(RUNNING, { ok: true, output: 'oops', model: 'm', costUsd: 0.2 }, AT).review,
    ).toEqual({
      ...RUNNING,
      state: 'failed',
      finishedAt: AT,
      costUsd: 0.2,
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'output' }),
    });
  });

  it('failed keeps the error and the cost, cancelled has no error; a bad cost is unknown', () => {
    const error = makeError('PLAN_REVIEW_FAILED', { reason: 'budget' });
    expect(
      finishedPlanReview(RUNNING, { ok: false, cancelled: false, error, costUsd: 2.02 }, AT).review,
    ).toEqual({
      ...RUNNING,
      state: 'failed',
      finishedAt: AT,
      costUsd: 2.02,
      error,
    });
    expect(
      finishedPlanReview(RUNNING, { ok: false, cancelled: true, error, costUsd: Number.NaN }, AT).review,
    ).toEqual({ ...RUNNING, state: 'cancelled', finishedAt: AT, costUsd: null, error: null });
  });

  it('stopped by Parallax: cancel → cancelled, timeout → failed {reason: timeout}', () => {
    expect(stoppedPlanReview(RUNNING, 'cancel', AT)).toEqual({
      ...RUNNING,
      state: 'cancelled',
      finishedAt: AT,
    });
    const timedOut = stoppedPlanReview(RUNNING, 'timeout', AT);
    expect(timedOut).toEqual({
      ...RUNNING,
      state: 'failed',
      finishedAt: AT,
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'timeout' }),
    });
    expect(planReviewSchema.parse(timedOut)).toEqual(timedOut);
  });
});
