import type { DecisionId } from '@shared/common';
import { requestComposerFocus } from '@web/shell/composer-focus';
import { findDecisionBar, focusDecision } from '@web/shell/decision-focus';

/** The focus is nowhere (its element is gone). */
export function isFocusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

/**
 * WP-167: where the user goes on after an answer – the card of the next waiting decision (the card, never
 * one of its buttons; its arm delay stays), else the message field, else (no usable field) the bar's region.
 */
export function focusAfterAnswer(sessionKey: string, nextId: DecisionId | null): void {
  if (nextId !== null && focusDecision(sessionKey, nextId)) return;
  requestComposerFocus(sessionKey);
  if (isFocusLost()) findDecisionBar(sessionKey)?.focus();
}
