import { LIMITS, parseSessionKey, type BlobId, type MessageUuid, type PromptPriority } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { Decision, DecisionResponse, PlanAnnotation } from '@shared/model';
import type { TranslationKey, TranslationParams } from '@web/i18n';
import { buildPlanFeedback } from '@web/lib/plan-feedback';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand } from '@web/state/hooks';
import { showErrorNotice } from '@web/state/notices';

/**
 * Commands of the composer. Failures become local notices (architecture §2.3i); the caller keeps
 * or restores the text.
 */

/**
 * WP-110 (ADR-256): what the composer text can answer – an elicitation is a form and is answered only
 * in its card.
 */
export type ComposerDecision = Exclude<Decision, { kind: 'elicitation' }>;

/** A question decision the composer text answers directly (exactly one question, R2W-13). */
export function isSingleQuestion(decision: Decision): boolean {
  return decision.kind === 'question' && decision.questions.length === 1;
}

/**
 * Max text length per send target (contract limits of the prompt and of the answers, R2W-12).
 * `overhead`: characters the plan's annotations add to the feedback (WP-93, `feedbackOverhead`).
 */
export function textLimit(target: Decision | null, overhead = 0): number {
  if (target === null) return LIMITS.promptChars;
  if (target.kind === 'plan') return Math.max(0, LIMITS.planFeedbackChars - overhead);
  if (isSingleQuestion(target)) return LIMITS.answerChars;
  return LIMITS.decisionMessageChars;
}

/**
 * Composer text as the answer to an open decision (Plan "Plan-Modus", WP-13 §3.4): "No, instead:
 * …" = permission deny + message; one question = answer with the text as "Other" (R2W-13),
 * several questions = decline + message; plan revise (feedback – WP-93: with the plan's
 * annotations, the text as the general part; `annotations` = this window's view of them). Typing
 * can never approve.
 */
export function answerFromText(
  decision: ComposerDecision,
  text: string,
  t: (key: TranslationKey, params?: TranslationParams) => string,
  annotations?: readonly PlanAnnotation[],
): DecisionResponse {
  switch (decision.kind) {
    case 'permission':
      return { kind: 'permission', response: { behavior: 'deny', message: text, interrupt: false } };
    case 'question': {
      const [only] = decision.questions;
      if (only !== undefined && decision.questions.length === 1) {
        return {
          kind: 'question',
          response: {
            behavior: 'answer',
            answers: [{ question: only.question, selected: [], otherText: text, notes: null }],
          },
        };
      }
      return { kind: 'question', response: { behavior: 'decline', message: text } };
    }
    case 'plan':
      return {
        kind: 'plan',
        response: {
          behavior: 'revise',
          feedback: buildPlanFeedback(decision.plan, annotations ?? decision.annotations, text, t),
        },
      };
  }
}

export type SendPromptResult = { ok: true; messageUuid: MessageUuid } | { ok: false; error: ErrorPayload };

/**
 * Sends a prompt; `attachments` are blob ids of uploaded images, PDFs and files (ADR-103/146) – the
 * text may then be empty; `pastes` are pasted texts that stand verbatim in `text` (ADR-146). WP-159:
 * `textQuestionIds` = the "questions in text" whose answers the prompt carries (only sent when there
 * are some). The failure is returned for the caller to show (the send guard shows it in its popover).
 */
export async function sendPromptResult(
  sessionKey: string,
  text: string,
  priority: PromptPriority,
  attachments: readonly BlobId[] = [],
  pastes: readonly string[] = [],
  textQuestionIds: readonly string[] = [],
): Promise<SendPromptResult> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return { ok: false, error: makeError('VALIDATION_FAILED', { path: 'sessionKey' }) };
  try {
    const { messageUuid } = await sendCommand(sessionKey, {
      name: 'session.sendPrompt',
      entryId: parsed.entryId,
      prompt: { text, attachments: attachments.map((blobId) => ({ blobId })), pastes: [...pastes] },
      priority,
      ...(textQuestionIds.length === 0 ? {} : { textQuestionIds: [...textQuestionIds] }),
    });
    return { ok: true, messageUuid };
  } catch (caught) {
    return { ok: false, error: errorPayloadOf(caught) };
  }
}

/**
 * `sendPromptResult` with the failure as a notice; resolves the `messageUuid` of the prompt (WP-159:
 * instead of a boolean), null after a failure.
 */
export async function sendPrompt(
  sessionKey: string,
  text: string,
  priority: PromptPriority,
  attachments: readonly BlobId[] = [],
  pastes: readonly string[] = [],
  textQuestionIds: readonly string[] = [],
): Promise<MessageUuid | null> {
  const result = await sendPromptResult(sessionKey, text, priority, attachments, pastes, textQuestionIds);
  if (result.ok) return result.messageUuid;
  showErrorNotice(result.error, { sessionKey, id: `composer.send.${sessionKey}` });
  return null;
}

export async function interruptSession(sessionKey: string): Promise<boolean> {
  const parsed = parseSessionKey(sessionKey);
  if (parsed === null) return false;
  try {
    await sendCommand(sessionKey, { name: 'session.interrupt', entryId: parsed.entryId });
    return true;
  } catch (caught) {
    showErrorNotice(errorPayloadOf(caught), { sessionKey, id: `composer.stop.${sessionKey}` });
    return false;
  }
}
