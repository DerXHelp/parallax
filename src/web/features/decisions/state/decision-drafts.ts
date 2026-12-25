import { useCallback, useEffect } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { DecisionId } from '@shared/common';
import type { Decision } from '@shared/model';
import { useSessionMeta } from '@web/state/hooks';
import type { SessionStateOwner } from '@web/state/session-cleanup';
import type { AnnotationDraft } from '../lib/annotation-draft';
import type { ElicitationDraft } from '../lib/elicitation';
import type { QuestionDraft } from '../lib/question';

/**
 * WP-167: what the user entered in a decision's card or in the plan tab and has not sent yet, per
 * `decisionId`. The cards unmount when another session, decision or tab is shown; the entries stay until
 * the decision is gone (`useDropResolvedDrafts`, `SessionStateOwner`). Only in memory, never in the
 * browser's storage: an MCP server's form may ask for secrets.
 */

export interface QuestionCardDraft {
  /** One per question. */
  drafts: readonly QuestionDraft[];
  notesOpen: readonly boolean[];
  /** The shown question (tab). */
  active: number;
}

/** What the "deny" form does: send the reason, or also stop the turn. */
export type DenyFormMode = 'reason' | 'stop';

export interface DenialDraft {
  /** The open form; null = closed (the reason stays for the next time). */
  mode: DenyFormMode | null;
  reason: string;
}

export interface DecisionDraftSlots {
  question: QuestionCardDraft;
  denial: DenialDraft;
  elicitation: ElicitationDraft;
  /** The open editor of an annotation in the plan. */
  planComment: AnnotationDraft;
}

interface Entry {
  sessionKey: string;
  slots: Partial<DecisionDraftSlots>;
}

const store = createStore<Readonly<Record<DecisionId, Entry>>>(() => ({}));

type Update<V> = V | null | ((current: V | null) => V | null);

export function getDecisionDraft<S extends keyof DecisionDraftSlots>(
  decisionId: DecisionId,
  slot: S,
): DecisionDraftSlots[S] | null {
  return store.getState()[decisionId]?.slots[slot] ?? null;
}

export function setDecisionDraft<S extends keyof DecisionDraftSlots>(
  sessionKey: string,
  decisionId: DecisionId,
  slot: S,
  value: DecisionDraftSlots[S] | null,
): void {
  store.setState((state) => {
    const { [slot]: _previous, ...rest } = state[decisionId]?.slots ?? {};
    const slots: Partial<DecisionDraftSlots> = value === null ? rest : { ...rest, [slot]: value };
    return { [decisionId]: { sessionKey, slots } };
  });
}

/** The session a decision's entries belong to (null = nothing entered). */
export function decisionDraftSession(decisionId: DecisionId): string | null {
  return store.getState()[decisionId]?.sessionKey ?? null;
}

/** One entry of a decision, null = nothing yet; without a decision (read-only views) always null. */
export function useDecisionDraft<S extends keyof DecisionDraftSlots>(
  sessionKey: string,
  decisionId: DecisionId | null,
  slot: S,
): [DecisionDraftSlots[S] | null, (next: Update<DecisionDraftSlots[S]>) => void] {
  const value = useStore(store, (state) =>
    decisionId === null ? null : (state[decisionId]?.slots[slot] ?? null),
  );
  const set = useCallback(
    (next: Update<DecisionDraftSlots[S]>) => {
      if (decisionId === null) return;
      const resolved = typeof next === 'function' ? next(getDecisionDraft(decisionId, slot)) : next;
      setDecisionDraft(sessionKey, decisionId, slot, resolved);
    },
    [decisionId, sessionKey, slot],
  );
  return [value, set];
}

/** Drops the session's entries whose decision is not in `keep`. */
export function dropDecisionDrafts(sessionKey: string, keep: ReadonlySet<DecisionId>): void {
  const state = store.getState();
  const kept = Object.entries(state).filter(([id, entry]) => entry.sessionKey !== sessionKey || keep.has(id));
  if (kept.length === Object.keys(state).length) return;
  store.setState(Object.fromEntries(kept), true);
}

/** Decision bar: entries go with their decision – also one resolved while another session was shown. */
export function useDropResolvedDrafts(sessionKey: string, decisions: readonly Decision[]): void {
  const { hasView } = useSessionMeta(sessionKey);
  useEffect(() => {
    if (hasView) dropDecisionDrafts(sessionKey, new Set(decisions.map((decision) => decision.id)));
  }, [decisions, hasView, sessionKey]);
}

const NOTHING: ReadonlySet<DecisionId> = new Set();

/** For `installSessionCleanup`: a removed session releases its entries. */
export const DECISIONS_SESSION_STATE: SessionStateOwner = {
  sessionKeys: () => Object.values(store.getState()).map((entry) => entry.sessionKey),
  release(sessionKey) {
    dropDecisionDrafts(sessionKey, NOTHING);
  },
};

/** Tests. */
export function resetDecisionDrafts(): void {
  store.setState({}, true);
}
