/**
 * WP-131 verification (ADR-276): the findings of a code review (`fake:findings`, one ReportFindings
 * call) are a card of their own in the compact transcript – title with count and level, severity and
 * verdict badges, headline, statement and failure scenario; never folded into a step group. The file
 * chip opens the file in the viewer (relative to the project folder).
 */
import { FAKE_FINDINGS_ANSWER, FAKE_FINDINGS_TITLE } from '../src/server/backend/fake/phase3';
import { writeFiles } from './support/git';
import { expect, test } from './support/fixtures';

test.use({ ownServer: 'wp131', viewport: { width: 1600, height: 900 } });

test('ReportFindings: a visible card with the findings; the file chip opens the viewer', async ({
  app,
  server,
}) => {
  const project = await server.makeProject('findings');
  await writeFiles(project, { 'src/queue.ts': 'export const queue = [];\n', 'README.md': '# Sample\n' });
  const session = await app.newSession(project);
  await session.send('fake:findings');
  await expect(session.assistantText(FAKE_FINDINGS_ANSWER)).toBeVisible();
  await session.expectStatus('idle');

  const card = session.toolCall('ReportFindings');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Review: 2 findings');
  await expect(card.locator('[data-slot="card-meta"]')).toHaveText('effort high');
  const findings = card.locator('[data-slot="finding"]');
  await expect(findings).toHaveCount(2);
  await expect(findings.first()).toHaveAttribute('data-severity', 'important');
  await expect(findings.first().locator('[data-slot="finding-title"]')).toHaveText(FAKE_FINDINGS_TITLE);
  await expect(findings.first()).toContainText('Important');
  await expect(findings.first()).toContainText('Confirmed');
  await expect(findings.first().locator('[data-slot="finding-scenario"]')).toContainText(
    'second prompt is lost',
  );
  await expect(findings.nth(1)).toContainText('Nit');
  await expect(session.stepGroups()).toHaveCount(0);

  await session.openFile(session.fileLink(card, 'queue.ts'), 'queue.ts', 'text');
});
