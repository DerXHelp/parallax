/**
 * WP-141 in Chrome against the built server (FakeBackend `fake:plan`, fake reviewer): "Review plan"
 * runs a second opinion; its findings show in the plan tab (block "Plan review", a dashed marker in
 * the plan text) and on the card. "Adopt" makes a comment at the finding's passage – the reviewer
 * quotes the plan's Markdown (`hello.txt` in backticks), the comment lands on the rendered passage;
 * "Dismiss" hides a finding. "Keep planning" sends the adopted finding to Claude, the dismissed one
 * not. "Review again" on v2 replaces the review.
 * Own server; 1600 px wide (the side panel next to the transcript).
 */
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'p141review', viewport: { width: 1600, height: 900 } });

test('plan review: run, adopt, dismiss, keep planning, review again', async ({ app, server }) => {
  const session = await app.newSession(await server.makeProject('plan-review'));
  await session.send('fake:plan make hello.txt');
  const card = await session.armedCard('plan');
  await expect(card).toContainText('Plan v1 ready');
  await card.locator('[data-action="open-plan"]').click();
  const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
  const blocks = panel.locator('[data-plan-block]');
  await expect(blocks).toHaveCount(3);

  // "Review plan": the fake reviewer answers after a moment with two findings.
  await panel.locator('[data-action="review-plan"]').click();
  const review = panel.locator('section[data-slot="plan-review"]');
  await expect(review).toHaveAttribute('data-state', 'done');
  await expect(review.locator('[data-slot="plan-review-verdict"]')).toContainText(
    'The plan is mostly ready; the first step should be clarified first.',
  );
  const findings = review.locator('[data-slot="plan-finding"]');
  await expect(findings).toHaveCount(2);
  const first = review.locator('[data-slot="plan-finding"][data-finding-id="rf1"]');
  const second = review.locator('[data-slot="plan-finding"][data-finding-id="rf2"]');
  await expect(first).toHaveAttribute('data-severity', 'medium');
  await expect(first).toContainText('does not check whether the file already exists');
  await expect(second).toHaveAttribute('data-severity', 'low');
  await expect(second).toContainText('About the plan as a whole');
  // The card names the open findings; the passage of the first one is marked in the plan text.
  await expect(card.locator('[data-slot="plan-review-status"]')).toContainText('Review: 2 findings');
  await expect(blocks.nth(1).locator('[data-slot="plan-finding-marker"]')).toHaveCount(1);

  // "Adopt": a comment at the rendered passage (block 1, the Markdown quote without backticks).
  await first.locator('[data-action="adopt-finding"]').click();
  const adopted = blocks.nth(1).locator('[data-slot="plan-annotation"]');
  await expect(adopted).toHaveCount(1);
  await expect(adopted).toContainText('does not check whether the file already exists');
  await expect(adopted).toContainText('Create hello.txt with the content hello.');
  await expect(blocks.nth(1).locator('[data-slot="plan-finding-marker"]')).toHaveCount(0);

  // "Dismiss": hidden, nothing in the plan; both are listed as handled.
  await second.locator('[data-action="dismiss-finding"]').click();
  const handled = review.locator('[data-slot="plan-review-handled"]');
  await expect(handled).toContainText('1 adopted');
  await expect(handled).toContainText('1 dismissed');
  await expect(review.locator('[data-slot="plan-finding"][data-state="open"]')).toHaveCount(0);
  await expect(panel.locator('[data-slot="plan-annotation"]')).toHaveCount(1);

  // "Keep planning": the adopted finding goes to Claude as an annotation, the dismissed one not.
  await panel.locator('[data-action="revise-annotations"]').click();
  const revised = session.transcript.locator('[data-plan-state="plan_revised"]');
  await expect(revised).toHaveCount(1);
  await expect(revised).toContainText('does not check whether the file already exists');
  await expect(revised).not.toContainText('names no test for the change');

  // v2: no review yet; "Review plan" runs a new one for this version.
  const v2 = await session.armedCard('plan');
  await expect(v2).toContainText('Plan v2 ready');
  await expect(panel.locator('section[data-slot="plan-review"][data-state="done"]')).toHaveCount(0);
  await panel.locator('[data-action="review-plan"]').click();
  await expect(review).toHaveAttribute('data-state', 'done');
  await expect(review.locator('[data-slot="plan-finding"][data-state="open"]')).toHaveCount(2);

  // "Review again" replaces it: two open findings again after dismissing one.
  await review
    .locator('[data-slot="plan-finding"][data-finding-id="rf1"] [data-action="dismiss-finding"]')
    .click();
  await expect(review.locator('[data-slot="plan-finding"][data-state="open"]')).toHaveCount(1);
  await review.locator('[data-action="rerun-plan-review"]').click();
  await expect(review).toHaveAttribute('data-state', 'done');
  await expect(review.locator('[data-slot="plan-finding"][data-state="open"]')).toHaveCount(2);
});
