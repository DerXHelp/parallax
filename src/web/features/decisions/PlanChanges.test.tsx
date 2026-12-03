import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanAnnotation, PlanDecision } from '@shared/model';
import type { Command } from '@shared/protocol';
import { samplePlanAnnotation, sampleId } from '@shared/samples';
import { computeFallbackRows, diffStats } from '@web/lib/diff';
import { SidePanelHost } from '@web/shell/side-panel/SidePanelHost';
import { openSidePanel, resetSidePanelState } from '@web/shell/side-panel/state';
import { FeatureSlotsProvider } from '@web/shell/slots';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import { resetClientStore } from '@web/state/store';
import { TooltipProvider } from '@web/ui/tooltip';
import { resetDraftStore } from '../composer/state/drafts';
import { PlanAnnotator } from './components/PlanAnnotator';
import { DecisionBar } from './DecisionBar';
import { DEMO_ENTRIES, DEMO_PLAN, DEMO_PLAN_V1, type DemoEntry } from './lib/demo-data';
import { resetPlanChanges } from './lib/plan-changes';
import { renderWithHost, TEST_SLOTS, type Harness } from './lib/testing';
import { resetPlanAnnotations } from './state/annotations';
import { resetDecisionBarState, setHighlightChanges } from './state/bar-store';
import { resetPlanData } from './state/plan-data';

vi.setConfig({ testTimeout: 60_000 });

let harness: Harness | null = null;

afterEach(() => {
  harness?.stop();
  harness = null;
  resetClientStore();
  resetDecisionBarState();
  resetSidePanelState();
  resetPlanData();
  resetPlanAnnotations();
  resetPlanChanges();
  resetDraftStore();
  localStorage.clear();
});

function start(
  entry: DemoEntry,
  onCommand?: (cmd: Command, host: FakeHost) => FakeAck | undefined,
  options: { panel?: boolean } = {},
): Harness {
  const h = renderWithHost(
    (key) => (
      <>
        {options.panel === false ? null : <SidePanelHost sessionKey={key(entry)} />}
        <DecisionBar sessionKey={key(entry)} />
      </>
    ),
    { entries: [entry], onCommand },
  );
  harness = h;
  if (options.panel !== false) {
    act(() => {
      openSidePanel(h.key(entry), 'plan');
    });
  }
  return h;
}

async function findTab(): Promise<HTMLElement> {
  const tab = await screen.findByRole('complementary', { name: 'Plan' });
  await waitFor(() => {
    expect(tab.querySelectorAll('[data-plan-block]').length).toBeGreaterThan(0);
  });
  return tab;
}

function block(root: HTMLElement, index: number): HTMLElement {
  const found = root.querySelector<HTMLElement>(`[data-plan-block="${String(index)}"]`);
  if (found === null) throw new Error(`block ${String(index)} missing`);
  return found;
}

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('element missing');
  return value;
}

function changesOf(root: HTMLElement): (string | null)[] {
  return [...root.querySelectorAll<HTMLElement>('[data-plan-block]')].map((el) => el.dataset.change ?? null);
}

/** v1 of the `plan` demo with two annotations kept with it (plan.read). */
const ON_RISKS = samplePlanAnnotation({
  id: 'pa_risks',
  block: 5,
  quote: '',
  prefix: '',
  suffix: '',
  comment: 'Name the risks.',
});
const ON_INTRO = samplePlanAnnotation({
  id: 'pa_intro',
  block: 1,
  quote: 'JSON files',
  prefix: 'Replace the SQLite registry with ',
  suffix: '.',
  comment: 'Atomic?',
});

function withV1Annotations(annotations: PlanAnnotation[]) {
  return (cmd: Command): FakeAck | undefined =>
    cmd.name === 'plan.read' && cmd.version === 1
      ? { ok: true, result: { version: 1, text: DEMO_PLAN_V1, annotations } }
      : undefined;
}

function lastAnnotations(h: Harness): PlanAnnotation[] {
  return h.commands('decision.annotatePlan').at(-1)?.annotations ?? [];
}

describe('changes at a glance (WP-130 §2)', () => {
  it('the tab marks changed and new blocks and names "+N −M to v1" and the length', async () => {
    start('plan');
    const tab = await findTab();
    expect(changesOf(tab)).toEqual([
      null,
      'changed',
      'changed',
      'changed',
      'changed',
      null,
      'changed',
      'added',
      'added',
      'added',
    ]);
    // The status is text too: visible on the first block of a run, for screen readers on each.
    expect(block(tab, 1).querySelector('[data-slot="plan-change-label"]')?.textContent).toBe('Changed');
    expect(block(tab, 2).querySelector('[data-slot="plan-change-label"]')).toBeNull();
    expect(within(block(tab, 2)).getByText('Changed since v1')).toBeTruthy();
    expect(block(tab, 7).querySelector('[data-slot="plan-change-label"]')?.textContent).toBe('New');
    expect(tab.querySelector('[data-slot="plan-removed"]')).toBeNull();

    const expected = diffStats(await computeFallbackRows(DEMO_PLAN_V1, DEMO_PLAN));
    const header = tab.querySelector<HTMLElement>('[data-slot="plan-panel"] header');
    if (header === null) throw new Error('header missing');
    await waitFor(() => {
      expect(header.querySelector('[data-slot="plan-change-stats"]')).not.toBeNull();
    });
    expect(header.querySelector('[data-slot="plan-change-stats"]')?.textContent).toContain(
      `+${String(expected.added)}−${String(expected.removed)}to v1`,
    );
    expect(
      within(header).getByText(
        `${String(expected.added)} added and ${String(expected.removed)} removed lines compared to v1`,
      ),
    ).toBeTruthy();
    expect(header.querySelector('[data-slot="plan-size"]')?.textContent).toBe('19 lines');
  });

  it('"Highlight changes" dims unchanged blocks and is kept per window', async () => {
    start('plan');
    const user = userEvent.setup();
    const tab = await findTab();
    const toggle = within(tab).getByRole('button', { name: 'Highlight changes' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    const textOf = (index: number) => block(tab, index).querySelector('[data-plan-text]');
    expect(textOf(0)?.className).toContain('opacity-50');
    expect(textOf(1)?.className).not.toContain('opacity-50');
    // Another view of the tab keeps the choice (this window's state).
    await user.click(within(tab).getByRole('radio', { name: 'Changes to v1' }));
    await user.click(within(tab).getByRole('radio', { name: 'Plan' }));
    await waitFor(() => {
      expect(
        within(tab).getByRole('button', { name: 'Highlight changes' }).getAttribute('aria-pressed'),
      ).toBe('true');
    });
  });

  it('the card in the bar names "+N −M to v1"', async () => {
    start('plan', undefined, { panel: false });
    const expected = diffStats(await computeFallbackRows(DEMO_PLAN_V1, DEMO_PLAN));
    const stats = await waitFor(() => {
      const found = document.querySelector('[data-slot="plan-change-stats"]');
      expect(found).not.toBeNull();
      return found;
    });
    expect(stats?.textContent).toContain(`+${String(expected.added)}−${String(expected.removed)}to v1`);
  });

  it('the annotations on v1 say what became of them; "Take over" adds them to v2', async () => {
    const h = start('plan', withV1Annotations([ON_RISKS, ON_INTRO]));
    const user = userEvent.setup();
    const tab = await findTab();
    const list = await waitFor(() => {
      const found = tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]');
      expect(found).not.toBeNull();
      return required(found);
    });
    expect(list.textContent).toContain('Your 2 annotations on v1');
    expect(list.querySelector('[data-slot="plan-previous-unchanged"]')?.textContent).toBe('1 unchanged');
    const rows = [...list.querySelectorAll<HTMLElement>('[data-slot="plan-previous-annotation"]')];
    // Plan order: the intro (block 1) before the risks (block 5).
    expect(rows.map((row) => row.dataset.carry)).toEqual(['changed', 'unchanged']);
    const [intro, risks] = rows as [HTMLElement, HTMLElement];
    expect(within(risks).getByText('unchanged')).toBeTruthy();
    expect(
      within(risks).getByText('The passage is unchanged in v2 – the annotation was probably skipped.'),
    ).toBeTruthy();

    await user.click(within(intro).getByRole('button', { name: 'Take over' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(1);
    });
    expect(lastAnnotations(h)[0]).toMatchObject({
      kind: 'comment',
      block: 1,
      quote: 'JSON files',
      comment: 'Atomic?',
    });
    expect(lastAnnotations(h)[0]?.prefix.endsWith('registry with atomic ')).toBe(true);
    expect(await within(intro).findByText('Taken over')).toBeTruthy();
    expect(within(intro).queryByRole('button', { name: 'Take over' })).toBeNull();
    await user.click(within(risks).getByRole('button', { name: 'Take over' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(2);
    });
    expect(lastAnnotations(h)[1]).toMatchObject({ block: 5, quote: '', comment: 'Name the risks.' });
    expect(await within(block(tab, 5)).findByText('Name the risks.')).toBeTruthy();

    // "Show in v2" scrolls to the block and marks it.
    await user.click(within(risks).getByRole('button', { name: /Show in v2/ }));
    expect(document.activeElement).toBe(block(tab, 5));
    expect(block(tab, 5).dataset.revealed).toBe('true');
  });

  it('in "Changes" the list has the status too; "Show in v2" switches to the plan', async () => {
    start('plan', withV1Annotations([ON_INTRO]));
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('radio', { name: 'Changes to v1' }));
    const list = await waitFor(() => {
      const found = tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]');
      expect(found?.querySelector('[data-carry="changed"]')).not.toBeNull();
      return required(found);
    });
    await user.click(within(list).getByRole('button', { name: /Show in v2/ }));
    const panel = tab.querySelector<HTMLElement>('[data-slot="plan-panel"]');
    expect(panel?.dataset.planMode).toBe('plan');
    await waitFor(() => {
      expect(block(tab, 1).dataset.revealed).toBe('true');
    });
  });

  it('unchanged, changed and removed passages (the fresh demo: v2 → v3)', async () => {
    const h = start('fresh');
    const user = userEvent.setup();
    const tab = await findTab();
    const list = await waitFor(() => {
      const found = tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]');
      expect(found?.querySelectorAll('[data-slot="plan-previous-annotation"]')).toHaveLength(3);
      return required(found);
    });
    const rows = [...list.querySelectorAll<HTMLElement>('[data-slot="plan-previous-annotation"]')];
    expect(rows.map((row) => row.dataset.carry)).toEqual(['unchanged', 'changed', 'removed']);
    const [, changed, removed] = rows as [HTMLElement, HTMLElement, HTMLElement];
    // Nothing to take over for a removed passage; it shows where it stood.
    expect(within(removed).queryByRole('button', { name: 'Take over' })).toBeNull();
    const folded = tab.querySelector<HTMLElement>('[data-slot="plan-removed"]');
    expect(folded?.textContent).toContain('Passage removed');
    await user.click(within(removed).getByRole('button', { name: /Show in v3/ }));
    expect(folded?.dataset.revealed).toBe('true');
    // The changed passage still has the quote: it is taken over with it.
    await user.click(within(changed).getByRole('button', { name: 'Take over' }));
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({ kind: 'comment', block: 6, quote: 'with backoff', comment: 'How often?' }),
      ]);
    });
  });

  it('an answered version shows its changes read-only, without "Take over"', async () => {
    start('approvedFresh', withV1Annotations([ON_INTRO]));
    const tab = await findTab();
    await waitFor(() => {
      expect(changesOf(tab)).toContain('changed');
    });
    const list = await waitFor(() => {
      const found = tab.querySelector<HTMLElement>('[data-slot="plan-previous-annotations"]');
      expect(found).not.toBeNull();
      return required(found);
    });
    expect(list.querySelector('[data-carry="changed"]')).not.toBeNull();
    expect(within(list).queryByRole('button', { name: 'Take over' })).toBeNull();
    expect(within(tab).queryByRole('button', { name: 'Comment on this passage' })).toBeNull();
  });

  it('"Changes" compares with any older stored version; "+N −M" stays on v(n−1)', async () => {
    const h = start('fresh');
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('radio', { name: 'Changes to v2' }));
    await user.click(await within(tab).findByRole('button', { name: 'Compare with v2' }));
    const items = await screen.findAllByRole('menuitemradio');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('previous version'),
      expect.stringContaining('v1'),
    ]);
    await user.click(screen.getByRole('menuitemradio', { name: /^v1/ }));
    expect(await within(tab).findByRole('radio', { name: 'Changes to v1' })).toBeTruthy();
    await waitFor(() => {
      const removed = [...tab.querySelectorAll('tr[data-kind="remove"]')].map((row) => row.textContent);
      expect(removed.some((text) => text.includes('Replace the SQLite registry with JSON files.'))).toBe(
        true,
      );
    });
    expect(h.commands('plan.read').map((cmd) => cmd.version)).toContain(1);
    const header = tab.querySelector<HTMLElement>('[data-slot="plan-panel"] header');
    await waitFor(() => {
      expect(header?.querySelector('[data-slot="plan-change-stats"]')?.textContent).toContain('to v2');
    });
  });

  it('an expired plan card says that its annotations are not sent along', async () => {
    const h = renderWithHost((key) => <DecisionBar sessionKey={key('expired')} />, { entries: ['expired'] });
    harness = h;
    const decision = h.host
      .view(DEMO_ENTRIES.expired)
      ?.decisions.find((d): d is PlanDecision => d.id === sampleId('dc', 0xa61) && d.kind === 'plan');
    if (decision === undefined) throw new Error('expired plan missing');
    expect(document.querySelector('[data-slot="expired-annotations"]')).toBeNull();
    act(() => {
      h.host.pushOps(DEMO_ENTRIES.expired, [
        { op: 'decision.upsert', decision: { ...decision, annotations: [ON_INTRO, ON_RISKS] } },
      ]);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-slot="expired-annotations"]')?.textContent).toBe(
        '2 annotations will not be sent along',
      );
    });
  });
});

describe('PlanAnnotator with a previous version (WP-130 §2)', () => {
  function renderAnnotator(oldText: string, newText: string) {
    return render(
      <TooltipProvider>
        <FeatureSlotsProvider slots={TEST_SLOTS}>
          <PlanAnnotator
            sessionKey="host:en_test"
            text={newText}
            annotations={[]}
            onChange={null}
            previous={{ version: 3, text: oldText }}
          />
        </FeatureSlotsProvider>
      </TooltipProvider>,
    );
  }

  it('removed passages stand folded where they were and unfold struck through', async () => {
    const user = userEvent.setup();
    const view = renderAnnotator(
      ['## Plan', '', '- Keep this', '- Drop the cache', '', '## End'].join('\n'),
      ['## Plan', '', '- Keep this', '', '## End'].join('\n'),
    );
    const removed = view.container.querySelector<HTMLElement>('[data-slot="plan-removed"]');
    expect(removed?.dataset.planRemoved).toBe('2');
    // Right before "## End" (block 2).
    expect(removed?.nextElementSibling).toBe(block(view.container, 2));
    const button = within(required(removed)).getByRole('button', { name: 'Passage removed' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(removed?.querySelector('del')).toBeNull();
    await user.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(removed?.querySelector('del')?.textContent).toBe('- Drop the cache');
  });

  it('"Highlight changes" lists the removed words below a changed block', () => {
    act(() => {
      setHighlightChanges(true);
    });
    const view = renderAnnotator(
      'Remove the old SQLite dependency now and then.',
      'Remove the SQLite dependency now and then, with its build step.',
    );
    expect(changesOf(view.container)).toEqual(['changed']);
    const removed = view.container.querySelector('[data-slot="plan-removed-words"]');
    expect(removed?.textContent).toBe('Removed:old');
    expect([...(removed?.querySelectorAll('del') ?? [])].map((del) => del.textContent)).toEqual(['old']);
  });
});
