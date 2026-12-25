import { LIMITS, type PermissionMode } from '@shared/common';
import { errorSpec, makeError, type ErrorCode } from '@shared/errors';
import type { DecisionResponse, PlanDecision } from '@shared/model';
import type { useT } from '@web/i18n';
import { planWithHints } from '@web/lib/plan-feedback';
import { getDraft } from '../../composer/state/drafts';
import { getPlanAnnotations, hasOpenPlanComment, whenPlanAnnotationsSaved } from '../state/annotations';
import { clearFreshContextError, setFreshContextError, writeApproveFresh } from '../state/bar-store';
import {
  failsBeforeResolving,
  respondInCard,
  respondReporting,
  respondToDecision,
  type RespondResult,
} from './respond';
import { clearSentDraft } from './sent-draft';

/**
 * "Implement" of a plan (Plan "Umsetzen ▾", C.4, ADR-147) and – WP-140 §1 (ADR-290) – what a plain
 * approval would leave unsent: annotations of this window and text in the composer. Then the card
 * asks first (components/ApproveConfirm.tsx): keep planning with them, implement with them as notes
 * appended to the plan (`editedPlan`), or discard them and implement as before.
 */

type Translate = ReturnType<typeof useT>;

/** What "Implement" does: a mode, optionally in a fresh conversation. */
export interface ApproveChoice {
  mode: PermissionMode;
  /** "With fresh context": a new conversation that gets only the plan (approve_fresh_context). */
  fresh: boolean;
}

/**
 * Remembers the "fresh context" flag for the next plan; the mode is not remembered (WP-74, ADR-204:
 * every plan starts with auto mode). A bypass choice leaves the flag alone (the next plan starts from
 * the last safe one).
 */
function rememberChoice(choice: ApproveChoice): void {
  if (choice.mode === 'bypassPermissions') return;
  writeApproveFresh(choice.fresh);
}

function approval(choice: ApproveChoice, editedPlan: string | null): DecisionResponse {
  return {
    kind: 'plan',
    response: choice.fresh
      ? { behavior: 'approve_fresh_context', mode: choice.mode, editedPlan }
      : { behavior: 'approve', mode: choice.mode, editedPlan },
  };
}

/**
 * The answer for `choice`. A fresh context sends `approve_fresh_context` (the server denies and
 * interrupts the open request, starts a new conversation in `mode` with the plan, ADR-147); its
 * failures (SESSION_BUSY, MODE_NOT_ALLOWED, start errors) land in the card (FreshContextAlert).
 */
export function approvePlan(sessionKey: string, decision: PlanDecision, choice: ApproveChoice) {
  return async (): Promise<boolean> => {
    if (!choice.fresh) {
      const ok = await respondToDecision(sessionKey, decision, approval(choice, null));
      if (ok) rememberChoice(choice);
      return ok;
    }
    clearFreshContextError(sessionKey);
    const result = await respondInCard(sessionKey, decision, approval(choice, null));
    if (result.ok) {
      rememberChoice(choice);
      return true;
    }
    if (result.error.code !== 'DECISION_ALREADY_RESOLVED') {
      setFreshContextError(sessionKey, decision.id, result.error);
    }
    return false;
  };
}

/** What a plain "Implement" would leave unsent (this window's view; non-reactive). */
export interface UnsentPlanInput {
  annotations: number;
  /** WP-167: a comment is still open in the plan's editor. */
  openComment: boolean;
  /** The composer holds text. */
  draft: boolean;
}

export function unsentPlanInput(sessionKey: string, decision: PlanDecision): UnsentPlanInput {
  return {
    annotations: getPlanAnnotations(decision).length,
    openComment: hasOpenPlanComment(decision),
    draft: getDraft(sessionKey).trim() !== '',
  };
}

/** "Implement" asks first: an open plan (not an expired one) with something unsent. */
export function needsApproveConfirm(sessionKey: string, decision: PlanDecision): boolean {
  if (decision.state !== 'open') return false;
  const unsent = unsentPlanInput(sessionKey, decision);
  return unsent.annotations > 0 || unsent.openComment || unsent.draft;
}

/**
 * An approval from the confirmation: its failure is returned for the confirmation to show
 * (ADR-126). A fresh start that failed after the server closed the decision is also handed to the
 * bar (the card and its confirmation go away; DecisionBar shows it as a notice).
 */
export async function approveReporting(
  sessionKey: string,
  decision: PlanDecision,
  choice: ApproveChoice,
  editedPlan: string | null,
): Promise<RespondResult> {
  if (!choice.fresh) {
    const result = await respondReporting(sessionKey, decision, approval(choice, editedPlan));
    if (result.ok) rememberChoice(choice);
    return result;
  }
  clearFreshContextError(sessionKey);
  const result = await respondInCard(sessionKey, decision, approval(choice, editedPlan));
  if (result.ok) {
    rememberChoice(choice);
    return result;
  }
  if (failedAfterResolving(result.error.code)) {
    setFreshContextError(sessionKey, decision.id, result.error);
  }
  return result;
}

/** A fresh start's failure after the server closed the decision (not one of its checks before). */
function failedAfterResolving(code: ErrorCode): boolean {
  return code !== 'DECISION_ALREADY_RESOLVED' && !failsBeforeResolving(code);
}

/**
 * WP-140 review: a failed fresh start whose answer the server had taken – it reported the failure
 * after it resolved the decision (a start error), so the notes went out. Not for a failure of this
 * window's connection (then nobody knows, and the composer keeps its text).
 */
function notesWentOut(code: ErrorCode): boolean {
  return failedAfterResolving(code) && errorSpec(code).category !== 'client';
}

/** The plan with the notes of this window's annotations and composer text (non-reactive). */
export function currentPlanWithHints(sessionKey: string, decision: PlanDecision, t: Translate): string {
  return planWithHints(decision.plan, getPlanAnnotations(decision), getDraft(sessionKey), t);
}

/**
 * "Implement with notes": the plan plus the section "Notes for implementation" as `editedPlan`
 * (the CLI hands it to Claude as the approved plan and writes it to the plan file; a fresh context
 * starts with it). The server keeps the annotations with the record (edited) – so a change of the
 * annotations still on its way is awaited first (WP-140 review; `COMMAND_TIMEOUT` when it does not
 * arrive). Clears the composer on success, like "Keep planning" – and when a fresh start failed
 * after the server had resolved the decision (the notes went out; WP-140 review).
 */
export async function approveWithHints(
  sessionKey: string,
  decision: PlanDecision,
  choice: ApproveChoice,
  t: Translate,
): Promise<RespondResult> {
  if (!(await whenPlanAnnotationsSaved(decision))) {
    return { ok: false, error: makeError('COMMAND_TIMEOUT', { name: 'decision.annotatePlan' }) };
  }
  const draft = getDraft(sessionKey);
  const editedPlan = currentPlanWithHints(sessionKey, decision, t);
  if (editedPlan.length > LIMITS.planChars) {
    return { ok: false, error: makeError('VALIDATION_FAILED', { path: 'editedPlan' }) };
  }
  const result = await approveReporting(sessionKey, decision, choice, editedPlan);
  if (result.ok || (choice.fresh && notesWentOut(result.error.code))) {
    clearSentDraft(sessionKey, draft);
  }
  return result;
}
