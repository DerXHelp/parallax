import { describe, expect, it } from 'vitest';
import { detectTextQuestions, mergeDetectedTextQuestions } from '@shared/text-questions';
import {
  FAKE_TEXT_QUESTIONS_ANSWER,
  FAKE_TEXT_QUESTIONS_EXPECTED,
  FAKE_TEXT_QUESTIONS_INTERIM,
} from './textQuestions';

describe('fake:rueckfragen (WP-159)', () => {
  it('its texts give exactly the expected list (the repeat is one entry in both items)', () => {
    const merged = mergeDetectedTextQuestions([
      { itemId: 'interim', questions: detectTextQuestions(FAKE_TEXT_QUESTIONS_INTERIM) },
      { itemId: 'answer', questions: detectTextQuestions(FAKE_TEXT_QUESTIONS_ANSWER) },
    ]);
    expect(merged.truncated).toBe(false);
    expect(merged.questions.map((q) => ({ text: q.text, section: q.section, kind: q.kind }))).toEqual(
      FAKE_TEXT_QUESTIONS_EXPECTED.map((q) => ({ ...q })),
    );
    expect(merged.questions[0]).toMatchObject({ itemId: 'interim', alsoIn: ['answer'] });
  });

  it('skips the quoted question, the quote block and the code block', () => {
    const texts = detectTextQuestions(FAKE_TEXT_QUESTIONS_ANSWER).map((q) => q.text);
    expect(texts.some((text) => text.includes('Wirklich senden'))).toBe(false);
    expect(texts.some((text) => text.includes('zitiert'))).toBe(false);
    expect(texts.some((text) => text.includes('Weiter'))).toBe(false);
  });
});
