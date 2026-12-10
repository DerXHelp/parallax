/**
 * Pure Markdown helpers shared by server and web (WP-159 §5.1, moved from `web/lib`): plain text of
 * inline Markdown, the block splitter of the transcript renderer, code fences, ATX headings and the
 * section names of the plan checkpoints. The web modules `plain-text`, `markdown-blocks`,
 * `plan-blocks` and `plan-checkpoints` re-export them, so the transcript, the plan tab and the
 * detection of questions in text (`./text-questions`) all see the same blocks. No imports.
 */

// ---- Plain text (from web/lib/plain-text.ts, WP-93) ----
// Plain text from Markdown snippets (plan titles, summaries, WP-93 feedback names) – for showing a
// name, never for rendering. Emphasis only counts as emphasis where Markdown would read it so: an
// underscore inside a word (`config_file`) or a lone `*` stays.

/** Inline Markdown reduced to its text: links and images to their text, code ticks, emphasis. */
export function plainInline(text: string): string {
  // Code spans keep their text verbatim (`__file__` stays `__file__`): masked while emphasis is
  // removed, restored afterwards (WP-140 live check).
  const codes: string[] = [];
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(`+)([^`]+?)\1/g, (_match, _ticks: string, code: string) => {
      codes.push(code);
      return `${String(codes.length - 1)}`;
    })
    .replace(/(?<![\w*])(\*\*|\*)(?=\S)(.+?)(?<=\S)\1(?![\w*])/g, '$2')
    .replace(/(?<!\w)(__|_)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '$1')
    .replace(/(\d+)/g, (_match, index: string) => codes[Number(index)] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `text` cut to `max` characters, ending in "…" when cut. */
export function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

// ---- Blocks (from web/lib/markdown-blocks.ts) ----
// Splits Markdown into top-level blocks for memoized rendering (B "fertige Blöcke werden gecacht,
// nur das Ende wird neu geparst", C.14): while a text streams, only its last block changes, so
// every earlier block keeps its props and is not parsed again.
//
// Rules (stable under appending: a split or join only ever changes the LAST block):
// - a blank line outside a code fence ends a block,
// - except when the next line continues it: indented lines (list continuation, nested content)
//   and a list item after a list (loose lists stay one list),
// - fenced code (``` or ~~~, CommonMark lengths) is never split; an unclosed fence at the end marks
//   the block `openFence` (still streaming – no syntax highlighting yet).
// Known limits: reference-style links/footnotes defined in another block stay unresolved.
// Shared by the transcript's renderer, the plan tab's annotations (WP-93: `startLine`) and the
// detection of questions in text (WP-159).

export interface MarkdownBlock {
  text: string;
  /** The block ends inside an unclosed code fence. */
  openFence: boolean;
  /** Index (0-based) of the block's first line in the (CRLF-normalized) text. */
  startLine: number;
}

export interface Fence {
  char: '`' | '~';
  length: number;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const BLANK = /^\s*$/;

/** The code fence a line opens (``` or ~~~, CommonMark lengths), else null. */
export function openingFence(line: string): Fence | null {
  const match = FENCE_OPEN.exec(line);
  const marker = match?.[1];
  if (marker === undefined) return null;
  const char = marker.startsWith('~') ? '~' : '`';
  // A backtick fence's info string must not contain backticks (CommonMark).
  if (char === '`' && (match?.[2] ?? '').includes('`')) return null;
  return { char, length: marker.length };
}

/** Does `line` close `fence`? */
export function closesFence(line: string, fence: Fence): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fence.length || line.length - line.trimStart().length > 3) return false;
  for (const ch of trimmed) if (ch !== fence.char) return false;
  return true;
}

export function splitMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let current: string[] = [];
  let start = 0;
  let fence: Fence | null = null;
  let blankPending = 0;

  const push = () => {
    if (current.length > 0) blocks.push({ text: current.join('\n'), openFence: false, startLine: start });
    current = [];
  };

  const lastIndex = lines.length - 1;
  for (const [index, line] of lines.entries()) {
    if (fence !== null) {
      current.push(line);
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    if (BLANK.test(line)) {
      if (current.length > 0) blankPending++;
      continue;
    }
    if (blankPending > 0) {
      // A still incomplete last line (streaming) stays with the current block until it is
      // complete: "2" may still become "2. item" – deciding now would change an earlier block.
      const incomplete = index === lastIndex;
      const continues =
        incomplete || /^\s/.test(line) || (LIST_ITEM.test(current[0] ?? '') && LIST_ITEM.test(line));
      if (continues) for (let i = 0; i < blankPending; i++) current.push('');
      else push();
      blankPending = 0;
    }
    if (current.length === 0) start = index;
    current.push(line);
    fence = openingFence(line);
  }
  if (current.length > 0) {
    blocks.push({ text: current.join('\n'), openFence: fence !== null, startLine: start });
  }
  return blocks;
}

// ---- Headings (from web/lib/plan-blocks.ts) ----

const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;

/** Level and raw inline Markdown of an ATX heading line (closing `#`s removed), else null. */
export function atxHeadingOf(line: string): { level: number; content: string } | null {
  const match = HEADING.exec(line);
  const marks = match?.[1];
  if (marks === undefined) return null;
  return { level: marks.length, content: match?.[2] ?? '' };
}

/** Level and text of an ATX heading line, else null. */
export function headingOf(line: string): { level: number; text: string } | null {
  const heading = atxHeadingOf(line);
  return heading === null ? null : { level: heading.level, text: plainInline(heading.content) };
}

// ---- Section names (from web/lib/plan-checkpoints.ts, WP-140 §3) ----

export const CHECKPOINT_GROUPS = ['decisions', 'questions', 'risks'] as const;
export type CheckpointGroup = (typeof CHECKPOINT_GROUPS)[number];

/**
 * Section names per checkpoint group, normalized (lowercase, "und"/"&"/"/"/"+" as "and", no
 * numbering, emoji or punctuation around them; see `normalizeSectionName`). Matched exactly –
 * "Entscheidungen" counts, "Getroffene Entscheidungen" (decisions already made) does not.
 */
export const CHECKPOINT_SECTION_NAMES: Readonly<Record<CheckpointGroup, readonly string[]>> = {
  decisions: [
    'zu entscheiden',
    'entscheidungen',
    'offene entscheidungen',
    'decisions',
    'open decisions',
    'to decide',
    'decisions to make',
  ],
  questions: [
    'offene fragen',
    'fragen',
    'annahmen and offene fragen',
    'offene fragen and annahmen',
    'annahmen and fragen',
    'fragen and annahmen',
    'fragen an dich',
    'offene fragen an dich',
    'open questions',
    'questions',
    'assumptions and open questions',
    'open questions and assumptions',
    'assumptions and questions',
    'questions and assumptions',
    'questions for you',
    'open questions for you',
  ],
  risks: [
    'risiken',
    'risiken and nebenwirkungen',
    'risiken and gegenmaßnahmen',
    'risks',
    'risks and side effects',
    'risks and mitigations',
  ],
};

/** "III. ", "a) ", "B: " before the name (after digits and symbols are gone; roman up to 39). */
const LETTER_NUMBERING = /^(?:(?=[ivx])x{0,3}(?:ix|iv|v?i{0,3})|[a-z])[.):]\s+/u;
/**
 * A remark in brackets after the name: "Offene Fragen (bitte beantworten)" – also with punctuation
 * after it ("(bitte beantworten):", WP-140 review).
 */
const TRAILING_REMARK = /\s*[([][^()[\]]*[)\]][^\p{L}\p{N}]*$/u;

/** The heading text as matched against the section names. */
export function normalizeSectionName(heading: string): string {
  let text = heading.normalize('NFKC').toLowerCase().replace(TRAILING_REMARK, '');
  text = text.replace(/^[^\p{L}]+/u, '').replace(LETTER_NUMBERING, '');
  return text
    .replace(/[&+/]/gu, ' and ')
    .replace(/(?<!\p{L})und(?!\p{L})/gu, ' and ')
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim();
}

/** "Keine.", "None so far", "Keine offenen Fragen." – an entry of a section that has nothing in it. */
export const NONE_ENTRY =
  /^(?:keine|none|no|nichts|nothing|n\/a|entfällt|[-–—])(?:\s+(?:offenen?|open|weiteren?|further|bekannten?|known|besonderen?|particular))?(?:\s+(?:fragen|questions|entscheidungen|decisions|risiken|risks))?(?:\s+(?:bisher|so far|derzeit|aktuell|at the moment|at this time|for now))?[\s.!]*$/iu;
