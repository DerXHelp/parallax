import type { TranscriptItem } from '@shared/model';
import {
  detectTextQuestions,
  mergeDetectedTextQuestions,
  textQuestionWindow,
  type TextQuestion,
} from '@shared/text-questions';

/**
 * WP-159: the "questions in text" of a showcase session the way the server's tracker
 * (`src/server/sessions/textQuestions/tracker.ts`) builds them – the window after the user's last own
 * message, every counted `assistant_text` detected on its own, duplicates merged, numbers in window
 * order. So the card, the marks in the transcript and the sidebar line show exactly what the real
 * detection finds in the transcript. The showcase has no prompts of Parallax' own (none is generated).
 */

/** The entries of `items`' window; `answers` by number ('' = none yet), `at` = `updatedAt`. */
export function showcaseTextQuestions(
  items: readonly TranscriptItem[],
  answers: Readonly<Record<number, string>>,
  at: string,
): TextQuestion[] {
  const window = textQuestionWindow(items, () => false);
  const texts = new Map<string, string>();
  for (const item of items) if (item.kind === 'assistant_text') texts.set(item.id, item.text);
  const { questions } = mergeDetectedTextQuestions(
    window.itemIds.map((itemId) => ({ itemId, questions: detectTextQuestions(texts.get(itemId) ?? '') })),
  );
  return questions.map((question, index) => ({
    id: question.id,
    number: index + 1,
    source: 'detected',
    kind: question.kind,
    itemId: question.itemId,
    alsoIn: question.alsoIn,
    text: question.text,
    context: question.context,
    section: question.section,
    quote: null,
    dismissed: false,
    answer: answers[index + 1] ?? '',
    pendingPrompt: null,
    updatedAt: at,
  }));
}
