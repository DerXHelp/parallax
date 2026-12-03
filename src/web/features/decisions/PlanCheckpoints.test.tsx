import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanAnnotation } from '@shared/model';
import type { Command } from '@shared/protocol';
import { SidePanelHost } from '@web/shell/side-panel/SidePanelHost';
import { openSidePanel, resetSidePanelState } from '@web/shell/side-panel/state';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import { resetClientStore } from '@web/state/store';
import { resetDraftStore } from '../composer/state/drafts';
import { DecisionBar } from './DecisionBar';
import { DEMO_CHECKPOINT_PLAN_V1 } from './lib/demo-data';
import { resetPlanChanges } from './lib/plan-changes';
import { resetPlanNavigation } from './lib/plan-navigation';
import { renderWithHost, type Harness } from './lib/testing';
import { resetPlanAnnotations } from './state/annotations';
import { resetDecisionBarState } from './state/bar-store';
import { resetPlanData } from './state/plan-data';

/**
 * WP-130 §3 (ADR-275) with the `checkpoints` demo (v2 open, v1 answered): the checkpoints above the
 * plan (groups, jump, answer → comment, read-only answers, folding the block), the summary in the
 * card, the outline (row, "Wide" column, jumps) and folding sections (annotations stay and count).
 */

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
  resetPlanNavigation();
  resetDraftStore();
  localStorage.clear();
});

function start(
  options: { panel?: boolean; onCommand?: (cmd: Command, host: FakeHost) => FakeAck | undefined } = {},
): Harness {
  const h = renderWithHost(
    (key) => (
      <>
        {options.panel === false ? null : <SidePanelHost sessionKey={key('checkpoints')} />}
        <DecisionBar sessionKey={key('checkpoints')} />
      </>
    ),
    { entries: ['checkpoints'], onCommand: options.onCommand },
  );
  harness = h;
  if (options.panel !== false) {
    act(() => {
      openSidePanel(h.key('checkpoints'), 'plan');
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

function checkpointsOf(tab: HTMLElement): HTMLElement {
  return required(tab.querySelector<HTMLElement>('[data-slot="plan-checkpoints"]'));
}

function lastAnnotations(h: Harness): PlanAnnotation[] {
  return h.commands('decision.annotatePlan').at(-1)?.annotations ?? [];
}

async function showV1(tab: HTMLElement): Promise<void> {
  const user = userEvent.setup();
  await user.click(within(tab).getByRole('button', { name: 'Plan version: v2' }));
  await user.click(await screen.findByRole('menuitemradio', { name: /^v1/ }));
  await within(tab).findByRole('heading', { name: 'Plan v1' });
}

describe('checkpoints (WP-130 §3)', () => {
  it('stand above the plan in three groups, each entry at its block', async () => {
    start();
    const tab = await findTab();
    const section = checkpointsOf(tab);
    expect(section.querySelector('[data-slot="plan-checkpoints-summary"]')?.textContent).toBe(
      '1 decision · 2 open questions · 2 risks',
    );
    const groups = [...section.querySelectorAll<HTMLElement>('[data-slot="plan-checkpoint-group"]')];
    expect(
      groups.map((group) => [group.dataset.group, within(group).getAllByRole('listitem').length]),
    ).toEqual([
      ['decisions', 1],
      ['questions', 2],
      ['risks', 2],
    ]);
    expect(within(section).getByRole('heading', { name: 'To decide' })).toBeTruthy();
    expect(within(section).getByRole('heading', { name: 'Open questions' })).toBeTruthy();
    expect(within(section).getByRole('heading', { name: 'Risks' })).toBeTruthy();
    const entries = [...section.querySelectorAll<HTMLElement>('[data-slot="plan-checkpoint"]')];
    expect(entries.map((entry) => entry.dataset.block)).toEqual(['3', '5', '6', '14', '15']);
    expect(entries[0]?.textContent).toBe('File name: the session title or the date?');
    // Above the plan.
    expect(section.compareDocumentPosition(block(tab, 0)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Only open questions take an answer.
    expect(within(section).getAllByRole('textbox')).toHaveLength(2);
  });

  it('a click on an entry shows its place in the plan (focus and a short mark)', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(
      within(checkpointsOf(tab)).getByRole('button', {
        name: 'Paths in the transcript may reveal private folders',
      }),
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(block(tab, 15));
    });
    expect(block(tab, 15).dataset.revealed).toBe('true');
  });

  it('an answer becomes "Answer: …" on the question block; the next open question gets the focus', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    const section = checkpointsOf(tab);
    const field = within(section).getByRole('textbox', {
      name: /^Answer to: I assume tool results stay folded/,
    });
    await user.type(field, 'Yes, folded.{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toEqual([
        expect.objectContaining({ kind: 'comment', block: 5, quote: '', comment: 'Answer: Yes, folded.' }),
      ]);
    });
    const answered = required(
      section.querySelector<HTMLElement>('[data-slot="plan-checkpoint"][data-block="5"]'),
    );
    expect(answered.dataset.answered).toBe('true');
    expect(within(answered).getByText('Answer: Yes, folded.')).toBeTruthy();
    expect(within(answered).getByText('Answered')).toBeTruthy();
    expect(within(answered).queryByRole('textbox')).toBeNull();
    const next = within(section).getByRole('textbox', { name: /^Answer to: Should images be embedded/ });
    await waitFor(() => {
      expect(document.activeElement).toBe(next);
    });
    // The note stands below the question in the plan; the tab and the card count the answer.
    expect(within(block(tab, 5)).getByText('Answer: Yes, folded.')).toBeTruthy();
    const counted = '1 decision · 1 of 2 questions answered · 2 risks';
    expect(section.querySelector('[data-slot="plan-checkpoints-summary"]')?.textContent).toBe(counted);
    expect(document.querySelector('[data-slot="plan-checkpoint-summary"]')?.textContent).toBe(counted);
    // Escape clears a field; an empty answer adds nothing.
    await user.type(next, 'maybe');
    await user.keyboard('{Escape}');
    expect((next as HTMLInputElement).value).toBe('');
    await user.keyboard('{Enter}');
    expect(lastAnnotations(h)).toHaveLength(1);
  });

  it('an answered version shows its answers read-only, an open question there "Not answered"', async () => {
    start();
    const tab = await findTab();
    await showV1(tab);
    await waitFor(() => {
      expect(within(checkpointsOf(tab)).getByText('Answer: Linked – keep the file small.')).toBeTruthy();
    });
    const section = checkpointsOf(tab);
    expect(within(section).queryByRole('textbox')).toBeNull();
    expect(section.querySelector('[data-slot="plan-checkpoints-summary"]')?.textContent).toBe(
      '1 of 1 question answered · 1 risk',
    );
  });

  it('a stored version without answers says "Not answered" (no field)', async () => {
    start({
      onCommand: (cmd) =>
        cmd.name === 'plan.read' && cmd.version === 1
          ? { ok: true, result: { version: 1, text: DEMO_CHECKPOINT_PLAN_V1, annotations: [] } }
          : undefined,
    });
    const tab = await findTab();
    await showV1(tab);
    await waitFor(() => {
      expect(within(checkpointsOf(tab)).getByText('Not answered')).toBeTruthy();
    });
    expect(within(checkpointsOf(tab)).queryByRole('textbox')).toBeNull();
  });

  it('the block folds; the choice holds for this window (also for other versions)', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    const toggle = within(checkpointsOf(tab)).getByRole('button', { name: 'Checkpoints' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(tab.querySelectorAll('[data-slot="plan-checkpoint"]')).toHaveLength(0);
    // The summary stays visible.
    expect(checkpointsOf(tab).querySelector('[data-slot="plan-checkpoints-summary"]')?.textContent).toBe(
      '1 decision · 2 open questions · 2 risks',
    );
    await showV1(tab);
    await waitFor(() => {
      expect(
        within(checkpointsOf(tab)).getByRole('button', { name: 'Checkpoints' }).getAttribute('aria-expanded'),
      ).toBe('false');
    });
  });

  it('the card counts the checkpoints; the inline plan of the card has neither checkpoints nor outline', async () => {
    start({ panel: false });
    const user = userEvent.setup();
    expect(await screen.findByText('Plan v2 ready')).toBeTruthy();
    expect(document.querySelector('[data-slot="plan-checkpoint-summary"]')?.textContent).toBe(
      '1 decision · 2 open questions · 2 risks',
    );
    await user.click(screen.getByRole('button', { name: 'Open plan' }));
    const inline = await waitFor(() =>
      required(document.querySelector<HTMLElement>('[data-slot="plan-inline"]')),
    );
    await waitFor(() => {
      expect(inline.querySelectorAll('[data-plan-block]').length).toBeGreaterThan(0);
    });
    expect(inline.querySelector('[data-slot="plan-checkpoints"]')).toBeNull();
    expect(inline.querySelector('[data-slot="plan-outline"]')).toBeNull();
  });
});

describe('outline and folding (WP-130 §3)', () => {
  it('a row of the headings (levels 2–3 below the one H1) jumps to a heading', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    const nav = within(tab).getByRole('navigation', { name: 'Outline' });
    expect(nav.dataset.variant).toBe('row');
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Decisions', 'Open questions', 'Steps', 'Formatting', 'Risks', 'Verification']);
    await user.click(within(nav).getByRole('button', { name: 'Verification' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(block(tab, 16));
    });
  });

  it('with the panel "Wide" the outline is a column on the left', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    expect(tab.querySelector('[data-slot="plan-outline"][data-variant="sidebar"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Make panel wide' }));
    await waitFor(() => {
      expect(tab.querySelector('[data-slot="plan-outline"][data-variant="sidebar"]')).not.toBeNull();
    });
  });

  it('a section folds at its heading – its annotations stay, are counted and jumps unfold it', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(block(tab, 9)).getByRole('button', { name: 'Comment on this passage' }));
    await user.type(within(tab).getByRole('textbox', { name: 'Comment' }), 'Which dialog?{Enter}');
    await waitFor(() => {
      expect(lastAnnotations(h)).toHaveLength(1);
    });
    const sent = h.commands('decision.annotatePlan').length;

    const fold = within(block(tab, 7)).getByRole('button', { name: 'Fold the section “Steps”' });
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    await user.click(fold);
    // Steps, its list and "Formatting" with its item are hidden; "Risks" is not.
    for (const hidden of [8, 9, 10, 11, 12]) {
      expect(tab.querySelector(`[data-plan-block="${String(hidden)}"]`)).toBeNull();
    }
    expect(tab.querySelector('[data-plan-block="13"]')).not.toBeNull();
    const unfold = within(block(tab, 7)).getByRole('button', { name: 'Unfold the section “Steps”' });
    expect(unfold.getAttribute('aria-expanded')).toBe('false');
    const note = required(block(tab, 7).querySelector<HTMLElement>('[data-slot="plan-folded"]'));
    expect(note.textContent).toContain('5 passages hidden');
    expect(note.querySelector('[data-slot="plan-folded-annotations"]')?.textContent).toBe('1 annotation');
    expect(note.getAttribute('aria-label')).toBe(
      '5 passages hidden, 1 annotation, Unfold the section “Steps”',
    );
    const nav = within(tab).getByRole('navigation', { name: 'Outline' });
    expect(within(nav).getByRole('button', { name: 'Steps (folded)' })).toBeTruthy();
    // Folding never touches the annotations.
    expect(h.commands('decision.annotatePlan')).toHaveLength(sent);
    expect(tab.querySelector('[data-slot="plan-annotation-count"]')?.textContent).toBe('1 annotation');

    // "Next annotation" unfolds the section around it.
    await user.click(within(tab).getByRole('button', { name: 'Next annotation' }));
    await waitFor(() => {
      expect(tab.querySelector('[data-plan-block="9"]')).not.toBeNull();
    });
    // Folded again, the outline entry of a heading inside unfolds it and jumps there.
    await user.click(within(block(tab, 7)).getByRole('button', { name: 'Fold the section “Steps”' }));
    expect(tab.querySelector('[data-plan-block="11"]')).toBeNull();
    await user.click(within(nav).getByRole('button', { name: 'Formatting' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(block(tab, 11));
    });
    // The line below a folded heading unfolds it as well.
    await user.click(within(block(tab, 7)).getByRole('button', { name: 'Fold the section “Steps”' }));
    await user.click(required(block(tab, 7).querySelector<HTMLElement>('[data-slot="plan-folded"]')));
    expect(tab.querySelector('[data-plan-block="9"]')).not.toBeNull();
  });

  it('an editor with unsaved text keeps its section open', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(block(tab, 9)).getByRole('button', { name: 'Comment on this passage' }));
    const editor = within(tab).getByRole('textbox', { name: 'Comment' });
    await user.type(editor, 'Draft');
    await user.click(within(block(tab, 7)).getByRole('button', { name: 'Fold the section “Steps”' }));
    expect(tab.querySelector('[data-plan-block="9"]')).not.toBeNull();
    expect(document.activeElement).toBe(editor);
  });

  it('a checkpoint inside a folded section unfolds it', async () => {
    start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(block(tab, 13)).getByRole('button', { name: 'Fold the section “Risks”' }));
    expect(tab.querySelector('[data-plan-block="14"]')).toBeNull();
    await user.click(
      within(checkpointsOf(tab)).getByRole('button', { name: /^Large transcripts \(over 10 MB\)/ }),
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(block(tab, 14));
    });
  });
});
