import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import {
  SAMPLE_IDS,
  sampleContextGauge,
  sampleHostState,
  sampleProfileSummary,
  sampleSummary,
  sampleTime,
} from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { clientStore, emptyHostRecord, resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { SessionRow } from './navigation/SessionRow';
import { SessionHeader } from './SessionHeader';

/**
 * WP-63 §1.1 (effective effort) and §1.4 (context: fill up to the autocompact, color by the share
 * of the model window, "autocompact soon" as its own symbol) in the session header and the row; since
 * WP-147 the header shows no effort (the composer does).
 */

const KEY = makeSessionKey(LOCAL_HOST_ID, SAMPLE_IDS.entry);
const PROFILE = sampleProfileSummary({ defaults: { model: null, permissionMode: null, effort: 'high' } });

/** 1M window, autocompact at 400K (the example of the WP). */
const NEAR_COMPACT = sampleContextGauge({
  totalTokens: 380_000,
  maxTokens: 1_000_000,
  percentage: 38,
  autoCompactThreshold: 400_000,
  isAutoCompactEnabled: true,
});
/** 200K window without autocompact: 90 % of the window → red. */
const FULL_WINDOW = sampleContextGauge({
  totalTokens: 180_000,
  maxTokens: 200_000,
  percentage: 90,
  autoCompactThreshold: null,
  isAutoCompactEnabled: false,
});

afterEach(() => {
  act(() => {
    setLanguage('en');
  });
  resetClientStore();
});

function show(summary: SessionSummary): void {
  clientStore.setState({
    hosts: {
      [LOCAL_HOST_ID]: {
        ...emptyHostRecord(LOCAL_HOST_ID),
        hostState: sampleHostState({ profiles: [PROFILE] }),
        summaries: { [SAMPLE_IDS.entry]: summary },
      },
    },
  });
}

function slot(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
}

function renderHeader(): void {
  render(
    <TooltipProvider>
      <SessionHeader sessionKey={KEY} />
    </TooltipProvider>,
  );
}

describe('session header (WP-63 §1.1, §1.4)', () => {
  it('WP-147: neither model nor effort in the header – the composer shows and switches them', () => {
    show(sampleSummary({ profileId: PROFILE.id, model: 'claude-opus-5-5', effort: 'xhigh' }));
    renderHeader();
    expect(slot('header-model')).toBeNull();
    expect(slot('header-effort')).toBeNull();
    expect(slot('session-bar')?.textContent).not.toContain('claude-opus-5-5');
  });

  it('WP-147: the context value keeps the width of "100%" – a new digit moves nothing', () => {
    show(sampleSummary({ context: sampleContextGauge({ percentage: 9 }) }));
    renderHeader();
    const value = slot('header-context')?.querySelector<HTMLElement>('[data-slot="gauge-value"]');
    const [reserve, shown] = [...(value?.children ?? [])];
    expect(reserve?.textContent).toBe('100%');
    expect(reserve?.className).toContain('invisible');
    expect(reserve?.getAttribute('aria-hidden')).toBe('true');
    expect(shown?.textContent).toMatch(/^\d+%$/);
  });

  it('context near the autocompact: percent up to it, warning, the symbol and its text', () => {
    show(sampleSummary({ context: NEAR_COMPACT }));
    renderHeader();
    const context = slot('header-context');
    const meter = context?.querySelector<HTMLElement>('[role="meter"]');
    expect(meter?.dataset.level).toBe('warning');
    expect(meter?.getAttribute('aria-valuenow')).toBe('95');
    expect(meter?.getAttribute('aria-valuetext')).toBe(
      '380K of 400K until autocompact (95%) · model 1M (38%) · Autocompact in about 20K',
    );
    expect(context?.dataset.compactSoon).toBe('true');
    expect(context?.querySelector('[data-slot="context-compact-soon"]')).not.toBeNull();
    expect(meter?.textContent).toContain('95%');
    expect(meter?.textContent).not.toContain('380K');
  });

  it('context without autocompact: percent and color follow the model window (90 % → danger)', () => {
    show(sampleSummary({ context: FULL_WINDOW }));
    renderHeader();
    const context = slot('header-context');
    const meter = context?.querySelector<HTMLElement>('[role="meter"]');
    expect(meter?.dataset.level).toBe('danger');
    expect(meter?.getAttribute('aria-valuenow')).toBe('90');
    expect(meter?.getAttribute('aria-valuetext')).toBe('180K of 200K (90%)');
    expect(meter?.textContent).toContain('90%');
    expect(context?.dataset.compactSoon).toBeUndefined();
  });
});

describe('sidebar row (WP-63 §1.1, §1.4)', () => {
  function renderRow(summary: SessionSummary, profileEffort: 'high' | null = null): void {
    render(
      <TooltipProvider>
        <ul>
          <SessionRow
            entry={{ sessionKey: KEY, hostId: LOCAL_HOST_ID, summary }}
            statusKind="idle"
            unread={false}
            now={Date.parse(sampleTime(120))}
            selected={false}
            tabStop
            profileColor={null}
            profileName={null}
            profileEffort={profileEffort}
            requiredCli={null}
            showPath
            onSelect={() => undefined}
          />
        </ul>
      </TooltipProvider>,
    );
  }

  /** The row's tooltip opens on focus (the effort is only there and in the session header). */
  async function tooltipText(): Promise<string> {
    act(() => {
      document.querySelector<HTMLElement>('[data-session-row]')?.focus();
    });
    const [tooltip] = await screen.findAllByRole('tooltip');
    return tooltip?.textContent ?? '';
  }

  it('effort only in the tooltip (own value before the profile default); value and hairline (WP-127)', async () => {
    renderRow(sampleSummary({ effort: 'medium', context: NEAR_COMPACT }), 'high');
    // WP-127: no effort in the row – it showed for some sessions and not for others.
    expect(slot('row-effort')).toBeNull();
    const context = slot('row-context');
    expect(context?.dataset.level).toBe('warning');
    expect(context?.dataset.compactSoon).toBe('true');
    expect(context?.textContent).toContain('95%');
    expect(context?.textContent).toContain('Autocompact soon');
    const line = slot('row-context-line');
    expect(line?.getAttribute('aria-hidden')).toBe('true');
    expect(line?.querySelector('span')?.style.width).toMatch(/^95(\.\d+)?%$/);
    expect(await tooltipText()).toMatch(/·\s*medium/);
  });

  it('the profile default when the session has none; 90 % of the window is red', async () => {
    renderRow(sampleSummary({ effort: null, context: FULL_WINDOW }), 'high');
    expect(slot('row-context')?.dataset.level).toBe('danger');
    expect(slot('row-context')?.dataset.compactSoon).toBeUndefined();
    expect(await tooltipText()).toMatch(/·\s*high/);
  });
});
