import {
  isOpenTextQuestion,
  isSendableTextQuestion,
  isUnansweredTextQuestion,
  type TextQuestion,
} from '@shared/text-questions';
import type { TranslationKey, TranslationParams } from '@web/i18n';
import { clipText } from '@web/lib/plain-text';

/**
 * WP-159 (ADR-312, docs/wp/WP-159.md §3.5/§3.6): the answers to "Questions in text" as one ordinary
 * message, and the send guard's choice. Pure; the texts come from `composer.textQuestions.block` (the
 * language of the UI, like the plan feedback).
 *
 * The message ("block"):
 * ```
 * Answers to your questions:
 *
 * 1. > <question, one line, at most 300 characters>
 *    <answer, every line indented under the number>
 *
 * On other passages of your answer:
 *
 * 5. > <marked passage>
 *    <answer>
 *
 * Not answered yet:
 * 3. > <question>
 *
 * Also:
 * <free text of the message field>
 * ```
 * Sections without entries are left out; dismissed entries and entries already on their way in a
 * queued prompt (`pendingPrompt`) never appear; the numbers are the server's (gaps are possible).
 */

type Translate = (key: TranslationKey, params?: TranslationParams) => string;

/** What the block and the guard read of an entry. */
export type AnswerEntry = Pick<
  TextQuestion,
  'id' | 'number' | 'source' | 'text' | 'answer' | 'dismissed' | 'pendingPrompt'
>;

/** Longest quote of a question in the block (longer ones end in "…"). */
export const ANSWER_QUOTE_CHARS = 300;

export interface AnswerBlock {
  /** The message text (the free text with its paste tokens as typed – `expandPrompt` replaces them). */
  text: string;
  /** The entries whose answers it carries (`session.sendPrompt.textQuestionIds`). */
  ids: string[];
}

function byNumber(a: AnswerEntry, b: AnswerEntry): number {
  return a.number - b.number;
}

function quote(text: string): string {
  return `> ${clipText(text.replace(/\s+/g, ' ').trim(), ANSWER_QUOTE_CHARS)}`;
}

/** `5. > question` plus the answer's lines under the quote (indented by the width of `5. `). */
function answeredEntry(entry: AnswerEntry): string {
  const prefix = `${String(entry.number)}. `;
  const indent = ' '.repeat(prefix.length);
  const lines = entry.answer
    .trim()
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trimEnd();
      return trimmed === '' ? '' : `${indent}${trimmed}`;
    });
  return [`${prefix}${quote(entry.text)}`, ...lines].join('\n');
}

/**
 * The message with the answers plus `freeText` (as "Also"); null when no entry has an answer to send
 * (a message without answers goes as it is).
 */
export function buildAnswerBlock(
  entries: readonly AnswerEntry[],
  freeText: string,
  t: Translate,
): AnswerBlock | null {
  const sendable = entries.filter(isSendableTextQuestion).sort(byNumber);
  if (sendable.length === 0) return null;
  const detected = sendable.filter((entry) => entry.source === 'detected');
  const passages = sendable.filter((entry) => entry.source === 'passage');
  const unanswered = entries.filter(isUnansweredTextQuestion).sort(byNumber);
  const parts: string[] = [];
  if (detected.length > 0) {
    parts.push([t('composer.textQuestions.block.intro'), ...detected.map(answeredEntry)].join('\n\n'));
  }
  if (passages.length > 0) {
    parts.push([t('composer.textQuestions.block.passages'), ...passages.map(answeredEntry)].join('\n\n'));
  }
  if (unanswered.length > 0) {
    parts.push(
      [
        t('composer.textQuestions.block.unanswered'),
        ...unanswered.map((entry) => `${String(entry.number)}. ${quote(entry.text)}`),
      ].join('\n'),
    );
  }
  const extra = freeText.trim();
  if (extra !== '') parts.push(`${t('composer.textQuestions.block.also')}\n${extra}`);
  return { text: parts.join('\n\n'), ids: sendable.map((entry) => entry.id) };
}

export interface AnswerCounts {
  /** Detected questions that are open and not on their way in a queued prompt ("of 4"). */
  total: number;
  /** Of those, the ones with an answer ("2 of"). */
  answered: number;
  /** Of those, the ones without an answer (the guard asks for them). */
  unanswered: number;
  /** Entries whose answer would go into the block (detected questions and marked passages). */
  sendable: number;
}

export function answerCounts(entries: readonly AnswerEntry[]): AnswerCounts {
  let total = 0;
  let unanswered = 0;
  let sendable = 0;
  for (const entry of entries) {
    if (isSendableTextQuestion(entry)) sendable += 1;
    if (!isOpenTextQuestion(entry) || entry.pendingPrompt !== null) continue;
    total += 1;
    if (isUnansweredTextQuestion(entry)) unanswered += 1;
  }
  return { total, answered: total - unanswered, unanswered, sendable };
}

/**
 * What is about to go out: a message (also "Send now", the menu), a command the composer passes to
 * Claude Code or runs with a prompt (`/compact`, a skill, `/plan <text>` – never mixed into the
 * answers), or `/exit`.
 */
export type SendKind = 'message' | 'command' | 'exit';

export type SendGuardVariant = 'answered' | 'unanswered' | 'command' | 'exit';

export type SendGuard =
  /** Nothing open, nothing answered: send as before. */
  | { action: 'send' }
  /** Only answered entries and a message: the answers plus the text as one message, no question. */
  | { action: 'combine' }
  /** The popover at the send button asks first. */
  | { action: 'ask'; variant: SendGuardVariant };

/** §3.5: whether (and how) the guard asks before `kind` goes out. */
export function sendGuard(counts: AnswerCounts, kind: SendKind): SendGuard {
  if (counts.unanswered === 0 && counts.sendable === 0) return { action: 'send' };
  if (kind === 'exit') return { action: 'ask', variant: 'exit' };
  if (kind === 'command') return { action: 'ask', variant: 'command' };
  if (counts.unanswered === 0) return { action: 'combine' };
  return { action: 'ask', variant: counts.sendable > 0 ? 'answered' : 'unanswered' };
}

/** Title of the guard: "2 of 4 … answered", "4 … open" or "2 answers … not sent yet". */
export function sendGuardTitle(counts: AnswerCounts, t: Translate): string {
  if (counts.unanswered > 0 && counts.answered > 0) {
    return t('composer.textQuestions.guard.titleAnswered', {
      answered: counts.answered,
      total: counts.total,
    });
  }
  if (counts.unanswered > 0) {
    return t('composer.textQuestions.guard.titleOpen', { count: counts.unanswered });
  }
  return t('composer.textQuestions.guard.titleUnsent', { count: counts.sendable });
}
