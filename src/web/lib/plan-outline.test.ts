import { describe, expect, it } from 'vitest';
import { splitPlanBlocks } from './plan-blocks';
import { enclosingHeadings, hiddenBlocks, isFoldable, planOutline } from './plan-outline';

function outlineOf(plan: string) {
  return planOutline(splitPlanBlocks(plan));
}

const TITLED = [
  '# Rollout',
  'Intro.',
  '## Zu entscheiden',
  '- A',
  '## Steps',
  '### Prepare',
  '- B',
  '#### Detail',
  'C',
  '## Risks',
  '- D',
].join('\n');

describe('planOutline (WP-140 §3)', () => {
  it('one H1 is the title: the outline shows levels 2–3, every section ends at its next sibling', () => {
    const outline = outlineOf(TITLED);
    expect(outline.title).toBe(0);
    expect(outline.topLevel).toBe(2);
    expect(outline.entries.map((heading) => [heading.text, heading.level])).toEqual([
      ['Zu entscheiden', 2],
      ['Steps', 2],
      ['Prepare', 3],
      ['Risks', 2],
    ]);
    expect(outline.headings.map((heading) => [heading.text, heading.block, heading.end])).toEqual([
      ['Rollout', 0, 11],
      ['Zu entscheiden', 2, 4],
      ['Steps', 4, 9],
      ['Prepare', 5, 9],
      ['Detail', 7, 9],
      ['Risks', 9, 11],
    ]);
  });

  it('several H1: levels 1–2, no title', () => {
    const outline = outlineOf('# A\n## A1\n### deep\n# B\n## B1\n');
    expect(outline.title).toBeNull();
    expect(outline.entries.map((heading) => heading.text)).toEqual(['A', 'A1', 'B', 'B1']);
  });

  it('a plan starting at H2 counts from there (one H2 = title)', () => {
    expect(outlineOf('## A\n## B\n## C\n').entries.map((heading) => heading.text)).toEqual(['A', 'B', 'C']);
    expect(outlineOf('## T\n### A\n### B\n### C\n').entries.map((heading) => heading.text)).toEqual([
      'A',
      'B',
      'C',
    ]);
  });

  it('a short plan gets no outline (fewer than three entries), headings stay foldable', () => {
    const outline = outlineOf('# Plan\n## Risks\n- a\n## Tests\n- b\n');
    expect(outline.entries).toEqual([]);
    expect(outline.headings).toHaveLength(3);
    expect(outlineOf('## Plan\n- Create hello.txt\n').entries).toEqual([]);
    expect(outlineOf('Just text.').headings).toEqual([]);
  });

  it('headings inside code fences and empty headings do not count', () => {
    const outline = outlineOf('# T\n## A\n```md\n## not a heading\n```\n##\n## B\n## C\n');
    expect(outline.entries.map((heading) => heading.text)).toEqual(['A', 'B', 'C']);
  });
});

describe('folding sections', () => {
  it('the title never folds, nor a heading without content', () => {
    const outline = outlineOf('# T\n## A\n## B\n- b\n');
    const [title, a, b] = outline.headings;
    if (title === undefined || a === undefined || b === undefined) throw new Error('headings missing');
    expect(isFoldable(outline, title)).toBe(false);
    expect(isFoldable(outline, a)).toBe(false);
    expect(isFoldable(outline, b)).toBe(true);
  });

  it('hides the blocks of folded sections (nested ones included), never the heading itself', () => {
    const outline = outlineOf(TITLED);
    expect(hiddenBlocks(outline, new Set([4]), 11)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
    // Folding the title does nothing.
    expect(hiddenBlocks(outline, new Set([0]), 11).some(Boolean)).toBe(false);
    expect(hiddenBlocks(outline, new Set([5, 9]), 11).map((hidden, index) => (hidden ? index : -1))).toEqual([
      -1, -1, -1, -1, -1, -1, 6, 7, 8, -1, 10,
    ]);
  });

  it('names the headings around a block (to unfold before a jump)', () => {
    const outline = outlineOf(TITLED);
    expect(enclosingHeadings(outline, 8).map((heading) => heading.text)).toEqual([
      'Rollout',
      'Steps',
      'Prepare',
      'Detail',
    ]);
    expect(enclosingHeadings(outline, 4).map((heading) => heading.text)).toEqual(['Rollout']);
  });
});
