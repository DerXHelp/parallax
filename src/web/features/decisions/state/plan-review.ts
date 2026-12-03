import { useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { parseSessionKey, type DecisionId, type Language, type ModelName } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { PlanDecision, PlanReview, PlanReviewFinding } from '@shared/model';
import { newAnnotationId } from '@web/lib/ids';
import { splitPlanBlocks } from '@web/lib/plan-blocks';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { findingAnnotation } from '../lib/plan-review';
import { getPlanAnnotations, savePlanAnnotations } from './annotations';

/**
 * WP-141 (ADR-294): the plan review of this window. The server keeps the review in the decision
 * (`decision.reviewPlan`, `decision.cancelPlanReview`, `decision.resolvePlanFinding`; every window gets
 * `decision.upsert`). Here: findings this window adopted or dismissed show so at once (an overlay per
 * review until the server's finding says the same; on a failure the finding is open again, notice), a
 * start on its way and its error (the tab shows it in the block), and the reviews this window saw per
 * plan version – an answered decision leaves the session's view, its version still shows its review
 * read-only (`plan.read` carries none).
 */

type Resolution = 'adopted' | 'dismissed';

interface PlanReviewState {
  /** Per review id: findings this window resolved, until the server's review says so. */
  resolving: Readonly<Record<string, Readonly<Record<string, Resolution>>>>;
  /** A start of this window is on its way (per decision). */
  starting: Readonly<Record<DecisionId, true>>;
  /** The last failed start per decision. */
  startErrors: Readonly<Record<DecisionId, ErrorPayload>>;
  /** Per `sessionKey|version`: the last review this window saw on that version's decision. */
  seen: Readonly<Record<string, PlanReview>>;
}

const EMPTY: PlanReviewState = { resolving: {}, starting: {}, startErrors: {}, seen: {} };

const store = createStore<PlanReviewState>(() => EMPTY);

const NO_RESOLUTIONS: Readonly<Record<string, Resolution>> = {};

function seenKey(sessionKey: string, version: number): string {
  return `${sessionKey}|${String(version)}`;
}

function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  if (!(key in record)) return record;
  const { [key]: _gone, ...rest } = record;
  return rest;
}

function setResolutions(reviewId: string, findingIds: readonly string[], state: Resolution | null): void {
  store.setState((current) => {
    const ids = new Set(findingIds);
    const kept = Object.entries(current.resolving[reviewId] ?? NO_RESOLUTIONS).filter(([id]) => !ids.has(id));
    const added = state === null ? [] : findingIds.map((id) => [id, state] as const);
    return { resolving: { ...current.resolving, [reviewId]: Object.fromEntries([...kept, ...added]) } };
  });
}

/** The findings as this window shows them: the server's state, else what this window just did. */
export function applyResolutions(
  findings: readonly PlanReviewFinding[],
  own: Readonly<Record<string, Resolution>>,
): readonly PlanReviewFinding[] {
  if (Object.keys(own).length === 0) return findings;
  return findings.map((finding) => {
    const local = own[finding.id];
    return finding.state === 'open' && local !== undefined ? { ...finding, state: local } : finding;
  });
}

/** The review's findings with this window's unconfirmed resolutions. */
export function useReviewFindings(review: PlanReview | null): readonly PlanReviewFinding[] {
  const own = useStore(store, (state) =>
    review === null ? NO_RESOLUTIONS : (state.resolving[review.id] ?? NO_RESOLUTIONS),
  );
  return useMemo(() => (review === null ? [] : applyResolutions(review.findings, own)), [own, review]);
}

export function usePlanReviewStarting(decisionId: DecisionId | null): boolean {
  return useStore(store, (state) => decisionId !== null && state.starting[decisionId] === true);
}

export function usePlanReviewStartError(decisionId: DecisionId | null): ErrorPayload | null {
  return useStore(store, (state) => (decisionId === null ? null : (state.startErrors[decisionId] ?? null)));
}

export function clearPlanReviewStartError(decisionId: DecisionId): void {
  store.setState((current) => ({ startErrors: withoutKey(current.startErrors, decisionId) }));
}

/** Remembers the review of an open (or expired) plan decision for its version. */
export function rememberPlanReview(sessionKey: string, version: number, review: PlanReview | null): void {
  if (review === null) return;
  const key = seenKey(sessionKey, version);
  if (store.getState().seen[key] === review) return;
  store.setState((current) => ({ seen: { ...current.seen, [key]: review } }));
}

/** The last review this window saw on `version` (null: none). */
export function useSeenPlanReview(sessionKey: string, version: number | null): PlanReview | null {
  return useStore(store, (state) =>
    version === null ? null : (state.seen[seenKey(sessionKey, version)] ?? null),
  );
}

/**
 * Starts a review of the open plan decision ("Review plan"); resolves the error when the server
 * refused (also kept for the tab's block), else null. The review itself arrives as `decision.upsert`.
 */
export async function startPlanReview(
  sessionKey: string,
  decision: PlanDecision,
  model: ModelName | null,
  language: Language,
): Promise<ErrorPayload | null> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return null;
  store.setState((current) => ({
    starting: { ...current.starting, [decision.id]: true },
    startErrors: withoutKey(current.startErrors, decision.id),
  }));
  try {
    await sendCommand(sessionKey, {
      name: 'decision.reviewPlan',
      entryId: parsed.entryId,
      decisionId: decision.id,
      model,
      language,
    });
    return null;
  } catch (caught) {
    const error = errorPayloadOf(caught);
    store.setState((current) => ({ startErrors: { ...current.startErrors, [decision.id]: error } }));
    return error;
  } finally {
    store.setState((current) => ({ starting: withoutKey(current.starting, decision.id) }));
  }
}

/** Stops the running review of the decision (failures as a notice). */
export async function cancelPlanReview(sessionKey: string, decision: PlanDecision): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  try {
    await sendCommand(sessionKey, {
      name: 'decision.cancelPlanReview',
      entryId: parsed.entryId,
      decisionId: decision.id,
    });
    return true;
  } catch (caught) {
    showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `decisions.review.${decision.id}` });
    return false;
  }
}

/** Marks findings of the review on the server; a refused one is open again (notice). */
async function resolveFindings(
  sessionKey: string,
  decision: PlanDecision,
  review: PlanReview,
  findingIds: readonly string[],
  state: Resolution,
): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  setResolutions(review.id, findingIds, state);
  let ok = true;
  for (const findingId of findingIds) {
    try {
      await sendCommand(sessionKey, {
        name: 'decision.resolvePlanFinding',
        entryId: parsed.entryId,
        decisionId: decision.id,
        reviewId: review.id,
        findingId,
        state,
      });
    } catch (caught) {
      ok = false;
      setResolutions(review.id, [findingId], null);
      showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `decisions.review.${decision.id}` });
    }
  }
  return ok;
}

/** "Dismiss": the finding goes away, nothing else changes. */
export function dismissPlanFinding(
  sessionKey: string,
  decision: PlanDecision,
  review: PlanReview,
  findingId: string,
): Promise<boolean> {
  return resolveFindings(sessionKey, decision, review, [findingId], 'dismissed');
}

/**
 * "Adopt" (one or all): a comment annotation per finding at its place in ONE save of the annotations
 * (`savePlanAnnotations`), then the findings are marked adopted. False when the save was refused (the
 * findings stay open; the save showed its notice).
 */
export async function adoptPlanFindings(
  sessionKey: string,
  decision: PlanDecision,
  review: PlanReview,
  findings: readonly PlanReviewFinding[],
): Promise<boolean> {
  if (findings.length === 0) return true;
  const ids = findings.map((finding) => finding.id);
  setResolutions(review.id, ids, 'adopted');
  const blocks = splitPlanBlocks(decision.plan);
  const createdAt = new Date().toISOString();
  const added = findings.map((finding) => findingAnnotation(blocks, finding, newAnnotationId(), createdAt));
  const saved = await savePlanAnnotations(sessionKey, decision, [...getPlanAnnotations(decision), ...added]);
  if (!saved) {
    setResolutions(review.id, ids, null);
    return false;
  }
  return resolveFindings(sessionKey, decision, review, ids, 'adopted');
}

/** Tests. */
export function resetPlanReviewState(): void {
  store.setState(EMPTY, true);
}
