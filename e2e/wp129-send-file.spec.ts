/**
 * WP-129 verification (ADR-271, ADR-272): a file Claude sends with SendUserFile (`fake:send-file`, an
 * HTML page under the fake root – outside the project, like a scratch file of the CLI)
 * 1. is a card of its own in the compact transcript (visible without opening any step group), with
 *    caption and a chip;
 * 2. opens from the chip in the viewer – allowed only through the session index (`sent`);
 * 3. shows as the page: GET /api/file with `view=html` answers `text/html` with `FILE_HTML_CSP` and
 *    `X-Frame-Options: SAMEORIGIN`; the frame is sandboxed, has an opaque origin, and the page's own
 *    script runs (it writes a text); when the page navigates its frame away, the frame goes and
 *    "Reload page" brings it back; "Source" shows the code.
 * The file runs on a server of its own; 1600 px wide, so the side panel lies next to the transcript.
 */
import { API_PATHS, FILE_HTML_CSP } from '@shared/http';
import {
  FAKE_SEND_FILE_ANSWER,
  FAKE_SEND_FILE_CAPTION,
  FAKE_SEND_FILE_SCRIPT_TEXT,
} from '../src/server/backend/fake/phase3';
import { cspDirectives, expect, test } from './support/fixtures';

test.use({ ownServer: 'wp129', viewport: { width: 1600, height: 900 } });

test('SendUserFile: a visible card; its chip opens the HTML page in a sandboxed frame whose own script runs', async ({
  app,
  server,
  page,
}) => {
  const project = await server.makeProject('send-file');
  const session = await app.newSession(project);
  await session.send('fake:send-file');
  await expect(session.assistantText(FAKE_SEND_FILE_ANSWER)).toBeVisible();
  await session.expectStatus('idle');

  // 1. A card of its own, never folded into a step group.
  const card = session.toolCall('SendUserFile');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-delivery', 'sent');
  await expect(card).toContainText('File sent to you');
  await expect(card).toContainText(FAKE_SEND_FILE_CAPTION);
  await expect(session.stepGroups()).toHaveCount(0);

  // 2. + 3. The chip opens the page (the file lies outside the project: the session index allows it).
  const pageResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === API_PATHS.file && url.searchParams.get('view') === 'html';
  });
  const viewer = await session.openFile(session.fileLink(card, 'report.html'), 'report.html', 'text');
  const frame = viewer.locator('[data-slot="html-view"] iframe');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  const response = await pageResponse;
  expect(response.status()).toBe(200);
  const headers = await response.allHeaders();
  expect(headers['content-type']).toBe('text/html; charset=utf-8');
  // Compared without the sources security software on the machine may add to an HTML answer.
  expect(cspDirectives(headers['content-security-policy'] ?? '')).toEqual(cspDirectives(FILE_HTML_CSP));
  expect(headers['x-frame-options']).toBe('SAMEORIGIN');
  expect(headers['content-disposition'] ?? '').not.toMatch(/attachment/i);

  // The page's own script ran – in an opaque origin (no access to the app, its cookie or storage).
  const content = page.frameLocator(`[data-side-panel="${session.key}"] [data-slot="html-view"] iframe`);
  await expect(content.locator('#drawn')).toHaveText(FAKE_SEND_FILE_SCRIPT_TEXT);
  await expect(content.locator('.bar')).toHaveCount(3);
  const pageFrame = page.frames().find((candidate) => candidate.url().includes('view=html'));
  expect(pageFrame, 'the page frame').toBeDefined();
  expect(await pageFrame?.evaluate(() => window.origin)).toBe('null');
  // A sandboxed document without `allow-same-origin` may not even read the cookie (it throws).
  const cookie = await pageFrame?.evaluate(() => {
    try {
      return document.cookie;
    } catch {
      return 'blocked';
    }
  });
  expect(cookie).not.toContain('parallax_');

  // The page navigates its frame away (a link, a redirect): the frame goes, a notice offers to reload.
  await pageFrame?.evaluate(() => {
    setTimeout(() => {
      window.location.href = '/elsewhere';
    }, 0);
  });
  await expect(viewer.locator('[data-slot="html-left"]')).toBeVisible();
  await expect(frame).toHaveCount(0);
  await viewer.getByRole('button', { name: 'Reload page' }).click();
  await expect(content.locator('#drawn')).toHaveText(FAKE_SEND_FILE_SCRIPT_TEXT);
  await expect(viewer.locator('[data-slot="html-left"]')).toHaveCount(0);

  // "Source" shows the code instead of the page.
  await viewer.getByRole('radio', { name: 'Source' }).click();
  await expect(viewer.locator('[data-slot="code-view"]')).toContainText('<h1>Fake report</h1>');
  await expect(viewer.locator('[data-slot="html-view"]')).toHaveCount(0);
});
