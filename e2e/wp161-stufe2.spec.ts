/**
 * WP-161 (ADR-319/320): scheduled sessions, stage 2, against the server build with the FakeBackend – every
 * test on a server of its own:
 * - a one-off plan whose date is 1 min overdue at a restart (`schedules.json` written while the server is
 *   off): the run starts by itself, afterwards the plan is done ("Done · ran on …", "Schedule again");
 * - "Send later" from the composer's arrow menu ("In 1 h"): the field empties, the bar above it and the
 *   badge in the sidebar show the message, "Send now" delivers it; a message scheduled 12 s ahead (over
 *   the protocol – the popover has minutes only) arrives by itself;
 * - a plan with a worktree per run: "Clean up…" in its row preselects the merged, clean run that no
 *   longer works, removes its worktree and branch and archives the session.
 * The planner's tick, the threshold, the maximum run time and the restart cases of "send later" are
 * covered by the server tests (scheduler.v2.integration.test.ts, laterPrompts.integration.test.ts).
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import { commandResultSchemas } from '@shared/protocol';
import {
  onceDueAt,
  SCHEDULES_FILE,
  schedulesFileSchema,
  type ScheduleId,
  type ScheduleOnce,
} from '@shared/schedules';
import { chooseMenuItem, ParallaxApp } from './support/app';
import { expect, keepServerLog, test } from './support/fixtures';
import { findGit, initRepo, serverSummaries, testGit } from './support/git';
import { connectNodeClient, nodeCommand, startE2eServer, type E2eServer } from './support/server';

let own: E2eServer | null = null;

test.afterEach(async () => {
  await own?.stop(keepServerLog(test.info()));
  own = null;
});

const HOUR_MS = 3_600_000;

/** Date and time of day `offsetMs` from now in this machine's zone – the test server runs in it. */
function localOnce(offsetMs: number): ScheduleOnce {
  const at = new Date(Date.now() + offsetMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Saves a plan over the protocol (`schedule.save`, the default profile and mode): one-off with `once`,
 * else daily at 06:00; `worktree`: a new worktree per run; `runNow` starts a run at once.
 */
async function createPlan(
  server: E2eServer,
  plan: {
    name: string;
    cwd: string;
    prompt: string;
    once?: ScheduleOnce;
    worktree?: boolean;
    runNow?: boolean;
  },
): Promise<{ scheduleId: ScheduleId; entryId: EntryId | null; timeZone: string }> {
  const client = await connectNodeClient(server);
  try {
    const host = client.all('host.state').at(-1)?.host;
    if (host === undefined) throw new Error('no host.state in the handshake');
    expect(host.features.schedulesV2, 'the server offers stage 2').toBe(true);
    const saved = commandResultSchemas['schedule.save'].parse(
      await nodeCommand(client, {
        name: 'schedule.save',
        schedule: {
          name: plan.name,
          cwd: plan.cwd,
          profileId: host.defaultProfileId,
          prompt: plan.prompt,
          // One-off: the server replaces it with the fallback rhythm (ADR-320).
          recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], times: ['06:00'] },
          ...(plan.once === undefined ? {} : { once: plan.once }),
          ...(plan.worktree === true ? { worktree: {} } : {}),
        },
      }),
    );
    const timeZone = host.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (plan.runNow !== true) return { scheduleId: saved.scheduleId, entryId: null, timeZone };
    const run = commandResultSchemas['schedule.runNow'].parse(
      await nodeCommand(client, { name: 'schedule.runNow', scheduleId: saved.scheduleId }),
    );
    return { scheduleId: saved.scheduleId, entryId: run.entryId, timeZone };
  } finally {
    client.socket.terminate();
  }
}

test('one-off plan 1 min overdue at a restart → the run starts by itself, the plan is done', async ({
  page,
}) => {
  const first = await startE2eServer({ label: 'wp161-once' });
  own = first;
  const project = await first.makeProject('wp161-once');
  const { timeZone } = await createPlan(first, {
    name: 'One-off report',
    cwd: project,
    prompt: 'hello once',
    once: localOnce(2 * HOUR_MS),
  });

  // Stopped: the date moves to a minute ago (the file must pass the schema, or it is quarantined).
  await first.requestShutdown();
  await first.assertCleanExit();
  const file = path.join(first.home, SCHEDULES_FILE);
  const content = schedulesFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  const once = localOnce(-60_000);
  const changed = schedulesFileSchema.parse({
    ...content,
    schedules: content.schedules.map((schedule) => {
      expect(schedule.once, 'a one-off plan').not.toBeNull();
      return { ...schedule, once, nextDueAt: onceDueAt(once, timeZone).toISOString() };
    }),
  });
  await writeFile(file, `${JSON.stringify(changed, null, 2)}\n`, 'utf8');
  const second = await startE2eServer({ label: 'wp161-once', reuse: first });
  own = second;
  const app = await new ParallaxApp(page, second).open();

  // The run: a new session titled like the plan, answering its prompt.
  const runs = app.rowsTitled('One-off report');
  await expect(runs).toHaveCount(1);
  const key = await runs.getAttribute('data-session-row');
  if (key === null) throw new Error('row without a session key');
  const run = await app.selectSession(key);
  await expect(run.assistantText('Echo: hello once')).toBeVisible();

  // The plan is done: it no longer counts – without other plans the sidebar line is gone, the gear menu
  // opens the list. "Done · ran on …" instead of a next time, "Schedule again", one start in the history.
  await expect(app.schedulesLine()).toHaveCount(0);
  const menu = await app.openSettings();
  await chooseMenuItem(menu.locator('[data-action="menu-schedules"]'));
  const row = app.scheduleRow('One-off report');
  await expect(row.locator('[data-slot="schedule-done"]')).toHaveText(/^Done · ran on /);
  await expect(row.locator('[data-slot="schedule-next"]')).toHaveCount(0);
  await expect(row.locator('[data-action="schedule-reschedule"]')).toBeVisible();
  const history = await app.scheduleHistory(row);
  await expect(history.locator('[data-slot="schedule-run"][data-outcome="started"]')).toHaveCount(1);
  await expect(history.locator('[data-slot="schedule-run"]')).toHaveCount(1);
});

test('send later: "In 1 h" → bar and badge, "Send now" delivers; 12 s ahead arrives by itself', async ({
  page,
}) => {
  own = await startE2eServer({ label: 'wp161-later' });
  const app = await new ParallaxApp(page, own).open();
  const project = await own.makeProject('wp161-later');
  const session = await app.newSession(project);
  await session.send('first message');
  await expect(session.assistantText('Echo: first message')).toBeVisible();

  // The arrow next to "Send" → "Send later…" → "In 1 h" → "Schedule": the field empties.
  await session.composer.click();
  await session.composer.fill('hello later');
  await session.composerRoot.locator('[data-action="send-menu"]').click();
  await chooseMenuItem(page.locator('[data-action="send-later"]'));
  const popover = page.locator('[data-slot="send-later-popover"]');
  await expect(popover).toBeVisible();
  await popover.locator('[data-action="later-hour"]').click();
  await popover.locator('[data-action="later-schedule"]').click();
  await expect(popover).toHaveCount(0);
  await expect(session.composer).toHaveValue('');

  // The bar above the field and the badge in the sidebar.
  const bar = session.pane.locator('[data-slot="later-prompts"]');
  await expect(bar).toContainText('Scheduled message');
  await expect(bar.locator('[data-slot="later-prompt-preview"]')).toContainText('hello later');
  await expect(app.row(session.key).locator('[data-slot="row-later-prompt"]')).toHaveText(/^Message · /);

  // "Send now": delivered like "Send", bar and badge go.
  await bar.locator('[data-action="later-send-now"]').click();
  await expect(session.assistantText('Echo: hello later')).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect(app.row(session.key).locator('[data-slot="row-later-prompt"]')).toHaveCount(0);

  // 12 s ahead over the protocol: it waits in the bar, then the session sends it by itself.
  const client = await connectNodeClient(own);
  try {
    const sendAt = new Date(Date.now() + 12_000).toISOString();
    commandResultSchemas['session.schedulePrompt'].parse(
      await nodeCommand(client, {
        name: 'session.schedulePrompt',
        entryId: session.entryId,
        prompt: { text: 'hello by itself' },
        when: { kind: 'at', sendAt },
      }),
    );
  } finally {
    client.socket.terminate();
  }
  await expect(bar.locator('[data-slot="later-prompt-preview"]')).toContainText('hello by itself');
  await expect(session.assistantText('Echo: hello by itself')).toBeVisible({ timeout: 45_000 });
  await expect(bar).toHaveCount(0);
});

test('a worktree per run: "Clean up…" removes the merged, clean run and archives it', async ({ page }) => {
  const gitPath = await findGit();
  test.skip(gitPath === null, 'no git on the PATH of this machine');
  if (gitPath === null) return;
  const server = await startE2eServer({ label: 'wp161-cleanup' });
  own = server;
  const git = await testGit(gitPath, server.root);
  const repo = await server.makeProject('wp161-cleanup');
  await initRepo(git, repo, { 'README.md': '# Cleanup demo\n' });
  const { entryId } = await createPlan(server, {
    name: 'Worktree run',
    cwd: repo,
    prompt: 'hello worktree run',
    worktree: true,
    runNow: true,
  });
  if (entryId === null) throw new Error('runNow without a session');

  // The run works in its own worktree and finishes.
  const app = await new ParallaxApp(page, server).open();
  const run = await app.selectSession(makeSessionKey(LOCAL_HOST_ID, entryId));
  await expect(run.assistantText('Echo: hello worktree run')).toBeVisible();
  const summary = (await serverSummaries(server)).find((s) => s.entryId === entryId);
  const branch = summary?.worktree?.branch;
  if (summary === undefined || branch === undefined) throw new Error('the run has no worktree');
  const folder = summary.cwd;
  expect(await exists(folder)).toBe(true);

  // Its plan: "1 worktree of runs" → "Clean up…": checked, merged and clean, preselected.
  await app.schedulesLine().locator('[data-action="open-schedules"]').click();
  const row = app.scheduleRow('Worktree run');
  await expect(row.locator('[data-slot="schedule-run-worktrees"]')).toContainText('1 worktree of runs');
  await row.locator('[data-action="schedule-cleanup"]').click();
  const cleanup = app.schedulesDialog().locator('[data-slot="run-cleanup"]');
  const item = cleanup.locator(`[data-slot="run-cleanup-row"][data-entry-id="${entryId}"]`);
  await expect(item.locator('[data-slot="run-cleanup-facts"]')).toContainText('merged');
  await expect(item.locator('[data-slot="run-cleanup-facts"]')).toContainText('clean');
  await expect(item).toHaveAttribute('data-selected', 'true');

  // "Clean up selected (1)": worktree and (merged) branch gone, the session archived.
  await cleanup.locator('[data-action="run-cleanup-confirm"]').click();
  await expect(item).toHaveAttribute('data-result', 'done');
  await expect.poll(() => exists(folder)).toBe(false);
  const branches = await git.run(repo, ['branch', '--format=%(refname:short)']);
  expect(branches.split(/\r?\n/)).not.toContain(branch);
  await expect
    .poll(async () => (await serverSummaries(server)).find((s) => s.entryId === entryId)?.archived)
    .toBe(true);
});
