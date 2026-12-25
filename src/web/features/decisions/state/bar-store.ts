import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { DecisionId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { Decision, PlanDecision } from '@shared/model';
import { readStorage, storageKey, writeStorage } from '@web/lib/storage';
import type { PlanViewChoice } from '../lib/plan-versions';
import { resetDecisionDrafts } from './decision-drafts';

/**
 * Feature state of the decision bar (architecture §2.4: feature state lives in
 * `features/<f>/state`): which decision the bar shows per session, the plan shown in the side
 * panel tab "Plan" (open/closed and focus belong to the host, shell/side-panel) and which of its
 * versions the user picked, the decisions this window answered itself (to tell them apart from
 * answers in other windows), failed "fresh context" answers and the remembered "Implement" choice;
 * WP-140 §2: "Highlight changes" of the plan views (one switch per window, not persisted); WP-140 §3:
 * whether the plan tab's checkpoints are unfolded (likewise). Never part of the client store (WP-14).
 */

/** Plan shown in the side panel; a copy keeps it readable after the decision closed. */
export interface PlanPanelState {
  decisionId: DecisionId;
  version: number;
  plan: string;
  planFilePath: string | null;
}

/** A failed "Implement with fresh context" (WP-56): shown in the card of `decisionId`. */
export interface FreshContextError {
  decisionId: DecisionId;
  error: ErrorPayload;
}

interface BarState {
  /** Decision the user picked to view (else the bar shows the oldest open one). */
  selected: Readonly<Record<string, DecisionId>>;
  panels: Readonly<Record<string, PlanPanelState>>;
  /** Version picked in the plan tab per session (absent = automatic, lib/plan-versions.ts). */
  views: Readonly<Record<string, PlanViewChoice>>;
  /** Last failed fresh-context answer per session. */
  freshErrors: Readonly<Record<string, FreshContextError>>;
  /** WP-140 §2: "Highlight changes" in the plan views (this window, not persisted). */
  highlightChanges: boolean;
  /** WP-140 §3: the checkpoints above the plan are unfolded (this window, not persisted). */
  checkpointsOpen: boolean;
}

const INITIAL: BarState = {
  selected: {},
  panels: {},
  views: {},
  freshErrors: {},
  highlightChanges: false,
  checkpointsOpen: true,
};

const store = createStore<BarState>(() => INITIAL);

/** Decisions answered or cancelled by THIS window (insertion order, capped). */
const local = new Set<DecisionId>();
const LOCAL_MAX = 500;

export function useSelectedDecisionId(sessionKey: string): DecisionId | null {
  return useStore(store, (state) => state.selected[sessionKey] ?? null);
}

export function selectDecision(sessionKey: string, decisionId: DecisionId | null): void {
  store.setState((state) => {
    const { [sessionKey]: _previous, ...rest } = state.selected;
    return { selected: decisionId === null ? rest : { ...rest, [sessionKey]: decisionId } };
  });
}

/**
 * The decision the bar shows: the one the user picked (if still there), else the oldest OPEN
 * one, else the oldest expired one (A.6: oldest first; expired cards only exist without a
 * process, A.10).
 */
export function pickDisplayedDecision(
  decisions: readonly Decision[],
  selectedId: DecisionId | null,
): Decision | null {
  if (selectedId !== null) {
    const selected = decisions.find((decision) => decision.id === selectedId);
    if (selected !== undefined) return selected;
  }
  return decisions.find((decision) => decision.state === 'open') ?? decisions[0] ?? null;
}

// ---- plan panel ----

export function usePlanPanel(sessionKey: string): PlanPanelState | null {
  return useStore(store, (state) => state.panels[sessionKey] ?? null);
}

/**
 * The plan the side panel tab "Plan" shows (the caller opens the tab via requestShell): a copy of
 * the decision and its version as the tab's view while the decision is open or expired.
 */
export function setPanelPlan(sessionKey: string, decision: PlanDecision): void {
  store.setState((state) => ({
    panels: {
      ...state.panels,
      [sessionKey]: {
        decisionId: decision.id,
        version: decision.version,
        plan: decision.plan,
        planFilePath: decision.planFilePath,
      },
    },
    views: {
      ...state.views,
      [sessionKey]: {
        view: decision.version,
        decisionId: decision.id,
        basisVersion: null,
        basisLiveItemId: null,
      },
    },
  }));
}

export function usePlanViewChoice(sessionKey: string): PlanViewChoice | null {
  return useStore(store, (state) => state.views[sessionKey] ?? null);
}

/** The user picked a version (or the plan file) in the plan tab. */
export function choosePlanView(sessionKey: string, choice: PlanViewChoice): void {
  store.setState((state) => ({ views: { ...state.views, [sessionKey]: choice } }));
}

/**
 * WP-151 (shell request `openPlan`, a plan hit of the search): the plan tab shows `version` like a pick in
 * the tab; the panel completes what was current then (`basisPending`). null keeps the current view.
 */
export function openPlanVersion(sessionKey: string, version: number | null): void {
  if (version === null) return;
  choosePlanView(sessionKey, {
    view: version,
    decisionId: null,
    basisVersion: null,
    basisLiveItemId: null,
    basisPending: true,
  });
}

/**
 * WP-151: the plan tab's version list arrived – a pending choice (`openPlanVersion`) learns the newest
 * version and the running write, so a newer one brings back the automatic view as after a pick in the tab.
 */
export function settlePlanBasis(
  sessionKey: string,
  basisVersion: number | null,
  basisLiveItemId: string | null,
): void {
  const choice = store.getState().views[sessionKey];
  if (choice?.basisPending !== true) return;
  choosePlanView(sessionKey, {
    view: choice.view,
    decisionId: choice.decisionId,
    basisVersion,
    basisLiveItemId,
  });
}

// ---- failed "fresh context" answers (WP-56) ----

export function useFreshContextError(sessionKey: string): FreshContextError | null {
  return useStore(store, (state) => state.freshErrors[sessionKey] ?? null);
}

export function setFreshContextError(sessionKey: string, decisionId: DecisionId, error: ErrorPayload): void {
  store.setState((state) => ({ freshErrors: { ...state.freshErrors, [sessionKey]: { decisionId, error } } }));
}

export function clearFreshContextError(sessionKey: string): void {
  if (store.getState().freshErrors[sessionKey] === undefined) return;
  store.setState((state) => {
    const { [sessionKey]: _cleared, ...rest } = state.freshErrors;
    return { freshErrors: rest };
  });
}

// ---- "Highlight changes" (WP-140 §2) ----

export function useHighlightChanges(): boolean {
  return useStore(store, (state) => state.highlightChanges);
}

export function setHighlightChanges(on: boolean): void {
  store.setState({ highlightChanges: on });
}

// ---- checkpoints of the plan tab (WP-140 §3) ----

export function useCheckpointsOpen(): boolean {
  return useStore(store, (state) => state.checkpointsOpen);
}

export function setCheckpointsOpen(open: boolean): void {
  store.setState({ checkpointsOpen: open });
}

// ---- answered by this window ----

/** Marks decisions as answered/cancelled by this window (no "answered elsewhere" notice). */
export function markLocalResolution(decisionIds: readonly DecisionId[]): void {
  for (const id of decisionIds) {
    local.delete(id);
    local.add(id);
  }
  while (local.size > LOCAL_MAX) {
    const oldest = local.values().next();
    if (oldest.done === true) break;
    local.delete(oldest.value);
  }
}

/** The answer of this window failed: a later resolution elsewhere is reported again. */
export function unmarkLocalResolution(decisionId: DecisionId): void {
  local.delete(decisionId);
}

export function isLocalResolution(decisionId: DecisionId): boolean {
  return local.has(decisionId);
}

// ---- remembered "Implement" choice ----

/**
 * WP-74 (ADR-204): the mode is no longer remembered (every plan starts with auto mode); the stored
 * value of older versions is dropped once per page load.
 */
const LEGACY_APPROVE_MODE_KEY = storageKey('decisions', 'approveMode');
/** WP-56 (ADR-147): "with fresh context" is remembered. */
const APPROVE_FRESH_KEY = storageKey('decisions', 'approveFresh');
let legacyDropped = false;

export function readApproveFresh(): boolean {
  if (!legacyDropped) {
    legacyDropped = true;
    writeStorage('local', LEGACY_APPROVE_MODE_KEY, null);
  }
  return readStorage('local', APPROVE_FRESH_KEY) === 'true';
}

export function writeApproveFresh(fresh: boolean): void {
  writeStorage('local', APPROVE_FRESH_KEY, fresh ? 'true' : 'false');
}

/** Tests: forget everything (the module state is global). */
export function resetDecisionBarState(): void {
  store.setState(INITIAL);
  resetDecisionDrafts();
  local.clear();
  legacyDropped = false;
}
