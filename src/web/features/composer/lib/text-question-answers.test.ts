import { describe, expect, it } from 'vitest';
import { sampleTextQuestion, sampleUuid } from '@shared/samples';
import { textQuestionIdOf, type TextQuestion } from '@shared/text-questions';
import { translate, type TranslationKey, type TranslationParams } from '@web/i18n';
import {
  ANSWER_QUOTE_CHARS,
  answerCounts,
  buildAnswerBlock,
  sendGuard,
  sendGuardTitle,
} from './text-question-answers';

const t = (key: TranslationKey, params?: TranslationParams) => translate('en', key, params);

function question(number: number, p: Partial<TextQuestion> = {}): TextQuestion {
  return sampleTextQuestion({
    id: textQuestionIdOf('it_answer', number),
    number,
    itemId: 'it_answer',
    text: `Question ${String(number)}?`,
    ...p,
  });
}

function passage(number: number, p: Partial<TextQuestion> = {}): TextQuestion {
  return question(number, {
    id: `qp_${String(number).padStart(32, '0')}`,
    source: 'passage',
    kind: 'passage',
    text: `Passage ${String(number)}.`,
    ...p,
  });
}

describe('buildAnswerBlock', () => {
  it('is null without an answer to send', () => {
    expect(buildAnswerBlock([question(1), question(2)], 'hello', t)).toBeNull();
    expect(buildAnswerBlock([], '', t)).toBeNull();
  });

  it('builds the sections in their order, sorted by number, without empty sections', () => {
    const block = buildAnswerBlock(
      [
        question(3),
        question(2, { answer: 'No.' }),
        passage(5, { answer: 'Keep it.' }),
        question(1, { answer: 'Yes,\nbut later.' }),
        question(4, { dismissed: true, answer: 'hidden' }),
        passage(6),
      ],
      '  and one more thing  ',
      t,
    );
    expect(block?.text).toBe(
      [
        'Answers to your questions:',
        '',
        '1. > Question 1?',
        '   Yes,',
        '   but later.',
        '',
        '2. > Question 2?',
        '   No.',
        '',
        'On other passages of your answer:',
        '',
        '5. > Passage 5.',
        '   Keep it.',
        '',
        'Not answered yet:',
        '3. > Question 3?',
        '',
        'Also:',
        'and one more thing',
      ].join('\n'),
    );
    expect(block?.ids).toEqual([
      textQuestionIdOf('it_answer', 1),
      textQuestionIdOf('it_answer', 2),
      passage(5).id,
    ]);
  });

  it('leaves out entries already queued and indents by the width of the number', () => {
    const block = buildAnswerBlock(
      [
        question(12, { answer: 'line one\r\n\r\nline two  ' }),
        question(13, { answer: 'sent', pendingPrompt: sampleUuid(1) }),
      ],
      '',
      t,
    );
    expect(block?.text).toBe(
      ['Answers to your questions:', '', '12. > Question 12?', '    line one', '', '    line two'].join('\n'),
    );
    expect(block?.ids).toEqual([textQuestionIdOf('it_answer', 12)]);
  });

  it('quotes a question on one line, clipped', () => {
    const long = `${'word '.repeat(100)}\nend?`;
    const block = buildAnswerBlock([question(1, { text: long, answer: 'ok' })], '', t);
    const quoteLine = block?.text.split('\n')[2] ?? '';
    expect(quoteLine.startsWith('1. > word word')).toBe(true);
    expect(quoteLine.endsWith('…')).toBe(true);
    expect(quoteLine.length).toBeLessThanOrEqual('1. > '.length + ANSWER_QUOTE_CHARS);
  });

  it('starts with the passages when only passages are answered', () => {
    const block = buildAnswerBlock([passage(1, { answer: 'Fine.' })], '', t);
    expect(block?.text).toBe(
      ['On other passages of your answer:', '', '1. > Passage 1.', '   Fine.'].join('\n'),
    );
  });
});

describe('answerCounts', () => {
  it('counts open detected questions without queued ones; passages only as sendable', () => {
    expect(
      answerCounts([
        question(1, { answer: 'yes' }),
        question(2),
        question(3, { dismissed: true }),
        question(4, { answer: 'queued', pendingPrompt: sampleUuid(2) }),
        passage(5, { answer: 'ok' }),
        passage(6),
      ]),
    ).toEqual({ total: 2, answered: 1, unanswered: 1, sendable: 2 });
  });
});

describe('sendGuard', () => {
  const counts = (unanswered: number, sendable: number) => ({
    total: unanswered + sendable,
    answered: sendable,
    unanswered,
    sendable,
  });

  it('sends as before when nothing is open or answered', () => {
    for (const kind of ['message', 'command', 'exit'] as const) {
      expect(sendGuard(counts(0, 0), kind)).toEqual({ action: 'send' });
    }
  });

  it('combines a message when every question is answered', () => {
    expect(sendGuard(counts(0, 2), 'message')).toEqual({ action: 'combine' });
  });

  it('asks before a command or the exit, even when everything is answered', () => {
    expect(sendGuard(counts(0, 2), 'command')).toEqual({ action: 'ask', variant: 'command' });
    expect(sendGuard(counts(1, 0), 'command')).toEqual({ action: 'ask', variant: 'command' });
    expect(sendGuard(counts(0, 1), 'exit')).toEqual({ action: 'ask', variant: 'exit' });
  });

  it('asks before a message with open questions', () => {
    expect(sendGuard(counts(2, 1), 'message')).toEqual({ action: 'ask', variant: 'answered' });
    expect(sendGuard(counts(2, 0), 'message')).toEqual({ action: 'ask', variant: 'unanswered' });
  });
});

describe('sendGuardTitle', () => {
  it('names answered, open and unsent', () => {
    expect(sendGuardTitle({ total: 4, answered: 2, unanswered: 2, sendable: 2 }, t)).toBe(
      t('composer.textQuestions.guard.titleAnswered', { answered: 2, total: 4 }),
    );
    expect(sendGuardTitle({ total: 3, answered: 0, unanswered: 3, sendable: 0 }, t)).toBe(
      t('composer.textQuestions.guard.titleOpen', { count: 3 }),
    );
    expect(sendGuardTitle({ total: 0, answered: 0, unanswered: 0, sendable: 1 }, t)).toBe(
      t('composer.textQuestions.guard.titleUnsent', { count: 1 }),
    );
  });
});
