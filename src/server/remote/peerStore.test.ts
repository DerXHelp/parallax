import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RemotePeerRecord } from '@shared/model';
import { makeTempHome } from '../http/testServer';
import { nodeFsOps, type FsOps } from '../lib/fs';
import { generateIdentity } from '../secure/identity';
import { StoreVersionTooNewError } from '../store/jsonStore';
import { REMOTE_DIR } from './eventLog';
import { PEER_FILE, PeerSupersededError, createPeerStore } from './peerStore';

function record(name = 'PC-A'): RemotePeerRecord {
  const identity = generateIdentity('coupling:pc-a');
  return {
    name,
    pin: identity.pin,
    certificate: identity.certificateDer.toString('base64'),
    authKey: Buffer.from('ciphertext-of-kauth').toString('base64'),
    level: 'control',
    pairedAt: '2026-11-18T10:00:00.000Z',
    lastSeenAt: null,
    lastAddress: '10.0.0.5',
  };
}

async function setup() {
  const home = await makeTempHome('wp78a-peer-');
  const control = { failWrites: false };
  const fs: FsOps = {
    ...nodeFsOps,
    writeFile: (file, data) =>
      control.failWrites ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data),
  };
  const make = () => createPeerStore({ home, fs, retryDelaysMs: [], debounceMs: 20 });
  const store = make();
  await store.load();
  const file = path.join(home, REMOTE_DIR, PEER_FILE);
  await mkdir(path.dirname(file), { recursive: true });
  const read = async () =>
    JSON.parse(await readFile(file, 'utf8')) as { peer: RemotePeerRecord | null; revoked: string[] };
  return { home, control, make, store, file, read };
}

describe('peer store (§B.7 step 7.3, §B.8)', () => {
  it('stores the one coupling and loads it again', async () => {
    const { make, store, read } = await setup();
    const peer = record();
    await store.set(peer);
    expect(store.get()).toEqual(peer);
    expect((await read()).peer).toEqual(peer);
    const again = make();
    await again.load();
    expect(again.get()).toEqual(peer);
  });

  it('a failed write on set() stores nothing (memory and file unchanged)', async () => {
    const { control, store, read } = await setup();
    const first = record('first');
    await store.set(first);
    control.failWrites = true;
    await expect(store.set(record('second'))).rejects.toThrow();
    expect(store.get()?.name).toBe('first');
    control.failWrites = false;
    expect((await read()).peer?.name).toBe('first');
  });

  it('replacing and clearing move the old pin to the revoked list (at most 8)', async () => {
    const { store, read } = await setup();
    const pins: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const peer = record(`pc-${String(i)}`);
      pins.push(peer.pin);
      await store.set(peer);
    }
    await store.clear();
    const file = await read();
    expect(file.peer).toBeNull();
    expect(file.revoked).toEqual(pins.slice(2));
    expect(store.isRevoked(pins[9] ?? '')).toBe(true);
    expect(store.isRevoked(pins[0] ?? '')).toBe(false);
  });

  it('clear() changes the memory first; a failed write removes the file instead (no return after a restart)', async () => {
    const { control, make, store, file } = await setup();
    await store.set(record());
    control.failWrites = true;
    const pending = store.clear();
    expect(store.get()).toBeNull();
    await pending;
    expect(store.writeFailed).toBe(false);
    await expect(readFile(file, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    const restarted = make();
    await restarted.load();
    expect(restarted.get()).toBeNull();
    // persist() fails closed while the folder takes no writes.
    await expect(restarted.persist()).rejects.toThrow();
    control.failWrites = false;
    await restarted.persist();
  });

  it('write and removal both fail → remembered and retried by flush()', async () => {
    const { control, home, read } = await setup();
    const fs: FsOps = {
      ...nodeFsOps,
      writeFile: (target, data) =>
        control.failWrites ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(target, data),
      unlink: (target) =>
        control.failWrites ? Promise.reject(new Error('locked')) : nodeFsOps.unlink(target),
    };
    const locked = createPeerStore({ home, fs, retryDelaysMs: [], debounceMs: 20 });
    await locked.load();
    const peer = record();
    await locked.set(peer);
    control.failWrites = true;
    await expect(locked.clear()).rejects.toThrow();
    expect(locked.writeFailed).toBe(true);
    expect((await read()).peer?.pin).toBe(peer.pin);
    control.failWrites = false;
    await locked.flush();
    expect(locked.writeFailed).toBe(false);
    expect((await read()).peer).toBeNull();
  });

  it('touch() writes debounced, at most once a minute, and never brings back a cleared coupling', async () => {
    const { store, read } = await setup();
    await store.set(record());
    store.touch('10.0.0.9', new Date('2026-11-18T11:00:00.000Z'));
    store.touch('10.0.0.9', new Date('2026-11-18T11:00:30.000Z'));
    expect(store.get()?.lastSeenAt).toBe('2026-11-18T11:00:00.000Z');
    await store.flush();
    expect((await read()).peer?.lastAddress).toBe('10.0.0.9');
    store.touch('10.0.0.10', new Date('2026-11-18T11:00:40.000Z'));
    await store.clear();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await store.flush();
    expect((await read()).peer).toBeNull();
  });

  /** A store whose next write waits until `release()` (races, WP-120 §B.15.0 no. 3). */
  async function held() {
    const home = await makeTempHome('wp121-peer-');
    let gate: Promise<void> | null = null;
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    let waiting = Promise.resolve();
    const fs: FsOps = {
      ...nodeFsOps,
      writeFile: async (file, data) => {
        if (gate !== null) {
          const hold = gate;
          gate = null;
          entered();
          await hold;
        }
        await nodeFsOps.writeFile(file, data);
      },
    };
    const make = () => createPeerStore({ home, fs, retryDelaysMs: [], debounceMs: 5 });
    const store = make();
    await store.load();
    return {
      store,
      make,
      hold() {
        gate = new Promise((resolve) => {
          release = resolve;
        });
        waiting = new Promise((resolve) => {
          entered = resolve;
        });
      },
      entered: () => waiting,
      release: () => {
        release();
      },
    };
  }

  it('clear() during a running set() wins: neither memory nor file keep the coupling', async () => {
    const h = await held();
    h.hold();
    const set = h.store.set(record()).then(
      () => 'stored',
      (error: unknown) => error,
    );
    await h.entered();
    const cleared = h.store.clear();
    h.release();
    expect(await set).toBeInstanceOf(PeerSupersededError);
    await cleared;
    expect(h.store.get()).toBeNull();
    const restarted = h.make();
    await restarted.load();
    expect(restarted.get()).toBeNull();
  });

  it('clear() before a queued set() starts writing: nothing of it reaches the file', async () => {
    const h = await held();
    const first = record('first');
    await h.store.set(first);
    expect(h.store.get()?.pin).toBe(first.pin);
    h.hold();
    h.store.touch('10.0.0.7', new Date('2026-11-18T11:00:00.000Z'));
    const flushed = h.store.flush();
    await h.entered();
    const set = h.store.set({ ...first, level: 'manage' }).then(
      () => 'stored',
      (error: unknown) => error,
    );
    const cleared = h.store.clear();
    h.release();
    await flushed;
    expect(await set).toBeInstanceOf(PeerSupersededError);
    await cleared;
    expect(h.store.get()).toBeNull();
    const restarted = h.make();
    await restarted.load();
    expect(restarted.get()).toBeNull();
    expect(restarted.isRevoked(first.pin)).toBe(true);
  });

  it('a contact noted during set() of the same coupling is kept', async () => {
    const h = await held();
    const peer = record();
    await h.store.set(peer);
    h.hold();
    const set = h.store.set({ ...peer, level: 'manage' });
    await h.entered();
    h.store.touch('10.0.0.8', new Date('2026-11-18T12:00:00.000Z'));
    h.release();
    await set;
    expect(h.store.get()).toMatchObject({
      level: 'manage',
      lastAddress: '10.0.0.8',
      lastSeenAt: '2026-11-18T12:00:00.000Z',
    });
    await h.store.flush();
    const restarted = h.make();
    await restarted.load();
    expect(restarted.get()?.lastAddress).toBe('10.0.0.8');
  });

  it('a failed flush after the rename is a failed set(): the file goes back to the state in memory', async () => {
    const home = await makeTempHome('wp121-peer-');
    const control = { failFlush: false };
    const fs: FsOps = {
      ...nodeFsOps,
      flush: (file) => {
        if (!control.failFlush) return nodeFsOps.flush?.(file) ?? Promise.resolve();
        control.failFlush = false;
        return Promise.reject(new Error('flush failed'));
      },
    };
    const store = createPeerStore({ home, fs, retryDelaysMs: [], debounceMs: 5 });
    await store.load();
    control.failFlush = true;
    await expect(store.set(record())).rejects.toThrow('flush failed');
    expect(store.get()).toBeNull();
    await store.flush();
    const restarted = createPeerStore({ home, retryDelaysMs: [] });
    await restarted.load();
    expect(restarted.get()).toBeNull();
  });

  it('a last contact in the future is overwritten by the next contact', async () => {
    const { store } = await setup();
    await store.set({ ...record(), lastSeenAt: '2030-01-01T00:00:00.000Z' });
    store.touch('10.0.0.5', new Date('2026-11-18T11:00:00.000Z'));
    expect(store.get()?.lastSeenAt).toBe('2026-11-18T11:00:00.000Z');
  });

  it('quarantines a record whose pin does not match its certificate', async () => {
    const { home, make, file } = await setup();
    const peer = { ...record(), pin: generateIdentity('identity').pin };
    await writeFile(file, JSON.stringify({ schemaVersion: 1, peer, revoked: [] }));
    const store = make();
    await store.load();
    expect(store.get()).toBeNull();
    expect(
      (await readdir(path.join(home, REMOTE_DIR))).some((name) => name.startsWith(`${PEER_FILE}.corrupt-`)),
    ).toBe(true);
  });

  it('a file of a newer schema version is left alone (load throws)', async () => {
    const { make, file } = await setup();
    const text = JSON.stringify({ schemaVersion: 2, peer: null, revoked: [] });
    await writeFile(file, text);
    await expect(make().load()).rejects.toBeInstanceOf(StoreVersionTooNewError);
    expect(await readFile(file, 'utf8')).toBe(text);
  });

  it('refuses to store a record whose certificate does not match the pin', async () => {
    const { store } = await setup();
    await expect(store.set({ ...record(), pin: 'a'.repeat(96) })).rejects.toThrow();
    expect(store.get()).toBeNull();
  });
});
