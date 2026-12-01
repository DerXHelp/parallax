/**
 * `<home>/hosts-security.json` of a controlling computer (docs/wp/WP-76.md §B.15.0, §B.15.4, §B.15.5):
 * per own key the processes that were ever announced (`c`), the notice and the end of the coupling, and
 * the removals that could not be told yet. A strict file of its own (no `.bak`, never in a backup,
 * durable writes), because an older Parallax drops unknown fields of `hosts.json` when it saves.
 *
 * - `commit()` writes a change before it counts (a process, a pending removal, a report); `apply()`
 *   changes the memory at once and is written behind (notice, end of the coupling).
 * - Missing or quarantined → empty: the list of the other computer is adopted once per coupling (`baseline`
 *   false), with a warning. Unreadable or newer → `blocked`: no connections (fail closed), file untouched.
 */
import path from 'node:path';
import { LIMITS } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import {
  HOSTS_SECURITY_SCHEMA_VERSION,
  hostsSecurityFileSchema,
  type HostSecurityRecord,
  type HostsSecurityFile,
  type PendingRemovalRecord,
  type RemoteHostNotice,
} from '@shared/model';
import { logger as rootLogger } from '../lib/logger';
import { readStrictJson, writeStrictJson, type StrictFileOptions } from '../secure/strictJsonFile';
import { StoreVersionTooNewError } from '../store/jsonStore';

export const HOSTS_SECURITY_FILE = 'hosts-security.json';
/** Room for new processes: above this, entries the other computer does not name any more go. */
export const KNOWN_INSTANCES_KEPT = 256;

export interface HostsSecurityStoreOptions extends StrictFileOptions {
  home: string;
}

export type Change = (file: HostsSecurityFile) => HostsSecurityFile;

export interface HostsSecurityStore {
  /** Never throws; a file that must not be used sets `blocked`. */
  load(): Promise<void>;
  blocked(): ErrorPayload | null;
  coupling(ownPin: string): HostSecurityRecord | null;
  pendingRemovals(): readonly PendingRemovalRecord[];
  /** Written first, then in the memory of that moment; throws when it could not be written. */
  commit(change: Change): Promise<void>;
  /** In memory at once, written behind (a failure is logged and repeated by the next write or `flush`). */
  apply(change: Change): void;
  flush(): Promise<void>;
}

export function emptyRecord(ownPin: string, baseline: boolean): HostSecurityRecord {
  return { ownPin, baseline, known: [], expiresAt: null, notice: null, addressChangeAt: null };
}

/** Changes the record of `ownPin` (created when missing). */
export function withCoupling(
  ownPin: string,
  change: (record: HostSecurityRecord) => HostSecurityRecord,
  create: HostSecurityRecord = emptyRecord(ownPin, false),
): Change {
  return (file) => {
    const old = file.couplings.find((entry) => entry.ownPin === ownPin);
    const next = change(old ?? create);
    if (next === old) return file;
    const others = file.couplings.filter((entry) => entry.ownPin !== ownPin);
    return { ...file, couplings: [...others, next] };
  };
}

/** Changes the record of `ownPin`, if there is one. */
export function changeCoupling(
  ownPin: string,
  change: (record: HostSecurityRecord) => HostSecurityRecord,
): Change {
  return (file) =>
    file.couplings.some((entry) => entry.ownPin === ownPin) ? withCoupling(ownPin, change)(file) : file;
}

export function withoutCoupling(ownPin: string): Change {
  return (file) => {
    const couplings = file.couplings.filter((entry) => entry.ownPin !== ownPin);
    return couplings.length === file.couplings.length ? file : { ...file, couplings };
  };
}

/** Keeps only the records of couplings that still exist (a computer or a pending removal has its key). */
export function onlyCouplings(ownPins: ReadonlySet<string>): Change {
  return (file) => {
    const couplings = file.couplings.filter((entry) => ownPins.has(entry.ownPin));
    return couplings.length === file.couplings.length ? file : { ...file, couplings };
  };
}

export function withPending(removal: PendingRemovalRecord): Change {
  return (file) => ({
    ...file,
    pendingRemovals: [...file.pendingRemovals.filter((entry) => entry.hostId !== removal.hostId), removal],
  });
}

export function withoutPending(hostId: string): Change {
  return (file) => {
    const pendingRemovals = file.pendingRemovals.filter((entry) => entry.hostId !== hostId);
    return pendingRemovals.length === file.pendingRemovals.length ? file : { ...file, pendingRemovals };
  };
}

/** Announces process `id` (written before its first connection). */
export function withInstance(ownPin: string, id: string, at: Date, baseline: boolean): Change {
  return withCoupling(
    ownPin,
    (record) => {
      if (record.known.some((entry) => entry.id === id)) return record;
      const known = [...record.known, { id, at: at.toISOString() }];
      if (known.length <= LIMITS.knownInstancesMax) return { ...record, known };
      // Hundreds of starts without one connection: an entry the other computer may still name goes.
      // Its list is adopted again then – never taken for a copy.
      return { ...record, known: known.slice(-LIMITS.knownInstancesMax), baseline: false };
    },
    emptyRecord(ownPin, baseline),
  );
}

/** After a check against the list of the other computer (`shown`): adopted, or made smaller. */
export function withShown(ownPin: string, shown: readonly string[], at: Date): Change {
  return changeCoupling(ownPin, (record) => {
    const adopted = record.baseline
      ? []
      : shown
          .filter((id) => !record.known.some((entry) => entry.id === id))
          .map((id) => ({ id, at: at.toISOString() }));
    const named = new Set(shown);
    let surplus = adopted.length + record.known.length - KNOWN_INSTANCES_KEPT;
    const known = [...adopted, ...record.known].filter((entry) => {
      if (surplus <= 0 || named.has(entry.id)) return true;
      surplus -= 1;
      return false;
    });
    if (record.baseline && known.length === record.known.length) return record;
    return { ...record, baseline: true, known };
  });
}

/** A copy that was found says more than the reason of the other computer; a new address says the least. */
const NOTICE_RANK: Readonly<Record<RemoteHostNotice['kind'], number>> = {
  address_changed: 0,
  expired: 1,
  misuse: 2,
  foreign_instance: 3,
};

/** Sets the notice unless a stronger one is still unconfirmed. */
export function withHostNotice(ownPin: string, notice: RemoteHostNotice): Change {
  return changeCoupling(ownPin, (record) =>
    record.notice !== null && NOTICE_RANK[record.notice.kind] > NOTICE_RANK[notice.kind]
      ? record
      : { ...record, notice },
  );
}

/** All changes as one (one write). */
export function allOf(...changes: readonly Change[]): Change {
  return (file) => changes.reduce((value, change) => change(value), file);
}

export function createHostsSecurityStore(options: HostsSecurityStoreOptions): HostsSecurityStore {
  const file = path.join(options.home, HOSTS_SECURITY_FILE);
  const log = (options.logger ?? rootLogger).child({ module: 'hostsSecurity' });
  let state: HostsSecurityFile = {
    schemaVersion: HOSTS_SECURITY_SCHEMA_VERSION,
    couplings: [],
    pendingRemovals: [],
  };
  let blocked: ErrorPayload | null = null;
  let loading: Promise<void> | null = null;
  let queue: Promise<void> = Promise.resolve();
  let dirty = false;

  /** Queues a write of `value()` (evaluated when it starts, checked against the schema), then `written`. */
  const enqueue = (value: () => HostsSecurityFile, written?: () => void): Promise<void> => {
    const job = queue.then(async () => {
      if (blocked !== null) throw new Error('hosts-security.json is blocked (unreadable or newer version)');
      dirty = false;
      await writeStrictJson(file, hostsSecurityFileSchema.parse(value()), options);
      written?.();
    });
    queue = job.catch(() => {
      dirty = true;
    });
    return job;
  };

  return {
    load() {
      loading ??= (async () => {
        try {
          const read = await readStrictJson(
            file,
            hostsSecurityFileSchema,
            HOSTS_SECURITY_SCHEMA_VERSION,
            options,
          );
          if (read.kind === 'ok') state = read.value;
        } catch (error) {
          blocked =
            error instanceof StoreVersionTooNewError
              ? error.error
              : makeError('STORE_WRITE_FAILED', { file: HOSTS_SECURITY_FILE, reason: 'unreadable' });
          options.warnings?.add(blocked);
          log.error({ err: error }, 'hosts-security.json could not be used – no connections');
        }
      })();
      return loading;
    },
    blocked: () => blocked,
    coupling: (ownPin) => state.couplings.find((entry) => entry.ownPin === ownPin) ?? null,
    pendingRemovals: () => state.pendingRemovals,
    commit: (change) =>
      enqueue(
        () => change(state),
        () => {
          state = change(state);
        },
      ),
    apply(change) {
      const next = change(state);
      if (next === state) return;
      state = next;
      dirty = true;
      enqueue(() => state).catch((error: unknown) => {
        log.error({ err: error }, 'hosts-security.json not written');
      });
    },
    async flush() {
      await queue;
      if (dirty && blocked === null) await enqueue(() => state);
    },
  };
}
