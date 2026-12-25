/**
 * WP-159 (ADR-311/312): "questions in text" against the server build with the FakeBackend.
 * `fake:rueckfragen` ends a turn with questions in Claude's text (an interim question repeated in the
 * answer, a paragraph, a list, the section "Offen für dich" without "?", plus a quoted question, a `>`
 * quote and a code block that do not count – server/backend/fake/textQuestions.ts):
 * - the session shows "Questions in text" (status, sidebar line with the count and the first question),
 * - the card sits at the composer (never in the decision bar) with the Parallax badge, one entry per
 *   question; the transcript marks them, a number button focuses the answer field;
 * - the answers go out as ONE ordinary message (free text as "Also"), then the card is gone;
 * - open questions never hold a message back, Enter goes through the card and sends (WP-166);
 * - the send guard asks only when written answers would be lost: a command never goes into the
 *   answers ("Send answers first" sends them, then the command).
 * The FakeBackend echoes every prompt ("Echo: …"); an echo of "Not answered yet:" would be detected
 * again, so the tests that expect the card to leave send fully answered blocks or no block.
 */
import type { Locator } from '@playwright/test';
import type { ParallaxApp, SessionView } from './support/app';
import { expect, test } from './support/fixtures';
import type { E2eServer } from './support/server';

const REPEATED = 'Soll ich zuerst die Konfiguration prüfen?';

interface QuestionsSession {
  session: SessionView;
  card: Locator;
  entries: Locator;
}

/** A new session after `fake:rueckfragen`: five questions in text, the card open. */
async function sessionWithQuestions(
  app: ParallaxApp,
  server: E2eServer,
  name: string,
): Promise<QuestionsSession> {
  const session = await app.newSession(await server.makeProject(name));
  await session.send('fake:rueckfragen');
  await expect(session.assistantText('Offen für dich')).toBeVisible();
  await session.expectStatus('needs-text-reply');
  const card = session.composerRoot.locator('[data-slot="text-questions-card"]');
  await expect(card).toBeVisible();
  const entries = card.locator('[data-slot="text-question"]');
  await expect(entries).toHaveCount(5);
  return { session, card, entries };
}

/** Opens the line of an entry (the open one stays) and returns its answer field. */
async function openEntry(entry: Locator): Promise<Locator> {
  const field = entry.locator('[data-slot="text-question-answer"]');
  if (!(await field.isVisible())) await entry.locator('[data-action="text-question-open"]').click();
  await expect(field).toBeFocused();
  return field;
}

/** Hides the questions containing `texts` with ✕ "No question". */
async function dismiss(entries: Locator, texts: readonly string[]): Promise<void> {
  for (const text of texts) {
    await entries.filter({ hasText: text }).locator('[data-action="text-question-dismiss"]').click();
    await expect(entries.filter({ hasText: text })).toHaveCount(0);
  }
}

test('questions in text: status, sidebar line, card with the Parallax badge, marks; the answers go out as one message', async ({
  app,
  server,
}) => {
  const { session, card, entries } = await sessionWithQuestions(app, server, 'wp159-questions');

  // The sidebar line: count and first question (its own color, not the warning tone of decisions).
  await expect(app.row(session.key)).toContainText(`5 questions in text: ${REPEATED}`);

  // A Parallax add-on, not Claude's question: badge, never in the decision bar.
  await expect(card.locator('[data-slot="parallax-badge"]')).toHaveText('Parallax');
  await expect(session.bar.locator('[data-slot="text-questions-card"]')).toHaveCount(0);
  await expect(entries.nth(0)).toContainText(REPEATED);
  await expect(entries.nth(3)).toContainText('Den Namen der neuen Option festlegen');
  // One line per question, only the first one is open.
  await expect(card.locator('[data-slot="text-question-answer"]')).toHaveCount(1);
  // Not counted: the quoted question, the `>` quote, the code block.
  await expect(card).not.toContainText('Wirklich senden?');
  await expect(card).not.toContainText('Soll das zitiert bleiben?');
  await expect(card).not.toContainText('Weiter?');

  // Marks in the answer: five (the repeated question is marked here and in the interim text); the
  // number button has no text of its own (the digit comes from CSS) and focuses the answer field.
  const answer = session.assistantText('Offen für dich');
  await expect(answer.locator('mark[data-text-question-id]')).toHaveCount(5);
  const second = answer.locator('button[data-number="2"]');
  await expect(second).toHaveText('');
  await expect(answer).not.toContainText('Einträgen umgehen?2');
  await second.click();
  const secondField = entries.nth(1).locator('[data-slot="text-question-answer"]');
  await expect(secondField).toBeFocused();
  await secondField.fill('Markieren, nicht löschen.');

  // Answer, quick answers, ✕ "No question".
  await (await openEntry(entries.nth(0))).fill('Ja, zuerst die Konfiguration.');
  await openEntry(entries.nth(2));
  await entries.nth(2).locator('[data-action="text-question-quick"]', { hasText: 'Yes' }).click();
  // On to the next open question by itself.
  await expect(entries.nth(3).locator('[data-slot="text-question-answer"]')).toBeFocused();
  await expect(entries.nth(3)).toContainText('under “Offen für dich”');
  await dismiss(entries, ['Den Namen der neuen Option festlegen']);
  await entries.nth(3).locator('[data-action="text-question-quick"]', { hasText: 'Your call' }).click();
  await expect(card.locator('[data-slot="text-questions-progress"]')).toHaveText('4 of 4 answered');

  // Free text in the field goes along as "Also"; one ordinary message.
  await session.composer.fill('Danke.');
  const before = await session.userMessages().count();
  await session.composer.press('Enter');
  await expect(session.userMessages()).toHaveCount(before + 1);
  const message = session.userMessages().last();
  // Waiting in the queue the message shows in full; as a transcript item its 16 lines start collapsed
  // (more than 14, V4-07) – wait for that and open it, otherwise the checks race the switch.
  await expect(message).not.toHaveAttribute('data-queued', 'true');
  const fold = message.locator('[data-slot="user-text"]');
  await expect(fold).toHaveAttribute('data-state', 'collapsed');
  await fold.getByRole('button', { name: /^Show all \d+ lines$/ }).click();
  await expect(fold).toHaveAttribute('data-state', 'expanded');
  await expect(message).toContainText('Answers to your questions:');
  await expect(message).toContainText(REPEATED);
  await expect(message).toContainText('Markieren, nicht löschen.');
  await expect(message).toContainText('Also:');
  await expect(message).toContainText('Danke.');
  await expect(message).not.toContainText('Den Namen der neuen Option festlegen');
  await expect(message).not.toContainText('Not answered yet:');

  // A new window: the card and the state are gone.
  // (The echo may be below the visible part of the list – the sidebar line shows it.)
  await expect(app.row(session.key)).toContainText('Echo: Answers to your questions:');
  await expect(card).toHaveCount(0);
  await session.expectStatus('idle');
  await expect(session.composer).toHaveValue('');
  await expect(app.row(session.key)).not.toContainText('questions in text');
});

test('open questions hold nothing back: another message goes out with Enter, without a question', async ({
  app,
  server,
}) => {
  const { session, card } = await sessionWithQuestions(app, server, 'wp159-guard');

  await session.send('Mach einfach weiter.');
  await expect(session.userMessages()).toHaveCount(2);
  await expect(app.page.locator('[data-slot="text-questions-guard"]')).toHaveCount(0);
  await expect(session.userMessages().last()).toHaveText(/Mach einfach weiter\./);
  await expect(session.userMessages().last()).not.toContainText('Answers to your questions:');
  // The own message opened a new window.
  await expect(session.assistantText('Echo: Mach einfach weiter.')).toBeVisible();
  await expect(card).toHaveCount(0);
  await session.expectStatus('idle');
});

test('keyboard only: ↑ goes into the card, Enter from question to question, the last Enter sends', async ({
  app,
  server,
}) => {
  const { session, card, entries } = await sessionWithQuestions(app, server, 'wp159-keyboard');
  const before = await session.userMessages().count();

  await session.composer.click();
  await session.composer.press('ArrowUp');
  for (let index = 0; index < 5; index += 1) {
    await expect(entries.nth(index).locator('[data-slot="text-question-answer"]')).toBeFocused();
    await app.page.keyboard.type(`Antwort ${String(index + 1)}.`);
    await app.page.keyboard.press('Enter');
  }
  await expect(session.userMessages()).toHaveCount(before + 1);
  await expect(session.composer).toBeFocused();
  await expect(app.row(session.key)).toContainText('Echo: Answers to your questions:');
  await expect(card).toHaveCount(0);
  await session.expectStatus('idle');
});

test('send guard: a command in the field never goes into the answers – "Send answers first" sends them, then the command', async ({
  app,
  server,
}) => {
  const { session, card, entries } = await sessionWithQuestions(app, server, 'wp159-command');
  const guard = app.page.locator('[data-slot="text-questions-guard"]');

  await entries.nth(0).locator('[data-slot="text-question-answer"]').fill('Ja.');
  await dismiss(entries, [
    'Wie soll ich mit veralteten Einträgen umgehen?',
    'Soll ich die Tests gleich mit anpassen?',
    'Den Namen der neuen Option festlegen',
    'Ob die Änderung in die nächste Version soll',
  ]);
  await expect(entries).toHaveCount(1);

  // Escape closes the command picker (the first Enter would take its suggestion).
  await session.composer.fill('/compact');
  await session.composer.press('Escape');
  await session.composer.press('Enter');
  await expect(guard).toHaveAttribute('data-variant', 'command');
  await guard.getByRole('button', { name: 'Send answers first' }).click();

  // First the answers as their own message, then the command (queued behind it).
  const block = session.userMessages().filter({ hasText: 'Answers to your questions:' });
  await expect(block).toHaveCount(1);
  await expect(block).not.toContainText('/compact');
  await expect(app.row(session.key)).toContainText('Compacted.');
  await expect(card).toHaveCount(0);
  await expect(session.composer).toHaveValue('');
});
