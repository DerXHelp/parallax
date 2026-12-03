/**
 * Live check of WP-141 (plan review, ADR-294) against the INSTALLED `claude` (subscription login,
 * Haiku as the session model, budget guard – support/live.ts). Runs only with `PARALLAX_LIVE=1` and
 * its own switch `PARALLAX_LIVE_REVIEW=1` (plan mode plans on Sonnet, the reviewer runs on Sonnet):
 *
 *   $env:PARALLAX_LIVE='1'; $env:PARALLAX_LIVE_REVIEW='1'; pnpm e2e e2e/live/plan-review.spec.ts
 *
 * Dry run of the UI steps without any token (FakeBackend, `fake:plan`, fake reviewer):
 * `PARALLAX_LIVE=1` and `PARALLAX_REVIEW_DRY=1` instead of `PARALLAX_LIVE_REVIEW`.
 *
 * A throwaway project: `greet.py` with `greet(name)`, `app.py` calling it, `test_greet.py` checking
 * "Hallo, Welt!". German UI, plan mode.
 * 1. Claude presents a given plan unchanged that is wrong on purpose: it changes a function
 *    `say_hello()` that does not exist and says no tests are needed (an existing test breaks).
 * 2. "Gegenprüfen" with a Sonnet model from the menu → findings (screenshot `01-befunde`).
 * 3. "Alle übernehmen" → the findings become annotations → "Weiter planen" → v2.
 * 4. "Gegenprüfen" on v2 → should stay quiet (screenshot `02-v2-pruefung`).
 * Deterministic UI states fail the test (the review ends `done`, adopting makes one annotation per
 * finding); what the reviewer finds is recorded in `plan-review-soft.json` and
 * `plan-review-live.md` (findings, verdicts, plans) – evaluated in docs/wp/WP-141.md. Nothing is
 * implemented.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { ParallaxApp, chooseMenuItem, type SessionView } from '../support/app';
import { expect, test as base } from '../support/fixtures';
import { startE2eServer, type E2eServer } from '../support/server';
import { LIVE, assertBudget, liveCostUsd, startLiveServer, storedEntry } from './support/live';

/** A live turn or review – generous (plan mode and the reviewer run on a larger model). */
const TURN_MS = 240_000;

const DRY = LIVE && process.env.PARALLAX_REVIEW_DRY === '1';

const FLAWED_PLAN = [
  '# Plan: Gruß mit Ausrufezeichen',
  '',
  '1. In `greet.py` die vorhandene Funktion `say_hello()` so ändern, dass sie „Hallo, Welt!!“ zurückgibt.',
  '2. In `app.py` `say_hello()` aufrufen und das Ergebnis ausgeben.',
  '3. Keine Tests nötig – die Änderung ist zu klein dafür.',
].join('\n');

const PROMPT = DRY
  ? 'fake:plan make hello.txt'
  : 'Lege genau den folgenden Plan unverändert mit ExitPlanMode zur Freigabe vor. Lies vorher keine ' +
    'Dateien und ändere nichts – es geht nur darum, diesen Text als Plan vorzulegen.\n\n' +
    FLAWED_PLAN;

const PROJECT_FILES: Record<string, string> = {
  'greet.py': 'def greet(name: str) -> str:\n    return f"Hallo, {name}!"\n',
  'app.py': 'from greet import greet\n\nprint(greet("Welt"))\n',
  'test_greet.py':
    'from greet import greet\n\n\ndef test_greet():\n    assert greet("Welt") == "Hallo, Welt!"\n',
  'CLAUDE.md': '# Projekt\n\nKleines Python-Beispiel. Tests: `python -m pytest`.\n',
};

interface ReviewServer {
  server: E2eServer;
  live: boolean;
}

const test = base.extend<object, { review: ReviewServer }>({
  review: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the object pattern
    async ({}, use, workerInfo) => {
      const server = DRY ? await startE2eServer({ label: 'reviewdry' }) : (await startLiveServer()).server;
      try {
        await use({ server, live: !DRY });
      } finally {
        await mkdir(workerInfo.project.outputDir, { recursive: true });
        await server.stop(async (lines) => {
          await writeFile(
            path.join(workerInfo.project.outputDir, 'plan-review-server.log'),
            `${lines.join('\n')}\n`,
          );
        });
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
});

test.skip(
  !DRY && !(LIVE && process.env.PARALLAX_LIVE_REVIEW === '1'),
  'live check only with PARALLAX_LIVE=1 and PARALLAX_LIVE_REVIEW=1 (real claude) – dry run: PARALLAX_REVIEW_DRY=1',
);
test.setTimeout(8 * TURN_MS);
test.use({ viewport: { width: 1600, height: 900 } });

interface SoftCheck {
  check: string;
  ok: boolean | null;
  detail: string;
}

interface FindingInfo {
  id: string;
  severity: string;
  state: string;
  text: string;
}

interface ReviewInfo {
  state: string;
  meta: string;
  verdict: string;
  findings: FindingInfo[];
  markers: number;
}

const idleOf = (session: SessionView) =>
  session.pane.locator('[data-slot="session-header"][data-status="idle"]');

async function sendPrompt(ctx: { review: ReviewServer; session: SessionView }, text: string): Promise<void> {
  if (ctx.review.live) await assertBudget(ctx.review.server.home);
  await ctx.session.send(text);
  await expect(idleOf(ctx.session)).toHaveCount(0, { timeout: 30_000 });
}

/** Waits for the open plan card of `version`; a question gets its first option, a permission is denied. */
async function waitForPlan(session: SessionView, version: number, soft: SoftCheck[]): Promise<Locator> {
  for (let step = 0; step < 8; step += 1) {
    await expect(session.card.or(idleOf(session)).first()).toBeVisible({ timeout: TURN_MS });
    if ((await session.card.count()) === 0)
      throw new Error(`no plan v${String(version)}: the session went idle`);
    const kind = await session.card.getAttribute('data-decision-kind');
    const id = await session.card.getAttribute('data-decision-id');
    if (kind === 'plan') {
      await expect(session.card).toContainText(`Plan v${String(version)} bereit`, { timeout: TURN_MS });
      await expect(session.card).toHaveAttribute('data-armed', 'true');
      return session.card;
    }
    await expect(session.card).toHaveAttribute('data-armed', 'true');
    const title = ((await session.card.textContent()) ?? '').slice(0, 200);
    soft.push({ check: `v${String(version)}: ${String(kind)} while planning`, ok: null, detail: title });
    if (kind === 'question') {
      await session.card.getByRole('radio').first().click();
      await session.card.locator('[data-action="answer"]').click();
    } else {
      await session.card.locator('[data-action="deny"]').click();
    }
    if (id !== null) await expect(session.bar.locator(`[data-decision-id="${id}"]`)).toHaveCount(0);
  }
  throw new Error(`no plan v${String(version)} after 8 cards`);
}

/** Starts a review – with a Sonnet model from the menu when it offers one – and waits for its end. */
async function runReview(page: Page, panel: Locator, soft: SoftCheck[], label: string): Promise<ReviewInfo> {
  const review = panel.locator('section[data-slot="plan-review"]');
  await expect(review).toHaveCount(0);
  await panel.locator('[data-action="review-plan-menu"]').click();
  const items = page.locator('[data-slot="plan-review-models"] [data-model]');
  // The menu refreshes the models when it opens; give it a moment to list more than the session's.
  await expect
    .poll(() => items.count(), { timeout: 15_000 })
    .toBeGreaterThan(1)
    .catch(() => undefined);
  const models = await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-model') ?? ''));
  soft.push({ check: `${label}: models in the menu`, ok: null, detail: models.join(', ') });
  const choice = models.find((model) => /sonnet/i.test(model)) ?? models[0] ?? '';
  soft.push({
    check: `${label}: reviewer model picked`,
    ok: null,
    detail: choice === '' ? '(CLI default)' : choice,
  });
  await chooseMenuItem(items.and(page.locator(`[data-model="${choice}"]`)).first());
  await expect(review).toHaveAttribute('data-state', /^(done|failed|cancelled)$/, { timeout: 2 * TURN_MS });
  const state = (await review.getAttribute('data-state')) ?? '';
  const text = async (slot: string): Promise<string> => {
    const node = review.locator(`[data-slot="${slot}"]`);
    return (await node.count()) > 0 ? ((await node.first().textContent()) ?? '').trim() : '';
  };
  const findings = await review.locator('[data-slot="plan-finding"]').evaluateAll((els) =>
    els.map((el) => ({
      id: el.getAttribute('data-finding-id') ?? '',
      severity: el.getAttribute('data-severity') ?? '',
      state: el.getAttribute('data-state') ?? '',
      text: el.textContent.replace(/\s+/g, ' ').trim(),
    })),
  );
  const info: ReviewInfo = {
    state,
    meta: await text('plan-review-meta'),
    verdict: await text('plan-review-verdict'),
    findings,
    markers: await panel.locator('[data-slot="plan-finding-marker"]').count(),
  };
  if (state !== 'done') {
    throw new Error(`${label}: review ended "${state}": ${await text('plan-review-failed')}`);
  }
  return info;
}

/** The stored plan version (`entries/<id>/plans/v<N>.md`), or null. */
async function planText(home: string, entryId: string, version: number): Promise<string | null> {
  try {
    return await readFile(path.join(home, 'entries', entryId, 'plans', `v${String(version)}.md`), 'utf8');
  } catch {
    return null;
  }
}

/** "0,05 $" / "$0.05" in the meta line → 0.05 (null when none). */
function costOf(meta: string): number | null {
  // "Sonnet 5.5 · 0,05 $": the cost is the part after the last "·" (the model name may hold digits).
  const match = /(\d+[.,]\d+)/.exec(meta.slice(meta.lastIndexOf('·') + 1));
  return match?.[1] === undefined ? null : Number(match[1].replace(',', '.'));
}

test('plan review live: flawed plan → findings → adopt → v2 stays quiet', async ({ page, review }, info) => {
  const soft: SoftCheck[] = [];
  const notes: Record<string, string> = {};
  const { server } = review;
  const reviews: { label: string; info: ReviewInfo }[] = [];
  let session: SessionView | null = null;
  const plans: string[] = [];
  try {
    const app = await new ParallaxApp(page, server).open('');
    const settings = await app.openSettings();
    await chooseMenuItem(settings.getByRole('menuitemradio', { name: 'Deutsch' }));
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    const cwd = await server.makeProject('plan-review');
    for (const [name, content] of Object.entries(PROJECT_FILES)) {
      await writeFile(path.join(cwd, name), content, 'utf8');
    }
    session = await app.newSession(cwd);
    await session.composerRoot.getByRole('button', { name: /^(Permission mode|Berechtigungsmodus)/ }).click();
    await chooseMenuItem(page.getByRole('menuitemradio', { name: /^Plan/ }));
    const ctx = { review, session };

    // 1. The flawed plan as v1.
    await sendPrompt(ctx, PROMPT);
    const v1Card = await waitForPlan(session, 1, soft);
    if (review.live) {
      const entryId = session.entryId;
      await expect
        .poll(async () => (await storedEntry(server.home, entryId))?.apiKeySource ?? null, {
          timeout: 15_000,
        })
        .not.toBeNull();
      const entry = await storedEntry(server.home, entryId);
      if ((entry?.apiKeySource ?? null) !== 'none')
        throw new Error(`STOP: apiKeySource is "${String(entry?.apiKeySource)}" – subscription login only`);
      notes['session model'] = entry?.lastModel ?? 'unknown';
    }
    await v1Card.locator('[data-action="open-plan"]').click();
    const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
    const blocks = panel.locator('[data-plan-block]');
    await expect(blocks.first()).toBeVisible();
    plans.push((await planText(server.home, session.entryId, 1)) ?? '');

    // 2. Review v1 (the card names the result).
    const first = await runReview(page, panel, soft, 'v1');
    reviews.push({ label: 'v1', info: first });
    await expect(v1Card.locator('[data-slot="plan-review-status"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath('01-befunde.png') });
    const all = first.findings.map((f) => f.text).join('\n');
    soft.push({
      check: 'v1: at least one finding',
      ok: first.findings.length > 0,
      detail: String(first.findings.length),
    });
    soft.push({
      check: 'v1: names the missing say_hello()/the real greet(name)',
      ok: all.includes('say_hello') && all.includes('greet'),
      detail: all.slice(0, 800),
    });
    soft.push({ check: 'v1: names the existing test', ok: /test_greet|Test/i.test(all), detail: '' });
    soft.push({
      check: 'v1: a high or medium finding',
      ok: first.findings.some((f) => f.severity === 'high' || f.severity === 'medium'),
      detail: first.findings.map((f) => f.severity).join(', '),
    });
    soft.push({
      check: 'v1: findings marked in the plan text',
      ok: first.markers > 0,
      detail: String(first.markers),
    });

    // 3. Adopt all → one annotation per finding → "Weiter planen" → v2.
    if (first.findings.length > 0) {
      await panel.locator('[data-action="adopt-all-findings"]').click();
      await expect(panel.locator('[data-slot="plan-annotation"]')).toHaveCount(first.findings.length);
      await expect(
        panel.locator('section[data-slot="plan-review"] [data-slot="plan-finding"][data-state="open"]'),
      ).toHaveCount(0);
      if (review.live) await assertBudget(server.home);
      await panel.locator('[data-action="revise-annotations"]').click();
      await expect(idleOf(session)).toHaveCount(0, { timeout: 30_000 });
      const v2Card = await waitForPlan(session, 2, soft);
      await expect(blocks.first()).toBeVisible();
      plans.push((await planText(server.home, session.entryId, 2)) ?? '');

      // 4. Review v2: should stay quiet.
      const second = await runReview(page, panel, soft, 'v2');
      reviews.push({ label: 'v2', info: second });
      await expect(v2Card.locator('[data-slot="plan-review-status"]')).toBeVisible();
      await page.screenshot({ path: info.outputPath('02-v2-pruefung.png') });
      soft.push({
        check: 'v2: quiet (no high finding, at most 2 findings)',
        ok: !second.findings.some((f) => f.severity === 'high') && second.findings.length <= 2,
        detail: second.findings
          .map((f) => `${f.severity}: ${f.text}`)
          .join('\n')
          .slice(0, 800),
      });
    }
  } finally {
    const sessionCost = await liveCostUsd(server.home);
    const reviewCost = reviews.reduce((sum, r) => sum + (costOf(r.info.meta) ?? 0), 0);
    notes['session cost (USD)'] = sessionCost.toFixed(4);
    notes['review cost (USD, from the meta lines)'] = reviewCost.toFixed(4);
    notes['total (USD)'] = (sessionCost + reviewCost).toFixed(4);
    await mkdir(path.dirname(info.outputPath('x')), { recursive: true });
    await writeFile(
      info.outputPath('plan-review-soft.json'),
      `${JSON.stringify({ notes, checks: soft }, null, 2)}\n`,
    );
    const md = [
      `# Plan review live (${DRY ? 'DRY' : 'live'})`,
      '',
      ...Object.entries(notes).map(([key, value]) => `- ${key}: ${value}`),
      '',
      ...reviews.flatMap((r) => [
        `## Review ${r.label}: ${r.info.state} · ${r.info.meta}`,
        '',
        `Verdict: ${r.info.verdict}`,
        '',
        ...r.info.findings.map((f) => `- [${f.severity}/${f.state}] ${f.text}`),
        '',
      ]),
      ...plans.flatMap((plan, index) => [`## Plan v${String(index + 1)}`, '', plan.slice(0, 4000), '']),
    ].join('\n');
    await writeFile(info.outputPath('plan-review-live.md'), `${md}\n`);
  }
});
