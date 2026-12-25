import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useComposerFocusTarget } from '@web/shell/composer-focus';
import { SidePanelHost } from '@web/shell/side-panel/SidePanelHost';
import { openSidePanel, resetSidePanelState } from '@web/shell/side-panel/state';
import { useDecisions } from '@web/state/hooks';
import { resetClientStore } from '@web/state/store';
import { resetDraftStore } from '../composer/state/drafts';
import { TranscriptCard } from './components/TranscriptCard';
import { DecisionBar } from './DecisionBar';
import { DEMO_ENTRIES, type DemoEntry } from './lib/demo-data';
import { openBlockComment, renderWithHost, type Harness } from './lib/testing';
import { resetPlanAnnotations } from './state/annotations';
import { resetDecisionBarState } from './state/bar-store';
import { getDecisionDraft } from './state/decision-drafts';
import { resetPlanData } from './state/plan-data';

/** WP-167: entries survive another session, decision or tab; the focus after an answer; held keys. */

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
  resetDraftStore();
  localStorage.clear();
});

/** Stands in for the composer (focus target of its session). */
function FakeComposer({ sessionKey }: { sessionKey: string }) {
  useComposerFocusTarget(sessionKey, () => {
    document.getElementById('fake-composer')?.focus();
  });
  return <textarea id="fake-composer" aria-label="Message" />;
}

/** One session at a time, like the session pane. */
function Switcher({ keys }: { keys: readonly string[] }) {
  const [index, setIndex] = useState(0);
  const key = keys[index] ?? '';
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIndex((index + 1) % keys.length);
        }}
      >
        switch
      </button>
      <DecisionBar key={key} sessionKey={key} />
      <FakeComposer key={`c${key}`} sessionKey={key} />
    </>
  );
}

function startSwitcher(entry: DemoEntry): Harness {
  harness = renderWithHost((key) => <Switcher keys={[key(entry), key('idle')]} />, {
    entries: [entry, 'idle'],
  });
  return harness;
}

async function awayAndBack(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'switch' }));
  await waitFor(() => {
    expect(document.querySelector('[data-decision-id]')).toBeNull();
  });
  await user.click(screen.getByRole('button', { name: 'switch' }));
}

function firstDecisionId(h: Harness, entry: DemoEntry) {
  const id = h.host.view(DEMO_ENTRIES[entry])?.decisions[0]?.id;
  if (id === undefined) throw new Error('no decision');
  return id;
}

describe('entries of a decision (WP-167)', () => {
  it('the reason of a denial survives another session, takes no focus on return and goes with the answer', async () => {
    const h = startSwitcher('permission');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More ways to deny' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deny with a reason…' }));
    await user.type(await screen.findByRole('textbox', { name: 'Reason for Claude' }), 'Use pnpm');
    await awayAndBack(user);
    const reason = await screen.findByRole('textbox', { name: 'Reason for Claude' });
    expect((reason as HTMLTextAreaElement).value).toBe('Use pnpm');
    expect(document.activeElement).not.toBe(reason);
    const id = firstDecisionId(h, 'permission');
    await user.click(screen.getByRole('button', { name: 'Send denial' }));
    await waitFor(() => {
      expect(getDecisionDraft(id, 'denial')).toBeNull();
    });
  });

  it('answers of a question survive another session', async () => {
    const h = startSwitcher('question');
    const user = userEvent.setup();
    const id = firstDecisionId(h, 'question');
    const option = (await screen.findAllByRole('radio'))[0];
    if (option === undefined) throw new Error('no option');
    await user.click(option);
    expect(getDecisionDraft(id, 'question')).not.toBeNull();
    // What the card shows: the active question and every choice.
    const shown = () =>
      [...document.querySelectorAll('[role="tab"], [role="radio"], [role="checkbox"]')].map(
        (element) =>
          `${element.textContent}|${String(element.getAttribute('aria-checked'))}|${String(element.getAttribute('aria-selected'))}`,
      );
    const before = shown();
    expect(before.some((entry) => entry.includes('|true|'))).toBe(true);
    await awayAndBack(user);
    await waitFor(() => {
      expect(shown()).toEqual(before);
    });
  });

  it('a form of an MCP server survives another session and is never written to the browser storage', async () => {
    startSwitcher('elicitForm');
    const user = userEvent.setup();
    const field = (await screen.findAllByRole('textbox'))[0] as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'top-secret-value' } });
    await awayAndBack(user);
    await waitFor(() => {
      expect((screen.queryAllByRole('textbox')[0] as HTMLInputElement | undefined)?.value).toBe(
        'top-secret-value',
      );
    });
    expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('top-secret-value');
  });

  it('an open comment in the plan survives closing the tab', async () => {
    const h = renderWithHost(
      (key) => (
        <>
          <SidePanelHost sessionKey={key('plan')} />
          <DecisionBar sessionKey={key('plan')} />
        </>
      ),
      { entries: ['plan'] },
    );
    harness = h;
    const user = userEvent.setup();
    const openTab = async () => {
      act(() => {
        openSidePanel(h.key('plan'), 'plan');
      });
      const tab = await screen.findByRole('complementary', { name: 'Plan' });
      return waitFor(() => {
        const block = tab.querySelector<HTMLElement>('[data-plan-block="1"]');
        if (block === null) throw new Error('no block');
        return block;
      });
    };
    await openBlockComment(user, await openTab());
    await user.type(screen.getByRole('textbox', { name: 'Comment' }), 'Half a sentence');
    act(() => {
      openSidePanel(h.key('plan'), 'files');
    });
    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Comment' })).toBeNull();
    });
    const block = await openTab();
    const field = within(block).getByRole<HTMLTextAreaElement>('textbox', { name: 'Comment' });
    expect(field.value).toBe('Half a sentence');
    // "Implement" asks first.
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await screen.findByRole('dialog', { name: 'Not sent yet' });
    expect(
      within(dialog).getByText('A comment you are writing in the plan has not been sent yet'),
    ).toBeTruthy();
    expect(h.commands('decision.respond')).toHaveLength(0);

    // The Ctrl+Enter that opened it is still held: its repeats choose nothing.
    const first = within(dialog).getAllByRole('button')[0];
    if (first === undefined) throw new Error('no button');
    expect(fireEvent.keyDown(first, { key: 'Enter', ctrlKey: true, repeat: true })).toBe(false);
    expect(fireEvent.keyDown(first, { key: 'Enter' })).toBe(true);
  });
});

describe('after an answer (WP-167)', () => {
  it('without another decision the message field gets the focus', async () => {
    startSwitcher('permission');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Allow once' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Message' }));
    });
  });

  it('a held Ctrl+Enter does not answer the next card', async () => {
    const h = renderWithHost((key) => <DecisionBar sessionKey={key('permission')} />, {
      entries: ['permission'],
    });
    harness = h;
    const allow = await screen.findByRole('button', { name: 'Allow once' });
    const card = allow.closest<HTMLElement>('[data-decision-id]');
    if (card === null) throw new Error('no card');
    act(() => {
      card.focus();
    });
    fireEvent.keyDown(card, { key: 'Enter', ctrlKey: true, repeat: true });
    expect(h.commands('decision.respond')).toHaveLength(0);
    fireEvent.keyDown(card, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(h.commands('decision.respond')).toHaveLength(1);
    });
  });

  it('the main button of a permission shows its keys, the denial does not', async () => {
    harness = renderWithHost((key) => <DecisionBar sessionKey={key('permission')} />, {
      entries: ['permission'],
    });
    const allow = await screen.findByRole('button', { name: 'Allow once' });
    expect(allow.querySelectorAll('kbd')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Deny' }).querySelector('kbd')).toBeNull();
  });
});

describe('plan tab (WP-167)', () => {
  it('title and tools are one row each, the bar of the view included; the card in the transcript drops the plan text', async () => {
    const h = renderWithHost(
      (key) => (
        <>
          <SidePanelHost sessionKey={key('plan')} />
          <PlanTranscriptCard sessionKey={key('plan')} />
          <DecisionBar sessionKey={key('plan')} />
        </>
      ),
      { entries: ['plan'] },
    );
    harness = h;
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="decision-card-transcript"]');
      if (found === null) throw new Error('no card');
      return found;
    });
    expect(card.querySelector('[data-slot="transcript-plan"]')).not.toBeNull();
    act(() => {
      openSidePanel(h.key('plan'), 'plan');
    });
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    await waitFor(() => {
      expect(tab.querySelector('header [data-slot="plan-annotation-bar"]')).not.toBeNull();
    });
    expect(card.querySelector('[data-slot="transcript-plan"]')).toBeNull();
    const header = tab.querySelector('[data-slot="plan-panel"] > header');
    expect([...(header?.children ?? [])].map((row) => row.getAttribute('data-slot'))).toEqual([
      'plan-title-row',
      'plan-tools-row',
    ]);
    // The demo plan is too short for an outline: no row of its own above the text.
    expect(tab.querySelector('[data-slot="plan-annotator-top"]')).toBeNull();
  });
});

function PlanTranscriptCard({ sessionKey }: { sessionKey: string }) {
  const decision = useDecisions(sessionKey)[0];
  return decision === undefined ? null : <TranscriptCard sessionKey={sessionKey} decision={decision} />;
}
