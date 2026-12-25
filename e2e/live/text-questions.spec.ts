/**
 * Live check of WP-159 ("questions in text", ADR-311/312) against the INSTALLED `claude`
 * (subscription login, Haiku, budget guard – support/live.ts). Runs only with `PARALLAX_LIVE=1` and
 * its own switch `PARALLAX_LIVE_TEXT_QUESTIONS=1` (not part of the regular live smoke):
 *
 *   $env:PARALLAX_LIVE='1'; $env:PARALLAX_LIVE_TEXT_QUESTIONS='1'; $env:PARALLAX_LIVE_BUDGET_USD='0.05'
 *   pnpm e2e e2e/live/text-questions.spec.ts
 *
 * Two short turns without tools: Claude prints a fixed text holding two questions and the
 * section "Offen für dich" → the session shows "Questions in text", the card has three entries, the
 * transcript three marks; the answers go out as one message (the request to only say thanks goes
 * along as "Also"), Claude only says thanks → the card is gone, the session is idle. Real SDK data
 * must not slip the contracts (`--validate=log`).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ParallaxApp } from '../support/app';
import { expect, test as base } from '../support/fixtures';
import {
  LIVE,
  assertBudget,
  liveCostUsd,
  startLiveServer,
  validationDrops,
  type LiveServer,
} from './support/live';

/** A live turn – generous, the CLI starts cold. */
const TURN_MS = 150_000;
/** User decision 10.12.2026 (WP-159 §10.3): at most 0.05 USD for this check. */
const MAX_COST_USD = 0.05;

const ANSWER = [
  'Ich habe die Aufgabe verstanden. Soll die Zusammenfassung kurz bleiben? Welche Farbe soll das Beispiel haben?',
  '',
  '## Offen für dich',
  '',
  '- Einen Namen für das Beispiel festlegen',
].join('\n');

const PROMPT =
  'Benutze keine Werkzeuge und lies keine Dateien. Gib genau den folgenden Text aus, Zeile für Zeile, ohne Text ' +
  `davor oder danach:

${ANSWER}`;
/** Goes along with the answers as free text ("Also"): Claude only says thanks, no new questions. */
const ALSO = 'Antworte darauf nur mit: Danke, notiert.';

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
  !(LIVE && process.env.PARALLAX_LIVE_TEXT_QUESTIONS === '1'),
  'live check only with PARALLAX_LIVE=1 and PARALLAX_LIVE_TEXT_QUESTIONS=1 (real claude, Haiku)',
);
test.setTimeout(3 * TURN_MS);

test('live: questions in Claude’s text → card and marks; the answers go out as one message', async ({
  page,
  live,
}) => {
  const app = new ParallaxApp(page, live.server);
  await app.open();
  const session = await app.newSession(await live.server.makeProject('wp159-live'));

  // Turn 1: the fixed answer with two questions and one item under "Offen für dich".
  await assertBudget(live.server.home);
  await session.send(PROMPT);
  await session.expectStatus('needs-text-reply', TURN_MS);
  const card = session.composerRoot.locator('[data-slot="text-questions-card"]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-slot="parallax-badge"]')).toBeVisible();
  const entries = card.locator('[data-slot="text-question"]');
  await expect(entries).toHaveCount(3);
  await expect(entries.nth(0)).toContainText('Soll die Zusammenfassung kurz bleiben?');
  await expect(entries.nth(1)).toContainText('Welche Farbe soll das Beispiel haben?');
  await expect(entries.nth(2)).toContainText('Einen Namen für das Beispiel festlegen');
  const answer = session.assistantText('Offen für dich');
  await expect(answer.locator('mark[data-text-question-id]')).toHaveCount(3);
  await expect(app.row(session.key)).toContainText('3 questions in text');

  // Answers (typed and quick), then "Send as message".
  await entries.nth(0).locator('[data-slot="text-question-answer"]').fill('Ja, kurz.');
  await entries.nth(1).locator('[data-action="text-question-open"]').click();
  await entries.nth(1).locator('[data-slot="text-question-answer"]').fill('Blau.');
  await entries.nth(2).locator('[data-action="text-question-open"]').click();
  await entries.nth(2).locator('[data-action="text-question-quick"]').nth(2).click();
  await expect(card.locator('[data-slot="text-questions-progress"]')).toHaveText('3 of 3 answered');

  // Turn 2: one ordinary message with the answers and the free text as "Also"; Claude only says thanks.
  await assertBudget(live.server.home);
  await session.composer.fill(ALSO);
  await card.locator('[data-action="text-questions-send"]').click();
  const message = session.userMessages().filter({ hasText: 'Answers to your questions:' });
  await expect(message).toHaveCount(1);
  await expect(message).toContainText('Blau.');
  await expect(message).toContainText(ALSO);
  await expect(card).toHaveCount(0, { timeout: TURN_MS });
  await session.expectStatus('idle', TURN_MS);
  await expect(app.row(session.key)).not.toContainText('questions in text');

  expect(await validationDrops(live.server)).toEqual([]);
  expect(await liveCostUsd(live.server.home)).toBeLessThanOrEqual(MAX_COST_USD);
});
