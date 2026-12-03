import { headingOf, type PlanBlock } from './plan-blocks';

/**
 * WP-140 §3 (ADR-292): the outline of a plan – its headings as jump marks and the sections they open
 * (for folding a section at its heading). The outline shows the top two levels; a single heading at
 * the top level is the plan's title: then the two levels below it (for the usual plan: levels 1–2,
 * with one H1 levels 2–3). Below `OUTLINE_MIN_HEADINGS` entries a plan is short and gets none. Pure.
 */

export interface PlanHeading {
  /** Block of the heading (index in `splitPlanBlocks(plan)`). */
  block: number;
  level: number;
  /** Plain text. */
  text: string;
  /** End of its section (exclusive): the next heading of the same or a higher level, else the block count. */
  end: number;
}

export interface PlanOutline {
  /** Every heading with text, in plan order. */
  headings: readonly PlanHeading[];
  /** The headings of the outline (empty for a short plan). */
  entries: readonly PlanHeading[];
  /** Level of the outline's upper entries (the lower ones are one level deeper). */
  topLevel: number;
  /** The plan's title heading (the only one at the top level), else null – never folded. */
  title: number | null;
}

/** A plan needs this many outline entries before it shows an outline. */
export const OUTLINE_MIN_HEADINGS = 3;

export function planOutline(blocks: readonly PlanBlock[]): PlanOutline {
  const headings: PlanHeading[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.kind !== 'heading') continue;
    const heading = headingOf(block.text.split('\n')[0] ?? '');
    if (heading === null || heading.text === '') continue;
    headings.push({ block: index, level: heading.level, text: heading.text, end: blocks.length });
  }
  // Each section ends at the next heading of the same or a higher level.
  const open: PlanHeading[] = [];
  for (const heading of headings) {
    while ((open.at(-1)?.level ?? 0) >= heading.level) {
      const closed = open.pop();
      if (closed !== undefined) closed.end = heading.block;
    }
    open.push(heading);
  }
  if (headings.length === 0) return { headings, entries: [], topLevel: 1, title: null };
  const top = Math.min(...headings.map((heading) => heading.level));
  const atTop = headings.filter((heading) => heading.level === top);
  const titleHeading = atTop.length === 1 ? atTop[0] : undefined;
  const title = titleHeading?.block ?? null;
  const topLevel = title === null ? top : top + 1;
  const entries = headings.filter(
    (heading) => heading.block !== title && heading.level >= topLevel && heading.level <= topLevel + 1,
  );
  return {
    headings,
    entries: entries.length >= OUTLINE_MIN_HEADINGS ? entries : [],
    topLevel,
    title,
  };
}

/** Headings that can fold: every heading with content below it, except the title. */
export function isFoldable(outline: PlanOutline, heading: PlanHeading): boolean {
  return heading.block !== outline.title && heading.end > heading.block + 1;
}

/** The headings whose section contains `block` (outermost first; the block's own heading not). */
export function enclosingHeadings(outline: PlanOutline, block: number): PlanHeading[] {
  return outline.headings.filter((heading) => heading.block < block && block < heading.end);
}

/** Per block: hidden because a folded heading above it encloses it. */
export function hiddenBlocks(outline: PlanOutline, folded: ReadonlySet<number>, count: number): boolean[] {
  const hidden = Array.from({ length: count }, () => false);
  for (const heading of outline.headings) {
    if (!folded.has(heading.block) || !isFoldable(outline, heading)) continue;
    for (let index = heading.block + 1; index < Math.min(heading.end, count); index += 1)
      hidden[index] = true;
  }
  return hidden;
}
