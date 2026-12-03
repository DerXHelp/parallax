import { z } from 'zod';
import type { JsonValue } from '@shared/common';
import { readReportFindingsInput } from './tool-input';

/**
 * WP-131: the findings of a code review (`ReportFindings`). The CLI tells Claude not to repeat them
 * as text, so the card is the only place they show. Pure and tolerant: every field may be missing
 * (input still streaming, an older or newer CLI); a finding without any text is skipped.
 */

/** A text field: a value of another type counts as missing (never drops the whole finding). */
const textField = z.string().optional().catch(undefined);

/** One finding, as Claude reported it (each field on its own; unknown values stay as they are). */
const findingSchema = z.object({
  file: textField,
  line: z.number().int().optional().catch(undefined),
  summary: textField,
  short_summary: textField,
  failure_scenario: textField,
  category: textField,
  severity: textField,
  verdict: textField,
  outcome: textField,
});

export interface ReviewFinding {
  /** The headline: the short label, else the summary, else the file. */
  title: string;
  /** The full statement when the headline is the short label (else null: it is the headline). */
  summary: string | null;
  scenario: string | null;
  /** Repo-relative as reported. */
  file: string | null;
  /** 1-based; null = none or not positive. */
  line: number | null;
  category: string | null;
  severity: string | null;
  verdict: string | null;
  outcome: string | null;
}

export interface ReviewReport {
  /** The effort level the review ran at; null = not given. */
  level: string | null;
  findings: ReviewFinding[];
}

function text(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function findingOf(value: unknown): ReviewFinding | null {
  const parsed = findingSchema.safeParse(value);
  if (!parsed.success) return null;
  const raw = parsed.data;
  const short = text(raw.short_summary);
  const summary = text(raw.summary);
  const file = text(raw.file);
  const title = short ?? summary ?? file;
  if (title === null) return null;
  return {
    title,
    summary: short !== null && summary !== null && summary !== short ? summary : null,
    scenario: text(raw.failure_scenario),
    file,
    line: raw.line !== undefined && raw.line > 0 ? raw.line : null,
    category: text(raw.category),
    severity: text(raw.severity),
    verdict: text(raw.verdict),
    outcome: text(raw.outcome),
  };
}

/** The report of a ReportFindings input; null = not a readable input. */
export function reviewReport(input: JsonValue): ReviewReport | null {
  const parsed = readReportFindingsInput(input);
  if (parsed === null) return null;
  const findings = (parsed.findings ?? []).flatMap((value) => {
    const finding = findingOf(value);
    return finding === null ? [] : [finding];
  });
  return { level: text(parsed.level), findings };
}

/** How many findings carry each value of `field`, in the order of first appearance (null skipped). */
export function countBy(
  findings: readonly ReviewFinding[],
  field: 'severity' | 'outcome',
): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const finding of findings) {
    const value = finding[field];
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count }));
}
