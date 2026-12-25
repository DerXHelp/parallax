/**
 * WP-165 (ADR-327) against the FakeBackend: Claude starts a session from another one
 * (`fake:start-session <folder> | <message>`, the engine's real tools) – only once Remote Control is on;
 * the card names folder and first message and offers no "always allow"; after "Allow once" the folder
 * exists and the new, connected session is in the sidebar.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from './support/fixtures';

test('a session with Remote Control starts another one in a new folder', async ({ app, server }) => {
  const cwd = await server.makeProject('caller');
  const folder = path.join(path.dirname(cwd), 'garden-house');
  const session = await app.newSession(cwd);
  await session.send(`fake:start-session ${folder}`);
  await expect(session.assistantText('I have no tool to start a Parallax session (fake).')).toBeVisible();

  await session.headerAction('remoteControl');
  await expect(session.pane.locator('[data-slot="header-remote"]')).toHaveAttribute(
    'data-remote-state',
    'connected',
  );
  await session.send(`fake:start-session ${folder} | Plan the garden house`);
  const card = await session.armedCard('permission');
  await expect(card).toContainText('Start a new Parallax session?');
  await expect(card.locator('[data-field="folder"]')).toContainText(folder);
  await expect(card.locator('[data-field="prompt"]')).toContainText('Plan the garden house');
  await expect(card.locator('[data-action="allow-always"]')).toHaveCount(0);
  expect(existsSync(folder)).toBe(false);

  await card.locator('[data-action="allow-once"]').click();
  await expect(session.assistantText('Remote Control is connected')).toBeVisible();
  expect(existsSync(folder)).toBe(true);
  // The caller's title carries the folder's name too (its first message).
  await expect(app.rowsTitled(/^garden-house$/).locator('[data-slot="row-remote"]')).toHaveAttribute(
    'data-remote-state',
    'connected',
  );
});
