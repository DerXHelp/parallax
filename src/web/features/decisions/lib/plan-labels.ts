/**
 * WP-130 §4 (ADR-276): labels of the plan tab – a click on one opens the comment editor with the
 * label and a short instruction to Claude (`decisions.labels.<id>.comment`, editable). The labels
 * stay ordinary comments: Claude gets the text like any other annotation.
 */
export const PLAN_LABELS = ['tests', 'scope', 'assumption', 'example', 'simpler'] as const;
export type PlanLabel = (typeof PLAN_LABELS)[number];
