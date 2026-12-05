/**
 * WP-149: the settings page edits the profiles and updates of a computer controlled at the level
 * "Manage". Two servers of the built bundle on 127.0.0.1 (each with its own temp home): B shares,
 * A controls. On A the page switches to B: a new profile is saved on B (not on A); switching back
 * with an unsaved draft asks first; the updates section of B leaves out what only works on B itself.
 */
import { createServer } from 'node:net';
import type { ProfileSummary } from '@shared/model';
import { expect, keepServerLog, test } from './support/fixtures';
import { connectNodeClient, nodeCommand, startE2eServer, type E2eServer } from './support/server';

test.use({ ownServer: 'remote-profiles' });

const others: E2eServer[] = [];

test.afterEach(async () => {
  for (const server of others.splice(0)) await server.stop(keepServerLog(test.info()));
});

/** A free TCP port on 127.0.0.1 (closed again before the server takes it). */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen({ host: '127.0.0.1', port: 0 }, () => {
      const address = probe.address();
      probe.close(() => {
        if (address === null || typeof address === 'string') reject(new Error('no port'));
        else resolve(address.port);
      });
    });
  });
}

async function command(server: E2eServer, cmd: Record<string, unknown>): Promise<unknown> {
  const client = await connectNodeClient(server);
  try {
    return await nodeCommand(client, cmd);
  } finally {
    client.socket.terminate();
  }
}

/** The profiles a server has stored (its `host.state` of a fresh handshake). */
async function serverProfiles(server: E2eServer): Promise<readonly ProfileSummary[]> {
  const client = await connectNodeClient(server);
  try {
    const state = client.all('host.state').at(-1);
    if (state === undefined) throw new Error('no host.state in the handshake');
    return state.host.profiles;
  } finally {
    client.socket.terminate();
  }
}

test('profiles and updates of a computer at the level "Manage" (WP-149)', async ({ app, server, page }) => {
  test.setTimeout(240_000);
  const b = await startE2eServer({ label: 'share-profiles' });
  others.push(b);
  const port = await freePort();
  await command(b, { name: 'multiHost.configure', role: 'share', port, bindAddress: '127.0.0.1' });
  await command(server, { name: 'multiHost.configure', role: 'control' });
  const pair = (await command(b, { name: 'remoteAccess.pair', level: 'manage' })) as { code: string };
  const added = (await command(server, {
    name: 'hosts.add',
    address: '127.0.0.1',
    port,
    code: pair.code,
    displayName: 'Rechner P',
  })) as { hostId: string };

  // ---- the page shows the other computer: its profiles ----
  const settings = await app.openSettingsPage('profiles');
  const hostChoice = settings.locator('[data-action="settings-host"]');
  await expect(hostChoice).toBeVisible({ timeout: 60_000 });
  await hostChoice.click();
  await page.getByRole('option', { name: 'Rechner P' }).click();
  const profiles = settings.locator(`[data-slot="profiles-settings"][data-host="${added.hostId}"]`);
  await expect(profiles.locator('[data-profile-row="standard"]')).toBeVisible({ timeout: 30_000 });

  // ---- a new profile is saved on that computer, not on this one ----
  await profiles.locator('[data-action="profile-new"]').click();
  const editor = profiles.locator('[data-slot="profile-editor"]');
  await expect(editor).toHaveAttribute('data-profile-id', 'new');
  await editor.getByLabel('Name', { exact: true }).fill('Auf Rechner P');
  await editor.locator('[data-action="profile-save"]').click();
  await expect(editor).toHaveAttribute('data-profile-id', /^pf_/);
  const profileId = (await editor.getAttribute('data-profile-id')) ?? '';
  await expect(profiles.locator(`[data-profile-row="${profileId}"]`)).toContainText('Auf Rechner P');
  await expect
    .poll(async () => (await serverProfiles(b)).map((profile) => profile.name))
    .toContain('Auf Rechner P');
  expect((await serverProfiles(server)).map((profile) => profile.name)).not.toContain('Auf Rechner P');

  // ---- switching back with an unsaved draft asks first ----
  await profiles.locator('[data-action="profile-new"]').click();
  await expect(editor).toHaveAttribute('data-profile-id', 'new');
  await editor.getByLabel('Name', { exact: true }).fill('Noch nicht gespeichert');
  await hostChoice.click();
  await page.getByRole('option', { name: 'This computer' }).click();
  const confirm = settings.locator('[data-slot="settings-switch-confirm"]');
  await expect(confirm).toBeVisible();
  await expect(confirm.locator('[data-action="settings-keep-editing"]')).toBeFocused();
  await confirm.locator('[data-action="settings-discard-switch"]').click();
  const local = settings.locator('[data-slot="profiles-settings"][data-host="local"]');
  await expect(local.locator('[data-profile-row="standard"]')).toBeVisible();
  await expect(local.locator(`[data-profile-row="${profileId}"]`)).toHaveCount(0);

  // ---- the updates of the other computer: without what only works there ----
  await hostChoice.click();
  await page.getByRole('option', { name: 'Rechner P' }).click();
  await settings.locator('[role="tab"][data-section="updates"]').click();
  const updates = settings.locator(`[data-slot="updates-settings"][data-host="${added.hostId}"]`);
  await expect(updates).toBeVisible();
  await expect(updates.locator('[data-info="remote-only"]')).toContainText('Rechner P');
  await expect(updates.locator('[data-action="update-install-file"]')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await command(server, { name: 'hosts.remove', hostId: added.hostId });
});
