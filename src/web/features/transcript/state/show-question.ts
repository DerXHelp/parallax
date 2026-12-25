/**
 * WP-166: brings the mark of a question in text (`Mark` in MarkdownRenderer) into view and outlines it
 * for a moment. A mark in view stays where it is, so going from question to question is calm.
 */

const OUTLINE_MS = 1200;

/** False = the mark is not in the document (its row is not rendered). */
export function showQuestionMark(root: HTMLElement, textQuestionId: string): boolean {
  const pieces = [...root.querySelectorAll<HTMLElement>('mark[data-text-question-id]')].filter(
    (piece) => piece.dataset.textQuestionId === textQuestionId,
  );
  const first = pieces[0];
  if (first === undefined) return false;
  first.scrollIntoView({ block: 'nearest' });
  for (const piece of pieces) {
    piece.dataset.shown = '';
    setTimeout(() => {
      delete piece.dataset.shown;
    }, OUTLINE_MS);
  }
  return true;
}
