/**
 * Live check of WP-160 (scheduled sessions, ADR-315/316) against the INSTALLED `claude` (subscription
 * login, Haiku, budget guard – support/live.ts). Runs only with `PARALLAX_LIVE=1` and its own switch
 * `PARALLAX_LIVE_SCHEDULES=1` (not part of the regular live smoke):
 *
 *   $env:PARALLAX_LIVE='1'; $env:PARALLAX_LIVE_SCHEDULES='1'; $env:PARALLAX_LIVE_BUDGET_USD='0.05'
 *   pnpm e2e e2e/live/schedules.spec.ts
 *
 * A plan from "New session" → "Start later or regularly…" (daily, its time a little more than a minute ahead,
 * the mode preselected "Auto", no model = the profile's, here Haiku), saved without a test run. The
 * planner's own tick starts the run at the due time: a session titled like the plan with the badge
 * "Scheduled · …", running in Auto, answering without a tool, so it ends idle without asking; the
 * history says "Started". Real SDK data must not slip the contracts (`--validate=log`).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseSessionKey } from '@shared/common';
import { ParallaxApp } from '../support/app';
import { expect, test as base } from '../support/fixtures';
import {
  LIVE,
  assertBudget,
  assertSubscriptionHaiku,
  liveCostUsd,
  startLiveServer,
  storedEntry,
  validationDrops,
  type LiveServer,
} from './support/live';

/** A live turn – generous, the CLI starts cold. */
const TURN_MS = 150_000;
/** User decision 10.12.2026 (WP-160): at most 0.05 USD for this check. */
const MAX_COST_USD = 0.05;
/** The due time is at least this far ahead when saved (the form needs a moment, the tick is 30 s). */
const LEAD_MS = 75_000;
/** Due time + one tick + the start itself. */
const START_MS = LEAD_MS + 120_000;
const PLAN = 'Live-Plan';
const ANSWER = 'Geplant OK';
const PROMPT = `Benutze keine Werkzeuge und lies keine Dateien. Antworte nur mit: ${ANSWER}`;

/** `HH:MM` of the first full minute at least `LEAD_MS` from now (the server runs in this machine's zone). */
function dueTime(): { time: string; at: number } {
  const minute = 60_000;
  const at = Math.ceil((Date.now() + LEAD_MS) / minute) * minute;
  const date = new Date(at);
  return {
    time: `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`,
    at,
  };
}

const test = base.extend<object, { live: LiveServer }>({
  live: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the object pattern
    async ({}, use, workerInfo) => {
      const live = await startLiveServer();
      try {
        await use(live);
      } finally {
        await mkdir(workerInfo.project.outputDir, { recursive: true });
        const cost = await liveCostUsd(live.server.home);
        await writeFile(
          path.join(workerInfo.project.outputDir, 'live-cost.txt'),
          `estimated cost of this live run: ${cost.toFixed(4)} USD (turn_result.costUsdTotal)\n`,
        );
        await live.server.stop(async (lines) => {
          await writeFile(
            path.join(workerInfo.project.outputDir, 'server-live.log'),
            `${lines.join('\n')}\n`,
          );
        });
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
});

test.skip(
  !(LIVE && process.env.PARALLAX_LIVE_SCHEDULES === '1'),
  'live check only with PARALLAX_LIVE=1 and PARALLAX_LIVE_SCHEDULES=1 (real claude, Haiku)',
);
test.setTimeout(START_MS + 2 * TURN_MS);

test('live: a plan due in a minute → the planner starts the run in Auto, it answers and ends idle', async ({
  page,
  live,
}) => {
  const app = new ParallaxApp(page, live.server);
  await app.open();
  const project = await live.server.makeProject('wp160-live');

  // "New session" with the folder → "Start later or regularly…": the form with that folder, Auto preselected.
  await page.locator('[data-action="new-session"]').click();
  const newSession = page.locator('[data-slot="new-session-dialog"]');
  await expect(newSession).toBeVisible();
  await newSession.locator('input[name="cwd"]').fill(project);
  await newSession.locator('[data-action="schedule-session"]').click();
  await expect(newSession).toBeHidden();
  const dialog = app.schedulesDialog();
  const form = dialog.locator('[data-slot="schedule-form"]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-action="schedule-mode"]')).toHaveAttribute('data-mode', 'auto');

  await form.locator('input[name="name"]').fill(PLAN);
  await form.locator('textarea[name="prompt"]').fill(PROMPT);
  // WP-161: "Start later or regularly…" opens with "One-off"; this plan recurs daily.
  await form.getByRole('radio', { name: 'Days and times' }).click();
  await form.locator('[data-action="schedule-days-daily"]').click();
  const due = dueTime();
  await form.locator('input[type="time"]').first().fill(due.time);
  await assertBudget(live.server.home);
  await form.locator('[data-action="schedule-save"]').click();
  await expect(form).toHaveCount(0);
  const row = app.scheduleRow(PLAN);
  await expect(row.locator('[data-slot="schedule-next"]')).toHaveText(/^Next: /);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // The planner starts the run by itself at the due time (no "Run now").
  const runRow = app.rowsTitled(PLAN);
  await expect(runRow).toHaveCount(1, { timeout: Math.max(due.at - Date.now(), 0) + START_MS });
  await expect(runRow.locator('[data-slot="row-scheduled"]')).toHaveText(/^Scheduled · /);
  const key = (await runRow.getAttribute('data-session-row')) ?? '';
  const entryId = parseSessionKey(key)?.entryId;
  if (entryId === undefined) throw new Error(`no session key on the run's row: "${key}"`);
  await runRow.click();
  const run = app.session(key);
  await expect(run.assistantText(ANSWER)).toBeVisible({ timeout: TURN_MS });
  await run.expectStatus('idle', TURN_MS);
  await assertSubscriptionHaiku(live.server.home, entryId);
  const entry = await storedEntry(live.server.home, entryId);
  expect(entry?.permissionMode, 'the run’s actual permission mode').toBe('auto');
  expect(entry?.scheduledRun).toMatchObject({ autoContinues: 0 });

  // The history: one started run linking the session.
  await app.schedulesLine().locator('[data-action="open-schedules"]').click();
  await expect(dialog).toBeVisible();
  const history = await app.scheduleHistory(app.scheduleRow(PLAN));
  const started = history.locator('[data-slot="schedule-run"][data-outcome="started"]');
  await expect(started).toHaveCount(1);
  await expect(started.locator('[data-action="schedule-open-session"]')).toHaveText(PLAN);

  expect(await validationDrops(live.server)).toEqual([]);
  expect(await liveCostUsd(live.server.home)).toBeLessThanOrEqual(MAX_COST_USD);
});
