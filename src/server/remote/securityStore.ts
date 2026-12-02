/**
 * `<home>/remote/security.json` of a sharing computer (docs/wp/WP-76.md §B.15.0, §B.15.5, §B.15.7,
 * ADR-261/263): the security events (LIMITS.remoteSecurityEventsDays), the unconfirmed notices and the
 * processes of the controlling computer – apart from `events.json`, so that strangers push nothing out
 * and an older Parallax keeps reading its files.
 *
 * - A strict file (no `.bak`, never in a backup, durable writes) with ONE write queue. Changes that need
 *   no confirmation (events, notices, contacts) apply to the memory at once and are written behind; a
 *   failed write is logged and repeated by the next one or by `flush()`.
 * - `commit()` is for what must be on the disk BEFORE it counts (a new process, a new coupling): the
 *   change is written first and only then applied to the memory of that moment.
 * - Unreadable or newer file → `load()` throws (no listening); missing or quarantined → empty, with a
 *   warning. Neither is ever misuse.
 * - Nothing here is removed on request of the other side: `archive()` keeps the processes of an ended
 *   coupling (the last 4). A pin in there counts as revoked, whatever `peer.json` says.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { LIMITS } from '@shared/common';
import {
  REMOTE_SECURITY_SCHEMA_VERSION,
  SECURITY_REMOTE_EVENT_KINDS,
  remoteSecurityFileSchema,
  type RemoteAddressChange,
  type RemoteCouplingRecord,
  type RemoteEvent,
  type RemoteEventKind,
  type RemoteInstance,
  type RemoteNotice,
  type RemoteSecurityFile,
} from '@shared/model';
import { toError } from '../lib/async';
import { logger as rootLogger } from '../lib/logger';
import { pinsEqual } from '../secure/pins';
import { readStrictJson, writeStrictJson, type StrictFileOptions } from '../secure/strictJsonFile';
import { REMOTE_DIR, applyRemoteEvent, type RemoteEventRecord } from './eventLog';

export const SECURITY_FILE = 'security.json';
/** Couplings whose processes are kept after they ended. */
export const ARCHIVED_COUPLINGS = 4;
/** Addresses remembered per coupling. */
export const COUPLING_ADDRESSES = 16;
/** `address_changed` at most once per address in this time. */
export const ADDRESS_REPEAT_MS = 24 * 60 * 60_000;
/** Last contacts of a process or an address are stored at this grain (no write per request). */
export const CONTACT_GRAIN_MS = 15 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const SECURITY_KINDS: ReadonlySet<RemoteEventKind> = new Set(SECURITY_REMOTE_EVENT_KINDS);

export function isSecurityEventKind(kind: RemoteEventKind): boolean {
  return SECURITY_KINDS.has(kind);
}

export interface RemoteSecurityStoreOptions extends StrictFileOptions {
  home: string;
}

export type NewRemoteNotice = Omit<RemoteNotice, 'id' | 'at'>;

export interface RemoteSecurityStore {
  /** Reads the file once; throws when it is unreadable or newer (the listener stays off). */
  load(): Promise<void>;
  readonly loaded: boolean;
  /** The file was missing or quarantined: nothing is known about earlier processes. */
  readonly fresh: boolean;
  /** A security event (SECURITY_REMOTE_EVENT_KINDS only). */
  record(event: RemoteEventRecord, at: Date): void;
  /** Newest first. */
  events(): RemoteEvent[];
  /** Newest first. */
  notices(): RemoteNotice[];
  addNotice(notice: NewRemoteNotice, at: Date): void;
  dismissNotice(id: string): void;
  coupling(): RemoteCouplingRecord | null;
  /** The pin of an ended coupling (constant-time comparisons). */
  isArchived(pin: string): boolean;
  /** A new coupling begins (written before it counts); another one still noted is archived. */
  begin(pin: string, address: string | null, at: Date): Promise<void>;
  /** The coupling ended: its processes are kept with the time. At once in memory, written right away. */
  archive(at: Date): void;
  /** Coupling `pin` never came into force (its pairing broke off after `begin`): dropped, not archived. */
  abandon(pin: string): Promise<void>;
  /** Adds a process of coupling `pin` as the newest one or right before it; written before it counts. */
  addInstance(pin: string, instance: RemoteInstance, place: 'newest' | 'before_newest'): Promise<void>;
  /**
   * A contact of process `id` from `address`. Returns the change when this address counts as a new
   * one (`address_changed`, §B.15.7), else null.
   */
  contact(pin: string, id: string, address: string, at: Date): RemoteAddressChange | null;
  /** Everything noted so far is on the disk; throws when that failed. */
  flush(): Promise<void>;
}

function emptyFile(): RemoteSecurityFile {
  return {
    schemaVersion: REMOTE_SECURITY_SCHEMA_VERSION,
    events: [],
    notices: [],
    coupling: null,
    archived: [],
  };
}

/** Newest entries win; address changes have their own share and never push anything else out. */
export function pruneSecurityEvents(events: readonly RemoteEvent[], at: Date): RemoteEvent[] {
  const limit = at.getTime() - LIMITS.remoteSecurityEventsDays * DAY_MS;
  let addresses = 0;
  let total = 0;
  const kept: RemoteEvent[] = [];
  for (const event of [...events].reverse()) {
    if (Date.parse(event.lastAt) < limit) continue;
    if (event.kind === 'address_changed') {
      if (addresses >= LIMITS.remoteAddressEventsMax) continue;
      addresses += 1;
    }
    if (total >= LIMITS.remoteSecurityEventsMax) break;
    total += 1;
    kept.push(event);
  }
  return kept.reverse();
}

/** An address change replaces the previous one and gives way to every other notice. */
export function withNotice(notices: readonly RemoteNotice[], notice: RemoteNotice): RemoteNotice[] {
  const max = LIMITS.remoteNoticesMax;
  const others =
    notice.kind === 'address_changed'
      ? notices.filter((entry) => entry.kind !== 'address_changed')
      : [...notices];
  if (others.length < max) return [...others, notice];
  if (notice.kind === 'address_changed') return others;
  const address = others.findIndex((entry) => entry.kind === 'address_changed');
  others.splice(address < 0 ? 0 : address, 1);
  return [...others, notice];
}

function archiveCoupling(file: RemoteSecurityFile, at: Date): RemoteSecurityFile {
  if (file.coupling === null) return file;
  return {
    ...file,
    coupling: null,
    archived: [...file.archived, { endedAt: at.toISOString(), coupling: file.coupling }].slice(
      -ARCHIVED_COUPLINGS,
    ),
  };
}

function withInstance(
  coupling: RemoteCouplingRecord,
  instance: RemoteInstance,
  place: 'newest' | 'before_newest',
): RemoteCouplingRecord {
  const instances = coupling.instances.filter((entry) => entry.id !== instance.id);
  if (place === 'newest' || instances.length === 0) instances.push(instance);
  else instances.splice(instances.length - 1, 0, instance);
  return { ...coupling, instances: instances.slice(-LIMITS.remoteInstancesMax) };
}

export function createRemoteSecurityStore(options: RemoteSecurityStoreOptions): RemoteSecurityStore {
  const file = path.join(options.home, REMOTE_DIR, SECURITY_FILE);
  const log = (options.logger ?? rootLogger).child({ module: 'remoteSecurity' });
  const now = options.now ?? (() => new Date());
  let state = emptyFile();
  let loaded = false;
  let fresh = false;
  let loading: Promise<void> | null = null;
  let queue: Promise<void> = Promise.resolve();
  let dirty = false;

  /** Queues a write of `value()` (evaluated when it starts, checked against the schema), then `written`. */
  const enqueue = (value: () => RemoteSecurityFile, written?: () => void): Promise<void> => {
    const job = queue.then(async () => {
      dirty = false;
      await writeStrictJson(file, remoteSecurityFileSchema.parse(value()), options);
      written?.();
    });
    queue = job.catch(() => {
      dirty = true;
    });
    return job;
  };

  /** Applies a change to the memory at once and writes it behind. */
  const apply = (change: (current: RemoteSecurityFile) => RemoteSecurityFile): void => {
    const next = change(state);
    if (next === state) return;
    state = next;
    dirty = true;
    // Before load() nothing may be written over the file; load() applies and writes it.
    if (!loaded) return;
    enqueue(() => state).catch((error: unknown) => {
      log.error({ err: error }, 'security record not stored');
    });
  };

  /** Writes a change first and applies it only then, to the state of that moment. */
  const commit = (change: (current: RemoteSecurityFile) => RemoteSecurityFile): Promise<void> =>
    enqueue(
      () => change(state),
      () => {
        state = change(state);
      },
    );

  return {
    get loaded() {
      return loaded;
    },
    get fresh() {
      return fresh;
    },
    load() {
      loading ??= (async () => {
        const read = await readStrictJson(
          file,
          remoteSecurityFileSchema,
          REMOTE_SECURITY_SCHEMA_VERSION,
          options,
        );
        fresh = read.kind !== 'ok';
        if (read.kind === 'ok') {
          const early = state;
          state = {
            ...read.value,
            events: pruneSecurityEvents([...read.value.events, ...early.events], now()),
            notices: early.notices.reduce(withNotice, read.value.notices),
          };
        }
        loaded = true;
      })().catch((error: unknown) => {
        loading = null;
        throw toError(error);
      });
      return loading;
    },
    record(event, at) {
      if (!isSecurityEventKind(event.kind)) throw new Error(`not a security event: ${event.kind}`);
      apply((current) => {
        const applied = applyRemoteEvent(current.events, event, at, log);
        return { ...current, events: pruneSecurityEvents(applied.events, at) };
      });
    },
    events: () => [...state.events].reverse(),
    notices: () => [...state.notices].reverse(),
    addNotice(notice, at) {
      const entry: RemoteNotice = {
        ...notice,
        id: `rn_${randomBytes(12).toString('hex')}`,
        at: at.toISOString(),
      };
      apply((current) => ({ ...current, notices: withNotice(current.notices, entry) }));
    },
    dismissNotice(id) {
      apply((current) => {
        const notices = current.notices.filter((entry) => entry.id !== id);
        return notices.length === current.notices.length ? current : { ...current, notices };
      });
    },
    coupling: () => state.coupling,
    isArchived(pin) {
      let found = false;
      for (const entry of state.archived) found = pinsEqual(entry.coupling.pin, pin) || found;
      return found;
    },
    begin: (pin, address, at) =>
      commit((current) => {
        const coupling: RemoteCouplingRecord = {
          pin,
          instances: [],
          addresses: address === null ? [] : [{ address: address.slice(0, 64), at: at.toISOString() }],
          addressChange: null,
        };
        return { ...archiveCoupling(current, at), coupling };
      }),
    archive(at) {
      apply((current) => archiveCoupling(current, at));
    },
    abandon: (pin) =>
      commit((current) =>
        current.coupling !== null &&
        pinsEqual(current.coupling.pin, pin) &&
        current.coupling.instances.length === 0
          ? { ...current, coupling: null }
          : current,
      ),
    addInstance: (pin, instance, place) =>
      commit((current) =>
        current.coupling?.pin === pin
          ? { ...current, coupling: withInstance(current.coupling, instance, place) }
          : current,
      ),
    contact(pin, id, address, at) {
      const coupling = state.coupling;
      if (coupling?.pin !== pin) return null;
      const iso = at.toISOString();
      const stale = (value: string): boolean => {
        const since = at.getTime() - Date.parse(value);
        return since < 0 || since >= CONTACT_GRAIN_MS;
      };
      const known = coupling.addresses.find((entry) => entry.address === address);
      const last = coupling.addresses.at(-1);
      const instance = coupling.instances.find((entry) => entry.id === id);
      const seen = instance === undefined || !stale(instance.lastAt);
      if (known !== undefined && !stale(known.at) && seen) return null;

      const since = known === undefined ? Number.POSITIVE_INFINITY : at.getTime() - Date.parse(known.at);
      const change: RemoteAddressChange | null =
        last !== undefined && last.address !== address && (since < 0 || since >= ADDRESS_REPEAT_MS)
          ? { at: iso, from: last.address, to: address }
          : null;
      apply((current) => {
        if (current.coupling?.pin !== pin) return current;
        const addresses = [
          ...current.coupling.addresses.filter((entry) => entry.address !== address),
          { address, at: iso },
        ].slice(-COUPLING_ADDRESSES);
        return {
          ...current,
          coupling: {
            ...current.coupling,
            addresses,
            instances: current.coupling.instances.map((entry) =>
              entry.id === id ? { ...entry, lastAt: iso, address } : entry,
            ),
            addressChange: change ?? current.coupling.addressChange,
          },
        };
      });
      return change;
    },
    async flush() {
      await queue;
      if (dirty && loaded) await enqueue(() => state);
    },
  };
}
