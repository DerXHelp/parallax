import { describe, expect, it } from 'vitest';
import { makeError } from '@shared/errors';
import { PlanReviewTracker } from './planReview';

const OUTPUT = { verdict: 'Ready.', findings: [] };

function result(p: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    total_cost_usd: 0.12,
    structured_output: OUTPUT,
    modelUsage: {
      'claude-haiku-5': { costUSD: 0.01 },
      'claude-sonnet-5-5': { costUSD: 0.11 },
    },
    ...p,
  };
}

function track(...messages: unknown[]): PlanReviewTracker {
  const tracker = new PlanReviewTracker();
  for (const message of messages) tracker.message(message);
  return tracker;
}

describe('PlanReviewTracker (WP-141)', () => {
  it('success → structured_output, cost, the model of init', () => {
    const tracker = track(
      { type: 'system', subtype: 'init', model: 'claude-opus-5' },
      { type: 'assistant', message: { content: [] } },
      result(),
    );
    expect(tracker.finished).toBe(true);
    expect(tracker.outcome(false, 'sonnet')).toEqual({
      ok: true,
      output: OUTPUT,
      model: 'claude-opus-5',
      costUsd: 0.12,
    });
  });

  it('without init: the costliest model of modelUsage, else the requested one; a missing output is null', () => {
    expect(track(result()).outcome(false, null)).toMatchObject({ model: 'claude-sonnet-5-5' });
    expect(
      track(result({ modelUsage: undefined, structured_output: undefined })).outcome(false, 'sonnet'),
    ).toEqual({ ok: true, output: null, model: 'sonnet', costUsd: 0.12 });
  });

  it.each([
    ['error_max_budget_usd', 'budget'],
    ['error_max_turns', 'turns'],
    ['error_max_structured_output_retries', 'output'],
  ] as const)('%s → PLAN_REVIEW_FAILED {reason: %s} with the cost', (subtype, reason) => {
    expect(track(result({ subtype, is_error: true, total_cost_usd: 2.01 })).outcome(false, null)).toEqual({
      ok: false,
      cancelled: false,
      error: makeError('PLAN_REVIEW_FAILED', { reason }),
      costUsd: 2.01,
    });
  });

  it('other failures keep the existing mapping: startup failure, assistant error, API status, else failed', () => {
    const failed = { subtype: 'error_during_execution', is_error: true, total_cost_usd: 0 };
    expect(
      track(result({ ...failed, startup_failure_reason: 'cwd_unavailable' })).outcome(false, null),
    ).toMatchObject({
      error: makeError('CWD_UNAVAILABLE', { reason: 'cwd_unavailable' }),
    });
    expect(
      track({ type: 'assistant', error: 'rate_limit', message: {} }, result(failed)).outcome(false, null),
    ).toMatchObject({ error: makeError('RATE_LIMIT_REJECTED', { reason: 'rate_limit' }) });
    expect(
      track(
        { type: 'assistant', error: 'authentication_failed' },
        result({ ...failed, subtype: 'success' }),
      ).outcome(false, null),
    ).toMatchObject({ error: makeError('CLAUDE_AUTH_FAILED', { reason: 'authentication_failed' }) });
    expect(
      track({ type: 'assistant', error: 'model_not_found' }, result(failed)).outcome(false, null),
    ).toMatchObject({
      error: { code: 'MODEL_NOT_FOUND' },
    });
    expect(track(result({ ...failed, api_error_status: 529 })).outcome(false, null)).toMatchObject({
      error: makeError('API_ERROR', { status: 529 }),
    });
    expect(track(result(failed)).outcome(false, null)).toEqual({
      ok: false,
      cancelled: false,
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'failed' }),
      costUsd: 0,
    });
  });

  it('no result: cancelled when the signal fired, else process; a negative cost is unknown', () => {
    expect(track().outcome(true, null)).toMatchObject({ ok: false, cancelled: true, costUsd: null });
    const crashed = track({ type: 'system', subtype: 'init', model: 'm' });
    crashed.processError();
    expect(crashed.outcome(false, null)).toEqual({
      ok: false,
      cancelled: false,
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'process' }),
      costUsd: null,
    });
    expect(track(result({ total_cost_usd: -1 })).outcome(false, null)).toMatchObject({ costUsd: null });
  });

  it('only the first result counts; unknown and broken messages are ignored', () => {
    const tracker = track(
      null,
      'text',
      { type: 'result' },
      { type: 'system', subtype: 'init', model: 42 },
      result({ total_cost_usd: 0.5 }),
      result({ subtype: 'error_max_turns', total_cost_usd: 0.9 }),
    );
    expect(tracker.outcome(false, null)).toMatchObject({ ok: true, costUsd: 0.5 });
  });
});
