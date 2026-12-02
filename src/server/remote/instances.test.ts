/**
 * WP-121 (docs/wp/WP-76.md §B.15.5, §B.15.6): detection of a copied controlling computer on the sharing
 * side – over real connections (handshake, proof, HTTP). First what must never delete the coupling.
 */
import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { connect as connectTcp, type Socket } from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { connect as connectTls } from 'node:tls';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { REMOTE_HEADERS, REMOTE_PATHS, REMOTE_REASON_MISUSE } from '@shared/http';
import type { RemoteEvent, RemoteSecurityFile } from '@shared/model';
import { WS_CLOSE } from '@shared/protocol';
import { nodeFsOps, type FsOps } from '../lib/fs';
import { PROOF_BYTES, connectionTranscript, proofMessage } from '../secure/connectionProof';
import { generateIdentity } from '../secure/identity';
import { createMemoryKeyStore } from '../secure/memoryKeyStore';
import { REMOTE_WS_CLIENT_OPTIONS, type PinnedAgent } from '../secure/pinnedAgent';
import { TEST_HOST, identityCredentials } from '../secure/testKit';
import { TLS_PROFILE } from '../secure/tlsProfile';
import { REMOTE_DIR } from './eventLog';
import { instanceIdOf } from './instances';
import { REMOTE_LIMITS } from './limits';
import { SECURITY_FILE, createRemoteSecurityStore } from './securityStore';
import {
  OPEN_LIMITS,
  SHARE_CONFIG,
  TEST_VERSION,
  agentHeaders,
  agentRequest,
  newInstance,
  startHarness,
  type Harness,
  type HttpAnswer,
  type Paired,
} from './testKit';

const harnesses: Harness[] = [];
const sockets: (Socket | Duplex)[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const harness of harnesses.splice(0)) await harness.close();
});

async function harness(options: Parameters<typeof startHarness>[0] = {}): Promise<Harness> {
  const started = await startHarness(options);
  harnesses.push(started);
  return started;
}

async function events(h: Harness): Promise<RemoteEvent[]> {
  const result = (await h.command({ name: 'remoteAccess.events', onlyRejected: false })) as {
    events: RemoteEvent[];
  };
  return result.events;
}

const health = (agent: PinnedAgent, h: Harness): Promise<HttpAnswer> =>
  agentRequest(agent, h.port(), REMOTE_PATHS.health);

/** 200 / 403 … or `cut` when the connection ended without an answer. */
async function status(agent: PinnedAgent, h: Harness): Promise<number | 'cut'> {
  return health(agent, h).then(
    (answer) => answer.status,
    () => 'cut',
  );
}

/** A proven connection (handshake and proof) that sent nothing yet. */
async function proven(agent: PinnedAgent, h: Harness): Promise<Duplex> {
  const socket = await new Promise<Duplex>((resolve, reject) => {
    agent.createConnection({ host: TEST_HOST, port: h.port() }, (error, stream) => {
      if (error === null) resolve(stream);
      else reject(error);
    });
  });
  socket.on('error', () => undefined);
  sockets.push(socket);
  return socket;
}

const CRLF = '\r\n';

function requestText(headers: Record<string, string>, target = REMOTE_PATHS.health as string): string {
  const lines = Object.entries({ host: TEST_HOST, ...headers }).map(([name, value]) => `${name}: ${value}`);
  return [`GET ${target} HTTP/1.1`, ...lines, '', ''].join(CRLF);
}

/** Everything that comes back until the socket closes or `ms` passed. */
function received(socket: Duplex, ms = 3_000): Promise<{ text: string; closed: boolean }> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const done = (closed: boolean): void => {
      clearTimeout(timer);
      resolve({ text: Buffer.concat(chunks).toString('utf8'), closed });
    };
    const timer = setTimeout(() => {
      done(false);
    }, ms);
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    if (socket.destroyed) done(true);
    else
      socket.once('close', () => {
        done(true);
      });
  });
}

/** A TLS connection with the key of the coupling; `send` writes what stands in for the proof. */
function withKey(
  h: Harness,
  paired: Paired,
  send: (transcript: Buffer) => Buffer | null,
): Promise<{ received: number }> {
  return new Promise((resolve) => {
    let bytes = 0;
    const socket = connectTls({
      ...TLS_PROFILE,
      ...identityCredentials(paired.identity),
      host: TEST_HOST,
      port: h.port(),
      servername: '',
      rejectUnauthorized: false,
    });
    sockets.push(socket);
    socket.once('secureConnect', () => {
      const data = send(connectionTranscript(socket, 'client'));
      if (data !== null) socket.write(data);
    });
    socket.on('data', (chunk: Buffer) => (bytes += chunk.length));
    socket.on('error', () => undefined);
    socket.once('close', () => {
      resolve({ received: bytes });
    });
  });
}

const randomProof = (): Buffer => Buffer.concat([Buffer.from('PXC1'), randomBytes(48)]);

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

/** The harness with the stop-work hook and a file system whose next write can be held or fail. */
async function watched(options: Parameters<typeof startHarness>[0] = {}) {
  const stopWork = vi.fn();
  const base = await startHarness({ activate: false });
  await base.close();
  const control = { fail: false };
  let gate: Promise<void> | null = null;
  let open: () => void = () => undefined;
  const fs: FsOps = {
    ...nodeFsOps,
    writeFile: async (file, data) => {
      if (gate !== null) await gate;
      if (control.fail) throw new Error('disk full');
      await nodeFsOps.writeFile(file, data);
    },
  };
  const securityStore = createRemoteSecurityStore({ home: base.home, fs, retryDelaysMs: [] });
  const h = await harness({ home: base.home, stopWork, securityStore, ...options });
  return {
    h,
    stopWork,
    control,
    hold: (): void => {
      gate = new Promise((resolve) => {
        open = () => {
          gate = null;
          resolve();
        };
      });
    },
    release: (): void => {
      open();
    },
  };
}

async function securityFile(h: Harness): Promise<RemoteSecurityFile> {
  return JSON.parse(
    await readFile(path.join(h.home, REMOTE_DIR, SECURITY_FILE), 'utf8'),
  ) as RemoteSecurityFile;
}

async function expectIntact(h: Harness, paired: Paired, stopWork?: ReturnType<typeof vi.fn>): Promise<void> {
  expect(h.service.state()?.peer?.name).toBe('PC-A');
  expect((await events(h)).map((event) => event.kind)).not.toContain('misuse');
  expect(h.service.state()?.notices).toEqual([]);
  if (stopWork !== undefined) expect(stopWork).not.toHaveBeenCalled();
  expect(await status(h.agent(paired), h)).toBe(200);
}

describe('what never deletes the coupling (§B.15.6)', () => {
  it('anonymous connections of every kind, also with 52 bytes of proof', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const foreign = generateIdentity('coupling:pc-x');
    for (const credentials of [{}, identityCredentials(foreign)]) {
      await new Promise<void>((resolve) => {
        const socket = connectTls({
          ...TLS_PROFILE,
          ...credentials,
          host: TEST_HOST,
          port: h.port(),
          servername: '',
          rejectUnauthorized: false,
        });
        sockets.push(socket);
        socket.on('error', () => undefined);
        socket.write(randomProof());
        socket.once('close', () => {
          resolve();
        });
      });
    }
    await expectIntact(h, paired, stopWork);
  });

  it('a proof with a secret of zero bytes (2.1.0 during its shutdown) is refused and logged', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const result = await withKey(h, paired, (transcript) =>
      proofMessage(Buffer.alloc(48), 'initiator', transcript),
    );
    expect(result.received).toBe(0);
    expect((await events(h)).find((event) => event.kind === 'proof_failed')?.detail).toBe('zero_key');
    await expectIntact(h, paired, stopWork);
  });

  it('a proof that is too short, too long or too late', async () => {
    const { h, stopWork } = await watched({ limits: { ...OPEN_LIMITS, proofTimeoutMs: 150 } });
    const paired = await h.pair();
    await withKey(h, paired, () => randomProof().subarray(0, PROOF_BYTES - 1));
    await withKey(h, paired, () => Buffer.concat([randomProof(), Buffer.from('x')]));
    await withKey(h, paired, () => null);
    const details = (await events(h)).filter((event) => event.kind === 'proof_failed');
    expect(new Set(details.map((event) => event.detail))).toEqual(new Set(['timeout', 'excess']));
    await expectIntact(h, paired, stopWork);
  });

  it('a wrong proof whose coupling changed before it was complete', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const proof = randomProof();
    const done = withKey(h, paired, () => proof.subarray(0, PROOF_BYTES - 1));
    const socket = sockets.at(-1) as Duplex;
    await new Promise<void>((resolve) => {
      socket.once('secureConnect', () => {
        resolve();
      });
    });
    // Let the server classify it, then change the coupling (new generation).
    await new Promise((resolve) => setTimeout(resolve, 50));
    await h.command({ name: 'remoteAccess.setPeerLevel', level: 'manage' });
    socket.write(proof.subarray(PROOF_BYTES - 1));
    await done;
    await expectIntact(h, paired, stopWork);
  });

  it('the controlling computer restarts again and again', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    for (let i = 0; i < 4; i += 1) {
      const agent = h.agent(paired, newInstance());
      expect(await status(agent, h)).toBe(200);
      await openWs(h, agent);
      agent.destroy();
    }
    await expectIntact(h, paired, stopWork);
    expect((await securityFile(h)).coupling?.instances).toHaveLength(5);
  });

  it('a late first request of a dead process: refused, noted as ended, no misuse', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const old = newInstance();
    const early = await proven(h.agent(paired, old), h);
    expect(await status(h.agent(paired), h)).toBe(200);
    const answer = received(early);
    early.write(requestText({ ...agentHeaders(h.agent(paired, old)) }));
    expect(await answer).toEqual({ text: '', closed: true });
    // Noted before the living one, which stays current.
    const ids = (await securityFile(h)).coupling?.instances.map((entry) => entry.id);
    expect(ids).toEqual([instanceIdOf(old), instanceIdOf(paired.instance)]);
    await expectIntact(h, paired, stopWork);
  });

  it('a request of the ended process on a connection from before its end', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const old = newInstance();
    const oldAgent = h.agent(paired, old);
    expect(await status(oldAgent, h)).toBe(200);
    // Proven before the new process comes, its first request arrives after it.
    const early = await proven(oldAgent, h);
    expect(await status(h.agent(paired), h)).toBe(200);
    const answer = received(early);
    early.write(requestText(agentHeaders(oldAgent)));
    expect((await answer).text).toBe('');
    await expectIntact(h, paired, stopWork);
  });

  it('a missing, malformed or changed process value ends only that socket and is no contact', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const before = h.service.state()?.peer?.lastSeenAt ?? null;
    const versions = {
      [REMOTE_HEADERS.version]: TEST_VERSION,
      [REMOTE_HEADERS.protocol]: agentHeaders(h.agent(paired))[REMOTE_HEADERS.protocol] ?? '',
    };
    const wrong: Record<string, string>[] = [
      {},
      { [REMOTE_HEADERS.instance]: 'short' },
      { [REMOTE_HEADERS.instance]: `${newInstance()}, ${newInstance()}` },
    ];
    for (const extra of wrong) {
      const socket = await proven(h.agent(paired), h);
      const answer = received(socket);
      socket.write(requestText({ ...versions, ...extra }, '/remote/v1/blob/x'));
      expect(await answer).toEqual({ text: '', closed: true });
    }
    expect(h.service.state()?.peer?.lastSeenAt ?? null).toBe(before);
    // A different one later on the same socket: the first request still answers, then it ends.
    const socket = await proven(h.agent(paired), h);
    const answer = received(socket);
    socket.write(requestText(agentHeaders(h.agent(paired))));
    await new Promise((resolve) => setTimeout(resolve, 100));
    socket.write(
      requestText({ ...versions, [REMOTE_HEADERS.instance]: newInstance() }, '/remote/v1/blob/other'),
    );
    const result = await answer;
    expect(result.closed).toBe(true);
    expect(result.text.match(/HTTP\/1\.1/gu)).toHaveLength(1);
    expect(h.blobHits).toEqual([]);
    await expectIntact(h, paired, stopWork);
  });

  it('a process that cannot be written: refused, nothing reached a handler, works again later', async () => {
    const { h, stopWork, control } = await watched();
    const paired = await h.pair();
    control.fail = true;
    await expect(agentRequest(h.agent(paired), h.port(), '/remote/v1/blob/x')).rejects.toThrow();
    await expect(openWs(h, h.agent(paired))).rejects.toThrow();
    expect(h.blobHits).toEqual([]);
    expect(h.hub.sockets).toEqual([]);
    control.fail = false;
    await expectIntact(h, paired, stopWork);
  });
});

describe('admission of a process (§B.15.5)', () => {
  it('nothing has an effect before the process is written', async () => {
    const { h, hold, release } = await watched();
    const paired = await h.pair();
    hold();
    const agent = h.agent(paired);
    const answer = agentRequest(agent, h.port(), '/remote/v1/blob/first');
    const ws = openWs(h, agent);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(h.blobHits).toEqual([]);
    expect(h.hub.sockets).toEqual([]);
    expect(h.service.state()?.peer?.lastSeenAt).toBeNull();
    release();
    expect((await answer).status).toBe(200);
    expect(h.blobHits).toEqual(['first']);
    await ws;
    expect(h.hub.sockets).toHaveLength(1);
    expect(h.service.state()?.peer?.lastSeenAt).not.toBeNull();
  });

  it('several requests on one socket before the admission all wait for the one verdict', async () => {
    const { h, hold, release } = await watched();
    const paired = await h.pair();
    hold();
    const socket = await proven(h.agent(paired), h);
    const headers = agentHeaders(h.agent(paired));
    const answer = received(socket, 1_500);
    socket.write(requestText(headers, '/remote/v1/blob/a') + requestText(headers, '/remote/v1/blob/b'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(h.blobHits).toEqual([]);
    release();
    expect((await answer).text.match(/HTTP\/1\.1 200/gu)).toHaveLength(2);
    expect(h.blobHits).toEqual(['a', 'b']);
    expect((await securityFile(h)).coupling?.instances).toHaveLength(1);
  });

  it('revoking during the admission: nothing runs, the process stays in the archive', async () => {
    const { h, hold, release } = await watched();
    const paired = await h.pair();
    hold();
    const answer = agentRequest(h.agent(paired), h.port(), '/remote/v1/blob/x').then(
      () => 'answered',
      () => 'cut',
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const unpaired = h.command({ name: 'remoteAccess.unpair' });
    expect(h.service.state()?.peer).toBeNull();
    release();
    await unpaired;
    expect(await answer).toBe('cut');
    expect(h.blobHits).toEqual([]);
    await expect.poll(async () => (await securityFile(h)).coupling).toBeNull();
  });

  it('a new process takes over: the connections of the previous one end, health names both', async () => {
    const { h } = await watched();
    const paired = await h.pair();
    const first = await openWs(h, h.agent(paired));
    const closed = closeOf(first);
    const second = h.agent(paired, newInstance());
    const answer = await health(second, h);
    expect(answer.status).toBe(200);
    await closed;
    const { coupling } = JSON.parse(answer.body) as { coupling: { instances: { id: string }[] } };
    expect(coupling.instances.map((entry) => entry.id)[0]).toBe(instanceIdOf(paired.instance));
    expect(coupling.instances).toHaveLength(2);
    await expect.poll(() => h.service.connectionCounts().peer).toBeLessThanOrEqual(1);
  });

  it('a new process finds the places of the previous one free, even when it took them all', async () => {
    const { h, stopWork } = await watched({ limits: { ...OPEN_LIMITS, peerSockets: 2 } });
    const paired = await h.pair();
    const first = h.agent(paired);
    const windows = [await openWs(h, first), await openWs(h, first)];
    const closed = windows.map((ws) => closeOf(ws));
    expect(await status(h.agent(paired, newInstance()), h)).toBe(200);
    await Promise.all(closed);
    expect((await events(h)).map((event) => event.kind)).not.toContain('rate_limited');
    expect(stopWork).not.toHaveBeenCalled();
    expect(h.service.state()?.peer).not.toBeNull();
  });

  it('at most 8 connections without a process wait: the oldest gives way', async () => {
    const { h, stopWork } = await watched({ limits: { ...OPEN_LIMITS, peerWaiting: 8 } });
    const paired = await h.pair();
    const agent = h.agent(paired);
    const waiting: Duplex[] = [];
    for (let i = 0; i < 9; i += 1) waiting.push(await proven(agent, h));
    await expect.poll(() => waiting[0]?.destroyed).toBe(true);
    expect(waiting.slice(1).every((socket) => !socket.destroyed)).toBe(true);
    await expectIntact(h, paired, stopWork);
  });

  it('the token of a new process is never given back: a quick change of processes is throttled', async () => {
    const { h } = await watched({
      limits: {
        ...OPEN_LIMITS,
        perAddressBurst: REMOTE_LIMITS.perAddressBurst,
        perAddressPerMinute: REMOTE_LIMITS.perAddressPerMinute,
      },
    });
    const paired = await h.pair();
    const outcomes: (number | 'cut')[] = [];
    for (let i = 0; i < 8; i += 1) {
      const agent = h.agent(paired, newInstance());
      outcomes.push(await status(agent, h));
      agent.destroy();
    }
    // Burst 5, one of them for the pairing.
    expect(outcomes.filter((outcome) => outcome === 200).length).toBeLessThanOrEqual(5);
    expect((await events(h)).map((event) => event.kind)).toContain('rate_limited');
    // The connections of one process cost nothing in the long run.
    const same = await watched({
      limits: { ...OPEN_LIMITS, perAddressBurst: 3, perAddressPerMinute: 1 },
    });
    const again = await same.h.pair();
    for (let i = 0; i < 6; i += 1) {
      const agent = same.h.agent(again);
      expect(await status(agent, same.h)).toBe(200);
      agent.destroy();
    }
  });
});

describe('two living processes (§B.15.5, §B.15.6)', () => {
  async function expectMisuse(h: Harness, reason: string, stopWork: ReturnType<typeof vi.fn>): Promise<void> {
    expect(h.service.state()?.peer).toBeNull();
    expect(stopWork).toHaveBeenCalledTimes(1);
    expect((await events(h)).find((event) => event.kind === 'misuse')).toMatchObject({
      detail: reason,
      rejected: true,
      claimedName: 'PC-A',
    });
    expect(h.service.state()?.notices).toMatchObject([{ kind: 'misuse', detail: reason, name: 'PC-A' }]);
    expect(h.hub.closed.at(-1)).toBe(WS_CLOSE.HOST_REVOKED);
    expect(h.hub.reasons.at(-1)).toBe('misuse');
    await expect.poll(async () => (await securityFile(h)).coupling).toBeNull();
  }

  it('the ended process comes back on a new connection → misuse; it gets the reason', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const real = h.agent(paired);
    const copy = h.agent(paired, newInstance());
    expect(await status(real, h)).toBe(200);
    expect(await status(copy, h)).toBe(200);
    const ws = await openWs(h, copy);
    const closed = closeOf(ws);
    const answer = await health(h.agent(paired), h);
    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.body)).toEqual({ code: 'HOST_REVOKED', params: { reason: 'misuse' } });
    expect(await closed).toEqual({ code: WS_CLOSE.HOST_REVOKED, reason: 'misuse' });
    await expectMisuse(h, 'two_instances', stopWork);
    // Nothing of the coupling is left: both are refused after the handshake, the processes are archived.
    expect(await status(h.agent(paired), h)).toBe('cut');
    expect((await securityFile(h)).archived.at(-1)?.coupling.instances).toHaveLength(2);
  });

  it('also when the copy came over a connection that was accepted first', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const copy = h.agent(paired, newInstance());
    const early = await proven(copy, h);
    expect(await status(h.agent(paired), h)).toBe(200);
    early.write(requestText(agentHeaders(copy)));
    await received(early);
    expect(h.service.state()?.peer?.name).toBe('PC-A');
    expect(await status(h.agent(paired, agentHeaders(copy)[REMOTE_HEADERS.instance]), h)).toBe(403);
    await expectMisuse(h, 'two_instances', stopWork);
  });

  it('also after a restart of the sharing computer', async () => {
    const keyStore = createMemoryKeyStore();
    const first = await harness({ keyStore });
    const paired = await first.pair();
    const copy = newInstance();
    expect(await status(first.agent(paired), first)).toBe(200);
    expect(await status(first.agent(paired, copy), first)).toBe(200);
    await first.close();
    const stopWork = vi.fn();
    const h = await harness({ home: first.home, keyStore, stopWork });
    // The current one goes on as usual, the ended one is a second living process.
    expect(await status(h.agent(paired, copy), h)).toBe(200);
    expect(await status(h.agent(paired), h)).toBe(403);
    await expectMisuse(h, 'two_instances', stopWork);
  });

  it('also over a restart of the listener (accept numbers never start again)', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    expect(await status(h.agent(paired), h)).toBe(200);
    expect(await status(h.agent(paired, newInstance()), h)).toBe(200);
    await h.service.deactivate();
    await h.service.activate(SHARE_CONFIG);
    expect(await status(h.agent(paired), h)).toBe(403);
    await expectMisuse(h, 'two_instances', stopWork);
  });

  it('two new processes at the same time: one is current, the other one is recognized', async () => {
    const { h, stopWork, hold, release } = await watched();
    const paired = await h.pair();
    const agents = [h.agent(paired, newInstance()), h.agent(paired, newInstance())] as const;
    hold();
    const answers = [status(agents[0], h), status(agents[1], h)] as const;
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    const results = [await answers[0], await answers[1]];
    expect(results).toContain(200);
    expect(h.service.state()?.peer?.name).toBe('PC-A');
    // Both go on: at the latest with the next connection of each it is clear.
    const next = [await status(agents[0], h), await status(agents[1], h), await status(agents[0], h)];
    expect(next).toContain(403);
    await expectMisuse(h, 'two_instances', stopWork);
  });

  it('a complete wrong proof with the right key → misuse, whatever its prefix', async () => {
    for (const proof of [randomProof(), randomBytes(PROOF_BYTES)]) {
      const { h, stopWork } = await watched();
      const paired = await h.pair();
      const ws = await openWs(h, h.agent(paired));
      const closed = closeOf(ws);
      const result = await withKey(h, paired, () => proof);
      expect(result.received).toBe(0);
      expect(await closed).toEqual({ code: WS_CLOSE.HOST_REVOKED, reason: 'misuse' });
      await expectMisuse(h, 'wrong_secret', stopWork);
    }
  });

  it('a report of the controlling computer → misuse, answered after it is written', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    expect(await status(h.agent(paired), h)).toBe(200);
    const answer = await agentRequest(h.agent(paired), h.port(), REMOTE_PATHS.peerSelf, {
      method: 'DELETE',
      headers: { [REMOTE_HEADERS.reason]: REMOTE_REASON_MISUSE },
    });
    expect(answer.status).toBe(200);
    await expectMisuse(h, 'reported', stopWork);
  });

  it('a hub window still gets its close frame, but nothing it sends counts any more', async () => {
    const { h } = await watched();
    const paired = await h.pair();
    const agent = h.agent(paired);
    const ws = await openWs(h, agent);
    const messages: string[] = [];
    ws.on('message', (data: Buffer) => messages.push(data.toString('utf8')));
    const closed = closeOf(ws);
    const unpaired = h.command({ name: 'remoteAccess.unpair' });
    ws.send('after the end');
    await unpaired;
    expect((await closed).code).toBe(WS_CLOSE.HOST_REVOKED);
    expect(messages).toEqual([]);
    await expect.poll(() => h.service.connectionCounts().peer).toBe(0);
  });

  it('a window that never answers the close frame is cut after 500 ms', async () => {
    const { h } = await watched({ limits: { ...OPEN_LIMITS, closeLingerMs: 100 } });
    const paired = await h.pair();
    const ws = await openWs(h, h.agent(paired));
    ws.pause();
    await h.command({ name: 'remoteAccess.unpair' });
    await expect.poll(() => h.service.connectionCounts().peer).toBe(0);
    ws.resume();
  });

  it('DELETE peer/self works without version and process – and only exactly it', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const agent = h.agent(paired);
    const query = await proven(agent, h);
    const refused = received(query);
    query.write([`DELETE ${REMOTE_PATHS.peerSelf}?x=1 HTTP/1.1`, `host: ${TEST_HOST}`, '', ''].join(CRLF));
    expect((await refused).text).toContain('409');
    expect(h.service.state()?.peer?.name).toBe('PC-A');
    const socket = await proven(agent, h);
    const answer = received(socket);
    socket.write([`DELETE ${REMOTE_PATHS.peerSelf} HTTP/1.1`, `host: ${TEST_HOST}`, '', ''].join(CRLF));
    expect((await answer).text).toContain('HTTP/1.1 200');
    expect(h.service.state()?.peer).toBeNull();
    expect(stopWork).not.toHaveBeenCalled();
    expect(h.service.state()?.notices).toMatchObject([{ kind: 'removed_remotely' }]);
  });
});

describe('secrets (§B.15.9)', () => {
  it('neither s nor kAuth reach the files or the state; only c is stored', async () => {
    const { h } = await watched();
    const paired = await h.pair();
    expect(await status(h.agent(paired), h)).toBe(200);
    const needles = [paired.instance, paired.authKey.toString('base64'), paired.authKey.toString('hex')];
    const files: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const target = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(target);
        else files.push(await readFile(target, 'utf8'));
      }
    };
    await walk(h.home);
    const state = JSON.stringify(h.service.state());
    for (const needle of needles) {
      expect(files.some((text) => text.includes(needle))).toBe(false);
      expect(state.includes(needle)).toBe(false);
    }
    expect(files.some((text) => text.includes(instanceIdOf(paired.instance)))).toBe(true);
  });

  it('a raw TCP connection without a handshake costs nothing but its place', async () => {
    const { h, stopWork } = await watched();
    const paired = await h.pair();
    const socket = connectTcp({ host: TEST_HOST, port: h.port() });
    sockets.push(socket);
    socket.on('error', () => undefined);
    socket.write(randomBytes(64));
    await received(socket);
    await expectIntact(h, paired, stopWork);
  });
});
