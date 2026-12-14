import type { QuestionDecision, QuestionResponse } from '@shared/model';

export type Question = QuestionDecision['questions'][number];
export type QuestionOption = Question['options'][number];

export interface QuestionDraft {
  selected: readonly string[];
  /** "Other" chosen (single select) or ticked (multi select). */
  other: boolean;
  otherText: string;
  notes: string;
}

export const EMPTY_DRAFT: QuestionDraft = { selected: [], other: false, otherText: '', notes: '' };

export function isAnswered(draft: QuestionDraft): boolean {
  return draft.selected.length > 0 || (draft.other && draft.otherText.trim() !== '');
}

/**
 * Answer format of the contract (F.5, `questionResponseSchema`): key = question text, `selected`
 * ⊆ option labels (multi-select: several, the server joins them), "Other" as `otherText`, notes
 * as `notes` (→ annotations). One answer per question, in question order.
 */
export function buildQuestionAnswer(
  questions: readonly Question[],
  drafts: readonly QuestionDraft[],
): QuestionResponse | null {
  const answers = questions.map((question, index) => {
    const draft = drafts[index] ?? EMPTY_DRAFT;
    const otherText = draft.other ? draft.otherText.trim() : '';
    const notes = draft.notes.trim();
    return {
      question: question.question,
      selected: [...draft.selected],
      otherText: otherText === '' ? null : otherText,
      notes: notes === '' ? null : notes,
    };
  });
  if (!drafts.every(isAnswered) || drafts.length < questions.length) return null;
  return { behavior: 'answer', answers };
}

/**
 * Claude Code marks its recommendation with "(Recommended)" at the end of the label (the tool's
 * own instruction); a German answer may say "(Empfohlen)". Shown as a badge – the answer still
 * sends the exact label.
 */
const RECOMMENDED_SUFFIX = /\s*\((?:recommended|empfohlen)\)\s*$/iu;

export function optionDisplay(label: string): { text: string; recommended: boolean } {
  const text = label.replace(RECOMMENDED_SUFFIX, '');
  if (text === label || text.trim() === '') return { text: label, recommended: false };
  return { text, recommended: true };
}

/** What a draft answers, for its tab: chosen labels (as shown) and the "Other" text, in order. */
export function draftAnswers(question: Question, draft: QuestionDraft): string[] {
  const labels = question.options
    .filter((option) => draft.selected.includes(option.label))
    .map((option) => optionDisplay(option.label).text);
  const other = draft.other ? draft.otherText.trim() : '';
  return other === '' ? labels : [...labels, other];
}

/** The first `max` answers and how many more there are ("Typecheck, Tests +1"). */
export function answerSummary(answers: readonly string[], max = 2): { shown: string[]; more: number } {
  return { shown: answers.slice(0, max), more: Math.max(0, answers.length - max) };
}

/** The next unanswered question other than `active` (after it first, then from the start). */
export function nextOpenQuestion(drafts: readonly QuestionDraft[], active: number): number | null {
  const count = drafts.length;
  for (let step = 1; step < count; step += 1) {
    const index = (active + step) % count;
    const draft = drafts[index];
    if (draft !== undefined && !isAnswered(draft)) return index;
  }
  return null;
}

/**
 * The main button of the card: "Answer" once every question is answered; "Next: <question>" once
 * the shown question is answered and another one is still open (switches the tab, never answers);
 * otherwise a disabled "Answer" – the shown question waits for its answer.
 */
export type QuestionPrimary = { kind: 'answer' } | { kind: 'next'; index: number } | { kind: 'incomplete' };

export function questionPrimary(drafts: readonly QuestionDraft[], active: number): QuestionPrimary {
  if (drafts.every(isAnswered)) return { kind: 'answer' };
  const shown = drafts[active];
  if (shown === undefined || !isAnswered(shown)) return { kind: 'incomplete' };
  const next = nextOpenQuestion(drafts, active);
  return next === null ? { kind: 'incomplete' } : { kind: 'next', index: next };
}

/**
 * Option shown in the preview column: the one under the pointer or focus, else the chosen one,
 * else the first. Null when the question has no previews (no preview column).
 */
export function previewOptionIndex(
  question: Question,
  draft: QuestionDraft,
  peek: number | null,
): number | null {
  if (!hasPreviews(question)) return null;
  if (peek !== null && peek >= 0 && peek < question.options.length) return peek;
  const chosen = question.options.findIndex((option) => draft.selected.includes(option.label));
  return chosen === -1 ? 0 : chosen;
}

export function hasPreviews(question: Question): boolean {
  return question.options.some((option) => option.preview !== null);
}

/** Digit key → option index (0-based), only for "1"…"9" without modifiers. */
export function optionIndexOfKey(event: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): number | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (!/^[1-9]$/u.test(event.key)) return null;
  return Number(event.key) - 1;
}
