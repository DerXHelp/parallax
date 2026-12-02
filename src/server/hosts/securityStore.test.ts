import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import {
  hostsSecurityFileSchema,
  type HostsSecurityFile,
  type PendingRemovalRecord,
  type RemoteHostNotice,
} from '@shared/model';
import { makeTempHome } from '../http/testServer';
import { nodeFsOps, type FsOps } from '../lib/fs';
import { REDACTED, redactText } from '../lib/logger';
import { instanceIdOf } from '../remote/instances';
import { createOwnInstances } from './instances';
import {
  HOSTS_SECURITY_FILE,
  KNOWN_INSTANCES_KEPT,
  allOf,
  changeCoupling,
  createHostsSecurityStore,
  onlyCouplings,
  withHostNotice,
  withInstance,
  withPending,
  withShown,
  withoutCoupling,
  withoutPending,
} from './securityStore';

const T0 = new Date('2026-12-01T10:00:00.000Z');
const PIN_A = 'a'.repeat(96);
const PIN_B = 'b'.repeat(96);

const id = (index: number): string => String(index).padStart(64, 'x');

function removal(hostId: string, ownPin = PIN_A): PendingRemovalRecord {
  return {
    hostId,
    name: 'PC B',
    address: '192.0.2.1',
    port: 4713,
    ownPin,
    peerPin: PIN_B,
    peerCertificate: 'AAAA',
    authKey: 'AAAA',
    reason: 'removed',
    removedAt: T0.toISOString(),
    until: new Date(T0.getTime() + 90 * 24 * 60 * 60_000).toISOString(),
  };
}

const notice = (kind: RemoteHostNotice['kind']): RemoteHostNotice => ({
  kind,
  at: T0.toISOString(),
  address: null,
});

async function setup() {
  const home = await makeTempHome('wp122-security-');
  const control = { fail: false, writes: 0 };
  const fs: FsOps = {
    ...nodeFsOps,
    writeFile: (file, data) => {
      control.writes += 1;
      return control.fail ? Promise.reject(new Error('disk full')) : nodeFsOps.writeFile(file, data);
    },
  };
  const make = () => createHostsSecurityStore({ home, fs, retryDelaysMs: [], now: () => T0 });
  const file = path.join(home, HOSTS_SECURITY_FILE);
  await mkdir(home, { recursive: true });
  const store = make();
  await store.load();
  const read = async (): Promise<HostsSecurityFile> =>
    hostsSecurityFileSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  return { home, file, control, make, store, read };
}

describe('hosts-security.json (§B.15.0, §B.15.4, §B.15.5)', () => {
  it('commit counts only once it is written', async () => {
    const { store, control, read } = await setup();
    control.fail = true;
    await expect(store.commit(withInstance(PIN_A, id(1), T0, true))).rejects.toThrow('disk full');
    expect(store.coupling(PIN_A)).toBeNull();
    control.fail = false;
    await store.commit(withInstance(PIN_A, id(1), T0, true));
    expect(store.coupling(PIN_A)).toMatchObject({ baseline: true, known: [{ id: id(1) }] });
    expect((await read()).couplings).toHaveLength(1);
  });

  it('apply counts at once; a failed write is made up for by the next one or by flush', async () => {
    const { store, control, read } = await setup();
    await store.commit(withInstance(PIN_A, id(1), T0, true));
    control.fail = true;
    store.apply(withHostNotice(PIN_A, notice('expired')));
    expect(store.coupling(PIN_A)?.notice).toMatchObject({ kind: 'expired' });
    await expect(store.flush()).rejects.toThrow('disk full');
    control.fail = false;
    await store.flush();
    expect((await read()).couplings[0]?.notice).toMatchObject({ kind: 'expired' });
    const { writes } = control;
    await store.flush();
    store.apply(withoutCoupling(PIN_B));
    await store.flush();
    expect(control.writes).toBe(writes);
  });

  it('a commit does not lose what was applied while it was being written', async () => {
    const { store, read } = await setup();
    await store.commit(withInstance(PIN_A, id(1), T0, true));
    const writing = store.commit(withPending(removal('pc-b')));
    store.apply(withHostNotice(PIN_A, notice('misuse')));
    await writing;
    await store.flush();
    expect(store.coupling(PIN_A)?.notice).toMatchObject({ kind: 'misuse' });
    expect(store.pendingRemovals()).toHaveLength(1);
    const file = await read();
    expect(file.couplings[0]?.notice).toMatchObject({ kind: 'misuse' });
    expect(file.pendingRemovals).toHaveLength(1);
  });

  it('nothing outside its schema is written', async () => {
    const { store, read } = await setup();
    await store.commit(withInstance(PIN_A, id(1), T0, true));
    const tooMany = Array.from({ length: LIMITS.hostsMax + 1 }, (_, index) =>
      withPending(removal(`pc-${String(index)}`)),
    );
    await expect(store.commit(allOf(...tooMany))).rejects.toThrow();
    expect(store.pendingRemovals()).toEqual([]);
    expect((await read()).pendingRemovals).toEqual([]);
  });

  it('keeps everything over a restart', async () => {
    const { store, make } = await setup();
    await store.commit(allOf(withInstance(PIN_A, id(1), T0, true), withPending(removal('pc-b'))));
    const again = make();
    await again.load();
    expect(again.blocked()).toBeNull();
    expect(again.coupling(PIN_A)).toEqual(store.coupling(PIN_A));
    expect(again.pendingRemovals()).toEqual([removal('pc-b')]);
  });

  it('a file that cannot be parsed is moved aside: everything starts over', async () => {
    const { home, file, make } = await setup();
    await writeFile(file, '{"schemaVersion":1,"couplings":[{}]}');
    const store = make();
    await store.load();
    expect(store.blocked()).toBeNull();
    expect(store.coupling(PIN_A)).toBeNull();
    expect((await readdir(home)).some((name) => name.startsWith(`${HOSTS_SECURITY_FILE}.corrupt-`))).toBe(
      true,
    );
  });

  it('a newer or unreadable file is left alone and blocks every write', async () => {
    const { file, make } = await setup();
    const newer = JSON.stringify({ schemaVersion: 2, couplings: [], pendingRemovals: [], more: 1 });
    await writeFile(file, newer);
    const store = make();
    await store.load();
    expect(store.blocked()?.code).toBe('STORE_VERSION_TOO_NEW');
    await expect(store.commit(withInstance(PIN_A, id(1), T0, true))).rejects.toThrow('blocked');
    await store.flush();
    expect(await readFile(file, 'utf8')).toBe(newer);

    const unreadable = createHostsSecurityStore({
      home: path.dirname(file),
      fs: { ...nodeFsOps, readFile: () => Promise.reject(Object.assign(new Error('no'), { code: 'EPERM' })) },
      retryDelaysMs: [],
    });
    await unreadable.load();
    expect(unreadable.blocked()).toEqual({
      code: 'STORE_WRITE_FAILED',
      params: { file: HOSTS_SECURITY_FILE, reason: 'unreadable' },
    });
    await expect(unreadable.commit(withPending(removal('pc-b')))).rejects.toThrow('blocked');
    expect(await readFile(file, 'utf8')).toBe(newer);
  });
});

describe('changes of a coupling', () => {
  const empty: HostsSecurityFile = { schemaVersion: 1, couplings: [], pendingRemovals: [] };
  const known = (file: HostsSecurityFile): string[] =>
    file.couplings[0]?.known.map((entry) => entry.id) ?? [];

  it('announces a process once; without a record the list of the other side is still open', () => {
    const first = withInstance(PIN_A, id(1), T0, false)(empty);
    expect(first.couplings).toMatchObject([{ ownPin: PIN_A, baseline: false, known: [{ id: id(1) }] }]);
    expect(withInstance(PIN_A, id(1), T0, true)(first)).toBe(first);
    const second = withInstance(PIN_A, id(2), T0, true)(first);
    expect(second.couplings).toMatchObject([{ baseline: false, known: [{ id: id(1) }, { id: id(2) }] }]);
    // another coupling is never touched
    expect(withInstance(PIN_B, id(3), T0, true)(second).couplings).toHaveLength(2);
  });

  it('takes the list of the other side over once, then compares', () => {
    const open = withInstance(PIN_A, id(9), T0, false)(empty);
    const adopted = withShown(PIN_A, [id(1), id(9)], T0)(open);
    expect(adopted.couplings[0]?.baseline).toBe(true);
    expect(known(adopted)).toEqual([id(1), id(9)]);
    expect(withShown(PIN_A, [id(1), id(9)], T0)(adopted)).toBe(adopted);
    // a process that turns up later is not taken over any more
    const later = withShown(PIN_A, [id(2)], T0)(adopted);
    expect(known(later)).not.toContain(id(2));
    expect(withShown(PIN_B, [id(1)], T0)(empty)).toBe(empty);
  });

  it('drops only processes the other side does not name any more, the oldest first', () => {
    let file = empty;
    const count = KNOWN_INSTANCES_KEPT + 10;
    for (let index = 0; index < count; index += 1) file = withInstance(PIN_A, id(index), T0, true)(file);
    const shown = [id(0), id(3), id(count - 1)];
    const next = withShown(PIN_A, shown, T0)(file);
    expect(known(next)).toHaveLength(KNOWN_INSTANCES_KEPT);
    for (const named of shown) expect(known(next)).toContain(named);
    expect(known(next).slice(0, 3)).toEqual([id(0), id(3), id(12)]);
  });

  it('a full list that takes another one over keeps every process that was named', () => {
    let file = empty;
    for (let index = 0; index < LIMITS.knownInstancesMax; index += 1) {
      file = withInstance(PIN_A, id(index), T0, false)(file);
    }
    const shown = Array.from({ length: LIMITS.remoteInstancesShown }, (_, index) => id(1_000 + index));
    const next = withShown(PIN_A, shown, T0)(file);
    for (const named of shown) expect(known(next)).toContain(named);
    expect(known(next).length).toBeLessThanOrEqual(LIMITS.knownInstancesMax);
    expect(hostsSecurityFileSchema.safeParse(next).success).toBe(true);
  });

  it('too many starts without a single answer open the list again – never a false alarm', () => {
    let file = withInstance(PIN_A, id(0), T0, true)(empty);
    for (let index = 1; index < LIMITS.knownInstancesMax; index += 1) {
      file = withInstance(PIN_A, id(index), T0, true)(file);
    }
    expect(file.couplings[0]?.baseline).toBe(true);
    const more = withInstance(PIN_A, id(LIMITS.knownInstancesMax), T0, true)(file);
    expect(more.couplings[0]?.baseline).toBe(false);
    expect(known(more)).toHaveLength(LIMITS.knownInstancesMax);
    expect(known(more)).not.toContain(id(0));
  });

  it('a stronger notice stays until it is confirmed', () => {
    const file = withInstance(PIN_A, id(1), T0, true)(empty);
    const kind = (value: HostsSecurityFile): string | undefined => value.couplings[0]?.notice?.kind;
    const order = ['address_changed', 'expired', 'misuse', 'foreign_instance'] as const;
    for (const [strength, strong] of order.entries()) {
      const set = withHostNotice(PIN_A, notice(strong))(file);
      for (const [other, weak] of order.entries()) {
        expect(kind(withHostNotice(PIN_A, notice(weak))(set))).toBe(other < strength ? strong : weak);
      }
    }
    expect(withHostNotice(PIN_B, notice('misuse'))(file)).toBe(file);
  });

  it('removes and replaces single entries', () => {
    const file = allOf(
      withInstance(PIN_A, id(1), T0, true),
      withInstance(PIN_B, id(2), T0, true),
      withPending(removal('pc-b')),
      withPending({ ...removal('pc-c'), name: 'PC C' }),
    )(empty);
    expect(withoutCoupling(PIN_A)(file).couplings.map((entry) => entry.ownPin)).toEqual([PIN_B]);
    expect(withoutPending('pc-b')(file).pendingRemovals.map((entry) => entry.hostId)).toEqual(['pc-c']);
    expect(withoutPending('pc-z')(file)).toBe(file);
    const again = withPending({ ...removal('pc-b'), reason: 'misuse' })(file);
    expect(again.pendingRemovals).toHaveLength(2);
    expect(onlyCouplings(new Set([PIN_B]))(file).couplings.map((entry) => entry.ownPin)).toEqual([PIN_B]);
    expect(onlyCouplings(new Set([PIN_A, PIN_B]))(file)).toBe(file);
    expect(changeCoupling('c'.repeat(96), () => expect.fail('no such coupling'))(file)).toBe(file);
  });
});

describe('own process identifiers (§B.15.5)', () => {
  it('one secret per coupling and process; the log never shows it', () => {
    const own = createOwnInstances();
    const first = own(PIN_A);
    expect(first.secret).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(first.id).toBe(instanceIdOf(first.secret));
    expect(own(PIN_A)).toBe(first);
    expect(own(PIN_B).secret).not.toBe(first.secret);
    // a new process
    expect(createOwnInstances()(PIN_A).secret).not.toBe(first.secret);

    expect(redactText(`header ${first.secret}`)).toBe(`header ${REDACTED}`);
  });
});
