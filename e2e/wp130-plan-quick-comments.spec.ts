/**
 * WP-130 §4 in Chrome against the built server (FakeBackend `fake:plan`): a marked passage →
 * "Replace…" (replacement and reason; marked `plan-replace`, "→ replacement" in the note); + at a
 * passage → "Label ▸ Missing tests" (the comment opens prefilled); + at the heading – the plan's
 * title, its only heading – offers "Strike passage", not "Strike section" (WP-130 review: it strikes
 * the title line, never the whole plan); J / K jump between the annotations, ? opens the overview
 * of the tab's shortcuts. "Keep planning" sends "Replace with: …" and "Remove this passage." (the
 * transcript shows the feedback); in v2 D switches to "Changes" and back, the list of the
 * annotations on v1 shows the replacement.
 * Own server; 1600 px wide (the side panel next to the transcript).
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'p130quick', viewport: { width: 1600, height: 900 } });

function highlightSize(page: Page, name: string): Promise<number> {
  return page.evaluate((key) => CSS.highlights.get(key)?.size ?? 0, name);
}

/** Marks `text` inside the passage like a user would and waits for the selection toolbar. */
async function selectText(panel: Locator, block: Locator, text: string): Promise<Locator> {
  await block.locator('[data-plan-text]').evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      root.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      return;
    }
    throw new Error(`text not found: ${wanted}`);
  }, text);
  const toolbar = panel.locator('[data-slot="plan-selection-toolbar"]');
  await expect(toolbar).toBeVisible();
  return toolbar;
}

/** Opens the menu of the + at a passage's edge. */
async function openBlockMenu(page: Page, block: Locator): Promise<Locator> {
  await block.hover();
  await block.getByRole('button', { name: 'Annotate this passage' }).click();
  const menu = page.locator('[data-slot="plan-block-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

test('plan quick comments: replace, label, strike the title, J/K, ?, keep planning, D', async ({
  app,
  server,
  page,
}) => {
  const session = await app.newSession(await server.makeProject('quick-comments'));
  await session.send('fake:plan make hello.txt');
  const card = await session.armedCard('plan');
  await expect(card).toContainText('Plan v1 ready');
  await card.locator('[data-action="open-plan"]').click();
  const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
  // `## Plan`, two list items.
  const blocks = panel.locator('[data-plan-block]');
  await expect(blocks).toHaveCount(3);

  // A marked passage → "Replace…": the field starts as the quote; replacement + reason.
  const toolbar = await selectText(panel, blocks.nth(1), 'hello.txt');
  await toolbar.getByRole('button', { name: 'Replace…' }).click();
  const replacement = panel.getByRole('textbox', { name: 'Replace with' });
  await expect(replacement).toBeFocused();
  await expect(replacement).toHaveValue('hello.txt');
  // All of it is selected: typing replaces it.
  await page.keyboard.type('greeting.txt');
  await expect(replacement).toHaveValue('greeting.txt');
  await panel.getByRole('textbox', { name: 'Reason' }).fill('Clearer name.');
  await panel.getByRole('textbox', { name: 'Reason' }).press('Enter');
  const replaced = blocks.nth(1).locator('[data-slot="plan-annotation"][data-kind="replace"]');
  await expect(replaced.locator('[data-slot="plan-annotation-replacement"]')).toContainText('greeting.txt');
  await expect(replaced).toContainText('Clearer name.');
  await expect.poll(() => highlightSize(page, 'plan-replace')).toBe(1);

  // + at a passage → "Label ▸ Missing tests": the comment opens prefilled and stays editable.
  const menu = await openBlockMenu(page, blocks.nth(2));
  await menu.getByRole('menuitem', { name: 'Label' }).hover();
  await page
    .locator('[data-slot="plan-label-menu"]')
    .getByRole('menuitem', { name: 'Missing tests' })
    .click();
  const comment = panel.getByRole('textbox', { name: 'Comment' });
  await expect(comment).toBeFocused();
  await expect(comment).toHaveValue('Missing tests: add tests that cover this.');
  await comment.press('End');
  await page.keyboard.type(' Check the content.');
  await comment.press('Enter');
  await expect(blocks.nth(2).locator('[data-slot="plan-annotation"]')).toContainText(
    'Missing tests: add tests that cover this. Check the content.',
  );

  // + at the heading: `## Plan` is the plan's title (its only heading) – no "Strike section";
  // "Strike passage" strikes the title line, the passages below stay (WP-130 review).
  const headingMenu = await openBlockMenu(page, blocks.nth(0));
  await expect(headingMenu.getByRole('menuitem', { name: 'Strike section' })).toHaveCount(0);
  await headingMenu.getByRole('menuitem', { name: 'Strike passage' }).click();
  await expect(blocks.nth(0).locator('[data-slot="plan-annotation"][data-kind="strike"]')).toContainText(
    'Whole passage',
  );
  await expect(blocks.nth(0)).toHaveAttribute('data-struck', 'true');
  await expect(blocks.nth(1)).not.toHaveAttribute('data-struck', 'true');
  await expect(blocks.nth(2)).not.toHaveAttribute('data-struck', 'true');
  await expect(panel.locator('[data-slot="plan-annotation-count"]')).toHaveText('3 annotations');

  // J / K in the tab (plan order: the section, the replacement, the label comment).
  const active = panel.locator('[data-slot="plan-annotation"][data-active="true"]');
  await expect(active).toHaveAttribute('data-kind', 'strike');
  await blocks.nth(2).locator('[data-plan-text]').click();
  await page.keyboard.press('j');
  await expect(active).toHaveAttribute('data-kind', 'replace');
  await page.keyboard.press('j');
  await expect(active).toHaveAttribute('data-kind', 'comment');
  await page.keyboard.press('k');
  await expect(active).toHaveAttribute('data-kind', 'replace');
  // ? shows the overview of the tab's shortcuts; Escape closes it.
  await page.keyboard.press('?');
  const overview = page.locator('[data-slot="plan-shortcuts"]');
  await expect(overview).toBeVisible();
  await expect(overview).toContainText('Next annotation');
  await page.keyboard.press('Escape');
  await expect(overview).toHaveCount(0);

  // "Keep planning": the feedback names the replacement and the struck title line.
  await panel.locator('[data-action="revise-annotations"]').click();
  await expect(session.card).toContainText('Plan v2 ready');
  const revised = session.transcript.locator('[data-plan-state="plan_revised"]');
  await expect(revised).toContainText('Replace with: "greeting.txt" – Clearer name.');
  await expect(revised).toContainText('Remove this passage.');
  await expect(revised).not.toContainText('Remove this whole section.');
  await expect(revised).toContainText('Missing tests: add tests that cover this. Check the content.');

  // v2: D switches to "Changes" (the annotations on v1 with the replacement) and back.
  await expect(blocks).toHaveCount(4);
  await blocks.nth(1).locator('[data-plan-text]').click();
  await page.keyboard.press('d');
  await expect(panel.getByRole('radio', { name: 'Changes to v1' })).toBeChecked();
  const previous = panel.locator('[data-slot="plan-previous-annotations"]');
  await expect(previous).toContainText('Your 3 annotations on v1');
  await expect(previous.locator('[data-slot="plan-annotation-replacement"]')).toContainText('greeting.txt');
  await expect(previous).toContainText('Whole passage');
  await page.keyboard.press('d');
  await expect(panel.getByRole('radio', { name: 'Plan' })).toBeChecked();
});
