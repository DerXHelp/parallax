import { LIMITS, modelNameSchema, type ModelName } from '@shared/common';
import type {
  ModelOption,
  PlanAnnotation,
  PlanReview,
  PlanReviewFinding,
  PlanReviewSeverity,
} from '@shared/model';
import { closesFence, openingFence } from '@web/lib/markdown-blocks';
import type { PlanBlock } from '@web/lib/plan-blocks';
import { plainInline } from '@web/lib/plain-text';
import { quoteAt, type TextQuote } from '@web/lib/text-anchor';

/**
 * WP-141 (ADR-294): the plan review on the web side, pure – where a finding stands in the rendered
 * plan, the annotation "Adopt" makes of it, the models the review can run on and what the card says
 * about a review. The quote of a finding is verbatim Markdown of the plan: the block whose Markdown
 * holds it is the place, the passage is its rendered text (`plainInline`), with `prefix`/`suffix` like a
 * marked passage. Nothing found or no quote: the plan's title (block 0, whole passage). The list
 * shows the quote as plain text (`findingQuoteText`).
 */

/** Most severe first (the order of the list in the tab). */
export const SEVERITY_RANK: Readonly<Record<PlanReviewSeverity, number>> = { high: 0, medium: 1, low: 2 };

/** Where a finding stands: the quote in a block, the whole block (quote not found), or the title. */
export interface FindingAnchor extends TextQuote {
  block: number;
  found: 'quote' | 'block' | 'none';
}

/** Leading marks of a Markdown line that render as no text (heading, list item, quote, task box). */
const LINE_MARKS = /^\s*(?:#{1,6}\s+|>\s?|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)*/;

function stripMarks(line: string): string {
  return line.replace(LINE_MARKS, '');
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The delimiter row of a Markdown table (`|---|:--:|`). */
function isTableDelimiter(line: string): boolean {
  return /^[\s|:-]+$/.test(line) && line.includes('|') && line.includes('---');
}

/**
 * The block as rendered text, approximately (a fence: its code; else the inline text of each line);
 * null for a table (its cells render without the pipes – the whole block is the place).
 */
function renderedText(block: PlanBlock): { text: string; code: boolean } | null {
  const lines = block.text.split('\n');
  if (lines.some(isTableDelimiter)) return null;
  const fence = openingFence(lines[0] ?? '');
  if (fence !== null) {
    const body = lines.slice(1);
    const last = body.at(-1);
    if (last !== undefined && closesFence(last, fence)) body.pop();
    return { text: body.join('\n'), code: true };
  }
  return {
    text: lines
      .map((line) => plainInline(stripMarks(line)))
      .filter((line) => line !== '')
      .join('\n'),
    code: false,
  };
}

/** Index of the first block whose Markdown holds `quote` (exactly, else with collapsed whitespace). */
function blockOf(blocks: readonly PlanBlock[], quote: string): number {
  const exact = blocks.findIndex((block) => block.text.includes(quote));
  if (exact >= 0) return exact;
  const loose = collapse(quote);
  return blocks.findIndex((block) => collapse(block.text).includes(loose));
}

const TITLE: FindingAnchor = { block: 0, quote: '', prefix: '', suffix: '', found: 'none' };

/** Where the finding's quote (plan Markdown) stands in the rendered plan. */
export function findingAnchor(blocks: readonly PlanBlock[], quote: string): FindingAnchor {
  const wanted = quote.trim();
  if (wanted === '' || blocks.length === 0) return TITLE;
  const index = blockOf(blocks, wanted);
  const block = blocks[index];
  if (block === undefined) return TITLE;
  const rendered = renderedText(block);
  if (rendered === null) return { block: index, quote: '', prefix: '', suffix: '', found: 'block' };
  const inline = plainInline(stripMarks(wanted));
  const candidates = rendered.code
    ? [wanted]
    : // A quote cut inside a code span or emphasis keeps a lone mark: the text without the marks.
      [inline, inline.replace(/[`*~]/g, '').trim()];
  for (const candidate of candidates) {
    if (candidate === '') continue;
    const start = rendered.text.indexOf(candidate);
    if (start < 0) continue;
    const end = Math.min(start + candidate.length, start + LIMITS.planAnnotationQuoteChars);
    return { block: index, ...quoteAt(rendered.text, { start, end }), found: 'quote' };
  }
  return { block: index, quote: '', prefix: '', suffix: '', found: 'block' };
}

/**
 * An open finding at its place in the plan tab: a dashed mark on its quote (`quote` '' = the quote was
 * not found in the block – only the marker at the passage) and a marker at the passage.
 */
export interface FindingMark extends TextQuote {
  id: string;
  block: number;
  severity: PlanReviewSeverity;
  comment: string;
}

/** The marks of the open findings that have a place in the plan (most severe first). */
export function findingMarks(
  blocks: readonly PlanBlock[],
  findings: readonly PlanReviewFinding[],
): FindingMark[] {
  return sortFindings(findings).flatMap((finding) => {
    if (finding.state !== 'open') return [];
    const anchor = findingAnchor(blocks, finding.quote);
    if (anchor.found === 'none') return [];
    const { block, quote, prefix, suffix } = anchor;
    return [
      { id: finding.id, block, quote, prefix, suffix, severity: finding.severity, comment: finding.comment },
    ];
  });
}

/**
 * The finding's quote as readable text for the list (the reviewer copies Markdown: line marks and
 * inline marks go, the lines join). The stored `quote` stays as it is.
 */
export function findingQuoteText(quote: string): string {
  return quote
    .split('\n')
    .map((line) => plainInline(stripMarks(line)))
    .filter((line) => line !== '')
    .join(' ');
}

/** A piece of the reviewer's text: plain text or the content of a code span (`` `greet.py:2` ``). */
export interface ReviewTextPart {
  code: boolean;
  text: string;
}

/**
 * The reviewer's verdict or comment split at its code spans – shown as code, everything else as
 * text (no other Markdown; the window never renders HTML from it). Unpaired ticks stay text.
 */
export function reviewTextParts(text: string): ReviewTextPart[] {
  const parts: ReviewTextPart[] = [];
  // A run of ticks, content (may hold shorter runs), the same run again – as in CommonMark.
  const span = /(?<!`)(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g;
  let at = 0;
  for (let match = span.exec(text); match !== null; match = span.exec(text)) {
    if (match.index > at) parts.push({ code: false, text: text.slice(at, match.index) });
    parts.push({ code: true, text: match[2] ?? '' });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ code: false, text: text.slice(at) });
  return parts;
}

/** "Adopt": a comment with the finding's text at its place (a new id, created now). */
export function findingAnnotation(
  blocks: readonly PlanBlock[],
  finding: PlanReviewFinding,
  id: string,
  createdAt: string,
): PlanAnnotation {
  const { block, quote, prefix, suffix } = findingAnchor(blocks, finding.quote);
  return {
    id,
    kind: 'comment',
    block,
    quote,
    prefix,
    suffix,
    comment: finding.comment.trim().slice(0, LIMITS.planAnnotationChars),
    replacement: '',
    createdAt,
  };
}

/** The findings in the order of the list: most severe first, else as the reviewer sent them. */
export function sortFindings(findings: readonly PlanReviewFinding[]): PlanReviewFinding[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort(
      (a, b) => SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity] || a.index - b.index,
    )
    .map(({ finding }) => finding);
}

/** What the card says about a review (null = none, or cancelled). */
export type ReviewCardStatus =
  { kind: 'running' } | { kind: 'findings'; count: number } | { kind: 'clean' } | { kind: 'failed' };

export function reviewCardStatus(
  review: PlanReview | null,
  findings: readonly PlanReviewFinding[] = review?.findings ?? [],
): ReviewCardStatus | null {
  if (review === null) return null;
  switch (review.state) {
    case 'running':
      return { kind: 'running' };
    case 'failed':
      return { kind: 'failed' };
    case 'cancelled':
      return null;
    case 'done': {
      const open = findings.filter((finding) => finding.state === 'open').length;
      return open > 0 ? { kind: 'findings', count: open } : { kind: 'clean' };
    }
  }
}

// ---- models ----

/** `supportedModels()` lists the CLI's default as `default`; the command says null. */
const DEFAULT_MODEL_VALUE = 'default';

/** A model the review can run on (the menu of "Review plan"). */
export interface ReviewModelChoice {
  /** Stable key of the menu entry. */
  key: string;
  /** For `decision.reviewPlan` (null = the CLI's default). */
  model: ModelName | null;
  /** Its name (null = the CLI's default without a name: the caller says so). */
  label: string | null;
  description: string;
  /** The session's model (the default of the button). */
  session: boolean;
}

/** A named model (not the CLI's default: null, '' or `default`). */
function namedModel(model: string | null): string | null {
  return model === null || model.trim() === '' || model === DEFAULT_MODEL_VALUE ? null : model;
}

/**
 * The model the session runs on – the review's default: the session's choice (`summary.modelSetting`;
 * `default`/null = the CLI's default), else the model Claude's settings name (`summary.claudeModel`),
 * else what the CLI reported at its start (`init.model`). The choice comes first: after
 * `session.setModel` no new `init` arrives while the plan decision is open. null = the CLI's default.
 */
export function sessionReviewModel(
  modelSetting: string | null,
  claudeModel: string | null,
  initModel: string | null,
): string | null {
  return namedModel(modelSetting) ?? namedModel(claudeModel) ?? namedModel(initModel);
}

/** A model name the command accepts, else null (the CLI's default). */
export function reviewModelName(model: string | null | undefined): ModelName | null {
  if (model === null || model === undefined || model === DEFAULT_MODEL_VALUE) return null;
  const parsed = modelNameSchema.safeParse(model.trim());
  return parsed.success ? parsed.data : null;
}

const FAMILY_ID = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?!\d)/i;

/**
 * A readable name of a model: the row's name in `models`, else "Sonnet 5.5" for a full id
 * (`claude-sonnet-5-5`, also with a provider prefix or a date), else the name as given.
 */
export function reviewModelLabel(model: string | null, models: readonly ModelOption[] | null): string | null {
  if (model === null || model.trim() === '') return null;
  const row = models?.find((option) => option.value === model);
  if (row !== undefined && row.value !== DEFAULT_MODEL_VALUE) return row.displayName;
  const match = FAMILY_ID.exec(model);
  const family = match?.[1];
  if (match === null || family === undefined) return model;
  const version = match[3] === undefined ? match[2] : `${match[2] ?? ''}.${match[3]}`;
  return `${family.charAt(0).toUpperCase()}${family.slice(1).toLowerCase()} ${version ?? ''}`.trim();
}

/**
 * The menu: first the session's model (the button's default; without one the CLI's default), then
 * the session's model list – the user's curated rows first – without repeating an entry.
 */
export function reviewModelChoices(
  models: readonly ModelOption[] | null,
  sessionModel: string | null,
): ReviewModelChoice[] {
  const first = reviewModelName(sessionModel);
  const choices: ReviewModelChoice[] = [
    {
      key: first === null ? 'cli-default' : `model:${first}`,
      model: first,
      label: reviewModelLabel(first, models),
      description: '',
      session: true,
    },
  ];
  const seen = new Set<string | null>([first]);
  const rows = [...(models ?? [])].sort((a, b) => Number(b.curated) - Number(a.curated));
  for (const row of rows) {
    const model = reviewModelName(row.value);
    if (seen.has(model)) continue;
    // A row whose value the command would refuse is left out (never sent as the CLI's default).
    if (model === null && row.value !== DEFAULT_MODEL_VALUE) continue;
    seen.add(model);
    choices.push({
      key: model === null ? 'cli-default' : `model:${model}`,
      model,
      label: row.displayName,
      description: row.description,
      session: false,
    });
  }
  return choices;
}
