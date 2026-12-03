/**
 * Live check of WP-130 (ADR-275) and WP-131 (ADR-276) against the INSTALLED `claude` (Haiku,
 * subscription login, budget guard – support/live.ts). Runs only with `PARALLAX_LIVE=1`:
 *
 *   $env:PARALLAX_LIVE='1'; pnpm e2e e2e/live/worktree-findings.spec.ts
 *
 * In a fresh git repository:
 * 1. `EnterWorktree` → the header names the worktree, `Entry.workDir` persists it and the branch is
 *    looked up there;
 * 2. the next turn keeps it – its `system/init` reports the worktree, not the start folder;
 * 3. `ExitWorktree` with `remove` → the hint goes and the folder is deleted while Parallax watched it;
 * 4. `ReportFindings` → the card with the finding.
 * The raw frames of these tools and of `init` land in the test's output folder (`live-frames.jsonl`)
 * for docs/sdk-findings.md.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ParallaxApp, chooseMenuItem, type SessionView } from '../support/app';
import { expect, test as base } from '../support/fixtures';
import { findGit, initRepo, testGit } from '../support/git';
import {
  LIVE,
  assertBudget,
  assertSubscriptionHaiku,
  liveCostUsd,
  startLiveServer,
  type LiveServer,
} from './support/live';

const TURN_MS = 150_000;
const WORKTREE = 'live-wt';
const FINDING_TITLE = 'Live check';

const test = base.extend<object, { live: LiveServer }>({
  live: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the object pattern
    async ({}, use, workerInfo) => {
      const live = await startLiveServer();
      try {
        await use(live);
      } finally {
        // Own file names: live.spec.ts writes `live-cost.txt`/`server-live.log` into the same folder.
        await mkdir(workerInfo.project.outputDir, { recursive: true });
        const cost = await liveCostUsd(live.server.home);
        await writeFile(
          path.join(workerInfo.project.outputDir, 'worktree-live-cost.txt'),
          `estimated cost of this live run: ${cost.toFixed(4)} USD (turn_result.costUsdTotal)\n`,
        );
        await live.server.stop(async (lines) => {
          await writeFile(
            path.join(workerInfo.project.outputDir, 'worktree-server-live.log'),
            `${lines.join('\n')}\n`,
          );
        });
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
});

test.skip(!LIVE, 'live check only with PARALLAX_LIVE=1 (real claude, subscription login, Haiku)');
test.setTimeout(6 * TURN_MS);

const storedSchema = z.object({
  entries: z.array(
    z.looseObject({
      id: z.string(),
      workDir: z.string().nullable().optional(),
      gitBranch: z.string().nullable(),
    }),
  ),
});

async function stored(
  home: string,
  entryId: string,
): Promise<{ workDir: string | null; gitBranch: string | null }> {
  const parsed = storedSchema.parse(JSON.parse(await readFile(path.join(home, 'sessions.json'), 'utf8')));
  const entry = parsed.entries.find((e) => e.id === entryId);
  return { workDir: entry?.workDir ?? null, gitBranch: entry?.gitBranch ?? null };
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Allows every permission card of the running turn ("Allow once") until the session is idle. */
async function allowUntilIdle(session: SessionView, max = 4): Promise<void> {
  const idle = session.pane.locator('[data-slot="session-header"][data-status="idle"]');
  for (let allowed = 0; ; allowed += 1) {
    await expect(session.card.or(idle).first()).toBeVisible({ timeout: TURN_MS });
    if ((await session.card.count()) === 0) return;
    if (allowed >= max) throw new Error(`more than ${String(max)} permission cards in one turn`);
    await expect(session.card).toHaveAttribute('data-armed', 'true');
    const id = await session.card.getAttribute('data-decision-id');
    await session.card.locator('[data-action="allow-once"]').click();
    if (id !== null) await expect(session.bar.locator(`[data-decision-id="${id}"]`)).toHaveCount(0);
  }
}

async function turn(live: LiveServer, session: SessionView, text: string): Promise<void> {
  await assertBudget(live.server.home);
  await session.send(text);
  await expect(session.pane.locator('[data-slot="session-header"][data-status="idle"]')).toHaveCount(0, {
    timeout: 30_000,
  });
  await allowUntilIdle(session);
  await session.expectStatus('idle', TURN_MS);
}

test('EnterWorktree/ExitWorktree are followed live; ReportFindings shows its card', async ({
  page,
  live,
}, info) => {
  const gitPath = await findGit();
  test.skip(gitPath === null, 'git is not on PATH');
  if (gitPath === null) return;
  const cwd = await live.server.makeProject('worktree');
  const git = await testGit(gitPath, live.root);
  await initRepo(git, cwd, { 'README.md': '# Live check\n', '.gitignore': '.claude/\n' });

  const frames: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framereceived', (frame) => {
      const payload = typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8');
      if (/EnterWorktree|ExitWorktree|ReportFindings|"init"/.test(payload)) frames.push(payload);
    });
  });
  const app = await new ParallaxApp(page, live.server).open('');
  const session = await app.newSession(cwd);
  await session.composerRoot.getByRole('button', { name: /^(Permission mode|Berechtigungsmodus)/ }).click();
  await chooseMenuItem(app.page.getByRole('menuitemradio', { name: /^Manual/ }));

  try {
    // 1. Into the worktree.
    await turn(
      live,
      session,
      `Call the EnterWorktree tool with name "${WORKTREE}". Then reply only with: OK`,
    );
    await assertSubscriptionHaiku(live.server.home, session.entryId);
    const workDir = session.header.locator('[data-slot="header-workdir"]');
    await expect(workDir).toContainText(WORKTREE);
    const folder = path.join(cwd, '.claude', 'worktrees', WORKTREE);
    expect(await exists(folder)).toBe(true);
    await expect.poll(async () => (await stored(live.server.home, session.entryId)).workDir).toBe(folder);
    await expect
      .poll(async () => (await stored(live.server.home, session.entryId)).gitBranch, { timeout: 30_000 })
      .toBe(`worktree-${WORKTREE}`);

    // 2. The next turn's init reports the worktree: the working directory stays.
    await turn(live, session, 'Reply only with: OK');
    await expect(workDir).toContainText(WORKTREE);
    expect((await stored(live.server.home, session.entryId)).workDir).toBe(folder);

    // 3. Back, the worktree removed while Parallax watched its HEAD. (The CLI loads ExitWorktree with
    // ToolSearch first – two steps, folded into a step group: the row is not asserted.)
    await turn(live, session, 'Call the ExitWorktree tool with action "remove". Then reply only with: OK');
    await expect(workDir).toHaveCount(0);
    await expect.poll(() => exists(folder), { timeout: 15_000 }).toBe(false);
    await expect.poll(async () => (await stored(live.server.home, session.entryId)).gitBranch).toBe('main');

    // 4. The findings of a review as a card.
    await turn(
      live,
      session,
      'Call the ReportFindings tool exactly once with level "low" and one finding: file "README.md", line 1, ' +
        `summary "The heading is a placeholder.", short_summary "${FINDING_TITLE}", ` +
        'failure_scenario "A reader sees no project name.", severity "nit". Then reply only with: OK',
    );
    const card = session.toolCall('ReportFindings').last();
    await expect(card).toContainText('Review: 1 finding');
    await expect(card.locator('[data-slot="finding-title"]')).toHaveText(FINDING_TITLE);
    await expect(card).toContainText('Nit');
  } finally {
    await writeFile(info.outputPath('live-frames.jsonl'), `${frames.join('\n')}\n`);
  }
});
