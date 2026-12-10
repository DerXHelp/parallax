/**
 * WP-159 §3.7 (ADR-313): the walk-through against the server build with the FakeBackend. Three
 * sessions – a permission (waiting longest), "questions in text" and a finished one marked unread:
 * Alt+Shift+N starts the round at the permission (the decision card has the focus); answering it moves
 * on by itself to the questions in text (the first answer field has the focus); sending the answers
 * moves on to the unread session; Alt+N goes on until "All done", then the bar closes.
 * The answered sessions finish their turns after the round left them – they may come back as unread
 * (a new signature), so the round is finished with Alt+N until it says "All done".
 */
import type { Locator } from '@playwright/test';
import { expect, test } from './support/fixtures';

// The round takes every session of the server: waiting sessions left by other specs of a shared
// worker would come first (they wait longer) – its own server keeps the three below alone.
test.use({ ownServer: 'wp159walk' });

test('walk-through: the longest waiting first, moves on after own actions, unread last, "All done"', async ({
  app,
  server,
}) => {
  const page = app.page;

  // 1. Permission (waits longest).
  const permission = await app.newSession(await server.makeProject('wp159-walk-permission'));
  await permission.send('fake:permission create a folder');
  await permission.armedCard('permission');

  // 2. Questions in text.
  const questions = await app.newSession(await server.makeProject('wp159-walk-questions'));
  await questions.send('fake:rueckfragen');
  await questions.expectStatus('needs-text-reply');

  // 3. Finished, marked unread (stays unread while shown).
  const unread = await app.newSession(await server.makeProject('wp159-walk-unread'));
  await unread.send('hello walk');
  await expect(unread.assistantText('Echo: hello walk')).toBeVisible();
  await unread.expectStatus('idle');
  await unread.headerAction('unread');

  const bar = page.locator('[data-slot="walkthrough-bar"]');
  const progress = bar.locator('[data-slot="walkthrough-progress"]');

  // Start: the permission, the focus in its card.
  await page.keyboard.press('Alt+Shift+N');
  await app.waitForSelection((key) => key === permission.key);
  await expect(bar).toBeVisible();
  await expect(progress).toHaveText('1 of 3');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('[data-slot="decision-card"]') !== null))
    .toBe(true);

  // Answering moves on by itself: the questions in text, the focus in the first answer field.
  const card = await permission.armedCard('permission');
  await card.locator('[data-action="allow-once"]').click();
  await app.waitForSelection((key) => key === questions.key);
  await expect(progress).toHaveText(/^2 of /);
  const textCard = questions.composerRoot.locator('[data-slot="text-questions-card"]');
  const entries: Locator = textCard.locator('[data-slot="text-question"]');
  await expect(entries.first().locator('[data-slot="text-question-answer"]')).toBeFocused();

  // Answer one, hide the rest (a fully answered block – no echo of open questions), send.
  await entries.first().locator('[data-slot="text-question-answer"]').fill('Ja.');
  for (const text of [
    'Wie soll ich mit veralteten Einträgen umgehen?',
    'Soll ich die Tests gleich mit anpassen?',
    'Den Namen der neuen Option festlegen',
    'Ob die Änderung in die nächste Version soll',
  ]) {
    await entries.filter({ hasText: text }).locator('[data-action="text-question-dismiss"]').click();
    await expect(entries.filter({ hasText: text })).toHaveCount(0);
  }
  await textCard.locator('[data-action="text-questions-send"]').click();

  // Moves on to the unread session.
  await app.waitForSelection((key) => key === unread.key);
  await expect(progress).toHaveText(/^3 of /);

  // Alt+N goes on until nothing is left (the answered sessions may come back as unread).
  const finished = bar.getByText('All done');
  for (let step = 0; step < 4 && !(await finished.isVisible()); step += 1) {
    const before = await app.selectedSessionKey();
    await page.keyboard.press('Alt+N');
    await expect
      .poll(async () => (await finished.isVisible()) || (await app.selectedSessionKey()) !== before)
      .toBe(true);
  }
  await expect(finished).toBeVisible();
  // The bar closes after a few seconds.
  await expect(bar).toHaveCount(0, { timeout: 10_000 });
});
