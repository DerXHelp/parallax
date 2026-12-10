/**
 * WP-159 "Questions in text" (ADR-311, ADR-312): questions Parallax finds in Claude's text – a Parallax
 * add-on, not Claude's own question tool (`AskUserQuestion`, decision `question`). Claude has finished
 * and does not wait; the user's answers go to Claude as an ordinary message.
 *
 * This module holds the persisted/wire shapes and the pure helpers around them. The detection rules
 * (docs/wp/WP-159.md §4) live here too and build on `@shared/markdown`. Import order: after `common`,
 * before `model` (which embeds the list in `SessionDetail.textQuestions`).
 */
import { z } from 'zod';
import { conversationIdSchema, isoDateTimeSchema, itemIdSchema, LIMITS, messageUuidSchema } from './common';
import {
  atxHeadingOf,
  CHECKPOINT_SECTION_NAMES,
  clipText,
  closesFence,
  NONE_ENTRY,
  normalizeSectionName,
  openingFence,
  plainInline,
  splitMarkdownBlocks,
  type Fence,
} from './markdown';

// ---- Entries ----

/** `detected`: found by the rules (§4); `passage`: a passage the user marked to answer (§3.4). */
export const TEXT_QUESTION_SOURCES = ['detected', 'passage'] as const;
export const textQuestionSourceSchema = z.enum(TEXT_QUESTION_SOURCES);
export type TextQuestionSource = z.infer<typeof textQuestionSourceSchema>;

/** `sentence`: a sentence ending in "?"; `section`: an item under a question heading; `passage`: marked. */
export const TEXT_QUESTION_KINDS = ['sentence', 'section', 'passage'] as const;
export const textQuestionKindSchema = z.enum(TEXT_QUESTION_KINDS);
export type TextQuestionKind = z.infer<typeof textQuestionKindSchema>;

/**
 * Id of an entry: detected ones are derived from their place (`textQuestionIdOf`), so a re-detection
 * of the same item keeps number, answer and dismissal; passages get `qp_…` from the server.
 */
export const textQuestionIdSchema = z.string().min(1).max(260);
export type TextQuestionId = z.infer<typeof textQuestionIdSchema>;

/** Id of the `ordinal`-th (1-based) question detected in an item. */
export function textQuestionIdOf(itemId: string, ordinal: number): TextQuestionId {
  return `tq:${itemId}:${String(ordinal)}`;
}

/** Text anchor of a passage (like plan annotations: the quote and up to 64 characters around it). */
export const textQuestionQuoteSchema = z.object({
  quote: z.string().min(1).max(LIMITS.textQuestionChars),
  prefix: z.string().max(LIMITS.planAnnotationContextChars).default(''),
  suffix: z.string().max(LIMITS.planAnnotationContextChars).default(''),
});
export type TextQuestionQuote = z.infer<typeof textQuestionQuoteSchema>;

export const textQuestionSchema = z.object({
  id: textQuestionIdSchema,
  /** Shown number (①, block, marks): given by the server per window, never reused within it. */
  number: z.number().int().positive(),
  source: textQuestionSourceSchema,
  kind: textQuestionKindSchema,
  /** The `assistant_text` item the question (first) stands in. */
  itemId: itemIdSchema,
  /** Further items with the same question (Claude repeats a question in its summary). */
  alsoIn: z.array(itemIdSchema).max(LIMITS.textQuestionAlsoInMax).default([]),
  /** Plain text of the question (for passages: the quote). */
  text: z.string().min(1).max(LIMITS.textQuestionChars),
  /** Plain text of the block around it ('' for passages). */
  context: z.string().max(LIMITS.textQuestionContextChars).default(''),
  /** The heading it stands under; null = none. */
  section: z.string().max(LIMITS.textQuestionSectionChars).nullable().default(null),
  /** Only for passages: the anchor in the item's rendered text. */
  quote: textQuestionQuoteSchema.nullable().default(null),
  /** "No question" (✕): not counted, not sent. Passages are deleted instead. */
  dismissed: z.boolean().default(false),
  /** The user's answer ('' = none yet). */
  answer: z.string().max(LIMITS.answerChars).default(''),
  /**
   * The queued prompt that carries the answer (`session.sendPrompt.textQuestionIds`); null = not
   * sent. Cleared when the prompt leaves the queue without being delivered.
   */
  pendingPrompt: messageUuidSchema.nullable().default(null),
  updatedAt: isoDateTimeSchema,
});
export type TextQuestion = z.infer<typeof textQuestionSchema>;

export const textQuestionsSchema = z
  .array(textQuestionSchema)
  .max(LIMITS.textQuestionsMax + LIMITS.textQuestionPassagesMax);

/** `PARALLAX_HOME/entries/<entryId>/text-questions.json` (WP-159). */
export const TEXT_QUESTIONS_SCHEMA_VERSION = 1;
export const textQuestionsFileSchema = z.object({
  schemaVersion: z.literal(TEXT_QUESTIONS_SCHEMA_VERSION),
  /** The conversation the list belongs to; another one → the list is empty. */
  conversationId: conversationIdSchema,
  /** `order` of the user's last delivered own message; items after it form the window (−1 = none). */
  afterOrder: z.number().int().min(-1),
  /** Next number to give in this window. */
  nextNumber: z.number().int().positive(),
  questions: textQuestionsSchema,
});
export type TextQuestionsFile = z.infer<typeof textQuestionsFileSchema>;

// ---- Helpers ----

type EntryState = Pick<TextQuestion, 'source' | 'dismissed' | 'answer' | 'pendingPrompt'>;

/** Counts for the status ("Questions in text"): a detected question not dismissed. */
export function isOpenTextQuestion(question: EntryState): boolean {
  return question.source === 'detected' && !question.dismissed;
}

/** Open, without an answer and not on its way in a queued prompt (the send guard asks for these). */
export function isUnansweredTextQuestion(question: EntryState): boolean {
  return isOpenTextQuestion(question) && question.answer.trim() === '' && question.pendingPrompt === null;
}

/** Goes into the answer block: has an answer, not dismissed, not already on its way. */
export function isSendableTextQuestion(question: EntryState): boolean {
  return !question.dismissed && question.answer.trim() !== '' && question.pendingPrompt === null;
}

export function openTextQuestionCount(questions: readonly EntryState[]): number {
  let count = 0;
  for (const question of questions) if (isOpenTextQuestion(question)) count += 1;
  return count;
}

/** The first open question (lowest number), capped for the sidebar and notifications; null = none. */
export function textQuestionPreview(
  questions: readonly (EntryState & Pick<TextQuestion, 'number' | 'text'>)[],
): string | null {
  let first: (EntryState & Pick<TextQuestion, 'number' | 'text'>) | null = null;
  for (const question of questions) {
    if (!isOpenTextQuestion(question)) continue;
    if (first === null || question.number < first.number) first = question;
  }
  if (first === null) return null;
  const text = first.text;
  return text.length <= LIMITS.textQuestionPreviewChars
    ? text
    : `${text.slice(0, LIMITS.textQuestionPreviewChars - 1)}…`;
}

// ---- Detection (§4) ----
// Deterministic, pure rules (no model call): which items count (`textQuestionWindow`, §4.1), the
// questions of one item (`detectTextQuestions`, §4.2–§4.7) and the list of a window
// (`mergeDetectedTextQuestions`, §4.8–§4.9). Blocks and plain text come from `./markdown`, the same
// helpers the transcript renders with.

/** One question `detectTextQuestions` found in the text of an item (§4.7). */
export interface DetectedTextQuestion {
  /** 1-based place among the questions of the item (`textQuestionIdOf(itemId, ordinal)`). */
  ordinal: number;
  /** Plain text of the question (≤ `LIMITS.textQuestionChars`, ending in "…" when cut). */
  text: string;
  /** Plain text of the block around it (≤ `LIMITS.textQuestionContextChars`). */
  context: string;
  /** The nearest heading above it (≤ `LIMITS.textQuestionSectionChars`); null = none. */
  section: string | null;
  kind: Exclude<TextQuestionKind, 'passage'>;
}

/**
 * Headings (normalized with `normalizeSectionName`) under which every top-level list item (else
 * every paragraph) counts as a question, with or without "?" (§4.6): the question group of the plan
 * checkpoints, the open decisions – not the bare "Entscheidungen"/"Decisions", which in reports
 * lists what was decided – and the names Claude uses for questions to the user.
 */
export const QUESTION_SECTION_NAMES: ReadonlySet<string> = new Set([
  ...CHECKPOINT_SECTION_NAMES.questions,
  'zu entscheiden',
  'offene entscheidungen',
  'to decide',
  'open decisions',
  'decisions to make',
  'rückfragen',
  'fragen an dich',
  'offen für dich',
  'questions for you',
  'open for you',
  'follow up questions',
  'clarifying questions',
]);

/**
 * Key of the duplicate rule (§4.8): lowercase, whitespace normalized, without punctuation at the
 * end ("Soll ich X tun?" and "soll ich  x tun" are the same question).
 */
export function normalizeTextQuestion(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[\s\p{P}]+$/u, '');
}

// -- Plain text (§4.3) --

/** Placeholders while a text is reduced: a masked span (`<n>`) and a hard break. */
const SLOT = /(\d+)/gu;
const HARD_BREAK = '';
/** Private-use characters of the placeholders (also those of `plainInline`), never in the input. */
const RESERVED = /[-]/gu;
const ASCII_PUNCTUATION = /^[!-/:-@[-`{-~]$/;
const AUTOLINK = /<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/y;
const EMAIL_AUTOLINK =
  /<([\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
/** CommonMark raw inline HTML: open/closing tag, comment, processing instruction, declaration, CDATA. */
const INLINE_HTML =
  /<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![A-Za-z][^>]*>|<!\[CDATA\[[\s\S]*?\]\]>/y;
const LINE_BREAK_TAG = /^<br\s*\/?>$/i;
/** Addresses in running text (GFM autolink literals): their "?" and "." never end a sentence. */
const BARE_URL = /(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[^\s<-]*[^\s<-?!.,:;*_~'")\]]/gu;
/**
 * Windows paths as the transcript keeps them (`preserveWindowsPaths` in
 * `features/transcript/lib/windows-paths.ts`): a backslash in them is no escape.
 */
const WINDOWS_PATH =
  /(?<![A-Za-z0-9])[A-Za-z]:\\\S*(?: [^\s\\]+\\\S*)*|(?<![^\s(["'<])\\\\(?:[^\s\\]+\\[^\s\\]|[?.]\\)\S*/g;

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['hellip', '…'],
  ['ndash', '–'],
  ['mdash', '—'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['bdquo', '„'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['sbquo', '‚'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['auml', 'ä'],
  ['ouml', 'ö'],
  ['uuml', 'ü'],
  ['Auml', 'Ä'],
  ['Ouml', 'Ö'],
  ['Uuml', 'Ü'],
  ['szlig', 'ß'],
  ['euro', '€'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
  ['times', '×'],
  ['middot', '·'],
  ['rarr', '→'],
  ['larr', '←'],
]);

/** A unit's text reduced to plain text, with code, addresses and escapes masked as slots. */
interface PlainText {
  masked: string;
  slots: readonly string[];
}

/** The lines of a paragraph as one string: soft breaks stay newlines, hard breaks become markers. */
function joinLines(lines: readonly string[]): string {
  let out = '';
  for (const [index, raw] of lines.entries()) {
    const line = raw.replace(RESERVED, '');
    if (index === lines.length - 1) out += line;
    else if (/ {2,}$/.test(line)) out += `${line.trimEnd()}${HARD_BREAK}`;
    else if (/(?:^|[^\\])(?:\\\\)*\\$/.test(line)) out += `${line.slice(0, -1)}${HARD_BREAK}`;
    else out += `${line}\n`;
  }
  return out;
}

/** Indices of the backslashes inside Windows paths. */
function pathBackslashes(text: string): Set<number> {
  const literal = new Set<number>();
  if (!text.includes(':\\') && !text.includes('\\\\')) return literal;
  for (const match of text.matchAll(WINDOWS_PATH)) {
    for (let i = 0; i < match[0].length; i++) if (match[0][i] === '\\') literal.add(match.index + i);
  }
  return literal;
}

function runLength(text: string, start: number, char: string): number {
  let end = start;
  while (text.charAt(end) === char) end += 1;
  return end - start;
}

/** Start of the next backtick run of exactly `length` from `from`, else -1. */
function closingBackticks(text: string, from: number, length: number): number {
  let index = text.indexOf('`', from);
  while (index >= 0) {
    const run = runLength(text, index, '`');
    if (run === length) return index;
    index = text.indexOf('`', index + run);
  }
  return -1;
}

function stickyMatch(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

/**
 * Inline Markdown with code spans, autolinks, escapes and bare addresses replaced by slots (their
 * "?" never counts) and raw inline HTML removed (`<br>` is a hard break) – what the renderer drops.
 */
function maskInline(source: string): { text: string; slots: string[] } {
  const slots: string[] = [];
  const slot = (value: string): string => {
    slots.push(value);
    return `${String(slots.length - 1)}`;
  };
  const literal = pathBackslashes(source);
  let out = '';
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === '\\' && !literal.has(index)) {
      const next = source.charAt(index + 1);
      if (ASCII_PUNCTUATION.test(next)) {
        // An escaped sentence end still ends a sentence; anything else must not become Markdown.
        out += next === '?' || next === '.' ? next : slot(next);
        index += 2;
        continue;
      }
    } else if (char === '`') {
      const run = runLength(source, index, '`');
      const close = closingBackticks(source, index + run, run);
      if (close >= 0) {
        out += slot(source.slice(index + run, close).replaceAll(HARD_BREAK, ' '));
        index = close + run;
      } else {
        out += source.slice(index, index + run);
        index += run;
      }
      continue;
    } else if (char === '<') {
      const link = stickyMatch(AUTOLINK, source, index) ?? stickyMatch(EMAIL_AUTOLINK, source, index);
      if (link !== null) {
        out += slot(link[1] ?? '');
        index += link[0].length;
        continue;
      }
      const html = stickyMatch(INLINE_HTML, source, index);
      if (html !== null) {
        out += LINE_BREAK_TAG.test(html[0]) ? HARD_BREAK : '';
        index += html[0].length;
        continue;
      }
    }
    out += char;
    index += 1;
  }
  return { text: out.replace(BARE_URL, (url) => slot(url)), slots };
}

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/g,
    (match, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
      if (name !== undefined) return NAMED_ENTITIES.get(name) ?? match;
      const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hex ?? '', 16);
      const invalid =
        code === 0 ||
        code > 0x10ffff ||
        (code >= 0xd800 && code <= 0xdfff) ||
        (code >= 0xe000 && code <= 0xe004);
      return invalid ? '�' : String.fromCodePoint(code);
    },
  );
}

/** Plain text of a paragraph (§4.3): links to text, images to alt text, emphasis and HTML gone. */
function plainOf(lines: readonly string[]): PlainText {
  const { text, slots } = maskInline(joinLines(lines));
  return { masked: decodeEntities(plainInline(text)), slots };
}

/** Masked plain text back to plain text, whitespace normalized. */
function restore(masked: string, slots: readonly string[]): string {
  return masked
    .replace(SLOT, (_match, index: string) => slots[Number(index)] ?? '')
    .replaceAll(HARD_BREAK, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

// -- Sentences and questions (§4.4, §4.5) --

const SENTENCE_ENDS: ReadonlySet<string> = new Set(['.', '!', '?', '…']);
const QUOTES: ReadonlySet<string> = new Set(['"', "'", '“', '”', '‘', '’', '«', '»']);
/** Closing brackets and quotes right after the end still belong to the sentence. */
const CLOSERS: ReadonlySet<string> = new Set([')', ']', '}', ...QUOTES]);
/** A lowercase word after a closing quote: the quoted sentence stands inside a longer one. */
const GOES_ON = /\s+\p{Ll}/uy;
/** Abbreviations whose dots end no sentence (lowercase, single spaces). */
const ABBREVIATIONS = [
  'z. b.',
  'd. h.',
  'u. a.',
  'z.b.',
  'd.h.',
  'u.a.',
  'bzw.',
  'ca.',
  'nr.',
  'vgl.',
  'e.g.',
  'i.e.',
  'etc.',
];
/** The last character (closing brackets aside) is "?" – so no closing quote follows it. */
const QUESTION_END = /\?[)\]]*$/u;

/** Is the dot at `dot` part of an abbreviation? */
function isAbbreviation(text: string, dot: number): boolean {
  for (const abbreviation of ABBREVIATIONS) {
    for (let k = 0; k < abbreviation.length; k++) {
      if (abbreviation[k] !== '.') continue;
      const start = dot - k;
      if (start < 0 || /[\p{L}\p{N}]/u.test(text.charAt(start - 1))) continue;
      if (text.slice(start, start + abbreviation.length).toLowerCase() === abbreviation) return true;
    }
  }
  return false;
}

/** The sentences of one line of (masked) plain text. */
function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let index = 0;
  while (index < text.length) {
    if (!SENTENCE_ENDS.has(text.charAt(index))) {
      index += 1;
      continue;
    }
    let end = index;
    while (SENTENCE_ENDS.has(text.charAt(end))) end += 1;
    const singleDot = end - index === 1 && text.charAt(index) === '.';
    let quoted = false;
    while (CLOSERS.has(text.charAt(end))) {
      quoted ||= QUOTES.has(text.charAt(end));
      end += 1;
    }
    const atEnd = end >= text.length || /\s/u.test(text.charAt(end));
    // „Wirklich senden?“ fragt der Dialog: a quoted question inside a sentence does not end it.
    GOES_ON.lastIndex = end;
    const inside = (quoted && GOES_ON.test(text)) || (singleDot && isAbbreviation(text, index));
    if (atEnd && !inside) {
      const sentence = text.slice(start, end).trim();
      if (sentence !== '') sentences.push(sentence);
      start = end;
    }
    index = end;
  }
  const rest = text.slice(start).trim();
  if (rest !== '') sentences.push(rest);
  return sentences;
}

/** The question sentences of a paragraph, as plain text. */
function questionSentences({ masked, slots }: PlainText): string[] {
  const found: string[] = [];
  for (const line of masked.split(HARD_BREAK)) {
    for (const sentence of splitSentences(line)) {
      if (!QUESTION_END.test(sentence)) continue;
      const text = restore(sentence, slots);
      if (/\p{L}/u.test(text)) found.push(text);
    }
  }
  return found;
}

// -- Blocks (§4.2) --

/** A heading, a list item (own text; nested items are units of their own), a table cell or a paragraph. */
interface Unit {
  kind: 'heading' | 'item' | 'cell' | 'paragraph';
  /** Heading level; list depth of an item (0 = top level); else 0. */
  level: number;
  /** Index of the enclosing item, else -1. */
  parent: number;
  /** Raw Markdown of the unit's own paragraphs (list markers removed), one line array each. */
  paragraphs: string[][];
  /** Plain text of a heading, else ''. */
  title: string;
  /** The nearest heading above (for a heading: the one it stands under); null = none. */
  section: string | null;
}

interface OpenItem {
  unit: number;
  /** Column where the item's content starts (continuation lines are indented at least so far). */
  content: number;
}

interface ListItemLine {
  indent: number;
  content: number;
  text: string;
  /** May start a list right after a paragraph (CommonMark: a bullet or "1.", not empty). */
  interrupts: boolean;
}

const BLANK_LINE = /^\s*$/;
const QUOTE_LINE = /^ {0,3}>/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const LIST_MARKER = /^([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const TASK_BOX = /^\[[ xX]\][ \t]+/;
const TABLE_DELIMITER =
  /^ {0,3}(?:\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)+\|?|\|[ \t]*:?-+:?[ \t]*\|?)[ \t]*$/;
const UNESCAPED_PIPE = /(?<!\\)\|/;
/** HTML blocks that may interrupt a paragraph (CommonMark types 1–6). */
const HTML_BLOCK_INTERRUPTING =
  /^ {0,3}(?:<(?:script|pre|style|textarea)(?:\s|>|$)|<!--|<\?|<![A-Za-z]|<!\[CDATA\[|<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$))/i;
/** Any other tag alone on its line (type 7, never inside a paragraph). */
const HTML_BLOCK_OTHER =
  /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/;

/** Columns of leading whitespace (tab stops of 4). */
function indentOf(line: string): number {
  let columns = 0;
  for (const char of line) {
    if (char === ' ') columns += 1;
    else if (char === '\t') columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

/** `line` without up to `columns` columns of leading whitespace. */
function dedent(line: string, columns: number): string {
  let removed = 0;
  let index = 0;
  while (index < line.length && removed < columns) {
    const char = line.charAt(index);
    if (char === ' ') removed += 1;
    else if (char === '\t') removed += 4 - (removed % 4);
    else break;
    index += 1;
  }
  return line.slice(index);
}

function listItemOf(line: string): ListItemLine | null {
  const indent = indentOf(line);
  const match = LIST_MARKER.exec(line.trimStart());
  const marker = match?.[1];
  if (marker === undefined) return null;
  const gap = match?.[2] ?? '';
  const text = match?.[3] ?? '';
  const width = text !== '' && gap.length <= 4 ? gap.length : 1;
  const interrupts = text.trim() !== '' && /^(?:[-*+]|1[.)])$/.test(marker);
  return { indent, content: indent + marker.length + width, text, interrupts };
}

function tableCells(row: string): string[] {
  let text = row.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1);
  return text.split(/(?<!\\)\|/).map((cell) => cell.replaceAll('\\|', '|').trim());
}

/** Does `line` start a block that ends a quote or a table (lazy lines continue them)? */
function startsBlock(line: string): boolean {
  return (
    atxHeadingOf(line) !== null ||
    openingFence(line) !== null ||
    THEMATIC_BREAK.test(line) ||
    (indentOf(line) <= 3 && listItemOf(line) !== null)
  );
}

/**
 * The units of a text in document order (§4.2): code blocks, quotes and HTML skipped, headings set
 * the section, each list item and each table cell a unit of its own, else paragraphs. Each block of
 * `splitMarkdownBlocks` is read on its own, as the transcript renders it.
 */
class UnitParser {
  private readonly units: Unit[] = [];
  private readonly headings: { level: number; text: string }[] = [];
  private items: OpenItem[] = [];
  private paragraph: string[] | null = null;
  private paragraphUnit: Unit | null = null;
  private fence: Fence | null = null;
  private fenceIndent = 0;
  private mode: 'text' | 'quote' | 'html' | 'table' | 'code' = 'text';
  private tableParent = -1;

  parse(markdown: string): Unit[] {
    // A complete text: its last line is final (the splitter keeps an unfinished last line of a
    // streaming text with the block before it).
    for (const block of splitMarkdownBlocks(markdown.endsWith('\n') ? markdown : `${markdown}\n`)) {
      this.items = [];
      this.paragraph = null;
      this.fence = null;
      this.mode = 'text';
      const lines = block.text.split('\n');
      for (let index = 0; index < lines.length; index++) {
        index += this.read(lines[index] ?? '', lines[index + 1]);
      }
    }
    return this.units;
  }

  private section(): string | null {
    const text = this.headings.at(-1)?.text ?? '';
    return text === '' ? null : text;
  }

  private addUnit(kind: Unit['kind'], level: number, parent: number): Unit {
    const unit: Unit = { kind, level, parent, paragraphs: [], title: '', section: this.section() };
    this.units.push(unit);
    return unit;
  }

  private startParagraph(unit: Unit, line: string): void {
    const paragraph = [line.trimStart()];
    unit.paragraphs.push(paragraph);
    this.paragraph = paragraph;
    this.paragraphUnit = unit;
  }

  private enterHeading(unit: Unit): void {
    while ((this.headings.at(-1)?.level ?? 0) >= unit.level) this.headings.pop();
    const plain = plainOf(unit.paragraphs[0] ?? []);
    unit.title = restore(plain.masked, plain.slots);
    unit.section = this.section();
    this.headings.push({ level: unit.level, text: unit.title });
  }

  /** Closes the open paragraph and every list item deeper than `owner` (index in the stack). */
  private interrupt(owner: number): void {
    this.paragraph = null;
    this.items.length = owner + 1;
  }

  /** Reads one line; returns how many following lines it consumed. */
  private read(line: string, next: string | undefined): number {
    if (this.fence !== null) {
      if (closesFence(dedent(line, this.fenceIndent), this.fence)) this.fence = null;
      return 0;
    }
    if (BLANK_LINE.test(line)) {
      this.paragraph = null;
      if (this.mode !== 'code') this.mode = 'text';
      return 0;
    }
    const indent = indentOf(line);
    if (this.mode === 'code' && indent >= 4) return 0;
    if (this.mode === 'html') return 0;
    if (this.mode === 'quote' && !startsBlock(line)) return 0;
    if (this.mode === 'table' && !startsBlock(line) && !QUOTE_LINE.test(line)) {
      this.addCells(line);
      return 0;
    }
    this.mode = 'text';
    return this.readBlockStart(line, indent, next) ?? this.readText(line, indent);
  }

  /**
   * Lines that open something (heading, fence, quote, HTML, rule, table): how many following lines
   * they consumed too; null = none of these.
   */
  private readBlockStart(line: string, indent: number, next: string | undefined): number | null {
    const owner = this.ownerOf(indent);
    const base = owner >= 0 ? (this.items[owner]?.content ?? 0) : 0;
    const rest = dedent(line, base);
    const heading = atxHeadingOf(line);
    if (heading !== null) {
      this.interrupt(-1);
      const unit = this.addUnit('heading', heading.level, -1);
      unit.paragraphs.push([heading.content]);
      this.enterHeading(unit);
      return 0;
    }
    const fence = openingFence(rest);
    if (fence !== null) {
      this.interrupt(owner);
      this.fence = fence;
      this.fenceIndent = base;
      return 0;
    }
    if (QUOTE_LINE.test(rest)) {
      this.interrupt(owner);
      this.mode = 'quote';
      return 0;
    }
    const html =
      HTML_BLOCK_INTERRUPTING.test(rest) || (this.paragraph === null && HTML_BLOCK_OTHER.test(rest));
    if (html) {
      this.interrupt(owner);
      this.mode = 'html';
      return 0;
    }
    if (this.paragraph !== null && this.items.length === 0 && SETEXT_UNDERLINE.test(line)) {
      // The open top-level paragraph is a setext heading.
      this.paragraph = null;
      const unit = this.paragraphUnit;
      if (unit !== null) {
        unit.kind = 'heading';
        unit.level = line.trimStart().startsWith('=') ? 1 : 2;
        this.enterHeading(unit);
      }
      return 0;
    }
    if (THEMATIC_BREAK.test(rest)) {
      this.interrupt(owner);
      return 0;
    }
    const table =
      next !== undefined &&
      indent - base <= 3 &&
      UNESCAPED_PIPE.test(rest) &&
      TABLE_DELIMITER.test(dedent(next, base));
    if (table) {
      this.interrupt(owner);
      this.mode = 'table';
      this.tableParent = owner >= 0 ? (this.items[owner]?.unit ?? -1) : -1;
      this.addCells(rest);
      return 1;
    }
    return null;
  }

  /** List items and running text. */
  private readText(line: string, indent: number): number {
    const item = listItemOf(line);
    const startsItem =
      item !== null &&
      (this.items.length > 0 || (item.indent <= 3 && (this.paragraph === null || item.interrupts)));
    if (item !== null && startsItem) {
      this.addItem(item);
      return 0;
    }
    if (this.paragraph !== null) {
      // Continuation (also lazy, less indented) of the open paragraph.
      this.paragraph.push(line.trimStart());
      return 0;
    }
    const owner = this.ownerOf(indent);
    const ownerUnit = owner >= 0 ? this.items[owner]?.unit : undefined;
    this.interrupt(owner);
    const unit = ownerUnit === undefined ? undefined : this.units[ownerUnit];
    if (unit !== undefined) this.startParagraph(unit, line);
    else if (indent >= 4) this.mode = 'code';
    else this.startParagraph(this.addUnit('paragraph', 0, -1), line);
    return 0;
  }

  /** The deepest open item a line with `indent` belongs to (index in the stack), else -1. */
  private ownerOf(indent: number): number {
    for (let k = this.items.length - 1; k >= 0; k--) {
      if ((this.items[k]?.content ?? Number.POSITIVE_INFINITY) <= indent) return k;
    }
    return -1;
  }

  private addItem(item: ListItemLine): void {
    while ((this.items.at(-1)?.content ?? 0) > item.indent) this.items.pop();
    const parent = this.items.at(-1)?.unit ?? -1;
    const unit = this.addUnit('item', this.items.length, parent);
    this.items.push({ unit: this.units.length - 1, content: item.content });
    this.paragraph = null;
    const content = item.text.replace(TASK_BOX, '');
    if (content.trim() === '') return;
    const fence = openingFence(content);
    if (fence !== null) {
      this.fence = fence;
      this.fenceIndent = item.content;
    } else if (QUOTE_LINE.test(content)) {
      this.mode = 'quote';
    } else {
      this.startParagraph(unit, content);
    }
  }

  private addCells(row: string): void {
    for (const cell of tableCells(row)) {
      if (cell !== '') this.addUnit('cell', 0, this.tableParent).paragraphs.push([cell]);
    }
  }
}

// -- Section rule (§4.6) and result (§4.7) --

interface QuestionSection {
  level: number;
  items: number[];
  paragraphs: number[];
}

/**
 * A top-level paragraph of one line that only names a question section ("Offen für dich",
 * "**Open questions:**") and stands right before a list – Claude often writes such labels instead of
 * a Markdown heading (WP-159 live check).
 */
function isSectionLabel(units: readonly Unit[], firstTexts: readonly string[], index: number): boolean {
  const unit = units[index];
  const next = units[index + 1];
  if (unit?.kind !== 'paragraph' || unit.parent !== -1 || unit.paragraphs.length !== 1) return false;
  if (unit.paragraphs[0]?.length !== 1 || next?.kind !== 'item' || next.level !== 0) return false;
  return QUESTION_SECTION_NAMES.has(normalizeSectionName(firstTexts[index] ?? ''));
}

/**
 * Units that count as a whole under a question heading: the section's top-level list items (else
 * its paragraphs) up to the next heading of the same or a higher level – unless they (or items
 * nested in them) hold question sentences, which count instead; `NONE_ENTRY` never counts. A
 * section label line (`isSectionLabel`) opens a section for the list right after it only.
 */
function sectionEntries(
  units: readonly Unit[],
  firstTexts: readonly string[],
  hasQuestions: (index: number) => boolean,
): Set<number> {
  const sections: QuestionSection[] = [];
  let open: QuestionSection | null = null;
  /** The section of a label line: its list's top-level items, until anything but an item. */
  let label: QuestionSection | null = null;
  for (const [index, unit] of units.entries()) {
    if (label !== null) {
      if (unit.kind === 'item') {
        if (unit.level === 0) label.items.push(index);
        continue;
      }
      label = null;
    }
    if (open === null && isSectionLabel(units, firstTexts, index)) {
      label = { level: 0, items: [], paragraphs: [] };
      sections.push(label);
      continue;
    }
    if (unit.kind === 'heading') {
      if (QUESTION_SECTION_NAMES.has(normalizeSectionName(unit.title))) {
        // A matching heading starts its own section (also one nested in another).
        open = { level: unit.level, items: [], paragraphs: [] };
        sections.push(open);
      } else if (open !== null && unit.level <= open.level) {
        open = null;
      }
      continue;
    }
    if (open === null) continue;
    if (unit.kind === 'item' && unit.level === 0) open.items.push(index);
    else if (unit.kind === 'paragraph') open.paragraphs.push(index);
  }
  const entries = new Set<number>();
  for (const section of sections) {
    for (const index of section.items.length > 0 ? section.items : section.paragraphs) {
      const text = firstTexts[index] ?? '';
      if (text !== '' && !NONE_ENTRY.test(text) && !hasQuestions(index)) entries.add(index);
    }
  }
  return entries;
}

/**
 * The questions in the text of one `assistant_text` item, in text order (§4.2–§4.7): every sentence
 * ending in "?" (also in headings, list items and table cells; not in code, quotes, HTML, inline
 * code, addresses or quotation marks) and every entry under a question heading (§4.6). Returns at
 * most `LIMITS.textQuestionsMax + 1` entries – one more than a window keeps, so
 * `mergeDetectedTextQuestions` can tell that the item had more.
 */
export function detectTextQuestions(text: string): DetectedTextQuestion[] {
  const units = new UnitParser().parse(text);
  const plains = units.map((unit) => unit.paragraphs.map(plainOf));
  const texts = plains.map((own) => own.map((plain) => restore(plain.masked, plain.slots)));
  const sentences = plains.map((own) => own.flatMap(questionSentences));
  const children: number[][] = units.map(() => []);
  for (const [index, unit] of units.entries()) if (unit.parent >= 0) children[unit.parent]?.push(index);
  const hasQuestions = (index: number): boolean =>
    (sentences[index]?.length ?? 0) > 0 || (children[index] ?? []).some(hasQuestions);
  const withNested = (index: number): string[] => [
    ...(texts[index] ?? []),
    ...(children[index] ?? []).flatMap(withNested),
  ];
  const entries = sectionEntries(
    units,
    texts.map((own) => own[0] ?? ''),
    hasQuestions,
  );

  const questions: DetectedTextQuestion[] = [];
  const add = (kind: DetectedTextQuestion['kind'], question: string, context: string, unit: Unit) => {
    questions.push({
      ordinal: questions.length + 1,
      text: clipText(question, LIMITS.textQuestionChars),
      context: clipText(context, LIMITS.textQuestionContextChars),
      section: unit.section === null ? null : clipText(unit.section, LIMITS.textQuestionSectionChars),
      kind,
    });
  };
  for (const [index, unit] of units.entries()) {
    if (questions.length > LIMITS.textQuestionsMax) break;
    if (entries.has(index)) {
      // The whole entry: its first paragraph, with nested items as context (the options).
      add('section', texts[index]?.[0] ?? '', withNested(index).join(' '), unit);
      continue;
    }
    const context = (texts[index] ?? []).join(' ');
    for (const question of sentences[index] ?? []) add('sentence', question, context, unit);
  }
  return questions.slice(0, LIMITS.textQuestionsMax + 1);
}

// -- Window (§4.1) --

/**
 * What `textQuestionWindow` reads of a transcript item – structural, so `TranscriptItem` (and its
 * `assistant_text`/`user_message` members) fit without importing `./model` (which imports this
 * module).
 */
export interface TextQuestionWindowItem {
  readonly id: string;
  readonly kind: string;
  readonly order: number;
  readonly parentToolUseId: string | null;
  /** `assistant_text`: '<synthetic>' for local commands. */
  readonly model?: string | null;
  readonly streaming?: boolean;
  readonly aborted?: boolean;
  readonly localCommand?: { readonly command: string; readonly args: string } | null;
  /** `user_message`: 'other' = not typed by the user. */
  readonly origin?: 'human' | 'other';
}

export interface TextQuestionWindow {
  /** `order` of the user's last own delivered message; -1 = none (every item counts). */
  afterOrder: number;
  /** The counted `assistant_text` items after it, by `order`. */
  itemIds: string[];
}

/**
 * Is the item a text the detection reads (apart from its place in the window)? An `assistant_text`
 * of the main conversation, finished and complete, not the output of a local command. Subagents
 * (`parentToolUseId`), side questions and plans are no such items.
 */
export function countsForTextQuestions(item: TextQuestionWindowItem): boolean {
  return (
    item.kind === 'assistant_text' &&
    item.parentToolUseId === null &&
    (item.localCommand ?? null) === null &&
    item.model !== '<synthetic>' &&
    item.streaming === false &&
    item.aborted !== true
  );
}

/**
 * Does the item start a new window? A delivered `user_message` the user wrote (`origin: 'human'`,
 * also via Remote Control) in the main conversation – not one of Parallax' own prompts (continue,
 * implement, fresh context: `isGenerated`), not a message from elsewhere (`origin: 'other'`).
 */
export function endsTextQuestionWindow<T extends TextQuestionWindowItem>(
  item: T,
  isGenerated: (item: T) => boolean,
): boolean {
  return (
    item.kind === 'user_message' &&
    item.parentToolUseId === null &&
    (item.origin ?? 'human') === 'human' &&
    !isGenerated(item)
  );
}

/** The items of the current conversation whose questions count (§4.1). */
export function textQuestionWindow<T extends TextQuestionWindowItem>(
  items: readonly T[],
  isGenerated: (item: T) => boolean,
): TextQuestionWindow {
  let afterOrder = -1;
  for (const item of items) {
    if (item.order > afterOrder && endsTextQuestionWindow(item, isGenerated)) afterOrder = item.order;
  }
  const counted = items.filter((item) => item.order > afterOrder && countsForTextQuestions(item));
  counted.sort((a, b) => a.order - b.order);
  return { afterOrder, itemIds: counted.map((item) => item.id) };
}

// -- Window list (§4.8, §4.9) --

export interface MergedTextQuestion extends DetectedTextQuestion {
  /** `textQuestionIdOf(itemId, ordinal)`. */
  id: TextQuestionId;
  /** The item of the first occurrence. */
  itemId: string;
  /** Further items with the same question (≤ `LIMITS.textQuestionAlsoInMax`, without `itemId`). */
  alsoIn: string[];
}

export interface MergedTextQuestions {
  /** In window order, at most `LIMITS.textQuestionsMax`. */
  questions: MergedTextQuestion[];
  /** More questions were found than the window keeps (the card says "more not detected"). */
  truncated: boolean;
}

/** Duplicates (§4.8): the same normalized text under the same heading. */
function duplicateKey(question: DetectedTextQuestion): string {
  const section = question.section === null ? '\u0001' : normalizeTextQuestion(question.section);
  return `${normalizeTextQuestion(question.text)}\u0000${section}`;
}

/**
 * The questions of a window from the detections of its items (`perItem` in window order): a
 * duplicate is one entry at its first occurrence with the other items in `alsoIn`; at most
 * `LIMITS.textQuestionsMax` entries (§4.9).
 */
export function mergeDetectedTextQuestions(
  perItem: readonly { readonly itemId: string; readonly questions: readonly DetectedTextQuestion[] }[],
): MergedTextQuestions {
  const questions: MergedTextQuestion[] = [];
  const byKey = new Map<string, MergedTextQuestion>();
  let truncated = false;
  for (const { itemId, questions: found } of perItem) {
    // `detectTextQuestions` returns one more than a window keeps when the item had more.
    if (found.length > LIMITS.textQuestionsMax) truncated = true;
    for (const question of found) {
      const key = duplicateKey(question);
      const first = byKey.get(key);
      if (first !== undefined) {
        const known = first.itemId === itemId || first.alsoIn.includes(itemId);
        if (!known && first.alsoIn.length < LIMITS.textQuestionAlsoInMax) first.alsoIn.push(itemId);
        continue;
      }
      if (questions.length >= LIMITS.textQuestionsMax) {
        truncated = true;
        continue;
      }
      const entry: MergedTextQuestion = {
        ...question,
        id: textQuestionIdOf(itemId, question.ordinal),
        itemId,
        alsoIn: [],
      };
      questions.push(entry);
      byKey.set(key, entry);
    }
  }
  return { questions, truncated };
}
