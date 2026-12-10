import {
  CHECKPOINT_GROUPS,
  CHECKPOINT_SECTION_NAMES,
  clipText,
  headingOf,
  NONE_ENTRY,
  normalizeSectionName,
  openingFence,
  plainInline,
  type CheckpointGroup,
} from '@shared/markdown';
import type { PlanAnnotation } from '@shared/model';
import type { PlanBlock } from './plan-blocks';

/** WP-159: the groups and section names moved to `@shared/markdown`, re-exported here. */
export { CHECKPOINT_GROUPS, normalizeSectionName, type CheckpointGroup };

/**
 * WP-140 §3 (ADR-292): the checkpoints of a plan – what the user has to decide, the open questions
 * and the risks. Found only under headings (any level) whose text names such a section, never in
 * running text: "## 3. Risiken", "### ⚠️ Open questions:" and "## Offene Fragen und Annahmen" count,
 * "Risikoanalyse des Codes" in a paragraph does not. Entries are the section's top-level list items
 * (else its paragraphs) up to the next heading of the same or a higher level; each knows its block
 * in `splitPlanBlocks(plan)`, so a jump or an answer lands on the right block. Pure.
 */

export interface PlanCheckpoint {
  group: CheckpointGroup;
  /** Block of the entry (index in `splitPlanBlocks(plan)`). */
  block: number;
  /** Block of the heading of its section. */
  heading: number;
  /** The entry's first paragraph as one line of plain text (clipped). */
  text: string;
}

export interface PlanCheckpoints {
  /** All entries in plan order. */
  entries: readonly PlanCheckpoint[];
  counts: Readonly<Record<CheckpointGroup, number>>;
}

/** Longest entry text (the list shows it clamped anyway). */
export const CHECKPOINT_TEXT_CHARS = 300;

const GROUP_OF_NAME: ReadonlyMap<string, CheckpointGroup> = new Map(
  CHECKPOINT_GROUPS.flatMap((group) => CHECKPOINT_SECTION_NAMES[group].map((name) => [name, group] as const)),
);

/**
 * WP-140 §1: the section in which Claude answers the annotations at the top of a revised plan
 * ("## Zu deinen Anmerkungen", asked for by `common.planFeedback.rules`) – not the plan's title or
 * summary.
 */
const ANNOTATION_STATUS_NAMES: ReadonlySet<string> = new Set([
  'zu deinen anmerkungen',
  'on your annotations',
]);

/** True for the heading text of Claude's answer to the annotations (any language of the UI). */
export function isAnnotationStatusHeading(heading: string): boolean {
  return ANNOTATION_STATUS_NAMES.has(normalizeSectionName(heading));
}

/** The group a heading's text names, else null. */
export function checkpointGroupOf(heading: string): CheckpointGroup | null {
  return GROUP_OF_NAME.get(normalizeSectionName(heading)) ?? null;
}

const LIST_MARK = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/;
const NESTED_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
const QUOTE_MARK = /^\s*>\s?/;
const TABLE_ROW = /^\s*\|/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const HTML_LINE = /^\s*</;

/** A block of running text: no code fence, table, rule or HTML. */
function isParagraph(block: PlanBlock): boolean {
  const first = block.text.split('\n')[0] ?? '';
  return (
    openingFence(first) === null &&
    !TABLE_ROW.test(first) &&
    !THEMATIC_BREAK.test(first) &&
    !HTML_LINE.test(first)
  );
}

/** The first paragraph of an item or paragraph block (nested lists and code left out), plain. */
function entryText(block: PlanBlock): string {
  const own: string[] = [];
  for (const [index, line] of block.text.split('\n').entries()) {
    if (line.trim() === '') break;
    if (index > 0 && (NESTED_ITEM.test(line) || openingFence(line) !== null)) break;
    own.push(
      index === 0 ? line.replace(LIST_MARK, '').replace(QUOTE_MARK, '') : line.replace(QUOTE_MARK, ''),
    );
  }
  return clipText(plainInline(own.join(' ')), CHECKPOINT_TEXT_CHARS);
}

interface OpenSection {
  group: CheckpointGroup;
  level: number;
  heading: number;
  items: number[];
  paragraphs: number[];
}

export function findPlanCheckpoints(blocks: readonly PlanBlock[]): PlanCheckpoints {
  const entries: PlanCheckpoint[] = [];
  let section: OpenSection | null = null;
  const close = () => {
    if (section === null) return;
    const { group, heading } = section;
    for (const index of section.items.length > 0 ? section.items : section.paragraphs) {
      const block = blocks[index];
      if (block === undefined) continue;
      const text = entryText(block);
      if (text !== '' && !NONE_ENTRY.test(text)) entries.push({ group, block: index, heading, text });
    }
    section = null;
  };
  for (const [index, block] of blocks.entries()) {
    if (block.kind === 'heading') {
      const heading = headingOf(block.text.split('\n')[0] ?? '');
      if (heading === null) continue;
      const group = checkpointGroupOf(heading.text);
      if (group !== null) {
        // A matching heading starts its own section (also one nested in another).
        close();
        section = { group, level: heading.level, heading: index, items: [], paragraphs: [] };
      } else if (section !== null && heading.level <= section.level) {
        close();
      }
      continue;
    }
    if (section === null) continue;
    if (block.kind === 'item') section.items.push(index);
    else if (isParagraph(block)) section.paragraphs.push(index);
  }
  close();
  const counts = { decisions: 0, questions: 0, risks: 0 };
  for (const entry of entries) counts[entry.group] += 1;
  return { entries, counts };
}

/** The comments on an entry's block – an open question with one counts as answered. */
export function checkpointAnswers(
  annotations: readonly PlanAnnotation[],
  checkpoint: Pick<PlanCheckpoint, 'block'>,
): PlanAnnotation[] {
  return annotations.filter(
    (annotation) =>
      annotation.kind === 'comment' &&
      annotation.block === checkpoint.block &&
      annotation.comment.trim() !== '',
  );
}
