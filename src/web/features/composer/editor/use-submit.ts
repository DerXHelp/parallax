import { useRef, type Dispatch, type SetStateAction } from 'react';
import { LIMITS, type DecisionId, type PromptPriority } from '@shared/common';
import { makeError } from '@shared/errors';
import type { Decision } from '@shared/model';
import type { TextQuestion } from '@shared/text-questions';
import { useT } from '@web/i18n';
import { isHandoffPending } from '@web/shell/navigation/handoff';
import { followTranscript } from '@web/shell/transcript-follow';
import { showErrorNotice } from '@web/state/notices';
import { respondToDecision } from '../../decisions/lib/respond';
import {
  getPlanAnnotations,
  planAnnotationsSaving,
  whenPlanAnnotationsSaved,
} from '../../decisions/state/annotations';
import { COMPACT_COMMAND } from '../ContextGauge';
import { answerFromText, textLimit, type ComposerDecision } from '../lib/commands';
import type { InlineError } from '../lib/native';
import { expandPastes, type DraftPaste } from '../lib/pastes';
import { classifySlash, sendsPrompt, type MenuEntry, type NativeCommand } from '../lib/slash';
import { buildAnswerBlock, type SendKind } from '../lib/text-question-answers';
import { getAttachments } from '../state/attachments';
import { clearDraft, getDraftInput, getPastes } from '../state/drafts';
import type { FieldRef, GuardRequest, SendOptions, Via } from './types';
import { attachmentsHold } from './use-composer-attachments';

/**
 * What Enter and the buttons do with the field: answer the decision, ask the side question, run or pass a
 * command, send the message – or (card, empty field) the written answers of the questions in text.
 */
export function useSubmit({
  sessionKey,
  inputRef,
  online,
  setupRunning,
  sideMode,
  target,
  lockedId,
  isArmed,
  answering,
  answersGoAlong,
  entries,
  terminal,
  setSlashError,
  setTerminalHint,
  setLockedId,
  restoreDraft,
  setSending,
  askGuard,
  sendMessage,
  currentTextEntries,
  runNative,
  askSide,
}: {
  sessionKey: string;
  inputRef: FieldRef;
  online: boolean;
  setupRunning: boolean;
  sideMode: boolean;
  target: ComposerDecision | null;
  lockedId: DecisionId | null;
  isArmed: (decision: Decision) => boolean;
  /** The field holds an answer or a side question: it never goes along with the answers of the card. */
  answering: boolean;
  answersGoAlong: boolean;
  entries: readonly MenuEntry[];
  terminal: ReadonlySet<string>;
  setSlashError: (error: InlineError | null) => void;
  setTerminalHint: (command: string | null) => void;
  setLockedId: (id: DecisionId | null) => void;
  restoreDraft: (previous: string, lock: DecisionId | null, previousPastes: readonly DraftPaste[]) => boolean;
  setSending: Dispatch<SetStateAction<number>>;
  askGuard: (request: GuardRequest, kind: SendKind) => boolean;
  sendMessage: (message: string, priority: PromptPriority, options?: SendOptions) => Promise<boolean>;
  currentTextEntries: () => readonly TextQuestion[];
  runNative: (command: NativeCommand, args: string) => void;
  askSide: (message: string) => void;
}) {
  const t = useT();
  /** The plan whose annotations are awaited before its answer goes out (a second Enter waits too). */
  const awaitingPlanRef = useRef<DecisionId | null>(null);

  /**
   * The free text that goes along as "Also": the field – unless it holds a command, a side question
   * or the answer to a decision; those stay in the field (and the attachments with them).
   */
  const answersFreeText = (): { text: string; keepDraft: boolean } => {
    const draft = getDraftInput(sessionKey).trim();
    if (answering) return { text: '', keepDraft: true };
    if (draft.startsWith('/') && classifySlash(draft, entries, terminal) !== null) {
      return { text: '', keepDraft: true };
    }
    return { text: draft, keepDraft: false };
  };

  /** The answers (plus the field's text): Enter in the card, or Enter / Send with an empty field. */
  const sendAnswers = (priority: PromptPriority = 'next') => {
    if (isHandoffPending(sessionKey) || setupRunning) return;
    const free = answersFreeText();
    const block = buildAnswerBlock(currentTextEntries(), free.text, t);
    if (block === null) return;
    void sendMessage(block.text, priority, {
      bypassGuard: true,
      textQuestionIds: block.ids,
      keepDraft: free.keepDraft,
    });
    // The answer field goes: the next words belong into the message field.
    inputRef.current?.focus();
  };

  const submit = (via: Via) => {
    // WP41-07: the store, not the last render – an Enter right after the click is held as well.
    if (isHandoffPending(sessionKey)) return;
    // WP-114: nothing goes out while the worktree is being prepared (the draft stays).
    if (setupRunning) return;
    const typed = getDraftInput(sessionKey);
    const message = typed.trim();
    let answer: Decision | null = null;
    if (via === 'primary' && lockedId !== null && lockedId === target?.id) answer = target;
    if (via === 'answer') {
      if (target === null || !isArmed(target)) return;
      answer = target;
    }
    if (!online) return;
    if (sideMode && via !== 'answer') {
      askSide(message);
      return;
    }
    if (answer !== null) {
      // An answer has no `pastes` field: the tokens are replaced by their texts.
      const previousPastes = getPastes(sessionKey);
      const answerText = expandPastes(message, previousPastes).text;
      if (answerText === '') return;
      const decision = answer;
      if (awaitingPlanRef.current === decision.id) return;
      const send = () => {
        const response = answerFromText(
          decision,
          answerText,
          t,
          decision.kind === 'plan' ? getPlanAnnotations(decision) : undefined,
        );
        const tooLongNow =
          response.kind === 'plan' && response.response.behavior === 'revise'
            ? response.response.feedback.length > LIMITS.planFeedbackChars
            : answerText.length > textLimit(decision);
        if (tooLongNow) return;
        // Written on while the annotations were saved: that text stays in the field.
        const unchanged = getDraftInput(sessionKey) === typed;
        if (unchanged) {
          clearDraft(sessionKey);
          setLockedId(null);
        }
        followTranscript(sessionKey);
        setSending((count) => count + 1);
        void respondToDecision(sessionKey, decision, response).then((ok) => {
          setSending((count) => count - 1);
          if (!ok && unchanged) restoreDraft(message, decision.id, previousPastes);
        });
      };
      // WP-140 review: an annotation still on its way to the server is awaited first, so the
      // feedback and the record name the same annotations. After the timeout nothing goes out: the
      // text stays, a notice says so (like "Keep planning" on the card).
      if (decision.kind === 'plan' && planAnnotationsSaving(decision)) {
        awaitingPlanRef.current = decision.id;
        setSending((count) => count + 1);
        void whenPlanAnnotationsSaved(decision).then((saved) => {
          awaitingPlanRef.current = null;
          setSending((count) => count - 1);
          if (saved) {
            send();
            return;
          }
          showErrorNotice(makeError('COMMAND_TIMEOUT', { name: 'decision.annotatePlan' }), {
            sessionKey,
            id: `decisions.respond.${decision.id}`,
          });
        });
        return;
      }
      send();
      return;
    }
    const priority: PromptPriority = via === 'now' ? 'now' : 'next';
    if (message === '' && getAttachments(sessionKey).length === 0) {
      // WP-166: nothing in the field – the written answers go alone (nothing without any).
      if (answersGoAlong) sendAnswers(priority);
      return;
    }
    const action = message.startsWith('/') ? classifySlash(message, entries, terminal) : null;
    if (action?.kind === 'native') {
      // `/plan text` waits for the images like a message – no mode switch with the text left behind.
      if (sendsPrompt(action) && attachmentsHold(sessionKey)) return;
      // WP-159: the guard asks before the mode switches ("Review answers" leaves mode and text).
      if (
        sendsPrompt(action) &&
        askGuard({ kind: 'native', command: action.command, args: action.args }, 'command')
      ) {
        return;
      }
      runNative(action.command, action.args);
      return;
    }
    if (action?.kind === 'terminal') {
      setSlashError(null);
      setTerminalHint(action.name);
      return;
    }
    if (action?.kind === 'pass') {
      void sendMessage(action.text, priority, { command: true });
      return;
    }
    void sendMessage(message, priority);
  };

  /** A button sent (or answered): the next words belong into the field – the guard takes the focus itself. */
  const submitAndFocus = (via: Via) => {
    inputRef.current?.focus();
    submit(via);
  };

  /**
   * "Compact now" of the context gauge: `/compact` like a typed one – the guard asks when written
   * answers wait – but the draft in the field stays.
   */
  const compactNow = () => {
    inputRef.current?.focus();
    if (setupRunning) return;
    void sendMessage(COMPACT_COMMAND, 'next', { command: true, keepDraft: true });
  };

  return { submit, submitAndFocus, compactNow, sendAnswers };
}
