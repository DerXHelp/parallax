/**
 * WP-130 verification (ADR-275): Claude switches into a worktree itself (`fake:worktree`, EnterWorktree
 * into a folder under the fake root) – the header names it next to the start folder, which stays; after
 * `fake:worktree-exit` the hint is gone. Server → `Entry.workDir` → summary → header, end to end.
 */
import {
  FAKE_WORKTREE_ANSWER,
  FAKE_WORKTREE_EXIT_ANSWER,
  FAKE_WORKTREE_NAME,
} from '../src/server/backend/fake/phase3';
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'wp130', viewport: { width: 1600, height: 900 } });

test("EnterWorktree: the header names Claude's worktree until ExitWorktree", async ({
  app,
  server,
  page,
}) => {
  const project = await server.makeProject('worktree-switch');
  const session = await app.newSession(project);
  await session.send('fake:worktree');
  await expect(session.assistantText(FAKE_WORKTREE_ANSWER)).toBeVisible();
  await session.expectStatus('idle');

  const workDir = page.locator('[data-slot="header-workdir"]');
  await expect(workDir).toContainText(FAKE_WORKTREE_NAME);
  // The start folder stays in the header (grouping, resume and favorites keep it).
  await expect(page.locator('[data-slot="header-path"]')).toContainText('worktree-switch');

  await session.send('fake:worktree-exit');
  await expect(session.assistantText(FAKE_WORKTREE_EXIT_ANSWER)).toBeVisible();
  await session.expectStatus('idle');
  await expect(workDir).toHaveCount(0);
});
