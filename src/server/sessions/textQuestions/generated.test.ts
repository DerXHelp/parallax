import { describe, expect, it } from 'vitest';
import { sampleItems } from '@shared/samples';
import { CONTINUE_PROMPT } from '../continuePlan';
import { freshContextPrompt, implementPlanPrompt } from '../summary';
import { GENERATED_CONTINUE_TEXT, looksGeneratedPrompt } from './generated';

function message(text: string, slashCommand: string | null = null) {
  return sampleItems.userMessage({ text: { text, truncated: null }, slashCommand });
}

describe('looksGeneratedPrompt (WP-159 §4.1, window scan after a restart)', () => {
  it("keeps the text of Parallax' continue prompt", () => {
    expect(GENERATED_CONTINUE_TEXT).toBe(CONTINUE_PROMPT);
  });

  it("recognizes Parallax' own prompts", () => {
    expect(looksGeneratedPrompt(message(CONTINUE_PROMPT))).toBe(true);
    expect(looksGeneratedPrompt(message(freshContextPrompt(null, 'The plan')))).toBe(true);
    expect(looksGeneratedPrompt(message(freshContextPrompt('C:\\plans\\p.md', 'The plan')))).toBe(true);
    expect(looksGeneratedPrompt(message(implementPlanPrompt(null, 'The plan')))).toBe(true);
    expect(looksGeneratedPrompt(message(implementPlanPrompt('C:\\plans\\p.md', 'The plan')))).toBe(true);
    expect(looksGeneratedPrompt(message('/rename New title', '/rename'))).toBe(true);
  });

  it("does not take the user's own messages for them", () => {
    expect(looksGeneratedPrompt(message('continue with the tests'))).toBe(false);
    expect(looksGeneratedPrompt(message('Implement the plan in a\nsecond line'))).toBe(false);
    expect(looksGeneratedPrompt(message('/compact', '/compact'))).toBe(false);
    expect(looksGeneratedPrompt(message('Yes, do it.'))).toBe(false);
  });
});
