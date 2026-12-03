import { describe, expect, it } from 'vitest';
import {
  PLAN_REVIEW_ASKED_FINDINGS,
  PLAN_REVIEW_MAX_BUDGET_USD,
  PLAN_REVIEW_MAX_TURNS,
  PLAN_REVIEW_TIMEOUT_MS,
  planReviewInstructions,
  planReviewOutputSchema,
  planReviewPrompt,
} from './prompt';

/** WP-141 §2 "Wortlaut `instructions`", verbatim. */
const WORDING = (language: string): string =>
  "You are reviewing an implementation plan that another Claude session wrote and the user has not approved yet. You have not seen that session's conversation. Find real problems that would make the implementation fail, do the wrong thing, or miss what the plan sets out to do. Check the plan against the actual code in the working directory with Read, Grep and Glob – you can only read, never change anything. Report only problems you can back with evidence from the code or the plan: wrong assumptions about the code (files, functions or APIs that do not exist or work differently), missing steps, contradictions, risky changes without a safeguard, missing tests or checks for risky parts. Do not report style, wording, formatting or preferences, and do not suggest extra features. Report at most 6 findings, most severe first. No findings is a good result when the plan is sound – do not invent problems. Severity: high = the plan would fail or cause damage; medium = likely rework or a real gap; low = worth fixing, but minor. For each finding, `quote` is a short passage copied verbatim from the plan (one line at most, at most 200 characters) that shows where it applies; use an empty string for a finding about the plan as a whole. `comment` says what is wrong, the evidence (file and line when it comes from the code) and what to do instead, in at most three sentences. `verdict` says in one or two sentences whether the plan is ready to implement. " +
  `Write \`comment\` and \`verdict\` in ${language}.`;

describe('plan review prompt (WP-141)', () => {
  it('the caps of one run', () => {
    expect([PLAN_REVIEW_MAX_BUDGET_USD, PLAN_REVIEW_MAX_TURNS, PLAN_REVIEW_TIMEOUT_MS]).toEqual([
      2, 40, 600_000,
    ]);
  });

  it('instructions: the agreed wording, the language of the UI', () => {
    expect(planReviewInstructions('en')).toBe(WORDING('English'));
    expect(planReviewInstructions('de')).toBe(WORDING('German'));
  });

  it('prompt: the task with the version, the plan between <plan> tags', () => {
    expect(planReviewPrompt('## Plan\n- Step one\n', 3)).toBe(
      'Review this plan (version 3) for the project in the current working directory.\n\n<plan>\n## Plan\n- Step one\n\n</plan>',
    );
  });

  it('schema: verdict and at most 6 findings, everything required, nothing else', () => {
    const schema = planReviewOutputSchema();
    expect(schema).toEqual({
      type: 'object',
      properties: {
        verdict: { type: 'string' },
        findings: {
          type: 'array',
          maxItems: PLAN_REVIEW_ASKED_FINDINGS,
          items: {
            type: 'object',
            properties: {
              severity: { type: 'string', enum: ['high', 'medium', 'low'] },
              quote: { type: 'string' },
              comment: { type: 'string' },
            },
            required: ['severity', 'quote', 'comment'],
            additionalProperties: false,
          },
        },
      },
      required: ['verdict', 'findings'],
      additionalProperties: false,
    });
    expect(PLAN_REVIEW_ASKED_FINDINGS).toBe(6);
    // A fresh object each time (the SDK may keep or change what it gets).
    expect(planReviewOutputSchema()).not.toBe(schema);
  });
});
