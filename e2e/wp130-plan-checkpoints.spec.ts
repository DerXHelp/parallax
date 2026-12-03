/**
 * WP-130 §3 in Chrome against the built server (FakeBackend `fake:plan-checkpoints`): a German plan
 * with the sections of the plan template. The card names "1 decision · 2 open questions · 1 risk";
 * the plan tab starts with the checkpoints block (collapsible), an answer typed there becomes the
 * comment "Answer: …" on the question and the summary counts it; an entry jumps to its passage.
 * The outline row jumps to a heading, a section folds at its heading (blocks hidden, a note in their
 * place) and unfolds; "Wide" shows the outline as a sidebar. "Keep planning" sends the answer with
 * the other annotations, v2 lists it under the annotations on v1.
 * Own server; 1600 px wide (the side panel next to the transcript).
 */
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'p130checkpoints', viewport: { width: 1600, height: 900 } });

test('plan checkpoints: summary, answer, jump, outline, fold, wide, keep planning', async ({
  app,
  server,
}) => {
  const session = await app.newSession(await server.makeProject('plan-checkpoints'));
  await session.send('fake:plan-checkpoints');
  const card = await session.armedCard('plan');
  await expect(card).toContainText('Plan v1 ready');
  await expect(card.locator('[data-slot="plan-checkpoint-summary"]')).toHaveText(
    '1 decision · 2 open questions · 1 risk',
  );

  await card.locator('[data-action="open-plan"]').click();
  const panel = session.sidePanel.locator('[data-slot="plan-panel"]');
  // H1, intro, five sections (Zu entscheiden 1, Offene Fragen 2, Schritte 2, Risiken 1, Prüfung 1).
  const blocks = panel.locator('[data-plan-block]');
  await expect(blocks).toHaveCount(14);

  // The checkpoints block: three groups, one entry per decision, question and risk.
  const checkpoints = panel.locator('[data-slot="plan-checkpoints"]');
  await expect(checkpoints).toBeVisible();
  await expect(checkpoints.locator('[data-slot="plan-checkpoints-summary"]')).toHaveText(
    '1 decision · 2 open questions · 1 risk',
  );
  const entries = checkpoints.locator('[data-slot="plan-checkpoint"]');
  await expect(entries).toHaveCount(4);
  await expect(entries.nth(0)).toContainText('Dateiname');
  await expect(entries.nth(1)).toContainText('Ich nehme an, dass die Datei im Projektordner liegen soll');
  await expect(entries.nth(3)).toContainText('Eine vorhandene hello.txt würde überschrieben.');

  // Collapsible (per window).
  const toggle = checkpoints.locator('[data-action="toggle-checkpoints"]');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(entries).toHaveCount(0);
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(entries).toHaveCount(4);

  // An answer to the first question: a comment "Answer: …" on its passage, the summary counts it.
  const field = checkpoints.getByRole('textbox', {
    name: 'Answer to: Ich nehme an, dass die Datei im Projektordner liegen soll – stimmt das?',
  });
  await field.fill('Ja, im Projektordner.');
  await field.press('Enter');
  await expect(blocks.nth(5).locator('[data-slot="plan-annotation"]')).toContainText(
    'Answer: Ja, im Projektordner.',
  );
  await expect(entries.nth(1)).toHaveAttribute('data-answered', 'true');
  await expect(entries.nth(1).locator('[data-slot="plan-checkpoint-answer"]')).toContainText(
    'Ja, im Projektordner.',
  );
  // Focus moves on to the next open question.
  await expect(
    checkpoints.getByRole('textbox', { name: 'Answer to: Soll die Datei mit einem Zeilenumbruch enden?' }),
  ).toBeFocused();
  await expect(checkpoints.locator('[data-slot="plan-checkpoints-summary"]')).toHaveText(
    '1 decision · 1 of 2 questions answered · 1 risk',
  );
  await expect(card.locator('[data-slot="plan-checkpoint-summary"]')).toHaveText(
    '1 decision · 1 of 2 questions answered · 1 risk',
  );
  await expect(panel.locator('[data-slot="plan-annotation-count"]')).toHaveText('1 annotation');

  // An entry jumps to its passage.
  await entries.nth(3).locator('[data-action="checkpoint-jump"]').click();
  await expect(blocks.nth(11)).toBeFocused();

  // The outline row: the sections below the title; a click jumps to the heading.
  const row = panel.locator('[data-slot="plan-outline"][data-variant="row"]');
  await expect(row).toBeVisible();
  const outlineEntries = row.locator('[data-action="outline-jump"]');
  await expect(outlineEntries).toHaveText([
    'Zu entscheiden',
    'Offene Fragen',
    'Schritte',
    'Risiken',
    'Prüfung',
  ]);
  await outlineEntries.nth(4).click();
  await expect(blocks.nth(12)).toBeFocused();

  // "Schritte" folds at its heading: its two steps are hidden, a note stands in their place.
  await blocks.nth(7).hover();
  await blocks.nth(7).getByRole('button', { name: 'Fold the section “Schritte”' }).click();
  await expect(blocks).toHaveCount(12);
  const folded = panel.locator('[data-slot="plan-folded"]');
  await expect(folded).toContainText('2 passages hidden');
  await expect(row.getByRole('button', { name: 'Schritte (folded)' })).toBeVisible();
  await folded.click();
  await expect(blocks).toHaveCount(14);
  await expect(folded).toHaveCount(0);

  // "Wide": the outline moves into a sidebar next to the plan.
  await session.sidePanel.locator('[data-action="side-panel-wide"]').click();
  const sidebar = panel.locator('[data-slot="plan-outline"][data-variant="sidebar"]');
  await expect(sidebar).toBeVisible();
  await expect(row).toBeHidden();
  await sidebar.getByRole('button', { name: 'Risiken' }).click();
  await expect(blocks.nth(10)).toBeFocused();

  // "Keep planning" sends the answer with the annotations; v2 lists it under v1.
  await panel.locator('[data-action="revise-annotations"]').click();
  await expect(session.card).toContainText('Plan v2 ready');
  const previous = panel.locator('[data-slot="plan-previous-annotations"]');
  await expect(previous).toContainText('Your annotation on v1');
  await expect(previous).toContainText('Answer: Ja, im Projektordner.');
  // v2 starts without answers.
  await expect(checkpoints.locator('[data-slot="plan-checkpoints-summary"]')).toHaveText(
    '1 decision · 2 open questions · 1 risk',
  );
});
