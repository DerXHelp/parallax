/**
 * WP-142 (ADR-295): `/exit` in the composer against the server build with the FakeBackend – the
 * session is archived (the server's list says so), its row leaves the sidebar and the window moves on
 * to the session after it (after the last one to the one before), whose field takes the focus.
 * `/quit` is the same command. The worker's server is shared, so the expected neighbour is read from
 * the sidebar right before the command.
 */
import type { ParallaxApp, SessionView } from './support/app';
import { expect, test } from './support/fixtures';
import { serverSummaries } from './support/git';
import type { E2eServer } from './support/server';

/** A new session that answered once (idle – `/exit` refuses while a turn runs). */
async function idleSession(app: ParallaxApp, server: E2eServer, name: string): Promise<SessionView> {
  const session = await app.newSession(await server.makeProject(name));
  await session.send(`hello ${name}`);
  await expect(session.assistantText(`Echo: hello ${name}`)).toBeVisible();
  await session.expectStatus('idle');
  return session;
}

/** The session the sidebar shows after `sessionKey` (the one before for the last; null alone). */
async function neighbourOf(app: ParallaxApp, sessionKey: string): Promise<string | null> {
  const rows = await app.rowKeys();
  const index = rows.indexOf(sessionKey);
  expect(index).toBeGreaterThanOrEqual(0);
  return rows[index + 1] ?? rows[index - 1] ?? null;
}

async function isArchived(server: E2eServer, session: SessionView): Promise<boolean | undefined> {
  return (await serverSummaries(server)).find((summary) => summary.entryId === session.entryId)?.archived;
}

test('/exit archives the session and moves on to the next one in the sidebar; /quit does the same', async ({
  app,
  server,
}) => {
  const first = await idleSession(app, server, 'wp142-first');
  const second = await idleSession(app, server, 'wp142-second');

  // The most recent session (second) stands above first: first comes after it.
  const afterSecond = await neighbourOf(app, second.key);
  await second.send('/exit');
  await expect.poll(() => app.selectedSessionKey()).toBe(afterSecond);
  await expect(app.row(second.key)).toHaveCount(0);
  await expect.poll(() => isArchived(server, second)).toBe(true);

  // /quit from the first session: archived as well, the selection moves on again.
  const view = await app.selectSession(first.key);
  const afterFirst = await neighbourOf(app, first.key);
  await view.send('/quit');
  await expect.poll(() => app.selectedSessionKey()).toBe(afterFirst);
  await expect.poll(() => isArchived(server, first)).toBe(true);
  if (afterFirst !== null) await expect(app.session(afterFirst).composer).toBeFocused();
});
