import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey, type JsonValue } from '@shared/common';
import type { ToolCallItem, ToolResult } from '@shared/model';
import { SAMPLE_IDS, sampleItems, sampleSummary, sampleTime } from '@shared/samples';
import { FeatureSlotsProvider, type FeatureSlots, type FileLinkSlotProps } from '@web/shell/slots';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { ToolCallRow } from '../items/ToolCallRow';
import { countBy, reviewReport } from '../lib/findings';
import { classifyItem } from '../lib/grouping';
import { resetExpansion } from '../state/expansion';
import { FINDINGS_COLLAPSE_ABOVE, FINDINGS_PREVIEW } from './findings';
import { getToolRenderer } from '.';

/** WP-131: the ReportFindings card. */

const ENTRY = SAMPLE_IDS.entry;
const KEY = makeSessionKey(LOCAL_HOST_ID, ENTRY);
const CWD = 'D:\\work\\sample';

function ProbeFileLink({ path, line, variant }: FileLinkSlotProps) {
  return (
    <span data-testid="file-link" data-path={path} data-line={String(line)} data-variant={variant}>
      {path}
    </span>
  );
}
const SLOTS: Partial<FeatureSlots> = { FileLink: ProbeFileLink };

function renderRow(item: ToolCallItem): ReturnType<typeof render> {
  const element: ReactElement = <ToolCallRow item={item} sessionKey={KEY} />;
  return render(
    <TooltipProvider>
      <FeatureSlotsProvider slots={SLOTS}>{element}</FeatureSlotsProvider>
    </TooltipProvider>,
  );
}

function result(text: string, patch: Partial<ToolResult> = {}): ToolResult {
  return {
    isError: false,
    content: [{ type: 'text', text: { text, truncated: null } }],
    structured: null,
    structuredTruncated: null,
    at: sampleTime(5),
    ...patch,
  };
}

function report(input: JsonValue, patch: Partial<ToolCallItem> = {}): ToolCallItem {
  return sampleItems.toolCall({
    id: 'msg_f:ReportFindings',
    toolName: 'ReportFindings',
    input,
    result: result('1 finding reported.'),
    ...patch,
  });
}

const RACE = {
  file: 'src\\server\\queue.ts',
  line: 42,
  summary: 'The queue drops a prompt when two clients send at the same time.',
  short_summary: 'Concurrent sends drop a prompt',
  failure_scenario: 'Two windows send within 5 ms → the second prompt is lost.',
  category: 'correctness',
  severity: 'important',
  verdict: 'CONFIRMED',
};
const NIT = { file: 'README.md', summary: 'Typo in the install section.', severity: 'nit' };

beforeEach(() => {
  updateHost(clientStore, LOCAL_HOST_ID, () => ({
    summaries: { [ENTRY]: sampleSummary({ entryId: ENTRY, cwd: CWD }) },
  }));
});

afterEach(() => {
  resetExpansion();
  resetClientStore();
});

describe('reviewReport (lib)', () => {
  it('tolerant: broken entries are skipped, the headline falls back, the summary only when it adds', () => {
    const parsed = reviewReport({
      level: ' high ',
      findings: [
        RACE,
        3,
        { summary: '  ' },
        { file: 'a.ts', line: 0 },
        { summary: 'Same', short_summary: 'Same' },
      ],
    });
    expect(parsed?.level).toBe('high');
    expect(parsed?.findings.map((f) => f.title)).toEqual(['Concurrent sends drop a prompt', 'a.ts', 'Same']);
    expect(parsed?.findings[0]?.summary).toBe(RACE.summary);
    expect(parsed?.findings[1]?.line).toBeNull();
    expect(parsed?.findings[2]?.summary).toBeNull();
    expect(reviewReport({})).toEqual({ level: null, findings: [] });
    expect(reviewReport('x')).toBeNull();
  });

  it('a field of another type counts as missing – the finding stays', () => {
    const parsed = reviewReport({
      findings: [{ summary: 'Kept', line: null, severity: 3, file: { from: 1 } }],
    });
    expect(parsed?.findings).toHaveLength(1);
    expect(parsed?.findings[0]).toMatchObject({ title: 'Kept', line: null, severity: null, file: null });
  });

  it('countBy: in the order of first appearance, nulls skipped', () => {
    const findings = reviewReport({
      findings: [
        { summary: 'a', outcome: 'fixed' },
        { summary: 'b', outcome: 'skipped' },
        { summary: 'c', outcome: 'fixed' },
        { summary: 'd' },
      ],
    })?.findings;
    expect(countBy(findings ?? [], 'outcome')).toEqual([
      { value: 'fixed', count: 2 },
      { value: 'skipped', count: 1 },
    ]);
  });
});

describe('ReportFindings card', () => {
  it('title, level, badges, the file as a chip at its line, statement and scenario', () => {
    const { container } = renderRow(report({ level: 'high', findings: [RACE, NIT] }));
    const card = container.querySelector('[data-tool="ReportFindings"]');
    expect(card?.getAttribute('data-delivery')).toBe('sent');
    expect(screen.getByText('Review: 2 findings')).toBeTruthy();
    expect(container.querySelector('[data-slot="card-meta"]')?.textContent).toBe('effort high');
    const rows = container.querySelectorAll('[data-slot="finding"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.getAttribute('data-severity')).toBe('important');
    expect(screen.getByText('Important')).toBeTruthy();
    expect(screen.getByText('Confirmed')).toBeTruthy();
    expect(screen.getByText('Nit')).toBeTruthy();
    expect(screen.getByText('Concurrent sends drop a prompt')).toBeTruthy();
    expect(screen.getByText(RACE.summary)).toBeTruthy();
    expect(screen.getByText('correctness')).toBeTruthy();
    expect(container.querySelector('[data-slot="finding-scenario"]')?.textContent).toBe(
      `Failure scenario: ${RACE.failure_scenario}`,
    );
    const links = screen.getAllByTestId('file-link').map(({ dataset }) => ({
      path: dataset.path,
      line: dataset.line,
      variant: dataset.variant,
    }));
    expect(links).toEqual([
      { path: `${CWD}\\src\\server\\queue.ts`, line: '42', variant: 'chip' },
      { path: `${CWD}\\README.md`, line: 'null', variant: 'chip' },
    ]);
  });

  it('a re-report after fixes counts the outcomes; unknown values show as they are', () => {
    const { container } = renderRow(
      report({
        findings: [
          { ...RACE, outcome: 'fixed' },
          { ...NIT, outcome: 'skipped', severity: 'blocker' },
        ],
      }),
    );
    expect(container.querySelector('[data-slot="card-meta"]')?.textContent).toBe('Fixed 1 · Skipped 1');
    expect(screen.getByText('Fixed')).toBeTruthy();
    expect(screen.getByText('blocker')).toBeTruthy();
  });

  it('no findings, while reporting, a failed call', () => {
    const { unmount } = renderRow(report({ level: 'low', findings: [] }));
    expect(screen.getByText('Review: no findings')).toBeTruthy();
    expect(document.querySelector('[data-slot="finding"]')).toBeNull();
    unmount();

    const running = renderRow(report({ findings: [RACE] }, { status: 'streaming_input', result: null }));
    expect(screen.getByText('Reporting review findings…')).toBeTruthy();
    expect(screen.getByText('Concurrent sends drop a prompt')).toBeTruthy();
    running.unmount();

    renderRow(
      report(
        { findings: [RACE] },
        { result: result('<tool_use_error>Not allowed</tool_use_error>', { isError: true }) },
      ),
    );
    expect(screen.getByText('The review findings could not be reported')).toBeTruthy();
    expect(screen.getByText('Not allowed')).toBeTruthy();
  });

  it('a long list shows its first findings and a button for the rest', () => {
    const findings = Array.from({ length: FINDINGS_COLLAPSE_ABOVE + 2 }, (_, index) => ({
      summary: `Finding ${String(index + 1)}`,
    }));
    const first = renderRow(report({ findings }));
    expect(first.container.querySelectorAll('[data-slot="finding"]')).toHaveLength(FINDINGS_PREVIEW);
    const toggle = screen.getByRole('button', { name: `Show all ${String(findings.length)} findings` });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(first.container.querySelectorAll('[data-slot="finding"]')).toHaveLength(findings.length);
    expect(screen.getByRole('button', { name: 'Show fewer' }).getAttribute('aria-expanded')).toBe('true');
    // The virtual list unmounts a row that scrolls away: back in view it is still open.
    first.unmount();
    const again = renderRow(report({ findings }));
    expect(again.container.querySelectorAll('[data-slot="finding"]')).toHaveLength(findings.length);
  });

  it('always visible (never in a step group); the line summary is the first headline', () => {
    const item = report({ findings: [RACE] });
    expect(classifyItem(item)).toBe('v');
    expect(getToolRenderer('ReportFindings').summary?.(item, (key) => key)).toBe(
      'Concurrent sends drop a prompt',
    );
  });
});
