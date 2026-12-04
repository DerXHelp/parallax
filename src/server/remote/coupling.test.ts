/**
 * WP-121 (docs/wp/WP-76.md §B.15.0–B.15.3, §B.15.7): lifetime, pairing windows, revoking at once, the
 * files and the notices of the sharing side. First what must never delete the coupling.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { connect as connectTcp, type Socket } from 'node:net';
import path from 'node:path';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { LIMITS } from '@shared/common';
import { REMOTE_PATHS } from '@shared/http';
import type { RemoteEvent, RemotePeerFile, RemoteSecurityFile } from '@shared/model';
import { parsePairingCode } from '@shared/pairing';
import { WS_CLOSE } from '@shared/protocol';
import { nodeFsOps, type FsOps } from '../lib/fs';
import { generateIdentity } from '../secure/identity';
import { createIdentityStore } from '../secure/identityStore';
import { createMemoryKeyStore, type MemoryKeyStore } from '../secure/memoryKeyStore';
import { REMOTE_WS_CLIENT_OPTIONS, type PinnedAgent } from '../secure/pinnedAgent';
import { TEST_HOST, identityCredentials } from '../secure/testKit';
import { TLS_PROFILE } from '../secure/tlsProfile';
import { CommandError, type CommandContext } from '../sync/ports';
import { REMOTE_DIR } from './eventLog';
import { PEER_FILE, createPeerStore } from './peerStore';
import { SECURITY_FILE } from './securityStore';
import { EXPIRY_CONFIRM_MS, STANDING_CONTACT_MS } from './service';
import {
  OPEN_LIMITS,
  SHARE_CONFIG,
  agentHeaders,
  agentRequest,
  pairBody,
  pairingSocket,
  rawRequest,
  startHarness,
  type Harness,
} from './testKit';

const DAY_MS = 24 * 60 * 60_000;
const harnesses: Harness[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const harness of harnesses.splice(0)) await harness.close();
});

async function harness(options: Parameters<typeof startHarness>[0] = {}): Promise<Harness> {
  const started = await startHarness(options);
  harnesses.push(started);
  return started;
}

/** A harness with a wall clock and a monotonic clock under control. */
async function timed(options: Parameters<typeof startHarness>[0] = {}) {
  const clock = { now: new Date('2026-12-01T10:00:00.000Z'), mono: 0 };
  const stopWork = vi.fn();
  const h = await harness({
    now: () => clock.now,
    monotonic: () => clock.mono,
    tickMs: 10,
    stopWork,
    ...options,
  });
  return {
    h,
    stopWork,
    clock,
    /** Both clocks move on (real time passing). */
    pass: (ms: number): void => {
      clock.now = new Date(clock.now.getTime() + ms);
      clock.mono += ms;
    },
    /** Only the wall clock moves (somebody sets it). */
    set: (ms: number): void => {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
}

const ticks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 60));

async function events(
  h: Harness,
  options: { onlyRejected?: boolean; onlySecurity?: boolean } = {},
): Promise<RemoteEvent[]> {
  const result = (await h.command({
    name: 'remoteAccess.events',
    onlyRejected: options.onlyRejected ?? false,
    ...(options.onlySecurity === undefined ? {} : { onlySecurity: options.onlySecurity }),
  })) as { events: RemoteEvent[] };
  return result.events;
}

const kinds = async (h: Harness, options?: Parameters<typeof events>[1]): Promise<string[]> =>
  (await events(h, options)).map((event) => event.kind);

async function status(agent: PinnedAgent, h: Harness): Promise<number | 'cut'> {
  return agentRequest(agent, h.port(), REMOTE_PATHS.health).then(
    (answer) => answer.status,
    () => 'cut',
  );
}

async function commandError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CommandError) return error.error;
    throw error;
  }
  return 'ok';
}

function openWs(h: Harness, agent: PinnedAgent): Promise<WebSocket> {
  const ws = new WebSocket(`wss://${TEST_HOST}:${String(h.port())}${REMOTE_PATHS.ws}`, {
    agent,
    ...REMOTE_WS_CLIENT_OPTIONS,
    headers: agentHeaders(agent),
  });
  ws.on('error', () => undefined);
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      resolve(ws);
    });
    ws.once('close', () => {
      reject(new Error('refused'));
    });
  });
}

function closeOf(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code: number, reason: Buffer) => {
      resolve({ code, reason: reason.toString('utf8') });
    });
  });
}

const file = (h: Harness, name: string): string => path.join(h.home, REMOTE_DIR, name);
const readPeer = async (h: Harness): Promise<RemotePeerFile> =>
  JSON.parse(await readFile(file(h, PEER_FILE), 'utf8')) as RemotePeerFile;
const readSecurity = async (h: Harness): Promise<RemoteSecurityFile> =>
  JSON.parse(await readFile(file(h, SECURITY_FILE), 'utf8')) as RemoteSecurityFile;

describe('lifetime (§B.15.1): what never deletes', () => {
  it('a clock that jumps ahead and back within 15 minutes', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    t.set(LIMITS.couplingMaxDays * DAY_MS + 1);
    await ticks();
    expect(t.h.service.state()?.peer).toMatchObject({ validity: 'expired' });
    expect(await status(t.h.agent(paired), t.h)).toBe('cut');
    t.clock.mono += EXPIRY_CONFIRM_MS - 1;
    await ticks();
    t.set(-LIMITS.couplingMaxDays * DAY_MS - 1);
    await ticks();
    expect(t.h.service.state()?.peer).toMatchObject({ validity: 'valid' });
    expect(await status(t.h.agent(paired), t.h)).toBe(200);
    // The 15 minutes start again with the next expiry.
    t.set(LIMITS.couplingMaxDays * DAY_MS + 1);
    await ticks();
    t.clock.mono += EXPIRY_CONFIRM_MS - 1;
    await ticks();
    expect(t.h.service.state()?.peer).not.toBeNull();
    expect(await kinds(t.h)).not.toContain('expired');
  });

  it('a clock before the pairing refuses and never deletes', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    const ws = await openWs(t.h, t.h.agent(paired));
    const closed = closeOf(ws);
    t.set(-DAY_MS);
    await ticks();
    expect((await closed).code).not.toBe(WS_CLOSE.HOST_REVOKED);
    expect(t.h.service.state()?.peer).toMatchObject({ validity: 'clock' });
    expect(await status(t.h.agent(paired), t.h)).toBe('cut');
    t.clock.mono += 10 * EXPIRY_CONFIRM_MS;
    await ticks();
    expect(t.h.service.state()?.peer).not.toBeNull();
    // Five minutes of difference are tolerated.
    t.set(DAY_MS - 4 * 60_000);
    await ticks();
    expect(await status(t.h.agent(paired), t.h)).toBe(200);
  });

  it('29 days without contact, then a contact: 30 more days', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    for (let i = 0; i < 3; i += 1) {
      t.pass(29 * DAY_MS);
      await ticks();
      expect(await status(t.h.agent(paired), t.h)).toBe(200);
    }
    expect(t.h.service.state()?.peer).toMatchObject({ validity: 'valid' });
  });

  it('a standing connection counts every 15 minutes, its work goes on', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    const ws = await openWs(t.h, t.h.agent(paired));
    for (let day = 0; day < 40; day += 1) {
      t.pass(DAY_MS);
      await ticks();
    }
    expect(ws.readyState).toBe(WebSocket.OPEN);
    expect(t.h.service.state()?.peer).toMatchObject({ validity: 'valid', connected: true });
    t.pass(STANDING_CONTACT_MS - 1);
    expect(t.stopWork).not.toHaveBeenCalled();
  }, 20_000);
});

describe('lifetime (§B.15.1): what deletes', () => {
  it('90 days after the pairing, whatever was in between; sessions keep running', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    for (let i = 0; i < 3; i += 1) {
      t.pass(29 * DAY_MS);
      expect(await status(t.h.agent(paired), t.h)).toBe(200);
    }
    const ws = await openWs(t.h, t.h.agent(paired));
    const closed = closeOf(ws);
    t.pass(3 * DAY_MS);
    await ticks();
    expect(await closed).toEqual({ code: WS_CLOSE.HOST_REVOKED, reason: 'expired' });
    expect(await status(t.h.agent(paired), t.h)).toBe('cut');
    expect(t.h.service.state()?.peer).toMatchObject({ validity: 'expired' });
    t.pass(EXPIRY_CONFIRM_MS);
    await ticks();
    expect(t.h.service.state()?.peer).toBeNull();
    expect((await events(t.h)).find((event) => event.kind === 'expired')?.claimedName).toBe('PC-A');
    expect(t.h.service.state()?.notices).toMatchObject([{ kind: 'expired', name: 'PC-A' }]);
    // The timer ends the coupling without anyone awaiting the write of the peer file.
    await expect.poll(async () => (await readPeer(t.h)).peer).toBeNull();
    expect(t.stopWork).not.toHaveBeenCalled();
    expect(await status(t.h.agent(paired), t.h)).toBe('cut');
  });

  it('30 days without a connection; refused sockets do not count as one', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    t.pass(29 * DAY_MS);
    const agent = t.h.agent(paired);
    const refused = await agentRequest(agent, t.h.port(), REMOTE_PATHS.health, {
      headers: { 'parallax-version': '9.9.9' },
    });
    expect(refused.status).toBe(409);
    t.pass(DAY_MS);
    await ticks();
    expect(await status(t.h.agent(paired), t.h)).toBe('cut');
    t.pass(EXPIRY_CONFIRM_MS);
    await ticks();
    expect(t.h.service.state()?.peer).toBeNull();
  });

  it('an expired coupling is refused from the first connection after a start on', async () => {
    const keyStore = createMemoryKeyStore();
    const t = await timed({ keyStore });
    const paired = await t.h.pair();
    await t.h.close();
    const later = new Date(t.clock.now.getTime() + 31 * DAY_MS);
    const h = await harness({ home: t.h.home, keyStore, now: () => later, tickMs: 60_000 });
    expect(await status(h.agent(paired), h)).toBe('cut');
    expect(h.service.state()?.peer).toMatchObject({ validity: 'expired' });
    expect(await kinds(h, { onlyRejected: true })).toContain('revoked_key');
  });

  it('health tells the other side when it ends', async () => {
    const t = await timed();
    const paired = await t.h.pair();
    const answer = await agentRequest(t.h.agent(paired), t.h.port(), REMOTE_PATHS.health);
    expect(JSON.parse(answer.body)).toMatchObject({
      coupling: { expiresAt: new Date(t.clock.now.getTime() + 30 * DAY_MS).toISOString() },
    });
  });
});

describe('pairing windows (§B.15.2)', () => {
  it('an existing coupling ends only when that was asked for', async () => {
    const h = await harness();
    const paired = await h.pair();
    expect(await commandError(h.command({ name: 'remoteAccess.pair' }))).toEqual({
      code: 'VALIDATION_FAILED',
      params: { reason: 'paired' },
    });
    expect(await commandError(h.command({ name: 'remoteAccess.pair', replace: false }))).toMatchObject({
      params: { reason: 'paired' },
    });
    expect(await status(h.agent(paired), h)).toBe(200);
    await h.command({ name: 'remoteAccess.pair', replace: true });
    expect(h.service.state()?.peer).toBeNull();
    expect(h.service.state()?.pairingExpiresAt).not.toBeNull();
    expect(await kinds(h)).toContain('unpaired');
  });

  it('every window has a new key of this computer; every coupling fresh keys on both sides', async () => {
    const h = await harness();
    const first = await h.pair();
    const second = await h.pair();
    const third = await h.pair();
    expect(new Set([first.peerPin, second.peerPin, third.peerPin]).size).toBe(3);
    // A key that was coupled before is not taken again.
    const reused = await commandError(
      h.pair({ identity: first.identity }).catch((error: unknown) => {
        throw new CommandError({ code: 'PAIRING_INVALID', params: { text: String(error) } });
      }),
    );
    expect(reused).not.toBe('ok');
    expect(h.service.state()?.peer).toBeNull();
  });

  it('no new key, no window; the old coupling stays ended', async () => {
    const base = await harness({ activate: false });
    const keyStore: MemoryKeyStore = createMemoryKeyStore();
    const identityStore = createIdentityStore({ home: base.home, keyStore });
    const h = await harness({ home: base.home, keyStore, identityStore });
    const paired = await h.pair();
    keyStore.failNext('failed');
    expect(await commandError(h.command({ name: 'remoteAccess.pair', replace: true }))).toMatchObject({
      code: 'REMOTE_KEYSTORE_UNAVAILABLE',
    });
    expect(h.service.state()).toMatchObject({ peer: null, pairingExpiresAt: null });
    expect(await status(h.agent(paired), h)).toBe('cut');
  });

  /** A service whose queue of operations is held by a running check. */
  async function blocked() {
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const h = await harness({
      selfTest: async () => {
        if (hold !== null) {
          entered();
          await hold;
        }
        return null;
      },
    });
    return {
      h,
      block: async (): Promise<void> => {
        hold = new Promise((resolve) => {
          release = () => {
            hold = null;
            resolve();
          };
        });
        const running = new Promise<void>((resolve) => {
          entered = resolve;
        });
        h.command({ name: 'remoteAccess.check' }).catch(() => undefined);
        await running;
      },
      release: (): void => {
        release();
      },
    };
  }

  const windowOf = async (h: Harness): Promise<Buffer> => {
    const opened = (await h.command({ name: 'remoteAccess.pair', replace: true })) as { code: string };
    const code = parsePairingCode(opened.code);
    if (code === null) throw new Error('code');
    return Buffer.from(code);
  };

  const pairOver = async (socket: TLSSocket, code: Buffer): Promise<{ status: number; body: string }> =>
    rawRequest(socket, { body: pairBody(socket, code) });

  it('a newer window between the check of the code and the commit: nothing is stored', async () => {
    const { h, block, release } = await blocked();
    const code = await windowOf(h);
    const socket = await pairingSocket(h.port(), generateIdentity('coupling:pc-b'));
    await block();
    // The next window is waiting; the code of the old one is still proven – its commit comes after it.
    const second = h.command({ name: 'remoteAccess.pair' });
    const answer = pairOver(socket, code);
    await new Promise((resolve) => setTimeout(resolve, 100));
    release();
    await second;
    expect((await answer).status).not.toBe(200);
    expect(h.service.state()?.peer).toBeNull();
    expect((await readPeer(h)).peer).toBeNull();
    expect(h.service.state()?.pairingExpiresAt).not.toBeNull();
  });

  it('a window asked for without `replace` does not end a coupling that is being stored', async () => {
    const { h, block, release } = await blocked();
    const code = await windowOf(h);
    const socket = await pairingSocket(h.port(), generateIdentity('coupling:pc-b'));
    await block();
    const answer = pairOver(socket, code);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(h.service.state()?.peer).toBeNull();
    const second = commandError(h.command({ name: 'remoteAccess.pair' }));
    release();
    expect((await answer).status).toBe(200);
    expect(await second).toMatchObject({ params: { reason: 'paired' } });
    expect(h.service.state()?.peer?.name).toBe('PC-A');
  });

  it('revoking while a commit waits or writes: nothing is stored, also without a coupling before', async () => {
    const { h, block, release } = await blocked();
    const code = await windowOf(h);
    const socket = await pairingSocket(h.port(), generateIdentity('coupling:pc-b'));
    await block();
    const answer = pairOver(socket, code);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const unpaired = h.command({ name: 'remoteAccess.unpair' });
    release();
    await unpaired;
    expect((await answer).status).not.toBe(200);
    expect(h.service.state()?.peer).toBeNull();
    expect((await readPeer(h)).peer).toBeNull();
  });

  it('revoking while a commit is writing peer.json', async () => {
    const base = await harness({ activate: false });
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const fs: FsOps = {
      ...nodeFsOps,
      writeFile: async (target, data) => {
        if (hold !== null && String(data).includes('"authKey"')) {
          entered();
          await hold;
        }
        await nodeFsOps.writeFile(target, data);
      },
    };
    const h = await harness({
      home: base.home,
      peerStore: createPeerStore({ home: base.home, fs, retryDelaysMs: [] }),
    });
    const code = await windowOf(h);
    const socket = await pairingSocket(h.port(), generateIdentity('coupling:pc-b'));
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const answer = pairOver(socket, code);
    await writing;
    const unpaired = h.command({ name: 'remoteAccess.unpair' });
    release();
    await unpaired;
    expect((await answer).status).not.toBe(200);
    expect(h.service.state()?.peer).toBeNull();
    const restarted = createPeerStore({ home: base.home });
    await restarted.load();
    expect(restarted.get() === null).toBe(true);
    // The broken-off pairing leaves no coupling behind that a later one would archive.
    expect(await readSecurity(h)).toMatchObject({ coupling: null, archived: [] });
  });

  it('a pairing that cannot store peer.json leaves nothing in the archive', async () => {
    const base = await harness({ activate: false });
    const control = { fail: true };
    const fs: FsOps = {
      ...nodeFsOps,
      writeFile: (target, data) =>
        control.fail && String(data).includes('"authKey"')
          ? Promise.reject(new Error('disk'))
          : nodeFsOps.writeFile(target, data),
    };
    const h = await harness({
      home: base.home,
      peerStore: createPeerStore({ home: base.home, fs, retryDelaysMs: [] }),
    });
    const code = await windowOf(h);
    const socket = await pairingSocket(h.port(), generateIdentity('coupling:pc-b'));
    expect((await pairOver(socket, code)).status).not.toBe(200);
    expect(await readSecurity(h)).toMatchObject({ coupling: null, archived: [] });
    control.fail = false;
    const paired = await h.pair();
    await h.command({ name: 'remoteAccess.unpair' });
    // Archiving is written behind.
    await expect
      .poll(async () => (await readSecurity(h)).archived.map((entry) => entry.coupling.pin))
      .toEqual([paired.identity.pin]);
  });

  it('a handshake that began with the key before: its pairing is refused', async () => {
    const h = await harness();
    // The TCP connection (and with it the server certificate) is from before the window.
    const raw = connectTcp({ host: TEST_HOST, port: h.port() });
    sockets.push(raw);
    await new Promise<void>((resolve) => raw.once('connect', resolve));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const code = await windowOf(h);
    const identity = generateIdentity('coupling:pc-b');
    const socket = connectTls({
      ...TLS_PROFILE,
      ...identityCredentials(identity),
      socket: raw,
      servername: '',
      rejectUnauthorized: false,
    });
    socket.on('error', () => undefined);
    await new Promise<void>((resolve) => socket.once('secureConnect', resolve));
    const result = await pairOver(socket, code);
    expect(result.status).not.toBe(200);
    expect(h.service.state()?.peer).toBeNull();
  });

  it('renewKey is noted among the security events', async () => {
    const h = await harness();
    await h.pair();
    await h.command({ name: 'remoteAccess.renewKey' });
    expect(await kinds(h, { onlySecurity: true })).toEqual(
      expect.arrayContaining(['key_renewed', 'unpaired', 'pair_ok']),
    );
  });
});

describe('revoking at once (§B.15.0)', () => {
  it('unpair and renewKey do not wait for a running check', async () => {
    for (const name of ['remoteAccess.unpair', 'remoteAccess.renewKey'] as const) {
      let release: () => void = () => undefined;
      let hold: Promise<void> | null = null;
      const h = await harness({
        selfTest: async () => {
          if (hold !== null) await hold;
          return null;
        },
      });
      const paired = await h.pair();
      const ws = await openWs(h, h.agent(paired));
      const closed = closeOf(ws);
      hold = new Promise((resolve) => {
        release = resolve;
      });
      const check = h.command({ name: 'remoteAccess.check' });
      const ended = h.command({ name });
      expect(h.service.state()?.peer).toBeNull();
      expect((await closed).code).toBe(WS_CLOSE.HOST_REVOKED);
      await expect.poll(async () => (await readPeer(h)).peer).toBeNull();
      expect(await status(h.agent(paired), h)).toBe('cut');
      release();
      await Promise.all([check, ended]);
    }
  });

  it('a level change that is being written does not bring the coupling back', async () => {
    const base = await harness({ activate: false });
    let hold: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const fs: FsOps = {
      ...nodeFsOps,
      writeFile: async (target, data) => {
        if (hold !== null && String(data).includes('"manage"')) {
          entered();
          await hold;
        }
        await nodeFsOps.writeFile(target, data);
      },
    };
    const h = await harness({
      home: base.home,
      peerStore: createPeerStore({ home: base.home, fs, retryDelaysMs: [] }),
    });
    const paired = await h.pair();
    hold = new Promise((resolve) => {
      release = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const level = commandError(h.command({ name: 'remoteAccess.setPeerLevel', level: 'manage' }));
    await writing;
    const unpaired = h.command({ name: 'remoteAccess.unpair' });
    release();
    await unpaired;
    expect(await level).toMatchObject({ params: { reason: 'not_paired' } });
    expect(h.service.state()?.peer).toBeNull();
    expect((await readPeer(h)).peer).toBeNull();
    expect(await status(h.agent(paired), h)).toBe('cut');
  });

  it('the emergency stop runs after the coupling ended, only when it was asked for', async () => {
    const seen: (string | null)[] = [];
    const h = await harness({
      stopWork: () => {
        seen.push(h.service.state()?.peer?.name ?? null);
      },
    });
    await h.pair();
    await h.command({ name: 'remoteAccess.unpair' });
    expect(seen).toEqual([]);
    await h.pair();
    await h.command({ name: 'remoteAccess.unpair', stopWork: true });
    expect(seen).toEqual([null]);
    await h.pair();
    await h.command({ name: 'remoteAccess.renewKey', stopWork: true });
    expect(seen).toEqual([null, null]);
  });

  it('a failing emergency stop never hinders the revocation', async () => {
    const h = await harness({
      stopWork: () => {
        throw new Error('engine gone');
      },
    });
    await h.pair();
    await h.command({ name: 'remoteAccess.unpair', stopWork: true });
    expect(h.service.state()?.peer).toBeNull();
  });

  it('revoked by the coupled computer itself (level manage): its address in the log, a notice here', async () => {
    const stopWork = vi.fn();
    const h = await harness({ stopWork });
    const remote: CommandContext = {
      clientId: 'cl_00000000000000000000000000000001',
      cmdId: 'r',
      access: 'manage',
    };
    await h.pair();
    await h.service.commands.handle({ name: 'remoteAccess.unpair', stopWork: true }, remote);
    expect(stopWork).toHaveBeenCalledTimes(1);
    expect(h.service.state()?.peer).toBeNull();
    expect(
      (await events(h, { onlySecurity: true })).find((event) => event.kind === 'unpaired'),
    ).toMatchObject({
      address: TEST_HOST,
      claimedName: 'PC-A',
    });
    expect(h.service.state()?.notices).toMatchObject([
      { kind: 'removed_remotely', name: 'PC-A', address: TEST_HOST },
    ]);

    await h.pair();
    await h.service.commands.handle({ name: 'remoteAccess.renewKey' }, remote);
    expect(stopWork).toHaveBeenCalledTimes(1);
    const renewed = (await events(h, { onlySecurity: true })).find((event) => event.kind === 'key_renewed');
    expect(renewed).toMatchObject({ address: TEST_HOST });
    expect(h.service.state()?.notices).toHaveLength(2);
  });

  it('revoked here: logged as local, no notice', async () => {
    const h = await harness();
    await h.pair();
    await h.command({ name: 'remoteAccess.unpair' });
    expect(
      (await events(h, { onlySecurity: true })).find((event) => event.kind === 'unpaired'),
    ).toMatchObject({
      address: 'local',
    });
    expect(h.service.state()?.notices).toEqual([]);
  });
});

describe('the files (§B.15.0)', () => {
  it('a coupling in peer.json whose end is in the archive does not come back (double write failure)', async () => {
    const keyStore = createMemoryKeyStore();
    const base = await harness({ activate: false, keyStore });
    const control = { fail: false };
    const fs: FsOps = {
      ...nodeFsOps,
      writeFile: (target, data) =>
        control.fail ? Promise.reject(new Error('disk')) : nodeFsOps.writeFile(target, data),
      unlink: (target) => (control.fail ? Promise.reject(new Error('locked')) : nodeFsOps.unlink(target)),
    };
    const h = await harness({
      home: base.home,
      keyStore,
      peerStore: createPeerStore({ home: base.home, fs, retryDelaysMs: [] }),
    });
    const paired = await h.pair();
    control.fail = true;
    expect(await commandError(h.command({ name: 'remoteAccess.unpair' }))).toMatchObject({
      params: { reason: 'store' },
    });
    expect((await readPeer(h)).peer?.pin).toBe(paired.identity.pin);
    await h.close().catch(() => undefined);
    const again = await harness({ home: base.home, keyStore });
    expect(again.service.state()?.peer).toBeNull();
    expect((await readPeer(again)).peer).toBeNull();
    expect(await status(again.agent(paired), again)).toBe('cut');
  });

  it('an unreadable or newer security.json keeps remote access off', async () => {
    const h = await harness();
    await h.pair();
    await h.close();
    await writeFile(file(h, SECURITY_FILE), '{"schemaVersion":99}');
    const again = await startHarness({ home: h.home, keyStore: h.keyStore, activate: false });
    harnesses.push(again);
    expect(await commandError(again.service.activate(SHARE_CONFIG))).toMatchObject({
      code: 'REMOTE_ACCESS_FAILED',
      params: { reason: 'store' },
    });
    expect(again.service.state()?.listening).toBe(false);
    expect(again.service.couplings()).toBe(1);
  });

  it('a missing or unusable security.json is a new start: the coupling works, nothing is misuse', async () => {
    const h = await harness();
    const paired = await h.pair();
    expect(await status(h.agent(paired), h)).toBe(200);
    await h.close();
    await writeFile(file(h, SECURITY_FILE), 'garbage');
    const again = await harness({ home: h.home, keyStore: h.keyStore });
    expect(await status(again.agent(paired), again)).toBe(200);
    expect(await status(again.agent(paired), again)).toBe(200);
    expect(await kinds(again)).not.toContain('misuse');
    expect((await readSecurity(again)).coupling).toMatchObject({ pin: paired.identity.pin });
  });

  it('the new record kinds never reach events.json (2.1.0 keeps reading it)', async () => {
    const h = await harness();
    const paired = await h.pair();
    expect(await status(h.agent(paired), h)).toBe(200);
    await h.command({ name: 'remoteAccess.unpair' });
    await h.close();
    const stored = JSON.parse(await readFile(file(h, 'events.json'), 'utf8')) as RemoteSecurityFile;
    expect(stored.events.map((event) => event.kind)).not.toContain('pair_ok');
    expect((await readSecurity(h)).events.map((event) => event.kind)).toEqual(['pair_ok', 'unpaired']);
  });
});

describe('notices and events (§B.15.7)', () => {
  it('a notice stays until somebody at this computer confirms it', async () => {
    const h = await harness();
    const paired = await h.pair();
    await agentRequest(h.agent(paired), h.port(), REMOTE_PATHS.peerSelf, { method: 'DELETE' });
    const [notice] = h.service.state()?.notices ?? [];
    expect(notice).toMatchObject({ kind: 'removed_remotely', name: 'PC-A', address: TEST_HOST });
    const remote: CommandContext = {
      clientId: 'cl_00000000000000000000000000000001',
      cmdId: 'r',
      access: 'manage',
    };
    const dismiss = { name: 'remoteAccess.dismissNotice', noticeId: notice?.id ?? '' } as const;
    expect(await commandError(h.service.commands.handle(dismiss, remote))).toMatchObject({
      code: 'REMOTE_NOT_ALLOWED',
    });
    await h.close();
    const again = await harness({ home: h.home, keyStore: h.keyStore });
    expect(again.service.state()?.notices).toHaveLength(1);
    await again.command(dismiss);
    expect(again.service.state()?.notices).toEqual([]);
  });

  it('both logs by time, or only the security events, or only the refused ones', async () => {
    const h = await harness();
    const paired = await h.pair();
    expect(await status(h.agent(paired), h)).toBe(200);
    expect(await kinds(h)).toEqual(expect.arrayContaining(['pair_ok', 'connected']));
    expect(await kinds(h, { onlySecurity: true })).toEqual(['pair_ok']);
    expect(await kinds(h, { onlyRejected: true })).toEqual([]);
    const times = (await events(h)).map((event) => Date.parse(event.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  it('a new address of the other computer: event, notice, health – and nothing is blocked', async () => {
    const h = await harness();
    const paired = await h.pair();
    await h.close();
    // As if it had been seen elsewhere so far.
    const peer = await readPeer(h);
    if (peer.peer !== null) peer.peer.lastAddress = '10.0.0.9';
    await writeFile(file(h, PEER_FILE), JSON.stringify(peer));
    const security = await readSecurity(h);
    if (security.coupling !== null)
      security.coupling.addresses = [
        { address: '10.0.0.9', at: new Date(Date.now() - DAY_MS).toISOString() },
      ];
    await writeFile(file(h, SECURITY_FILE), JSON.stringify(security));

    const again = await harness({ home: h.home, keyStore: h.keyStore });
    // A connection stands, then more of them: one event, one notice.
    await openWs(again, again.agent(paired));
    const answer = await agentRequest(again.agent(paired), again.port(), REMOTE_PATHS.health);
    expect(answer.status).toBe(200);
    const change = { from: '10.0.0.9', to: TEST_HOST };
    expect(JSON.parse(answer.body)).toMatchObject({ coupling: { addressChange: change } });
    const rows = (await events(again)).filter((event) => event.kind === 'address_changed');
    expect(rows).toMatchObject([{ address: TEST_HOST, detail: '10.0.0.9', count: 1, rejected: false }]);
    expect(again.service.state()?.notices).toMatchObject([
      { kind: 'address_changed', address: TEST_HOST, detail: '10.0.0.9' },
    ]);
    expect(again.service.state()?.peer?.lastAddress).toBe(TEST_HOST);
  });

  it('strangers add nothing to the security events', async () => {
    const h = await harness({ limits: OPEN_LIMITS });
    await h.pair();
    const before = await kinds(h, { onlySecurity: true });
    for (let i = 0; i < 3; i += 1) {
      const socket = connectTls({
        ...TLS_PROFILE,
        ...identityCredentials(generateIdentity('coupling:pc-x')),
        host: TEST_HOST,
        port: h.port(),
        servername: '',
        rejectUnauthorized: false,
      });
      socket.on('error', () => undefined);
      await new Promise<void>((resolve) => socket.once('close', resolve));
    }
    expect(await kinds(h, { onlySecurity: true })).toEqual(before);
  });
});
