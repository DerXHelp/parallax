import { useCallback, useEffect } from 'react';
import { LIMITS, LOCAL_HOST_ID, parseSessionKey } from '@shared/common';
import type { TextQuestion } from '@shared/text-questions';
import { useT } from '@web/i18n';
import { useSessionSelector } from '@web/state/hooks';
import { useSessionFeature } from '@web/state/hosts';
import { useSettings } from '@web/state/settings';
import { expandPrompt, type DraftPaste } from '../lib/pastes';
import { buildAnswerBlock, sendableAnswerCount } from '../lib/text-question-answers';
import { useTextQuestionFact, useTextQuestionSync } from '../text-questions/state';
import { loadSendGuard, loadTextQuestionsCard } from './lazy-parts';

const NO_TEXT_QUESTIONS: readonly TextQuestion[] = Object.freeze([]);

/**
 * WP-159: the questions in text of the session – the server's list; what this window wrote is subscribed by
 * the card itself (WP-167), so typing an answer does not draw the composer again.
 */
export function useTextQuestions(sessionKey: string) {
  const feature = useSessionFeature(sessionKey, 'textQuestions');
  const setting = useSettings(parseSessionKey(sessionKey)?.hostId ?? LOCAL_HOST_ID).textQuestionDetection;
  const textQuestionsOn = feature && setting;
  const serverTextQuestions = useSessionSelector<readonly TextQuestion[]>(
    sessionKey,
    (v) => v.detail.textQuestions,
    NO_TEXT_QUESTIONS,
  );
  const textQuestions = textQuestionsOn ? serverTextQuestions : NO_TEXT_QUESTIONS;
  useTextQuestionSync(sessionKey, textQuestions);
  const textQuestionsShown = textQuestions.length > 0;
  const openTextQuestions = textQuestions.filter((q) => q.source === 'detected' && !q.dismissed).length;

  useEffect(() => {
    if (!textQuestionsShown) return;
    loadTextQuestionsCard().catch(() => undefined);
    loadSendGuard().catch(() => undefined);
  }, [textQuestionsShown]);

  return { textQuestionsOn, textQuestions, textQuestionsShown, openTextQuestions };
}

/** What would go out with the answers of the card now: how many, and whether they fit with `free` ("Also"). */
export function useAnswerFacts({
  sessionKey,
  textQuestions,
  free,
  pastes,
}: {
  sessionKey: string;
  textQuestions: readonly TextQuestion[];
  /** The text of the field that goes along ('' = none). */
  free: string;
  pastes: readonly DraftPaste[];
}) {
  const t = useT();
  const answersCount = useTextQuestionFact(sessionKey, textQuestions, sendableAnswerCount);
  const answersTooLong = useTextQuestionFact(
    sessionKey,
    textQuestions,
    useCallback(
      (entries) => {
        const block = buildAnswerBlock(entries, free, t);
        return block !== null && expandPrompt(block.text, pastes).text.length > LIMITS.promptChars;
      },
      [free, pastes, t],
    ),
  );
  return { answersCount, answersTooLong };
}
