import { useEffect, useEffectEvent } from 'react';
import type { DecisionId } from '@shared/common';
import { openDecisionCount } from '@shared/status';
import { focusedElement } from '@web/lib/return-focus';
import { retryUntil } from '@web/lib/retry-until';
import { selectSessionRecord, selectSummary } from '@web/state/hooks';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore } from '@web/state/store';
import { focusDecision } from './decision-focus';

/**
 * "Keep planning" in the decision bar moves the focus into the composer of the same session –
 * only ever as the result of a user action (never for a new decision: no focus theft). With a
 * `decisionId` the composer also takes that decision as the Enter target of the draft (R2W-01:
 * the user chose explicitly to answer it from the composer).
 */

type FocusTarget = (decisionId: DecisionId | null) => void;

const targets = new Map<string, FocusTarget[]>();

/** Focuses the composer of `sessionKey`; false if none is mounted. */
export function requestComposerFocus(sessionKey: string, decisionId: DecisionId | null = null): boolean {
  const list = targets.get(sessionKey);
  const target = list?.at(-1);
  if (target === undefined) return false;
  target(decisionId);
  return true;
}

/** Registers the composer of a session as focus target while mounted (newest wins). */
export function useComposerFocusTarget(sessionKey: string, focus: FocusTarget): void {
  const run = useEffectEvent((decisionId: DecisionId | null) => {
    focus(decisionId);
  });
  useEffect(() => {
    const entry: FocusTarget = (decisionId) => {
      run(decisionId);
    };
    const list = targets.get(sessionKey) ?? [];
    list.push(entry);
    targets.set(sessionKey, list);
    return () => {
      const current = targets.get(sessionKey);
      if (current === undefined) return;
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
      if (current.length === 0) targets.delete(sessionKey);
    };
  }, [sessionKey]);
}

/** How long `focusSession` waits for the pane, its open decision or its message field. */
export const SESSION_FOCUS_TIMEOUT_MS = 3000;
/** After this long without the expected decision card (or message field) the next best target counts. */
const SETTLE_MS = 1500;
const RETRY_MS = 50;

let cancelPending: (() => void) | null = null;

/** The pane that shows `sessionKey` (SessionPane), null while it is not rendered. */
function findPane(sessionKey: string): HTMLElement | null {
  // Session keys are `host:en_<hex>` – safe inside a quoted attribute selector.
  return document.querySelector<HTMLElement>(`[data-session-key="${sessionKey}"]`);
}

/** The open decision to answer first: its id, null = none, undefined = the view is not there yet. */
function openDecisionOf(sessionKey: string): DecisionId | null | undefined {
  const state = clientStore.getState();
  const summary = selectSummary(state, sessionKey);
  if (summary === null || openDecisionCount(summary.status) === 0) return null;
  return selectSessionRecord(state, sessionKey).view?.decisions.find((d) => d.state === 'open')?.id;
}

/** The decision's card is operable in the pane's decision bar (its feature may still be loading). */
function focusDecisionCard(sessionKey: string, decisionId: DecisionId, pane: HTMLElement): boolean {
  if (pane.querySelector('[data-decision-bar] [data-decision-id]') === null) return false;
  return focusDecision(sessionKey, decisionId);
}

/** The message field: the registered composer, else its text area (never a terminal's helper field). */
function focusMessageField(sessionKey: string, pane: HTMLElement): boolean {
  if (requestComposerFocus(sessionKey)) {
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement && pane.contains(active)) return true;
  }
  const input =
    pane.querySelector<HTMLTextAreaElement>('[data-slot="composer"] textarea:not([disabled])') ??
    pane.querySelector<HTMLTextAreaElement>('textarea:not([disabled]):not(.xterm-helper-textarea)');
  if (input === null) return false;
  input.focus();
  return document.activeElement === input;
}

/**
 * WP-167: where the user goes on after opening a session – ONLY as the result of a user action (a click on
 * its row, a shortcut, "Create session"): its open decision, else its message field, else (archived, open in
 * a console) the pane itself. Waits until the pane has rendered the target. Gives up as soon as the user
 * does something else: another session is shown, the focus moved, the pointer went down – so it never takes
 * the focus away from where they are by then. One request at a time; the newest wins. `input`: the message
 * field even with an open decision ("To the message field").
 */
export function focusSession(sessionKey: string, options: { input?: boolean } = {}): void {
  cancelPending?.();
  const start = focusedElement();
  const startedAt = Date.now();
  let cancelRetry: (() => void) | null = null;
  const stop = (): void => {
    cancelAnimationFrame(frame);
    cancelRetry?.();
    window.removeEventListener('pointerdown', stop, true);
    if (cancelPending === stop) cancelPending = null;
  };
  /** True = done (focused or given up). */
  const attempt = (): boolean => {
    const pane = findPane(sessionKey);
    if (pane === null) return getSelectedSession() !== sessionKey;
    const current = focusedElement();
    if (current !== null && current !== start) return true;
    const settled = Date.now() - startedAt >= SETTLE_MS;
    if (options.input !== true) {
      const decisionId = openDecisionOf(sessionKey);
      if (typeof decisionId === 'string' && focusDecisionCard(sessionKey, decisionId, pane)) return true;
      if (decisionId !== null && !settled) return false;
    }
    if (focusMessageField(sessionKey, pane)) return true;
    const summary = selectSummary(clientStore.getState(), sessionKey);
    if (!settled && summary?.archived !== true && (summary?.external ?? null) === null) return false;
    pane.focus();
    return true;
  };
  // In the next frame: the pane of a session just selected and a dialog that is just closing are done then.
  const frame = requestAnimationFrame(() => {
    cancelRetry = retryUntil(
      'session-focus',
      () => {
        if (!attempt()) return false;
        stop();
        return true;
      },
      { timeoutMs: SESSION_FOCUS_TIMEOUT_MS, intervalMs: RETRY_MS },
    );
  });
  cancelPending = stop;
  window.addEventListener('pointerdown', stop, true);
}

/** Shows `sessionKey` in this window and moves the focus there (`focusSession`) – for user actions only. */
export function openSession(sessionKey: string): void {
  setSelectedSession(sessionKey);
  focusSession(sessionKey);
}
