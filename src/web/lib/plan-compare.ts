import type { PlanAnnotation } from '@shared/model';
import { closesFence, openingFence, type Fence } from './markdown-blocks';
import { plainInline } from './plain-text';
import { splitPlanBlocks, type PlanBlock } from './plan-blocks';
import { findQuote, quoteAt, type TextQuote, type TextSpan } from './text-anchor';

/**
 * WP-140 §2 (ADR-291): what changed between two versions of a plan, in the blocks the plan tab
 * renders (`splitPlanBlocks`). Blocks with the same text (LCS over normalized texts) are "same";
 * among the rest, pairs in plan order with similar words are "changed" (the best total similarity
 * per gap between two same blocks), identical texts at another place "moved", the rest "added"
 * (new) or removed (old). Inside a changed block a word diff over the plain text (as rendered) –
 * the new words become highlight ranges, the removed ones a line below the block. Plus where an
 * annotation of the old version stands in the new one and how it can be taken over. Pure; the
 * work is bounded for very long plans (cells of the dynamic programs).
 */

export type BlockChange = 'same' | 'changed' | 'added' | 'moved';

export interface PlanComparison {
  /** Per block of the new plan: how it relates to the old plan. */
  readonly changes: readonly BlockChange[];
  /** Per block of the new plan: its counterpart in the old plan (null = added). */
  readonly newToOld: readonly (number | null)[];
  /** Per block of the old plan: its counterpart in the new plan (null = removed). */
  readonly oldToNew: readonly (number | null)[];
  /**
   * Removed blocks of the old plan (in order) by the new block they stand before; the key
   * `newToOld.length` = after the last block.
   */
  readonly removedBefore: ReadonlyMap<number, readonly number[]>;
}

/** Word diff of a changed block over the plain texts of both versions. */
export interface BlockWords {
  /** Plain text of the new block (`blockPlainText`) – `inserted` counts in it. */
  plain: string;
  /** New words (adjacent ones joined). */
  inserted: readonly TextSpan[];
  /** Removed passages of the old block (adjacent words joined, whitespace collapsed). */
  removed: readonly string[];
}

export interface PlanChanges {
  oldBlocks: readonly PlanBlock[];
  newBlocks: readonly PlanBlock[];
  comparison: PlanComparison;
  /** Word diff of every changed block, by its index in the new plan. */
  words: ReadonlyMap<number, BlockWords>;
}

/** Similarity (words, Dice) from which two blocks count as one changed block. */
export const CHANGED_SIMILARITY = 0.5;
/** Largest table of the block LCS (beyond: an in-order greedy match). */
const BLOCK_CELLS = 4_000_000;
/** Largest table when pairing the blocks of one gap. */
const GAP_CELLS = 40_000;
/** Largest table of a word diff (beyond: the middle counts as replaced). */
const WORD_CELLS = 250_000;
/** How far the greedy pairing of a large gap looks ahead. */
const GREEDY_WINDOW = 50;

// ---- plain text ----

const HEADING_MARK = /^ {0,3}#{1,6}(?:\s+|$)/;
const CLOSING_HASHES = /\s+#+\s*$/;
const LIST_MARK = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/;
const QUOTE_MARK = /^\s*>\s?/;
const ORDERED_MARK = /^( {0,3})\d{1,9}([.)])/;

/**
 * The text of a plan block as the plan tab shows it, roughly: block marks (heading, list item,
 * quote) removed, inline Markdown reduced to its text, code lines kept, fence lines dropped.
 */
export function blockPlainText(markdown: string): string {
  const lines: string[] = [];
  let fence: Fence | null = null;
  for (const line of markdown.split('\n')) {
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null;
      else lines.push(line.trimEnd());
      continue;
    }
    fence = openingFence(line);
    if (fence !== null) continue;
    let text = line;
    while (QUOTE_MARK.test(text)) text = text.replace(QUOTE_MARK, '');
    text = HEADING_MARK.test(text)
      ? text.replace(HEADING_MARK, '').replace(CLOSING_HASHES, '')
      : text.replace(LIST_MARK, '');
    const plain = plainInline(text);
    if (plain !== '') lines.push(plain);
  }
  return lines.join('\n');
}

/** Lines of a plan text (trailing line breaks not counted). */
export function countPlanLines(text: string): number {
  const trimmed = text.replace(/\n+$/, '');
  return trimmed === '' ? 0 : trimmed.split('\n').length;
}

// ---- longest common subsequence ----

/**
 * Index pairs of a common subsequence of `a` and `b` in order: common prefix and suffix, the middle
 * by dynamic programming (longest) while its table has at most `maxCells` cells, else greedily (each
 * element of `b` takes the next equal one of `a`).
 */
function commonPairs(a: readonly string[], b: readonly string[], maxCells: number): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i += 1) pairs.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0) {
    if ((n + 1) * (m + 1) <= maxCells) pairs.push(...lcsMiddle(a, b, start, endA, endB));
    else pairs.push(...greedyMiddle(a, b, start, endA, endB));
  }
  for (let k = 0; endA + k < a.length; k += 1) pairs.push([endA + k, endB + k]);
  return pairs;
}

function lcsMiddle(
  a: readonly string[],
  b: readonly string[],
  start: number,
  endA: number,
  endB: number,
): [number, number][] {
  const n = endA - start;
  const m = endB - start;
  const width = m + 1;
  // table[i * width + j] = LCS length of a[start+i..endA) and b[start+j..endB).
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[start + i] === b[start + j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[start + i] === b[start + j]) {
      pairs.push([start + i, start + j]);
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) i += 1;
    else j += 1;
  }
  return pairs;
}

function greedyMiddle(
  a: readonly string[],
  b: readonly string[],
  start: number,
  endA: number,
  endB: number,
): [number, number][] {
  const positions = new Map<string, number[]>();
  for (let i = start; i < endA; i += 1) {
    const key = a[i] ?? '';
    const list = positions.get(key);
    if (list === undefined) positions.set(key, [i]);
    else list.push(i);
  }
  const next = new Map<string, number>();
  const pairs: [number, number][] = [];
  let after = start - 1;
  for (let j = start; j < endB; j += 1) {
    const key = b[j] ?? '';
    const list = positions.get(key);
    if (list === undefined) continue;
    let at = next.get(key) ?? 0;
    while (at < list.length && (list[at] ?? 0) <= after) at += 1;
    next.set(key, at);
    const found = list[at];
    if (found === undefined) continue;
    pairs.push([found, j]);
    after = found;
    next.set(key, at + 1);
  }
  return pairs;
}

// ---- block comparison ----

interface BlockInfo {
  kind: PlanBlock['kind'];
  key: string;
  words: Map<string, number>;
  size: number;
}

const WORD = /[\p{L}\p{N}]+/gu;

/** Text that decides "same": lines without trailing spaces, a top-level item's number dropped. */
function blockKey(block: PlanBlock): string {
  const lines = block.text.split('\n').map((line) => line.trimEnd());
  if (block.kind === 'item') lines[0] = (lines[0] ?? '').replace(ORDERED_MARK, '$11$2');
  return lines.join('\n');
}

function infoOf(block: PlanBlock): BlockInfo {
  const words = new Map<string, number>();
  let size = 0;
  for (const word of blockPlainText(block.text).toLowerCase().match(WORD) ?? []) {
    words.set(word, (words.get(word) ?? 0) + 1);
    size += 1;
  }
  return { kind: block.kind, key: blockKey(block), words, size };
}

/**
 * How alike two blocks are (0…1): the Dice coefficient of their words; a heading, short as it is,
 * also counts as the same section when one title contains the other ("Risks" → "Risks and side
 * effects"). Blocks of different kinds never pair.
 */
function similarity(a: BlockInfo, b: BlockInfo): number {
  if (a.kind !== b.kind || a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const [word, count] of a.words) shared += Math.min(count, b.words.get(word) ?? 0);
  const dice = (2 * shared) / (a.size + b.size);
  return a.kind === 'heading' ? Math.max(dice, shared / Math.min(a.size, b.size)) : dice;
}

/** Pairs of one gap (old and new blocks between two same blocks) with the best total similarity. */
function pairGap(
  olds: readonly number[],
  news: readonly number[],
  info: (side: 'old' | 'new', index: number) => BlockInfo,
): [number, number][] {
  const n = olds.length;
  const m = news.length;
  const sim = (i: number, j: number) => similarity(info('old', olds[i] ?? 0), info('new', news[j] ?? 0));
  const pairs: [number, number][] = [];
  if ((n + 1) * (m + 1) > GAP_CELLS) {
    let after = -1;
    for (let j = 0; j < m; j += 1) {
      let best = -1;
      let bestScore = CHANGED_SIMILARITY;
      for (let i = after + 1; i < Math.min(n, after + 1 + GREEDY_WINDOW); i += 1) {
        const score = sim(i, j);
        if (score >= bestScore) {
          best = i;
          bestScore = score;
          if (score === 1) break;
        }
      }
      if (best < 0) continue;
      pairs.push([olds[best] ?? 0, news[j] ?? 0]);
      after = best;
    }
    return pairs;
  }
  const width = m + 1;
  const score = new Float64Array((n + 1) * width);
  const pair = new Float64Array(n * m).fill(-1);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const s = sim(i, j);
      pair[i * m + j] = s;
      const skip = Math.max(score[(i + 1) * width + j] ?? 0, score[i * width + j + 1] ?? 0);
      const take = s >= CHANGED_SIMILARITY ? s + (score[(i + 1) * width + j + 1] ?? 0) : -1;
      score[i * width + j] = Math.max(skip, take);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const s = pair[i * m + j] ?? 0;
    const here = score[i * width + j] ?? 0;
    if (s >= CHANGED_SIMILARITY && here === s + (score[(i + 1) * width + j + 1] ?? 0)) {
      pairs.push([olds[i] ?? 0, news[j] ?? 0]);
      i += 1;
      j += 1;
    } else if (here === (score[(i + 1) * width + j] ?? 0)) i += 1;
    else j += 1;
  }
  return pairs;
}

/** The block comparison of two block lists (see the module comment). */
export function comparePlanBlocks(
  oldBlocks: readonly PlanBlock[],
  newBlocks: readonly PlanBlock[],
): PlanComparison {
  const infos = { old: new Map<number, BlockInfo>(), new: new Map<number, BlockInfo>() };
  const info = (side: 'old' | 'new', index: number): BlockInfo => {
    const cache = infos[side];
    let found = cache.get(index);
    if (found === undefined) {
      const block = (side === 'old' ? oldBlocks : newBlocks)[index];
      found = block === undefined ? { kind: 'text', key: '', words: new Map(), size: 0 } : infoOf(block);
      cache.set(index, found);
    }
    return found;
  };
  const oldKeys = oldBlocks.map((block) => blockKey(block));
  const newKeys = newBlocks.map((block) => blockKey(block));
  const changes: BlockChange[] = newBlocks.map(() => 'added');
  const newToOld: (number | null)[] = newBlocks.map(() => null);
  const oldToNew: (number | null)[] = oldBlocks.map(() => null);
  const link = (oldIndex: number, newIndex: number, change: BlockChange) => {
    changes[newIndex] = change;
    newToOld[newIndex] = oldIndex;
    oldToNew[oldIndex] = newIndex;
  };

  const same = commonPairs(oldKeys, newKeys, BLOCK_CELLS);
  // The gaps between two same blocks (and before the first / after the last).
  let previousOld = -1;
  let previousNew = -1;
  for (const [oldIndex, newIndex] of [...same, [oldBlocks.length, newBlocks.length] as const]) {
    const olds: number[] = [];
    const news: number[] = [];
    for (let i = previousOld + 1; i < oldIndex; i += 1) olds.push(i);
    for (let j = previousNew + 1; j < newIndex; j += 1) news.push(j);
    if (olds.length > 0 && news.length > 0) {
      for (const [o, n] of pairGap(olds, news, info)) link(o, n, 'changed');
    }
    if (oldIndex < oldBlocks.length) link(oldIndex, newIndex, 'same');
    previousOld = oldIndex;
    previousNew = newIndex;
  }

  // The same text at another place: moved.
  const leftovers = new Map<string, number[]>();
  for (const [index, key] of oldKeys.entries()) {
    if (oldToNew[index] !== null) continue;
    const list = leftovers.get(key);
    if (list === undefined) leftovers.set(key, [index]);
    else list.push(index);
  }
  for (const [index, key] of newKeys.entries()) {
    if (newToOld[index] !== null) continue;
    const found = leftovers.get(key)?.shift();
    if (found !== undefined) link(found, index, 'moved');
  }

  // Removed blocks stand right after the last block before them that kept its place.
  const removedBefore = new Map<number, number[]>();
  let anchor = 0;
  for (const [index, target] of oldToNew.entries()) {
    if (target === null) {
      const list = removedBefore.get(anchor);
      if (list === undefined) removedBefore.set(anchor, [index]);
      else list.push(index);
    } else if (changes[target] !== 'moved') anchor = target + 1;
  }
  return { changes, newToOld, oldToNew, removedBefore };
}

// ---- word diff ----

interface Token {
  text: string;
  start: number;
  end: number;
}

const TOKEN = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

function tokensOf(text: string): Token[] {
  return [...text.matchAll(TOKEN)].map((match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** Runs of tokens outside `kept`, each as the span from its first to its last token. */
function runs(tokens: readonly Token[], kept: ReadonlySet<number>): TextSpan[] {
  const spans: TextSpan[] = [];
  let current: TextSpan | null = null;
  for (const [index, token] of tokens.entries()) {
    if (kept.has(index)) {
      current = null;
      continue;
    }
    if (current === null) {
      current = { start: token.start, end: token.end };
      spans.push(current);
    } else current.end = token.end;
  }
  return spans;
}

/** New words of `newText` and removed passages of `oldText` (words and punctuation marks). */
export function diffWords(oldText: string, newText: string): Omit<BlockWords, 'plain'> {
  const oldTokens = tokensOf(oldText);
  const newTokens = tokensOf(newText);
  const pairs = commonPairs(
    oldTokens.map((token) => token.text),
    newTokens.map((token) => token.text),
    WORD_CELLS,
  );
  const keptOld = new Set(pairs.map(([o]) => o));
  const keptNew = new Set(pairs.map(([, n]) => n));
  return {
    inserted: runs(newTokens, keptNew),
    removed: runs(oldTokens, keptOld).map((span) => oldText.slice(span.start, span.end).replace(/\s+/g, ' ')),
  };
}

/** How far ahead `mapSpans` looks for the next word in the target (extra text such as a code label). */
const MAP_SLACK = 64;

/**
 * Spans of `source` in `target`, word by word in order (the plain text of a block → the text its
 * rendered DOM has): adjacent words with only whitespace between them stay one span; a word that
 * is not found close ahead is left out.
 */
export function mapSpans(source: string, spans: readonly TextSpan[], target: string): TextSpan[] {
  if (spans.length === 0) return [];
  if (source === target) return spans.map((span) => ({ ...span }));
  const ordered = [...spans].sort((a, b) => a.start - b.start);
  const result: TextSpan[] = [];
  let cursor = 0;
  let spanIndex = 0;
  let current: TextSpan | null = null;
  let currentSpan = -1;
  for (const token of tokensOf(source)) {
    let at = target.indexOf(token.text, cursor);
    if (at >= 0 && at - cursor > MAP_SLACK) at = -1;
    if (at >= 0) cursor = at + token.text.length;
    while (spanIndex < ordered.length && (ordered[spanIndex]?.end ?? 0) <= token.start) spanIndex += 1;
    const span = ordered[spanIndex];
    const inside = span !== undefined && token.start >= span.start && token.end <= span.end;
    if (!inside || at < 0) {
      current = null;
      continue;
    }
    const end = at + token.text.length;
    if (current !== null && currentSpan === spanIndex && target.slice(current.end, at).trim() === '') {
      current.end = end;
    } else {
      current = { start: at, end };
      currentSpan = spanIndex;
      result.push(current);
    }
  }
  return result;
}

// ---- both versions ----

/** The comparison of two plan texts with the word diff of every changed block. */
export function comparePlans(oldText: string, newText: string): PlanChanges {
  const oldBlocks = splitPlanBlocks(oldText);
  const newBlocks = splitPlanBlocks(newText);
  const comparison = comparePlanBlocks(oldBlocks, newBlocks);
  const words = new Map<number, BlockWords>();
  for (const [index, change] of comparison.changes.entries()) {
    const oldIndex = comparison.newToOld[index];
    if (change !== 'changed' || oldIndex === null || oldIndex === undefined) continue;
    const plain = blockPlainText(newBlocks[index]?.text ?? '');
    words.set(index, { plain, ...diffWords(blockPlainText(oldBlocks[oldIndex]?.text ?? ''), plain) });
  }
  return { oldBlocks, newBlocks, comparison, words };
}

// ---- annotations of the old version ----

/** Where an annotation of the old version stands in the new one. */
export type CarryStatus = 'unchanged' | 'changed' | 'removed';

export interface AnnotationCarry {
  status: CarryStatus;
  /** Its block in the new plan; for a removed block the block its removed passages stand before. */
  block: number;
}

/** The status of an old annotation in the new plan; null when its block is unknown. */
export function carryOf(comparison: PlanComparison, annotation: PlanAnnotation): AnnotationCarry | null {
  if (annotation.block < 0 || annotation.block >= comparison.oldToNew.length) return null;
  const target = comparison.oldToNew[annotation.block] ?? null;
  if (target === null) {
    for (const [before, removed] of comparison.removedBefore) {
      if (removed.includes(annotation.block)) return { status: 'removed', block: before };
    }
    return null;
  }
  return { status: comparison.changes[target] === 'changed' ? 'changed' : 'unchanged', block: target };
}

const WHOLE_BLOCK: TextQuote = { quote: '', prefix: '', suffix: '' };

/**
 * The anchor of an old annotation on its block in the new plan; null = nothing to take over (a
 * removed block). Unchanged block → the same anchor; changed block → the quote while the new block
 * still contains it. Only a comment falls back to the whole block when the quote is gone: a strike
 * or a replacement would then cover more than the user marked (WP-140 review), and a replacement
 * never covers a whole block.
 */
export function carryAnchor(
  annotation: TextQuote & Pick<PlanAnnotation, 'kind'>,
  status: CarryStatus,
  newBlockText: string,
): TextQuote | null {
  if (status === 'removed') return null;
  if (annotation.quote === '') return annotation.kind === 'replace' ? null : WHOLE_BLOCK;
  if (status === 'unchanged') {
    return { quote: annotation.quote, prefix: annotation.prefix, suffix: annotation.suffix };
  }
  const plain = blockPlainText(newBlockText);
  const span = findQuote(plain, annotation);
  if (span !== null) return quoteAt(plain, span);
  return annotation.kind === 'comment' ? WHOLE_BLOCK : null;
}

/** An annotation of the new version that already carries `annotation` over to `block` (taken over). */
export function isCarried(
  existing: readonly PlanAnnotation[],
  annotation: PlanAnnotation,
  block: number,
  anchor: TextQuote,
): boolean {
  const comment = annotation.comment.trim();
  return existing.some(
    (candidate) =>
      candidate.kind === annotation.kind &&
      candidate.block === block &&
      candidate.quote === anchor.quote &&
      candidate.comment.trim() === comment,
  );
}
