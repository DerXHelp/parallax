import type { ExtraProps } from 'react-markdown';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import { sampleId, sampleTextQuestion } from '@shared/samples';
import { textQuestionIdOf } from '@shared/text-questions';
import {
  rehypeTextQuestionMarks,
  sameTextQuestionMarks,
  textQuestionMarkOf,
  textQuestionMarksByItem,
  textQuestionMarksOf,
  type TextQuestionMark,
} from './text-question-marks';

/**
 * WP-159 §5.4 – the marks of "questions in text": which entries an item marks, and the rehype plugin
 * on hand-made hast trees (the render test through the real Markdown renderer lives in
 * features/transcript/text-questions.test.tsx).
 */

type HastElement = NonNullable<ExtraProps['node']>;
type HastContent = HastElement['children'][number];

const ITEM = 'it_answer';
const OTHER = 'it_summary';

function text(value: string): HastContent {
  return { type: 'text', value };
}

function el(
  tagName: string,
  children: HastContent[],
  properties: HastElement['properties'] = {},
): HastElement {
  return { type: 'element', tagName, properties, children };
}

function root(...children: HastContent[]): { children: HastContent[] } {
  return { children };
}

/** Compact form of a tree: marks as `[n:…]`, number buttons as `(n)`, other elements as `<tag>…</tag>`. */
function show(nodes: readonly HastContent[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.value;
      if (node.type !== 'element') return '';
      const info = textQuestionMarkOf(node);
      if (node.tagName === 'mark' && info !== null) return `[${String(info.number)}:${show(node.children)}]`;
      if (node.tagName === 'button' && info !== null)
        return `(${String(info.number)}${info.answered ? '✓' : ''})`;
      return `<${node.tagName}>${show(node.children)}</${node.tagName}>`;
    })
    .join('');
}

function mark(number: number, value: string, p: Partial<TextQuestionMark> = {}): TextQuestionMark {
  return {
    id: textQuestionIdOf(ITEM, number),
    number,
    source: 'detected',
    text: value,
    prefix: '',
    suffix: '',
    answered: false,
    ...p,
  };
}

function run(tree: { children: HastContent[] }, marks: readonly TextQuestionMark[]): string {
  rehypeTextQuestionMarks(marks)(tree);
  return show(tree.children);
}

describe('textQuestionMarksByItem', () => {
  it('marks every entry not dismissed in its item and in the items repeating it, by number', () => {
    const questions = [
      sampleTextQuestion({ id: textQuestionIdOf(ITEM, 2), number: 2, itemId: ITEM, text: 'Second?' }),
      sampleTextQuestion({
        id: textQuestionIdOf(ITEM, 1),
        number: 1,
        itemId: ITEM,
        alsoIn: [OTHER],
        text: 'First?',
      }),
      sampleTextQuestion({
        id: textQuestionIdOf(ITEM, 3),
        number: 3,
        itemId: ITEM,
        dismissed: true,
        text: 'Gone?',
      }),
      sampleTextQuestion({
        id: textQuestionIdOf(OTHER, 1),
        number: 4,
        itemId: OTHER,
        answer: 'Yes',
        text: 'Done?',
      }),
      sampleTextQuestion({
        id: sampleId('qp', 1),
        number: 5,
        source: 'passage',
        kind: 'passage',
        itemId: OTHER,
        text: 'Tell me whether',
        quote: { quote: 'Tell me whether', prefix: 'Also: ', suffix: ' it works.' },
        pendingPrompt: '00000000-0000-4000-8000-000000000001',
      }),
    ];
    const byItem = textQuestionMarksByItem(questions);
    expect(byItem.get(ITEM)?.map((entry) => [entry.number, entry.text])).toEqual([
      [1, 'First?'],
      [2, 'Second?'],
    ]);
    expect(byItem.get(OTHER)?.map((entry) => [entry.number, entry.answered])).toEqual([
      [1, false],
      [4, true],
      [5, true],
    ]);
    expect(byItem.get(OTHER)?.[2]).toMatchObject({
      source: 'passage',
      text: 'Tell me whether',
      prefix: 'Also: ',
      suffix: ' it works.',
    });
    expect(textQuestionMarksOf(questions, 'it_none')).toEqual([]);
  });

  it('sameTextQuestionMarks ignores the answer text, not whether there is one', () => {
    const a = textQuestionMarksOf([sampleTextQuestion({ answer: 'Yes' })], 'it_sample_answer');
    const b = textQuestionMarksOf([sampleTextQuestion({ answer: 'Yes, but later' })], 'it_sample_answer');
    const c = textQuestionMarksOf([sampleTextQuestion({ answer: '' })], 'it_sample_answer');
    expect(sameTextQuestionMarks(a, b)).toBe(true);
    expect(sameTextQuestionMarks(a, c)).toBe(false);
    expect(sameTextQuestionMarks(a, [])).toBe(false);
  });
});

describe('rehypeTextQuestionMarks', () => {
  it('wraps the question and puts the number right after it', () => {
    const tree = root(el('p', [text('Done. Should I deploy now? Tell me.')]));
    expect(run(tree, [mark(1, 'Should I deploy now?')])).toBe(
      '<p>Done. [1:Should I deploy now?](1) Tell me.</p>',
    );
  });

  it('reads whitespace like the detection (soft breaks, runs of spaces) and leaves the text as it is', () => {
    const tree = root(el('p', [text('Should I\n  deploy   now?')]));
    expect(run(tree, [mark(1, 'Should I deploy now?')])).toBe('<p>[1:Should I\n  deploy   now?](1)</p>');
  });

  it('takes emphasis, links and inline code it covers as a whole; wraps inside partly covered ones', () => {
    const whole = root(
      el('p', [
        text('Ok. Should I run '),
        el('code', [text('pnpm test')]),
        text(' in '),
        el('a', [text('the docs')], { href: 'https://example.com/' }),
        text('?'),
      ]),
    );
    expect(run(whole, [mark(1, 'Should I run pnpm test in the docs?')])).toBe(
      '<p>Ok. [1:Should I run <code>pnpm test</code> in <a>the docs</a>?](1)</p>',
    );
    const partly = root(el('p', [el('strong', [text('Note. Is it fine?')]), text(' Thanks.')]));
    expect(run(partly, [mark(2, 'Is it fine?')])).toBe(
      '<p><strong>Note. [2:Is it fine?](2)</strong> Thanks.</p>',
    );
    const across = root(el('p', [text('So '), el('em', [text('really, should')]), text(' I?')]));
    expect(run(across, [mark(3, 'should I?')])).toBe('<p>So <em>really, [3:should]</em>[3: I?](3)</p>');
  });

  it('several questions in one paragraph, each with its number; an answered one with a check', () => {
    const tree = root(el('p', [text('Is A ok? And B? Fine.')]));
    expect(run(tree, [mark(1, 'Is A ok?'), mark(2, 'And B?', { answered: true })])).toBe(
      '<p>[1:Is A ok?](1) [2:And B?](2✓) Fine.</p>',
    );
  });

  it('never inside code blocks or quotes; a list item, a heading and a table cell are runs of their own', () => {
    const tree = root(
      el('pre', [el('code', [text('Should I?')])]),
      el('blockquote', [el('p', [text('Should I?')])]),
      el('ul', [el('li', [text('Should I?'), el('ul', [el('li', [text('Or not?')])])])]),
      el('h2', [text('Next')]),
      el('table', [el('tr', [el('td', [text('Next')]), el('td', [text('step?')])])]),
    );
    expect(run(tree, [mark(1, 'Should I?'), mark(2, 'Or not?'), mark(3, 'Next step?')])).toBe(
      '<pre><code>Should I?</code></pre><blockquote><p>Should I?</p></blockquote>' +
        '<ul><li>[1:Should I?](1)<ul><li>[2:Or not?](2)</li></ul></li></ul><h2>Next</h2>' +
        '<table><tr><td>Next</td><td>step?</td></tr></table>',
    );
  });

  it('not found → no mark; a short question is no part of a word', () => {
    expect(run(root(el('p', [text('Something else.')])), [mark(1, 'Should I?')])).toBe(
      '<p>Something else.</p>',
    );
    expect(run(root(el('p', [text('Naja? ja?')])), [mark(1, 'ja?')])).toBe('<p>Naja? [1:ja?](1)</p>');
    expect(run(root(el('p', [text('Naja?')])), [mark(1, 'ja?')])).toBe('<p>Naja?</p>');
    // A longer one also inside a word (raw `<br>` is dropped by the renderer).
    expect(run(root(el('p', [text('FirstShould I deploy now?')])), [mark(1, 'Should I deploy now?')])).toBe(
      '<p>First[1:Should I deploy now?](1)</p>',
    );
  });

  it('every place of a repeated question; overlapping texts: the longer one wins', () => {
    const tree = root(el('p', [text('Deploy? Yes. Deploy?')]));
    expect(run(tree, [mark(1, 'Deploy?')])).toBe('<p>[1:Deploy?](1) Yes. [1:Deploy?](1)</p>');
    const overlap = root(el('p', [text('Shall we go now?')]));
    expect(run(overlap, [mark(1, 'go now?'), mark(2, 'Shall we go now?')])).toBe(
      '<p>[2:Shall we go now?](2)</p>',
    );
  });

  it('a cut question (ending in "…") is found by its start and marked to its "?"', () => {
    const long = `Should I ${'really '.repeat(80)}deploy?`;
    const cut = `${long.slice(0, LIMITS.textQuestionChars - 1).trimEnd()}…`;
    const tree = root(el('p', [text(`Before. ${long} After.`)]));
    expect(run(tree, [mark(1, cut)])).toBe(`<p>Before. [1:${long}](1) After.</p>`);
  });

  it('a passage: the place whose surroundings match best', () => {
    const tree = root(
      el('p', [text('The template is fine. Is the template also in English? The template stays.')]),
    );
    const passage = mark(4, 'template', {
      source: 'passage',
      id: sampleId('qp', 4),
      prefix: 'is fine. Is the ',
      suffix: ' also in',
    });
    expect(run(tree, [passage])).toBe(
      '<p>The template is fine. Is the [4:template](4) also in English? The template stays.</p>',
    );
  });

  it('an image counts by its alt text and goes into the mark as a whole; no marks → the tree stays', () => {
    const image = el('img', [], { alt: 'chart', src: 'https://example.com/x.png' });
    const tree = root(el('p', [text('Is the '), image, text(' right?')]));
    expect(run(tree, [mark(1, 'Is the chart right?')])).toBe('<p>[1:Is the <img></img> right?](1)</p>');
    const untouched = root(el('p', [text('Is it?')]));
    expect(run(untouched, [])).toBe('<p>Is it?</p>');
  });

  it('the elements carry the entry; other elements carry none', () => {
    const tree = root(el('p', [text('Is it?')]));
    rehypeTextQuestionMarks([
      mark(7, 'Is it?', { source: 'passage', id: sampleId('qp', 7), answered: true }),
    ])(tree);
    const paragraph = tree.children[0];
    const [marked, button] = paragraph?.type === 'element' ? paragraph.children : [];
    expect(marked?.type === 'element' ? textQuestionMarkOf(marked) : null).toEqual({
      id: sampleId('qp', 7),
      number: 7,
      source: 'passage',
      answered: true,
    });
    expect(button?.type === 'element' ? [button.tagName, button.children.length] : null).toEqual([
      'button',
      0,
    ]);
    expect(textQuestionMarkOf(el('span', []))).toBeNull();
    expect(textQuestionMarkOf(undefined)).toBeNull();
  });
});
