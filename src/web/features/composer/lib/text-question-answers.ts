import { isSendableTextQuestion, isUnansweredTextQuestion, type TextQuestion } from '@shared/text-questions';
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

/** Entries whose answer would go into the block (detected questions and marked passages). */
export function sendableAnswerCount(entries: readonly AnswerEntry[]): number {
  return entries.filter(isSendableTextQuestion).length;
}

/**
 * What is about to go out: a message (also "Send now", the menu), a command the composer passes to
 * Claude Code or runs with a prompt (`/compact`, a skill, `/plan <text>` – never mixed into the
 * answers), or `/exit`.
 */
export type SendKind = 'message' | 'command' | 'exit';

/** `tooLong`: the answers and the message do not fit into one message (the composer finds out). */
export type SendGuardVariant = 'tooLong' | 'command' | 'exit';

export type SendGuard =
  /** No written answers: send as before – open questions never hold anything back (ADR-328). */
  | { action: 'send' }
  /** Written answers and a message: both as one message, no question. */
  | { action: 'combine' }
  /** Written answers would be lost: the popover at the send button asks first. */
  | { action: 'ask'; variant: SendGuardVariant };

/** Whether (and how) the guard asks before `kind` goes out; `sendable` = `sendableAnswerCount`. */
export function sendGuard(sendable: number, kind: SendKind): SendGuard {
  if (sendable === 0) return { action: 'send' };
  if (kind === 'message') return { action: 'combine' };
  return { action: 'ask', variant: kind };
}
