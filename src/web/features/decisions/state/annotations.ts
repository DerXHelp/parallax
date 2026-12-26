import { useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { parseSessionKey, type DecisionId } from '@shared/common';
import type { PlanAnnotation, PlanDecision } from '@shared/model';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';
import { applyAnnotationDraft, isDraftUnsaved, withOpenDraft } from '../lib/annotation-draft';
import {
  decisionDraftSession,
  getDecisionDraft,
  setDecisionDraft,
  useDecisionDraft,
} from './decision-drafts';

/**
 * WP-93 (ADR-234): annotations of an open plan decision. The server keeps them in the decision
 * (`decision.annotatePlan` replaces the whole list, every window gets `decision.upsert`); this
 * window shows its own change at once: an overlay per decision until the decision from the server
 * carries the same list (echo and ack may come in either order; after the ack at most
 * `SETTLE_AFTER_ACK_MS`, then the server's list wins). On a failure the server's list is shown
 * again (notice).
 */

interface Pending {
  annotations: readonly PlanAnnotation[];
  token: number;
  /** The server accepted the change (its echo may still be on the way). */
  acked: boolean;
}

/** Longest wait for the echo after the ack (another window may have changed the list meanwhile). */
export const SETTLE_AFTER_ACK_MS = 2_000;

/**
 * WP-140 review: longest wait of an answer (feedback, notes) for this window's change to reach the
 * server – the server keeps its own list with the record, so both must be the same.
 */
export const SAVE_WAIT_MS = 10_000;

const store = createStore<Readonly<Record<DecisionId, Pending>>>(() => ({}));
let nextToken = 0;

const NONE: readonly PlanAnnotation[] = [];

function sameAnnotations(a: readonly PlanAnnotation[], b: readonly PlanAnnotation[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, index) => {
      const y = b[index];
      return (
        x.id === y?.id &&
        x.kind === y.kind &&
        x.block === y.block &&
        x.quote === y.quote &&
        x.prefix === y.prefix &&
        x.suffix === y.suffix &&
        x.comment === y.comment &&
        x.replacement === y.replacement &&
        x.createdAt === y.createdAt
      );
    })
  );
}

function shown(pending: Pending | undefined, decision: PlanDecision): readonly PlanAnnotation[] {
  if (pending === undefined) return decision.annotations;
  if (pending.acked && sameAnnotations(pending.annotations, decision.annotations))
    return decision.annotations;
  return pending.annotations;
}

/** The annotations shown for `decision`: this window's unconfirmed change, else the server's. */
export function usePlanAnnotations(decision: PlanDecision | null): readonly PlanAnnotation[] {
  const pending = useStore(store, (state) => (decision === null ? undefined : state[decision.id]));
  return decision === null ? NONE : shown(pending, decision);
}

/** Non-reactive read (send path). */
export function getPlanAnnotations(decision: PlanDecision): readonly PlanAnnotation[] {
  return shown(store.getState()[decision.id], decision);
}

/**
 * WP-167: the annotations an answer sends – with the comment still open in the plan's editor (the answers
 * save it first, `whenPlanAnnotationsSaved`).
 */
export function usePlanAnnotationsToSend(decision: PlanDecision | null): readonly PlanAnnotation[] {
  const annotations = usePlanAnnotations(decision);
  const [draft] = useDecisionDraft('', decision?.id ?? null, 'planComment');
  return useMemo(() => withOpenDraft(annotations, draft), [annotations, draft]);
}

/** WP-167: the plan's editor holds a comment that is not saved yet (non-reactive). */
export function hasOpenPlanComment(decision: PlanDecision): boolean {
  const draft = getDecisionDraft(decision.id, 'planComment');
  return draft !== null && isDraftUnsaved(draft);
}

/** Reactive `hasOpenPlanComment`. */
export function useOpenPlanComment(decision: PlanDecision): boolean {
  const [draft] = useDecisionDraft('', decision.id, 'planComment');
  return draft !== null && isDraftUnsaved(draft);
}

/** Saves the comment open in the plan's editor (null: none); refused = it is back in the editor. */
function saveOpenComment(decision: PlanDecision): Promise<boolean> | null {
  const draft = getDecisionDraft(decision.id, 'planComment');
  const sessionKey = decisionDraftSession(decision.id);
  if (draft === null || sessionKey === null || !isDraftUnsaved(draft)) return null;
  const { annotations } = applyAnnotationDraft(getPlanAnnotations(decision), draft);
  setDecisionDraft(sessionKey, decision.id, 'planComment', null);
  return savePlanAnnotations(sessionKey, decision, annotations).then((ok) => {
    if (!ok && getDecisionDraft(decision.id, 'planComment') === null) {
      setDecisionDraft(sessionKey, decision.id, 'planComment', draft);
    }
    return ok;
  });
}

/** A change of this window is on its way to the server (sent, not yet acknowledged). */
function saving(decisionId: DecisionId): boolean {
  const pending = store.getState()[decisionId];
  return pending !== undefined && !pending.acked;
}

/**
 * WP-140 review: a change of this window's annotations of `decision` is on its way (non-reactive) – or, WP-167,
 * still in the plan's editor: an answer waits for `whenPlanAnnotationsSaved` first.
 */
export function planAnnotationsSaving(decision: PlanDecision): boolean {
  return saving(decision.id) || hasOpenPlanComment(decision);
}

/**
 * WP-140 review: resolves `true` once no change of the decision's annotations is on its way to the
 * server (at once when none is) – then this window shows what the server keeps (a refused change is
 * gone again). `false` after `timeoutMs`. The answers that send the annotations wait for it, so the
 * record holds exactly the annotations that went to Claude. WP-167: a comment still open in the plan's editor
 * is saved first (`false` when the server refused it; it is back in the editor then).
 */
export async function whenPlanAnnotationsSaved(
  decision: PlanDecision,
  timeoutMs = SAVE_WAIT_MS,
): Promise<boolean> {
  const opened = saveOpenComment(decision);
  if (!(await whenSettled(decision, timeoutMs))) return false;
  return opened === null || (await opened);
}

function whenSettled(decision: PlanDecision, timeoutMs: number): Promise<boolean> {
  if (!saving(decision.id)) return Promise.resolve(true);
  return new Promise((resolve) => {
    // Both callbacks run later (a store change, the timer), never before both exist.
    const unsubscribe = store.subscribe(() => {
      if (saving(decision.id)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(true);
    });
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(false);
    }, timeoutMs);
  });
}

function settle(decisionId: DecisionId, token: number): void {
  // Replace, not merge: a merge would keep the removed key.
  store.setState((state) => {
    if (state[decisionId]?.token !== token) return state;
    const { [decisionId]: _done, ...rest } = state;
    return rest;
  }, true);
}

/** Replaces the annotations of the open plan decision; false when the server refused. */
export async function savePlanAnnotations(
  sessionKey: string,
  decision: PlanDecision,
  annotations: readonly PlanAnnotation[],
): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  nextToken += 1;
  const token = nextToken;
  store.setState((state) => ({ ...state, [decision.id]: { annotations, token, acked: false } }));
  try {
    await sendCommand(sessionKey, {
      name: 'decision.annotatePlan',
      entryId: parsed.entryId,
      decisionId: decision.id,
      annotations: [...annotations],
    });
  } catch (caught) {
    settle(decision.id, token);
    showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `decisions.annotate.${decision.id}` });
    return false;
  }
  store.setState((state) => {
    const pending = state[decision.id];
    return pending?.token === token ? { ...state, [decision.id]: { ...pending, acked: true } } : state;
  });
  setTimeout(() => {
    settle(decision.id, token);
  }, SETTLE_AFTER_ACK_MS);
  return true;
}

/** Tests. */
export function resetPlanAnnotations(): void {
  store.setState({}, true);
  nextToken = 0;
}
