/**
 * WP-160 (ADR-315/316): scheduled sessions against the server build with the FakeBackend – every test
 * on a server of its own (the restart cases on the same home, `startE2eServer({ reuse })`):
 * - a plan from "New session" → "Start later or regularly…" (then "Days and times"), "Save and test
 *   now": the run in the sidebar (title = the plan's name, badge "Scheduled · …"), it answers; the line
 *   "Scheduled (1) · next …"; the history "Started by hand";
 * - a restart with a due time 1 min overdue (`schedules.json` written while the server is off): the
 *   run starts by itself;
 * - 1 h overdue: no run, "missed" in the history and one notice (held after the start until a window
 *   connects) with "Open schedules";
 * - overdue while the previous run waits for a permission (`needs-resume` after the restart):
 *   skipped with the reason and one notice;
 * - pause and resume over the switch of a plan created from a favorite: no next due time while paused.
 * No test clock in the product: the due times are moved in the file; the tick while running is
 * covered by the server tests (scheduler.integration.test.ts).
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import type { HostState } from '@shared/model';
import { commandResultSchemas } from '@shared/protocol';
import {
  SCHEDULES_FILE,
  schedulesFileSchema,
  type ScheduleId,
  type ScheduleRecurrence,
} from '@shared/schedules';
import { chooseMenuItem, ParallaxApp } from './support/app';
import { expect, keepServerLog, test } from './support/fixtures';
import { connectNodeClient, nodeCommand, startE2eServer, type E2eServer } from './support/server';

let own: E2eServer | null = null;

test.afterEach(async () => {
  await own?.stop(keepServerLog(test.info()));
  own = null;
});

const HOUR_MS = 3_600_000;
/** A time of day in the badge, the line and the list ("9:00 AM", "Thu 9:00 AM" …). */
const CLOCK = /\d{1,2}:\d{2}/;

/** `HH:MM` of the local time `offsetMs` from now – the test server runs in the zone of this machine. */
function localTimeIn(offsetMs: number): string {
  const at = new Date(Date.now() + offsetMs);
  return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
}

/**
 * Daily, six hours from now: no due time of the rhythm falls into the overdue gaps below (1 min, 1 h)
 * – only the moved `nextDueAt` is due at the restart.
 */
function dailyLater(): ScheduleRecurrence {
  return { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], times: [localTimeIn(6 * HOUR_MS)] };
}

/** The `HostState` of a fresh node client's handshake. */
async function hostState(server: E2eServer): Promise<HostState> {
  const client = await connectNodeClient(server);
  try {
    const state = client.all('host.state').at(-1);
    if (state === undefined) throw new Error('no host.state in the handshake');
    return state.host;
  } finally {
    client.socket.terminate();
  }
}

/**
 * Saves a daily plan over the protocol (`schedule.save`, the default profile and mode) and with
 * `runNow` starts a run at once (`schedule.runNow`, "Run now" – history `manual`).
 */
async function createPlan(
  server: E2eServer,
  plan: { name: string; cwd: string; prompt: string; runNow?: boolean },
): Promise<{ scheduleId: ScheduleId; entryId: EntryId | null }> {
  const client = await connectNodeClient(server);
  try {
    const host = client.all('host.state').at(-1)?.host;
    if (host === undefined) throw new Error('no host.state in the handshake');
    const saved = commandResultSchemas['schedule.save'].parse(
      await nodeCommand(client, {
        name: 'schedule.save',
        schedule: {
          name: plan.name,
          cwd: plan.cwd,
          profileId: host.defaultProfileId,
          prompt: plan.prompt,
          recurrence: dailyLater(),
        },
      }),
    );
    if (plan.runNow !== true) return { scheduleId: saved.scheduleId, entryId: null };
    const run = commandResultSchemas['schedule.runNow'].parse(
      await nodeCommand(client, { name: 'schedule.runNow', scheduleId: saved.scheduleId }),
    );
    return { scheduleId: saved.scheduleId, entryId: run.entryId };
  } finally {
    client.socket.terminate();
  }
}

/**
 * Moves the next due time of every plan in `schedules.json` of a STOPPED server to `minutes` ago (the
 * file must pass `schedulesFileSchema`, or the server quarantines it).
 */
async function makeOverdue(home: string, minutes: number): Promise<void> {
  const file = path.join(home, SCHEDULES_FILE);
  const content = schedulesFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  expect(content.schedules.length, `plans in ${SCHEDULES_FILE}`).toBeGreaterThan(0);
  const due = new Date(Date.now() - minutes * 60_000).toISOString();
  const changed = schedulesFileSchema.parse({
    ...content,
    schedules: content.schedules.map((schedule) => ({ ...schedule, nextDueAt: due })),
  });
  await writeFile(file, `${JSON.stringify(changed, null, 2)}\n`, 'utf8');
}

/** Stops `first` cleanly, moves its plans' due time `minutes` back and starts a server on its home. */
async function restartOverdue(first: E2eServer, label: string, minutes: number): Promise<E2eServer> {
  await first.requestShutdown();
  await first.assertCleanExit();
  await makeOverdue(first.home, minutes);
  const second = await startE2eServer({ label, reuse: first });
  own = second;
  return second;
}

/** The entry of `outcome` in the history of a plan (the newest first). */
function historyEntry(history: Locator, outcome: string): Locator {
  return history.locator(`[data-slot="schedule-run"][data-outcome="${outcome}"]`);
}

test('create from "New session": save and test now → the run with its badge, the line, "Started by hand"', async ({
  page,
}) => {
  own = await startE2eServer({ label: 'wp160-create' });
  const app = await new ParallaxApp(page, own).open();
  const project = await own.makeProject('wp160-nightly');

  // "New session" with a folder → "Start later or regularly…" (WP-161) opens the form with that folder.
  await page.locator('[data-action="new-session"]').click();
  const newSession = page.locator('[data-slot="new-session-dialog"]');
  await expect(newSession).toBeVisible();
  await newSession.locator('input[name="cwd"]').fill(project);
  await newSession.locator('[data-action="schedule-session"]').click();
  await expect(newSession).toBeHidden();
  const dialog = app.schedulesDialog();
  const form = dialog.locator('[data-slot="schedule-form"]');
  await expect(form).toBeVisible();
  await expect(form.locator('input[name="cwd"]')).toHaveValue(project);

  await form.locator('input[name="name"]').fill('Nightly check');
  await form.locator('textarea[name="prompt"]').fill('hello schedule');
  // WP-161: "Start later or regularly…" opens with "One-off"; this plan recurs.
  await form.getByRole('radio', { name: 'Days and times' }).click();
  await form.locator('[data-action="schedule-days-daily"]').click();
  for (const day of [1, 2, 3, 4, 5, 6, 7]) {
    await expect(form.locator(`[data-day="${String(day)}"]`)).toHaveAttribute('aria-pressed', 'true');
  }
  await form.locator('[data-action="schedule-save-test"]').click();

  // Back in the list: the test run started, its history says "by hand", the next due time is set.
  await expect(form).toHaveCount(0);
  await expect(dialog.locator('[data-slot="schedules-test-started"]')).toContainText(
    '“Nightly check” saved, the test run has started.',
  );
  const row = app.scheduleRow('Nightly check');
  await expect(row.locator('[data-slot="schedule-next"]')).toHaveText(/^Next: /);
  const history = await app.scheduleHistory(row);
  await expect(historyEntry(history, 'manual')).toContainText('Started by hand');
  await expect(history.locator('[data-slot="schedule-run"]')).toHaveCount(1);

  // "Open session": the run, titled like the plan, answers the plan's prompt.
  await dialog.locator('[data-action="schedules-open-test"]').click();
  await expect(dialog).toBeHidden();
  const key = await app.waitForSelection((selected) => selected !== null);
  const run = app.session(key);
  await expect(run.assistantText('Echo: hello schedule')).toBeVisible();
  await expect(app.row(key).locator('[data-slot="row-title"]')).toHaveText('Nightly check');
  await expect(app.row(key).locator('[data-slot="row-scheduled"]')).toHaveText(/^Scheduled · /);
  await expect(app.row(key).locator('[data-slot="row-scheduled"]')).toContainText(CLOCK);

  // The opened run takes the focus (not the dialog's opener "New session", whose tooltip would cover
  // the line). The line at the top of the sidebar; a click opens the list with the last run.
  await expect(run.composer).toBeFocused();
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  const line = app.schedulesLine();
  await expect(line).toContainText('Scheduled (1)');
  await expect(line.locator('[data-slot="schedules-next"]')).toHaveText(/^next /);
  await line.locator('[data-action="open-schedules"]').click();
  await expect(dialog).toBeVisible();
  const lastRun = app.scheduleRow('Nightly check').locator('[data-slot="schedule-last-run"]');
  await expect(lastRun.locator('[data-outcome="manual"]')).toContainText('Started by hand');
  await expect(lastRun.locator('[data-action="schedule-open-session"]')).toHaveText('Nightly check');
});

test('restart with a due time 1 min overdue → the run starts by itself', async ({ page }) => {
  const first = await startE2eServer({ label: 'wp160-due' });
  own = first;
  const project = await first.makeProject('wp160-due');
  await createPlan(first, { name: 'Morning report', cwd: project, prompt: 'hello restart' });

  const second = await restartOverdue(first, 'wp160-due', 1);
  const app = await new ParallaxApp(page, second).open();

  // A new session titled like the plan, with the badge, answering the plan's prompt.
  const runs = app.rowsTitled('Morning report');
  await expect(runs).toHaveCount(1);
  await expect(runs.locator('[data-slot="row-scheduled"]')).toHaveText(/^Scheduled · /);
  const key = await runs.getAttribute('data-session-row');
  if (key === null) throw new Error('row without a session key');
  const run = await app.selectSession(key);
  await expect(run.assistantText('Echo: hello restart')).toBeVisible();

  // The history: started at the due time (not by hand), no problem.
  await app.schedulesLine().locator('[data-action="open-schedules"]').click();
  const row = app.scheduleRow('Morning report');
  const history = await app.scheduleHistory(row);
  await expect(historyEntry(history, 'started')).toHaveCount(1);
  await expect(history.locator('[data-slot="schedule-run"]')).toHaveCount(1);
  await expect(row.locator('[data-slot="schedule-problems"]')).toHaveCount(0);
});

test('restart with a due time 1 h overdue → no run, "missed" and one notice', async ({ page }) => {
  const first = await startE2eServer({ label: 'wp160-missed' });
  own = first;
  const project = await first.makeProject('wp160-missed');
  await createPlan(first, { name: 'Late report', cwd: project, prompt: 'hello missed' });

  const second = await restartOverdue(first, 'wp160-missed', 60);
  const app = await new ParallaxApp(page, second).open();

  // The notice of the start waited for this window (≤ 60 s); it stays 10 s.
  const notice = app.notices().filter({ hasText: 'Schedule “Late report” missed 1 run' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('computer off, asleep or Parallax not running');
  await expect(app.schedulesLine().locator('[data-slot="schedules-problems"]')).toHaveText('1 missed');

  // "Open schedules": the history names the gap; nothing started.
  const open = notice.locator('[data-notice-action]');
  await expect(open).toHaveText('Open schedules');
  await open.click();
  const row = app.scheduleRow('Late report');
  await expect(row).toBeVisible();
  const history = await app.scheduleHistory(row);
  // One due time: its time stands before the text, the text names no range.
  await expect(historyEntry(history, 'missed')).toContainText(
    '1 run missed – computer off, asleep or Parallax not running',
  );
  await expect(history.locator('[data-slot="schedule-run"]')).toHaveCount(1);
  await expect(row.locator('[data-slot="schedule-next"]')).toHaveText(/^Next: /);
  await expect(page.locator('[data-session-row]')).toHaveCount(0);
});

test('overdue while the previous run waits (needs-resume after the restart) → skipped with a notice', async ({
  page,
}) => {
  const first = await startE2eServer({ label: 'wp160-skip' });
  own = first;
  const project = await first.makeProject('wp160-skip');
  const plan = await createPlan(first, {
    name: 'Waiting run',
    cwd: project,
    prompt: 'fake:permission create a folder',
    runNow: true,
  });
  if (plan.entryId === null) throw new Error('no run');
  const key = makeSessionKey(LOCAL_HOST_ID, plan.entryId);
  const app = await new ParallaxApp(page, first).open(`session=${key}`);
  const waiting = app.session(key);
  await waiting.armedCard('permission');
  await expect(app.row(key).locator('[data-slot="row-scheduled"]')).toHaveText(/^Scheduled · /);

  const second = await restartOverdue(first, 'wp160-skip', 1);
  const again = await new ParallaxApp(page, second).open(`session=${key}`);
  const view = again.session(key);
  await expect(view.pane).toBeVisible();
  await view.expectStatus('needs-resume');

  const notice = again
    .notices()
    .filter({ hasText: 'Schedule “Waiting run” skipped – the previous run has been waiting for you since' });
  await expect(notice).toBeVisible();
  await expect(again.schedulesLine().locator('[data-slot="schedules-problems"]')).toHaveText('1 skipped');

  const open = notice.locator('[data-notice-action]');
  await expect(open).toHaveText('Open schedules');
  await open.click();
  const row = again.scheduleRow('Waiting run');
  const history = await again.scheduleHistory(row);
  await expect(historyEntry(history, 'skipped')).toContainText(
    'Skipped – previous run waiting for you since',
  );
  await expect(historyEntry(history, 'manual')).toHaveCount(1);
  await expect(history.locator('[data-slot="schedule-run"]')).toHaveCount(2);
  // No second run: the waiting one is the only session.
  await expect(page.locator('[data-session-row]')).toHaveCount(1);
});

test('pause and resume a plan made from a favorite: no next due time while paused', async ({ page }) => {
  own = await startE2eServer({ label: 'wp160-pause' });
  const server = own;
  const folder = await server.makeProject('wp160-docs');
  const client = await connectNodeClient(server);
  try {
    await nodeCommand(client, {
      name: 'settings.update',
      patch: { favorites: [{ path: folder, name: 'Docs', symbol: 'rocket', color: 'green' }] },
    });
  } finally {
    client.socket.terminate();
  }
  const app = await new ParallaxApp(page, server).open();

  // The favorite's menu → "Run regularly…" opens the form with its folder.
  const tile = page.locator('[data-slot="favorites-bar"]:visible [data-favorite]');
  await expect(tile).toHaveCount(1);
  await expect(page.locator('[role="menu"]')).toHaveCount(0);
  await tile.click({ button: 'right' });
  await chooseMenuItem(page.locator('[role="menu"] [data-action="favorite-schedule"]'));
  const dialog = app.schedulesDialog();
  const form = dialog.locator('[data-slot="schedule-form"]');
  await expect(form.locator('input[name="cwd"]')).toHaveValue(folder);
  await form.locator('input[name="name"]').fill('Weekly docs');
  await form.locator('textarea[name="prompt"]').fill('hello pause');
  await form.locator('[data-action="schedule-save"]').click();
  await expect(form).toHaveCount(0);

  const row = app.scheduleRow('Weekly docs');
  const next = row.locator('[data-slot="schedule-next"]');
  const toggle = row.locator('[data-action="schedule-active"]');
  const lineNext = app.schedulesLine().locator('[data-slot="schedules-next"]');
  const stored = async () => {
    const plans = (await hostState(server)).schedules;
    return plans.map((plan) => ({ paused: plan.paused, due: plan.nextDueAt !== null }));
  };
  await expect(next).toHaveText(/^Next: /);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(lineNext).toHaveText(/^next /);

  // Pause: "Paused", no next due time (also on the server), the line without "next".
  await toggle.click();
  await expect(row).toHaveAttribute('data-paused', 'user');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(next).toHaveText('Paused');
  await expect.poll(stored).toEqual([{ paused: true, due: false }]);
  await expect(app.schedulesLine()).toContainText('Scheduled (1)');
  await expect(lineNext).toHaveCount(0);

  // Resume: a next due time again.
  await toggle.click();
  await expect(row).not.toHaveAttribute('data-paused');
  await expect(next).toHaveText(/^Next: /);
  await expect(next).toContainText(CLOCK);
  await expect.poll(stored).toEqual([{ paused: false, due: true }]);
  await expect(lineNext).toHaveText(/^next /);
});
