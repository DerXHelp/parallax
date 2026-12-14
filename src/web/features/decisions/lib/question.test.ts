import { describe, expect, it } from 'vitest';
import { sampleDecisions } from '@shared/samples';
import {
  answerSummary,
  buildQuestionAnswer,
  draftAnswers,
  EMPTY_DRAFT,
  nextOpenQuestion,
  optionDisplay,
  optionIndexOfKey,
  previewOptionIndex,
  questionPrimary,
  type Question,
  type QuestionDraft,
} from './question';

const draft = (p: Partial<QuestionDraft> = {}): QuestionDraft => ({ ...EMPTY_DRAFT, ...p });
const answered = draft({ selected: ['x'] });

describe('buildQuestionAnswer', () => {
  const { questions } = sampleDecisions.question();
  it('returns null while a question is unanswered', () => {
    expect(buildQuestionAnswer(questions, [])).toBeNull();
    expect(buildQuestionAnswer(questions, [draft({ other: true, otherText: '  ' })])).toBeNull();
  });

  it('trims texts and ignores other text that is not chosen', () => {
    expect(
      buildQuestionAnswer(questions, [draft({ selected: ['Blue'], otherText: 'x', notes: ' n ' })]),
    ).toEqual({
      behavior: 'answer',
      answers: [
        { question: 'Which color should the button be?', selected: ['Blue'], otherText: null, notes: 'n' },
      ],
    });
  });
});

describe('optionDisplay', () => {
  it('turns a trailing "(Recommended)" or "(Empfohlen)" into a badge', () => {
    expect(optionDisplay('JSON files (Recommended)')).toEqual({ text: 'JSON files', recommended: true });
    expect(optionDisplay('JSON-Dateien (empfohlen) ')).toEqual({ text: 'JSON-Dateien', recommended: true });
  });

  it('keeps every other label as it is', () => {
    expect(optionDisplay('Recommended (by the team) setup')).toEqual({
      text: 'Recommended (by the team) setup',
      recommended: false,
    });
    expect(optionDisplay('(Recommended)')).toEqual({ text: '(Recommended)', recommended: false });
  });
});

describe('draftAnswers and answerSummary', () => {
  const question: Question = {
    question: 'Which checks?',
    header: 'Checks',
    multiSelect: true,
    options: [
      { label: 'Typecheck (Recommended)', description: '', preview: null },
      { label: 'Lint', description: '', preview: null },
      { label: 'Tests', description: '', preview: null },
    ],
  };

  it('lists the chosen options in option order (as shown) and then the "Other" text', () => {
    expect(
      draftAnswers(
        question,
        draft({ selected: ['Tests', 'Typecheck (Recommended)'], other: true, otherText: ' knip ' }),
      ),
    ).toEqual(['Typecheck', 'Tests', 'knip']);
    expect(draftAnswers(question, draft({ otherText: 'ignored' }))).toEqual([]);
  });

  it('shows the first two and counts the rest', () => {
    expect(answerSummary(['a', 'b', 'c', 'd'])).toEqual({ shown: ['a', 'b'], more: 2 });
    expect(answerSummary(['a'])).toEqual({ shown: ['a'], more: 0 });
  });
});

describe('nextOpenQuestion and questionPrimary', () => {
  it('finds the next open question after the shown one, then from the start', () => {
    expect(nextOpenQuestion([EMPTY_DRAFT, answered, EMPTY_DRAFT], 1)).toBe(2);
    expect(nextOpenQuestion([EMPTY_DRAFT, answered, answered], 2)).toBe(0);
    expect(nextOpenQuestion([answered, EMPTY_DRAFT], 1)).toBeNull();
  });

  it('"Answer" when complete, "Next" once the shown question is answered, else a disabled "Answer"', () => {
    expect(questionPrimary([answered, answered], 0)).toEqual({ kind: 'answer' });
    expect(questionPrimary([answered, EMPTY_DRAFT, EMPTY_DRAFT], 0)).toEqual({ kind: 'next', index: 1 });
    expect(questionPrimary([EMPTY_DRAFT, EMPTY_DRAFT], 0)).toEqual({ kind: 'incomplete' });
    expect(questionPrimary([answered, EMPTY_DRAFT], 1)).toEqual({ kind: 'incomplete' });
    expect(questionPrimary([EMPTY_DRAFT], 0)).toEqual({ kind: 'incomplete' });
  });
});

describe('previewOptionIndex', () => {
  const question: Question = {
    question: 'Format?',
    header: '',
    multiSelect: false,
    options: [
      { label: 'A', description: '', preview: '`a`' },
      { label: 'B', description: '', preview: null },
      { label: 'C', description: '', preview: '`c`' },
    ],
  };

  it('pointer or focus first, then the chosen option, then the first', () => {
    expect(previewOptionIndex(question, draft({ selected: ['C'] }), 1)).toBe(1);
    expect(previewOptionIndex(question, draft({ selected: ['C'] }), null)).toBe(2);
    expect(previewOptionIndex(question, EMPTY_DRAFT, null)).toBe(0);
    expect(previewOptionIndex(question, EMPTY_DRAFT, 7)).toBe(0);
  });

  it('is null for a question without previews', () => {
    const plain = { ...question, options: question.options.map((option) => ({ ...option, preview: null })) };
    expect(previewOptionIndex(plain, EMPTY_DRAFT, 0)).toBeNull();
  });
});

describe('optionIndexOfKey', () => {
  const key = (
    k: string,
    p: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {},
  ) => ({
    key: k,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...p,
  });

  it('maps 1–9 without modifiers', () => {
    expect(optionIndexOfKey(key('1'))).toBe(0);
    expect(optionIndexOfKey(key('9'))).toBe(8);
    expect(optionIndexOfKey(key('0'))).toBeNull();
    expect(optionIndexOfKey(key('a'))).toBeNull();
    expect(optionIndexOfKey(key('2', { altKey: true }))).toBeNull();
    expect(optionIndexOfKey(key('2', { ctrlKey: true }))).toBeNull();
  });
});
