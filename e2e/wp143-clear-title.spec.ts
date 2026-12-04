/**
 * WP-143 (ADR-296): `/clear` against the server build with the FakeBackend – a generated title is
 * emptied (the header shows the folder until the next prompt), the next task gets a title of its
 * own; the fake CLI takes the old title over into the new session like the real one (F.7), and it
 * does not come back.
 */
import { expect, test } from './support/fixtures';

test('/clear empties the generated title; the next task gets its own, the old one stays away', async ({
  app,
  server,
}) => {
  const session = await app.newSession(await server.makeProject('wp143'));
  const title = session.header.locator('h1');
  await session.send('hello alpha');
  await expect(title).toHaveText('Fake: hello alpha');

  // /clear goes through to Claude (Esc closes the menu first, Enter sends it as typed).
  await session.composer.fill('/clear');
  await session.composer.press('Escape');
  await session.composer.press('Enter');
  await expect(session.assistantText('Echo: hello alpha')).toHaveCount(0);
  await expect(title).not.toHaveText(/alpha/);

  await session.send('hello beta');
  await expect(session.assistantText('Echo: hello beta')).toBeVisible();
  await expect(title).toHaveText('Fake (new): hello beta');
  // The next turn asks the session info, which still knows the old title: it stays away.
  await session.send('hello gamma');
  await expect(session.assistantText('Echo: hello gamma')).toBeVisible();
  await session.expectStatus('idle');
  await expect(title).toHaveText('Fake (new): hello beta');
  await expect(app.row(session.key).locator('[data-slot="row-title"]')).toHaveText('Fake (new): hello beta');
});
