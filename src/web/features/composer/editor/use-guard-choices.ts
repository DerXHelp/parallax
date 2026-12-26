import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { LIMITS, type PromptPriority } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { TextQuestion } from '@shared/text-questions';
import { useT } from '@web/i18n';
import { focusedElement } from '@web/lib/return-focus';
import { focusTextQuestion } from '@web/shell/text-question-focus';
import type { NativeCommand } from '../lib/slash';
import { buildAnswerBlock } from '../lib/text-question-answers';
import { getDraftInput } from '../state/drafts';
import { useTextQuestionFact } from '../text-questions/state';
import type { FieldRef, GuardRequest, GuardState, SendOptions } from './types';

/** The choices of the send guard (WP-159 §3.5): what it held back goes out unchanged, or the answers first. */
export function useGuardChoices({
  sessionKey,
  inputRef,
  textQuestions,
  guard,
  setGuard,
  closeGuard,
  currentTextEntries,
  sendMessage,
  runNative,
}: {
  sessionKey: string;
  inputRef: FieldRef;
  textQuestions: readonly TextQuestion[];
  guard: GuardState | null;
  setGuard: Dispatch<SetStateAction<GuardState | null>>;
  closeGuard: () => void;
  currentTextEntries: () => readonly TextQuestion[];
  sendMessage: (message: string, priority: PromptPriority, options?: SendOptions) => Promise<boolean>;
  runNative: (command: NativeCommand, args: string, bypassGuard?: boolean, before?: string) => void;
}) {
  const t = useT();
  // "Send answers first" sends them alone: their length when that is too long, else null.
  const command = guard?.variant === 'command';
  const lengthOver = useTextQuestionFact(
    sessionKey,
    textQuestions,
    useCallback(
      (entries) => {
        const length = command ? (buildAnswerBlock(entries, '', t)?.text.length ?? 0) : 0;
        return length > LIMITS.promptChars ? length : null;
      },
      [command, t],
    ),
  );
  const guardTooLong =
    lengthOver === null
      ? null
      : t('composer.textQuestions.tooLong', { max: LIMITS.promptChars, length: lengthOver });

  /** After a choice of the guard: the field – unless the user went elsewhere while it was on its way. */
  const focusAfterGuard = () => {
    const active = focusedElement();
    if (active !== null && active.closest('[data-slot="text-questions-guard-popover"]') === null) return;
    inputRef.current?.focus();
  };

  const guardBusy = (busy: boolean, error: ErrorPayload | null = null) => {
    setGuard((current) => (current === null ? null : { ...current, busy, error }));
  };

  /**
   * What the guard held back, unchanged (after "Send anyway", or after the answers went first). `typed`:
   * the field when it asked – text written since then stays there.
   */
  const runGuardRequest = (request: GuardRequest, typed: string, afterAnswers: boolean) => {
    switch (request.kind) {
      case 'message':
        void sendMessage(request.message, request.priority, { bypassGuard: true });
        return;
      case 'command':
        // After the answers the command waits behind them as a second message.
        void sendMessage(request.message, afterAnswers ? 'next' : request.priority, {
          bypassGuard: true,
          command: true,
          keepDraft: request.keepDraft || getDraftInput(sessionKey) !== typed,
        });
        return;
      case 'native':
        runNative(request.command, request.args, true, typed);
        return;
      case 'exit':
        runNative('exit', '', true);
        return;
    }
  };

  /** "Send answers first": the answers alone, then the command (never mixed into them). */
  const guardAnswersFirst = () => {
    if (guard === null) return;
    const { request, typed } = guard;
    const block = buildAnswerBlock(currentTextEntries(), '', t);
    if (block === null) return;
    guardBusy(true);
    let failed: ErrorPayload | null = null;
    void sendMessage(block.text, 'next', {
      bypassGuard: true,
      textQuestionIds: block.ids,
      keepDraft: true,
      onError: (error) => {
        failed = error;
      },
    }).then((ok) => {
      if (!ok) {
        guardBusy(false, failed);
        return;
      }
      focusAfterGuard();
      closeGuard();
      runGuardRequest(request, typed, true);
    });
  };

  const guardSendAnyway = () => {
    if (guard === null) return;
    focusAfterGuard();
    closeGuard();
    runGuardRequest(guard.request, guard.typed, false);
  };

  const guardReview = () => {
    closeGuard();
    focusTextQuestion(sessionKey, null);
  };

  const guardArchive = () => {
    // The shell moves on to the next session once this one is archived (`session.exit`).
    focusAfterGuard();
    closeGuard();
    runNative('exit', '', true);
  };

  return { guardTooLong, guardAnswersFirst, guardSendAnyway, guardReview, guardArchive };
}
