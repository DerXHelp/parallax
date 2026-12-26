import { useContext, useEffect, useRef, useState } from 'react';
import type { DecisionId } from '@shared/common';
import type { Decision } from '@shared/model';
import type { t as translateFn } from '@web/i18n';
import { feedbackOverhead } from '@web/lib/plan-feedback';
import { useDecisions } from '@web/state/hooks';
import { DecisionArmDelayContext } from '../../decisions/components/card-shell';
import { requesterText } from '../../decisions/components/RequesterLabel';
import { usePlanFeedbackSection } from '../../decisions/lib/revise';
import { pickDisplayedDecision, useSelectedDecisionId } from '../../decisions/state/bar-store';
import { isSingleQuestion, type ComposerDecision } from '../lib/commands';

type TargetKind = 'permission' | 'question' | 'questions' | 'plan';

/** Monotonic time of the arm delay; only read in effects and event handlers, never while rendering. */
function monotonicNow(): number {
  return performance.now();
}

/** WP-110: the open decision the composer may answer (never an elicitation – that is a form). */
function composerTarget(decision: Decision | null): ComposerDecision | null {
  return decision !== null && decision.state === 'open' && decision.kind !== 'elicitation' ? decision : null;
}

export function targetKind(decision: ComposerDecision): TargetKind {
  if (decision.kind === 'question') return isSingleQuestion(decision) ? 'question' : 'questions';
  return decision.kind;
}

/** Hint above the field: `target` = Enter answers it, `pending` = it is open, Enter sends a message. */
export function decisionHint(
  decision: ComposerDecision,
  variant: 'target' | 'pending',
  t: typeof translateFn,
): string {
  const requester = requesterText(decision.requester, t);
  switch (decision.kind) {
    case 'permission':
      return t(`composer.${variant}.permission`, {
        tool: decision.displayName ?? decision.toolName,
        requester,
      });
    case 'question':
      return isSingleQuestion(decision)
        ? t(`composer.${variant}.question`, { requester })
        : t(`composer.${variant}.questions`, { requester });
    case 'plan':
      return t(`composer.${variant}.plan`, { version: decision.version });
  }
}

/**
 * The decision the composer may answer (the one the bar shows) and the target lock (R2W-01, ADR-040): which
 * decision Enter answers is fixed when the draft begins (`lockedId`, set by `useDraftField`).
 */
export function useDecisionTarget(sessionKey: string, t: typeof translateFn) {
  const decisions = useDecisions(sessionKey);
  const selectedId = useSelectedDecisionId(sessionKey);
  const displayed = pickDisplayedDecision(decisions, selectedId);
  const target = composerTarget(displayed);
  const targetId = target?.id ?? null;
  // WP-93: the plan's annotations go along with the text and take their part of the feedback limit.
  const planOverhead = feedbackOverhead(usePlanFeedbackSection(target?.kind === 'plan' ? target : null), t);
  const armDelayMs = useContext(DecisionArmDelayContext);
  /** When the composer first saw the current target (arm delay, like the cards). */
  const shownRef = useRef<{ id: DecisionId; at: number } | null>(null);
  /** The decision Enter answers – fixed when the draft begins (R2W-01). */
  const [lockedId, setLockedId] = useState<DecisionId | null>(null);

  useEffect(() => {
    if (targetId !== null && shownRef.current?.id !== targetId) {
      shownRef.current = { id: targetId, at: monotonicNow() };
    }
  }, [targetId]);

  /** Shown for at least the arm delay – a decision appearing right before a key stroke is not taken. */
  const isArmed = (decision: Decision): boolean => {
    const shown = shownRef.current;
    return shown?.id === decision.id && monotonicNow() - shown.at >= armDelayMs;
  };

  return { decisions, target, planOverhead, lockedId, setLockedId, isArmed };
}
