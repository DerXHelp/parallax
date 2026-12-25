/**
 * WP-140 §1 in Chrome against the built server (FakeBackend `fake:plan`): "Implement" with an
 * annotation and text in the composer asks first (popover at the button); Escape closes it without
 * an answer. "Implement with notes" sends the plan plus the section "Notes for implementation"
 * (`editedPlan`): the approved plan in the transcript shows it, the composer is empty, the plan tab
 * names the version "Approved with notes" and keeps the annotation read-only. A second plan:
 * "Discard and implement" approves the plain plan, the composer keeps its text.
 * Own server; 1600 px wide (the side panel next to the transcript).
 */
import type { Locator } from '@playwright/test';
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'p130approve', viewport: { width: 1600, height: 900 } });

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

test('plan: implement asks first – with notes, escape, discard', async ({ app, server, page }) => {
  const session = await app.newSession(await server.makeProject('safe-approve'));
  await session.send('fake:plan make hello.txt');
  const card = await session.armedCard('plan');
  await expect(card).toContainText('Plan v1 ready');
  await card.locator('[data-action="open-plan"]').click();
  const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
  const blocks = panel.locator('[data-plan-block]');
  await expect(blocks).toHaveCount(3);

  // An annotation in the plan tab and text in the composer – nothing sent yet.
  await commentOn(panel, blocks.nth(1), 'Use greeting.txt instead.');
  await session.composer.click();
  await session.composer.fill('Keep it short.');

  // "Implement" asks first; Escape closes without an answer.
  const approve = card.locator('[data-action="approve"]');
  await approve.click();
  const confirm = page.locator('[data-slot="plan-approve-confirm"]');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('1 annotation has not been sent yet');
  await expect(confirm).toContainText('Your text in the message field has not been sent yet');
  await expect(confirm.locator('[data-action="confirm-revise"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(approve).toBeFocused();
  await expect(card).toContainText('Plan v1 ready');

  // "Implement with notes": the plan plus the notes reach Claude (the approved plan in the transcript).
  await approve.click();
  await confirm.locator('[data-action="confirm-approve-hints"]').click();
  await expect(session.bar).toHaveCount(0);
  const approved = session.transcript.locator('[data-plan-state="plan_approved"]');
  await expect(approved).toHaveCount(1);
  // The plan tab shows the plan: the card in the transcript is folded (WP-167).
  await approved.getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(approved).toContainText('Notes for implementation');
  await expect(approved).toContainText('Use greeting.txt instead.');
  await expect(approved).toContainText('Keep it short.');
  await expect(session.composer).toHaveValue('');
  await expect(session.assistantText('IMPLEMENTED')).toBeVisible();
  // The plan tab: "Approved with notes", the annotation read-only.
  await expect(panel.locator('[data-slot="plan-status"]')).toContainText('Approved with notes');
  await expect(panel.locator('[data-slot="plan-annotation"]')).toHaveCount(1);
  await expect(panel.locator('[data-action="remove-annotation"]')).toHaveCount(0);

  // A second plan: "Discard and implement" – the plain plan, the composer keeps its text.
  await session.send('fake:plan once more');
  const second = await session.armedCard('plan');
  await expect(second).toContainText('Plan v2 ready');
  await expect(panel.locator('[data-slot="plan-status"]')).toHaveText('Open');
  await commentOn(panel, blocks.nth(0), 'Name the goal.');
  await session.composer.click();
  await session.composer.fill('For later.');
  await second.locator('[data-action="approve"]').click();
  await confirm.locator('[data-action="confirm-approve-discard"]').click();
  await expect(session.bar).toHaveCount(0);
  await expect(approved).toHaveCount(2);
  await approved.nth(1).getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(approved.nth(1)).toContainText('hello.txt');
  await expect(approved.nth(1)).not.toContainText('Notes for implementation');
  await expect(session.composer).toHaveValue('For later.');
  await expect(panel.locator('[data-slot="plan-status"]')).toContainText('Approved ·');
  await expect(panel.locator('[data-slot="plan-status"]')).not.toContainText('with notes');
});
