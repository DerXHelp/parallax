import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostState, PlanDecision } from '@shared/model';
import { samplePlanReview } from '@shared/samples';
import { SidePanelHost } from '@web/shell/side-panel/SidePanelHost';
import { openSidePanel, resetSidePanelState } from '@web/shell/side-panel/state';
import { useDecisions } from '@web/state/hooks';
import { resetClientStore } from '@web/state/store';
import { resetDraftStore } from '../composer/state/drafts';
import { CardReviewButton } from './components/plan-review';
import { DecisionBar } from './DecisionBar';
import { DEMO_ENTRIES, DEMO_REVIEW, demoHostState, type DemoEntry } from './lib/demo-data';
import { resetPlanChanges } from './lib/plan-changes';
import { resetPlanNavigation } from './lib/plan-navigation';
import { renderWithHost, type Harness } from './lib/testing';
import { resetPlanAnnotations } from './state/annotations';
import { resetDecisionBarState } from './state/bar-store';
import { resetPlanData } from './state/plan-data';
import { resetPlanReviewState } from './state/plan-review';

/**
 * WP-141 (ADR-294): the plan review in the plan tab and the card – "Review plan ▾" only with
 * `features.planReview`, the model menu, running / cancelled / failed / done, "Adopt" (a comment at
 * the place: a quote with Markdown, not found → the title), "Dismiss", "Adopt all", the markers in the
 * plan, the card's state and button, findings never count as unsent, an answered version read-only.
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
  resetPlanReviewState();
  resetDraftStore();
  localStorage.clear();
});

function start(options: { entry?: DemoEntry; openTab?: boolean; hostState?: HostState } = {}): Harness {
  const entry = options.entry ?? 'plan';
  const h = renderWithHost(
    (key) => (
      <>
        <SidePanelHost sessionKey={key(entry)} />
        <DecisionBar sessionKey={key(entry)} />
      </>
    ),
    { entries: [entry], hostState: options.hostState },
  );
  harness = h;
  h.host.planReviewDelayMs = 0;
  if (options.openTab !== false) {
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

function card(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-slot="decision-card"]');
  if (found === null) throw new Error('card missing');
  return found;
}

function block(tab: HTMLElement, index: number): HTMLElement {
  const found = tab.querySelector<HTMLElement>(`[data-plan-block="${String(index)}"]`);
  if (found === null) throw new Error(`block ${String(index)} missing`);
  return found;
}

function finding(tab: HTMLElement, id: string): HTMLElement {
  const found = tab.querySelector<HTMLElement>(`[data-slot="plan-finding"][data-finding-id="${id}"]`);
  if (found === null) throw new Error(`finding ${id} missing`);
  return found;
}

function openDecision(h: Harness, entry: DemoEntry): PlanDecision {
  const decision = h.host.view(DEMO_ENTRIES[entry])?.decisions[0];
  if (decision?.kind !== 'plan') throw new Error('plan decision missing');
  return decision;
}

const commentOf = (id: string) => DEMO_REVIEW.findings.find((candidate) => candidate.id === id)?.comment;

/** The card's "Review plan" for the session's plan decision as it is, and the same one while open. */
function CardButtons({ sessionKey }: { sessionKey: string }) {
  const decision = useDecisions(sessionKey).find((candidate) => candidate.kind === 'plan');
  if (decision?.kind !== 'plan') return null;
  return (
    <>
      <div data-testid={decision.state}>
        <CardReviewButton sessionKey={sessionKey} decision={decision} />
      </div>
      <div data-testid="open">
        <CardReviewButton sessionKey={sessionKey} decision={{ ...decision, state: 'open' }} />
      </div>
    </>
  );
}

describe('starting a review (WP-141)', () => {
  it('only for a host with features.planReview', async () => {
    const plain = demoHostState();
    start({ hostState: { ...plain, features: { ...plain.features, planReview: false } } });
    const tab = await findTab();
    expect(within(tab).queryByRole('button', { name: 'Review plan' })).toBeNull();
    expect(within(card()).queryByRole('button', { name: 'Review plan' })).toBeNull();
  });

  it('"Review plan" in the tab runs on the session’s model in the UI language, then shows the findings', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('button', { name: 'Review plan' }));
    await waitFor(() => {
      expect(h.commands('decision.reviewPlan')).toEqual([
        {
          name: 'decision.reviewPlan',
          entryId: DEMO_ENTRIES.plan,
          decisionId: openDecision(h, 'plan').id,
          model: 'haiku',
          language: 'en',
        },
      ]);
    });
    const review = await within(tab).findByRole('region', { name: 'Plan review' });
    await within(review).findByText('Mostly sound; two points need a closer look before implementing.');
    expect(within(review).getByText(/^Haiku · USD 0\.04$/)).toBeTruthy();
    const items = [...review.querySelectorAll<HTMLElement>('[data-slot="plan-finding"]')];
    expect(items.map((item) => [item.dataset.severity, item.dataset.state])).toEqual([
      ['medium', 'open'],
      ['low', 'open'],
    ]);
    // The tab's bar no longer offers the button – the block has "Review again".
    expect(within(tab).queryByRole('button', { name: 'Review plan' })).toBeNull();
    expect(within(review).getByRole('button', { name: 'Review again' })).toBeTruthy();
    // The block stands above the plan, the card names the open findings.
    expect(within(card()).getByRole('button', { name: /Review: 2 findings/ })).toBeTruthy();
  });

  it('the menu runs another model of the session for this review only', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('button', { name: 'Choose the model for this review' }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'HaikuModel of the session',
      'DefaultRecommended for most tasks',
      'SonnetBalanced',
      'OpusMost capable',
    ]);
    await user.click(screen.getByRole('menuitem', { name: /^Opus/ }));
    await waitFor(() => {
      expect(h.commands('decision.reviewPlan').map((cmd) => cmd.model)).toEqual(['opus']);
    });
    await within(tab).findByText(/^Opus · USD 0\.04$/);
    // "Review again" starts on the session's model again (the choice was for that run).
    await user.click(within(tab).getByRole('button', { name: 'Review again' }));
    await waitFor(() => {
      expect(h.commands('decision.reviewPlan').map((cmd) => cmd.model)).toEqual(['opus', 'haiku']);
    });
  });

  it('while it runs: the row with "Cancel"; cancelled, the button is back', async () => {
    const h = start();
    h.host.planReviewResult = 'hang';
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('button', { name: 'Review plan' }));
    const running = await within(tab).findByText('The reviewer is reading the plan and the code…');
    expect(running.closest('[data-slot="plan-review-running"]')).not.toBeNull();
    expect(within(card()).getByRole('button', { name: /Review running…/ })).toBeTruthy();
    expect(within(card()).queryByRole('button', { name: 'Review plan' })).toBeNull();
    await user.click(within(tab).getByRole('button', { name: 'Cancel' }));
    await within(tab).findByText('The review was cancelled.');
    expect(h.commands('decision.cancelPlanReview')).toHaveLength(1);
    expect(within(tab).getByRole('button', { name: 'Review plan' })).toBeTruthy();
    expect(within(card()).getByRole('button', { name: 'Review plan' })).toBeTruthy();
    expect(card().querySelector('[data-slot="plan-review-status"]')).toBeNull();
  });

  it('a failed review: the reason as an alert with "Review again"; the card says so', async () => {
    const h = start();
    h.host.planReviewResult = 'fail';
    const user = userEvent.setup();
    const tab = await findTab();
    await user.click(within(tab).getByRole('button', { name: 'Review plan' }));
    const alert = await within(tab).findByRole('alert');
    expect(alert.textContent).toContain('The review failed');
    expect(alert.textContent).toContain('The review reached its cost limit before it finished.');
    expect(within(card()).getByRole('button', { name: /Review failed/ })).toBeTruthy();
    expect(within(card()).getByRole('button', { name: 'Review again' })).toBeTruthy();
    h.host.planReviewResult = 'empty';
    await user.click(within(alert).getByRole('button', { name: 'Review again' }));
    await within(tab).findByText('No findings');
    expect(within(card()).getByRole('button', { name: /Review: no findings/ })).toBeTruthy();
    expect(h.commands('decision.reviewPlan')).toHaveLength(2);
  });

  it('a refused start shows its error in the block', async () => {
    const h = start();
    h.host.planReviewResult = 'hang';
    const user = userEvent.setup();
    const tab = await findTab();
    h.host.failNext('decision.reviewPlan', { code: 'PLAN_REVIEW_BUSY', params: {} });
    await user.click(within(tab).getByRole('button', { name: 'Review plan' }));
    const alert = await within(tab).findByRole('alert');
    expect(alert.textContent).toContain('The review could not start');
    expect(alert.textContent).toContain('A review of this plan is already running.');
  });

  it('a refused start leaves the block once another run starts', async () => {
    const h = start();
    const user = userEvent.setup();
    const tab = await findTab();
    h.host.failNext('decision.reviewPlan', { code: 'PLAN_REVIEW_BUSY', params: {} });
    await user.click(within(tab).getByRole('button', { name: 'Review plan' }));
    expect((await within(tab).findByRole('alert')).textContent).toContain('already running');
    // Another window's run arrives: its row replaces the error …
    const running = { ...samplePlanReview(), id: 'rv_other', state: 'running', finishedAt: null } as const;
    act(() => {
      h.host.pushOps(DEMO_ENTRIES.plan, [
        { op: 'decision.upsert', decision: { ...openDecision(h, 'plan'), review: running } },
      ]);
    });
    await within(tab).findByText('The reviewer is reading the plan and the code…');
    expect(within(tab).queryByRole('alert')).toBeNull();
    // … and the error stays gone after that run (another review than the refused start saw).
    act(() => {
      h.host.pushOps(DEMO_ENTRIES.plan, [
        {
          op: 'decision.upsert',
          decision: { ...openDecision(h, 'plan'), review: { ...running, state: 'cancelled' } },
        },
      ]);
    });
    await within(tab).findByText('The review was cancelled.');
    expect(within(tab).queryByRole('alert')).toBeNull();
  });

  it('runs on the model the session runs on: its setting (no new init after a switch), else Claude’s settings', async () => {
    const h = start();
    h.host.planReviewResult = 'empty';
    const user = userEvent.setup();
    const tab = await findTab();
    const reviewed = async (model: string) => {
      await waitFor(() => {
        expect(openDecision(h, 'plan').review).toMatchObject({ state: 'done', model });
      });
    };
    const reviewAgain = async () => {
      const button = await within(tab).findByRole('button', { name: 'Review again' });
      await waitFor(() => {
        expect(button).toHaveProperty('disabled', false);
      });
      await user.click(button);
    };
    // session.setModel brings no new init while the plan decision is open – only the summary changes.
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.plan, { modelSetting: 'sonnet' });
    });
    await user.click(within(tab).getByRole('button', { name: 'Review plan' }));
    await reviewed('sonnet');
    // "Default" follows the model Claude's settings name …
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.plan, { modelSetting: null, claudeModel: 'opus' });
    });
    await reviewAgain();
    await reviewed('opus');
    // … and without one the model the CLI reported at its start.
    act(() => {
      h.host.patchSummary(DEMO_ENTRIES.plan, { modelSetting: 'default', claudeModel: null });
    });
    await reviewAgain();
    await reviewed('claude-haiku-5-5');
    expect(h.commands('decision.reviewPlan').map((cmd) => cmd.model)).toEqual([
      'sonnet',
      'opus',
      'claude-haiku-5-5',
    ]);
  });

  it('an expired decision (e.g. after a restart) offers no "Review plan" on its card', async () => {
    harness = renderWithHost(
      (key) => (
        <>
          <DecisionBar sessionKey={key('expired')} />
          <CardButtons sessionKey={key('expired')} />
        </>
      ),
      { entries: ['expired'] },
    );
    expect(await screen.findByRole('button', { name: /Continue & implement/ })).toBeTruthy();
    expect(within(card()).queryByRole('button', { name: 'Review plan' })).toBeNull();
    expect(within(screen.getByTestId('expired')).queryByRole('button', { name: 'Review plan' })).toBeNull();
    // The same decision while open has it.
    expect(within(screen.getByTestId('open')).getByRole('button', { name: 'Review plan' })).toBeTruthy();
  });

  it('the card’s "Review plan" runs on the session’s model; its state opens the tab', async () => {
    const h = start({ openTab: false });
    h.host.planReviewResult = 'hang';
    const user = userEvent.setup();
    await user.click(await within(card()).findByRole('button', { name: 'Review plan' }));
    await waitFor(() => {
      expect(h.commands('decision.reviewPlan').map((cmd) => [cmd.model, cmd.language])).toEqual([
        ['haiku', 'en'],
      ]);
    });
    expect(screen.queryByRole('complementary', { name: 'Plan' })).toBeNull();
    await user.click(await within(card()).findByRole('button', { name: /Review running…/ }));
    const tab = await findTab();
    expect(within(tab).getByText('The reviewer is reading the plan and the code…')).toBeTruthy();
  });
});

describe('a finished review (WP-141, demo "reviewed")', () => {
  it('verdict, model and cost, open findings most severe first, the handled ones folded', async () => {
    start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    const review = await within(tab).findByRole('region', { name: 'Plan review' });
    expect(within(review).getByText(DEMO_REVIEW.verdict)).toBeTruthy();
    // Intl puts a no-break space between the currency code and the amount.
    expect(review.querySelector('[data-slot="plan-review-meta"]')?.textContent).toMatch(
      /^Sonnet 5\.5 · USD\s0\.12$/,
    );
    const open = within(review).getByRole('list', { name: 'Findings of the review' });
    expect(
      [...open.querySelectorAll<HTMLElement>('[data-slot="plan-finding"]')].map(
        (item) => item.dataset.findingId,
      ),
    ).toEqual(['rf1', 'rf2', 'rf3']);
    expect(within(finding(tab, 'rf1')).getByText('Severity: High')).toBeTruthy();
    expect(within(finding(tab, 'rf3')).getByText('About the plan as a whole')).toBeTruthy();
    // The quote reads as plain text (the reviewer copied Markdown).
    expect(
      within(finding(tab, 'rf2')).getByText('“Add JsonStore<T> (temp file + rename, retry on EPERM)”'),
    ).toBeTruthy();
    expect(tab.querySelector('[data-finding-id="rf4"]')).toBeNull();
    await user.click(within(review).getByRole('button', { name: '1 dismissed' }));
    expect(within(finding(tab, 'rf4')).getByText('Dismissed')).toBeTruthy();
    expect(within(finding(tab, 'rf4')).queryByRole('button', { name: 'Adopt' })).toBeNull();
    // The card counts the open ones.
    expect(within(card()).getByRole('button', { name: /Review: 3 findings/ })).toBeTruthy();
    expect(within(card()).queryByRole('button', { name: 'Review plan' })).toBeNull();
  });

  it('marks the passages of open findings; the marker leads to the finding, the quote to the passage', async () => {
    start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    await within(tab).findByRole('region', { name: 'Plan review' });
    expect(block(tab, 4).dataset.findings).toBe('1');
    expect(block(tab, 2).dataset.findings).toBe('1');
    // The dismissed finding (block 7) and the one about the whole plan have no marker.
    expect(block(tab, 7).dataset.findings).toBeUndefined();
    expect(block(tab, 0).dataset.findings).toBeUndefined();
    await user.click(
      within(block(tab, 4)).getByRole('button', { name: '1 finding of the review on this passage' }),
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(finding(tab, 'rf1'));
    });
    await user.click(within(finding(tab, 'rf2')).getByRole('button', { name: /Show in the plan/ }));
    await waitFor(() => {
      expect(document.activeElement).toBe(block(tab, 2));
    });
  });

  it('"Adopt" makes a comment at the rendered passage of the Markdown quote, then marks it adopted', async () => {
    const h = start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    await within(tab).findByRole('region', { name: 'Plan review' });
    await user.click(within(finding(tab, 'rf2')).getByRole('button', { name: 'Adopt' }));
    await waitFor(() => {
      expect(h.commands('decision.resolvePlanFinding')).toHaveLength(1);
    });
    expect(h.commands('decision.annotatePlan').map((cmd) => cmd.annotations)).toEqual([
      [
        expect.objectContaining({
          kind: 'comment',
          block: 2,
          quote: 'Add JsonStore<T> (temp file + rename, retry on EPERM)',
          prefix: '',
          suffix: '',
          comment: commentOf('rf2'),
          replacement: '',
        }),
      ],
    ]);
    expect(h.commands('decision.resolvePlanFinding')[0]).toMatchObject({
      reviewId: 'rv_demo_1',
      findingId: 'rf2',
      state: 'adopted',
    });
    // The focus moves on to "Adopt" of the next open finding; the adopted one is folded.
    await waitFor(() => {
      expect(document.activeElement).toBe(within(finding(tab, 'rf3')).getByRole('button', { name: 'Adopt' }));
    });
    expect(tab.querySelector('[data-finding-id="rf2"]')).toBeNull();
    expect(within(tab).getByRole('button', { name: '1 adopted · 1 dismissed' })).toBeTruthy();
    // The comment stands at the passage like any annotation.
    await waitFor(() => {
      expect(within(block(tab, 2)).getByText(commentOf('rf2') ?? '')).toBeTruthy();
    });
  });

  it('a finding about the whole plan becomes a comment on the title', async () => {
    const h = start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    await within(tab).findByRole('region', { name: 'Plan review' });
    await user.click(within(finding(tab, 'rf3')).getByRole('button', { name: 'Adopt' }));
    await waitFor(() => {
      expect(h.commands('decision.annotatePlan')).toHaveLength(1);
    });
    expect(h.commands('decision.annotatePlan')[0]?.annotations).toEqual([
      expect.objectContaining({ block: 0, quote: '', prefix: '', suffix: '', comment: commentOf('rf3') }),
    ]);
  });

  it('a refused save of the comment keeps the finding open without a comment', async () => {
    const h = start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    await within(tab).findByRole('region', { name: 'Plan review' });
    h.host.failNext('decision.annotatePlan', { code: 'COMMAND_TIMEOUT', params: {} });
    await user.click(within(finding(tab, 'rf2')).getByRole('button', { name: 'Adopt' }));
    await waitFor(() => {
      expect(h.commands('decision.annotatePlan')).toHaveLength(1);
    });
    await waitFor(() => {
      expect(finding(tab, 'rf2').dataset.state).toBe('open');
    });
    expect(h.commands('decision.resolvePlanFinding')).toEqual([]);
    expect(openDecision(h, 'reviewed').annotations).toEqual([]);
    expect(within(block(tab, 2)).queryByText(commentOf('rf2') ?? '')).toBeNull();
  });

  it('a refused mark re-opens the finding; adopting it again (also with "Adopt all") adds no second comment', async () => {
    const h = start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    const review = await within(tab).findByRole('region', { name: 'Plan review' });
    const comments = () => openDecision(h, 'reviewed').annotations.map((annotation) => annotation.comment);
    h.host.failNext('decision.resolvePlanFinding', { code: 'COMMAND_TIMEOUT', params: {} });
    await user.click(within(finding(tab, 'rf2')).getByRole('button', { name: 'Adopt' }));
    await waitFor(() => {
      expect(h.commands('decision.resolvePlanFinding')).toHaveLength(1);
    });
    await waitFor(() => {
      expect(finding(tab, 'rf2').dataset.state).toBe('open');
    });
    expect(comments()).toEqual([commentOf('rf2')]);
    // "Adopt all": comments only for the two others, then every finding is marked.
    const adoptAll = within(review).getByRole('button', { name: 'Adopt all' });
    await waitFor(() => {
      expect(adoptAll).toHaveProperty('disabled', false);
    });
    await user.click(adoptAll);
    await waitFor(() => {
      expect(h.commands('decision.resolvePlanFinding')).toHaveLength(4);
    });
    expect(h.commands('decision.annotatePlan')).toHaveLength(2);
    expect(comments()).toEqual([commentOf('rf2'), commentOf('rf1'), commentOf('rf3')]);
    expect(
      openDecision(h, 'reviewed')
        .review?.findings.filter((candidate) => candidate.state === 'adopted')
        .map((candidate) => candidate.id),
    ).toEqual(['rf1', 'rf2', 'rf3']);
  });

  it('adopting a finding again after a refused mark only repeats the mark', async () => {
    const h = start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    await within(tab).findByRole('region', { name: 'Plan review' });
    h.host.failNext('decision.resolvePlanFinding', { code: 'COMMAND_TIMEOUT', params: {} });
    await user.click(within(finding(tab, 'rf3')).getByRole('button', { name: 'Adopt' }));
    await waitFor(() => {
      expect(finding(tab, 'rf3').dataset.state).toBe('open');
    });
    const adopt = within(finding(tab, 'rf3')).getByRole('button', { name: 'Adopt' });
    await waitFor(() => {
      expect(adopt).toHaveProperty('disabled', false);
    });
    await user.click(adopt);
    await waitFor(() => {
      expect(h.commands('decision.resolvePlanFinding')).toHaveLength(2);
    });
    await waitFor(() => {
      expect(tab.querySelector('[data-finding-id="rf3"]')).toBeNull();
    });
    expect(h.commands('decision.annotatePlan')).toHaveLength(1);
    expect(openDecision(h, 'reviewed').annotations.map((annotation) => annotation.comment)).toEqual([
      commentOf('rf3'),
    ]);
  });

  it('"Dismiss" only marks the finding; "Adopt all" saves every open one in one step', async () => {
    const h = start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    const review = await within(tab).findByRole('region', { name: 'Plan review' });
    await user.click(within(finding(tab, 'rf1')).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => {
      expect(h.commands('decision.resolvePlanFinding')).toEqual([
        expect.objectContaining({ findingId: 'rf1', state: 'dismissed' }),
      ]);
    });
    expect(h.commands('decision.annotatePlan')).toEqual([]);
    expect(block(tab, 4).dataset.findings).toBeUndefined();
    await user.click(within(review).getByRole('button', { name: 'Adopt all' }));
    await waitFor(() => {
      expect(h.commands('decision.resolvePlanFinding')).toHaveLength(3);
    });
    expect(h.commands('decision.annotatePlan')).toHaveLength(1);
    expect(h.commands('decision.annotatePlan')[0]?.annotations.map((annotation) => annotation.block)).toEqual(
      [2, 0],
    );
    expect(review.querySelector('[data-slot="plan-findings"]')).toBeNull();
    expect(within(review).getByRole('button', { name: '2 adopted · 2 dismissed' })).toBeTruthy();
    expect(within(card()).getByRole('button', { name: /Review: no findings/ })).toBeTruthy();
  });

  it('open findings are suggestions: "Implement" answers at once', async () => {
    const h = start({ entry: 'reviewed', openTab: false });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Implement · Auto' }));
    expect(h.commands('decision.respond').map((cmd) => cmd.response)).toEqual([
      { kind: 'plan', response: { behavior: 'approve', mode: 'auto', editedPlan: null } },
    ]);
    expect(document.querySelector('[data-slot="plan-approve-confirm"]')).toBeNull();
  });

  it('the answered version keeps showing the review, read-only', async () => {
    start({ entry: 'reviewed' });
    const user = userEvent.setup();
    const tab = await findTab();
    await within(tab).findByRole('region', { name: 'Plan review' });
    await user.click(screen.getByRole('button', { name: 'Implement · Auto' }));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="decision-card"]')).toBeNull();
    });
    const review = await within(tab).findByRole('region', { name: 'Plan review' });
    expect(within(review).getByText(DEMO_REVIEW.verdict)).toBeTruthy();
    expect(review.querySelectorAll('[data-slot="plan-finding"]')).toHaveLength(4);
    expect(within(review).queryByRole('button', { name: 'Adopt' })).toBeNull();
    expect(within(review).queryByRole('button', { name: 'Review again' })).toBeNull();
    expect(tab.querySelector('[data-slot="plan-finding-marker"]')).toBeNull();
  });
});
