/**
 * WP-147 (ADR-301) layout of the session header in Chrome (happy-dom does not lay out): with a long title,
 * a long folder, a deviating mode and a running agent, at several window widths
 * - the facts never run past the `<header>` (onto the panel buttons and the "…" menu),
 * - the title is cut only once the folder has (almost) given way and the chip went into the pill,
 * - a chip, "+N" or the pill shows the running agent.
 * Own server.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'wp147', viewport: { width: 1500, height: 800 } });

const TITLE = 'A rather long session title that needs a good deal of room in the header';

interface HeaderBoxes {
  headerLeft: number;
  headerRight: number;
  factsLeft: number;
  factsRight: number;
  /** How many px of the title are cut off. */
  titleCut: number;
  pathWidth: number;
  tasksShown: number;
  chips: number;
}

async function measure(page: Page): Promise<HeaderBoxes> {
  return page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const header = rect('[data-slot="session-header"]');
    const facts = rect('[data-slot="header-facts"]');
    const title = document.querySelector<HTMLElement>('[data-slot="session-header"] h1');
    const path = rect('[data-slot="header-fact-path"]');
    return {
      headerLeft: header?.left ?? Number.NaN,
      headerRight: header?.right ?? Number.NaN,
      factsLeft: facts?.left ?? Number.NaN,
      factsRight: facts?.right ?? Number.NaN,
      titleCut: title === null ? Number.NaN : title.scrollWidth - title.clientWidth,
      pathWidth: path?.width ?? Number.NaN,
      tasksShown: document.querySelectorAll('[data-slot="header-task"], [data-slot="header-tasks-more"]')
        .length,
      chips: document.querySelectorAll('[data-slot="header-task"]').length,
    };
  });
}

test('the facts never run over the buttons; the folder and the chips give way before the title', async ({
  app,
  server,
  page,
}) => {
  const session = await app.newSession(
    await server.makeProject('a-rather-long-project-folder-name-for-the-header-layout-check'),
  );
  await session.composer.click();
  await session.composer.fill(`/rename ${TITLE}`);
  await session.composer.press('Escape');
  await session.composer.press('Enter');
  await expect(session.header.locator('h1')).toHaveText(TITLE);
  // A deviating mode (a fixed badge among the facts) and a running agent (a chip).
  await session.composer.press('Shift+Tab');
  await expect(session.header.locator('[data-slot="header-mode"]')).toBeVisible();
  await session.send('fake:background');
  await expect(session.header.locator('[data-slot="header-task"]')).toHaveCount(1);

  for (const width of [1500, 1250, 1100, 1000, 920, 860]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(async () => (await measure(page)).tasksShown, {
        message: `a task is shown at ${String(width)} px`,
      })
      .toBeGreaterThan(0);
    // The chips re-measure in the animation frame after the resize (WP-152): wait for the layout to settle
    // instead of measuring once right after the resize.
    let boxes = await measure(page);
    await expect
      .poll(
        async () => {
          boxes = await measure(page);
          return boxes.titleCut <= 2 || (boxes.pathWidth < 48 && boxes.chips === 0);
        },
        { message: `the folder and the chip give way before the title at ${String(width)} px` },
      )
      .toBe(true);
    const at = `at ${String(width)} px: ${JSON.stringify(boxes)}`;
    expect(boxes.factsRight, at).toBeLessThanOrEqual(boxes.headerRight + 0.5);
    expect(boxes.factsLeft, at).toBeGreaterThanOrEqual(boxes.headerLeft);
  }
});
