import { describe, expect, it } from 'vitest';
import { samplePlanAnnotation } from '@shared/samples';
import {
  checkpointAnswers,
  checkpointGroupOf,
  findPlanCheckpoints,
  normalizeSectionName,
  type PlanCheckpoint,
} from './plan-checkpoints';
import { splitPlanBlocks } from './plan-blocks';

function checkpoints(plan: string) {
  return findPlanCheckpoints(splitPlanBlocks(plan));
}

/** Group and text of every entry (with the text of the block it points at). */
function summary(plan: string): { group: string; text: string; block: string }[] {
  const blocks = splitPlanBlocks(plan);
  return findPlanCheckpoints(blocks).entries.map((entry: PlanCheckpoint) => ({
    group: entry.group,
    text: entry.text,
    block: blocks[entry.block]?.text ?? '',
  }));
}

describe('checkpointGroupOf (WP-140 §3)', () => {
  it.each([
    ['Zu entscheiden', 'decisions'],
    ['Entscheidungen', 'decisions'],
    ['Offene Entscheidungen', 'decisions'],
    ['Decisions', 'decisions'],
    ['Open decisions', 'decisions'],
    ['To decide', 'decisions'],
    ['Offene Fragen', 'questions'],
    ['Annahmen und offene Fragen', 'questions'],
    ['Offene Fragen und Annahmen', 'questions'],
    ['Offene Fragen & Annahmen', 'questions'],
    ['Annahmen / offene Fragen', 'questions'],
    ['Fragen', 'questions'],
    ['Open questions', 'questions'],
    ['Questions', 'questions'],
    ['Assumptions and open questions', 'questions'],
    ['Risiken', 'risks'],
    ['Risiken und Nebenwirkungen', 'risks'],
    ['Risks', 'risks'],
  ] as const)('"%s" → %s', (heading, group) => {
    expect(checkpointGroupOf(heading)).toBe(group);
  });

  it.each([
    ['3. Risiken', 'risks'],
    ['3) Risks', 'risks'],
    ['III. Risiken', 'risks'],
    ['B: Offene Fragen', 'questions'],
    ['⚠️ Risiken', 'risks'],
    ['❓ Open questions', 'questions'],
    ['Risiken:', 'risks'],
    ['RISIKEN', 'risks'],
    ['offene fragen', 'questions'],
    ['Zu entscheiden 🧭', 'decisions'],
    ['Offene Fragen (bitte beantworten)', 'questions'],
    ['Risks (3)', 'risks'],
    // WP-140 review: punctuation after the remark.
    ['Offene Fragen (bitte beantworten):', 'questions'],
    ['Risks (3) –', 'risks'],
    ['Open questions [please answer].', 'questions'],
    ['  Open   Questions  ', 'questions'],
  ] as const)('tolerates "%s" → %s', (heading, group) => {
    expect(checkpointGroupOf(heading)).toBe(group);
  });

  it.each([
    'Risikoanalyse des Codes',
    'Risikoanalyse',
    'Getroffene Entscheidungen',
    'Design decisions',
    'Fragestellung',
    'Annahmen',
    'Prüfung',
    'Plan',
    'Mix: Risks and costs',
    'Häufige Fragen zur Migration',
  ])('"%s" is no checkpoint section', (heading) => {
    expect(checkpointGroupOf(heading)).toBeNull();
  });

  it('normalizes numbering, emoji, connectors and punctuation', () => {
    expect(normalizeSectionName('2.1 ✅ Annahmen + offene Fragen:')).toBe('annahmen and offene fragen');
    expect(normalizeSectionName('Grundlagen')).toBe('grundlagen');
  });
});

describe('findPlanCheckpoints (WP-140 §3)', () => {
  it('takes the top-level items of each section, with their blocks', () => {
    const plan = [
      '# Rollout',
      '',
      'Intro about the risks of the rollout.',
      '',
      '## Zu entscheiden',
      '',
      '- Datenbank: **Postgres** oder SQLite?',
      '  - Postgres: needs a server',
      '  - SQLite: one file',
      '',
      '## Offene Fragen',
      '',
      '1. Ich nehme an, dass `main` geschützt ist – stimmt das?',
      '2. Soll der Export bleiben?',
      '',
      '## Risiken',
      '',
      '- Daten gehen verloren',
      '',
      '## Prüfung',
      '',
      '- `pnpm check`',
    ].join('\n');
    expect(summary(plan)).toEqual([
      {
        group: 'decisions',
        text: 'Datenbank: Postgres oder SQLite?',
        block: '- Datenbank: **Postgres** oder SQLite?\n  - Postgres: needs a server\n  - SQLite: one file',
      },
      {
        group: 'questions',
        text: 'Ich nehme an, dass main geschützt ist – stimmt das?',
        block: '1. Ich nehme an, dass `main` geschützt ist – stimmt das?',
      },
      { group: 'questions', text: 'Soll der Export bleiben?', block: '2. Soll der Export bleiben?' },
      { group: 'risks', text: 'Daten gehen verloren', block: '- Daten gehen verloren' },
    ]);
    expect(checkpoints(plan).counts).toEqual({ decisions: 1, questions: 2, risks: 1 });
  });

  it('points every entry at the block the plan tab renders (and its heading)', () => {
    const plan = '# T\n\n## Risks\n\n- one\n- two\n\n## Next\n\ntext\n';
    const blocks = splitPlanBlocks(plan);
    const found = findPlanCheckpoints(blocks).entries;
    expect(found.map((entry) => [entry.block, entry.heading])).toEqual([
      [2, 1],
      [3, 1],
    ]);
    expect(blocks[1]?.text).toBe('## Risks');
    expect(blocks[3]?.text).toBe('- two');
  });

  it('uses paragraphs when a section has no list – no code, table or rule', () => {
    const plan = [
      '## Open questions',
      '',
      'Should the cache survive a restart?',
      '',
      '```ts',
      'const cache = new Map();',
      '```',
      '',
      '| a | b |',
      '|---|---|',
      '',
      '---',
      '',
      'Who owns the migration?',
    ].join('\n');
    expect(summary(plan).map((entry) => entry.text)).toEqual([
      'Should the cache survive a restart?',
      'Who owns the migration?',
    ]);
  });

  it('prefers the items over an intro paragraph', () => {
    const plan = '## Risiken\n\nZwei Punkte:\n\n- A\n- B\n';
    expect(summary(plan).map((entry) => entry.text)).toEqual(['A', 'B']);
  });

  it('a section runs through deeper headings and ends at one of the same or a higher level', () => {
    const plan = [
      '## Risks',
      '### Data',
      '- Loss on crash',
      '### Speed',
      '- Slow start',
      '## Steps',
      '- Not a risk',
      '# Appendix',
      '- Not a risk either',
    ].join('\n');
    expect(summary(plan).map((entry) => entry.text)).toEqual(['Loss on crash', 'Slow start']);
  });

  it('a matching heading inside another section starts its own section', () => {
    const plan = '## Offene Fragen\n- Frage A\n### Risiken\n- Risiko B\n';
    expect(summary(plan).map((entry) => [entry.group, entry.text])).toEqual([
      ['questions', 'Frage A'],
      ['risks', 'Risiko B'],
    ]);
  });

  it('collects several sections of one group in plan order', () => {
    const plan = '## Fragen\n- Eins\n## Plan\n- x\n## Open questions\n- Two\n';
    expect(summary(plan).map((entry) => entry.text)).toEqual(['Eins', 'Two']);
    expect(checkpoints(plan).counts.questions).toBe(2);
  });

  it('never takes a word in running text or a heading that only resembles a section', () => {
    const plan = [
      '# Plan',
      '',
      'Risiken: keine. Offene Fragen gibt es nicht.',
      '',
      '- Risikoanalyse des Codes',
      '',
      '## Risikoanalyse des Codes',
      '',
      '- Not a checkpoint',
      '',
      '**Risiken**',
      '',
      '- Bold is no heading',
    ].join('\n');
    expect(checkpoints(plan).entries).toEqual([]);
  });

  it('a section that says there is nothing has no entries', () => {
    const plan = [
      '## Offene Fragen',
      'Keine.',
      '## Risks',
      '- None so far.',
      '## Zu entscheiden',
      'Keine offenen Entscheidungen.',
      '## Risiken',
      '- Keine Tests für den Export vorhanden',
    ].join('\n');
    expect(summary(plan).map((entry) => entry.text)).toEqual(['Keine Tests für den Export vorhanden']);
  });

  it('strips list and task marks, keeps the first paragraph of an item', () => {
    const plan = '## Questions\n\n- [ ] Use `zod`?\n  It is already a dependency.\n\n  More detail.\n';
    expect(summary(plan).map((entry) => entry.text)).toEqual(['Use zod? It is already a dependency.']);
  });

  it('a plan without checkpoint headings has none', () => {
    expect(checkpoints('## Plan\n- Create hello.txt\n- Reply with IMPLEMENTED\n')).toEqual({
      entries: [],
      counts: { decisions: 0, questions: 0, risks: 0 },
    });
  });
});

describe('checkpointAnswers', () => {
  it('counts the comments on the entry block, not strikes or other blocks', () => {
    const answer = samplePlanAnnotation({ id: 'pa_a', block: 4, quote: '', comment: 'Answer: Postgres' });
    const strike = samplePlanAnnotation({ id: 'pa_s', block: 4, kind: 'strike', comment: '' });
    const other = samplePlanAnnotation({ id: 'pa_o', block: 5, comment: 'Elsewhere' });
    expect(checkpointAnswers([answer, strike, other], { block: 4 })).toEqual([answer]);
  });
});
