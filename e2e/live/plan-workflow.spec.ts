/**
 * Live check of WP-140 (plan workflow, ADR-290…293) against the INSTALLED `claude` (Haiku as the
 * session model, subscription login, budget guard – support/live.ts). Runs only with
 * `PARALLAX_LIVE=1` and its own switch `PARALLAX_LIVE_PLAN=1` – plan mode plans on Sonnet (≈ 0.22 USD
 * on 03.12.2026), so the routine `pnpm e2e e2e/live` of an SDK upgrade (≈ 0.01 USD) skips it:
 *
 *   $env:PARALLAX_LIVE='1'; $env:PARALLAX_LIVE_PLAN='1'; pnpm e2e e2e/live/plan-workflow.spec.ts
 *
 * Dry run of the UI steps without any token (FakeBackend, `fake:plan-checkpoints`): `PARALLAX_LIVE=1`
 * (the config only loads e2e/live then) and `PARALLAX_PLAN_DRY=1` instead of `PARALLAX_LIVE_PLAN` –
 * checks the helpers (German labels, menus, popover) before a paid run.
 *
 * One session in plan mode, German UI, a throwaway project whose `CLAUDE.md` holds the German block
 * of `docs/plan-vorlage.md`:
 * 1. a small German planning prompt → plan v1;
 * 2. §3 checkpoints: the card summary and the block in the plan tab (screenshot `01-pruefpunkte`);
 * 3. §1/§4: a comment and a "Replace with …" in the plan tab → "Keep planning" → v2: "+N −M", the
 *    status of the old annotations (screenshot `02-v2-aenderungen`);
 * 4. §1: a comment on v2 → "Implement" ("Accept edits") → the confirmation → "Implement with notes";
 *    the approved plan carries "Hinweise zur Umsetzung", the version reads "Freigegeben mit Hinweisen",
 *    the files exist (screenshot `03-umgesetzt`).
 * Deterministic UI states fail the test; what depends on the model (headings, the per-number reply,
 * following the notes) is only recorded (`plan-workflow-soft.json`) next to Claude's texts and the
 * plan versions (`plan-workflow-live.md`) in the test's output folder – evaluated in docs/wp/WP-140.md.
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { z } from 'zod';
import { ParallaxApp, chooseMenuItem, type SessionView } from '../support/app';
import { expect, test as base } from '../support/fixtures';
import { REPO_ROOT } from '../support/paths';
import { startE2eServer, type E2eServer } from '../support/server';
import { LIVE, assertBudget, liveCostUsd, startLiveServer, storedEntry } from './support/live';

/** A live turn (start, model, tools) – generous, plan mode plans on a larger model. */
const TURN_MS = 180_000;

/** Dry run against the FakeBackend (no `claude`, no cost) – see the header. */
const DRY = LIVE && process.env.PARALLAX_PLAN_DRY === '1';

/** What the steps look for in the plan (live: the planned files; dry: the fake plan's file). */
const TARGET = DRY
  ? { prompt: 'fake:plan-checkpoints', script: 'hello.txt', replaceWith: 'greeting.txt' }
  : {
      prompt:
        'Plane: Lege `hello.txt` mit einem Gruß an und ein Python-Skript `count.py`, das die Wörter in ' +
        '`hello.txt` zählt und ausgibt. Der Ordner enthält nur die CLAUDE.md. Erst planen, nichts ändern.',
      script: 'count.py',
      replaceWith: 'wordcount.py',
    };

const COMMENT_V1 = 'Der Gruß soll auf Englisch sein.';
const REPLACE_REASON = 'Sprechender Name.';
const HINT_V2 = 'Nutze pathlib (Path.read_text) statt open().';

interface PlanServer {
  server: E2eServer;
  live: boolean;
}

const test = base.extend<object, { plan: PlanServer }>({
  plan: [
    // eslint-disable-next-line no-empty-pattern -- Playwright requires the object pattern
    async ({}, use, workerInfo) => {
      const server = DRY ? await startE2eServer({ label: 'plandry' }) : (await startLiveServer()).server;
      try {
        await use({ server, live: !DRY });
      } finally {
        // Own file names: the other live specs write into the same folder.
        await mkdir(workerInfo.project.outputDir, { recursive: true });
        const cost = await liveCostUsd(server.home);
        await writeFile(
          path.join(workerInfo.project.outputDir, 'plan-live-cost.txt'),
          `estimated cost of this ${DRY ? 'DRY' : 'live'} run: ${cost.toFixed(4)} USD (turn_result.costUsdTotal)\n`,
        );
        await server.stop(async (lines) => {
          await writeFile(
            path.join(workerInfo.project.outputDir, 'plan-server-live.log'),
            `${lines.join('\n')}\n`,
          );
        });
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
});

test.skip(
  !DRY && !(LIVE && process.env.PARALLAX_LIVE_PLAN === '1'),
  'live check only with PARALLAX_LIVE=1 and PARALLAX_LIVE_PLAN=1 (real claude, plans on Sonnet) – dry run: PARALLAX_PLAN_DRY=1',
);
test.setTimeout(8 * TURN_MS);
test.use({ viewport: { width: 1600, height: 900 } });

// ---------------------------------------------------------------------------------------------
// Soft checks and artifacts

interface SoftCheck {
  check: string;
  ok: boolean | null;
  detail: string;
}

class SoftLog {
  readonly checks: SoftCheck[] = [];
  readonly notes: Record<string, string> = {};
  record(check: string, ok: boolean | null, detail = ''): void {
    this.checks.push({ check, ok, detail });
  }
  note(key: string, value: string): void {
    this.notes[key] = value;
  }
}

const transcriptLineSchema = z.object({
  item: z.looseObject({ id: z.string(), order: z.number(), kind: z.string() }),
});
type Item = z.infer<typeof transcriptLineSchema>['item'];

/** The persisted transcript items of the entry (folded by id, last line wins), by `order`. */
async function transcriptItems(home: string, entryId: string): Promise<Item[]> {
  const dir = path.join(home, 'entries', entryId);
  const byId = new Map<string, Item>();
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  for (const name of names.filter((n) => n.endsWith('.transcript.jsonl'))) {
    for (const line of (await readFile(path.join(dir, name), 'utf8')).split(/\r?\n/)) {
      if (line.trim() === '') continue;
      try {
        const parsed = transcriptLineSchema.safeParse(JSON.parse(line));
        if (parsed.success) byId.set(parsed.data.item.id, parsed.data.item);
      } catch {
        // A torn last line while the writer appends.
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.order - b.order);
}

const textSchema = z.object({ text: z.string() });
const resultSchema = z.object({
  content: z.array(z.looseObject({ type: z.string(), text: textSchema.optional() })),
});
const decisionRefSchema = z.looseObject({
  planVersion: z.number().nullable(),
  outcome: z.looseObject({ type: z.string() }).nullable(),
});

function itemText(item: Item): string {
  if (item.kind === 'assistant_text') return z.string().catch('').parse(item.text);
  if (item.kind === 'user_message') return textSchema.catch({ text: '' }).parse(item.text).text;
  return '';
}

function toolResultText(item: Item): string {
  const parsed = resultSchema.safeParse(item.result);
  if (!parsed.success) return '';
  return parsed.data.content.map((part) => part.text?.text ?? '').join('\n');
}

function planVersionOf(item: Item): number | null {
  const parsed = decisionRefSchema.safeParse(item.decision);
  return parsed.success ? parsed.data.planVersion : null;
}

async function planText(home: string, entryId: string, version: number): Promise<string | null> {
  try {
    return await readFile(path.join(home, 'entries', entryId, 'plans', `v${String(version)}.md`), 'utf8');
  } catch {
    return null;
  }
}

/** Markdown headings (`#` … `######`) of a plan. */
function headingsOf(plan: string): string[] {
  return plan
    .split(/\r?\n/)
    .map((line) => /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => `${m[1] ?? ''} ${m[2] ?? ''}`);
}

/**
 * A rough count of the template's checkpoints (top-level list items below the exact template
 * headings, "Keine." excluded) – only to compare with the UI in the soft log; Parallax' own rules
 * (`src/web/lib/plan-checkpoints.ts`) are wider.
 */
function templateCheckpoints(plan: string): { decisions: number; questions: number; risks: number } {
  const groups: Record<string, 'decisions' | 'questions' | 'risks'> = {
    'zu entscheiden': 'decisions',
    'offene fragen': 'questions',
    risiken: 'risks',
  };
  const counts = { decisions: 0, questions: 0, risks: 0 };
  let group: 'decisions' | 'questions' | 'risks' | null = null;
  let level = 0;
  for (const line of plan.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading !== null) {
      const depth = (heading[1] ?? '').length;
      const name = (heading[2] ?? '')
        .toLowerCase()
        .replace(/^[^\p{L}]+/u, '')
        .replace(/[:.]+$/, '')
        .trim();
      const match = groups[name];
      if (match !== undefined) {
        group = match;
        level = depth;
      } else if (group !== null && depth <= level) {
        group = null;
      }
      continue;
    }
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (group !== null && item !== null && !/^(keine|none)\b/i.test(item[1] ?? '')) counts[group] += 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------
// UI helpers (German labels)

async function shot(page: Page, file: string): Promise<void> {
  await page.screenshot({ path: file });
}

interface BlockInfo {
  index: number;
  text: string;
  heading: boolean;
}

async function blockInfos(blocks: Locator): Promise<BlockInfo[]> {
  return blocks.evaluateAll((elements) =>
    elements.map((element, index) => ({
      index,
      text: element.querySelector('[data-plan-text]')?.textContent ?? '',
      heading: element.querySelector('[data-plan-text] :is(h1,h2,h3,h4,h5,h6)') !== null,
    })),
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The first passage (headings last) whose text matches every pattern, or null. */
function pickBlock(infos: readonly BlockInfo[], ...patterns: RegExp[]): BlockInfo | null {
  const matching = infos.filter((info) => patterns.every((pattern) => pattern.test(info.text)));
  return matching.find((info) => !info.heading) ?? matching[0] ?? null;
}

/** Comments on a whole passage with + at its edge ("Kommentieren", WP-140 §4). */
async function commentOn(panel: Locator, block: Locator, text: string): Promise<void> {
  await block.hover();
  await block.getByRole('button', { name: 'Diese Stelle anmerken' }).click();
  await block.page().getByRole('menuitem', { name: 'Kommentieren' }).click();
  const editor = panel.getByRole('textbox', { name: 'Kommentar', exact: true });
  await editor.fill(text);
  await editor.press('Enter');
  await expect(block.locator('[data-slot="plan-annotation"]')).toContainText(text);
}

/** Marks `text` inside the passage like a user would and waits for the selection toolbar. */
async function selectText(panel: Locator, block: Locator, text: string): Promise<Locator> {
  await block.locator('[data-plan-text]').evaluate((root, wanted) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(wanted) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + wanted.length);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      root.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      return;
    }
    throw new Error(`text not found: ${wanted}`);
  }, text);
  const toolbar = panel.locator('[data-slot="plan-selection-toolbar"]');
  await expect(toolbar).toBeVisible();
  return toolbar;
}

/** "Ersetzen …" on a marked quote: replacement and reason. */
async function replaceIn(panel: Locator, block: Locator, quote: string, replacement: string): Promise<void> {
  const toolbar = await selectText(panel, block, quote);
  await toolbar.getByRole('button', { name: /^Ersetzen/ }).click();
  const field = panel.getByRole('textbox', { name: 'Ersetzen durch', exact: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(quote);
  await field.fill(replacement);
  const reason = panel.getByRole('textbox', { name: 'Grund', exact: true });
  await reason.fill(REPLACE_REASON);
  await reason.press('Enter');
  await expect(
    block.locator(
      '[data-slot="plan-annotation"][data-kind="replace"] [data-slot="plan-annotation-replacement"]',
    ),
  ).toContainText(replacement);
}

const idleOf = (session: SessionView) =>
  session.pane.locator('[data-slot="session-header"][data-status="idle"]');

/**
 * Waits for the open plan card of `version`. On the way: a question card gets its first option, a
 * permission card is denied (plan mode only reads), an idle session without a plan gets one nudge.
 */
async function waitForPlan(
  ctx: { plan: PlanServer; session: SessionView; soft: SoftLog },
  version: number,
): Promise<Locator> {
  const { session, soft } = ctx;
  let nudged = false;
  for (let step = 0; step < 10; step += 1) {
    await expect(session.card.or(idleOf(session)).first()).toBeVisible({ timeout: TURN_MS });
    if ((await session.card.count()) === 0) {
      if (nudged) throw new Error(`no plan v${String(version)}: the session went idle twice`);
      nudged = true;
      soft.record(
        `v${String(version)}: plan without a nudge`,
        false,
        'idle without ExitPlanMode – one nudge sent',
      );
      await sendPrompt(ctx, 'Schreibe jetzt den Plan und lege ihn mit ExitPlanMode zur Freigabe vor.');
      continue;
    }
    const kind = await session.card.getAttribute('data-decision-kind');
    const id = await session.card.getAttribute('data-decision-id');
    if (kind === 'plan') {
      await expect(session.card).toContainText(`Plan v${String(version)} bereit`, { timeout: TURN_MS });
      await expect(session.card).toHaveAttribute('data-armed', 'true');
      return session.card;
    }
    await expect(session.card).toHaveAttribute('data-armed', 'true');
    const title = ((await session.card.textContent()) ?? '').slice(0, 200);
    if (kind === 'question') {
      soft.record(`v${String(version)}: question while planning`, null, title);
      await session.card.getByRole('radio').first().click();
      await session.card.locator('[data-action="answer"]').click();
    } else {
      soft.record(`v${String(version)}: permission while planning (denied)`, null, title);
      await session.card.locator('[data-action="deny"]').click();
    }
    if (id !== null) await expect(session.bar.locator(`[data-decision-id="${id}"]`)).toHaveCount(0);
  }
  throw new Error(`no plan v${String(version)} after 10 cards`);
}

async function sendPrompt(ctx: { plan: PlanServer; session: SessionView }, text: string): Promise<void> {
  if (ctx.plan.live) await assertBudget(ctx.plan.server.home);
  await ctx.session.send(text);
  await expect(idleOf(ctx.session)).toHaveCount(0, { timeout: 30_000 });
}

/**
 * After the approval: edits run by themselves ("Accept edits"); a remaining permission card for an
 * edit is allowed once, anything else (a shell to try the script) denied – until the session is idle.
 */
async function finishImplementation(session: SessionView, soft: SoftLog): Promise<void> {
  for (let step = 0; step < 8; step += 1) {
    await expect(session.card.or(idleOf(session)).first()).toBeVisible({ timeout: TURN_MS });
    if ((await session.card.count()) === 0) return;
    await expect(session.card).toHaveAttribute('data-armed', 'true');
    const id = await session.card.getAttribute('data-decision-id');
    const kind = await session.card.getAttribute('data-decision-kind');
    const title = ((await session.card.textContent()) ?? '').slice(0, 200);
    if (kind === 'permission' && /\b(Write|Edit|MultiEdit) braucht deine Freigabe/.test(title)) {
      soft.record('implementation: edit asked despite "Accept edits" (allowed)', null, title);
      await session.card.locator('[data-action="allow-once"]').click();
    } else if (kind === 'question') {
      soft.record('implementation: question (first option)', null, title);
      await session.card.getByRole('radio').first().click();
      await session.card.locator('[data-action="answer"]').click();
    } else if (kind === 'permission') {
      soft.record('implementation: permission denied', null, title);
      await session.card.locator('[data-action="deny"]').click();
    } else {
      throw new Error(`unexpected ${String(kind)} card after the approval: ${title}`);
    }
    if (id !== null) await expect(session.bar.locator(`[data-decision-id="${id}"]`)).toHaveCount(0);
  }
  throw new Error('more than 8 cards after the approval');
}

/** The German block of the plan template (`docs/plan-vorlage.md`, first fenced block under "## Deutsch"). */
async function germanTemplate(): Promise<string> {
  const doc = await readFile(path.join(REPO_ROOT, 'docs', 'plan-vorlage.md'), 'utf8');
  const block = /## Deutsch\s+```markdown\r?\n([\s\S]*?)```/.exec(doc)?.[1];
  if (block === undefined) throw new Error('docs/plan-vorlage.md: German block not found');
  return block;
}

// ---------------------------------------------------------------------------------------------

test('plan workflow live: checkpoints, per-number reply, implement with notes', async ({
  page,
  plan,
}, info) => {
  const soft = new SoftLog();
  const { server } = plan;
  let session: SessionView | null = null;
  let cwd = '';
  const ui: Record<string, string> = {};
  try {
    const app = await new ParallaxApp(page, server).open('');
    // German UI (a server setting: every window of this server).
    const settings = await app.openSettings();
    await chooseMenuItem(settings.getByRole('menuitemradio', { name: 'Deutsch' }));
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');

    cwd = await server.makeProject('plan-workflow');
    await writeFile(path.join(cwd, 'CLAUDE.md'), `# Projekt\n\n${await germanTemplate()}`, 'utf8');
    session = await app.newSession(cwd);
    const ctx = { plan, session, soft };
    await session.composerRoot.getByRole('button', { name: /^(Permission mode|Berechtigungsmodus)/ }).click();
    await chooseMenuItem(page.getByRole('menuitemradio', { name: /^Plan/ }));
    await expect(
      session.composerRoot.getByRole('button', { name: 'Berechtigungsmodus: Plan' }),
    ).toBeVisible();

    // 1. Plan v1.
    await sendPrompt(ctx, TARGET.prompt);
    const v1Card = await waitForPlan(ctx, 1);
    if (plan.live) {
      // Guard before anything else: the subscription login (the model is recorded – plan mode
      // plans on a larger model than the session's Haiku, docs/sdk-findings.md point 6).
      const entryId = session.entryId;
      await expect
        .poll(async () => (await storedEntry(server.home, entryId))?.apiKeySource ?? null, {
          timeout: 15_000,
        })
        .not.toBeNull();
      const entry = await storedEntry(server.home, entryId);
      const source = entry?.apiKeySource ?? null;
      if (source !== 'none')
        throw new Error(`STOP: apiKeySource is "${String(source)}" – subscription login only`);
      const model = entry?.lastModel ?? 'unknown';
      soft.note('model after v1', model);
      if (/opus|fable/i.test(model)) throw new Error(`STOP: planning ran on ${model}`);
    }
    const v1Id = await v1Card.getAttribute('data-decision-id');
    await expect.poll(() => planText(server.home, session?.entryId ?? '', 1)).not.toBeNull();
    const v1 = (await planText(server.home, session.entryId, 1)) ?? '';

    // 2. §3 checkpoints: card summary, block in the plan tab.
    const expected = templateCheckpoints(v1);
    const expectedTotal = expected.decisions + expected.questions + expected.risks;
    const cardSummary = v1Card.locator('[data-slot="plan-checkpoint-summary"]');
    await v1Card.locator('[data-action="open-plan"]').click();
    const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
    const blocks = panel.locator('[data-plan-block]');
    await expect(blocks.first()).toBeVisible();
    const checkpoints = panel.locator('[data-slot="plan-checkpoints"]');
    if (expectedTotal > 0) {
      // Template headings with entries: Parallax must show them (deterministic for this text).
      await expect(cardSummary).toBeVisible();
      await expect(checkpoints).toBeVisible();
    }
    ui.cardSummaryV1 = (await cardSummary.count()) > 0 ? ((await cardSummary.textContent()) ?? '') : '(none)';
    ui.checkpointEntriesV1 =
      (await checkpoints.count()) > 0
        ? (
            await checkpoints
              .locator('[data-slot="plan-checkpoint"]')
              .evaluateAll((els) =>
                els.map((el) => `[${el.getAttribute('data-group') ?? ''}] ${el.textContent.trim()}`),
              )
          ).join('\n')
        : '(no block)';
    soft.record('§3 template headings in v1', expectedTotal > 0, headingsOf(v1).join(' | '));
    soft.record(
      '§3 card summary',
      ui.cardSummaryV1 !== '(none)',
      `${ui.cardSummaryV1} (expected ${JSON.stringify(expected)})`,
    );
    await shot(page, info.outputPath('01-pruefpunkte.png'));

    // 3. §1/§4: a comment and a replacement → "Weiter planen" → v2.
    let infos = await blockInfos(blocks);
    const greeting =
      pickBlock(infos, /hello\.txt/, /Gru(ß|ss)|Hallo|Inhalt|Text/i) ??
      pickBlock(infos, /hello\.txt/) ??
      infos[1] ??
      infos[0];
    if (greeting === undefined) throw new Error('plan v1 has no passages');
    await commentOn(panel, blocks.nth(greeting.index), COMMENT_V1);
    const scriptBlock =
      infos.find((i) => i.index !== greeting.index && !i.heading && i.text.includes(TARGET.script)) ??
      infos.find((i) => i.text.includes(TARGET.script)) ??
      null;
    if (scriptBlock === null) {
      soft.record(
        '§4 replace target in v1',
        false,
        `"${TARGET.script}" not in the plan – struck a passage instead`,
      );
      const fallback = infos.find((i) => !i.heading && i.index !== greeting.index) ?? infos[0];
      if (fallback === undefined) throw new Error('no passage to strike');
      await blocks.nth(fallback.index).hover();
      await blocks.nth(fallback.index).getByRole('button', { name: 'Diese Stelle anmerken' }).click();
      await page
        .getByRole('menuitem', { name: /streichen/ })
        .first()
        .click();
    } else {
      await replaceIn(panel, blocks.nth(scriptBlock.index), TARGET.script, TARGET.replaceWith);
    }
    await expect(panel.locator('[data-slot="plan-annotation-count"]')).toHaveText('2 Anmerkungen');
    // The exact feedback ("Rückmeldung ansehen") for the artifact.
    await panel.locator('[data-action="preview-feedback"]').click();
    const preview = page.locator('[data-slot="plan-feedback-preview-text"]');
    await expect(preview).toBeVisible();
    ui.feedbackV1 = (await preview.textContent()) ?? '';
    expect(ui.feedbackV1).toContain(COMMENT_V1);
    expect(ui.feedbackV1).toContain(
      'Setz direkt unter den Titel des überarbeiteten Plans einen kurzen Abschnitt',
    );
    await page.keyboard.press('Escape');
    await expect(preview).toHaveCount(0);

    if (plan.live) await assertBudget(server.home);
    await panel.locator('[data-action="revise-annotations"]').click();
    if (v1Id !== null) await expect(session.bar.locator(`[data-decision-id="${v1Id}"]`)).toHaveCount(0);
    const v2Card = await waitForPlan(ctx, 2);
    const v2Id = await v2Card.getAttribute('data-decision-id');
    await expect.poll(() => planText(server.home, session?.entryId ?? '', 2)).not.toBeNull();
    const v2 = (await planText(server.home, session.entryId, 2)) ?? '';

    // The tab follows v2: "+N −M zu v1" (when the text changed), the status of the old annotations.
    await expect(panel.locator('[data-slot="plan-status"]')).toHaveText('Offen');
    const tabStats = panel.locator('header [data-slot="plan-change-stats"]');
    if (v2.trim() !== v1.trim()) {
      await expect(v2Card.locator('[data-slot="plan-change-stats"]')).toContainText('zu v1');
      await expect(tabStats).toContainText('zu v1');
    }
    ui.statsV2 = (await tabStats.count()) > 0 ? ((await tabStats.textContent()) ?? '') : '(none)';
    ui.sizeV2 = (await panel.locator('[data-slot="plan-size"]').textContent()) ?? '';
    const previous = panel.locator('[data-slot="plan-previous-annotations"]');
    await expect(previous).toContainText('Deine 2 Anmerkungen zu v1');
    const rows = previous.locator('[data-slot="plan-previous-annotation"]');
    await expect(rows).toHaveCount(2);
    ui.carryV2 = (
      await rows.evaluateAll((els) =>
        els.map((el) => `${el.getAttribute('data-carry') ?? '?'}: ${el.textContent.trim().slice(0, 160)}`),
      )
    ).join('\n');
    ui.changeBarsV2 = (
      await blocks.evaluateAll((els) =>
        els.filter((el) => el.hasAttribute('data-change')).map((el) => el.getAttribute('data-change') ?? ''),
      )
    ).join(', ');
    ui.cardSummaryV2 =
      (await v2Card.locator('[data-slot="plan-checkpoint-summary"]').count()) > 0
        ? ((await v2Card.locator('[data-slot="plan-checkpoint-summary"]').textContent()) ?? '')
        : '(none)';
    soft.record('§2 old annotations not "unchanged"', !/^unchanged/m.test(ui.carryV2), ui.carryV2);
    soft.record(
      '§1 v2 uses the replacement',
      v2.includes(TARGET.replaceWith),
      `"${TARGET.replaceWith}" in v2`,
    );
    soft.record('§1 v2 greeting in English', /\b(Hello|Hi|Greetings|Good (morning|day))\b/.test(v2), '');
    soft.note('headings v2', headingsOf(v2).join(' | '));
    soft.record('§3 card summary v2', ui.cardSummaryV2 !== '(none)', ui.cardSummaryV2);
    await shot(page, info.outputPath('02-v2-aenderungen.png'));

    // 4. §1: a note on v2 → "Umsetzen" (Edits automatisch) → confirmation → "Umsetzen mit Hinweisen".
    infos = await blockInfos(blocks);
    const scriptName = new RegExp(`${escapeRegExp(TARGET.replaceWith)}|${escapeRegExp(TARGET.script)}`);
    const implBlock =
      pickBlock(infos, scriptName, /zähl|Wörter|lies|lesen|öffn|Inhalt/i) ??
      pickBlock(infos, scriptName) ??
      infos.find((i) => !i.heading) ??
      infos[0];
    if (implBlock === undefined) throw new Error('plan v2 has no passages');
    await commentOn(panel, blocks.nth(implBlock.index), HINT_V2);
    await v2Card.getByRole('button', { name: 'Wie soll Claude den Plan umsetzen?' }).click();
    await chooseMenuItem(page.getByRole('menuitemradio', { name: /^Edits automatisch/ }));
    const approve = v2Card.locator('[data-action="approve"]');
    await expect(approve).toHaveAttribute('data-mode', 'acceptEdits');
    if (plan.live) await assertBudget(server.home);
    await approve.click();
    const confirm = page.locator('[data-slot="plan-approve-confirm"]');
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText('1 Anmerkung ist noch nicht gesendet');
    await expect(confirm.locator('[data-action="confirm-revise"]')).toBeFocused();
    await confirm.locator('[data-action="confirm-approve-hints"]').click();
    if (v2Id !== null) await expect(session.bar.locator(`[data-decision-id="${v2Id}"]`)).toHaveCount(0);
    await finishImplementation(session, soft);
    await session.expectStatus('idle', TURN_MS);

    const approved = session.transcript.locator('[data-plan-state="plan_approved"]');
    await expect(approved).toHaveCount(1);
    // The plan tab shows the plan: the card in the transcript is folded (WP-167).
    await approved.getByRole('button', { name: 'Plan', exact: true }).click();
    await expect(approved).toContainText('Hinweise zur Umsetzung');
    await expect(approved).toContainText(HINT_V2);
    await expect(panel.locator('[data-slot="plan-status"]')).toContainText('Freigegeben mit Hinweisen');
    ui.statusAfter = (await panel.locator('[data-slot="plan-status"]').textContent()) ?? '';
    // The answered version keeps the note read-only.
    await expect(panel.locator('[data-slot="plan-annotation"]').filter({ hasText: HINT_V2 })).toHaveCount(1);
    await expect(panel.locator('[data-action="remove-annotation"]')).toHaveCount(0);
    await shot(page, info.outputPath('03-umgesetzt.png'));

    if (plan.live) {
      // The files of the plan exist (the content is the model's – soft).
      const files = await readdir(cwd);
      expect(files).toContain('hello.txt');
      const script = files.find((name) => name.endsWith('.py'));
      expect(script, `a Python script in ${files.join(', ')}`).toBeDefined();
      const code = script === undefined ? '' : await readFile(path.join(cwd, script), 'utf8');
      const hello = await readFile(path.join(cwd, 'hello.txt'), 'utf8');
      ui.files = files.join(', ');
      ui.helloTxt = hello;
      ui.script = `${script ?? ''}\n${code}`;
      soft.record('§1 script name from the replacement', script === TARGET.replaceWith, String(script));
      soft.record('§1 note followed: pathlib', /pathlib|\bPath\(/.test(code), '');
      soft.record('§1 note followed: no bare open()', !/(?<![.\w])open\(/.test(code), '');
      soft.record(
        '§1 greeting in English (file)',
        /\b(Hello|Hi|Greetings|Good (morning|day))\b/i.test(hello),
        hello.trim(),
      );
    }
  } finally {
    if (session !== null) {
      // Claude's texts, the plan versions and the tool results from the transcript log.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const entryId = session.entryId;
      const items = await transcriptItems(server.home, entryId);
      const planCalls = items.filter((item) => item.kind === 'tool_call' && item.toolName === 'ExitPlanMode');
      const callOf = (version: number) => planCalls.find((item) => planVersionOf(item) === version);
      const v1Call = callOf(1);
      const v2Call = callOf(2);
      const between =
        v1Call === undefined
          ? []
          : items.filter(
              (item) =>
                item.kind === 'assistant_text' &&
                item.order > v1Call.order &&
                (v2Call === undefined || item.order < v2Call.order),
            );
      const reply = between.map(itemText).join('\n\n');
      const v2Text = (await planText(server.home, entryId, 2)) ?? '';
      // The lines under the heading "Zu deinen Anmerkungen" up to the next heading.
      const v2Lines = v2Text.split('\n');
      const statusStart = v2Lines.findIndex((line) => /^#{1,6}\s*Zu deinen Anmerkungen/.test(line));
      const statusLines: string[] = [];
      for (const line of statusStart < 0 ? [] : v2Lines.slice(statusStart + 1)) {
        if (/^#{1,6}\s/.test(line)) break;
        statusLines.push(line);
      }
      const statusSection = statusLines.join('\n');
      soft.record(
        '§1 per-number status section at the top of v2',
        /\b1\b/.test(statusSection) && /\b2\b/.test(statusSection),
        statusSection.slice(0, 600),
      );
      // Asked for directly below the title: at most the title heading comes before it.
      const headingsBefore = v2Lines
        .slice(0, Math.max(statusStart, 0))
        .filter((line) => /^#{1,6}\s/.test(line));
      soft.record(
        '§1 status section directly below the title',
        statusStart >= 0 && headingsBefore.length <= 1,
      );
      // Earlier runs looked for the reply in Claude's text between v1 and v2 – kept as a note only.
      soft.note('text between v1 and v2', reply.slice(0, 600));
      const v2Result = v2Call === undefined ? '' : toolResultText(v2Call);
      soft.record(
        '§1 tool_result carries the notes',
        v2Result.includes('Hinweise zur Umsetzung') && v2Result.includes(HINT_V2),
        v2Result.slice(0, 200),
      );
      const models = [
        ...new Set(
          items.map((item) => z.string().nullable().catch(null).parse(item.model)).filter((m) => m !== null),
        ),
      ];
      soft.note('models', models.join(', '));
      const entry = await storedEntry(server.home, entryId);
      soft.note('cli version', entry?.cliVersion ?? 'unknown');
      soft.note('cost so far (USD)', (await liveCostUsd(server.home)).toFixed(4));
      const versions: string[] = [];
      for (let version = 1; version <= 4; version += 1) {
        const text = await planText(server.home, entryId, version);
        if (text !== null) versions.push(`## Plan v${String(version)}\n\n\`\`\`markdown\n${text}\n\`\`\`\n`);
      }
      const texts = items
        .filter((item) => item.kind === 'assistant_text' || item.kind === 'user_message')
        .map((item) => `### ${item.kind} #${String(item.order)}\n\n${itemText(item)}\n`);
      const results = planCalls.map(
        (item) =>
          `### ExitPlanMode v${String(planVersionOf(item))} → ${JSON.stringify(decisionRefSchema.safeParse(item.decision).data?.outcome ?? null)}\n\n\`\`\`text\n${toolResultText(item)}\n\`\`\`\n`,
      );
      const uiPart = Object.entries(ui).map(([key, value]) => `### ${key}\n\n\`\`\`text\n${value}\n\`\`\`\n`);
      await writeFile(
        info.outputPath('plan-workflow-live.md'),
        [
          `# WP-140 live check (${DRY ? 'DRY' : 'live'})`,
          '',
          '## Notes',
          '',
          ...Object.entries(soft.notes).map(([key, value]) => `- ${key}: ${value}`),
          '',
          '## UI',
          '',
          ...uiPart,
          ...versions,
          '## ExitPlanMode results',
          '',
          ...results,
          '## Transcript texts',
          '',
          ...texts,
        ].join('\n'),
        'utf8',
      );
      await writeFile(
        info.outputPath('plan-workflow-soft.json'),
        `${JSON.stringify({ notes: soft.notes, checks: soft.checks }, null, 2)}\n`,
        'utf8',
      );
    }
  }
});
