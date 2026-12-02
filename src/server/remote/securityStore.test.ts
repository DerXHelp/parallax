import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import {
  remoteSecurityFileSchema,
  type RemoteInstance,
  type RemoteNotice,
  type RemoteSecurityFile,
} from '@shared/model';
import { makeTempHome } from '../http/testServer';
import { nodeFsOps, type FsOps } from '../lib/fs';
import { StoreVersionTooNewError } from '../store/jsonStore';
import { REMOTE_DIR } from './eventLog';
import { SECURITY_FILE, createRemoteSecurityStore, withNotice } from './securityStore';

const T0 = new Date('2026-12-01T10:00:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);
const PIN_A = 'a'.repeat(96);
const PIN_B = 'b'.repeat(96);

function instance(index: number, address = '10.0.0.5'): RemoteInstance {
  return {
    id: String(index).padStart(64, 'x'),
    firstAt: T0.toISOString(),
    lastAt: T0.toISOString(),
    address,
  };
}

async function setup() {
  const home = await makeTempHome('wp121-security-');
  const control = { fail: false, writes: 0 };
  const fs: FsOps = {
    ...nodeFsOps,
    writeFile: (file, data) => {
      control.writes += 1;
      return control.fail ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data);
    },
  };
  const make = () => createRemoteSecurityStore({ home, fs, retryDelaysMs: [], now: () => T0 });
  const file = path.join(home, REMOTE_DIR, SECURITY_FILE);
  await mkdir(path.dirname(file), { recursive: true });
  const store = make();
  await store.load();
  const read = async (): Promise<RemoteSecurityFile> =>
    remoteSecurityFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  return { home, file, control, make, store, read };
}

const event = (kind: 'misuse' | 'address_changed' | 'unpaired', address: string) =>
  ({ kind, address, port: 4713, claimedName: 'PC-A', detail: null }) as const;

describe('remote/security.json (§B.15.0, §B.15.5, §B.15.7)', () => {
  it('keeps events and notices over a restart', async () => {
    const { store, make } = await setup();
    expect(store.fresh).toBe(true);
    store.record({ ...event('misuse', '10.0.0.5'), detail: 'wrong_secret' }, T0);
    store.addNotice({ kind: 'misuse', address: '10.0.0.5', name: 'PC-A', detail: 'wrong_secret' }, T0);
    await store.flush();
    const again = make();
    await again.load();
    expect(again.fresh).toBe(false);
    expect(again.events()).toMatchObject([{ kind: 'misuse', detail: 'wrong_secret', rejected: true }]);
    const [notice] = again.notices();
    expect(notice).toMatchObject({ kind: 'misuse', name: 'PC-A' });
    again.dismissNotice('rn_unknown');
    expect(again.notices()).toHaveLength(1);
    again.dismissNotice(notice?.id ?? '');
    await again.flush();
    const third = make();
    await third.load();
    expect(third.notices()).toEqual([]);
  });

  it('takes only security events', async () => {
    const { store } = await setup();
    expect(() => {
      store.record({ kind: 'unknown_key', address: '10.0.0.5', port: null }, T0);
    }).toThrow();
  });

  it('drops events after 180 days and keeps at most 100 address changes', async () => {
    const { store } = await setup();
    store.record(event('unpaired', '10.0.0.1'), T0);
    for (let i = 0; i < LIMITS.remoteAddressEventsMax + 5; i += 1)
      store.record(event('address_changed', `10.0.1.${String(i)}`), at(i * 2));
    const kinds = store.events().map((row) => row.kind);
    expect(kinds.filter((kind) => kind === 'address_changed')).toHaveLength(LIMITS.remoteAddressEventsMax);
    expect(kinds).toContain('unpaired');
    store.record(event('misuse', '10.0.0.1'), at((LIMITS.remoteSecurityEventsDays + 1) * 24 * 60));
    expect(store.events().map((row) => row.kind)).toEqual(['misuse']);
  });

  it('an address change replaces the previous notice and never pushes out another one', () => {
    const notice = (kind: RemoteNotice['kind'], id: string): RemoteNotice => ({
      id,
      kind,
      at: T0.toISOString(),
      address: null,
      name: null,
      detail: null,
    });
    const full = Array.from({ length: LIMITS.remoteNoticesMax }, (_, i) => notice('misuse', `m${String(i)}`));
    expect(withNotice(full, notice('address_changed', 'a'))).toEqual(full);
    const mixed = [notice('address_changed', 'a'), ...full.slice(1)];
    const next = withNotice(mixed, notice('expired', 'e'));
    expect(next).toHaveLength(LIMITS.remoteNoticesMax);
    expect(next.map((entry) => entry.id)).not.toContain('a');
    expect(next.at(-1)?.id).toBe('e');
    expect(withNotice([notice('address_changed', 'a')], notice('address_changed', 'b'))).toEqual([
      notice('address_changed', 'b'),
    ]);
  });

  it('a process counts only after it was written; a failed write changes nothing', async () => {
    const { store, control, read } = await setup();
    await store.begin(PIN_A, '10.0.0.5', T0);
    await store.addInstance(PIN_A, instance(1), 'newest');
    control.fail = true;
    await expect(store.addInstance(PIN_A, instance(2), 'newest')).rejects.toThrow();
    expect(store.coupling()?.instances.map((entry) => entry.id)).toEqual([instance(1).id]);
    control.fail = false;
    await store.addInstance(PIN_A, instance(2), 'newest');
    await store.addInstance(PIN_A, instance(3), 'before_newest');
    const ids = (await read()).coupling?.instances.map((entry) => entry.id);
    expect(ids).toEqual([instance(1).id, instance(3).id, instance(2).id]);
    // A process of another coupling is never noted here.
    await store.addInstance(PIN_B, instance(4), 'newest');
    expect(store.coupling()?.instances).toHaveLength(3);
  });

  it('changes noted while a process is being written are kept', async () => {
    const { store, read } = await setup();
    await store.begin(PIN_A, null, T0);
    const added = store.addInstance(PIN_A, instance(1), 'newest');
    store.record(event('unpaired', '10.0.0.1'), T0);
    await added;
    await store.flush();
    const file = await read();
    expect(file.events).toHaveLength(1);
    expect(file.coupling?.instances).toHaveLength(1);
  });

  it('an ended coupling keeps its processes (the last 4) and its pin counts as revoked', async () => {
    const { store, read, make } = await setup();
    for (let i = 0; i < 6; i += 1) {
      await store.begin(String(i).repeat(96), null, at(i));
      await store.addInstance(String(i).repeat(96), instance(i), 'newest');
      store.archive(at(i));
    }
    await store.flush();
    const file = await read();
    expect(file.coupling).toBeNull();
    expect(file.archived.map((entry) => entry.coupling.pin[0])).toEqual(['2', '3', '4', '5']);
    expect(file.archived.every((entry) => entry.coupling.instances.length === 1)).toBe(true);
    const again = make();
    await again.load();
    expect(again.isArchived('5'.repeat(96))).toBe(true);
    expect(again.isArchived('0'.repeat(96))).toBe(false);
  });

  it('a new coupling archives one that is still noted', async () => {
    const { store } = await setup();
    await store.begin(PIN_A, null, T0);
    await store.begin(PIN_B, null, T0);
    expect(store.coupling()?.pin).toBe(PIN_B);
    expect(store.isArchived(PIN_A)).toBe(true);
  });

  it('address changes: once per address in 24 h, none for a known one, no write per request', async () => {
    const { store, control } = await setup();
    await store.begin(PIN_A, '10.0.0.5', T0);
    await store.addInstance(PIN_A, instance(1), 'newest');
    const id = instance(1).id;
    expect(store.contact(PIN_A, id, '10.0.0.5', at(1))).toBeNull();
    expect(store.contact(PIN_A, id, '10.0.0.6', at(2))).toEqual({
      at: at(2).toISOString(),
      from: '10.0.0.5',
      to: '10.0.0.6',
    });
    expect(store.coupling()?.addressChange?.to).toBe('10.0.0.6');
    expect(store.coupling()?.instances[0]).toMatchObject({ address: '10.0.0.6' });
    // Back and forth between two known addresses (two connections at the same time).
    await store.flush();
    const writes = control.writes;
    for (let i = 0; i < 20; i += 1) {
      expect(store.contact(PIN_A, id, i % 2 === 0 ? '10.0.0.5' : '10.0.0.6', at(3))).toBeNull();
    }
    await store.flush();
    expect(control.writes).toBe(writes);
    // A standing connection from the new address keeps it known; after 24 h the old one is new again.
    for (let i = 1; i <= 100; i += 1) expect(store.contact(PIN_A, id, '10.0.0.6', at(2 + i * 15))).toBeNull();
    expect(store.contact(PIN_A, id, '10.0.0.5', at(2 + 101 * 15))).toMatchObject({ to: '10.0.0.5' });
    expect(store.contact(PIN_B, id, '10.0.0.9', at(5))).toBeNull();
  });

  it('remembers at most 16 addresses', async () => {
    const { store, read } = await setup();
    await store.begin(PIN_A, null, T0);
    for (let i = 0; i < 40; i += 1) store.contact(PIN_A, 'x', `10.0.2.${String(i)}`, at(i));
    await store.flush();
    expect((await read()).coupling?.addresses).toHaveLength(16);
  });

  it('a failed write is repeated by flush()', async () => {
    const { store, control, read } = await setup();
    control.fail = true;
    store.record(event('misuse', '10.0.0.5'), T0);
    await expect(store.flush()).rejects.toThrow();
    control.fail = false;
    await store.flush();
    expect((await read()).events).toHaveLength(1);
  });

  it('an unusable file is quarantined (fresh), a newer one is left alone', async () => {
    const { home, file, make } = await setup();
    await writeFile(file, '{"schemaVersion":1,"events":"?"}');
    const store = make();
    await store.load();
    expect(store.fresh).toBe(true);
    expect((await readdir(path.join(home, REMOTE_DIR))).some((name) => name.includes('.corrupt-'))).toBe(
      true,
    );
    await writeFile(file, '{"schemaVersion":2}');
    await expect(make().load()).rejects.toBeInstanceOf(StoreVersionTooNewError);
    expect(await readFile(file, 'utf8')).toBe('{"schemaVersion":2}');
  });

  it('records before load() are kept and never overwrite the file', async () => {
    const { store, make } = await setup();
    store.record(event('unpaired', '10.0.0.1'), T0);
    await store.flush();
    const early = make();
    early.record(event('misuse', '10.0.0.2'), at(5));
    await early.load();
    expect(early.events().map((row) => row.kind)).toEqual(['misuse', 'unpaired']);
  });
});
