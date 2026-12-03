import { describe, expect, it } from 'vitest';
import { sampleModelOption, samplePlanFinding, samplePlanReview } from '@shared/samples';
import { splitPlanBlocks } from '@web/lib/plan-blocks';
import { DEMO_PLAN } from './demo-data';
import {
  findingAnchor,
  findingAnnotation,
  findingMarks,
  findingQuoteText,
  reviewTextParts,
  reviewCardStatus,
  reviewModelChoices,
  reviewModelLabel,
  reviewModelName,
  sessionReviewModel,
  sortFindings,
} from './plan-review';

const BLOCKS = splitPlanBlocks(DEMO_PLAN);

describe('findingAnchor (WP-141): the Markdown quote in the rendered plan', () => {
  it('finds the block whose Markdown holds the quote and anchors its rendered text', () => {
    expect(findingAnchor(BLOCKS, 'Add `JsonStore<T>` (temp file + rename')).toEqual({
      block: 2,
      quote: 'Add JsonStore<T> (temp file + rename',
      prefix: '',
      suffix: ', retry on EPERM)',
      found: 'quote',
    });
    // Further inside a block: the text before it is the prefix.
    expect(findingAnchor(BLOCKS, 'retry on `EPERM`')).toMatchObject({
      block: 2,
      quote: 'retry on EPERM',
      prefix: 'onStore<T> (temp file + rename, ',
      suffix: ')',
    });
  });

  it('drops list and heading marks the reviewer copied along', () => {
    expect(findingAnchor(BLOCKS, '3. Remove the SQLite dependency')).toMatchObject({
      block: 4,
      quote: 'Remove the SQLite dependency',
      suffix: ' and its build step',
    });
    expect(findingAnchor(BLOCKS, '## Risks')).toMatchObject({ block: 5, quote: 'Risks', found: 'quote' });
    expect(findingAnchor(BLOCKS, '- Old files without `schemaVersion`')).toMatchObject({
      block: 7,
      quote: 'Old files without schemaVersion',
    });
  });

  it('a quote cut inside a code span still finds its words', () => {
    expect(findingAnchor(BLOCKS, 'Migrate `sessions.json` to `schemaVersion')).toMatchObject({
      block: 3,
      quote: 'Migrate sessions.json to schemaVersion',
      found: 'quote',
    });
  });

  it('code of a fence is quoted as it stands', () => {
    expect(findingAnchor(BLOCKS, 'await store.write({ schemaVersion: 1, entries: [] });')).toMatchObject({
      block: 9,
      quote: 'await store.write({ schemaVersion: 1, entries: [] });',
      found: 'quote',
    });
  });

  it('whitespace differences still find the passage', () => {
    expect(findingAnchor(BLOCKS, 'Remove  the SQLite\ndependency')).toMatchObject({
      block: 4,
      quote: 'Remove the SQLite dependency',
      found: 'quote',
    });
    // The block holds it, its rendered text not (a table row): the whole block.
    const table = splitPlanBlocks('# T\n\n| a | b |\n|---|---|\n| x | y |');
    expect(findingAnchor(table, '| x | y |')).toMatchObject({ block: 1, quote: '', found: 'block' });
  });

  it('no quote or a quote that is not in the plan: the title, whole passage', () => {
    const title = { block: 0, quote: '', prefix: '', suffix: '', found: 'none' };
    expect(findingAnchor(BLOCKS, '')).toEqual(title);
    expect(findingAnchor(BLOCKS, '   ')).toEqual(title);
    expect(findingAnchor(BLOCKS, 'Use PostgreSQL instead')).toEqual(title);
    expect(findingAnchor([], 'anything')).toEqual(title);
  });
});

describe('findingAnnotation (WP-141): "Adopt"', () => {
  it('a comment with the finding text at the place', () => {
    const finding = samplePlanFinding({ quote: 'Remove the SQLite dependency', comment: '  Keep it.  ' });
    expect(findingAnnotation(BLOCKS, finding, 'pa_1', '2026-12-03T10:00:00.000Z')).toEqual({
      id: 'pa_1',
      kind: 'comment',
      block: 4,
      quote: 'Remove the SQLite dependency',
      prefix: '',
      suffix: ' and its build step',
      comment: 'Keep it.',
      replacement: '',
      createdAt: '2026-12-03T10:00:00.000Z',
    });
    expect(findingAnnotation(BLOCKS, samplePlanFinding({ quote: '' }), 'pa_2', 'x')).toMatchObject({
      block: 0,
      quote: '',
    });
  });
});

describe('findingQuoteText (WP-141 review): the quote as the list shows it', () => {
  it('reads as plain text: inline marks and line marks go, lines join', () => {
    expect(findingQuoteText('Create `hello.txt` with the content `hello`.')).toBe(
      'Create hello.txt with the content hello.',
    );
    expect(findingQuoteText('1. Add **atomic** writes\n2. Remove [the docs](https://x.example)')).toBe(
      'Add atomic writes Remove the docs',
    );
    expect(findingQuoteText('## Steps')).toBe('Steps');
    expect(findingQuoteText('  ')).toBe('');
  });
});

describe('reviewTextParts (WP-141 live check): code spans of the verdict and comments', () => {
  it('splits at code spans; unpaired ticks and other Markdown stay text', () => {
    expect(reviewTextParts('`greet.py:1-2` has only `greet(name)`.')).toEqual([
      { code: true, text: 'greet.py:1-2' },
      { code: false, text: ' has only ' },
      { code: true, text: 'greet(name)' },
      { code: false, text: '.' },
    ]);
    expect(reviewTextParts('A ``tick ` inside`` and **bold**')).toEqual([
      { code: false, text: 'A ' },
      { code: true, text: 'tick ` inside' },
      { code: false, text: ' and **bold**' },
    ]);
    expect(reviewTextParts('one ` tick')).toEqual([{ code: false, text: 'one ` tick' }]);
    expect(reviewTextParts('')).toEqual([]);
  });
});

describe('findings: order, marks, card status', () => {
  const findings = [
    samplePlanFinding({ id: 'rf1', severity: 'low', quote: '' }),
    samplePlanFinding({ id: 'rf2', severity: 'high', quote: 'Remove the SQLite dependency' }),
    samplePlanFinding({ id: 'rf3', severity: 'medium', quote: 'not in the plan' }),
    samplePlanFinding({ id: 'rf4', severity: 'high', quote: '## Risks', state: 'adopted' }),
  ];

  it('most severe first, else in the reviewer’s order', () => {
    expect(sortFindings(findings).map((finding) => finding.id)).toEqual(['rf2', 'rf4', 'rf3', 'rf1']);
  });

  it('marks only open findings with a place in the plan', () => {
    expect(findingMarks(BLOCKS, findings)).toEqual([
      {
        id: 'rf2',
        block: 4,
        quote: 'Remove the SQLite dependency',
        prefix: '',
        suffix: ' and its build step',
        severity: 'high',
        comment: findings[1]?.comment,
      },
    ]);
  });

  it('the card names running, open findings, none and failures; nothing for a cancelled one', () => {
    expect(reviewCardStatus(null)).toBeNull();
    expect(reviewCardStatus(samplePlanReview({ state: 'running', findings: [] }))).toEqual({
      kind: 'running',
    });
    expect(reviewCardStatus(samplePlanReview({ findings }))).toEqual({ kind: 'findings', count: 3 });
    expect(reviewCardStatus(samplePlanReview({ findings: [] }))).toEqual({ kind: 'clean' });
    const handled = findings.map((finding) => ({ ...finding, state: 'dismissed' as const }));
    expect(reviewCardStatus(samplePlanReview({ findings: handled }))).toEqual({ kind: 'clean' });
    expect(reviewCardStatus(samplePlanReview({ state: 'failed' }))).toEqual({ kind: 'failed' });
    expect(reviewCardStatus(samplePlanReview({ state: 'cancelled' }))).toBeNull();
  });
});

describe('models of the review (WP-141)', () => {
  const models = [
    sampleModelOption({ value: 'default', displayName: 'Default', description: 'Recommended' }),
    sampleModelOption({ value: 'haiku', displayName: 'Haiku', description: 'Fast' }),
    sampleModelOption({ value: 'opus', displayName: 'Opus', description: 'Most capable' }),
    sampleModelOption({
      value: 'claude-sonnet-5-5',
      displayName: 'Sonnet 5.5',
      description: '',
      curated: true,
    }),
  ];

  it('the session’s model first, then the curated rows, then the rest; the default row means null', () => {
    const choices = reviewModelChoices(models, 'claude-haiku-5-5');
    expect(choices.map((choice) => [choice.model, choice.label, choice.session])).toEqual([
      ['claude-haiku-5-5', 'Haiku 5.5', true],
      ['claude-sonnet-5-5', 'Sonnet 5.5', false],
      [null, 'Default', false],
      ['haiku', 'Haiku', false],
      ['opus', 'Opus', false],
    ]);
  });

  it('no repeated entry; without a session model the CLI’s default comes first', () => {
    expect(reviewModelChoices(models, 'opus').map((choice) => choice.model)).toEqual([
      'opus',
      'claude-sonnet-5-5',
      null,
      'haiku',
    ]);
    const first = reviewModelChoices(null, null);
    expect(first).toEqual([{ key: 'cli-default', model: null, label: null, description: '', session: true }]);
    expect(reviewModelChoices(models, null).map((choice) => choice.model)).toEqual([
      null,
      'claude-sonnet-5-5',
      'haiku',
      'opus',
    ]);
  });

  it('names a model: its row, else family and version of a full id, else as given', () => {
    expect(reviewModelLabel('opus', models)).toBe('Opus');
    expect(reviewModelLabel('claude-sonnet-5-5', null)).toBe('Sonnet 5.5');
    expect(reviewModelLabel('us.anthropic.claude-opus-4-8[1m]', null)).toBe('Opus 4.8');
    expect(reviewModelLabel('claude-sonnet-4-20250514', null)).toBe('Sonnet 4');
    expect(reviewModelLabel('internal-model', null)).toBe('internal-model');
    expect(reviewModelLabel(null, models)).toBeNull();
    expect(reviewModelLabel('default', models)).toBe('default');
  });

  it('the default is the model the session runs on: its setting, else Claude’s settings, else init', () => {
    expect(sessionReviewModel('sonnet', 'opus', 'claude-haiku-5-5')).toBe('sonnet');
    // null and `default` as the setting are the CLI's default: Claude's settings, else what init said.
    expect(sessionReviewModel(null, 'opusplan', 'claude-haiku-5-5')).toBe('opusplan');
    expect(sessionReviewModel('default', 'opus', null)).toBe('opus');
    expect(sessionReviewModel('default', null, 'claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(sessionReviewModel(null, null, null)).toBeNull();
  });

  it('sends only names the command accepts', () => {
    expect(reviewModelName('sonnet[1m]')).toBe('sonnet[1m]');
    expect(reviewModelName('default')).toBeNull();
    expect(reviewModelName('-rf')).toBeNull();
    expect(reviewModelName('two words')).toBeNull();
    expect(reviewModelName(null)).toBeNull();
  });
});
