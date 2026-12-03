/**
 * WP-141 (ADR-294): what the reviewer gets – its instructions (appended to the `claude_code` system
 * prompt), the prompt with the plan, the JSON schema of its answer and the caps of one run. Pure.
 */
import type { Language } from '@shared/common';
import { PLAN_REVIEW_SEVERITIES } from '@shared/model';

/** Cost cap of one review (`maxBudgetUsd`). */
export const PLAN_REVIEW_MAX_BUDGET_USD = 2;
/** Turn cap of one review (`maxTurns`). */
export const PLAN_REVIEW_MAX_TURNS = 40;
/** Wall-clock cap of one review; then it is aborted (`PLAN_REVIEW_FAILED {reason: 'timeout'}`). */
export const PLAN_REVIEW_TIMEOUT_MS = 10 * 60_000;
/** Findings the reviewer is asked for at most (the schema's `maxItems`). */
export const PLAN_REVIEW_ASKED_FINDINGS = 6;

const LANGUAGE_NAMES: Readonly<Record<Language, string>> = { en: 'English', de: 'German' };

/** The reviewer's role and rules (WP-141 §2, verbatim); `comment` and `verdict` in `language`. */
export function planReviewInstructions(language: Language): string {
  return [
    'You are reviewing an implementation plan that another Claude session wrote and the user has not approved yet.',
    "You have not seen that session's conversation.",
    'Find real problems that would make the implementation fail, do the wrong thing, or miss what the plan sets out to do.',
    'Check the plan against the actual code in the working directory with Read, Grep and Glob – you can only read, never change anything.',
    'Report only problems you can back with evidence from the code or the plan: wrong assumptions about the code (files, functions or APIs that do not exist or work differently), missing steps, contradictions, risky changes without a safeguard, missing tests or checks for risky parts.',
    'Do not report style, wording, formatting or preferences, and do not suggest extra features.',
    `Report at most ${String(PLAN_REVIEW_ASKED_FINDINGS)} findings, most severe first.`,
    'No findings is a good result when the plan is sound – do not invent problems.',
    'Severity: high = the plan would fail or cause damage; medium = likely rework or a real gap; low = worth fixing, but minor.',
    'For each finding, `quote` is a short passage copied verbatim from the plan (one line at most, at most 200 characters) that shows where it applies; use an empty string for a finding about the plan as a whole.',
    '`comment` says what is wrong, the evidence (file and line when it comes from the code) and what to do instead, in at most three sentences.',
    '`verdict` says in one or two sentences whether the plan is ready to implement.',
    `Write \`comment\` and \`verdict\` in ${LANGUAGE_NAMES[language]}.`,
  ].join(' ');
}

/** The task and the plan between `<plan>` and `</plan>` (the FakeBackend reads it from there). */
export function planReviewPrompt(plan: string, version: number): string {
  return [
    `Review this plan (version ${String(version)}) for the project in the current working directory.`,
    '',
    '<plan>',
    plan,
    '</plan>',
  ].join('\n');
}

/** JSON schema of the answer (`outputFormat`); a fresh object per call. */
export function planReviewOutputSchema(): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      verdict: { type: 'string' },
      findings: {
        type: 'array',
        maxItems: PLAN_REVIEW_ASKED_FINDINGS,
        items: {
          type: 'object',
          properties: {
            severity: { type: 'string', enum: [...PLAN_REVIEW_SEVERITIES] },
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
  };
}
