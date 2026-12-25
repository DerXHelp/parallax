import { useMemo } from 'react';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import type { PlanDecision } from '@shared/model';
import { useT } from '@web/i18n';
import { joinPlanFeedback, planFeedbackSection } from '@web/lib/plan-feedback';
import { showErrorNotice } from '@web/state/notices';
import { getDraft, useDraft } from '../../composer/state/drafts';
import { requestComposerFocus } from '@web/shell/composer-focus';
import {
  getPlanAnnotations,
  planAnnotationsSaving,
  usePlanAnnotationsToSend,
  whenPlanAnnotationsSaved,
} from '../state/annotations';
import { clearSentDraft } from './sent-draft';
import { respondReporting, respondToDecision, type RespondResult } from './respond';

/**
 * "Keep planning" (WP-93, ADR-234): the feedback is built from the plan's annotations plus the
 * composer text ("General"); one entry point for the card, the plan tab and the confirmation at
 * "Implement" (WP-140 §1). Without either the focus moves into the composer (R2W-01), as before.
 */

type Translate = ReturnType<typeof useT>;

export interface PlanFeedbackState {
  /** Number of annotations of the decision (this window's view). */
  count: number;
  /** Characters of the feedback that would be sent now. */
  length: number;
  /** Something to send, within `LIMITS.planFeedbackChars`. */
  ready: boolean;
  tooLong: boolean;
}

/**
 * The annotation part of the feedback as this window shows it ('' without annotations or without
 * a plan decision); built again only when the annotations, the plan or the language change.
 */
export function usePlanFeedbackSection(decision: PlanDecision | null): string {
  const t = useT();
  const annotations = usePlanAnnotationsToSend(decision);
  const plan = decision?.plan ?? '';
  return useMemo(() => planFeedbackSection(plan, annotations, t), [plan, annotations, t]);
}

/** What "Keep planning" would send now (re-renders with the draft and the annotations). */
export function usePlanFeedback(sessionKey: string, decision: PlanDecision): PlanFeedbackState {
  const t = useT();
  const draft = useDraft(sessionKey);
  const section = usePlanFeedbackSection(decision);
  const length = joinPlanFeedback(section, draft, t).length;
  const tooLong = length > LIMITS.planFeedbackChars;
  return { count: usePlanAnnotationsToSend(decision).length, length, ready: length > 0 && !tooLong, tooLong };
}

/** The feedback "Keep planning" sends now (this window's annotations and draft; non-reactive). */
function currentFeedback(sessionKey: string, decision: PlanDecision, t: Translate): string {
  const section = planFeedbackSection(decision.plan, getPlanAnnotations(decision), t);
  return joinPlanFeedback(section, getDraft(sessionKey), t);
}

function sendable(feedback: string): boolean {
  return feedback !== '' && feedback.length <= LIMITS.planFeedbackChars;
}

/**
 * WP-140 review: the server keeps its list of the annotations with the record (they stay with
 * `plan_revised`) – a change still on its way is awaited before the feedback is built from them.
 */
const SAVE_TIMEOUT = makeError('COMMAND_TIMEOUT', { name: 'decision.annotatePlan' });

/**
 * Sends `revise` with the feedback; clears the composer on success (unless its text changed meanwhile).
 * False when nothing was sent (a change of the annotations that does not reach the server in time: a notice).
 */
export async function revisePlan(sessionKey: string, decision: PlanDecision, t: Translate): Promise<boolean> {
  // Only then an await: without a change on its way, the focus moves at once (as before).
  if (planAnnotationsSaving(decision) && !(await whenPlanAnnotationsSaved(decision))) {
    showErrorNotice(SAVE_TIMEOUT, { sessionKey, id: `decisions.respond.${decision.id}` });
    return false;
  }
  const draft = getDraft(sessionKey);
  const feedback = currentFeedback(sessionKey, decision, t);
  if (!sendable(feedback)) {
    requestComposerFocus(sessionKey, decision.id);
    return false;
  }
  const ok = await respondToDecision(sessionKey, decision, {
    kind: 'plan',
    response: { behavior: 'revise', feedback },
  });
  if (ok) clearSentDraft(sessionKey, draft);
  return ok;
}

/**
 * "Keep planning with N annotations" of the confirmation at "Implement" (WP-140 §1): the same
 * answer as revisePlan, but a failure is returned for the confirmation to show (ADR-126).
 */
export async function revisePlanReporting(
  sessionKey: string,
  decision: PlanDecision,
  t: Translate,
): Promise<RespondResult> {
  if (!(await whenPlanAnnotationsSaved(decision))) return { ok: false, error: SAVE_TIMEOUT };
  const draft = getDraft(sessionKey);
  const feedback = currentFeedback(sessionKey, decision, t);
  if (!sendable(feedback)) {
    return { ok: false, error: makeError('VALIDATION_FAILED', { path: 'feedback' }) };
  }
  const result = await respondReporting(sessionKey, decision, {
    kind: 'plan',
    response: { behavior: 'revise', feedback },
  });
  if (result.ok) clearSentDraft(sessionKey, draft);
  return result;
}
