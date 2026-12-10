import { useEffect, useMemo } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { DecisionId } from '@shared/common';
import { deriveDisplayStatus, openDecisionCount } from '@shared/status';
import { retryUntil } from '@web/lib/retry-until';
import { groupKeysOfEntry, type SidebarLayout } from '@web/lib/session-order';
import {
  arriveAt,
  currentOf,
  deferSession,
  remainingCandidates,
  stepBack,
  walkthroughCandidates,
  walkthroughSignature,
  type WalkthroughCandidate,
  type WalkthroughReason,
  type WalkthroughRound,
} from '@web/lib/walkthrough';
import { selectSessionRecord, selectSummary, useSelectedSession, type SummaryEntry } from '@web/state/hooks';
import { showTextNotice } from '@web/state/notices';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore } from '@web/state/store';
import {
  beginRound,
  endRound,
  finishRound,
  getWalkthrough,
  setRound,
  setWalkthroughHint,
  useIncludeUnread,
} from '@web/state/walkthrough';
import { focusDecisionWhenReady } from '../decision-focus';
import { clearSidebarFilter, expandGroups, setArchiveView } from '../navigation/sidebar-view';
import { focusSessionInput } from '../NewSessionForm';
import { useOwnActions, type OwnAction } from '../own-actions';
import { requestShell } from '../requests';
import { isEditable, useShortcut } from '../shortcuts';
import { focusTextQuestionWhenReady } from '../text-question-focus';

/**
 * WP-159 §3.7 (ADR-313): the walk-through's driver. `useWalkthroughDriver(layout)` runs in the Sidebar
 * (mounted in every window width, also collapsed): it computes the round's candidates from the
 * sidebar's full layout, registers Alt+Shift+N, follows the selection and listens to `own-actions`.
 * The bar (`WalkthroughBar`), the start buttons, Alt+N and `/exit` call the functions below.
 *
 * - **Moving on** (Next, Alt+N, after an own action): the shown session is set aside with its current
 *   signature, then the first remaining candidate opens – like `useNextWaiting` the archive view is
 *   left, a filter that hides it is reset and its groups are expanded.
 * - **Arriving:** the decision bar (the oldest open decision, once the view is there), the card
 *   "Questions in text" (first unanswered question) or "Since you were last here" in the transcript –
 *   each waits up to 3 s for the pane.
 * - **Own actions** of the round's current session move on after a short settling time (the store
 *   catches up with the sent message: the draft is cleared, resolved decisions leave the view) – not
 *   while a decision is left (counted from the view's open decisions without the reported ids), not
 *   while the message field holds text or the focus sits in a filled text field; then the bar says
 *   "Next with Alt+N".
 * - **Choosing** another waiting session by hand makes it the round's current one (no focus move);
 *   another session leaves the round as it is – Next goes on with the round.
 */

type Candidate = WalkthroughCandidate<SummaryEntry>;

interface DriverContext {
  layout: SidebarLayout<SummaryEntry> | null;
  candidates: readonly Candidate[];
}

const NO_CANDIDATES: readonly Candidate[] = Object.freeze([]);
const contextStore = createStore<DriverContext>(() => ({ layout: null, candidates: NO_CANDIDATES }));

/** Shortcut that starts (or restarts) a round. */
export const WALKTHROUGH_START_KEYS = 'Alt+Shift+N';

/**
 * Waits after an own action before deciding (ms, cumulative attempts): the first look comes once the
 * store applied the server's answer; a draft that is still there gets two more looks before the bar
 * shows "Next with Alt+N" instead.
 */
export const WALKTHROUGH_SETTLE_MS: readonly number[] = [250, 600, 1200];

let pendingCheck: ReturnType<typeof setTimeout> | null = null;
const arrivalCancels: (() => void)[] = [];
/** Decisions the user answered in the round's current session (`own-actions`). */
const reported = new Map<string, Set<DecisionId>>();

function cancelPendingCheck(): void {
  if (pendingCheck !== null) clearTimeout(pendingCheck);
  pendingCheck = null;
}

function cancelArrival(): void {
  for (const cancel of arrivalCancels.splice(0)) cancel();
}

function isOpenSession(sessionKey: string): boolean {
  const summary = selectSummary(clientStore.getState(), sessionKey);
  return summary !== null && !summary.archived;
}

/** Sets `sessionKey` aside with the signature of its summary now (unknown sessions stay as they are). */
function deferNow(round: WalkthroughRound, sessionKey: string): WalkthroughRound {
  const summary = selectSummary(clientStore.getState(), sessionKey);
  if (summary === null) return round;
  const kind = deriveDisplayStatus(summary.status, new Date()).kind;
  return deferSession(round, sessionKey, walkthroughSignature(summary, kind));
}

function pickNext(round: WalkthroughRound, skip: string | null): Candidate | null {
  const { candidates } = contextStore.getState();
  return (
    remainingCandidates(candidates, round).find(
      (candidate) => candidate.sessionKey !== skip && isOpenSession(candidate.sessionKey),
    ) ?? null
  );
}

/** Makes the session's row reachable like `useNextWaiting` does (archive view, filter, groups). */
function revealInSidebar(sessionKey: string): void {
  const { layout } = contextStore.getState();
  if (layout === null) return;
  const full = layout.unfiltered ?? layout;
  const item = full.order.find((ordered) => ordered.entry.sessionKey === sessionKey);
  setArchiveView(false);
  if (item === undefined) return;
  if (!layout.order.some((ordered) => ordered.entry.sessionKey === sessionKey)) clearSidebarFilter();
  expandGroups(groupKeysOfEntry(full, item.entry));
}

function oldestDecisionId(sessionKey: string): DecisionId | null | undefined {
  const view = selectSessionRecord(clientStore.getState(), sessionKey).view;
  if (view === null) return undefined;
  const open = view.decisions.find((decision) => decision.state === 'open');
  return (open ?? view.decisions[0])?.id ?? null;
}

/** Focus on arrival; `null` (not a candidate any more) = the message field. */
function arrive(sessionKey: string, reason: WalkthroughReason | null): void {
  cancelArrival();
  switch (reason) {
    case 'decision':
    case 'resume':
      // The bar's handler needs the decision's id: wait for the view, then for the bar.
      arrivalCancels.push(
        retryUntil(`walkthrough-arrive:${sessionKey}`, () => {
          const id = oldestDecisionId(sessionKey);
          if (id === undefined) return false;
          arrivalCancels.push(focusDecisionWhenReady(sessionKey, id));
          return true;
        }),
      );
      return;
    case 'text-questions':
      arrivalCancels.push(focusTextQuestionWhenReady(sessionKey, null));
      return;
    case 'unread':
      arrivalCancels.push(
        retryUntil(`walkthrough-reveal:${sessionKey}`, () =>
          requestShell({ kind: 'transcript.revealSinceLastVisit', sessionKey }),
        ),
      );
      return;
    case null:
      focusSessionInput(sessionKey);
  }
}

function goTo(candidate: Candidate, round: WalkthroughRound): void {
  const key = candidate.sessionKey;
  cancelPendingCheck();
  reported.clear();
  revealInSidebar(key);
  setRound(arriveAt(round, key));
  setWalkthroughHint(null);
  setSelectedSession(key);
  arrive(key, candidate.reason);
}

/** Alt+Shift+N and the "Go through" buttons: a new round from the top; nothing open → "Nothing to do". */
export function startWalkthrough(): boolean {
  const { layout, candidates } = contextStore.getState();
  if (layout === null) return false;
  const first = candidates.find((candidate) => isOpenSession(candidate.sessionKey));
  if (first === undefined) {
    stopWalkthrough();
    showTextNotice('walkthrough.nothing', undefined, { id: 'walkthrough-nothing' });
    return false;
  }
  beginRound();
  goTo(first, getWalkthrough().round);
  return true;
}

/** Next (Alt+N in the round, the bar's button, after an own action); false without a round. */
export function walkthroughNext(): boolean {
  const state = getWalkthrough();
  if (state.phase !== 'active') return false;
  cancelPendingCheck();
  const shown = getSelectedSession();
  const round = shown === null ? state.round : deferNow(state.round, shown);
  const next = pickNext(round, shown);
  if (next === null) {
    cancelArrival();
    reported.clear();
    finishRound();
    return true;
  }
  goTo(next, round);
  return true;
}

/** Back: the session before in the round's history (archived or removed ones are skipped). */
export function walkthroughBack(): boolean {
  const state = getWalkthrough();
  if (state.phase !== 'active') return false;
  let round = stepBack(state.round);
  while (round !== null && !isOpenSession(currentOf(round) ?? '')) round = stepBack(round);
  const key = round === null ? null : currentOf(round);
  if (round === null || key === null) return false;
  cancelPendingCheck();
  reported.clear();
  revealInSidebar(key);
  setRound(round);
  setWalkthroughHint(null);
  setSelectedSession(key);
  const candidate = contextStore.getState().candidates.find((item) => item.sessionKey === key);
  arrive(key, candidate?.reason ?? null);
  return true;
}

/** ✕: the round ends. */
export function stopWalkthrough(): void {
  cancelPendingCheck();
  cancelArrival();
  reported.clear();
  endRound();
}

/**
 * `/exit` (navigation/exit-session.ts) archived `leaving`: in a round the next session of the round
 * opens (true). False without a round – or when nothing is left (the round says "All done"): the caller
 * moves on as without a round.
 */
export function walkthroughAfterExit(leaving: string): boolean {
  const state = getWalkthrough();
  if (state.phase !== 'active' || contextStore.getState().layout === null) return false;
  cancelPendingCheck();
  const round = deferNow(state.round, leaving);
  const next = pickNext(round, leaving);
  if (next === null) {
    cancelArrival();
    reported.clear();
    finishRound();
    return false;
  }
  goTo(next, round);
  return true;
}

// ---- own actions ----

function remainingDecisions(sessionKey: string): number {
  const state = clientStore.getState();
  const answered = reported.get(sessionKey) ?? new Set<DecisionId>();
  const view = selectSessionRecord(state, sessionKey).view;
  if (view !== null) {
    return view.decisions.filter((decision) => decision.state === 'open' && !answered.has(decision.id))
      .length;
  }
  const summary = selectSummary(state, sessionKey);
  return summary === null ? 0 : Math.max(0, openDecisionCount(summary.status) - answered.size);
}

/** The message field of the session holds text (the synchronized draft in the store). */
function draftHasText(sessionKey: string): boolean {
  const state = clientStore.getState();
  const view = selectSessionRecord(state, sessionKey).view;
  if (view === null) return selectSummary(state, sessionKey)?.hasDraft ?? false;
  const draft = view.detail.draft;
  return draft !== null && (draft.text.trim() !== '' || draft.pastes.length > 0);
}

/** The focus sits in a text field that holds text (the user is typing somewhere). */
function typingInField(): boolean {
  if (typeof document === 'undefined') return false;
  const element = document.activeElement;
  if (!isEditable(element)) return false;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return element.value.trim() !== '';
  }
  return (element?.textContent ?? '').trim() !== '';
}

function isCurrent(sessionKey: string): boolean {
  const state = getWalkthrough();
  return (
    state.phase === 'active' && getSelectedSession() === sessionKey && currentOf(state.round) === sessionKey
  );
}

function scheduleCheck(sessionKey: string, attempt: number): void {
  cancelPendingCheck();
  const delay = WALKTHROUGH_SETTLE_MS[attempt];
  if (delay === undefined) return;
  const previous = attempt === 0 ? 0 : (WALKTHROUGH_SETTLE_MS[attempt - 1] ?? 0);
  pendingCheck = setTimeout(() => {
    pendingCheck = null;
    checkAfterAction(sessionKey, attempt);
  }, delay - previous);
}

function checkAfterAction(sessionKey: string, attempt: number): void {
  if (!isCurrent(sessionKey)) return;
  // A decision is left: the bar shows it, the round stays.
  if (remainingDecisions(sessionKey) > 0) return;
  if (typingInField()) {
    setWalkthroughHint('next-manually');
    return;
  }
  if (draftHasText(sessionKey)) {
    if (attempt + 1 < WALKTHROUGH_SETTLE_MS.length) scheduleCheck(sessionKey, attempt + 1);
    else setWalkthroughHint('next-manually');
    return;
  }
  walkthroughNext();
}

/** `own-actions` listener (exported for tests). */
export function onOwnAction(action: OwnAction): void {
  if (!isCurrent(action.sessionKey)) return;
  if (action.decisionIds.length > 0) {
    const answered = reported.get(action.sessionKey) ?? new Set<DecisionId>();
    for (const id of action.decisionIds) answered.add(id);
    reported.set(action.sessionKey, answered);
  }
  setWalkthroughHint(null);
  scheduleCheck(action.sessionKey, 0);
}

/** The window shows another session: a waiting one chosen by hand becomes the round's current one. */
function onSelectionChanged(selected: string | null): void {
  const state = getWalkthrough();
  if (state.phase !== 'active' || selected === null || currentOf(state.round) === selected) return;
  cancelPendingCheck();
  cancelArrival();
  reported.clear();
  setWalkthroughHint(null);
  const candidate = contextStore.getState().candidates.find((item) => item.sessionKey === selected);
  if (candidate !== undefined) setRound(arriveAt(state.round, selected));
}

/** The driver runs and something waits (playground demo: start once the list is there). */
export function hasWalkthroughCandidates(): boolean {
  const { layout, candidates } = contextStore.getState();
  return layout !== null && candidates.length > 0;
}

/** The round's candidates as the bar counts them ("2 of 5"). */
export function useWalkthroughCandidates(): readonly Candidate[] {
  return useStore(contextStore, (state) => state.candidates);
}

/**
 * The driver (Sidebar): candidates from the sidebar's full layout (every computer, filter and collapsed
 * groups ignored), Alt+Shift+N, the selection, own actions.
 */
export function useWalkthroughDriver(layout: SidebarLayout<SummaryEntry>): void {
  const includeUnread = useIncludeUnread();
  const full = layout.unfiltered ?? layout;
  const candidates = useMemo(
    () => walkthroughCandidates(full.order, { includeUnread }),
    [full, includeUnread],
  );
  useEffect(() => {
    contextStore.setState({ layout, candidates });
  }, [layout, candidates]);
  useEffect(
    () => () => {
      cancelPendingCheck();
      cancelArrival();
      contextStore.setState({ layout: null, candidates: NO_CANDIDATES });
    },
    [],
  );
  const [selected] = useSelectedSession();
  useEffect(() => {
    onSelectionChanged(selected);
  }, [selected]);
  useOwnActions(onOwnAction);
  useShortcut({
    id: 'walkthrough.start',
    keys: WALKTHROUGH_START_KEYS,
    description: 'walkthrough.shortcuts.start',
    allowInInputs: true,
    run: () => {
      startWalkthrough();
      return true;
    },
  });
}
