/**
 * WP-122 (docs/wp/WP-76.md §B.15.4–B.15.7): the controlling side against a real sharing side – its
 * process identifiers, the comparison of the lists, reasons and notices, the pending removals. First
 * what must never end a coupling.
 */
import { existsSync } from 'node:fs';
import { cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import {
  connect as connectTcp,
  createServer as createNetServer,
  type AddressInfo,
  type Socket,
} from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, type HostId } from '@shared/common';
import {
  hostsSecurityFileSchema,
  remoteHostSchema,
  type HostRecord,
  type HostsSecurityFile,
  type RemoteEvent,
  type RemoteHost,
  type RemoteSecurityFile,
} from '@shared/model';
import { WS_CLOSE } from '@shared/protocol';
import { createLogger } from '../lib/logger';
import { makeTempHome } from '../http/testServer';
import { nodeFsOps } from '../lib/fs';
import { REMOTE_DIR } from '../remote/eventLog';
import { SECURITY_FILE, createRemoteSecurityStore, type RemoteSecurityStore } from '../remote/securityStore';
import { generateIdentity } from '../secure/identity';
import { createIdentityStore, keyFilePath } from '../secure/identityStore';
import type { MemoryKeyStore } from '../secure/memoryKeyStore';
import { TEST_HOST, identityCredentials, startTlsServer } from '../secure/testKit';
import { FINAL_REFUSALS_MS } from './link';
import { HostForwarderError } from './ports';
import { HOSTS_SECURITY_FILE, createHostsSecurityStore } from './securityStore';
import { HOSTS_FILE, createHostsStore } from './store';
import {
  hostCommand,
  rejection,
  startControl,
  startSharing,
  type ControlSide,
  type SharingSide,
} from './testKit';

const DAY_MS = 24 * 60 * 60_000;
const CONTROL = { role: 'control', port: 4713, bindAddress: '0.0.0.0' } as const;

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function sharing(options: Parameters<typeof startSharing>[0] = {}): Promise<SharingSide> {
  const side = await startSharing(options);
  cleanups.push(() => side.close());
  return side;
}

async function control(options: Parameters<typeof startControl>[0] = {}): Promise<ControlSide> {
  const side = await startControl(options);
  cleanups.push(() => side.close());
  return side;
}

/** A coupled pair, connected. */
async function coupled(
  options: {
    share?: Parameters<typeof startSharing>[0];
    control?: Parameters<typeof startControl>[0];
  } = {},
): Promise<{ a: ControlSide; b: SharingSide; hostId: HostId }> {
  const b = await sharing(options.share);
  const a = await control(options.control);
  const hostId = await a.add(b);
  await a.waitFor(hostId, 'connected');
  return { a, b, hostId };
}

/** Another process with the files of `a` (and its key store): a restart when `a` is closed, else a copy. */
async function sameFiles(
  a: ControlSide,
  options: Parameters<typeof startControl>[0] & { copy?: boolean } = {},
): Promise<ControlSide> {
  const { copy, ...rest } = options;
  let { home } = a;
  if (copy === true) {
    home = await makeTempHome('wp122-copy-');
    // Nothing of `a` is under way (the comparison after the relay, files being written).
    await sleep(150);
    await cp(a.home, home, { recursive: true, filter: (file) => !file.endsWith('.tmp') });
  }
  return control({ home, keyStore: a.keyStore, ...rest });
}

/** Connections so far, once nothing is on its way any more. */
async function settled(way: Gate): Promise<number> {
  await sleep(100);
  return way.connections;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function securityFile(home: string): Promise<HostsSecurityFile> {
  return hostsSecurityFileSchema.parse(
    JSON.parse(await readFile(path.join(home, HOSTS_SECURITY_FILE), 'utf8')),
  );
}

async function shareFile(b: SharingSide): Promise<RemoteSecurityFile> {
  const file = path.join(b.harness.home, REMOTE_DIR, SECURITY_FILE);
  return JSON.parse(await readFile(file, 'utf8')) as RemoteSecurityFile;
}

async function hostsFile(home: string): Promise<HostRecord[]> {
  const raw = JSON.parse(await readFile(path.join(home, HOSTS_FILE), 'utf8')) as { hosts: HostRecord[] };
  return raw.hosts;
}

async function shareEvents(b: SharingSide, kind: RemoteEvent['kind']): Promise<RemoteEvent[]> {
  const result = (await b.harness.command({ name: 'remoteAccess.events', onlyRejected: false })) as {
    events: RemoteEvent[];
  };
  return result.events.filter((event) => event.kind === kind);
}

const peerOf = (b: SharingSide): unknown => b.harness.service.state()?.peer ?? null;

function hostOf(a: ControlSide, hostId: HostId): RemoteHost {
  const host = a.service.list().find((entry) => entry.hostId === hostId);
  if (host === undefined) throw new Error(`no ${hostId} in the list`);
  return host;
}

interface Gate {
  port: number;
  /** Connections taken so far. */
  connections: number;
  /** null = new connections are dropped before TLS. */
  target: number | null;
  /** Ends the open connections and leads new ones to `target` (null = nowhere). */
  turn(target: number | null): void;
  /** Source address of the connections to the target. */
  from: string;
  /** Where the n-th connection goes instead of `target`. */
  route: ((n: number) => number) | null;
}

/** A TCP relay in front of the sharing side: counts, drops, redirects. */
async function gate(target: number): Promise<Gate> {
  const sockets = new Set<Socket>();
  const state: Gate = {
    port: 0,
    connections: 0,
    target,
    from: TEST_HOST,
    route: null,
    turn(next) {
      state.target = next;
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    },
  };
  const server = createNetServer((socket) => {
    state.connections += 1;
    sockets.add(socket);
    socket.on('error', () => undefined);
    const port = state.route?.(state.connections) ?? state.target;
    if (port === null) {
      socket.destroy();
      return;
    }
    const upstream = connectTcp({ host: TEST_HOST, port, localAddress: state.from });
    sockets.add(upstream);
    upstream.on('error', () => undefined);
    upstream.on('close', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  await new Promise<void>((resolve) => server.listen({ host: TEST_HOST, port: 0 }, resolve));
  state.port = (server.address() as AddressInfo).port;
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  });
  return state;
}

/** A coupled pair whose connections go through a gate. */
async function gated(
  options: {
    share?: Parameters<typeof startSharing>[0];
    control?: Parameters<typeof startControl>[0];
  } = {},
): Promise<{ a: ControlSide; b: SharingSide; hostId: HostId; way: Gate }> {
  const b = await sharing(options.share);
  const a = await control(options.control);
  const way = await gate(b.port());
  const { hostId } = (await hostCommand(a, {
    name: 'hosts.add',
    address: TEST_HOST,
    port: way.port,
    code: await b.code(),
    displayName: 'PC B',
  })) as { hostId: HostId };
  await a.waitFor(hostId, 'connected');
  return { a, b, hostId, way };
}

/** A server with the key of the sharing side that closes every connection after the handshake. */
async function refuser(b: SharingSide): Promise<{ port: number; refused: () => number }> {
  const store = createIdentityStore({ home: b.harness.home, keyStore: b.harness.keyStore });
  const identity = await store.load('identity');
  if (identity === null) throw new Error('no identity');
  let count = 0;
  const server = await startTlsServer(
    { ...identityCredentials(identity), requestCert: true, rejectUnauthorized: false },
    (socket) => {
      count += 1;
      socket.destroy();
    },
  );
  cleanups.push(() => server.close());
  return { port: server.port, refused: () => count };
}

/** A server that takes connections and never says anything. */
async function silent(): Promise<{ port: number; open: ReadonlySet<Socket> }> {
  const open = new Set<Socket>();
  const server = createNetServer((socket) => {
    open.add(socket);
    socket.resume();
    socket.on('error', () => undefined);
    socket.on('close', () => open.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen({ host: TEST_HOST, port: 0 }, resolve));
  cleanups.push(() => {
    for (const socket of open) socket.destroy();
    server.close();
  });
  return { port: (server.address() as AddressInfo).port, open };
}

/** A key store for a copy: the same secrets (the copy was made as the same user). */
const sameSecrets = (a: ControlSide): MemoryKeyStore => a.keyStore;

describe('must not end the coupling', () => {
  it('restarts: every process is announced, the list of the other side matches', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    let next = a;
    for (let round = 0; round < 3; round += 1) {
      next = await sameFiles(next);
      await next.waitFor(hostId, 'connected');
      await next.close();
    }
    expect(peerOf(b)).not.toBeNull();
    expect(await shareEvents(b, 'misuse')).toEqual([]);
    const [own] = (await securityFile(a.home)).couplings;
    const shown = (await shareFile(b)).coupling?.instances.map((entry) => entry.id);
    expect(own).toMatchObject({ baseline: true, notice: null });
    expect(own?.known.map((entry) => entry.id)).toEqual(shown);
    expect(shown).toHaveLength(4);
  });

  it('role left and taken again: the same process', async () => {
    const { a, b, hostId } = await coupled();
    for (let round = 0; round < 3; round += 1) {
      await a.service.deactivate();
      await a.service.activate(CONTROL);
      await a.waitFor(hostId, 'connected');
    }
    expect((await securityFile(a.home)).couplings[0]?.known).toHaveLength(1);
    expect((await shareFile(b)).coupling?.instances).toHaveLength(1);
  });

  it('the process is written down before the first connection, else there is none', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const failing = { on: true };
    const next = await sameFiles(a, {
      securityStore: createHostsSecurityStore({
        home: a.home,
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: (file, data) =>
            failing.on ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data),
        },
      }),
    });
    const before = await settled(way);
    const host = await next.waitFor(hostId, 'unreachable');
    expect(host.lastError).toEqual({ code: 'HOST_UNREACHABLE', params: { reason: 'store' } });
    const refused = await next.service.forwarder.connectWindow(hostId).catch((error: unknown) => error);
    expect((refused as HostForwarderError).error).toEqual(host.lastError);
    expect(way.connections).toBe(before);
    failing.on = false;
    await hostCommand(next, { name: 'hosts.reconnect', hostId });
    await next.waitFor(hostId, 'connected');
    expect(peerOf(b)).not.toBeNull();
  });

  it('no list here (lost, unusable, from before): taken over once, also over restarts in between', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const file = path.join(a.home, HOSTS_SECURITY_FILE);
    for (const broken of [null, '{"schemaVersion":1']) {
      if (broken === null) await rm(file);
      else await writeFile(file, broken);
      // the other side is not there at first: what it knows stays open over two starts
      way.turn(null);
      for (let round = 0; round < 2; round += 1) {
        const waiting = await sameFiles(a);
        await waiting.waitFor(hostId, 'unreachable');
        await waiting.close();
        expect((await securityFile(a.home)).couplings).toMatchObject([{ baseline: false }]);
      }
      way.turn(b.port());
      const next = await sameFiles(a);
      await next.waitFor(hostId, 'connected');
      await next.close();
      expect((await securityFile(a.home)).couplings).toMatchObject([{ baseline: true, notice: null }]);
    }
    expect(peerOf(b)).not.toBeNull();
    expect(await shareEvents(b, 'misuse')).toEqual([]);
  });

  it('a process that could not be written down is written down a little later', async () => {
    const { a, hostId } = await coupled();
    await a.close();
    const failing = { on: true };
    const next = await sameFiles(a, {
      timing: { storeRetryMs: 100 },
      securityStore: createHostsSecurityStore({
        home: a.home,
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: (file, data) =>
            failing.on ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data),
        },
      }),
    });
    await next.waitFor(hostId, 'unreachable');
    await sleep(300);
    failing.on = false;
    await next.waitFor(hostId, 'connected');
  });

  it('records of couplings that are gone are dropped – but none while a key file is unreadable', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    const file = await securityFile(a.home);
    const stale = {
      ...file,
      couplings: [...file.couplings, { ...file.couplings[0], ownPin: 'e'.repeat(96) }],
    };
    await writeFile(path.join(a.home, HOSTS_SECURITY_FILE), JSON.stringify(stale));
    const key = keyFilePath(a.home, `coupling:${hostId}`);
    const bytes = await readFile(key);
    await rm(key);
    const keyless = await sameFiles(a);
    await keyless.waitFor(hostId, 'revoked');
    await keyless.close();
    expect((await securityFile(a.home)).couplings).toHaveLength(2);
    await writeFile(key, bytes);
    const next = await sameFiles(a);
    await next.waitFor(hostId, 'connected');
    await next.close();
    expect((await securityFile(a.home)).couplings).toMatchObject([
      { ownPin: file.couplings[0]?.ownPin, baseline: true },
    ]);
    expect(await shareEvents(b, 'misuse')).toEqual([]);
  });

  it('a newer or unreadable list: no connection at all, nothing is ended or overwritten', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const newer = JSON.stringify({ schemaVersion: 2, couplings: [], pendingRemovals: [] });
    await writeFile(path.join(a.home, HOSTS_SECURITY_FILE), newer);
    const before = await settled(way);
    const next = await sameFiles(a);
    const host = await next.waitFor(hostId, 'unreachable');
    expect(host.lastError).toEqual({ code: 'HOST_UNREACHABLE', params: { reason: 'store' } });
    // couplings may be in there: no other role, and nothing is changed
    expect(next.service.couplings()).toBe(1);
    const refused = await rejection(hostCommand(next, { name: 'hosts.remove', hostId }));
    expect(refused.error.code).toBe('STORE_VERSION_TOO_NEW');
    expect(way.connections).toBe(before);
    expect(await readFile(path.join(a.home, HOSTS_SECURITY_FILE), 'utf8')).toBe(newer);
    expect(peerOf(b)).not.toBeNull();
    await next.close();
    // also with an empty host list: removals of couplings that still exist may be in there
    const { hosts: _, ...rest } = JSON.parse(await readFile(path.join(a.home, HOSTS_FILE), 'utf8')) as {
      hosts: HostRecord[];
    };
    await writeFile(path.join(a.home, HOSTS_FILE), JSON.stringify({ ...rest, hosts: [] }));
    const empty = await sameFiles(a);
    expect(empty.service.list()).toEqual([]);
    expect(empty.service.couplings()).toBe(1);
  });

  it('many windows at once right after the start: one process, all of them open', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    const next = await sameFiles(a);
    await vi.waitFor(() => {
      expect(next.service.list()).toHaveLength(1);
    });
    const windows = await Promise.all(
      Array.from({ length: 8 }, () => next.service.forwarder.connectWindow(hostId)),
    );
    expect(windows).toHaveLength(8);
    const blob = await next.service.forwarder.request(hostId, {
      method: 'GET',
      path: `/remote/v1/blob/${'b'.repeat(64)}`,
      query: '',
      headers: {},
    });
    expect(blob.status).toBe(200);
    blob.body.resume();
    expect((await shareFile(b)).coupling?.instances).toHaveLength(2);
    expect(peerOf(b)).not.toBeNull();
  });

  it('a window that waits for the first answer ends with it, or when the browser gives up', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    way.turn(null);
    const next = await sameFiles(a);
    // the attempt fails: waiting ends, the window tries itself and reports the same
    const failed = await next.service.forwarder.connectWindow(hostId).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(HostForwarderError);
    way.turn(b.port());
    await next.waitFor(hostId, 'connected');
    const given = new AbortController();
    given.abort();
    await next.close();
    const last = await sameFiles(a);
    const aborted = await last.service.forwarder
      .connectWindow(hostId, given.signal)
      .catch((error: unknown) => error);
    expect(aborted).toBeInstanceOf(HostForwarderError);
    await last.waitFor(hostId, 'connected');
  });

  it('a computer with another key at that address: unreachable (key), never revoked, nothing deleted', async () => {
    const { a, b, hostId, way } = await gated();
    const strange = generateIdentity('identity');
    const server = await startTlsServer(
      { ...identityCredentials(strange), requestCert: true, rejectUnauthorized: false },
      (socket) => {
        socket.destroy();
      },
    );
    cleanups.push(() => server.close());
    way.turn(server.port);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await vi.waitFor(
      () => {
        expect(hostOf(a, hostId)).toMatchObject({
          status: 'unreachable',
          lastError: { code: 'HOST_UNREACHABLE', params: { reason: 'key' } },
          notice: null,
        });
      },
      { timeout: 5_000 },
    );
    way.turn(b.port());
    await a.waitFor(hostId, 'connected');
  });

  it('refused after the handshake by somebody on the way: shown as revoked, asked again, connected', async () => {
    const { a, b, hostId, way } = await gated();
    const closing = await refuser(b);
    way.turn(closing.port);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    const host = await a.waitFor(hostId, 'revoked');
    expect(host).toMatchObject({ notice: null, lastError: { code: 'HOST_REVOKED', params: {} } });
    // it goes on asking, and an unreachable answer does not change what is shown
    const seen = closing.refused();
    await expect.poll(() => closing.refused()).toBeGreaterThan(seen);
    way.turn(null);
    await sleep(500);
    expect(hostOf(a, hostId).status).toBe('revoked');
    way.turn(b.port());
    await a.waitFor(hostId, 'connected');
    expect(peerOf(b)).not.toBeNull();
  });
});

describe('refusals after an answer', () => {
  it('the relay refused right after the answered check: unreachable, no refusal of the coupling', async () => {
    const { a, b, hostId, way } = await gated();
    const closing = await refuser(b);
    way.turn(null);
    await a.waitFor(hostId, 'unreachable');
    const check = way.connections + 1;
    way.route = (n) => (n === check ? b.port() : closing.port);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await expect.poll(() => closing.refused()).toBeGreaterThanOrEqual(1);
    const host = await a.waitFor(hostId, 'unreachable', 1_000);
    expect(host.lastError).toEqual({ code: 'HOST_UNREACHABLE', params: { reason: 'closed' } });
  });
});

describe('copies of the controlling computer (§B.15.5)', () => {
  it('a copy that runs at the same time: the coupling ends, both sides say why', async () => {
    const stopWork = vi.fn();
    const { a, b, hostId } = await coupled({ share: { remote: { stopWork } } });
    const copy = await sameFiles(a, { copy: true });
    const host = await a.waitFor(hostId, 'revoked');
    expect(host.lastError).toEqual({ code: 'HOST_REVOKED', params: { reason: 'misuse' } });
    expect(remoteHostSchema.parse(host).notice).toMatchObject({ kind: 'misuse', address: null });
    expect(peerOf(b)).toBeNull();
    expect(stopWork).toHaveBeenCalledTimes(1);
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'two_instances' }]);
    await copy.waitFor(hostId, 'revoked');
    // over there the coupling is gone: nothing left to tell when it is removed here
    expect(await hostCommand(a, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: true });
    expect(a.service.pendingRemovals()).toEqual([]);
    expect((await securityFile(a.home)).couplings).toEqual([]);
  });

  it('a copy that was there while this computer was off: found, reported, shown with time and address', async () => {
    const stopWork = vi.fn();
    const { a, b, hostId, way } = await gated({ share: { remote: { stopWork } } });
    await a.close();
    const copy = await sameFiles(a, { copy: true });
    await copy.waitFor(hostId, 'connected');
    const started = Date.now();
    await copy.close();

    const back = await sameFiles(a);
    const host = await back.waitFor(hostId, 'revoked');
    expect(host.lastError).toEqual({ code: 'HOST_REVOKED', params: { reason: 'misuse' } });
    await vi.waitFor(() => {
      expect(hostOf(back, hostId).notice).toMatchObject({ kind: 'foreign_instance', address: TEST_HOST });
    });
    const seen = Date.parse(hostOf(back, hostId).notice?.at ?? '');
    expect(Math.abs(seen - started)).toBeLessThan(60_000);
    // reported: the sharing side drops the coupling, stops its work and notes it
    await vi.waitFor(() => {
      expect(peerOf(b)).toBeNull();
    });
    expect(stopWork).toHaveBeenCalledTimes(1);
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'reported' }]);
    // confirmed: no report left, no connection attempt either
    await vi.waitFor(async () => {
      expect((await securityFile(a.home)).pendingRemovals).toEqual([]);
    });
    const before = await settled(way);
    await sleep(500);
    expect(way.connections).toBe(before);
    expect(hostOf(back, hostId).status).toBe('revoked');
    expect(back.service.pendingRemovals()).toEqual([]);

    // the notice stays over a restart until it is confirmed
    await back.close();
    const later = await sameFiles(a);
    await later.waitFor(hostId, 'revoked');
    expect(hostOf(later, hostId).notice).toMatchObject({ kind: 'foreign_instance' });
    await hostCommand(later, { name: 'hosts.dismissNotice', hostId });
    expect(hostOf(later, hostId).notice).toBeNull();
    await hostCommand(later, { name: 'hosts.dismissNotice', hostId });
    expect((await securityFile(a.home)).couplings[0]?.notice).toBeNull();
    const unknown = await rejection(hostCommand(later, { name: 'hosts.dismissNotice', hostId: 'pc-z' }));
    expect(unknown.error.code).toBe('HOST_NOT_FOUND');
  });

  /** The sharing side of a copy that came and went without ending any connection of ours. */
  async function watched(wrap: Partial<RemoteSecurityStore> = {}) {
    const home = await makeTempHome('wp122-share-');
    const store = createRemoteSecurityStore({ home });
    const foreign = {
      id: 'f'.repeat(64),
      firstAt: '2026-12-01T10:00:00.000Z',
      lastAt: '2026-12-01T10:05:00.000Z',
      address: '192.0.2.9',
    };
    const visit = (): Promise<void> =>
      store.addInstance(store.coupling()?.pin ?? '', foreign, 'before_newest');
    const b = await sharing({ home, remote: { securityStore: { ...store, ...wrap } } });
    const expected = { kind: 'foreign_instance', at: foreign.lastAt, address: foreign.address };
    return { b, store, visit, expected, foreign };
  }

  it('compared regularly while connected', async () => {
    const { b, visit, expected } = await watched();
    const a = await control({ timing: { couplingCheckMs: 100 } });
    const hostId = await a.add(b);
    await a.waitFor(hostId, 'connected');
    await sleep(300);
    expect(hostOf(a, hostId).status).toBe('connected');
    const window = await a.service.forwarder.connectWindow(hostId);
    const closed = new Promise((resolve) => window.once('close', resolve));
    await visit();
    await a.waitFor(hostId, 'revoked');
    expect(a.service.windowCount(hostId)).toBe(0);
    await closed;
    await vi.waitFor(() => {
      expect(hostOf(a, hostId).notice).toEqual(expected);
      expect(peerOf(b)).toBeNull();
    });
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'reported' }]);
  });

  it('compared once more when the relay stands: a copy between the two is found at once', async () => {
    const home = await makeTempHome('wp122-share-');
    const store = createRemoteSecurityStore({ home });
    let contacts = 0;
    const b = await sharing({
      home,
      remote: { securityStore: store },
      wrapHub: (hub) => ({
        handleRemoteConnection(socket, info) {
          contacts += 1;
          // after the first answer, before the relay is accepted (its clientHello waits)
          const visited = store.addInstance(
            store.coupling()?.pin ?? '',
            {
              id: 'f'.repeat(64),
              firstAt: '2026-12-01T10:00:00.000Z',
              lastAt: '2026-12-01T10:05:00.000Z',
              address: '192.0.2.9',
            },
            'before_newest',
          );
          const on = socket.on.bind(socket) as (event: string, fn: (...args: unknown[]) => void) => unknown;
          const late = (event: string, fn: (...args: unknown[]) => void): unknown =>
            on(
              event,
              event === 'message'
                ? (...args) => {
                    void visited.then(() => {
                      fn(...args);
                    });
                  }
                : fn,
            );
          Object.assign(socket, { on: late });
          hub.handleRemoteConnection(socket, info);
        },
        remoteConnections: () => hub.remoteConnections(),
        closeRemote: (code, reason) => {
          hub.closeRemote(code, reason);
        },
      }),
    });
    const a = await control();
    const hostId = await a.add(b);
    await a.waitFor(hostId, 'revoked');
    expect(contacts).toBe(1);
    await vi.waitFor(() => {
      expect(hostOf(a, hostId).notice).toMatchObject({ kind: 'foreign_instance', address: '192.0.2.9' });
    });
  });

  it('right after the pairing nothing is taken over: whatever else is there is a copy', async () => {
    const seen: { store: RemoteSecurityStore | null } = { store: null };
    const { b, store, foreign, expected } = await watched({
      addInstance: async (pin, instance, place) => {
        await seen.store?.addInstance(pin, foreign, 'newest');
        await seen.store?.addInstance(pin, instance, place);
      },
    });
    seen.store = store;
    const a = await control();
    const hostId = await a.add(b);
    await a.waitFor(hostId, 'revoked');
    await vi.waitFor(() => {
      expect(hostOf(a, hostId).notice).toEqual(expected);
    });
  });

  it('a report that does not get through is repeated, also after restarts – and nothing else goes there', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const copy = await sameFiles(a, { copy: true });
    await copy.waitFor(hostId, 'connected');
    await copy.close();

    // the connection of the report breaks off: the first answer (the list) still got through
    const back = await sameFiles(a);
    const off = back.service.onChange(() => {
      if (back.service.list()[0]?.status === 'revoked') way.turn(null);
    });
    await back.waitFor(hostId, 'revoked');
    off();
    await vi.waitFor(async () => {
      expect((await securityFile(a.home)).pendingRemovals).toMatchObject([{ hostId, reason: 'misuse' }]);
    });
    expect(peerOf(b)).not.toBeNull();
    // it stays in the list, not among the removed ones, and nobody can throw the report away
    expect(back.service.pendingRemovals()).toEqual([]);
    expect(back.service.couplings()).toBe(1);
    const dropped = await rejection(hostCommand(back, { name: 'hosts.dropPending', hostId }));
    expect(dropped.error.code).toBe('HOST_NOT_FOUND');
    expect((await securityFile(a.home)).pendingRemovals).toHaveLength(1);
    await back.close();

    const attempts = await settled(way);
    const later = await sameFiles(a);
    await later.waitFor(hostId, 'revoked');
    expect(hostOf(later, hostId)).toMatchObject({
      lastError: { code: 'HOST_REVOKED', params: { reason: 'misuse' } },
      notice: { kind: 'foreign_instance' },
    });
    await expect.poll(() => way.connections).toBeGreaterThan(attempts);
    const refused = await later.service.forwarder.connectWindow(hostId).catch((error: unknown) => error);
    expect((refused as HostForwarderError).error.code).toBe('HOST_REVOKED');
    const before = (await shareFile(b)).coupling?.instances.length;
    way.turn(b.port());
    await vi.waitFor(() => {
      expect(peerOf(b)).toBeNull();
    });
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'reported' }]);
    // the report needed no process of its own
    await vi.waitFor(async () => {
      const file = await shareFile(b);
      expect(file.archived.at(-1)?.coupling.instances ?? []).toHaveLength(before ?? -1);
      expect((await securityFile(a.home)).pendingRemovals).toEqual([]);
    });
    expect(await hostCommand(later, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: true });
  });

  it('a report goes to where the computer is now', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const copy = await sameFiles(a, { copy: true });
    await copy.waitFor(hostId, 'connected');
    await copy.close();
    const back = await sameFiles(a);
    const off = back.service.onChange(() => {
      if (back.service.list()[0]?.status === 'revoked') way.turn(null);
    });
    await back.waitFor(hostId, 'revoked');
    off();
    await vi.waitFor(async () => {
      expect((await securityFile(a.home)).pendingRemovals).toHaveLength(1);
    });
    expect(peerOf(b)).not.toBeNull();
    await hostCommand(back, { name: 'hosts.update', hostId, port: b.port() });
    await vi.waitFor(() => {
      expect(peerOf(b)).toBeNull();
    });
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'reported' }]);
  });

  it('a report that cannot be written down is still told once; the next start finds the copy again', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    const copy = await sameFiles(a, { copy: true });
    await copy.waitFor(hostId, 'connected');
    await copy.close();
    const failing = { on: false };
    const back = await sameFiles(a, {
      securityStore: createHostsSecurityStore({
        home: a.home,
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: (file, data) => {
            // the announcement of the process passes, everything after it fails
            if (failing.on) return Promise.reject(new Error('disk full'));
            failing.on = true;
            return nodeFsOps.writeFile(file, data);
          },
        },
      }),
    });
    await back.waitFor(hostId, 'revoked');
    await vi.waitFor(() => {
      expect(peerOf(b)).toBeNull();
    });
    expect(hostOf(back, hostId).notice).toMatchObject({ kind: 'foreign_instance' });
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'reported' }]);
  });

  it('removed while the report is open: it stays a report and goes on', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const copy = await sameFiles(a, { copy: true });
    await copy.waitFor(hostId, 'connected');
    await copy.close();
    const back = await sameFiles(a);
    const off = back.service.onChange(() => {
      if (back.service.list()[0]?.status === 'revoked') way.turn(null);
    });
    await back.waitFor(hostId, 'revoked');
    off();
    await vi.waitFor(async () => {
      expect((await securityFile(a.home)).pendingRemovals).toHaveLength(1);
    });
    expect(await hostCommand(back, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: false });
    expect(back.service.list()).toEqual([]);
    expect(back.service.pendingRemovals()).toMatchObject([{ hostId, name: 'PC B', port: way.port }]);
    way.turn(b.port());
    await vi.waitFor(() => {
      expect(peerOf(b)).toBeNull();
    });
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'reported' }]);
    await vi.waitFor(() => {
      expect(back.service.pendingRemovals()).toEqual([]);
    });
    expect(existsSync(keyFilePath(a.home, `coupling:${hostId}`))).toBe(false);
    expect(await securityFile(a.home)).toMatchObject({ couplings: [], pendingRemovals: [] });
  });

  it('paired again: a fresh coupling, the report and the notice of the old one are gone', async () => {
    const { a, b, hostId, way } = await gated();
    await a.close();
    const copy = await sameFiles(a, { copy: true });
    await copy.waitFor(hostId, 'connected');
    await copy.close();
    const back = await sameFiles(a);
    const off = back.service.onChange(() => {
      if (back.service.list()[0]?.status === 'revoked') way.turn(null);
    });
    await back.waitFor(hostId, 'revoked');
    off();
    await vi.waitFor(async () => {
      expect((await securityFile(a.home)).pendingRemovals).toHaveLength(1);
    });
    const [old] = (await securityFile(a.home)).couplings;
    // the report is just on its way, and nobody answers it
    const mute = await silent();
    way.turn(mute.port);
    await expect.poll(() => mute.open.size).toBe(1);
    await hostCommand(back, {
      name: 'hosts.add',
      address: TEST_HOST,
      port: b.port(),
      code: await b.code(),
      displayName: 'PC B',
      replaceHostId: hostId,
    });
    await expect.poll(() => mute.open.size, { timeout: 1_000 }).toBe(0);
    const host = await back.waitFor(hostId, 'connected');
    expect(host.notice).toBeNull();
    await sleep(300);
    expect(hostOf(back, hostId).status).toBe('connected');
    expect(peerOf(b)).not.toBeNull();
    const file = await securityFile(a.home);
    expect(file.pendingRemovals).toEqual([]);
    expect(file.couplings).toMatchObject([{ baseline: true, known: [{}], notice: null }]);
    expect(file.couplings[0]?.ownPin).not.toBe(old?.ownPin);
  });

  it('the secret of the process is in no file, no log line, no error and no state', async () => {
    const lines: string[] = [];
    const sink = { write: (line: string) => void lines.push(line) };
    const logger = createLogger({ level: 'trace', destination: sink });
    const headers: string[] = [];
    const { a, b, hostId } = await coupled({
      share: {
        registerContent: (app) => {
          app.get('/remote/v1/blob/:blobId', (request) => {
            headers.push(String(request.headers['parallax-instance']));
            return {};
          });
        },
        logger,
      },
      control: { logger },
    });
    const blob = await a.service.forwarder.request(hostId, {
      method: 'GET',
      path: `/remote/v1/blob/${'b'.repeat(64)}`,
      query: '',
      headers: {},
    });
    blob.body.resume();
    const secret = headers[0] ?? '';
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const copy = await sameFiles(a, { copy: true, logger, keyStore: sameSecrets(a) });
    await a.waitFor(hostId, 'revoked');
    await copy.waitFor(hostId, 'revoked');
    const visible = [
      ...lines,
      JSON.stringify([a.service.list(), a.service.pendingRemovals(), b.harness.service.state()]),
    ];
    for (const home of [a.home, b.harness.home]) {
      for (const entry of await readdir(home, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || entry.name.endsWith('.tmp')) continue;
        visible.push(await readFile(path.join(entry.parentPath, entry.name), 'latin1'));
      }
    }
    expect(visible.length).toBeGreaterThan(10);
    for (const text of visible) expect(text).not.toContain(secret);
  });
});

describe('reasons and times the other side tells (§B.15.1, §B.15.7)', () => {
  it('misuse over there while connected: the close frame says why', async () => {
    const { a, b, hostId } = await coupled();
    // a wrong proof with the right key, over a connection of its own
    const [record] = await hostsFile(a.home);
    if (record === undefined) throw new Error('no record');
    const key = await createIdentityStore({ home: a.home, keyStore: a.keyStore }).load(`coupling:${hostId}`);
    if (key === null) throw new Error('no key');
    const { PinnedAgent } = await import('../secure/pinnedAgent');
    const { upstreamRequest } = await import('./link');
    const agent = new PinnedAgent({
      identity: key,
      peerCertificateDer: Buffer.from(record.peerCertificate, 'base64'),
      peerPin: record.peerPin,
      authKey: Buffer.alloc(48, 7),
    });
    await upstreamRequest(
      agent,
      { host: TEST_HOST, port: b.port() },
      '1.2.3',
      { method: 'GET', path: '/remote/v1/health', query: '', headers: {} },
      { timeoutMs: 3_000 },
    ).catch(() => undefined);
    agent.destroy();
    const host = await a.waitFor(hostId, 'revoked');
    expect(host).toMatchObject({
      lastError: { code: 'HOST_REVOKED', params: { reason: 'misuse' } },
      notice: { kind: 'misuse' },
    });
    expect(await shareEvents(b, 'misuse')).toMatchObject([{ detail: 'wrong_secret' }]);
  });

  it('the reason also counts when a window hears it first', async () => {
    const sockets: { close(code?: number, reason?: string): void }[] = [];
    const { a, hostId } = await coupled({
      share: {
        wrapHub: (hub) => ({
          handleRemoteConnection(socket, info) {
            sockets.push(socket);
            hub.handleRemoteConnection(socket, info);
          },
          remoteConnections: () => hub.remoteConnections(),
          closeRemote: (code, reason) => {
            hub.closeRemote(code, reason);
          },
        }),
      },
    });
    const changes = vi.fn();
    cleanups.push(a.service.onChange(changes));
    const window = await a.service.forwarder.connectWindow(hostId);
    await expect.poll(() => sockets.length).toBe(2);
    sockets[1]?.close(WS_CLOSE.HOST_REVOKED, 'misuse');
    const host = await a.waitFor(hostId, 'revoked');
    expect(host.notice).toMatchObject({ kind: 'misuse' });
    expect(changes).toHaveBeenCalled();
    expect(window.readyState).toBe(window.CLOSED);
  });

  it('expired over there: shown with the reason, taken back when its clock was wrong', async () => {
    const clock = { now: new Date('2026-12-01T10:00:00.000Z'), mono: 0 };
    const { a, b, hostId } = await coupled({
      share: { remote: { now: () => clock.now, monotonic: () => clock.mono, tickMs: 10 } },
    });
    expect(hostOf(a, hostId).couplingExpiresAt).toBe('2026-12-31T10:00:00.000Z');
    const window = await a.service.forwarder.connectWindow(hostId);
    const closed = new Promise((resolve) => window.once('close', resolve));
    clock.now = new Date(clock.now.getTime() + 91 * DAY_MS);
    const host = await a.waitFor(hostId, 'revoked');
    expect(host).toMatchObject({
      lastError: { code: 'HOST_REVOKED', params: { reason: 'expired' } },
      notice: { kind: 'expired' },
    });
    await closed;
    // not final yet, so a removal is not confirmed by it – but the watcher goes on asking
    clock.now = new Date('2026-12-01T10:05:00.000Z');
    await a.waitFor(hostId, 'connected');
    expect(peerOf(b)).not.toBeNull();
    // what was shown stays until it is confirmed
    expect(hostOf(a, hostId).notice).toMatchObject({ kind: 'expired' });
  });

  it('removed while shown as expired: not confirmed, so it is asked for until the other side drops it', async () => {
    const clock = { now: new Date('2026-12-01T10:00:00.000Z'), mono: 0 };
    const { a, b, hostId } = await coupled({
      share: { remote: { now: () => clock.now, monotonic: () => clock.mono, tickMs: 10 } },
    });
    clock.now = new Date(clock.now.getTime() + 91 * DAY_MS);
    await a.waitFor(hostId, 'revoked');
    expect(await hostCommand(a, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: false });
    expect(a.service.pendingRemovals()).toMatchObject([{ hostId }]);
    clock.now = new Date('2026-12-01T10:05:00.000Z');
    await vi.waitFor(() => {
      expect(a.service.pendingRemovals()).toEqual([]);
    });
    expect(peerOf(b)).toBeNull();
  });

  it('an answer that says expired is no confirmation, even over the proven connection', async () => {
    const clock = { now: new Date('2026-12-01T10:00:00.000Z') };
    const { a, b, hostId } = await coupled({
      share: { remote: { now: () => clock.now, tickMs: 60 * 60_000 } },
    });
    clock.now = new Date(clock.now.getTime() + 91 * DAY_MS);
    expect(await hostCommand(a, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: false });
    expect(a.service.pendingRemovals()).toMatchObject([{ hostId }]);
    clock.now = new Date('2026-12-01T10:05:00.000Z');
    await vi.waitFor(
      () => {
        expect(a.service.pendingRemovals()).toEqual([]);
      },
      { timeout: 5_000 },
    );
    expect(peerOf(b)).toBeNull();
  });

  it('the end of the coupling is shown, written only when it moved, and kept over a restart', async () => {
    const clock = { now: new Date('2026-12-01T10:00:00.000Z') };
    const { a, hostId } = await coupled({
      share: { remote: { now: () => clock.now, monotonic: () => 0, tickMs: 60_000 } },
    });
    expect(hostOf(a, hostId).couplingExpiresAt).toBe('2026-12-31T10:00:00.000Z');
    clock.now = new Date('2026-12-01T20:00:00.000Z');
    await a.close();
    const second = await sameFiles(a);
    await second.waitFor(hostId, 'connected');
    expect(hostOf(second, hostId).couplingExpiresAt).toBe('2026-12-31T10:00:00.000Z');
    clock.now = new Date('2026-12-02T09:00:00.000Z');
    await second.close();
    const third = await sameFiles(second);
    await third.waitFor(hostId, 'connected');
    expect(hostOf(third, hostId).couplingExpiresAt).toBe('2027-01-01T09:00:00.000Z');
    await third.close();
    const offline = await sameFiles(third, { activate: false });
    await offline.service.activate(CONTROL);
    expect(hostOf(offline, hostId).couplingExpiresAt).toBe('2027-01-01T09:00:00.000Z');
  });

  it('a new address of this computer over there is shown once and never hides something stronger', async () => {
    const { a, hostId, way } = await gated();
    expect(hostOf(a, hostId).notice).toBeNull();
    way.from = '127.0.0.2';
    await a.close();
    const moved = await sameFiles(a);
    await moved.waitFor(hostId, 'connected');
    await vi.waitFor(() => {
      expect(hostOf(moved, hostId).notice).toMatchObject({ kind: 'address_changed', address: '127.0.0.2' });
    });
    await hostCommand(moved, { name: 'hosts.dismissNotice', hostId });
    await moved.close();
    const again = await sameFiles(a);
    await again.waitFor(hostId, 'connected');
    await sleep(200);
    expect(hostOf(again, hostId).notice).toBeNull();
  });
});

describe('pending removals (§B.15.4)', () => {
  it('written first, asked for until the other side confirms, also after restarts; then every trace goes', async () => {
    const { a, b, hostId } = await coupled();
    await b.offline();
    await a.waitFor(hostId, 'unreachable');
    expect(await hostCommand(a, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: false });
    const [removal] = (await securityFile(a.home)).pendingRemovals;
    expect(removal).toMatchObject({
      hostId,
      name: 'PC B',
      reason: 'removed',
      port: expect.any(Number) as number,
    });
    expect(Date.parse(removal?.until ?? '') - Date.parse(removal?.removedAt ?? '')).toBe(
      LIMITS.couplingMaxDays * DAY_MS,
    );
    expect(await hostsFile(a.home)).toEqual([]);
    const changes = vi.fn();
    cleanups.push(a.service.onChange(changes));
    await vi.waitFor(() => {
      expect(a.service.pendingRemovals()[0]?.lastError).toMatchObject({ code: 'HOST_UNREACHABLE' });
    });
    expect(changes).toHaveBeenCalled();
    // it counts as a coupling, its id stays taken, its secrets are not in the state
    expect(a.service.couplings()).toBe(1);
    const other = await sharing();
    expect(await a.add(other, 'PC B')).toBe('pc-b-2');
    expect(JSON.stringify(a.service.pendingRemovals())).not.toContain(removal?.authKey ?? 'x');
    await a.close();
    // not in the role: not shown, not asked
    expect(a.service.pendingRemovals()).toEqual([]);

    const next = await sameFiles(a);
    expect(next.service.couplings()).toBe(2);
    expect(next.service.pendingRemovals()).toMatchObject([{ hostId }]);
    await b.online();
    await vi.waitFor(
      () => {
        expect(next.service.pendingRemovals()).toEqual([]);
      },
      { timeout: 5_000 },
    );
    expect(peerOf(b)).toBeNull();
    expect(await shareEvents(b, 'misuse')).toEqual([]);
    expect(next.service.couplings()).toBe(1);
    expect(existsSync(keyFilePath(a.home, `coupling:${hostId}`))).toBe(false);
    const file = await securityFile(a.home);
    expect(file.pendingRemovals).toEqual([]);
    expect(file.couplings).toHaveLength(1);
    expect(existsSync(keyFilePath(a.home, 'coupling:pc-b-2'))).toBe(true);
  });

  it('given up by the user: the key goes, the other side is not asked any more', async () => {
    const { a, b, hostId, way } = await gated();
    way.turn(null);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await a.waitFor(hostId, 'unreachable');
    // a computer in the list is not a pending removal
    const listed = await rejection(hostCommand(a, { name: 'hosts.dropPending', hostId }));
    expect(listed.error.code).toBe('HOST_NOT_FOUND');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    await hostCommand(a, { name: 'hosts.dropPending', hostId });
    expect(a.service.pendingRemovals()).toEqual([]);
    expect(a.service.couplings()).toBe(0);
    expect(existsSync(keyFilePath(a.home, `coupling:${hostId}`))).toBe(false);
    expect(await securityFile(a.home)).toMatchObject({ couplings: [], pendingRemovals: [] });
    const asked = await settled(way);
    way.turn(b.port());
    await sleep(500);
    expect(way.connections).toBe(asked);
    expect(peerOf(b)).not.toBeNull();
    const again = await rejection(hostCommand(a, { name: 'hosts.dropPending', hostId }));
    expect(again.error.code).toBe('HOST_NOT_FOUND');
  });

  it('over after 90 days: no connection, nothing left', async () => {
    const clock = { now: new Date() };
    const { a, hostId, way } = await gated({ control: { now: () => clock.now } });
    way.turn(null);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await a.waitFor(hostId, 'unreachable');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    await a.service.deactivate();
    const asked = await settled(way);
    clock.now = new Date(clock.now.getTime() + LIMITS.couplingMaxDays * DAY_MS);
    await a.service.activate(CONTROL);
    await vi.waitFor(() => {
      expect(a.service.pendingRemovals()).toEqual([]);
    });
    expect(way.connections).toBe(asked);
    expect(existsSync(keyFilePath(a.home, `coupling:${hostId}`))).toBe(false);
  });

  it('refusals after the handshake count only when there are three over a day', async () => {
    const mono = { now: 0 };
    const { a, b, hostId, way } = await gated({ control: { monotonic: () => mono.now } });
    const closing = await refuser(b);
    way.turn(null);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await a.waitFor(hostId, 'unreachable');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    way.turn(closing.port);
    await expect.poll(() => closing.refused(), { timeout: 5_000 }).toBeGreaterThanOrEqual(4);
    expect(a.service.pendingRemovals()).toMatchObject([{ hostId, lastError: { code: 'HOST_REVOKED' } }]);
    mono.now = FINAL_REFUSALS_MS - 1;
    const seen = closing.refused();
    await expect.poll(() => closing.refused(), { timeout: 5_000 }).toBeGreaterThan(seen + 1);
    expect(a.service.pendingRemovals()).toHaveLength(1);
    mono.now = FINAL_REFUSALS_MS;
    await vi.waitFor(
      () => {
        expect(a.service.pendingRemovals()).toEqual([]);
      },
      { timeout: 5_000 },
    );
    expect(existsSync(keyFilePath(a.home, `coupling:${hostId}`))).toBe(false);
    expect(peerOf(b)).not.toBeNull();
  });

  it('a computer in the list that refuses for a day is over: no more attempts, removed as confirmed', async () => {
    const mono = { now: 0 };
    const { a, b, hostId, way } = await gated({ control: { monotonic: () => mono.now } });
    const closing = await refuser(b);
    way.turn(closing.port);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await a.waitFor(hostId, 'revoked');
    await expect.poll(() => closing.refused(), { timeout: 5_000 }).toBeGreaterThanOrEqual(3);
    mono.now = FINAL_REFUSALS_MS;
    let last = -1;
    await expect
      .poll(
        async () => {
          const before = closing.refused();
          await sleep(600);
          last = closing.refused();
          return last === before;
        },
        { timeout: 8_000 },
      )
      .toBe(true);
    expect(await hostCommand(a, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: true });
    expect(a.service.pendingRemovals()).toEqual([]);
  });

  it('the key file of another coupling is neither used nor deleted', async () => {
    const { a, hostId, way } = await gated();
    way.turn(null);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await a.waitFor(hostId, 'unreachable');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    await a.close();
    const keys = createIdentityStore({ home: a.home, keyStore: a.keyStore });
    await keys.create(`coupling:${hostId}`);
    const written = await readFile(keyFilePath(a.home, `coupling:${hostId}`));
    const asked = await settled(way);
    const next = await sameFiles(a);
    await vi.waitFor(() => {
      expect(next.service.pendingRemovals()).toEqual([]);
    });
    expect(way.connections).toBe(asked);
    expect(await readFile(keyFilePath(a.home, `coupling:${hostId}`))).toEqual(written);
    expect(await securityFile(a.home)).toMatchObject({ couplings: [], pendingRemovals: [] });
  });

  it('a key store that does not work: the removal waits for it', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    const blocked = await sameFiles(a, { activate: false });
    a.keyStore.setAvailable(false);
    await blocked.service.activate(CONTROL);
    await blocked.waitFor(hostId, 'unreachable');
    expect(await hostCommand(blocked, { name: 'hosts.remove', hostId })).toEqual({ peerNotified: false });
    await vi.waitFor(() => {
      expect(blocked.service.pendingRemovals()[0]?.lastError?.code).toBe('REMOTE_KEYSTORE_UNAVAILABLE');
    });
    expect(peerOf(b)).not.toBeNull();
    a.keyStore.setAvailable(true);
    await vi.waitFor(
      () => {
        expect(peerOf(b)).toBeNull();
      },
      { timeout: 5_000 },
    );
  });

  it('a crash between the two files: the removal is finished at the next start', async () => {
    const { a, b, hostId } = await coupled();
    const hosts = await readFile(path.join(a.home, HOSTS_FILE), 'utf8');
    await b.offline();
    await a.waitFor(hostId, 'unreachable');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    await a.close();
    // hosts-security.json was written, hosts.json not yet
    await writeFile(path.join(a.home, HOSTS_FILE), hosts);
    const next = await sameFiles(a);
    expect(next.service.list()).toEqual([]);
    expect(next.service.pendingRemovals()).toMatchObject([{ hostId }]);
    expect(await hostsFile(a.home)).toEqual([]);
    await b.online();
    await vi.waitFor(
      () => {
        expect(peerOf(b)).toBeNull();
      },
      { timeout: 5_000 },
    );
  });

  it('a crash after the key went: the rest goes at the next start', async () => {
    const { a, b, hostId } = await coupled();
    await b.offline();
    await a.waitFor(hostId, 'unreachable');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    await a.close();
    await rm(keyFilePath(a.home, `coupling:${hostId}`));
    const next = await sameFiles(a);
    await vi.waitFor(() => {
      expect(next.service.pendingRemovals()).toEqual([]);
    });
    expect(await securityFile(a.home)).toMatchObject({ couplings: [], pendingRemovals: [] });
    expect(next.service.couplings()).toBe(0);
  });

  it('a pending removal that belongs to an older coupling of the entry is dropped, the entry stays', async () => {
    const { a, b, hostId } = await coupled();
    const before = await securityFile(a.home);
    await b.offline();
    await a.waitFor(hostId, 'unreachable');
    const hosts = await readFile(path.join(a.home, HOSTS_FILE), 'utf8');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    await a.close();
    const file = await securityFile(a.home);
    const stale = file.pendingRemovals.map((removal) => ({ ...removal, ownPin: 'e'.repeat(96) }));
    await writeFile(path.join(a.home, HOSTS_FILE), hosts);
    await writeFile(
      path.join(a.home, HOSTS_SECURITY_FILE),
      JSON.stringify({ ...before, pendingRemovals: stale }),
    );
    await b.online();
    const next = await sameFiles(a);
    await next.waitFor(hostId, 'connected');
    expect((await securityFile(a.home)).pendingRemovals).toEqual([]);
    expect(peerOf(b)).not.toBeNull();
  });

  it('nothing is half removed when a file cannot be written', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    await b.offline();
    const failing = { security: false, hosts: false };
    const next = await sameFiles(a, {
      store: createHostsStore({
        home: a.home,
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: (file, data) =>
            failing.hosts ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data),
        },
      }),
      securityStore: createHostsSecurityStore({
        home: a.home,
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: (file, data) =>
            failing.security ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data),
        },
      }),
    });
    await next.waitFor(hostId, 'unreachable');
    failing.security = true;
    const first = await rejection(hostCommand(next, { name: 'hosts.remove', hostId }));
    expect(first.error).toEqual({ code: 'STORE_WRITE_FAILED', params: { file: HOSTS_SECURITY_FILE } });
    failing.security = false;
    failing.hosts = true;
    const second = await rejection(hostCommand(next, { name: 'hosts.remove', hostId }));
    expect(second.error).toEqual({ code: 'STORE_WRITE_FAILED', params: { file: HOSTS_FILE } });
    failing.hosts = false;
    expect(next.service.list()).toHaveLength(1);
    expect(next.service.pendingRemovals()).toEqual([]);
    expect(next.service.couplings()).toBe(1);
    await b.online();
    await next.waitFor(hostId, 'connected');
    expect((await securityFile(a.home)).pendingRemovals).toEqual([]);
  });

  it('an end that cannot be written is repeated', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    await b.offline();
    const failing = { on: false };
    const next = await sameFiles(a, {
      securityStore: createHostsSecurityStore({
        home: a.home,
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: (file, data) =>
            failing.on ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data),
        },
      }),
    });
    await next.waitFor(hostId, 'unreachable');
    await hostCommand(next, { name: 'hosts.remove', hostId });
    failing.on = true;
    await b.online();
    await vi.waitFor(
      () => {
        expect(peerOf(b)).toBeNull();
      },
      { timeout: 5_000 },
    );
    await sleep(300);
    expect(next.service.pendingRemovals()).toHaveLength(1);
    failing.on = false;
    await vi.waitFor(
      () => {
        expect(next.service.pendingRemovals()).toEqual([]);
      },
      { timeout: 5_000 },
    );
    expect(await securityFile(a.home)).toMatchObject({ couplings: [], pendingRemovals: [] });
  });

  it('at most as many as computers fit in the list', async () => {
    const { a, b, hostId } = await coupled();
    await a.close();
    const file = await securityFile(a.home);
    const full = Array.from({ length: LIMITS.hostsMax }, (_, index) => ({
      hostId: `old-${String(index)}`,
      name: 'PC',
      address: TEST_HOST,
      port: 1,
      ownPin: index.toString(16).padStart(96, 'a'),
      peerPin: 'b'.repeat(96),
      peerCertificate: 'AAAA',
      authKey: 'AAAA',
      reason: 'removed',
      removedAt: new Date().toISOString(),
      until: new Date(Date.now() + DAY_MS).toISOString(),
    }));
    await writeFile(
      path.join(a.home, HOSTS_SECURITY_FILE),
      JSON.stringify({ ...file, pendingRemovals: full }),
    );
    for (const { hostId: id } of full) {
      await createIdentityStore({ home: a.home, keyStore: a.keyStore }).create(`coupling:${id}`);
    }
    await b.offline();
    a.keyStore.setAvailable(false);
    const next = await sameFiles(a);
    await next.waitFor(hostId, 'unreachable');
    const refused = await rejection(hostCommand(next, { name: 'hosts.remove', hostId }));
    expect(refused.error).toEqual({ code: 'VALIDATION_FAILED', params: { reason: 'limit' } });
    expect(next.service.list()).toHaveLength(1);
    a.keyStore.setAvailable(true);
  });
});

describe('sealing (§B.15.5: no second process of this home while this one still talks)', () => {
  it('ends every connection at once, also half-open ones, and lets nothing new begin', async () => {
    const { a, b, hostId, way } = await gated();
    const window = await a.service.forwarder.connectWindow(hostId);
    const closed = new Promise((resolve) => window.once('close', resolve));
    expect(b.harness.service.connectionCounts().peer).toBeGreaterThan(0);
    // a window that is just connecting, and a queue that hangs
    const opening = a.service.forwarder.connectWindow(hostId).catch((error: unknown) => error);
    a.service.seal();
    expect(a.service.windowCount(hostId)).toBe(0);
    await closed;
    expect(await opening).toBeInstanceOf(HostForwarderError);
    await vi.waitFor(() => {
      expect(b.harness.service.connectionCounts().peer).toBe(0);
    });
    const before = await settled(way);
    const refused = await a.service.forwarder.connectWindow(hostId).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(HostForwarderError);
    await hostCommand(a, { name: 'hosts.reconnect', hostId }).catch(() => undefined);
    await sleep(400);
    expect(way.connections).toBe(before);
    expect(peerOf(b)).not.toBeNull();
    await a.service.deactivate();
    await a.service.activate(CONTROL);
    await sleep(200);
    expect(way.connections).toBe(before);
  });

  it('connections in the middle of their set-up end, too: watcher, pending removal, taken-back pairing', async () => {
    const { open, port } = await silent();
    const { a, b, hostId, way } = await gated();

    way.turn(port);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    // One, or two when the link had just tried again by itself.
    await expect.poll(() => open.size).toBeGreaterThan(0);
    a.service.seal();
    await expect.poll(() => open.size).toBe(0);
    await a.close();

    way.turn(null);
    const second = await sameFiles(a);
    await second.waitFor(hostId, 'unreachable');
    await hostCommand(second, { name: 'hosts.remove', hostId });
    way.turn(port);
    await expect.poll(() => open.size).toBe(1);
    second.service.seal();
    await expect.poll(() => open.size).toBe(0);
    await second.close();

    const other = await gate(b.port());
    const third = await control({
      securityStore: createHostsSecurityStore({
        home: await makeTempHome('wp122-fail-'),
        retryDelaysMs: [],
        fs: {
          ...nodeFsOps,
          writeFile: () => {
            other.turn(port);
            return Promise.reject(new Error('disk full'));
          },
        },
      }),
    });
    const adding = rejection(
      hostCommand(third, {
        name: 'hosts.add',
        address: TEST_HOST,
        port: other.port,
        code: await b.code(),
        displayName: 'PC C',
      }),
    );
    await expect.poll(() => open.size).toBe(1);
    third.service.seal();
    await expect.poll(() => open.size).toBe(0);
    expect((await adding).error.code).toBe('STORE_WRITE_FAILED');
  });

  it('a pairing that cannot be written down is taken back on both sides', async () => {
    const b = await sharing();
    const a = await control({
      securityStore: createHostsSecurityStore({
        home: await makeTempHome('wp122-fail-'),
        retryDelaysMs: [],
        fs: { ...nodeFsOps, writeFile: () => Promise.reject(new Error('disk full')) },
      }),
    });
    const failed = await rejection(a.add(b));
    expect(failed.error).toEqual({ code: 'STORE_WRITE_FAILED', params: { file: HOSTS_SECURITY_FILE } });
    expect(a.service.list()).toEqual([]);
    expect(a.service.couplings()).toBe(0);
    expect(existsSync(keyFilePath(a.home, 'coupling:pc-b'))).toBe(false);
    expect(peerOf(b)).toBeNull();
    // taking it back is no misuse and not a report
    expect(await shareEvents(b, 'misuse')).toEqual([]);
  });

  it('a new process right after sealing is no copy, even when the old one never finished closing', async () => {
    const { a, b, hostId } = await coupled();
    a.service.seal();
    const next = await sameFiles(a);
    await next.waitFor(hostId, 'connected');
    await sleep(500);
    expect(hostOf(next, hostId).status).toBe('connected');
    expect(await shareEvents(b, 'misuse')).toEqual([]);
  });

  it('pending removals end, too', async () => {
    const { a, b, hostId, way } = await gated();
    way.turn(null);
    await hostCommand(a, { name: 'hosts.reconnect', hostId });
    await a.waitFor(hostId, 'unreachable');
    await hostCommand(a, { name: 'hosts.remove', hostId });
    a.service.seal();
    const before = await settled(way);
    way.turn(b.port());
    await sleep(500);
    expect(way.connections).toBe(before);
    // a late role switch does not bring them back
    await a.service.deactivate();
    await a.service.activate(CONTROL);
    await sleep(300);
    expect(way.connections).toBe(before);
    expect(peerOf(b)).not.toBeNull();
  });
});
