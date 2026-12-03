/**
 * WP-140 §2 in Chrome against the built server (FakeBackend `fake:plan`): v1 → an annotation →
 * "Keep planning" → v2 (one new line). The card and the plan tab name "+1 −0 to v1", the tab the
 * length; the new block carries the bar "New"; the annotation on v1 is "unchanged" (its passage
 * stayed), "Show in v2" scrolls there, "Take over" adds it to v2 (marked in the text);
 * "Highlight changes" switches. Sent again → v3: "Changes" compares with v1 instead of v2.
 * Own server; 1600 px wide (the side panel next to the transcript).
 */
import type { Locator } from '@playwright/test';
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'p130changes', viewport: { width: 1600, height: 900 } });

/** Comments on a whole passage of the plan tab with + at its edge (its menu: "Comment", WP-140 §4). */
async function commentOn(panel: Locator, block: Locator, text: string): Promise<void> {
  await block.hover();
  await block.getByRole('button', { name: 'Annotate this passage' }).click();
  await block.page().getByRole('menuitem', { name: 'Comment' }).click();
  const editor = panel.getByRole('textbox', { name: 'Comment' });
  await editor.fill(text);
  await editor.press('Enter');
  await expect(block.locator('[data-slot="plan-annotation"]')).toContainText(text);
}

test('plan changes: +N −M, bars, status of old annotations, take over, compare base', async ({
  app,
  server,
  page,
}) => {
  const session = await app.newSession(await server.makeProject('plan-changes'));
  await session.send('fake:plan make hello.txt');
  const card = await session.armedCard('plan');
  await expect(card).toContainText('Plan v1 ready');
  // v1 has nothing to compare with.
  await expect(card.locator('[data-slot="plan-change-stats"]')).toHaveCount(0);
  await card.locator('[data-action="open-plan"]').click();
  const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
  const blocks = panel.locator('[data-plan-block]');
  await expect(blocks).toHaveCount(3);
  await expect(panel.locator('[data-slot="plan-size"]')).toHaveText('3 lines');
  await expect(panel.locator('[data-change]')).toHaveCount(0);

  // An annotation on v1, then "Keep planning" in the tab → v2 (v1 plus one line).
  await commentOn(panel, blocks.nth(1), 'Use greeting.txt instead.');
  await panel.locator('[data-action="revise-annotations"]').click();
  await expect(session.card).toContainText('Plan v2 ready');

  // "+1 −0 to v1" at the card and in the tab, plus the length.
  await expect(session.card.locator('[data-slot="plan-change-stats"]')).toContainText('+1−0to v1');
  const header = panel.locator('header');
  await expect(header.locator('[data-slot="plan-change-stats"]')).toContainText('+1−0to v1');
  await expect(panel.locator('[data-slot="plan-size"]')).toHaveText('4 lines');

  // The new block carries the bar "New"; the others are unchanged.
  await expect(blocks).toHaveCount(4);
  await expect(panel.locator('[data-change]')).toHaveCount(1);
  await expect(blocks.nth(3)).toHaveAttribute('data-change', 'added');
  await expect(blocks.nth(3).locator('[data-slot="plan-change-label"]')).toHaveText('New');

  // The annotation on v1: its passage is unchanged in v2 – probably skipped.
  const previous = panel.locator('[data-slot="plan-previous-annotations"]');
  await expect(previous).toContainText('Your annotation on v1');
  await expect(previous.locator('[data-slot="plan-previous-unchanged"]')).toHaveText('1 unchanged');
  const row = previous.locator('[data-slot="plan-previous-annotation"]');
  await expect(row).toHaveAttribute('data-carry', 'unchanged');
  await expect(row.locator('[data-slot="plan-carry-status"]')).toContainText('unchanged');

  // "Show in v2" scrolls to the passage and marks it.
  await row.locator('[data-action="reveal-annotation"]').click();
  await expect(blocks.nth(1)).toBeFocused();

  // "Take over" adds the same annotation to v2.
  await expect(panel.locator('[data-slot="plan-annotation"]')).toHaveCount(0);
  await row.getByRole('button', { name: 'Take over' }).click();
  await expect(blocks.nth(1).locator('[data-slot="plan-annotation"]')).toContainText(
    'Use greeting.txt instead.',
  );
  await expect(row).toContainText('Taken over');
  await expect(panel.locator('[data-slot="plan-annotation-count"]')).toHaveText('1 annotation');
  await expect(session.card.locator('[data-slot="plan-annotation-badge"]')).toContainText('1');

  // "Highlight changes" (one switch per window).
  const highlight = panel.getByRole('button', { name: 'Highlight changes' });
  await highlight.click();
  await expect(highlight).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('[data-highlight-changes="true"]')).toHaveCount(1);
  await highlight.click();
  await expect(panel.locator('[data-highlight-changes="true"]')).toHaveCount(0);

  // Sent again → v3; "Changes" compares with v2 by default, with v1 on request.
  await panel.locator('[data-action="revise-annotations"]').click();
  await expect(session.card).toContainText('Plan v3 ready');
  await expect(session.card.locator('[data-slot="plan-change-stats"]')).toContainText('+1−0to v2');
  await panel.getByRole('radio', { name: 'Changes to v2' }).click();
  await expect(panel.locator('[data-slot="diff"] tr[data-kind="add"]')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Compare with v2' }).click();
  await page.getByRole('menuitemradio', { name: /^v1/ }).click();
  await expect(panel.getByRole('radio', { name: 'Changes to v1' })).toBeVisible();
  const added = panel.locator('[data-slot="diff"] tr[data-kind="add"]');
  await expect(added).toHaveCount(2);
  await expect(added.nth(0)).toContainText('Revision 1');
  await expect(added.nth(1)).toContainText('Revision 2');
  // "+N −M" stays on v(n−1).
  await expect(header.locator('[data-slot="plan-change-stats"]')).toContainText('+1−0to v2');
});
