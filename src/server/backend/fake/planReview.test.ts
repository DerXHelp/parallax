import { describe, expect, it } from 'vitest';
import { makeError } from '@shared/errors';
import { SAMPLE_IDS } from '@shared/samples';
import { planReviewInstructions, planReviewPrompt } from '../../sessions/planReview/prompt';
import { createFakeBackend, FAKE_PLAN_REVIEW_DELAY_MS, FAKE_PLAN_REVIEW_MODEL } from '../fakeBackend';
import type { PlanReviewRequest } from '../types';
import { firstPlanPassage, planOfPrompt } from './planReview';

const PLAN = '## Plan\n- Create `hello.txt` with the content `hello`.\n- Reply with exactly: IMPLEMENTED\n';

function request(
  p: Partial<PlanReviewRequest> & { plan?: string; language?: 'en' | 'de' } = {},
): PlanReviewRequest {
  const { plan = PLAN, language = 'en', ...rest } = p;
  return {
    launch: {
      profileId: SAMPLE_IDS.profile,
      executablePath: 'C:\\Users\\u\\.local\\bin\\claude.exe',
      executableVersion: null,
      env: { PARALLAX: '1' },
      configDir: null,
      sdkOptions: {},
      extraArgs: {},
      allowDangerouslySkipPermissions: false,
      autoCompactWindow: null,
      contextWindow: null,
    },
    cwd: 'C:\\Work\\Repo',
    model: null,
    instructions: planReviewInstructions(language),
    prompt: planReviewPrompt(plan, 1),
    outputSchema: {},
    maxBudgetUsd: 2,
    maxTurns: 40,
    signal: new AbortController().signal,
    ...rest,
  };
}

describe('fake plan review (WP-141)', () => {
  it('reads the plan from the prompt; the first list item verbatim, else the first paragraph', () => {
    expect(planOfPrompt(planReviewPrompt(PLAN, 2))).toBe(PLAN.trim());
    expect(planOfPrompt('no tags')).toBe('');
    expect(firstPlanPassage(PLAN)).toBe('Create `hello.txt` with the content `hello`.');
    expect(firstPlanPassage('# Title\n\n1. Numbered step\n')).toBe('Numbered step');
    expect(firstPlanPassage('# Title\n\nJust a paragraph.\nSecond line.')).toBe('Just a paragraph.');
    expect(firstPlanPassage(`- ${'x'.repeat(300)}`)).toHaveLength(200);
  });

  it('ok: two findings (medium with the quote, low general), a verdict, cost 0, the request is kept', async () => {
    const backend = createFakeBackend({ planReview: { delayMs: 0 } });
    const req = request({ model: 'claude-sonnet-5-5' });
    expect(await backend.reviewPlan(req)).toEqual({
      ok: true,
      model: 'claude-sonnet-5-5',
      costUsd: 0,
      output: {
        verdict: expect.any(String) as string,
        findings: [
          {
            severity: 'medium',
            quote: 'Create `hello.txt` with the content `hello`.',
            comment: expect.any(String) as string,
          },
          { severity: 'low', quote: '', comment: expect.any(String) as string },
        ],
      },
    });
    expect(backend.planReviews.at(-1)).toBe(req);
  });

  it('German instructions → German texts; no model → the fake model', async () => {
    const backend = createFakeBackend({ planReview: { delayMs: 0 } });
    const outcome = await backend.reviewPlan(request({ language: 'de' }));
    expect(outcome).toMatchObject({ ok: true, model: FAKE_PLAN_REVIEW_MODEL });
    expect(JSON.stringify(outcome)).toContain('Der Plan');
  });

  it('levers: empty, fail (budget), hang until aborted; switched between steps', async () => {
    const backend = createFakeBackend({ planReview: { delayMs: 0, result: 'empty' } });
    expect(await backend.reviewPlan(request())).toMatchObject({ ok: true, output: { findings: [] } });
    backend.planReviewOptions.result = 'fail';
    expect(await backend.reviewPlan(request())).toEqual({
      ok: false,
      cancelled: false,
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'budget' }),
      costUsd: 0,
    });
    backend.planReviewOptions.result = 'hang';
    const controller = new AbortController();
    const pending = backend.reviewPlan(request({ signal: controller.signal }));
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, cancelled: true, costUsd: null });
  });

  it('a keyword in the plan wins (dev, E2E); the default wait is cancellable', async () => {
    const backend = createFakeBackend({ planReview: { delayMs: 0 } });
    expect(
      await backend.reviewPlan(request({ plan: `${PLAN}- Revision 2: fake:review-empty\n` })),
    ).toMatchObject({
      ok: true,
      output: { findings: [] },
    });
    expect(await backend.reviewPlan(request({ plan: `${PLAN}- fake:review-fail\n` }))).toMatchObject({
      ok: false,
      cancelled: false,
    });
    expect(FAKE_PLAN_REVIEW_DELAY_MS).toBe(400);
    const slow = createFakeBackend();
    const controller = new AbortController();
    const pending = slow.reviewPlan(request({ signal: controller.signal }));
    controller.abort();
    expect(await pending).toMatchObject({ cancelled: true });
    const aborted = new AbortController();
    aborted.abort();
    expect(await slow.reviewPlan(request({ signal: aborted.signal }))).toMatchObject({ cancelled: true });
  });
});
