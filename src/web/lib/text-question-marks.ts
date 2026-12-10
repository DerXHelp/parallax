import type { ExtraProps } from 'react-markdown';
import type { TextQuestion, TextQuestionSource } from '@shared/text-questions';

/**
 * WP-159 (ADR-312, docs/wp/WP-159.md §3.4, §5.4): marks of "questions in text" in the rendered
 * Markdown of an `assistant_text` item – a rehype plugin, run per Markdown block of the transcript.
 *
 * The detection (`@shared/text-questions`) gives each question as plain text with normalized
 * whitespace (`TextQuestion.text`). The plugin reads the text nodes of each run of inline content
 * (a paragraph, list item, heading or table cell; code blocks and quotes are skipped, as the
 * detection skips them) as one plain text with the same whitespace rule, finds the questions of the
 * item in it and wraps each hit in `<mark data-text-question-id>` – across emphasis, links and inline
 * code (an element the hit covers completely goes into the mark as a whole). Right after the hit
 * comes `<button data-text-question-id data-number>` without text of its own: the renderer shows the
 * number with `::after { content: attr(data-number) }`, so it is neither in `textContent` nor in
 * copied text nor in `Range.toString()` (text anchors of passages stay as they were). A question that
 * is not found gets no mark (the card at the composer stays the reliable list, §8).
 *
 * Text cut by the detection (over `LIMITS.textQuestionChars`, ending in "…") is found by its start
 * and marked to the next "?". A passage the user marked (`source: 'passage'`) is found by its quote,
 * the place whose surroundings match best. Pure: no React, no store.
 */

type HastElement = NonNullable<ExtraProps['node']>;
type HastContent = HastElement['children'][number];
type HastText = Extract<HastContent, { type: 'text' }>;
interface HastParent {
  children: HastContent[];
}

/** What the transcript marks of one entry in one item (`textQuestionMarksByItem`). */
export interface TextQuestionMark {
  id: string;
  number: number;
  source: TextQuestionSource;
  /** Plain text to find: the question, or the quote of a passage. */
  text: string;
  /** Text right before and after a passage's quote (picks the right place); '' for questions. */
  prefix: string;
  suffix: string;
  /** Has an answer, or the answer is on its way in a queued prompt: shown with a check. */
  answered: boolean;
}

/** What the renderer reads back from a `mark`/`button` element of this plugin. */
export interface TextQuestionMarkInfo {
  id: string;
  number: number;
  source: TextQuestionSource;
  answered: boolean;
}

const EMPTY_MARKS: readonly TextQuestionMark[] = Object.freeze([]);

function markOf(question: TextQuestion): TextQuestionMark {
  return {
    id: question.id,
    number: question.number,
    source: question.source,
    text: question.source === 'passage' && question.quote !== null ? question.quote.quote : question.text,
    prefix: question.quote?.prefix ?? '',
    suffix: question.quote?.suffix ?? '',
    answered: question.answer.trim() !== '' || question.pendingPrompt !== null,
  };
}

/**
 * The marks of every item: each entry that is not dismissed, in the item it stands in and in the
 * items that repeat it (`alsoIn`), by number.
 */
export function textQuestionMarksByItem(
  questions: readonly TextQuestion[],
): ReadonlyMap<string, readonly TextQuestionMark[]> {
  const byItem = new Map<string, TextQuestionMark[]>();
  for (const question of questions) {
    if (question.dismissed) continue;
    const mark = markOf(question);
    for (const itemId of new Set([question.itemId, ...question.alsoIn])) {
      const list = byItem.get(itemId) ?? [];
      list.push(mark);
      byItem.set(itemId, list);
    }
  }
  for (const list of byItem.values()) list.sort((a, b) => a.number - b.number);
  return byItem;
}

/** The marks of one item ([] = none). */
export function textQuestionMarksOf(
  questions: readonly TextQuestion[],
  itemId: string,
): readonly TextQuestionMark[] {
  return textQuestionMarksByItem(questions).get(itemId) ?? EMPTY_MARKS;
}

/** Do both lists draw the same marks (a changed answer text alone changes nothing)? */
export function sameTextQuestionMarks(
  a: readonly TextQuestionMark[],
  b: readonly TextQuestionMark[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((mark, index) => {
    const other = b[index];
    if (other === undefined) return false;
    return (
      mark.id === other.id &&
      mark.number === other.number &&
      mark.source === other.source &&
      mark.text === other.text &&
      mark.prefix === other.prefix &&
      mark.suffix === other.suffix &&
      mark.answered === other.answered
    );
  });
}

// ---- Runs of inline content ----

/** Block elements: each starts runs of its own (their inline content is one run). */
const BLOCK = new Set([
  'p',
  'li',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'div',
  'section',
  'hr',
  'dl',
  'dt',
  'dd',
  'details',
  'summary',
  'figure',
  'figcaption',
  'caption',
]);
/** Never searched: code blocks and quotes (the detection skips them), raw content. */
const SKIPPED = new Set(['pre', 'blockquote', 'script', 'style', 'textarea', 'svg', 'math']);

interface Segment {
  /** A text node, or an element taken as a whole (an image by its alt text, a line break). */
  node: HastText | HastElement;
  /** Where the node stands. */
  parent: HastParent;
  text: string;
  /** Offset in the run's raw text. */
  start: number;
}

interface Run {
  /** The block element (or the tree) whose inline content this is. */
  root: HastParent;
  segments: Segment[];
}

function collectRuns(tree: HastParent): Run[] {
  const runs: Run[] = [];
  const walk = (root: HastParent): void => {
    let run: Run = { root, segments: [] };
    const flush = (): void => {
      if (run.segments.length > 0) runs.push(run);
      run = { root, segments: [] };
    };
    const add = (node: HastText | HastElement, parent: HastParent, text: string): void => {
      run.segments.push({ node, parent, text, start: 0 });
    };
    const visit = (child: HastContent, parent: HastParent): void => {
      if (child.type === 'text') {
        add(child, parent, child.value);
        return;
      }
      if (child.type !== 'element') return;
      const tag = child.tagName;
      if (SKIPPED.has(tag)) {
        flush();
      } else if (BLOCK.has(tag)) {
        flush();
        walk(child);
      } else if (tag === 'br') {
        add(child, parent, ' ');
      } else if (tag === 'img') {
        // The detection reads an image as its alt text (`plainInline`).
        const alt = child.properties.alt;
        add(child, parent, typeof alt === 'string' ? alt : '');
      } else if (tag !== 'input' && tag !== 'button') {
        for (const inner of child.children) visit(inner, child);
      }
    };
    for (const child of root.children) visit(child, root);
    flush();
  };
  walk(tree);
  for (const run of runs) {
    let offset = 0;
    for (const segment of run.segments) {
      segment.start = offset;
      offset += segment.text.length;
    }
  }
  return runs;
}

// ---- Plain text and search ----

const WHITESPACE = /\s/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** Shortest text that may also be found inside a word. */
const MIN_INNER_MATCH = 12;
/** Closing brackets after a "?" still belong to the question (like the detection's sentences). */
const CLOSING = new Set([')', ']']);

/** The run's text with whitespace normalized (one space, trimmed) and each char's raw offset. */
interface PlainRun {
  text: string;
  raw: number[];
}

function plainOf(run: Run): PlainRun {
  let text = '';
  const raw: number[] = [];
  for (const segment of run.segments) {
    for (let i = 0; i < segment.text.length; i++) {
      const char = segment.text.charAt(i);
      if (WHITESPACE.test(char)) {
        if (text === '' || text.endsWith(' ')) continue;
        text += ' ';
      } else {
        text += char;
      }
      raw.push(segment.start + i);
    }
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    raw.pop();
  }
  return { text, raw };
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** Starts of every occurrence of `needle` in `text`. */
function occurrences(text: string, needle: string): number[] {
  const found: number[] = [];
  if (needle === '') return found;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) found.push(at);
  return found;
}

/** Not inside a word on that side (a short question like "Ja?" is no part of "Naja?"). */
function boundaryBefore(text: string, at: number): boolean {
  return at === 0 || !LETTER_OR_DIGIT.test(text.charAt(at - 1));
}

function boundaryAfter(text: string, end: number): boolean {
  return end >= text.length || !LETTER_OR_DIGIT.test(text.charAt(end));
}

interface Hit {
  start: number;
  end: number;
  mark: TextQuestionMark;
}

function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function commonPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

/** End of a question cut by the detection: after the next "?" (and closing brackets), else the run's end. */
function questionEnd(text: string, from: number): number {
  const mark = text.indexOf('?', from);
  if (mark < 0) return text.length;
  let end = mark + 1;
  while (CLOSING.has(text.charAt(end))) end += 1;
  return end;
}

/** Where a mark stands in a run's plain text (questions: every place; passages: the best one). */
function hitsOf(text: string, mark: TextQuestionMark): Hit[] {
  const needle = normalizeWhitespace(mark.text);
  if (needle === '') return [];
  if (mark.source === 'passage') {
    const prefix = normalizeWhitespace(mark.prefix);
    const suffix = normalizeWhitespace(mark.suffix);
    let best: Hit | null = null;
    let bestScore = -1;
    for (const at of occurrences(text, needle)) {
      const end = at + needle.length;
      const before = text.slice(Math.max(0, at - prefix.length - 1), at).trimEnd();
      const after = text.slice(end, end + suffix.length + 1).trimStart();
      const score = commonSuffix(before, prefix) + commonPrefix(after, suffix);
      if (score > bestScore) {
        best = { start: at, end, mark };
        bestScore = score;
      }
    }
    return best === null ? [] : [best];
  }
  const exact = occurrences(text, needle).map((at) => ({ start: at, end: at + needle.length, mark }));
  const whole = exact.filter((hit) => boundaryBefore(text, hit.start) && boundaryAfter(text, hit.end));
  if (whole.length > 0) return whole;
  // Inside a word only for a longer text (raw `<br>` is dropped by the renderer: "a<br>Soll ich?"
  // reads "aSoll ich?"); a short one would find a word of another block ("Ja?" in "Naja?").
  if (exact.length > 0 && needle.length >= MIN_INNER_MATCH) return exact;
  if (!needle.endsWith('…')) return [];
  // Cut by the detection: found by its start, marked to the end of the question.
  const start = needle.slice(0, -1).trimEnd();
  if (start === '') return [];
  return occurrences(text, start)
    .filter((at) => boundaryBefore(text, at))
    .map((at) => ({ start: at, end: questionEnd(text, at + start.length), mark }));
}

/** Non-overlapping hits of all marks; longer texts claim their places first. */
function claimHits(text: string, marks: readonly TextQuestionMark[]): Hit[] {
  const ordered = [...marks].sort((a, b) => b.text.length - a.text.length || a.number - b.number);
  const claimed: Hit[] = [];
  for (const mark of ordered) {
    for (const hit of hitsOf(text, mark)) {
      if (claimed.some((other) => hit.start < other.end && other.start < hit.end)) continue;
      claimed.push(hit);
    }
  }
  return claimed.sort((a, b) => a.start - b.start);
}

// ---- Wrapping ----

/** Splits the text segment around raw offset `offset`, so a segment starts there. */
function splitAt(run: Run, offset: number): void {
  for (const [index, segment] of run.segments.entries()) {
    const end = segment.start + segment.text.length;
    if (offset <= segment.start || offset >= end) continue;
    // Elements taken as a whole are never split (the hit then covers all of them).
    if (segment.node.type !== 'text') return;
    const siblings = segment.parent.children;
    const at = siblings.indexOf(segment.node);
    if (at < 0) return;
    const cut = offset - segment.start;
    const left: HastText = { type: 'text', value: segment.text.slice(0, cut) };
    const right: HastText = { type: 'text', value: segment.text.slice(cut) };
    siblings.splice(at, 1, left, right);
    run.segments.splice(
      index,
      1,
      { node: left, parent: segment.parent, text: left.value, start: segment.start },
      { node: right, parent: segment.parent, text: right.value, start: offset },
    );
    return;
  }
}

type Coverage = 'full' | 'partial' | 'none' | 'empty';

/** How much of a node lies in the hit (`covered`: its text segments); `empty` = no text at all. */
function coverageOf(node: HastContent, covered: ReadonlySet<HastContent>): Coverage {
  if (covered.has(node)) return 'full';
  if (node.type === 'text') return node.value === '' ? 'empty' : 'none';
  if (node.type !== 'element') return 'empty';
  let inside = false;
  let outside = false;
  for (const child of node.children) {
    const coverage = coverageOf(child, covered);
    if (coverage === 'full' || coverage === 'partial') inside = true;
    if (coverage === 'none' || coverage === 'partial') outside = true;
  }
  if (inside) return outside ? 'partial' : 'full';
  return outside ? 'none' : 'empty';
}

/** `mark` around a hit, `button` with the number after it – both carry the entry. */
function entryElement(tagName: 'mark' | 'button', mark: TextQuestionMark): HastElement {
  return {
    type: 'element',
    tagName,
    properties: {
      dataTextQuestionId: mark.id,
      dataNumber: mark.number,
      dataTextQuestionSource: mark.source,
      ...(mark.answered ? { dataAnswered: true } : {}),
    },
    children: [],
  };
}

interface Placed {
  parent: HastParent;
  element: HastElement;
}

/**
 * Wraps the covered children of `parent` in marks: consecutive fully covered children form one
 * mark, partly covered elements are wrapped inside. Returns the last mark in document order.
 */
function wrap(parent: HastParent, covered: ReadonlySet<HastContent>, mark: TextQuestionMark): Placed | null {
  const children: HastContent[] = [];
  let group: HastElement | null = null;
  let last: Placed | null = null;
  for (const child of parent.children) {
    const coverage = coverageOf(child, covered);
    if (coverage === 'full') {
      if (group === null) {
        group = entryElement('mark', mark);
        children.push(group);
        last = { parent, element: group };
      }
      group.children.push(child);
      continue;
    }
    group = null;
    if (coverage === 'partial' && child.type === 'element') last = wrap(child, covered, mark) ?? last;
    children.push(child);
  }
  parent.children = children;
  return last;
}

function markRun(run: Run, marks: readonly TextQuestionMark[]): void {
  const plain = plainOf(run);
  if (plain.text === '') return;
  const hits = claimHits(plain.text, marks).map((hit) => ({
    mark: hit.mark,
    start: plain.raw[hit.start] ?? 0,
    end: (plain.raw[hit.end - 1] ?? 0) + 1,
  }));
  if (hits.length === 0) return;
  // Every split first: wrapping moves the text nodes, a later split must still find them.
  for (const hit of hits) {
    splitAt(run, hit.start);
    splitAt(run, hit.end);
  }
  for (const hit of hits) {
    const covered = new Set<HastContent>();
    for (const segment of run.segments) {
      const end = segment.start + segment.text.length;
      const inside =
        segment.node.type === 'text'
          ? segment.start >= hit.start && end <= hit.end && segment.text !== ''
          : segment.start < hit.end && end > hit.start;
      if (inside) covered.add(segment.node);
    }
    if (covered.size === 0) continue;
    const last = wrap(run.root, covered, hit.mark);
    if (last === null) continue;
    const at = last.parent.children.indexOf(last.element);
    last.parent.children.splice(at + 1, 0, entryElement('button', hit.mark));
  }
}

/**
 * The rehype plugin (`rehypePlugins={[[rehypeTextQuestionMarks, marks]]}`): marks the given entries
 * of the item in one Markdown block. Raw HTML is dropped before (`skipHtml`), so a `mark` or `button`
 * in the tree always comes from here.
 */
export function rehypeTextQuestionMarks(marks: readonly TextQuestionMark[] = EMPTY_MARKS) {
  return (tree: HastParent): void => {
    if (marks.length === 0) return;
    for (const run of collectRuns(tree)) markRun(run, marks);
  };
}

const SOURCES: ReadonlySet<string> = new Set<TextQuestionSource>(['detected', 'passage']);

function isSource(value: unknown): value is TextQuestionSource {
  return typeof value === 'string' && SOURCES.has(value);
}

/** The entry a `mark`/`button` of this plugin stands for, else null (any other element). */
export function textQuestionMarkOf(node: HastElement | undefined): TextQuestionMarkInfo | null {
  const properties = node?.properties;
  if (properties === undefined) return null;
  const id = properties.dataTextQuestionId;
  const number = properties.dataNumber;
  const source = properties.dataTextQuestionSource;
  if (typeof id !== 'string' || typeof number !== 'number' || !isSource(source)) return null;
  return { id, number, source, answered: properties.dataAnswered === true };
}
