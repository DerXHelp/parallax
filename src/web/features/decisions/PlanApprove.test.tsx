import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@shared/common';
import { makeError, type ErrorCode } from '@shared/errors';
import type { PlanAnnotation, PlanDecision } from '@shared/model';
import type { Command } from '@shared/protocol';
import { samplePlanAnnotation } from '@shared/samples';
import { translate, type TranslationKey, type TranslationParams } from '@web/i18n';
import { buildPlanFeedback, planHintsSection, planWithHints } from '@web/lib/plan-feedback';
import { SidePanelHost } from '@web/shell/side-panel/SidePanelHost';
import { openSidePanel, resetSidePanelState } from '@web/shell/side-panel/state';
import type { FakeAck, FakeHost } from '@web/state/fake-host';
import { resetClientStore } from '@web/state/store';
import { getDraft, resetDraftStore, setDraft } from '../composer/state/drafts';
import { DecisionBar } from './DecisionBar';
import { needsApproveConfirm } from './lib/approve';
import { DEMO_ENTRIES, DEMO_PLAN, type DemoEntry } from './lib/demo-data';
import { openBlockComment, renderWithHost, type Harness } from './lib/testing';
import { resetPlanAnnotations } from './state/annotations';
import { resetDecisionBarState } from './state/bar-store';
import { resetPlanData } from './state/plan-data';

// UI tests with many key strokes (docs/wp/FLAKES.md): keep a margin.
vi.setConfig({ testTimeout: 60_000 });

const t = (key: TranslationKey, params?: TranslationParams) => translate('en', key, params);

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

function start(
  options: {
    panel?: boolean;
    openTab?: boolean;
    entry?: DemoEntry;
    onCommand?: (cmd: Command, host: FakeHost) => FakeAck | undefined;
  } = {},
): Harness {
  const entry = options.entry ?? 'plan';
  const h = renderWithHost(
    (key) => (
      <>
        {options.panel === false ? null : <SidePanelHost sessionKey={key(entry)} />}
        <DecisionBar sessionKey={key(entry)} />
      </>
    ),
    { entries: [entry], onCommand: options.onCommand },
  );
  harness = h;
  if (options.openTab === true) {
    act(() => {
      openSidePanel(h.key(entry), 'plan');
    });
  }
  return h;
}

function approvals(h: Harness) {
  return h.commands('decision.respond').map((cmd) => cmd.response);
}

/** A comment on the intro of the demo plan (block 1). */
const NOTE = samplePlanAnnotation({
  id: 'pa_test_1',
  block: 1,
  quote: 'atomic JSON files',
  prefix: 'Replace the SQLite registry with ',
  suffix: ' and schema versions',
  comment: 'Which library?',
});

function openDecision(h: Harness): PlanDecision {
  const decision = h.host.view(DEMO_ENTRIES.plan)?.decisions[0];
  if (decision?.kind !== 'plan') throw new Error('plan decision missing');
  return decision;
}

/** Annotations as the server would echo them (decision.upsert). */
function annotate(h: Harness, annotations: PlanAnnotation[] = [NOTE]): void {
  const decision = openDecision(h);
  act(() => {
    h.host.pushOps(DEMO_ENTRIES.plan, [{ op: 'decision.upsert', decision: { ...decision, annotations } }]);
  });
}

function confirmation(): Promise<HTMLElement> {
  return screen.findByRole('dialog', { name: 'Not sent yet' });
}

describe('"Implement" asks first (WP-140 §1)', () => {
  it('without annotations and text it answers at once – no confirmation', async () => {
    const h = start();
    const user = userEvent.setup();
    const main = await screen.findByRole('button', { name: 'Implement · Auto' });
    expect(main.getAttribute('aria-haspopup')).toBeNull();
    await user.click(main);
    expect(approvals(h)).toEqual([
      { kind: 'plan', response: { behavior: 'approve', mode: 'auto', editedPlan: null } },
    ]);
    expect(document.querySelector('[data-slot="plan-approve-confirm"]')).toBeNull();
  });

  it('annotations made in the plan tab: it asks; Escape closes without an answer, the focus returns', async () => {
    const h = start({ openTab: true });
    const user = userEvent.setup();
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    const block = await waitFor(() => {
      const found = tab.querySelector<HTMLElement>('[data-plan-block="1"]');
      if (found === null) throw new Error('block missing');
      return found;
    });
    await openBlockComment(user, block);
    await user.type(within(tab).getByRole('textbox', { name: 'Comment' }), 'Explain why.{Enter}');
    await waitFor(() => {
      expect(h.commands('decision.annotatePlan')).toHaveLength(1);
    });
    const main = screen.getByRole('button', { name: 'Implement · Auto' });
    expect(main.getAttribute('aria-haspopup')).toBe('dialog');
    await user.click(main);
    const dialog = await confirmation();
    expect(dialog.textContent).toContain('1 annotation has not been sent yet');
    expect(dialog.textContent).not.toContain('message field has not been sent');
    expect(main.getAttribute('aria-expanded')).toBe('true');
    expect(approvals(h)).toEqual([]);
    // The safe choice comes first and gets the focus.
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(dialog).getByRole('button', { name: 'Keep planning with 1 annotation' }),
      );
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Not sent yet' })).toBeNull();
    });
    expect(approvals(h)).toEqual([]);
    expect(document.activeElement).toBe(main);
  });

  it('"Implement with notes" sends the plan plus the notes as editedPlan and clears the composer', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    annotate(h);
    act(() => {
      setDraft(h.key('plan'), 'Keep it small.');
    });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await confirmation();
    expect(dialog.textContent).toContain('1 annotation has not been sent yet');
    expect(dialog.textContent).toContain('Your text in the message field has not been sent yet');
    await user.click(within(dialog).getByRole('button', { name: 'Implement with notes · Auto' }));
    await waitFor(() => {
      expect(approvals(h)).toHaveLength(1);
    });
    const editedPlan = planWithHints(DEMO_PLAN, [NOTE], 'Keep it small.', t);
    expect(editedPlan.startsWith(`${DEMO_PLAN}\n\n---\n\n## Notes for implementation\n`)).toBe(true);
    expect(editedPlan).toContain('Which library?');
    expect(approvals(h)).toEqual([
      { kind: 'plan', response: { behavior: 'approve', mode: 'auto', editedPlan } },
    ]);
    await waitFor(() => {
      expect(getDraft(h.key('plan'))).toBe('');
    });
  });

  it('with a mode from the ▾ menu and a fresh context the notes go with approve_fresh_context', async () => {
    localStorage.setItem('parallax.decisions.approveFresh', 'true');
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto · fresh context' });
    await user.click(screen.getByRole('button', { name: 'How should Claude implement the plan?' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Manual – approve each change' }));
    annotate(h);
    await user.click(await screen.findByRole('button', { name: 'Implement · Manual · fresh context' }));
    const dialog = await confirmation();
    await user.click(
      within(dialog).getByRole('button', { name: 'Implement with notes · Manual · fresh context' }),
    );
    await waitFor(() => {
      expect(approvals(h)).toEqual([
        {
          kind: 'plan',
          response: {
            behavior: 'approve_fresh_context',
            mode: 'default',
            editedPlan: planWithHints(DEMO_PLAN, [NOTE], '', t),
          },
        },
      ]);
    });
  });

  it('only text in the composer: it asks too; "Keep planning with your text" revises with it', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    act(() => {
      setDraft(h.key('plan'), 'Add tests first');
    });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await confirmation();
    const unsent = dialog.querySelector('[data-slot="plan-approve-unsent"]');
    expect(unsent?.textContent).toBe('Your text in the message field has not been sent yet');
    expect(within(dialog).getByRole('button', { name: 'Implement without the text' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Keep planning with your text' }));
    await waitFor(() => {
      expect(approvals(h)).toEqual([
        { kind: 'plan', response: { behavior: 'revise', feedback: 'Add tests first' } },
      ]);
    });
    await waitFor(() => {
      expect(getDraft(h.key('plan'))).toBe('');
    });
  });

  it('"Keep planning with N annotations" sends the same feedback as "Keep planning"', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    annotate(h);
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await confirmation();
    await user.click(within(dialog).getByRole('button', { name: 'Keep planning with 1 annotation' }));
    await waitFor(() => {
      expect(approvals(h)).toEqual([
        {
          kind: 'plan',
          response: { behavior: 'revise', feedback: buildPlanFeedback(DEMO_PLAN, [NOTE], '', t) },
        },
      ]);
    });
  });

  it('"Discard and implement" is the answer of before; the composer keeps its text', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    annotate(h);
    act(() => {
      setDraft(h.key('plan'), 'later');
    });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await confirmation();
    await user.click(within(dialog).getByRole('button', { name: 'Discard and implement' }));
    await waitFor(() => {
      expect(approvals(h)).toEqual([
        { kind: 'plan', response: { behavior: 'approve', mode: 'auto', editedPlan: null } },
      ]);
    });
    expect(getDraft(h.key('plan'))).toBe('later');
  });

  it('Mod+Enter on the card asks as well', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    annotate(h);
    const card = document.querySelector<HTMLElement>('[data-decision-id]');
    act(() => {
      card?.focus();
    });
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(await confirmation()).toBeTruthy();
    expect(approvals(h)).toEqual([]);
  });

  it('annotations of the inline plan (no side panel) count as well', async () => {
    const h = start({ panel: false });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Open plan' }));
    const inline = document.querySelector<HTMLElement>('[data-slot="plan-inline"]');
    if (inline === null) throw new Error('inline plan missing');
    const block = inline.querySelector<HTMLElement>('[data-plan-block="1"]');
    if (block === null) throw new Error('block missing');
    await openBlockComment(user, block);
    await user.type(within(inline).getByRole('textbox', { name: 'Comment' }), 'Shorter.{Enter}');
    await waitFor(() => {
      expect(h.commands('decision.annotatePlan')).toHaveLength(1);
    });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    expect((await confirmation()).textContent).toContain('1 annotation has not been sent yet');
    expect(approvals(h)).toEqual([]);
  });

  it('too long: "Implement with notes" and "Keep planning" are disabled with a hint', async () => {
    const h = start();
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    act(() => {
      setDraft(h.key('plan'), 'x'.repeat(LIMITS.planChars));
    });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await confirmation();
    const hints = within(dialog).getByRole('button', { name: 'Implement with notes · Auto' });
    expect(hints).toHaveProperty('disabled', true);
    expect(dialog.textContent).toMatch(/The plan with notes is too long \([\d,.]+ of 200,000 characters\)/);
    expect(within(dialog).getByRole('button', { name: 'Keep planning with your text' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(dialog.textContent).toContain('The feedback is too long');
    // The plain answer stays possible.
    expect(within(dialog).getByRole('button', { name: 'Implement without the text' })).toHaveProperty(
      'disabled',
      false,
    );
    expect(approvals(h)).toEqual([]);
  });

  it('a refused answer shows in the confirmation (role="alert"); the card stays', async () => {
    const h = start({
      onCommand: (cmd) =>
        cmd.name === 'decision.respond' ? { ok: false, error: makeError('MODE_NOT_ALLOWED') } : undefined,
    });
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto' });
    annotate(h);
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    const dialog = await confirmation();
    await user.click(within(dialog).getByRole('button', { name: 'Implement with notes · Auto' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('The answer could not be sent');
    expect(alert.textContent).toContain('This permission mode is not allowed for the profile.');
    expect(approvals(h)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Implement · Auto' })).toBeTruthy();
  });

  it('WP-140 review: a fresh start that failed after the server took the notes clears the composer; a refused one keeps it', async () => {
    localStorage.setItem('parallax.decisions.approveFresh', 'true');
    let code: ErrorCode = 'MODE_NOT_ALLOWED';
    const h = start({
      onCommand: (cmd) =>
        cmd.name === 'decision.respond' ? { ok: false, error: makeError(code) } : undefined,
    });
    const user = userEvent.setup();
    await screen.findByRole('button', { name: 'Implement · Auto · fresh context' });
    annotate(h);
    act(() => {
      setDraft(h.key('plan'), 'Keep it small.');
    });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto · fresh context' }));
    const dialog = await confirmation();
    const withNotes = within(dialog).getByRole('button', {
      name: 'Implement with notes · Auto · fresh context',
    });
    // Checked before resolving: nothing went out, the text stays.
    await user.click(withNotes);
    await within(dialog).findByRole('alert');
    expect(approvals(h)).toHaveLength(1);
    expect(getDraft(h.key('plan'))).toBe('Keep it small.');
    // A start error comes after the server resolved the decision: the notes went out.
    code = 'CLAUDE_SPAWN_FAILED';
    await user.click(withNotes);
    await waitFor(() => {
      expect(approvals(h)).toHaveLength(2);
    });
    await waitFor(() => {
      expect(getDraft(h.key('plan'))).toBe('');
    });
  });

  it('an expired plan never asks (it cannot keep planning); nothing unsent never asks', () => {
    const h = start();
    const decision = openDecision(h);
    expect(needsApproveConfirm(h.key('plan'), decision)).toBe(false);
    act(() => {
      setDraft(h.key('plan'), 'text');
    });
    expect(needsApproveConfirm(h.key('plan'), decision)).toBe(true);
    expect(needsApproveConfirm(h.key('plan'), { ...decision, state: 'expired' })).toBe(false);
  });
});

describe('plan tab: view feedback, copy plan, approved with notes (WP-140 §1)', () => {
  /** user-event installs its own clipboard in `setup()`: replace it afterwards. */
  function stubClipboard(): ReturnType<typeof vi.fn> {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return writeText;
  }

  it('"View feedback" shows what "Keep planning" sends, switchable to the notes, with Copy', async () => {
    const h = start({ openTab: true });
    const user = userEvent.setup();
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    await within(tab).findByRole('button', { name: 'View feedback' });
    annotate(h);
    act(() => {
      setDraft(h.key('plan'), 'Also add tests.');
    });
    await user.click(within(tab).getByRole('button', { name: 'View feedback' }));
    const preview = await screen.findByRole('dialog', { name: 'What Claude would get' });
    const text = () => preview.querySelector('[data-slot="plan-feedback-preview-text"]')?.textContent;
    expect(text()).toBe(buildPlanFeedback(DEMO_PLAN, [NOTE], 'Also add tests.', t));
    await user.click(within(preview).getByRole('radio', { name: 'As notes' }));
    expect(text()).toBe(planHintsSection(DEMO_PLAN, [NOTE], 'Also add tests.', t));
    const writeText = stubClipboard();
    await user.click(within(preview).getByRole('button', { name: 'Copy text' }));
    expect(writeText).toHaveBeenCalledWith(planHintsSection(DEMO_PLAN, [NOTE], 'Also add tests.', t));
    // Read-only: nothing was answered.
    expect(approvals(h)).toEqual([]);
  });

  it('"View feedback" opens with the focus on the text, not on Copy; one Escape closes it', async () => {
    const h = start({ openTab: true });
    const user = userEvent.setup();
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    await within(tab).findByRole('button', { name: 'View feedback' });
    annotate(h);
    await user.click(within(tab).getByRole('button', { name: 'View feedback' }));
    const preview = await screen.findByRole('dialog', { name: 'What Claude would get' });
    // "Copy text" first would open its tooltip, which takes the first Escape (live check WP-140).
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('data-slot')).toBe('plan-feedback-preview-text');
    });
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(preview.isConnected).toBe(false);
    });
  });

  it('"View feedback" without anything to send: the focus is on the chosen view', async () => {
    start({ openTab: true });
    const user = userEvent.setup();
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    await user.click(await within(tab).findByRole('button', { name: 'View feedback' }));
    const preview = await screen.findByRole('dialog', { name: 'What Claude would get' });
    await waitFor(() => {
      expect(document.activeElement).toBe(within(preview).getByRole('radio', { name: 'As feedback' }));
    });
  });

  it('"View feedback" without anything to send says so', async () => {
    start({ openTab: true });
    const user = userEvent.setup();
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    await user.click(await within(tab).findByRole('button', { name: 'View feedback' }));
    const preview = await screen.findByRole('dialog', { name: 'What Claude would get' });
    expect(preview.textContent).toContain('Nothing to send yet');
    expect(within(preview).queryByRole('button', { name: 'Copy text' })).toBeNull();
  });

  it('"Copy plan" in the header copies the Markdown of the shown version', async () => {
    start({ openTab: true });
    const user = userEvent.setup();
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    const copy = await within(tab).findByRole('button', { name: 'Copy plan (Markdown)' });
    const writeText = stubClipboard();
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(DEMO_PLAN);
  });

  it('a version approved with notes says so and shows its notes read-only', async () => {
    start({ entry: 'approvedHints', openTab: true });
    const tab = await screen.findByRole('complementary', { name: 'Plan' });
    await waitFor(() => {
      expect(tab.querySelector('[data-slot="plan-status"]')?.textContent).toBe(
        'Approved with notes · Accept edits',
      );
    });
    await waitFor(() => {
      expect(tab.querySelectorAll('[data-slot="plan-annotation"]')).toHaveLength(3);
    });
    expect(tab.textContent).toContain('At most three retries.');
    // WP-140 §4: the replacement read-only – struck quote, "→ replacement", reason.
    const replace = tab.querySelector('[data-slot="plan-annotation"][data-kind="replace"]');
    expect(replace?.querySelector('[data-slot="plan-annotation-replacement"]')?.textContent).toBe(
      '→Replace withits runtime code',
    );
    expect(replace?.textContent).toContain('The export tool still builds with it.');
    expect(within(tab).queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(within(tab).queryByRole('button', { name: 'View feedback' })).toBeNull();
  });
});
