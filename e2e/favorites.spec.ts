/**
 * WP-119 (ADR-258): favorite folders with the FakeBackend.
 * - "Remember as favorite…" in the menu of a session (name, symbol, color): the tile in the bar, the
 *   icon at the row, the group header (with the name) and the session header, saved in the settings;
 * - a click on the tile starts a session there at once, the message field has the focus; the next click
 *   shows the still unused session again; after a message it starts a new one;
 * - Alt+Shift+1 does the same (also from the message field), the collapsed sidebar and Ctrl+K as well;
 * - a project that starts in a worktree opens "New session" with the folder instead – also for a linked
 *   worktree that lies outside of it (git names the repository);
 * - a second window shows the same favorites at once; moving and removing (with "Undo") from the menu.
 * Own server (worker) for the file – its settings and its sidebar hold exactly what the test made.
 */
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { chooseMenuItem, type ParallaxApp, type SessionView } from './support/app';
import { expect, test } from './support/fixtures';
import { findGit, initRepo, testGit } from './support/git';
import { connectNodeClient, nodeCommand, serverSettings, type E2eServer } from './support/server';

test.use({ ownServer: 'favorites' });

async function command(server: E2eServer, cmd: Record<string, unknown>): Promise<unknown> {
  const client = await connectNodeClient(server);
  try {
    return await nodeCommand(client, cmd);
  } finally {
    client.socket.terminate();
  }
}

function tiles(page: Page): Locator {
  return page.locator('[data-slot="favorites-bar"]:visible [data-favorite]');
}

function icon(at: Locator): Locator {
  return at.locator('[data-slot="favorite-icon"]').first();
}

/** Waits for another selected session; its message field has the focus (like "New session"). */
async function startedSession(app: ParallaxApp, before: string | null): Promise<SessionView> {
  const key = await app.waitForSelection((selected) => selected !== null && selected !== before);
  const session = app.session(key);
  await expect(session.composer).toBeFocused();
  return session;
}

/** A tile's menu, once no other menu is left. */
async function tileMenu(page: Page, index: number): Promise<Locator> {
  const menu = page.locator('[role="menu"]');
  await expect(menu).toHaveCount(0);
  await tiles(page).nth(index).click({ button: 'right' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Remembers `folder` through the protocol (a second favorite without clicking through the dialog). */
async function addFavorite(server: E2eServer, folder: string, name: string): Promise<void> {
  const { favorites } = await serverSettings(server);
  await command(server, {
    name: 'settings.update',
    patch: {
      favorites: [...favorites, { path: folder, name, symbol: 'rocket', color: 'green' }],
    },
  });
}

test('remember a folder, start from its tile, the shortcut and Ctrl+K; icon and name everywhere', async ({
  app,
  server,
  page,
}) => {
  const shop = await server.makeProject('fav-shop');
  const first = await app.newSession(shop);
  await first.send('hello shop');
  await expect(first.assistantText('Echo: hello shop')).toBeVisible();
  await expect(page.locator('[data-slot="favorites-bar"]')).toHaveCount(0);

  // ---- remember the folder of the session ----
  await app.rowAction(first.key, 'favorite');
  const dialog = page.locator('[data-slot="favorite-dialog"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name="favorite-folder"]')).toHaveValue(shop);
  await expect(dialog.locator('input[name="favorite-name"]')).toBeFocused();
  await dialog.locator('input[name="favorite-name"]').fill('Shop');
  await dialog.locator('[data-slot="favorite-symbols"] [title="Shopping cart"]').click();
  await dialog.locator('[data-slot="favorite-colors"] [data-color="amber"]').click();
  await dialog.locator('[data-action="favorite-save"]').click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(async () => (await serverSettings(server)).favorites)
    .toEqual([
      { path: shop, name: 'Shop', symbol: 'shopping-cart', text: '', color: 'amber', profileId: null },
    ]);

  // ---- the icon where the folder shows up ----
  await expect(tiles(page)).toHaveCount(1);
  await expect(tiles(page).first()).toHaveAttribute('aria-label', 'New session in Shop');
  for (const place of [tiles(page).first(), app.row(first.key), first.header]) {
    await expect(icon(place)).toHaveAttribute('data-symbol', 'shopping-cart');
    await expect(icon(place)).toHaveAttribute('data-color', 'amber');
  }
  await expect(icon(tiles(page).first()).locator('svg.lucide-shopping-cart')).toBeVisible();
  await page.locator('[data-slot="sidebar-mode"]').click();
  await expect(app.sidebar()).toHaveAttribute('data-view', 'grouped');
  const group = app
    .sidebar()
    .getByRole('group')
    .filter({ has: app.row(first.key) });
  await expect(group.locator('[data-slot="group-favorite"]')).toHaveText('Shop');
  await expect(icon(group.locator('[data-group-toggle]'))).toHaveAttribute('data-symbol', 'shopping-cart');
  await page.locator('[data-slot="sidebar-mode"]').click();
  await expect(app.sidebar()).toHaveAttribute('data-view', 'flat');

  // ---- a click starts; the unused session is shown again; a used one is not ----
  await tiles(page).first().click();
  const second = await startedSession(app, first.key);
  await app.selectSession(first.key);
  await tiles(page).first().click();
  await app.waitForSelection((key) => key === second.key);
  await expect(second.composer).toBeFocused();
  expect(await app.rowKeys()).toHaveLength(2);
  await second.send('hello again');
  await expect(second.assistantText('Echo: hello again')).toBeVisible();

  // ---- the shortcut, from the message field ----
  await second.composer.click();
  await page.keyboard.press('Alt+Shift+Digit1');
  const third = await startedSession(app, second.key);
  expect(await app.rowKeys()).toHaveLength(3);
  expect(third.key).not.toBe(first.key);

  // ---- collapsed: the same tile (the third session is still unused) ----
  await app.selectSession(first.key);
  await page.locator('[data-action="collapse-sidebar"]').click();
  await expect(page.locator('[data-slot="favorites-bar"][data-variant="rail"]')).toBeVisible();
  await expect(page.locator(`[data-rail-session="${first.key}"]`)).toHaveAttribute('aria-label', /, Shop$/);
  await tiles(page).first().click();
  await app.waitForSelection((key) => key === third.key);
  await page.locator('[data-action="show-sessions"]').click();

  // ---- Ctrl+K ----
  await app.selectSession(first.key);
  await page.keyboard.press('Control+k');
  const switcher = page.getByRole('dialog', { name: 'Switch session' });
  await expect(switcher).toBeVisible();
  await expect(switcher.locator('[data-slot="switcher-start"]')).toHaveCount(0);
  await page.keyboard.type('shop');
  await expect(switcher.locator('[data-slot="switcher-favorite"]').first()).toHaveText('Shop');
  await switcher.locator('[data-slot="switcher-start"]').click();
  await expect(switcher).toHaveCount(0);
  await app.waitForSelection((key) => key === third.key);
  await expect(third.composer).toBeFocused();
});

test('a worktree project asks first; a second window shows the same favorites; move, remove, undo', async ({
  app,
  server,
  page,
  newWindow,
}) => {
  const gitPath = await findGit();
  test.skip(gitPath === null, 'no git on the PATH of this machine');
  if (gitPath === null) return;
  const before = (await serverSettings(server)).favorites.length;
  const lib = await server.makeProject('fav-lib');
  const git = await testGit(gitPath, server.root);
  await initRepo(git, lib, { 'README.md': '# Lib\n' });
  // A linked worktree beside the repository: the same project, though its folder lies elsewhere.
  const linked = path.join(path.dirname(lib), 'fav-lib-hotfix');
  await git.run(lib, ['worktree', 'add', '-q', '-b', 'hotfix', linked]);
  await addFavorite(server, lib, 'Lib');
  await addFavorite(server, linked, 'Hotfix');
  await expect(tiles(page)).toHaveCount(before + 2);
  const libTile = page.locator('[data-favorite][aria-label="New session in Lib"]');
  const linkedTile = page.locator('[data-favorite][aria-label="New session in Hotfix"]');

  // ---- starts in a worktree: "New session" with the folder, nothing created ----
  const sessions = (await app.rowKeys()).length;
  const { projects } = await serverSettings(server);
  await command(server, {
    name: 'settings.update',
    patch: { projects: { ...projects, [lib]: { worktreeDefault: true } } },
  });
  await expect
    .poll(async () => (await serverSettings(server)).projects[lib]?.worktreeDefault ?? false)
    .toBe(true);
  const form = page.locator('[data-slot="new-session-dialog"]');
  for (const [tile, folder, name] of [
    [libTile, lib, 'Lib'],
    [linkedTile, linked, 'Hotfix'],
  ] as const) {
    await tile.click();
    await expect(form).toBeVisible();
    await expect(form.locator('input[name="cwd"]')).toHaveValue(folder);
    await expect(form.locator('[data-favorite-choice][aria-pressed="true"]')).toHaveText(name);
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
  }
  expect(await app.rowKeys()).toHaveLength(sessions);
  await command(server, { name: 'settings.update', patch: { projects } });

  // ---- another window: the same favorites, changes arrive there ----
  await addFavorite(server, await server.makeProject('fav-docs'), 'Docs');
  const other = await newWindow({ context: 'new' });
  await expect(tiles(other.page)).toHaveCount(before + 3);
  const labels = () =>
    tiles(other.page).evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));
  expect((await labels()).slice(-2)).toEqual(['New session in Hotfix', 'New session in Docs']);
  await chooseMenuItem((await tileMenu(page, before + 2)).locator('[data-action="favorite-earlier"]'));
  await expect
    .poll(async () => (await labels()).slice(-2))
    .toEqual(['New session in Docs', 'New session in Hotfix']);
  await chooseMenuItem((await tileMenu(page, before + 1)).locator('[data-action="favorite-remove"]'));
  await expect(tiles(other.page)).toHaveCount(before + 2);
  await app.notices().getByRole('button', { name: 'Undo' }).click();
  await expect
    .poll(async () => (await labels()).slice(-2))
    .toEqual(['New session in Docs', 'New session in Hotfix']);
});
