import { useState } from 'react';
import { LIMITS, parseSessionKey } from '@shared/common';
import type { TranscriptItem } from '@shared/model';
import type { SessionViewState } from '@shared/sync';
import { countsForTextQuestions, textQuestionWindow, type TextQuestion } from '@shared/text-questions';
import { hostOfSession } from '@web/lib/host-urls';
import type { TextQuote } from '@web/lib/text-anchor';
import {
  sameTextQuestionMarks,
  textQuestionMarksByItem,
  type TextQuestionMark,
} from '@web/lib/text-question-marks';
import { focusTextQuestionWhenReady } from '@web/shell/text-question-focus';
import { errorPayloadOf } from '@web/state/connection';
import { sendCommand, useSessionSelector } from '@web/state/hooks';
import { useSessionFeature } from '@web/state/hosts';
import { showErrorNotice } from '@web/state/notices';
import { useSettings } from '@web/state/settings';

/**
 * WP-159 (ADR-312, §3.4, §5.4): "questions in text" in the transcript – the marks of an item (from
 * `SessionDetail.textQuestions`, the server's list) and passages the user marks to answer
 * (`textQuestions.addPassage`). Only for a host with `features.textQuestions` and the setting
 * "Detect questions in text" on (the session's computer, §3.8).
 */

const NO_MARKS: readonly TextQuestionMark[] = Object.freeze([]);

/** The feature is on for the session: its host knows it and detects questions. */
export function useTextQuestionsEnabled(sessionKey: string): boolean {
  const feature = useSessionFeature(sessionKey, 'textQuestions');
  const detection = useSettings(hostOfSession(sessionKey)).textQuestionDetection;
  return feature && detection;
}

const marksCache = new WeakMap<readonly TextQuestion[], ReadonlyMap<string, readonly TextQuestionMark[]>>();

function marksOf(view: SessionViewState, itemId: string): readonly TextQuestionMark[] {
  const questions = view.detail.textQuestions;
  if (questions.length === 0) return NO_MARKS;
  let byItem = marksCache.get(questions);
  if (byItem === undefined) {
    byItem = textQuestionMarksByItem(questions);
    marksCache.set(questions, byItem);
  }
  return byItem.get(itemId) ?? NO_MARKS;
}

/**
 * The marks of one item ([] while `enabled` is false). Stays the same array while the marks look the
 * same – typing an answer (saved every few hundred ms) never parses the item's Markdown again.
 */
export function useItemTextQuestionMarks(
  sessionKey: string,
  itemId: string,
  enabled: boolean,
): readonly TextQuestionMark[] {
  const next = useSessionSelector(
    sessionKey,
    (view) => (enabled ? marksOf(view, itemId) : NO_MARKS),
    NO_MARKS,
  );
  const [held, setHeld] = useState(next);
  if (held === next || sameTextQuestionMarks(held, next)) return held;
  setHeld(next);
  return next;
}

const passageCache = new WeakMap<
  readonly TranscriptItem[],
  { questions: readonly TextQuestion[]; ids: ReadonlySet<string> }
>();

/**
 * Items whose text may be marked to answer (§3.4: Claude's text since the user's last message): the
 * window of `textQuestionWindow`. The web does not know which prompts Parallax sent itself (they do
 * not end the server's window), so its window may start later; a detected question proves that the
 * server's window reaches back at least to its item. The server checks again (VALIDATION_FAILED).
 */
export function selectPassageItemIds(view: SessionViewState): ReadonlySet<string> {
  const questions = view.detail.textQuestions;
  const cached = passageCache.get(view.items);
  if (cached?.questions === questions) return cached.ids;
  let after = textQuestionWindow(view.items, () => false).afterOrder;
  if (questions.length > 0) {
    const orders = new Map(view.items.map((item) => [item.id, item.order]));
    for (const question of questions) {
      if (question.source !== 'detected') continue;
      for (const itemId of [question.itemId, ...question.alsoIn]) {
        const order = orders.get(itemId);
        if (order !== undefined && order <= after) after = order - 1;
      }
    }
  }
  const ids = new Set<string>();
  for (const item of view.items) if (item.order > after && countsForTextQuestions(item)) ids.add(item.id);
  passageCache.set(view.items, { questions, ids });
  return ids;
}

/** May a passage of this item be answered (`enabled`: the feature is on)? */
export function usePassageItem(sessionKey: string, itemId: string, enabled: boolean): boolean {
  return useSessionSelector(sessionKey, (view) => enabled && selectPassageItemIds(view).has(itemId), false);
}

/** The session has as many passages as the server takes (`LIMITS.textQuestionPassagesMax`). */
export function usePassagesFull(sessionKey: string): boolean {
  return useSessionSelector(
    sessionKey,
    (view) =>
      view.detail.textQuestions.filter((question) => question.source === 'passage').length >=
      LIMITS.textQuestionPassagesMax,
    false,
  );
}

/**
 * Adds a marked passage of an item to the card (`textQuestions.addPassage`, empty answer) and puts
 * the focus into its answer field once the card shows it; a refusal comes as a notice.
 */
export async function addTextQuestionPassage(
  sessionKey: string,
  itemId: string,
  quote: TextQuote,
): Promise<void> {
  const entryId = parseSessionKey(sessionKey)?.entryId;
  if (entryId === undefined) return;
  try {
    const { textQuestion } = await sendCommand(sessionKey, {
      name: 'textQuestions.addPassage',
      entryId,
      itemId,
      quote: { quote: quote.quote, prefix: quote.prefix, suffix: quote.suffix },
      answer: '',
    });
    focusTextQuestionWhenReady(sessionKey, textQuestion.id);
  } catch (error) {
    showErrorNotice(errorPayloadOf(error), { sessionKey, id: `transcript-passage-${sessionKey}` });
  }
}
