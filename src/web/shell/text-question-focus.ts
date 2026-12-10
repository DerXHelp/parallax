import { useEffect, useEffectEvent } from 'react';
import { retryUntil } from '@web/lib/retry-until';

/**
 * WP-159 (ADR-312): "Questions in text" – the card at the composer (features/composer) registers a
 * handler per session that expands the card and focuses the answer field of one question (`id`) or the
 * first unanswered one (`null`). Callers: the number buttons of the transcript marks (features/
 * transcript), the send guard's "Review answers" and the walk-through on arrival (shell/walkthrough).
 * Works like `decision-focus.ts`; only ever called from a user action.
 */

/** Return true when the question was shown and focused. */
export type TextQuestionFocusHandler = (id: string | null) => boolean;

const handlers = new Map<string, TextQuestionFocusHandler[]>();

/** Registers a handler for one session (newest first); returns the remove function. */
export function registerTextQuestionFocusHandler(
  sessionKey: string,
  handler: TextQuestionFocusHandler,
): () => void {
  const list = handlers.get(sessionKey) ?? [];
  list.push(handler);
  handlers.set(sessionKey, list);
  return () => {
    const current = handlers.get(sessionKey);
    if (current === undefined) return;
    const index = current.indexOf(handler);
    if (index >= 0) current.splice(index, 1);
    if (current.length === 0) handlers.delete(sessionKey);
  };
}

/** For the card: handles focus requests for its session while mounted. */
export function useTextQuestionFocusHandler(sessionKey: string, handler: TextQuestionFocusHandler): void {
  const run = useEffectEvent((id: string | null) => handler(id));
  useEffect(() => registerTextQuestionFocusHandler(sessionKey, (id) => run(id)), [sessionKey]);
}

/** Focuses the answer field of question `id` (null = the first unanswered); false = no card shown. */
export function focusTextQuestion(sessionKey: string, id: string | null): boolean {
  const list = handlers.get(sessionKey) ?? [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i]?.(id) === true) return true;
  }
  return false;
}

/**
 * Like `focusTextQuestion`, but waits up to `timeoutMs` for the card to appear (the session pane may
 * still be loading). A newer request for the same session replaces this one.
 */
export function focusTextQuestionWhenReady(
  sessionKey: string,
  id: string | null,
  timeoutMs = 3000,
): () => void {
  return retryUntil(`text-question:${sessionKey}`, () => focusTextQuestion(sessionKey, id), { timeoutMs });
}
