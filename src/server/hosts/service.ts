/**
 * `HostsService` – the controlling side of "Several computers" (docs/wp/WP-75.md §4.3, WP-76 §B.6–B.8):
 * `hosts.json`, the coupling as client (`hosts.add`), one `PinnedAgent` per computer, status and
 * versions (`HostState.remoteHosts`), the watchers and the forwarder for the HTTP layer.
 *
 * Keys (§B.5): the coupling key is a key file `coupling:<hostId>` (`IdentityStore`), kAuth sits
 * DPAPI-protected in the record (`authKey`, purpose `auth:<hostId>`). Plaintext kAuth lives only in
 * the agent (zeroed by `destroy()`); the copies here are zeroed right after use. The pairing code
 * (a JS string in the command) cannot be overwritten; its decoded bytes are.
 *
 * Role (`RoleSide`, `role: 'control'`): `activate` creates the computers in status `connecting` and
 * loads their keys one after the other in the background (each a DPAPI call), then starts the
 * watchers; `deactivate` ends every connection – the couplings stay. All `hosts.*` commands need the
 * active role (REMOTE_ROLE_CONFLICT otherwise). File changes run one after the other.
 *
 * WP-120 (§B.15): `hosts-security.json` (`securityStore.ts`) holds per own key the processes this
 * computer announced – written before the first connection of a process (`instances.ts`) –, the notice
 * and the end of the coupling, and the removals that could not be told yet (`removals.ts`). A process
 * the other computer knows and we do not is a copy of this computer: the connection ends, the report is
 * written down and repeated until it is confirmed. `seal()` ends every connection synchronously; compose
 * calls it right before the home lock goes, so no second process of this home overlaps with this one.
 */
import type { Logger } from 'pino';
import type { WebSocket } from 'ws';
import { LIMITS, type HostId } from '@shared/common';
import { makeError } from '@shared/errors';
import { REMOTE_PATHS, type RemoteHealthResponse } from '@shared/http';
import {
  hostRecordSchema,
  pendingRemovalRecordSchema,
  type HostRecord,
  type MultiHostRole,
  type PendingRemoval,
  type PendingRemovalRecord,
  type RemoteHost,
  type RemoteInstance,
} from '@shared/model';
import { parsePairingCode } from '@shared/pairing';
import { WS_CLOSE, type HostCommand, type HostCommandName } from '@shared/protocol';
import type { ServerInstance } from '../config';
import { logger as rootLogger } from '../lib/logger';
import { computerName } from '../remote/addresses';
import { generateIdentity, makeIdentity } from '../secure/identity';
import { createIdentityStore, type FileIdentityStore } from '../secure/identityStore';
import {
  PairingClientError,
  pairWithHost,
  type PairWithHostOptions,
  type PairWithHostResult,
} from '../secure/pairingClient';
import { HandshakeGate, PinnedAgent, type PinnedAgentOptions } from '../secure/pinnedAgent';
import { pinsEqual } from '../secure/pins';
import { KeyStoreError, type Identity, type KeyStore } from '../secure/ports';
import { SECRET_BYTES } from '../secure/tlsProfile';
import type { StoreWarningSink } from '../store/jsonStore';
import { CommandError, type HostCommandHandler } from '../sync/ports';
import { createOwnInstances } from './instances';
import {
  HOSTS_TIMING,
  HOST_LIMITS,
  HostLink,
  destroyAgents,
  hostTarget,
  requestUnpair,
  type HostLimits,
  type HostsTiming,
  type LinkAgents,
} from './link';
import { pickColor, uniqueHostId } from './naming';
import { HostForwarderError, type HostForwarder, type HostsService, type RelayEvents } from './ports';
import { PendingRemovals, type RemovalEnd } from './removals';
import {
  HOSTS_SECURITY_FILE,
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
  type Change,
  type HostsSecurityStore,
} from './securityStore';
import { HOSTS_FILE, createHostsStore, type HostsStore } from './store';

export const HOSTS_COMMANDS = [
  'hosts.add',
  'hosts.update',
  'hosts.move',
  'hosts.remove',
  'hosts.reconnect',
  'hosts.dismissNotice',
  'hosts.dropPending',
] as const satisfies readonly HostCommandName[];

type AddCommand = Extract<HostCommand, { name: 'hosts.add' }>;

/** `lastConnectedAt` is written at most this often per computer. */
const LAST_CONNECTED_WRITE_MS = 60_000;
/** The reported end of a coupling moves with every contact: written when it moved this much. */
const EXPIRES_AT_WRITE_MS = 12 * 60 * 60_000;
/** Pending removals are asked for again after these delays (§B.15.4; the last one repeats). */
export const REMOVAL_BACKOFF_MS: readonly number[] = [
  5_000,
  30_000,
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 60 * 60_000,
  6 * 60 * 60_000,
];
const DAY_MS = 24 * 60 * 60_000;

export interface HostsServiceOptions {
  home: string;
  /** This server's version (REMOTE_HEADERS, compatibility) and build id (relay hello). */
  instance: Pick<ServerInstance, 'serverVersion' | 'buildId'>;
  keyStore: KeyStore;
  /** The role for REMOTE_ROLE_CONFLICT {role} while this side is inactive (default `off`). */
  currentRole?: () => MultiHostRole;
  warnings?: StoreWarningSink;
  identityStore?: FileIdentityStore;
  store?: HostsStore;
  securityStore?: HostsSecurityStore;
  /** The name this computer gives itself when pairing (default: the Windows computer name). */
  deviceName?: () => string;
  now?: () => Date;
  /** Milliseconds that never jump (default `performance.now`). */
  monotonic?: () => number;
  logger?: Logger;
  timing?: Partial<HostsTiming>;
  /** Default REMOVAL_BACKOFF_MS. */
  removalBackoffMs?: readonly number[];
  limits?: Partial<HostLimits>;
  /** Test seam (default `pairWithHost`). */
  pair?: (options: PairWithHostOptions) => Promise<PairWithHostResult>;
  /** Shorter agent timeouts (tests). */
  agentOptions?: Pick<PinnedAgentOptions, 'connectTimeoutMs' | 'proofTimeoutMs'>;
}

/**
 * WP-107 (E3, docs/wp/WP-76.md §B.13): the forwarder also opens the embedded terminal of the other
 * computer (`REMOTE_PATHS.terminalWs` over the coupling's pinned agent, counted like a window).
 */
export interface TerminalForwarder extends HostForwarder {
  /** Throws HostForwarderError like `connectWindow`. */
  connectTerminal(hostId: HostId, signal?: AbortSignal): Promise<WebSocket>;
}

/** The port plus what the role service and compose use (`ManagedRoleSide`). */
export interface Hosts extends HostsService {
  readonly forwarder: TerminalForwarder;
  /** Reads `hosts.json` so that `couplings()` is right before activation; idempotent. */
  prepare(): Promise<void>;
  /** Deactivates (server shutdown, tests). */
  close(): Promise<void>;
  /**
   * Ends every connection and wipes every secret synchronously, outside any queue; nothing connects
   * afterwards (§B.15.5 – right before the home lock is released, whatever the steps before did).
   */
  seal(): void;
  /** Open window connections of a computer (diagnostics and tests). */
  windowCount(hostId: HostId): number;
}

/** This process could not be written down (§B.15.5): no connection. */
class AnnounceError extends Error {
  constructor(cause?: unknown) {
    super('process not announced', { cause });
    this.name = 'AnnounceError';
  }
}

function commandError(code: Parameters<typeof makeError>[0], params: Parameters<typeof makeError>[1] = {}) {
  return new CommandError(makeError(code, params));
}

export function createHostsService(options: HostsServiceOptions): Hosts {
  const log = (options.logger ?? rootLogger).child({ module: 'hosts' });
  const now = options.now ?? (() => new Date());
  const timing: HostsTiming = { ...HOSTS_TIMING, ...options.timing };
  const limits: HostLimits = { ...HOST_LIMITS, ...options.limits };
  const appVersion = options.instance.serverVersion;
  const currentRole = options.currentRole ?? ((): MultiHostRole => 'off');
  const pair = options.pair ?? pairWithHost;
  const deviceName =
    options.deviceName ?? ((): string => computerName().slice(0, LIMITS.hostNameChars).trim() || 'parallax');
  const { keyStore } = options;
  const storeOptions = {
    home: options.home,
    logger: options.logger ?? rootLogger,
    ...(options.warnings === undefined ? {} : { warnings: options.warnings }),
  };
  const identityStore = options.identityStore ?? createIdentityStore({ ...storeOptions, keyStore });
  const store = options.store ?? createHostsStore(storeOptions);
  const security = options.securityStore ?? createHostsSecurityStore({ ...storeOptions, now });
  const monotonic = options.monotonic ?? (() => performance.now());
  /** The identifiers of this process – for its whole life, also over changes of the role. */
  const ownInstance = createOwnInstances();

  let records: HostRecord[] = [];
  let preparing: Promise<void> | null = null;
  let active = false;
  /** Raised by activate/deactivate: background loads of an older activation stop. */
  let epoch = 0;
  let sealed = false;
  const links = new Map<HostId, HostLink>();
  /** Pin of the own key of each computer in the list (from its key file). */
  const ownPins = new Map<HostId, string>();
  /** Short-lived agents outside the links (a failed pairing is taken back). */
  const looseAgents = new Set<PinnedAgent>();
  /** Host ids of pairings in progress (count as couplings, ids reserved). */
  const pending = new Set<HostId>();
  const pairings = new Set<AbortController>();
  const listeners = new Set<() => void>();
  const relayListeners = new Set<RelayEvents>();
  let lastState = '';

  const securityOf = (hostId: HostId): ReturnType<HostsSecurityStore['coupling']> => {
    const pin = ownPins.get(hostId);
    return pin === undefined ? null : security.coupling(pin);
  };

  const list = (): RemoteHost[] => {
    if (!active) return [];
    return records.flatMap((record) => {
      const view = links.get(record.hostId)?.view();
      if (view === undefined) return [];
      const known = securityOf(record.hostId);
      return [{ ...view, couplingExpiresAt: known?.expiresAt ?? null, notice: known?.notice ?? null }];
    });
  };

  const isListed = (hostId: HostId): boolean => records.some((record) => record.hostId === hostId);

  /** The removals that still have to be told (a reported computer stays in the list instead). */
  const unlisted = (): PendingRemovalRecord[] =>
    security.pendingRemovals().filter((removal) => !isListed(removal.hostId));

  const pendingRemovals = (): PendingRemoval[] => {
    if (!active) return [];
    return unlisted().map(({ hostId, name, address, port, removedAt, until }) => ({
      hostId,
      name,
      address,
      port,
      removedAt,
      until,
      lastError: removals.lastError(hostId),
    }));
  };

  const emit = (): void => {
    const next = JSON.stringify([list(), pendingRemovals()]);
    if (next === lastState) return;
    lastState = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        log.error({ err: error }, 'hosts listener failed');
      }
    }
  };

  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };

  const relay: RelayEvents = {
    notify(hostId, notification) {
      for (const listener of [...relayListeners]) listener.notify(hostId, notification);
    },
    clear(hostId, entryId) {
      for (const listener of [...relayListeners]) listener.clear(hostId, entryId);
    },
    notifySchedule(hostId, notification) {
      for (const listener of [...relayListeners]) listener.notifySchedule(hostId, notification);
    },
  };

  const requireActive = (): void => {
    if (!active) throw commandError('REMOTE_ROLE_CONFLICT', { role: currentRole() });
  };

  const requireWritable = (): void => {
    const blocked = store.blockedError() ?? security.blocked();
    if (blocked !== null) throw new CommandError(blocked);
  };

  /** Writes a change of `hosts-security.json` before it counts; STORE_WRITE_FAILED {file} on failure. */
  const commitSecurity = async (change: Change): Promise<void> => {
    try {
      await security.commit(change);
    } catch (error) {
      log.error({ err: error }, 'hosts-security.json not written');
      throw commandError('STORE_WRITE_FAILED', { file: HOSTS_SECURITY_FILE });
    }
  };

  /** Writes `next` and makes it the list; STORE_WRITE_FAILED {file} on failure (the list stays). */
  const saveRecords = async (next: HostRecord[]): Promise<void> => {
    try {
      await store.save(next);
    } catch (error) {
      log.error({ err: error }, 'hosts.json not written');
      throw commandError('STORE_WRITE_FAILED', { file: HOSTS_FILE });
    }
    records = next;
  };

  const prepare = (): Promise<void> => {
    preparing ??= (async () => {
      const [loaded] = await Promise.all([store.load(), security.load()]);
      records = loaded;
    })();
    return preparing;
  };

  // ---- copies, notices, end of the coupling (§B.15.5, §B.15.7) ----

  /** The `health` answer about a coupling: a process that is not ours, or null. */
  const inspect = (
    hostId: HostId,
    ownPin: string,
    coupling: NonNullable<RemoteHealthResponse['coupling']>,
  ): RemoteInstance | null => {
    const known = security.coupling(ownPin);
    // Written before the first connection; without it nothing could be compared – no connection then.
    if (known === null) return null;
    const before = known.expiresAt === null ? null : Date.parse(known.expiresAt);
    if (before === null || Math.abs(Date.parse(coupling.expiresAt) - before) > EXPIRES_AT_WRITE_MS) {
      const { expiresAt } = coupling;
      security.apply(changeCoupling(ownPin, (record) => ({ ...record, expiresAt })));
    }
    const change = coupling.addressChange;
    const shown = known.addressChangeAt === null ? null : Date.parse(known.addressChangeAt);
    if (change !== null && (shown === null || Date.parse(change.at) > shown)) {
      security.apply(
        allOf(
          changeCoupling(ownPin, (record) => ({ ...record, addressChangeAt: change.at })),
          withHostNotice(ownPin, { kind: 'address_changed', at: change.at, address: change.to }),
        ),
      );
    }
    const foreign = coupling.instances.filter(
      (instance) => !known.known.some(({ id }) => id === instance.id),
    );
    if (known.baseline && foreign.length > 0) {
      const latest = foreign.reduce((a, b) => (Date.parse(b.lastAt) > Date.parse(a.lastAt) ? b : a));
      emit();
      return latest;
    }
    if (!known.baseline) {
      log.warn(
        { hostId, adopted: foreign.length },
        'list of own processes was missing – the one of the other computer is taken over',
      );
    }
    security.apply(
      withShown(
        ownPin,
        coupling.instances.map(({ id }) => id),
        now(),
      ),
    );
    emit();
    return null;
  };

  const newRemoval = (
    record: HostRecord,
    ownPin: string,
    reason: PendingRemovalRecord['reason'],
  ): PendingRemovalRecord => {
    const { hostId, name, address, port, peerPin, peerCertificate, authKey } = record;
    const at = now();
    return pendingRemovalRecordSchema.parse({
      hostId,
      name,
      address,
      port,
      ownPin,
      peerPin,
      peerCertificate,
      authKey,
      reason,
      removedAt: at.toISOString(),
      until: new Date(at.getTime() + LIMITS.couplingMaxDays * DAY_MS).toISOString(),
    });
  };

  /**
   * A copy used the coupling (the link has ended everything already): first notice and report are
   * written, then the other computer is told, again and again until it confirms.
   */
  const reportCopy = (hostId: HostId, ownPin: string, foreign: RemoteInstance): void => {
    void serial(async () => {
      const record = records.find((entry) => entry.hostId === hostId);
      if (record === undefined || ownPins.get(hostId) !== ownPin) return;
      const removal = newRemoval(record, ownPin, 'misuse');
      const notice = withHostNotice(ownPin, {
        kind: 'foreign_instance',
        at: foreign.lastAt,
        address: foreign.address,
      });
      log.warn(
        { hostId, seen: foreign.lastAt, address: foreign.address },
        'copy reported to the other computer',
      );
      try {
        await security.commit(allOf(notice, withPending(removal)));
        if (active && !sealed) removals.start(removal);
      } catch (error) {
        // Not written: told once anyway; the next start finds the copy again.
        log.error({ err: error, hostId }, 'report of a copy not stored');
        security.apply(notice);
        if (active && !sealed) void removals.once(removal);
      }
      emit();
    });
  };

  const noteRevoked = (hostId: HostId, ownPin: string, kind: 'misuse' | 'expired'): void => {
    if (ownPins.get(hostId) !== ownPin) return;
    security.apply(withHostNotice(ownPin, { kind, at: now().toISOString(), address: null }));
    emit();
  };

  // ---- pending removals (§B.15.4) ----

  /** Deletes key, certificate, pins and secret of a coupling that is over here. */
  const forget = async (hostId: HostId, ownPin: string | null): Promise<void> => {
    try {
      await identityStore.remove(`coupling:${hostId}`);
    } catch (error) {
      log.warn({ err: error, hostId }, 'coupling key file not removed');
    }
    await security.commit(
      allOf(withoutPending(hostId), ...(ownPin === null ? [] : [withoutCoupling(ownPin)])),
    );
  };

  const endRemoval = (removal: PendingRemovalRecord, how: RemovalEnd | 'dropped'): Promise<void> =>
    serial(async () => {
      const { hostId, ownPin } = removal;
      const current = security.pendingRemovals().find((entry) => entry.hostId === hostId);
      if (current?.ownPin !== ownPin) return;
      if (isListed(hostId)) {
        await security.commit(withoutPending(hostId));
        if (how === 'confirmed' || how === 'refused') links.get(hostId)?.settled();
      } else {
        const pin = await identityStore.pinOf(`coupling:${hostId}`);
        // The key file belongs to another coupling by now: only the entry goes.
        if (pin !== null && !pinsEqual(pin, ownPin)) {
          await security.commit(allOf(withoutPending(hostId), withoutCoupling(ownPin)));
        } else await forget(hostId, ownPin);
      }
      emit();
    });

  const removals = new PendingRemovals({
    find: (hostId) => security.pendingRemovals().find((removal) => removal.hostId === hostId) ?? null,
    target: (removal) => records.find((record) => record.hostId === removal.hostId) ?? removal,
    loadIdentity: (hostId) => identityStore.load(`coupling:${hostId}`),
    keyStore,
    appVersion,
    timeoutMs: timing.unpairTimeoutMs,
    backoffMs: options.removalBackoffMs ?? REMOVAL_BACKOFF_MS,
    ...(options.agentOptions === undefined ? {} : { agentOptions: options.agentOptions }),
    now,
    monotonic,
    ended: (removal, how) => endRemoval(removal, how),
    changed: () => {
      emit();
    },
    logger: log,
  });

  /** A crash between the two files of a removal: what was decided is finished. Never throws. */
  const settleRemovals = async (): Promise<void> => {
    if (store.blockedError() !== null || security.blocked() !== null) return;
    for (const removal of [...security.pendingRemovals()]) {
      const { hostId, ownPin, reason } = removal;
      if (!isListed(hostId)) continue;
      const pin = ownPins.get(hostId);
      try {
        if (pin === undefined || !pinsEqual(pin, ownPin)) await security.commit(withoutPending(hostId));
        else if (reason === 'removed') {
          await saveRecords(records.filter((record) => record.hostId !== hostId));
        }
      } catch (error) {
        log.error({ err: error, hostId }, 'pending removal not settled');
      }
    }
  };

  /** The pins of the own keys; records of couplings that do not exist any more go. */
  const loadPins = async (): Promise<void> => {
    ownPins.clear();
    for (const { hostId } of records) {
      const pin = await identityStore.pinOf(`coupling:${hostId}`);
      if (pin !== null) ownPins.set(hostId, pin);
    }
  };

  const pruneSecurity = (): void => {
    // A key file that could not be read: its record stays.
    if (records.some(({ hostId }) => !ownPins.has(hostId))) return;
    const pins = new Set([
      ...records.flatMap(({ hostId }) => ownPins.get(hostId) ?? []),
      ...security.pendingRemovals().map(({ ownPin }) => ownPin),
    ]);
    security.apply(onlyCouplings(pins));
  };

  // ---- links ----

  const noteConnected = (hostId: HostId, at: Date): void => {
    void serial(async () => {
      const index = records.findIndex((record) => record.hostId === hostId);
      const old = records[index];
      if (old === undefined || store.blockedError() !== null) return;
      const last = old.lastConnectedAt === null ? null : Date.parse(old.lastConnectedAt);
      if (last !== null && at.getTime() - last < LAST_CONNECTED_WRITE_MS) return;
      const next = { ...old, lastConnectedAt: at.toISOString() };
      try {
        await saveRecords(records.with(index, next));
        links.get(hostId)?.update(next);
      } catch {
        // logged by saveRecords; the time is shown from memory anyway
      }
    });
  };

  const newLink = (record: HostRecord): HostLink => {
    const { hostId } = record;
    const ownPin = (): string => ownPins.get(hostId) ?? '';
    return new HostLink(record, {
      appVersion,
      buildId: options.instance.buildId,
      timing,
      limits,
      logger: log,
      now,
      changed: emit,
      monotonic,
      connected: (at) => {
        noteConnected(hostId, at);
      },
      inspect: (coupling) => inspect(hostId, ownPin(), coupling),
      foreign: (instance) => {
        reportCopy(hostId, ownPin(), instance);
      },
      revoked: (reason) => {
        noteRevoked(hostId, ownPin(), reason);
      },
      relay,
    });
  };

  /**
   * HTTP and WebSocket agents of one coupling, one shared handshake gate (each copies kAuth). The
   * process must have been announced before (`announce`).
   */
  const buildAgents = (
    identity: Identity,
    record: Pick<HostRecord, 'peerCertificate' | 'peerPin'>,
    authKey: Buffer,
  ): LinkAgents => {
    if (sealed) throw new Error('the controlling side is closed');
    const shared = {
      identity,
      peerCertificateDer: Buffer.from(record.peerCertificate, 'base64'),
      peerPin: record.peerPin,
      authKey,
      gate: new HandshakeGate(),
      ...options.agentOptions,
    };
    const http = new PinnedAgent({ ...shared, maxSockets: limits.httpSockets });
    try {
      return {
        http,
        ws: new PinnedAgent({ ...shared, keepAlive: false }),
        instance: ownInstance(identity.pin).secret,
      };
    } catch (error) {
      http.destroy();
      throw error;
    }
  };

  /** Writes down that this process uses the coupling (§B.15.5). Throws when that is not possible. */
  const announce = async (ownPin: string): Promise<void> => {
    const { id } = ownInstance(ownPin);
    const known = security.coupling(ownPin);
    if (known?.known.some((entry) => entry.id === id) === true) return;
    // Without a record the list of the other computer is adopted once (`baseline` false). A file that
    // must not be used throws.
    await security.commit(withInstance(ownPin, id, now(), false));
  };

  /**
   * Key file + DPAPI(kAuth) → agents (plaintext zeroed). Throws KeyStoreError, AnnounceError or a plain
   * Error (key missing/broken).
   */
  const loadAgents = async (record: HostRecord): Promise<LinkAgents> => {
    const identity = await identityStore.load(`coupling:${record.hostId}`);
    if (identity === null) throw new Error('coupling key missing');
    ownPins.set(record.hostId, identity.pin);
    try {
      await announce(identity.pin);
    } catch (error) {
      throw new AnnounceError(error);
    }
    const plain = await keyStore.unprotect(`auth:${record.hostId}`, Buffer.from(record.authKey, 'base64'));
    try {
      if (plain.length !== SECRET_BYTES) throw new KeyStoreError('failed');
      return buildAgents(identity, record, plain);
    } finally {
      plain.fill(0);
    }
  };

  const startLink = async (link: HostLink, startEpoch: number): Promise<void> => {
    const hostId = link.record.hostId;
    try {
      const agents = await loadAgents(link.record);
      if (epoch !== startEpoch || links.get(hostId) !== link || sealed) {
        destroyAgents(agents);
        return;
      }
      link.attach(agents);
    } catch (error) {
      if (epoch !== startEpoch || links.get(hostId) !== link) return;
      if (error instanceof AnnounceError) {
        // Fail closed: without the announcement this process would later look like a copy.
        log.error({ hostId, err: error.cause }, 'process not written down – no connection');
        link.failLoad('unreachable', makeError('HOST_UNREACHABLE', { reason: 'store' }));
        if (security.blocked() === null) {
          setTimeout(() => {
            if (epoch === startEpoch && links.get(hostId) === link && !link.hasAgent) {
              void startLink(link, startEpoch);
            }
          }, timing.storeRetryMs).unref();
        }
      } else if (error instanceof KeyStoreError) {
        log.error({ hostId, reason: error.reason }, 'coupling secret not readable (key store)');
        link.failLoad('unreachable', makeError('REMOTE_KEYSTORE_UNAVAILABLE'));
      } else {
        log.error({ hostId, err: error }, 'coupling key missing or broken – pair again');
        link.failLoad('revoked', makeError('HOST_REVOKED', { reason: 'key' }));
      }
    }
  };

  const loadLinks = async (startEpoch: number): Promise<void> => {
    // One after the other: every load decrypts a key and kAuth (DPAPI, keeps the start order stable).
    for (const link of [...links.values()]) {
      if (epoch !== startEpoch) return;
      const { hostId } = link.record;
      // A copy is being reported (§B.15.5): nothing but the report goes to that computer.
      if (security.pendingRemovals().some((removal) => removal.hostId === hostId)) {
        link.failLoad('revoked', makeError('HOST_REVOKED', { reason: 'misuse' }));
      } else await startLink(link, startEpoch);
    }
  };

  // ---- commands ----

  const add = async (cmd: AddCommand): Promise<{ hostId: HostId }> => {
    requireActive();
    requireWritable();
    const taken = cmd.replaceHostId === undefined ? findAddress(cmd) : undefined;
    if (taken !== undefined) {
      throw commandError('VALIDATION_FAILED', { reason: 'address_in_use', hostId: taken.hostId });
    }
    const code = parsePairingCode(cmd.code);
    if (code === null) throw commandError('VALIDATION_FAILED', { reason: 'code' });
    let reserved: HostId | null = null;
    let result: PairWithHostResult | null = null;
    try {
      let keyId: HostId;
      if (cmd.replaceHostId === undefined) {
        if (records.length + pending.size >= LIMITS.hostsMax) {
          throw commandError('VALIDATION_FAILED', { reason: 'limit' });
        }
        reserved = uniqueHostId(
          cmd.displayName,
          new Set([
            ...records.map((record) => record.hostId),
            ...security.pendingRemovals().map((removal) => removal.hostId),
            ...pending,
          ]),
        );
        pending.add(reserved);
        keyId = reserved;
      } else {
        // Pairing an existing entry again does not count twice towards LIMITS.hostsMax.
        keyId = findRecord(cmd.replaceHostId).record.hostId;
      }
      if (!(await keyStore.available())) throw commandError('REMOTE_KEYSTORE_UNAVAILABLE');
      const identity = generateIdentity(`coupling:${keyId}`);
      const controller = new AbortController();
      pairings.add(controller);
      try {
        result = await pair({
          address: cmd.address,
          port: cmd.port,
          code,
          deviceName: deviceName(),
          identity,
          appVersion,
          signal: controller.signal,
        });
      } catch (error) {
        if (controller.signal.aborted && !active) {
          throw commandError('REMOTE_ROLE_CONFLICT', { role: currentRole() });
        }
        if (error instanceof PairingClientError) throw new CommandError(error.error);
        throw error;
      } finally {
        pairings.delete(controller);
      }
      return { hostId: await commitPairing(cmd, identity, result, reserved) };
    } finally {
      code.fill(0);
      result?.authKey.fill(0);
      if (reserved !== null) pending.delete(reserved);
    }
  };

  /**
   * §B.7 step 8 after a verified macB: store key, kAuth, pins and this process (§B.15.5) – or undo
   * everything. Target: `replaceHostId`, else the new entry `reserved` (the other computer has a fresh
   * key in every window, so nothing else identifies an entry). A replaced entry keeps hostId, color,
   * place and addedAt; its old agent, key, notice, report and windows (HOST_REVOKED) go.
   */
  const commitPairing = async (
    cmd: AddCommand,
    generated: Identity,
    result: PairWithHostResult,
    reserved: HostId | null,
  ): Promise<HostId> => {
    /** Puts the key file back as it was (set while only the key file is new). */
    const undo: { key: (() => Promise<void>) | null } = { key: null };
    try {
      return await serial(async () => {
        requireWritable();
        const replaceId = cmd.replaceHostId;
        const index =
          replaceId === undefined ? -1 : records.findIndex((record) => record.hostId === replaceId);
        const old = records[index];
        if (replaceId !== undefined && old === undefined) {
          throw commandError('HOST_NOT_FOUND', { hostId: replaceId });
        }
        const hostId = old?.hostId ?? reserved;
        if (hostId === null) throw new Error('pairing without a target entry');
        const purpose = `coupling:${hostId}` as const;
        const identity =
          generated.purpose === purpose
            ? generated
            : makeIdentity(purpose, generated.privateKey, generated.certificateDer);
        const authKey = await keyStore.protect(`auth:${hostId}`, result.authKey);
        const previous =
          old === undefined ? null : await identityStore.load(purpose).catch((): Identity | null => null);
        await identityStore.save(identity);
        undo.key =
          previous === null ? () => identityStore.remove(purpose) : () => identityStore.save(previous);
        // The first and only process so far: what the other computer names from now on is known here.
        await commitSecurity(withInstance(identity.pin, ownInstance(identity.pin).id, now(), true));
        const oldPin = ownPins.get(hostId);
        const record = hostRecordSchema.parse({
          ...(old ?? {
            hostId,
            color: pickColor(records.map((host) => host.color)),
            addedAt: now().toISOString(),
            lastConnectedAt: null,
          }),
          name: cmd.displayName,
          address: cmd.address,
          port: cmd.port,
          peerPin: result.peerPin,
          peerCertificate: result.peerCertificateDer.toString('base64'),
          authKey: authKey.toString('base64'),
        });
        await saveRecords(old === undefined ? [...records, record] : records.with(index, record));
        undo.key = null;
        ownPins.set(hostId, identity.pin);
        if (old !== undefined) {
          links.get(hostId)?.stop(WS_CLOSE.HOST_REVOKED);
          links.delete(hostId);
          removals.cancel(hostId);
          security.apply(
            allOf(withoutPending(hostId), ...(oldPin === undefined ? [] : [withoutCoupling(oldPin)])),
          );
        }
        if (active && !sealed) {
          const link = newLink(record);
          links.set(hostId, link);
          link.attach(buildAgents(identity, record, result.authKey));
        }
        emit();
        log.info(
          { hostId, peerPin: result.peerPin },
          old === undefined ? 'computer added' : 'computer paired again',
        );
        return hostId;
      });
    } catch (error) {
      // The other computer already holds the coupling: ask it to drop it again (best effort).
      await undoRemote(generated, cmd, result);
      await undo.key?.().catch((failure: unknown) => {
        log.warn({ err: failure }, 'coupling key of a failed pairing not restored');
      });
      if (error instanceof CommandError) throw error;
      if (error instanceof KeyStoreError) throw commandError('REMOTE_KEYSTORE_UNAVAILABLE');
      log.error({ err: error }, 'coupling not stored');
      throw commandError('STORE_WRITE_FAILED', { file: HOSTS_FILE });
    }
  };

  const undoRemote = async (
    identity: Identity,
    target: Pick<HostRecord, 'address' | 'port'>,
    result: PairWithHostResult,
  ): Promise<void> => {
    let agent: PinnedAgent | null = null;
    try {
      agent = new PinnedAgent({
        identity,
        peerCertificateDer: result.peerCertificateDer,
        peerPin: result.peerPin,
        authKey: result.authKey,
        keepAlive: false,
        ...options.agentOptions,
      });
      looseAgents.add(agent);
      if (sealed) agent.destroy();
      const answer = await requestUnpair(agent, hostTarget(target), appVersion, {
        timeoutMs: timing.unpairTimeoutMs,
      });
      log.info({ status: answer.status }, 'coupling of a failed pairing dropped on the other computer');
    } catch {
      log.warn('coupling of a failed pairing could not be dropped on the other computer');
    } finally {
      if (agent !== null) looseAgents.delete(agent);
      agent?.destroy();
    }
  };

  /** The entry at this address and port, if any (pair that one again instead of a second one). */
  const findAddress = (target: { address: string; port: number }): HostRecord | undefined => {
    const wanted = hostTarget(target).host.toLowerCase();
    return records.find(
      (record) => record.port === target.port && hostTarget(record).host.toLowerCase() === wanted,
    );
  };

  const findRecord = (hostId: HostId): { index: number; record: HostRecord } => {
    const index = records.findIndex((record) => record.hostId === hostId);
    const record = records[index];
    if (record === undefined) throw commandError('HOST_NOT_FOUND', { hostId });
    return { index, record };
  };

  const update = (cmd: Extract<HostCommand, { name: 'hosts.update' }>): Promise<Record<string, never>> =>
    serial(async () => {
      requireActive();
      const { index, record } = findRecord(cmd.hostId);
      requireWritable();
      const next = hostRecordSchema.parse({
        ...record,
        name: cmd.displayName ?? record.name,
        color: cmd.color ?? record.color,
        address: cmd.address ?? record.address,
        port: cmd.port ?? record.port,
      });
      await saveRecords(records.with(index, next));
      links.get(next.hostId)?.update(next);
      emit();
      return {};
    });

  const move = (cmd: Extract<HostCommand, { name: 'hosts.move' }>): Promise<Record<string, never>> =>
    serial(async () => {
      requireActive();
      const { index, record } = findRecord(cmd.hostId);
      const target = Math.min(cmd.index, records.length - 1);
      if (target === index) return {};
      requireWritable();
      const next = records.filter((host) => host.hostId !== cmd.hostId);
      next.splice(target, 0, record);
      await saveRecords(next);
      emit();
      return {};
    });

  const remove = async (hostId: HostId): Promise<{ peerNotified: boolean }> => {
    requireActive();
    findRecord(hostId);
    requireWritable();
    // A report that was just confirmed is still being finished (file first, then the link): the link knows after it.
    await serial(() => Promise.resolve());
    // §B.8: 1. ask the other computer to drop the coupling …
    const peerNotified = (await links.get(hostId)?.unpairRemote()) ?? false;
    return serial(async () => {
      const record = records.find((entry) => entry.hostId === hostId);
      if (record === undefined) return { peerNotified };
      const ownPin = await identityStore.pinOf(`coupling:${hostId}`);
      const reported = security
        .pendingRemovals()
        .find((removal) => removal.hostId === hostId && removal.ownPin === ownPin);
      // … 2. not confirmed: written down FIRST, then asked for again and again (§B.15.4). Without a key
      // nobody can ask any more.
      const pendingNow =
        peerNotified || ownPin === null ? null : (reported ?? newRemoval(record, ownPin, 'removed'));
      if (pendingNow !== null && reported === undefined) {
        if (security.pendingRemovals().length >= LIMITS.hostsMax) {
          throw commandError('VALIDATION_FAILED', { reason: 'limit' });
        }
        await commitSecurity(withPending(pendingNow));
      }
      // … 3. then the entry goes.
      try {
        await saveRecords(records.filter((entry) => entry.hostId !== hostId));
      } catch (error) {
        if (pendingNow !== null && reported === undefined) security.apply(withoutPending(hostId));
        throw error;
      }
      links.get(hostId)?.stop(WS_CLOSE.HOST_REVOKED);
      links.delete(hostId);
      ownPins.delete(hostId);
      if (pendingNow === null) {
        removals.cancel(hostId);
        await forget(hostId, ownPin).catch((error: unknown) => {
          log.error({ err: error, hostId }, 'coupling not forgotten');
        });
      } else if (reported === undefined && active && !sealed) {
        removals.start(pendingNow, removals.firstDelayMs);
      }
      log.info({ hostId, peerNotified }, 'computer removed');
      emit();
      return { peerNotified };
    });
  };

  const dismissNotice = (hostId: HostId): Promise<Record<string, never>> =>
    serial(async () => {
      requireActive();
      findRecord(hostId);
      requireWritable();
      const pin = ownPins.get(hostId);
      if (pin !== undefined && (security.coupling(pin)?.notice ?? null) !== null) {
        await commitSecurity(changeCoupling(pin, (record) => ({ ...record, notice: null })));
        emit();
      }
      return {};
    });

  const dropPending = async (hostId: HostId): Promise<Record<string, never>> => {
    requireActive();
    requireWritable();
    const removal = unlisted().find((entry) => entry.hostId === hostId);
    if (removal === undefined) throw commandError('HOST_NOT_FOUND', { hostId });
    removals.cancel(hostId);
    try {
      await endRemoval(removal, 'dropped');
    } catch (error) {
      log.error({ err: error, hostId }, 'pending removal not dropped');
      removals.start(removal, removals.firstDelayMs);
      throw commandError('STORE_WRITE_FAILED', { file: HOSTS_SECURITY_FILE });
    }
    log.info({ hostId }, 'pending removal dropped');
    return {};
  };

  const reconnect = (hostId: HostId): Record<string, never> => {
    requireActive();
    findRecord(hostId);
    const link = links.get(hostId);
    if (link === undefined) throw commandError('HOST_NOT_FOUND', { hostId });
    if (link.hasAgent) link.reconnect();
    else void startLink(link, epoch);
    return {};
  };

  const handle = async (cmd: HostCommand): Promise<unknown> => {
    switch (cmd.name) {
      case 'hosts.add':
        return add(cmd);
      case 'hosts.update':
        return update(cmd);
      case 'hosts.move':
        return move(cmd);
      case 'hosts.remove':
        return remove(cmd.hostId);
      case 'hosts.reconnect':
        return reconnect(cmd.hostId);
      case 'hosts.dismissNotice':
        return dismissNotice(cmd.hostId);
      case 'hosts.dropPending':
        return dropPending(cmd.hostId);
      default:
        throw commandError('NOT_IMPLEMENTED', { command: cmd.name });
    }
  };

  const commands: HostCommandHandler = { names: HOSTS_COMMANDS, handle: (cmd) => handle(cmd) };

  // ---- forwarder ----

  const linkFor = (hostId: HostId): HostLink => {
    const link = active ? links.get(hostId) : undefined;
    if (link === undefined) throw new HostForwarderError(makeError('HOST_NOT_FOUND'));
    return link;
  };

  const forwarder: TerminalForwarder = {
    connectWindow(hostId, signal) {
      try {
        return linkFor(hostId).connectWindow(signal);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    connectTerminal(hostId, signal) {
      try {
        return linkFor(hostId).connectWindow(signal, REMOTE_PATHS.terminalWs);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    request(hostId, request) {
      try {
        return linkFor(hostId).request(request);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    closeWindows(hostId, code) {
      if (hostId === null) for (const link of links.values()) link.closeWindows(code);
      else links.get(hostId)?.closeWindows(code);
    },
  };

  // ---- role side ----

  const deactivate = (): Promise<void> =>
    serial(async () => {
      if (!active) return;
      active = false;
      epoch += 1;
      for (const controller of pairings) controller.abort();
      for (const link of links.values()) link.stop(WS_CLOSE.SERVER_SHUTDOWN);
      links.clear();
      removals.stop();
      log.info('controlling side inactive');
      emit();
      await Promise.resolve();
    });

  const seal = (): void => {
    sealed = true;
    epoch += 1;
    for (const controller of pairings) controller.abort();
    for (const link of links.values()) link.stop(WS_CLOSE.SERVER_SHUTDOWN);
    removals.stop();
    for (const agent of looseAgents) agent.destroy();
  };

  const service: Hosts = {
    role: 'control',
    commands,
    forwarder,
    list,
    pendingRemovals,
    couplings() {
      const count = records.length + pending.size + unlisted().length;
      // An unreadable file may hold couplings: fail closed for the role switch (ADR-224).
      return store.blockedError() !== null || security.blocked() !== null ? Math.max(count, 1) : count;
    },
    prepare,
    activate: () =>
      serial(async () => {
        if (active || sealed) return;
        await prepare();
        await loadPins();
        await settleRemovals();
        pruneSecurity();
        active = true;
        epoch += 1;
        for (const record of records) links.set(record.hostId, newLink(record));
        log.info({ computers: records.length }, 'controlling side active');
        for (const removal of security.pendingRemovals()) removals.start(removal);
        emit();
        void loadLinks(epoch);
      }),
    deactivate,
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onRelay(listener) {
      relayListeners.add(listener);
      return () => {
        relayListeners.delete(listener);
      };
    },
    async close() {
      await deactivate();
      await security.flush().catch((error: unknown) => {
        log.error({ err: error }, 'hosts-security.json not written');
      });
    },
    seal,
    windowCount: (hostId) => links.get(hostId)?.windowCount() ?? 0,
  };
  return service;
}
