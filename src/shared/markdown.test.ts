import { describe, expect, it } from 'vitest';
import {
  atxHeadingOf,
  CHECKPOINT_SECTION_NAMES,
  clipText,
  closesFence,
  headingOf,
  NONE_ENTRY,
  normalizeSectionName,
  openingFence,
  plainInline,
} from './markdown';

// `splitMarkdownBlocks` keeps its tests next to the transcript renderer that uses it
// (`web/features/transcript/lib/lib.test.ts`); the plan modules test the rest of their behaviour.

describe('plainInline, headingOf (moved from web/lib, WP-93)', () => {
  it('headingOf and plainInline', () => {
    expect(headingOf('## Part `A` **now** ##')).toEqual({ level: 2, text: 'Part A now' });
    expect(headingOf('#hashtag')).toBeNull();
    expect(plainInline('see [docs](https://x.example) and _this_')).toBe('see docs and this');
    // An underscore inside a word and a lone star are no emphasis.
    expect(plainInline('Update config_file and run_tests, 2 * 3 = 6')).toBe(
      'Update config_file and run_tests, 2 * 3 = 6',
    );
    expect(plainInline('**bold** *it* __b__ ~~gone~~ `code`')).toBe('bold it b gone code');
    // WP-140 live check: code spans keep their text – no emphasis inside them.
    expect(plainInline('Prints `__file__` and `*args`, then **`_x_`**')).toBe(
      'Prints __file__ and *args, then _x_',
    );
  });

  it('atxHeadingOf keeps the raw inline Markdown (WP-159)', () => {
    expect(atxHeadingOf('### Offene **Fragen** ###')).toEqual({ level: 3, content: 'Offene **Fragen**' });
    expect(atxHeadingOf('    # indented code')).toBeNull();
    expect(atxHeadingOf('#')).toEqual({ level: 1, content: '' });
  });

  it('clipText cuts with an ellipsis', () => {
    expect(clipText('short', 10)).toBe('short');
    expect(clipText('a long sentence here', 8)).toBe('a long…');
    expect(clipText('a long sentence here', 8)).toHaveLength(7);
  });
});

describe('code fences', () => {
  it('opens and closes with CommonMark lengths', () => {
    expect(openingFence('```ts')).toEqual({ char: '`', length: 3 });
    expect(openingFence('   ~~~~')).toEqual({ char: '~', length: 4 });
    expect(openingFence('    ```')).toBeNull();
    expect(openingFence('``` a`b')).toBeNull();
    expect(closesFence('````', { char: '`', length: 3 })).toBe(true);
    expect(closesFence('``', { char: '`', length: 3 })).toBe(false);
    expect(closesFence('~~~', { char: '`', length: 3 })).toBe(false);
  });
});

describe('section names (moved from web/lib/plan-checkpoints, WP-140 §3)', () => {
  it('normalizes numbering, emoji, connectors and punctuation', () => {
    expect(normalizeSectionName('2.1 ✅ Annahmen + offene Fragen:')).toBe('annahmen and offene fragen');
    expect(normalizeSectionName('Grundlagen')).toBe('grundlagen');
  });

  it('lists only normalized names', () => {
    for (const names of Object.values(CHECKPOINT_SECTION_NAMES)) {
      for (const name of names) expect(normalizeSectionName(name)).toBe(name);
    }
  });

  it.each(['Keine.', 'None so far', 'Keine offenen Fragen.', 'n/a', '–', 'Nothing at the moment'])(
    'NONE_ENTRY matches "%s"',
    (text) => {
      expect(NONE_ENTRY.test(text)).toBe(true);
    },
  );

  it.each(['Keine Ahnung, was du willst', 'None of the options fit – which one?', 'Nein'])(
    'NONE_ENTRY leaves "%s"',
    (text) => {
      expect(NONE_ENTRY.test(text)).toBe(false);
    },
  );
});
