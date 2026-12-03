/**
 * WP-141 (ADR-294) – the plan review through the real manager with the FakeBackend (`fake:plan`),
 * memory stores and the virtual clock: start (running → done as decision.upsert), the request (model,
 * language, folder, env without the entry id, caps), busy, cancel by command, by answering and by the
 * end of the process, the wall-clock cap, an old run never overwrites a newer one, findings adopted /
 * dismissed, the command errors and the record across a restart. Everything published passes the
 * hub-like validation of the memory publisher.
 */
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { PlanDecision, PlanReview } from '@shared/model';
import type { PlanReviewOutcome, PlanReviewRequest } from '../backend/types';
import {
  PLAN_REVIEW_MAX_BUDGET_USD,
  PLAN_REVIEW_MAX_TURNS,
  PLAN_REVIEW_TIMEOUT_MS,
} from './planReview/prompt';
import {
  HARNESS_CWD,
  createEngineHarness,
  type EngineHarness,
  type EngineHarnessOptions,
} from './testing/harness';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SONNET = 'claude-sonnet-5-5';
const harnesses: EngineHarness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

async function setup(options: EngineHarnessOptions = {}): Promise<EngineHarness> {
  const h = await createEngineHarness(options);
  h.backend.planReviewOptions.delayMs = 0;
  harnesses.push(h);
  return h;
}

async function restart(h: EngineHarness): Promise<EngineHarness> {
  harnesses.splice(harnesses.indexOf(h), 1);
  expect(h.errors).toEqual([]);
  const next = await h.restart();
  harnesses.push(next);
  return next;
}

function upserts(h: EngineHarness, entryId: EntryId, decisionId: string): PlanDecision[] {
  return h.publisher
    .opsOf(entryId)
    .flatMap((op) =>
      op.op === 'decision.upsert' && op.decision.kind === 'plan' && op.decision.id === decisionId
        ? [op.decision]
        : [],
    );
}

/** The review the windows see now (latest decision.upsert of the decision). */
function reviewOf(h: EngineHarness, entryId: EntryId, decisionId: string): PlanReview | null {
  return upserts(h, entryId, decisionId).at(-1)?.review ?? null;
}

async function openPlan(h: EngineHarness, entryId: EntryId, version = 1): Promise<PlanDecision> {
  const find = (): PlanDecision | undefined =>
    h.publisher
      .opsOf(entryId)
      .flatMap((op) =>
        op.op === 'decision.upsert' &&
        op.decision.kind === 'plan' &&
        op.decision.version === version &&
        op.decision.state === 'open'
          ? [op.decision]
          : [],
      )
      .at(0);
  await h.waitFor(() => find() !== undefined && h.facts(entryId).decisions.plan === 1);
  await h.settle();
  const decision = find();
  if (decision === undefined) throw new Error(`no plan decision v${String(version)}`);
  return decision;
}

async function planEntry(h: EngineHarness): Promise<{ entryId: EntryId; decision: PlanDecision }> {
  const entryId = await h.create('fake:plan');
  return { entryId, decision: await openPlan(h, entryId) };
}

function review(h: EngineHarness, entryId: EntryId, decisionId: string, model: string | null = SONNET) {
  return h.cmd({ name: 'decision.reviewPlan', entryId, decisionId, model, language: 'en' });
}

/** A backend whose runs the test ends by hand (outcome per run). */
function manualReviews(h: EngineHarness) {
  const runs: { req: PlanReviewRequest; finish: (outcome: PlanReviewOutcome) => void }[] = [];
  h.backend.reviewPlan = (req) =>
    new Promise<PlanReviewOutcome>((resolve) => {
      runs.push({ req, finish: resolve });
    });
  return runs;
}

const OK_OUTPUT = (verdict: string): PlanReviewOutcome => ({
  ok: true,
  output: { verdict, findings: [] },
  model: SONNET,
  costUsd: 0.1,
});

describe('plan review – engine (WP-141, ADR-294)', () => {
  it('start: running at once, then done with the findings – the request carries model, language, folder, caps', async () => {
    const lines: string[] = [];
    const h = await setup({
      logger: pino({ level: 'debug' }, { write: (line: string) => lines.push(line) }),
    });
    const { entryId, decision } = await planEntry(h);
    const itemsBefore = h.publisher.opsOf(entryId).filter((op) => op.op === 'item.upsert').length;
    const factsBefore = h.facts(entryId);
    // The real integration sets both (buildEnv); the reviewer must not carry the entry id.
    const launchSpecFor = h.claude.launchSpecFor.bind(h.claude);
    h.claude.launchSpecFor = async (profileId, id) => {
      const spec = await launchSpecFor(profileId, id);
      return { ...spec, env: { ...spec.env, PARALLAX: '1', PARALLAX_ENTRY_ID: id } };
    };

    expect(
      await h.cmd({
        name: 'decision.reviewPlan',
        entryId,
        decisionId: decision.id,
        model: SONNET,
        language: 'de',
      }),
    ).toEqual({});
    const [running] = upserts(h, entryId, decision.id).flatMap((d) => (d.review === null ? [] : [d.review]));
    expect(running).toMatchObject({
      id: expect.stringMatching(/^rv_[0-9a-f]{32}$/) as string,
      state: 'running',
      model: SONNET,
      finishedAt: null,
      findings: [],
      costUsd: null,
      error: null,
    });
    await h.waitFor(() => reviewOf(h, entryId, decision.id)?.state === 'done');
    const done = reviewOf(h, entryId, decision.id);
    expect(done).toMatchObject({
      id: running?.id,
      state: 'done',
      model: SONNET,
      costUsd: 0,
      finishedAt: expect.any(String) as string,
      error: null,
      findings: [
        {
          id: 'rf1',
          severity: 'medium',
          quote: 'Create `hello.txt` with the content `hello`.',
          state: 'open',
        },
        { id: 'rf2', severity: 'low', quote: '', state: 'open' },
      ],
    });
    expect(done?.verdict).toContain('Der Plan');
    expect((await h.decisions(entryId)).find((d) => d.id === decision.id)).toMatchObject({ review: done });

    const req = h.backend.planReviews.at(-1);
    expect(req).toMatchObject({
      cwd: HARNESS_CWD,
      model: SONNET,
      maxBudgetUsd: PLAN_REVIEW_MAX_BUDGET_USD,
      maxTurns: PLAN_REVIEW_MAX_TURNS,
    });
    expect(req?.instructions).toMatch(/in German\.$/);
    expect(req?.prompt).toContain(`(version 1)`);
    expect(req?.prompt).toContain(`<plan>\n${decision.plan.trim()}`);
    expect(req?.launch.env.PARALLAX).toBe('1');
    expect(Object.keys(req?.launch.env ?? {}).map((key) => key.toUpperCase())).not.toContain(
      'PARALLAX_ENTRY_ID',
    );
    expect(req?.signal.aborted).toBe(false);

    // Never an event of the session: no item, no status change.
    expect(h.publisher.opsOf(entryId).filter((op) => op.op === 'item.upsert')).toHaveLength(itemsBefore);
    expect(h.facts(entryId)).toEqual(factsBefore);
    // Metadata only in the log – never the plan or a finding's text.
    const log = lines.join('\n');
    expect(log).toContain('plan review started');
    expect(log).toContain('plan review ended');
    expect(log).not.toContain('hello.txt');
    expect(log).not.toContain('Der Plan');
  });

  it('busy while one runs; cancel → cancelled at once (backend aborted); a new run replaces it', async () => {
    const h = await setup();
    h.backend.planReviewOptions.result = 'hang';
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    expect(
      await h.cmdError({
        name: 'decision.reviewPlan',
        entryId,
        decisionId: decision.id,
        model: null,
        language: 'en',
      }),
    ).toMatchObject({
      code: 'PLAN_REVIEW_BUSY',
    });
    const first = h.backend.planReviews.at(-1);
    expect(await h.cmd({ name: 'decision.cancelPlanReview', entryId, decisionId: decision.id })).toEqual({});
    expect(reviewOf(h, entryId, decision.id)).toMatchObject({
      state: 'cancelled',
      finishedAt: expect.any(String) as string,
    });
    expect(first?.signal.aborted).toBe(true);
    // No-op when none runs.
    expect(await h.cmd({ name: 'decision.cancelPlanReview', entryId, decisionId: decision.id })).toEqual({});

    h.backend.planReviewOptions.result = 'ok';
    await review(h, entryId, decision.id, null);
    await h.waitFor(() => reviewOf(h, entryId, decision.id)?.state === 'done');
    expect(reviewOf(h, entryId, decision.id)).toMatchObject({ model: 'claude-fake-reviewer' });
    expect(reviewOf(h, entryId, decision.id)?.id).not.toBe(upserts(h, entryId, decision.id)[1]?.review?.id);
  });

  it('answering the plan aborts a running review; the next version starts without one', async () => {
    const h = await setup();
    h.backend.planReviewOptions.result = 'hang';
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    const run = h.backend.planReviews.at(-1);
    await h.cmd({
      name: 'decision.respond',
      entryId,
      decisionId: decision.id,
      response: { kind: 'plan', response: { behavior: 'revise', feedback: 'Add a test step' } },
    });
    expect(run?.signal.aborted).toBe(true);
    const v2 = await openPlan(h, entryId, 2);
    expect(v2.review).toBeNull();
    await h.settle();
    expect(reviewOf(h, entryId, decision.id)?.state).toBe('running');
    expect(
      await h.cmdError({
        name: 'decision.reviewPlan',
        entryId,
        decisionId: decision.id,
        model: null,
        language: 'en',
      }),
    ).toMatchObject({
      code: 'DECISION_ALREADY_RESOLVED',
    });
  });

  it('the end of the process (close) aborts it too', async () => {
    const h = await setup();
    h.backend.planReviewOptions.result = 'hang';
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    const run = h.backend.planReviews.at(-1);
    await h.cmd({ name: 'session.close', entryId });
    expect(run?.signal.aborted).toBe(true);
  });

  it('the wall-clock cap (virtual clock): failed {reason: timeout}, backend aborted', async () => {
    const h = await setup();
    h.backend.planReviewOptions.result = 'hang';
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    h.timers.advance(PLAN_REVIEW_TIMEOUT_MS - 1);
    expect(reviewOf(h, entryId, decision.id)?.state).toBe('running');
    h.timers.advance(1);
    expect(reviewOf(h, entryId, decision.id)).toMatchObject({
      state: 'failed',
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'timeout' }),
    });
    expect(h.backend.planReviews.at(-1)?.signal.aborted).toBe(true);
    await h.settle();
    expect(reviewOf(h, entryId, decision.id)?.state).toBe('failed');
  });

  it('an old run never overwrites a newer one; a failure keeps its error and cost', async () => {
    const h = await setup();
    const runs = manualReviews(h);
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    await h.cmd({ name: 'decision.cancelPlanReview', entryId, decisionId: decision.id });
    await review(h, entryId, decision.id);
    const second = reviewOf(h, entryId, decision.id);
    expect(runs).toHaveLength(2);
    runs[0]?.finish(OK_OUTPUT('from the old run'));
    await h.settle();
    expect(reviewOf(h, entryId, decision.id)).toEqual(second);
    runs[1]?.finish({
      ok: false,
      cancelled: false,
      error: makeError('RATE_LIMIT_REJECTED', { reason: 'rate_limit' }),
      costUsd: 0.04,
    });
    await h.waitFor(() => reviewOf(h, entryId, decision.id)?.state === 'failed');
    expect(reviewOf(h, entryId, decision.id)).toMatchObject({
      id: second?.id,
      error: makeError('RATE_LIMIT_REJECTED', { reason: 'rate_limit' }),
      costUsd: 0.04,
      verdict: '',
    });
  });

  it('findings: adopted / dismissed as decision.upsert (also after done), errors of resolvePlanFinding', async () => {
    const h = await setup();
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    await h.waitFor(() => reviewOf(h, entryId, decision.id)?.state === 'done');
    const reviewId = reviewOf(h, entryId, decision.id)?.id ?? '';
    const resolve = (findingId: string, state: 'adopted' | 'dismissed', id = reviewId) => ({
      name: 'decision.resolvePlanFinding' as const,
      entryId,
      decisionId: decision.id,
      reviewId: id,
      findingId,
      state,
    });
    expect(await h.cmd(resolve('rf1', 'adopted'))).toEqual({});
    expect(await h.cmd(resolve('rf2', 'dismissed'))).toEqual({});
    expect(reviewOf(h, entryId, decision.id)?.findings.map((f) => [f.id, f.state])).toEqual([
      ['rf1', 'adopted'],
      ['rf2', 'dismissed'],
    ]);
    expect(await h.cmdError(resolve('rf1', 'dismissed', 'rv_other'))).toMatchObject({
      code: 'DECISION_OPTION_UNAVAILABLE',
      params: { path: 'review' },
    });
    expect(await h.cmdError(resolve('rf9', 'adopted'))).toEqual(
      makeError('VALIDATION_FAILED', { reason: 'unknown_finding' }),
    );
  });

  it('command errors: unknown entry or decision, not a plan', async () => {
    const h = await setup();
    const entryId = await h.create('fake:permission');
    await h.waitFor(() => h.facts(entryId).decisions.permission === 1);
    const [permission] = await h.decisions(entryId);
    expect(
      await h.cmdError({
        name: 'decision.reviewPlan',
        entryId,
        decisionId: permission?.id ?? '',
        model: null,
        language: 'en',
      }),
    ).toMatchObject({ code: 'DECISION_OPTION_UNAVAILABLE', params: { path: 'review' } });
    expect(
      await h.cmdError({
        name: 'decision.reviewPlan',
        entryId,
        decisionId: 'dc_00000000000000000000000000000099',
        model: null,
        language: 'en',
      }),
    ).toMatchObject({ code: 'DECISION_NOT_FOUND' });
    expect(
      await h.cmdError({
        name: 'decision.reviewPlan',
        entryId: 'en_00000000000000000000000000000099',
        decisionId: permission?.id ?? '',
        model: null,
        language: 'en',
      }),
    ).toMatchObject({ code: 'ENTRY_NOT_FOUND' });
    expect(h.backend.planReviews).toHaveLength(0);
  });

  it('record: a finished review stays on the expired card; one still running after a restart is cancelled', async () => {
    const h = await setup();
    const { entryId, decision } = await planEntry(h);
    await review(h, entryId, decision.id);
    await h.waitFor(() => reviewOf(h, entryId, decision.id)?.state === 'done');
    const done = reviewOf(h, entryId, decision.id);
    const next = await restart(h);
    expect((await next.decisions(entryId)).find((d) => d.id === decision.id)).toMatchObject({
      state: 'expired',
      review: done,
    });

    const h2 = await setup();
    h2.backend.planReviewOptions.result = 'hang';
    const second = await planEntry(h2);
    await review(h2, second.entryId, second.decision.id);
    const run = h2.backend.planReviews.at(-1);
    const after = await restart(h2);
    expect(run?.signal.aborted).toBe(true);
    expect((await after.decisions(second.entryId)).find((d) => d.id === second.decision.id)).toMatchObject({
      state: 'expired',
      review: { state: 'cancelled', finishedAt: expect.any(String) as string },
    });
    expect(
      await after.cmdError({
        name: 'decision.reviewPlan',
        entryId: second.entryId,
        decisionId: second.decision.id,
        model: null,
        language: 'en',
      }),
    ).toMatchObject({ code: 'DECISION_EXPIRED' });
  });
});
