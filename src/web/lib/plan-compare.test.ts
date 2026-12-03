import { describe, expect, it } from 'vitest';
import { samplePlanAnnotation } from '@shared/samples';
import { splitPlanBlocks } from './plan-blocks';
import {
  blockPlainText,
  carryAnchor,
  carryOf,
  comparePlanBlocks,
  comparePlans,
  countPlanLines,
  diffWords,
  isCarried,
  mapSpans,
} from './plan-compare';

function compare(oldText: string, newText: string) {
  return comparePlanBlocks(splitPlanBlocks(oldText), splitPlanBlocks(newText));
}

function lines(...parts: string[]): string {
  return parts.join('\n');
}

describe('comparePlanBlocks (WP-130 §2)', () => {
  it('a renamed heading is changed, the blocks around it stay the same', () => {
    const result = compare(
      lines('# Plan', '', '## Risks', '', '- Scanner holds the file'),
      lines('# Plan', '', '## Risks and side effects', '', '- Scanner holds the file'),
    );
    expect(result.changes).toEqual(['same', 'changed', 'same']);
    expect(result.newToOld).toEqual([0, 1, 2]);
    expect(result.removedBefore.size).toBe(0);
  });

  it('an inserted step is new; renumbered steps stay the same', () => {
    const result = compare(
      lines('1. Add the store', '2. Migrate the file', '3. Remove SQLite'),
      lines('1. Add the store', '2. Write a backup', '3. Migrate the file', '4. Remove SQLite'),
    );
    expect(result.changes).toEqual(['same', 'added', 'same', 'same']);
    expect(result.oldToNew).toEqual([0, 2, 3]);
  });

  it('a moved list item is "moved", not removed and new', () => {
    const result = compare(
      lines('- alpha step', '- beta step', '- gamma step'),
      lines('- gamma step', '- alpha step', '- beta step'),
    );
    expect(result.changes).toEqual(['moved', 'same', 'same']);
    expect(result.oldToNew).toEqual([1, 2, 0]);
    expect(result.removedBefore.size).toBe(0);
  });

  it('a changed code block is changed and its new words are found', () => {
    const oldText = lines('## Tests', '', '```ts', 'await store.write({ entries: [] });', '```');
    const newText = lines(
      '## Tests',
      '',
      '```ts',
      'await store.write({ schemaVersion: 1, entries: [] });',
      '```',
    );
    const changes = comparePlans(oldText, newText);
    expect(changes.comparison.changes).toEqual(['same', 'changed']);
    const words = changes.words.get(1);
    expect(words?.plain).toBe('await store.write({ schemaVersion: 1, entries: [] });');
    expect(words?.inserted.map((span) => words.plain.slice(span.start, span.end))).toEqual([
      'schemaVersion: 1,',
    ]);
    expect(words?.removed).toEqual([]);
  });

  it('removed blocks stand where they were: at the start, in a gap before new ones, at the end', () => {
    const result = compare(
      lines(
        'Intro gone.',
        '',
        '## Keep',
        '',
        'Old paragraph about caching.',
        '',
        '## End',
        '',
        '- last item gone',
      ),
      lines('## Keep', '', 'Totally different text here.', '', '## End'),
    );
    expect(result.changes).toEqual(['same', 'added', 'same']);
    expect(result.oldToNew).toEqual([null, 0, null, 2, null]);
    expect([...result.removedBefore]).toEqual([
      [0, [0]],
      [1, [2]],
      [3, [4]],
    ]);
  });

  it('blocks of different kinds never pair; dissimilar text is new plus removed', () => {
    const result = compare(
      lines('## Tests', '', '- run the tests'),
      lines('Tests', '', 'Something else entirely.'),
    );
    expect(result.changes).toEqual(['added', 'added']);
    expect(result.oldToNew).toEqual([null, null]);
  });

  it('pairs similar blocks in plan order (the demo plan v1 → v2)', () => {
    const v1 = lines(
      '# Move the session registry to JSON files',
      '',
      'Replace the SQLite registry with JSON files.',
      '',
      '1. Add `JsonStore<T>` (temp file + rename)',
      '2. Migrate `sessions.json`',
      '3. Remove the SQLite dependency',
      '',
      '## Risks',
      '',
      '- A virus scanner may hold the file during the rename',
    );
    const v2 = lines(
      '# Move the session registry to JSON files',
      '',
      'Replace the SQLite registry with atomic JSON files and schema versions, so a crash never leaves a half-written file.',
      '',
      '1. Add `JsonStore<T>` (temp file + rename, retry on `EPERM`)',
      '2. Migrate `sessions.json` to `schemaVersion: 1`',
      '3. Remove the SQLite dependency and its build step',
      '',
      '## Risks',
      '',
      '- A virus scanner may hold the file during the rename → retry with backoff',
      '- Old files without `schemaVersion` → load with defaults',
      '',
      '## Tests',
    );
    const changes = comparePlans(v1, v2);
    expect(changes.comparison.changes).toEqual([
      'same',
      'changed',
      'changed',
      'changed',
      'changed',
      'same',
      'changed',
      'added',
      'added',
    ]);
    const intro = changes.words.get(1);
    expect(intro?.inserted.map((span) => intro.plain.slice(span.start, span.end))).toEqual([
      'atomic',
      'and schema versions, so a crash never leaves a half-written file',
    ]);
    expect(intro?.removed).toEqual([]);
    const step = changes.words.get(4);
    expect(step?.inserted.map((span) => step.plain.slice(span.start, span.end))).toEqual([
      'and its build step',
    ]);
  });

  it('stays bounded for very long plans (greedy match beyond the table limit)', () => {
    const count = 2_100;
    const oldText = Array.from({ length: count }, (_, i) => `- item number ${String(i)}`).join('\n');
    const newText = Array.from({ length: count }, (_, i) => `- item number ${String(count - 1 - i)}`).join(
      '\n',
    );
    const result = compare(oldText, newText);
    // Every block exists in both: each one is either kept in order or moved.
    expect(result.oldToNew.every((target) => target !== null)).toBe(true);
    const kept = result.changes.filter((change) => change === 'same').length;
    expect(kept).toBeGreaterThanOrEqual(1);
    expect(result.changes.filter((change) => change === 'moved').length).toBe(count - kept);
  });
});

describe('blockPlainText and countPlanLines (WP-130 §2)', () => {
  it('drops block marks and inline Markdown, keeps code lines, drops fences', () => {
    expect(blockPlainText('## Part **A** ##')).toBe('Part A');
    expect(blockPlainText('3. Add `JsonStore<T>` ([docs](https://example.com))')).toBe(
      'Add JsonStore<T> (docs)',
    );
    expect(blockPlainText('- [x] done\n  - nested *detail*')).toBe('done\nnested detail');
    expect(blockPlainText('> quoted _text_')).toBe('quoted text');
    expect(blockPlainText('```ts\nconst a = 1;  \n```')).toBe('const a = 1;');
  });

  it('counts lines without trailing line breaks', () => {
    expect(countPlanLines('')).toBe(0);
    expect(countPlanLines('a\nb\n\n')).toBe(2);
    expect(countPlanLines('a\n\nb')).toBe(3);
  });
});

describe('diffWords and mapSpans (WP-130 §2)', () => {
  it('finds new words and removed passages (adjacent ones joined)', () => {
    const result = diffWords(
      'Remove the old SQLite dependency now',
      'Remove the SQLite dependency and its build step now',
    );
    const text = 'Remove the SQLite dependency and its build step now';
    expect(result.inserted.map((span) => text.slice(span.start, span.end))).toEqual(['and its build step']);
    expect(result.removed).toEqual(['old']);
  });

  it('maps spans onto the rendered text, skipping extra text such as a code label', () => {
    const plain = 'const a = 1;';
    const inserted = [{ start: 6, end: 7 }];
    expect(mapSpans(plain, inserted, plain)).toEqual(inserted);
    const rendered = 'TypeScript\nconst a = 1;';
    const mapped = mapSpans(plain, inserted, rendered);
    expect(mapped.map((span) => rendered.slice(span.start, span.end))).toEqual(['a']);
    // Words with only whitespace between them stay one span; a missing word is left out.
    const words = mapSpans('new words here', [{ start: 0, end: 9 }], 'xx new\nwords here');
    expect(words).toEqual([{ start: 3, end: 12 }]);
    expect(mapSpans('gone word', [{ start: 0, end: 4 }], 'word')).toEqual([]);
  });
});

describe('annotations of the old version (WP-130 §2)', () => {
  const oldText = lines('## Plan', '', '- Create hello.txt', '- Reply with IMPLEMENTED', '- Drop the cache');
  const newText = lines('## Plan', '', '- Create hello.txt in the project root', '- Reply with IMPLEMENTED');
  const changes = comparePlans(oldText, newText);

  it('carryOf: unchanged, changed, removed, unknown block', () => {
    expect(carryOf(changes.comparison, samplePlanAnnotation({ block: 2 }))).toEqual({
      status: 'unchanged',
      block: 2,
    });
    expect(carryOf(changes.comparison, samplePlanAnnotation({ block: 1 }))).toEqual({
      status: 'changed',
      block: 1,
    });
    expect(carryOf(changes.comparison, samplePlanAnnotation({ block: 3 }))).toEqual({
      status: 'removed',
      block: 3,
    });
    expect(carryOf(changes.comparison, samplePlanAnnotation({ block: 9 }))).toBeNull();
  });

  it('carryAnchor keeps the quote while the new block has it; a comment falls back to the whole block', () => {
    const quoted = { kind: 'comment', quote: 'hello.txt', prefix: 'Create ', suffix: '' } as const;
    expect(carryAnchor(quoted, 'unchanged', 'ignored')).toEqual({
      quote: 'hello.txt',
      prefix: 'Create ',
      suffix: '',
    });
    expect(carryAnchor(quoted, 'changed', '- Create hello.txt in the project root')).toEqual({
      quote: 'hello.txt',
      prefix: 'Create ',
      suffix: ' in the project root',
    });
    expect(
      carryAnchor(
        { kind: 'comment', quote: 'world.txt', prefix: '', suffix: '' },
        'changed',
        '- Create hello.txt',
      ),
    ).toEqual({
      quote: '',
      prefix: '',
      suffix: '',
    });
    expect(carryAnchor(quoted, 'removed', '')).toBeNull();
  });

  it('WP-130 review: a strike or a replacement never widens to the whole block', () => {
    const lost = { quote: 'world.txt', prefix: '', suffix: '' };
    // The quote is gone from the changed block: nothing to take over (not the whole passage).
    expect(carryAnchor({ kind: 'strike', ...lost }, 'changed', '- Create hello.txt')).toBeNull();
    expect(carryAnchor({ kind: 'replace', ...lost }, 'changed', '- Create hello.txt')).toBeNull();
    // Still there: the same passage.
    expect(
      carryAnchor(
        { kind: 'replace', quote: 'hello.txt', prefix: '', suffix: '' },
        'changed',
        '- Create hello.txt now',
      ),
    ).toEqual({
      quote: 'hello.txt',
      prefix: 'Create ',
      suffix: ' now',
    });
    // A strike of a whole passage stays one; a replacement of a whole passage does not exist.
    const whole = { quote: '', prefix: '', suffix: '' };
    expect(carryAnchor({ kind: 'strike', ...whole }, 'changed', '- Create hello.txt')).toEqual(whole);
    expect(carryAnchor({ kind: 'strike', ...whole }, 'unchanged', '- Create hello.txt')).toEqual(whole);
    expect(carryAnchor({ kind: 'replace', ...whole }, 'unchanged', '- Create hello.txt')).toBeNull();
    expect(carryAnchor({ kind: 'replace', ...whole }, 'changed', '- Create hello.txt')).toBeNull();
  });

  it('isCarried: the same kind, comment and quote on the target block', () => {
    const old = samplePlanAnnotation({ block: 1, quote: 'hello.txt', comment: 'Name? ' });
    const existing = [samplePlanAnnotation({ id: 'pa_new', block: 1, quote: 'hello.txt', comment: 'Name?' })];
    expect(isCarried(existing, old, 1, { quote: 'hello.txt', prefix: '', suffix: '' })).toBe(true);
    expect(isCarried(existing, old, 2, { quote: 'hello.txt', prefix: '', suffix: '' })).toBe(false);
    expect(isCarried(existing, old, 1, { quote: '', prefix: '', suffix: '' })).toBe(false);
  });
});
