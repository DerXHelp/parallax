/**
 * WP-97 (ADR-238): "Open shell as window" against the server build with the FakeBackend – the "Open as
 * window" submenu of the header's chevron, the submenu of the "…" menu and Alt+K reach the server's
 * `session.openShell`, whose recording launcher only logs `session.openShell (fake): <exe> <args>`
 * (no window opens). Git Bash is left out: whether Git for Windows exists depends on the machine.
 * WP-153 (ADR-304): the header's icon shows and hides the terminal tab (the FakeBackend has a pseudo
 * console – its echo shell).
 */
import { logMessages } from './support/files';
import { expect, test } from './support/fixtures';

/**
 * The shells of this host (WP-109): Windows cmd (default) and PowerShell; Linux the login shell
 * (default) and bash – both bash in the test container – with the program the launcher logs.
 */
const SHELLS =
  process.platform === 'win32'
    ? {
        standard: { kind: 'cmd', logged: /\\System32\\cmd\.exe$/i },
        other: { kind: 'powershell', logged: /\\powershell\.exe -NoLogo$/i },
      }
    : {
        standard: { kind: 'login', logged: /\/(ba|z|fi)?sh(\s.*)?$/ },
        other: { kind: 'bash', logged: /\/bash(\s.*)?$/ },
      };

/** Log lines of the recording shell launcher. */
async function shellLines(server: Parameters<typeof logMessages>[0]): Promise<string[]> {
  return (await logMessages(server)).filter((line) => line.startsWith('session.openShell (fake): '));
}

test('header icon toggles the terminal tab; chevron, "…" submenu and Alt+K open shell windows (logged)', async ({
  app,
  server,
  page,
}) => {
  const project = await server.makeProject('wp97');
  const session = await app.newSession(project);
  const group = session.pane.locator('[data-slot="console-button"]');
  const panel = session.pane.locator('[data-slot="terminal-panel"]');

  // The icon: the terminal tab with the default shell (cmd, Linux the login shell), again: closed.
  const icon = group.locator(`[data-target="panel"][data-shell="${SHELLS.standard.kind}"]`);
  await icon.click();
  await expect(panel).toBeVisible();
  await expect(icon).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('[data-slot="terminal-tab"]')).toHaveCount(1);
  await icon.click();
  await expect(panel).toBeHidden();
  await expect(icon).toHaveAttribute('aria-pressed', 'false');
  expect(await shellLines(server)).toEqual([]);

  // The chevron: "Open as window" → PowerShell (Linux bash), by keyboard.
  await group.locator('[data-slot="console-button-menu"]').click();
  await page.getByRole('menu').locator('[data-choice="window"]').focus();
  await page.keyboard.press('ArrowRight');
  const windows = page.locator('[data-slot="dropdown-menu-sub-content"]');
  await windows.locator(`[data-choice="${SHELLS.other.kind}"]`).click();
  await expect.poll(async () => (await shellLines(server)).at(-1) ?? '').toMatch(SHELLS.other.logged);

  // The "…" menu: the submenu by keyboard.
  const menu = await session.headerMenu();
  await menu.locator('[data-action="openShell"]').focus();
  await page.keyboard.press('ArrowRight');
  const sub = page.locator('[data-slot="dropdown-menu-sub-content"]');
  await sub.locator(`[data-choice="${SHELLS.standard.kind}"]`).click();
  await expect.poll(async () => (await shellLines(server)).at(-1) ?? '').toMatch(SHELLS.standard.logged);
  await expect.poll(async () => (await shellLines(server)).length).toBe(2);

  // Alt+K in the composer: the default shell of the selected session.
  await session.composer.click();
  await page.keyboard.press('Alt+K');
  await expect.poll(async () => (await shellLines(server)).length).toBe(3);
});
