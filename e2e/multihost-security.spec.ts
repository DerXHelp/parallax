/**
 * The security of a pairing end to end (WP-125, docs/wp/WP-76.md §B.15): servers of the built bundle on
 * 127.0.0.1, each with a temp home of its own; A controls, B shares. A copy of A is a copy of its data
 * folder, started as another server – the keys open, because it is the same user of the same computer.
 * - a copy while A is connected: B deletes the pairing at once and ends its Claude work, A shows why;
 * - a copy while A was away: A finds the foreign process afterwards and reports it;
 * - A restarts: nothing of that;
 * - pairing anew on B: asked first, the old pairing ends at once, A pairs again in the same place;
 * - "Remove pairing" on B, with and without ending the running work;
 * - A removes B while B is off: B is told as soon as it is back;
 * - an expired pairing is refused, also right after a start.
 */
import { cp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import type { Locator } from '@playwright/test';
import type { HostState, SessionSummary } from '@shared/model';
import { expect, test } from './support/fixtures';
import { connectNodeClient, nodeCommand, startE2eServer, type E2eServer } from './support/server';

test.use({ ownServer: 'multihost-security' });

const running = new Set<E2eServer>();

test.afterEach(async () => {
  const servers = [...running];
  running.clear();
  const { status, expectedStatus } = test.info();
  let failure: unknown = null;
  // One after the other; every server is stopped and checked, also after a failure of another one.
  for (const server of servers) {
    try {
      await server.stop(async (lines) => {
        if (status === expectedStatus) return;
        await writeFile(test.info().outputPath(`${path.basename(server.root)}.log`), lines.join('\n'));
      });
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== null) throw failure as Error;
});

async function start(options: Parameters<typeof startE2eServer>[0]): Promise<E2eServer> {
  const server = await startE2eServer(options);
  running.add(server);
  return server;
}

/** Ends a server but keeps its folder (for a restart with `reuse`). */
async function halt(server: E2eServer): Promise<void> {
  await server.requestShutdown();
  await server.assertCleanExit();
  running.delete(server);
}

async function restart(server: E2eServer): Promise<E2eServer> {
  return start({ reuse: server });
}

/** A free TCP port on 127.0.0.1 (≥ 1024; closed again before the server takes it). */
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

async function stateOf(server: E2eServer): Promise<{ host: HostState; summaries: SessionSummary[] }> {
  const client = await connectNodeClient(server);
  try {
    const host = client.all('host.state').at(-1)?.host;
    const summaries = client.all('summaries.snapshot').at(-1)?.summaries;
    if (host === undefined || summaries === undefined) throw new Error('no state in the handshake');
    return { host, summaries };
  } finally {
    client.socket.terminate();
  }
}

interface Pair {
  a: E2eServer;
  b: E2eServer;
  port: number;
  /** The id of B on A. */
  hostId: string;
}

async function pairingCode(b: E2eServer, options: Record<string, unknown> = {}): Promise<string> {
  const result = (await command(b, { name: 'remoteAccess.pair', ...options })) as { code: string };
  return result.code;
}

/** A controls, B shares on 127.0.0.1, paired and connected. */
async function paired(label: string): Promise<Pair> {
  const a = await start({ label: `${label}-a` });
  const b = await start({ label: `${label}-b` });
  const port = await freePort();
  await command(b, { name: 'multiHost.configure', role: 'share', port, bindAddress: '127.0.0.1' });
  await command(a, { name: 'multiHost.configure', role: 'control' });
  const added = (await command(a, {
    name: 'hosts.add',
    address: '127.0.0.1',
    port,
    code: await pairingCode(b),
    displayName: 'Rechner B',
  })) as { hostId: string };
  const pair = { a, b, port, hostId: added.hostId };
  await expectStatus(pair.a, pair.hostId, 'connected');
  return pair;
}

async function hostOf(a: E2eServer, hostId: string): Promise<HostState['remoteHosts'][number] | undefined> {
  return (await stateOf(a)).host.remoteHosts.find((host) => host.hostId === hostId);
}

async function expectStatus(a: E2eServer, hostId: string, status: string): Promise<void> {
  await expect.poll(async () => (await hostOf(a, hostId))?.status, { timeout: 60_000 }).toBe(status);
}

async function peerOf(b: E2eServer) {
  return (await stateOf(b)).host.remoteAccess?.peer ?? null;
}

async function noticesOf(b: E2eServer) {
  const notices = (await stateOf(b)).host.remoteAccess?.notices ?? [];
  return notices.map((notice) => ({ kind: notice.kind, detail: notice.detail }));
}

/** The security part of B's connection log, newest first. */
async function securityEvents(b: E2eServer): Promise<{ kind: string; detail: string | null }[]> {
  const { events } = (await command(b, {
    name: 'remoteAccess.events',
    onlyRejected: false,
    onlySecurity: true,
  })) as { events: { kind: string; detail: string | null }[] };
  return events.map(({ kind, detail }) => ({ kind, detail }));
}

/** A session on B that works (it waits for an approval that never comes). */
async function workOn(b: E2eServer): Promise<string> {
  const cwd = await b.makeProject('arbeit');
  const { entryId } = (await command(b, { name: 'session.create', cwd, title: 'Arbeit' })) as {
    entryId: string;
  };
  await command(b, {
    name: 'session.sendPrompt',
    entryId,
    prompt: { text: 'fake:permission' },
  });
  await expectRunState(b, entryId, 'working');
  return entryId;
}

async function expectRunState(b: E2eServer, entryId: string, runState: string): Promise<void> {
  await expect
    .poll(
      async () =>
        (await stateOf(b)).summaries.find((summary) => summary.entryId === entryId)?.status.runState,
      { timeout: 60_000 },
    )
    .toBe(runState);
}

/** A's data folder as a thief would take it: everything but what belongs to the running process. */
async function startCopy(a: E2eServer, label: string): Promise<E2eServer> {
  const empty = await startE2eServer({ label });
  await empty.requestShutdown();
  await empty.assertCleanExit();
  await cp(a.home, empty.home, {
    recursive: true,
    force: true,
    filter: (source) => !['server.lock.json', 'logs', 'chrome'].includes(path.basename(source)),
  });
  return start({ reuse: empty });
}

function row(settings: Locator, hostId: string): Locator {
  return settings.locator(`[data-host-row="${hostId}"]`);
}

test('a copy of A connects while A is connected: B deletes the pairing, ends its work, A says why', async ({
  newWindow,
}) => {
  test.setTimeout(240_000);
  const { a, b, hostId } = await paired('kopie');
  const entryId = await workOn(b);
  const windowA = await newWindow({ server: a });
  const settingsA = await windowA.openSettingsPage('multiHost');
  await expect(row(settingsA, hostId)).toHaveAttribute('data-status', 'connected');

  const copy = await startCopy(a, 'kopie-c');
  await expect.poll(() => peerOf(b), { timeout: 60_000 }).toBeNull();
  expect(await noticesOf(b)).toEqual([{ kind: 'misuse', detail: 'two_instances' }]);
  expect((await securityEvents(b))[0]).toEqual({ kind: 'misuse', detail: 'two_instances' });
  await expectRunState(b, entryId, 'sleeping');

  // Both have lost it for good; A shows the reason until somebody confirms it.
  await expectStatus(a, hostId, 'revoked');
  await expectStatus(copy, hostId, 'revoked');
  await expect(row(settingsA, hostId)).toHaveAttribute('data-status', 'revoked');
  const notice = row(settingsA, hostId).locator('[data-slot="host-notice"]');
  await expect(notice).toHaveAttribute('data-notice', 'misuse');
  await expect(windowA.page.locator('[data-slot="multi-host-indicator"]')).toHaveAttribute(
    'data-tone',
    'warn',
  );
  await notice.locator('[data-action="host-notice-dismiss"]').click();
  await expect(notice).toHaveCount(0);

  // B shows it as well, confirmed at B only.
  const windowB = await newWindow({ server: b, context: 'new' });
  const settingsB = await windowB.openSettingsPage('multiHost');
  const noticeB = settingsB.locator('[data-slot="share-notices"] [data-notice="misuse"]');
  await expect(noticeB).toBeVisible();
  await expect(settingsB.locator('[data-slot="peer-none"]')).toBeVisible();
  await settingsB.locator('[data-slot="log-filter"] [role="radio"][value="security"]').click();
  await expect(settingsB.locator('[data-slot="connection-log"] tbody tr').first()).toBeVisible();
  await noticeB.locator('[data-action="notice-dismiss"]').click();
  await expect(noticeB).toHaveCount(0);

  // The session itself is still there and can be continued.
  await command(b, {
    name: 'session.sendPrompt',
    entryId,
    prompt: { text: 'wieder da' },
  });
  await expectRunState(b, entryId, 'idle');
});

test('a copy was connected while A was away: A finds it afterwards, ends the pairing and reports it', async () => {
  test.setTimeout(240_000);
  const { a, b, hostId } = await paired('spaeter');
  const entryId = await workOn(b);
  await halt(a);
  const copy = await startCopy(a, 'spaeter-c');
  await expectStatus(copy, hostId, 'connected');
  // One process after the other is what a restart of A looks like: nothing to see for B.
  expect(await peerOf(b)).not.toBeNull();
  await halt(copy);

  const again = await restart(a);
  await expectStatus(again, hostId, 'revoked');
  // The link ends the coupling at once; the notice follows once the report is written.
  await expect
    .poll(async () => (await hostOf(again, hostId))?.notice ?? null, { timeout: 30_000 })
    .toMatchObject({ kind: 'foreign_instance', address: '127.0.0.1' });
  await expect.poll(() => peerOf(b), { timeout: 60_000 }).toBeNull();
  expect(await noticesOf(b)).toEqual([{ kind: 'misuse', detail: 'reported' }]);
  await expectRunState(b, entryId, 'sleeping');
});

test('A and B restart: still paired, nothing noticed, the work of B untouched by A', async () => {
  test.setTimeout(240_000);
  const { a, b, hostId } = await paired('neustart');
  const entryId = await workOn(b);
  let server = a;
  for (let i = 0; i < 2; i += 1) {
    await halt(server);
    server = await restart(server);
    await expectStatus(server, hostId, 'connected');
  }
  await expectRunState(b, entryId, 'working');
  await halt(b);
  const bAgain = await restart(b);
  await expectStatus(server, hostId, 'connected');
  expect(await peerOf(bAgain)).toMatchObject({ connected: true, validity: 'valid' });
  expect(await noticesOf(bAgain)).toEqual([]);
  expect((await hostOf(server, hostId))?.notice).toBeNull();
  expect((await securityEvents(bAgain)).map((event) => event.kind)).toEqual(['pair_ok']);
});

test('pairing anew on B: asked first, ends the old pairing at once; A pairs again in the same place', async ({
  newWindow,
}) => {
  test.setTimeout(240_000);
  const { a, b, hostId } = await paired('neu');
  const windowB = await newWindow({ server: b });
  const settingsB = await windowB.openSettingsPage('multiHost');
  const replace = settingsB.locator('[data-slot="pairing-replace-confirm"]');
  await settingsB.locator('[data-action="pairing-start"]').click();
  await expect(replace).toBeVisible();
  await replace.locator('[data-action="pairing-keep"]').click();
  await expect(replace).toHaveCount(0);
  expect(await peerOf(b)).not.toBeNull();

  await settingsB.locator('[data-action="pairing-start"]').click();
  await replace.locator('[data-action="pairing-replace"]').click();
  const shown = settingsB.locator('[data-slot="pairing-code"]');
  await expect(shown).toBeVisible();
  const code = (await shown.innerText()).replace(/\s+/g, '');
  // The old pairing is gone with the first click, not with the new code.
  expect(await peerOf(b)).toBeNull();

  const windowA = await newWindow({ server: a, context: 'new' });
  const settingsA = await windowA.openSettingsPage('multiHost');
  // A was connected, so it was told; one that was away finds another key there (unit tests).
  await expect(row(settingsA, hostId)).toHaveAttribute('data-status', 'revoked', { timeout: 60_000 });
  await row(settingsA, hostId).locator('[data-action="host-pair-again"]').click();
  const form = windowA.page.locator('[data-slot="host-form"]');
  await form.locator('input[name="code"]').fill(code);
  await form.locator('[data-action="host-form-submit"]').click();
  await expect(form).toBeHidden({ timeout: 60_000 });
  await expect(row(settingsA, hostId)).toHaveAttribute('data-status', 'connected', { timeout: 60_000 });
  await expect(settingsB.locator('[data-slot="pairing-code"]')).toBeHidden({ timeout: 30_000 });
  // Equal kinds within a minute are one row.
  expect((await securityEvents(b)).map((event) => event.kind).sort()).toEqual(['pair_ok', 'unpaired']);
});

test('"Remove pairing" on B: the work goes on – unless ending it was chosen', async ({ newWindow }) => {
  test.setTimeout(240_000);
  const { a, b, port, hostId } = await paired('notaus');
  const entryId = await workOn(b);
  const windowB = await newWindow({ server: b });
  const settingsB = await windowB.openSettingsPage('multiHost');
  const confirm = settingsB.locator('[data-slot="peer-confirm"]');

  await settingsB.locator('[data-action="peer-unpair"]').click();
  await expect(confirm.locator('[data-slot="peer-stop-work"]')).not.toBeChecked();
  await confirm.locator('[data-action="peer-confirm"]').click();
  await expect(settingsB.locator('[data-slot="peer-none"]')).toBeVisible();
  await expectStatus(a, hostId, 'revoked');
  await expectRunState(b, entryId, 'working');

  await command(a, {
    name: 'hosts.add',
    address: '127.0.0.1',
    port,
    code: await pairingCode(b),
    displayName: 'Rechner B',
    replaceHostId: hostId,
  });
  await expectStatus(a, hostId, 'connected');
  await expectRunState(b, entryId, 'working');
  await settingsB.locator('[data-action="peer-unpair"]').click();
  await confirm.locator('[data-slot="peer-stop-work"]').click();
  await confirm.locator('[data-action="peer-confirm"]').click();
  await expect(settingsB.locator('[data-slot="peer-none"]')).toBeVisible();
  await expectRunState(b, entryId, 'sleeping');
  await expectStatus(a, hostId, 'revoked');
});

test('A removes B while B is off: B is told as soon as it is back', async ({ newWindow }) => {
  test.setTimeout(240_000);
  const { a, b, hostId } = await paired('nachholen');
  await halt(b);
  await expectStatus(a, hostId, 'unreachable');
  const windowA = await newWindow({ server: a });
  const settingsA = await windowA.openSettingsPage('multiHost');
  await row(settingsA, hostId).locator('[data-action="host-remove"]').click();
  await settingsA.locator('[data-slot="host-remove-confirm"] [data-action="host-remove-confirm"]').click();
  await expect(settingsA.locator(`[data-pending-removal="${hostId}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(row(settingsA, hostId)).toHaveCount(0);

  const back = await restart(b);
  // 5 s, then 30 s: at the latest the second repetition finds B again.
  await expect(settingsA.locator(`[data-pending-removal="${hostId}"]`)).toHaveCount(0, { timeout: 90_000 });
  expect(await peerOf(back)).toBeNull();
  expect(await noticesOf(back)).toEqual([{ kind: 'removed_remotely', detail: null }]);
});

test('an expired pairing is refused from the start on; B says so, new work is possible', async ({
  newWindow,
}) => {
  test.setTimeout(240_000);
  const { a, b, hostId } = await paired('ablauf');
  await halt(b);
  await expectStatus(a, hostId, 'unreachable');
  // 91 days later: the times of the pairing move back instead of the clock forward.
  const file = path.join(b.home, 'remote', 'peer.json');
  const stored = JSON.parse(await readFile(file, 'utf8')) as { peer: Record<string, unknown> };
  const before = new Date(Date.now() - 91 * 24 * 60 * 60 * 1000).toISOString();
  stored.peer.pairedAt = before;
  await writeFile(file, JSON.stringify(stored));

  const back = await restart(b);
  await expect
    .poll(
      async () => {
        const { events } = (await command(back, { name: 'remoteAccess.events', onlyRejected: true })) as {
          events: { kind: string }[];
        };
        return events.map((event) => event.kind);
      },
      { timeout: 60_000 },
    )
    .toEqual(['revoked_key']);
  expect((await hostOf(a, hostId))?.status).not.toBe('connected');
  // Refused at once; deleted only when it is still true 15 minutes later (unit tests, test clock).
  expect(await peerOf(back)).toMatchObject({ validity: 'expired', connected: false });
  const windowB = await newWindow({ server: back });
  const settingsB = await windowB.openSettingsPage('multiHost');
  await expect(settingsB.locator('[data-slot="peer-expires-hint"]')).toBeVisible();
  const entryId = await workOn(back);
  await expectRunState(back, entryId, 'working');
});
