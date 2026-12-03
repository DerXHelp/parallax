/**
 * WP-141 (ADR-294): the fake plan review – deterministic, without `claude`. After a short wait
 * (`delayMs`, default 400 ms; aborted by the signal) it answers from the plan in the prompt (between
 * `<plan>` and `</plan>`): one `medium` finding quoting the first list item verbatim (else the first
 * paragraph), one general `low` finding (`quote: ''`) and a one-sentence verdict; `costUsd` 0. The
 * texts follow the language the instructions ask for (German or English).
 *
 * Levers: `FakeBackend.planReviewOptions` (tests switch them between steps) – the result `ok`,
 * `empty` (no findings), `fail` (PLAN_REVIEW_FAILED {reason: 'budget'}) or `hang` (until aborted).
 * For dev and E2E a keyword in the plan wins: `fake:review-empty`, `fake:review-fail`,
 * `fake:review-hang` (e.g. through "Keep planning" with that feedback – the fake's next version
 * carries it).
 */
import { makeError } from '@shared/errors';
import { realSetImmediate } from '../../lib/async';
import type { PlanReviewOutcome, PlanReviewRequest } from '../types';

export type FakePlanReviewResult = 'ok' | 'empty' | 'fail' | 'hang';

export interface FakePlanReviewOptions {
  /** Wait before the answer (ms); default 400. */
  delayMs?: number;
  /** Default 'ok'. */
  result?: FakePlanReviewResult;
}

export const FAKE_PLAN_REVIEW_DELAY_MS = 400;
/** Model the fake reports when the request names none. */
export const FAKE_PLAN_REVIEW_MODEL = 'claude-fake-reviewer';
const QUOTE_CHARS = 200;
const KEYWORD = /fake:review-(empty|fail|hang)\b/;

/** The plan between `<plan>` and the last `</plan>` of the prompt ('' without one). */
export function planOfPrompt(prompt: string): string {
  const start = prompt.indexOf('<plan>');
  const end = prompt.lastIndexOf('</plan>');
  if (start < 0 || end < start) return '';
  return prompt.slice(start + '<plan>'.length, end).trim();
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/;

/** First list item (without its marker), else the first paragraph's first line; verbatim, ≤ 200. */
export function firstPlanPassage(plan: string): string {
  const lines = plan.split(/\r?\n/);
  for (const line of lines) {
    const item = LIST_ITEM.exec(line);
    if (item?.[1] !== undefined && item[1].trim() !== '') return item[1].trim().slice(0, QUOTE_CHARS);
  }
  const paragraph = lines.find((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
  return (paragraph ?? '').trim().slice(0, QUOTE_CHARS);
}

function resultOf(plan: string, configured: FakePlanReviewResult): FakePlanReviewResult {
  const keyword = KEYWORD.exec(plan)?.[1];
  return keyword === 'empty' || keyword === 'fail' || keyword === 'hang' ? keyword : configured;
}

/** The structured output a reviewer would give for `plan` (`empty` = no findings). */
export function fakePlanReviewOutput(
  plan: string,
  german: boolean,
  empty: boolean,
): { verdict: string; findings: { severity: string; quote: string; comment: string }[] } {
  if (empty) {
    return {
      verdict: german
        ? 'Der Plan passt zum Code und kann so umgesetzt werden.'
        : 'The plan fits the code and is ready to implement.',
      findings: [],
    };
  }
  const quote = firstPlanPassage(plan);
  return {
    verdict: german
      ? 'Der Plan ist im Kern umsetzbar, der erste Schritt sollte aber noch geklärt werden.'
      : 'The plan is mostly ready; the first step should be clarified first.',
    findings: [
      {
        severity: 'medium',
        quote,
        comment: german
          ? 'Dieser Schritt nennt keine Prüfung, ob die Datei schon existiert. Vorher prüfen und den Fall im Plan beschreiben.'
          : 'This step does not check whether the file already exists. Check it first and describe that case in the plan.',
      },
      {
        severity: 'low',
        quote: '',
        comment: german
          ? 'Der Plan nennt keinen Test für die Änderung. Einen kurzen Test als letzten Schritt ergänzen.'
          : 'The plan names no test for the change. Add a short test as the last step.',
      },
    ],
  };
}

/**
 * true after `ms` (null = never), false as soon as `signal` aborts. A zero wait uses the real
 * setImmediate (Vitest fake timers never hold it).
 */
function waitOrAbort(ms: number | null, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    let timer: NodeJS.Timeout | null = null;
    const onAbort = (): void => {
      if (timer !== null) clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const done = (): void => {
      signal.removeEventListener('abort', onAbort);
      resolve(!signal.aborted);
    };
    if (ms === null) return;
    if (ms <= 0) {
      realSetImmediate(done);
      return;
    }
    timer = setTimeout(done, ms);
    timer.unref();
  });
}

/** The fake run of one review (never rejects). */
export async function runFakePlanReview(
  req: PlanReviewRequest,
  options: FakePlanReviewOptions,
): Promise<PlanReviewOutcome> {
  const cancelled: PlanReviewOutcome = {
    ok: false,
    cancelled: true,
    error: makeError('PLAN_REVIEW_FAILED', { reason: 'failed' }, 'cancelled'),
    costUsd: null,
  };
  const plan = planOfPrompt(req.prompt);
  const result = resultOf(plan, options.result ?? 'ok');
  const delayMs = result === 'hang' ? null : (options.delayMs ?? FAKE_PLAN_REVIEW_DELAY_MS);
  if (!(await waitOrAbort(delayMs, req.signal))) return cancelled;
  if (result === 'fail') {
    return {
      ok: false,
      cancelled: false,
      error: makeError('PLAN_REVIEW_FAILED', { reason: 'budget' }),
      costUsd: 0,
    };
  }
  const german = /in German\.\s*$/.test(req.instructions);
  return {
    ok: true,
    output: fakePlanReviewOutput(plan, german, result === 'empty'),
    model: req.model ?? FAKE_PLAN_REVIEW_MODEL,
    costUsd: 0,
  };
}
