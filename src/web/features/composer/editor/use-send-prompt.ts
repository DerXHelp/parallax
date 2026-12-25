import { useRef, useState } from 'react';
import { LIMITS, type DecisionId, type PromptPriority } from '@shared/common';
import type { Decision } from '@shared/model';
import type { TextQuestion } from '@shared/text-questions';
import { useT } from '@web/i18n';
import { isHandoffPending } from '@web/shell/navigation/handoff';
import { reportOwnAction } from '@web/shell/own-actions';
import { followTranscript } from '@web/shell/transcript-follow';
import { showErrorNotice } from '@web/state/notices';
import { markLocalResolution } from '../../decisions/state/bar-store';
import { sendPromptResult } from '../lib/commands';
import { expandPrompt, type DraftPaste } from '../lib/pastes';
import {
  buildAnswerBlock,
  sendableAnswerCount,
  sendGuard,
  type SendGuardVariant,
  type SendKind,
} from '../lib/text-question-answers';
import {
  getAttachments,
  releaseAttachments,
  restoreAttachments,
  takeAttachments,
} from '../state/attachments';
import { keepDraftThroughSend } from '../state/draft-sync';
import { clearDraft, getDraftInput, getPastes } from '../state/drafts';
import {
  flushTextQuestionAnswers,
  getTextQuestionEntries,
  markTextQuestionsSending,
  markTextQuestionsSent,
  unmarkTextQuestionsSending,
} from '../text-questions/state';
import type { GuardRequest, GuardState, SendOptions } from './types';
import { attachmentsHold } from './use-composer-attachments';

/** Prompts on their way out: `sendMessage` with the send guard in front of it (WP-159 §3.5). */
export function useSendPrompt({
  sessionKey,
  online,
  decisions,
  textQuestionsOn,
  textQuestions,
  setLockedId,
  restoreDraft,
  closeLater,
}: {
  sessionKey: string;
  online: boolean;
  decisions: readonly Decision[];
  textQuestionsOn: boolean;
  textQuestions: readonly TextQuestion[];
  setLockedId: (id: DecisionId | null) => void;
  restoreDraft: (previous: string, lock: DecisionId | null, previousPastes: readonly DraftPaste[]) => boolean;
  /** The guard takes the place of "Send later" at the send button. */
  closeLater: () => void;
}) {
  const t = useT();
  /** Requests on their way (the spinner of the send button). */
  const [sending, setSending] = useState(0);
  const [guard, setGuard] = useState<GuardState | null>(null);
  /** The guard asks right now (read while a menu closes, before the next render). */
  const guardOpenRef = useRef(false);

  /** WP-159: the questions in text as this window shows them right now. */
  const currentTextEntries = () => getTextQuestionEntries(sessionKey, textQuestions);

  /** WP-159: the send guard asks first (popover at the send button). */
  const openGuard = (request: GuardRequest, variant: SendGuardVariant) => {
    closeLater();
    guardOpenRef.current = true;
    setGuard({
      request,
      variant,
      typed: getDraftInput(sessionKey),
      busy: false,
      error: null,
    });
  };

  /**
   * WP-159 §3.5: true when the guard asks before `request` goes out (the caller stops); a command or
   * `/exit` is never combined with the answers.
   */
  const askGuard = (request: GuardRequest, kind: SendKind): boolean => {
    if (!textQuestionsOn) return false;
    const decision = sendGuard(sendableAnswerCount(currentTextEntries()), kind);
    if (decision.action !== 'ask') return false;
    openGuard(request, decision.variant);
    return true;
  };

  /**
   * Sends text (+ the finished attachments) as a prompt – paste tokens replaced, their texts in
   * `pastes` (ADR-146); a text that starts with `/` only because of a paste never goes as a command
   * (R5W-03, `expandPrompt`). Restores text, pastes and attachments when it fails. WP-159: the send
   * guard comes first (unless `bypassGuard`) – written answers and a message go together as one
   * message; when answers would be lost it asks and nothing is sent yet. A sent prompt is an own action.
   */
  const sendMessage = (
    message: string,
    priority: PromptPriority,
    options: SendOptions = {},
  ): Promise<boolean> => {
    const keepDraft = options.keepDraft === true;
    const ready = keepDraft ? [] : getAttachments(sessionKey).filter((a) => a.status === 'done');
    const previousPastes = getPastes(sessionKey);
    const expanded = expandPrompt(message, previousPastes);
    if (
      !online ||
      isHandoffPending(sessionKey) ||
      (!keepDraft && attachmentsHold(sessionKey)) ||
      (expanded.text === '' && ready.length === 0) ||
      expanded.text.length > LIMITS.promptChars
    ) {
      return Promise.resolve(false);
    }
    if (options.bypassGuard !== true && textQuestionsOn) {
      const textEntriesNow = currentTextEntries();
      const command = options.command === true;
      const decision = sendGuard(sendableAnswerCount(textEntriesNow), command ? 'command' : 'message');
      const request: GuardRequest = command
        ? { kind: 'command', message, priority, keepDraft }
        : { kind: 'message', message, priority };
      if (decision.action === 'combine') {
        const block = buildAnswerBlock(textEntriesNow, message, t);
        if (block !== null && expandPrompt(block.text, previousPastes).text.length <= LIMITS.promptChars) {
          return sendMessage(block.text, priority, {
            ...options,
            bypassGuard: true,
            textQuestionIds: block.ids,
          });
        }
        // Together too long: the guard says so.
        openGuard(request, 'tooLong');
        return Promise.resolve(false);
      }
      if (decision.action === 'ask') {
        openGuard(request, decision.variant);
        return Promise.resolve(false);
      }
    }
    const textQuestionIds = options.textQuestionIds ?? [];
    const previous = getDraftInput(sessionKey).trim();
    if (!keepDraft) {
      clearDraft(sessionKey);
      setLockedId(null);
    }
    // V2-06: the own message (and Claude's answer) must appear in view, even when scrolled up.
    followTranscript(sessionKey);
    const taken = keepDraft ? null : takeAttachments(sessionKey);
    const blobIds = ready.flatMap((a) => (a.ref === null ? [] : [a.ref.blobId]));
    if (priority === 'now') {
      // "Send now" cancels the main agent's open decisions (WP-13 §3.4).
      markLocalResolution(
        decisions.filter((d) => d.state === 'open' && d.requester.kind === 'main').map((d) => d.id),
      );
    }
    if (textQuestionIds.length > 0) {
      // The server keeps the answers too (other windows); "sent (queued)" shows at once.
      flushTextQuestionAnswers(sessionKey);
      markTextQuestionsSending(sessionKey, textQuestionIds);
    }
    setSending((count) => count + 1);
    const sent = sendPromptResult(
      sessionKey,
      expanded.text,
      priority,
      blobIds,
      expanded.pastes,
      textQuestionIds,
    );
    // WP-77: the server clears the draft with a prompt – this one was not the draft.
    if (keepDraft) keepDraftThroughSend(sessionKey);
    return sent.then((result) => {
      setSending((count) => count - 1);
      if (result.ok) {
        if (taken !== null) releaseAttachments(taken);
        if (textQuestionIds.length > 0) {
          markTextQuestionsSent(sessionKey, textQuestionIds, result.messageUuid);
        }
        reportOwnAction(sessionKey, 'message');
        return true;
      }
      if (textQuestionIds.length > 0) unmarkTextQuestionsSending(sessionKey, textQuestionIds);
      if (taken !== null) {
        restoreDraft(previous, null, previousPastes);
        restoreAttachments(sessionKey, taken);
      }
      if (options.onError === undefined) {
        showErrorNotice(result.error, { sessionKey, id: `composer.send.${sessionKey}` });
      } else {
        options.onError(result.error);
      }
      return false;
    });
  };

  const closeGuard = () => {
    guardOpenRef.current = false;
    setGuard(null);
  };

  return {
    sending,
    setSending,
    guard,
    setGuard,
    guardOpenRef,
    askGuard,
    closeGuard,
    currentTextEntries,
    sendMessage,
  };
}
