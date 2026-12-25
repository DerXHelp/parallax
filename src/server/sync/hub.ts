import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import type { RawData } from 'ws';
import type { z } from 'zod';
import { LIMITS, type ClientId, type EntryId } from '@shared/common';
import { errorPayloadSchema, makeError, type ErrorPayload } from '@shared/errors';
import {
  hostStateSchema,
  remotePeerLevelSchema,
  sessionSummarySchema,
  type HostState,
  type RemotePeerLevel,
  type SessionSummary,
} from '@shared/model';
import {
  PROTOCOL_VERSION,
  WS_CLOSE,
  WS_PATH,
  REMOTE_ALLOWED_COMMANDS,
  REMOTE_MANAGE_COMMANDS,
  commandResultSchemas,
  isRemoteAllowedCommand,
  notifyScheduleSchema,
  notifySchema,
  parseClientMessage,
  sessionOpSchema,
  sessionSnapshotSchema,
  type AckMessage,
  type ClientHelloMessage,
  type ClientKind,
  type Command,
  type CommandName,
  type ConnectionAccess,
  type Notification,
  type PresenceState,
  type ScheduleNotification,
  type ServerMessage,
  type SessionOp,
  type SessionSnapshot,
  type HostRevokedReason,
} from '@shared/protocol';
import { applySessionOp, trimItems, type SessionViewState } from '@shared/sync';
import { isTestRun, type ServerInstance } from '../config';
import type { HubAttachOptions } from '../http/app';
import { replyError as replyHttpError, sendError as sendHttpError } from '../http/reply';
import { logger as rootLogger, shouldLogRepeated } from '../lib/logger';
import type { ConnectionOrigin, RemoteConnectionInfo, RemoteHubAttach } from '../remote/ports';
import { exceedsBytes, jsonBytes, newestWithin } from './lib/payload';
import { CommandError, type ClientPresence, type SessionPublisher, type SessionSource } from './ports';

/**
 * SyncHub (A.2, docs/architecture.md §3.1, §5): WebSocket handshake, channel 1 (host state and
 * summaries, throttled), channel 2 (per-entry subscriptions with seq, ring buffer, replay or
 * snapshot), server-side delta coalescing, command parsing with host-wide `cmdId` idempotency and
 * `ack`, presence, notifications. Implements the `SessionPublisher` port for the engine (WP-13)
 * and forwards commands/presence/subscriber counts to the `SessionSource` port.
 *
 * Contract for `SessionSource.loadView`: the returned view must contain every op published before
 * its promise settles (the hub assigns the current seq to it, R0-20).
 *
 * Remote connections (WP-78b, `RemoteHubAttach`, docs/wp/WP-76.md §B.6/§B.8): a socket of the
 * remote-access listener is a normal client with these differences – only REMOTE_ALLOWED_COMMANDS
 * (everything else, also an unknown name, → REMOTE_NOT_ALLOWED, fail closed); `clientHello.kind:
 * 'relay'` only here and at most one (no subscriptions, no commands); `host.state` goes out with
 * `remoteAccess: null`; presence carries `origin: 'remote'` and `kind`; their `cmdId`s live in an
 * own namespace of the idempotency cache. `closeRemote` detaches every remote connection at once:
 * from then on nothing is sent to it and nothing it sent runs (checked right before a command
 * executes – this replaces the coupling generation of §B.8 in the hub). Local connections are
 * unchanged.
 *
 * WP-107 (WP-76 §B.13, levels): a remote socket may carry `remote` (`RemoteSocketAccess`, set by the
 * remote-access service): the coupling level at the moment of each command. `control` allows
 * REMOTE_ALLOWED_COMMANDS, `manage` also REMOTE_MANAGE_COMMANDS (`isRemoteAllowedCommand(name,
 * level)`); an unknown level counts as `control`, a stale one (null: the generation changed) runs
 * nothing (HOST_REVOKED). `hello.access` reports the level, `CommandContext.access` carries it to the
 * engine, the remote-access state and login links are redacted only for `control`, and every command a
 * remote window runs is reported to `remote.executed` (connection log: `manage_command`, …).
 */

// =====================================================================================
// Types and options
// =====================================================================================

/**
 * WP-107: what a socket of the remote-access listener tells the hub about its coupling (absent on
 * local sockets and on older producers – a remote socket without it counts as `control`).
 */
export interface RemoteSocketAccess {
  /** The coupling level now; null = the connection's generation is stale (nothing may run). */
  level(): RemotePeerLevel | null;
  /** The hub runs `command` for this connection (only the name; never parameters). */
  executed?(command: CommandName): void;
}

/** The subset of a `ws` WebSocket the hub uses (real sockets and test fakes). */
export interface HubSocket {
  /** WP-107: set only on remote-access sockets. */
  readonly remote?: RemoteSocketAccess;
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  ping(): void;
  on(event: 'message', listener: (data: RawData, isBinary: boolean) => void): unknown;
  on(event: 'close', listener: (code: number, reason: Buffer) => void): unknown;
  on(event: 'pong', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

const SOCKET_OPEN = 1;

/** R0-28: in dev/test mode every published op (and summary/host state) is checked. */
export type OutgoingValidation = 'off' | 'log' | 'throw';

export interface HubTiming {
  /** Delta coalescing window (A.2: 30–50 ms). */
  deltaFlushMs: number;
  /** Min interval of throttled summary updates per entry. */
  summaryThrottleMs: number;
  /** A cached view/ring buffer without subscribers is dropped after this delay. */
  evictAfterMs: number;
  /** WebSocket ping interval; 0 = off. */
  heartbeatMs: number;
  /** Window for counting invalid messages. */
  invalidWindowMs: number;
  /** Sockets that ignore a close frame are terminated after this delay. */
  closeGraceMs: number;
}

export const DEFAULT_HUB_TIMING: HubTiming = {
  deltaFlushMs: LIMITS.deltaFlushMs,
  summaryThrottleMs: LIMITS.summaryThrottleMs,
  evictAfterMs: 60_000,
  heartbeatMs: 30_000,
  invalidWindowMs: 10_000,
  closeGraceMs: 2_000,
};

export const HUB_LIMITS = {
  /** More invalid messages within `invalidWindowMs` → close 4400. */
  maxInvalidMessages: 10,
  /** A client with more unsent data is too slow: close 1013, it reconnects and gets a snapshot. */
  maxBufferedBytes: 16 * 1024 * 1024,
  /** Ring buffer budget per entry in JSON chars (in addition to LIMITS.ringBufferOps). */
  ringBufferChars: 16 * 1024 * 1024,
  /**
   * WP-167: a replay above this (UTF-8 bytes) is answered with a snapshot, larger batches of live ops go
   * out as several messages – far below `LIMITS.wsMaxPayloadBytes`, above which the controlling computer
   * drops the connection (and would ask for the same replay again and again).
   */
  opsMessageBytes: 2 * 1024 * 1024,
  /** WP-167: a whole snapshot (items, decisions, detail) stays below this; its items give way. */
  snapshotMessageBytes: LIMITS.wsMaxPayloadBytes - 512 * 1024,
  /** Windows whose last focus is remembered across reconnects (ADR-129); the oldest go first. */
  focusMemory: 256,
} as const;

/** Close code for a slow consumer (standard "try again later"). */
export const WS_CLOSE_SLOW_CONSUMER = 1013;

export interface SyncHubOptions {
  source: SessionSource;
  instance: ServerInstance;
  /**
   * Default: `throw` under Vitest/NODE_ENV=test, otherwise `off`. The server passes
   * `config.validation` (default `log`, also in production – R3-05).
   */
  validation?: OutgoingValidation;
  timing?: Partial<HubTiming>;
  now?: () => Date;
  logger?: Logger;
}

export interface HubStats {
  /** Outgoing values that failed the schema check (`log` mode: dropped, not sent). */
  invalidOutgoing: number;
}

export interface HubEntryInfo {
  seq: number;
  cached: boolean;
  ringSize: number;
  subscribers: number;
  pendingDeltas: number;
}

export interface SyncHub extends SessionPublisher, RemoteHubAttach {
  /**
   * Registers `GET /api/ws` (WebSocket) on the app and disposes the hub when the app closes. The
   * route checks every upgrade with `authorizeUpgrade` in `preValidation` and again in the WS
   * handler (second line besides the app's onRequest guard, R1-01).
   */
  attach(app: FastifyInstance, options: HubAttachOptions): void;
  /** Takes over an authenticated WebSocket (called by the WS route; tests pass fakes). */
  handleConnection(socket: HubSocket): void;
  /** Debug/test view of one entry's sync state. */
  inspect(entryId: EntryId): HubEntryInfo | null;
  /** Counters for the diagnosis (R3-05): outgoing values dropped by the `log` validation. */
  stats(): HubStats;
  /** Stops all timers (sockets are closed by the app's preClose). */
  dispose(): void;
}

// =====================================================================================
// Internal state
// =====================================================================================

type ConnState = 'awaiting-hello' | 'open' | 'closed';

interface Conn {
  socket: HubSocket;
  state: ConnState;
  /** `remote` = handed over by the remote-access listener (handleRemoteConnection). */
  origin: ConnectionOrigin;
  /** From `clientHello` (`window` until then); `relay` only on a remote connection. */
  kind: ClientKind;
  /** Remote end of a remote connection (log context); null for local ones. */
  remote: RemoteConnectionInfo | null;
  clientId: ClientId | null;
  presence: PresenceState | null;
  lastFocusAt: Date | null;
  connectedAt: Date;
  /** Entries this connection receives live ops for. */
  subscriptions: Set<EntryId>;
  /** Latest subscribe/unsubscribe per entry (a pending subscribe answers only if still current). */
  subscribeGen: Map<EntryId, number>;
  invalidAt: number[];
  alive: boolean;
}

interface RingOp {
  seq: number;
  json: string;
}

type DeltaField = Extract<SessionOp, { op: 'item.delta' }>['field'];

interface PendingDelta {
  itemId: string;
  field: DeltaField;
  parts: string[];
}

interface EntryState {
  entryId: EntryId;
  /** Last assigned seq (starts at 0 per server instance; the first op gets 1). */
  seq: number;
  view: SessionViewState | null;
  loading: Promise<SessionViewState | null> | null;
  ring: RingOp[];
  ringChars: number;
  deltas: Map<string, PendingDelta>;
  deltaTimer: NodeJS.Timeout | null;
  subscribers: Set<Conn>;
  evictTimer: NodeJS.Timeout | null;
}

interface SummaryState {
  last: SessionSummary | null;
  lastSentAt: number;
  pending: SessionSummary | null;
  timer: NodeJS.Timeout | null;
}

interface CmdCacheEntry {
  ack: AckMessage | null;
  promise: Promise<AckMessage>;
  expiresAt: number;
}

/** Host-wide `cmdId → ack` cache: LRU `LIMITS.cmdCacheSize`, TTL `LIMITS.cmdCacheTtlMs` after completion. */
class CommandCache {
  private readonly entries = new Map<string, CmdCacheEntry>();

  get(cmdId: string, nowMs: number): CmdCacheEntry | undefined {
    const entry = this.entries.get(cmdId);
    if (entry === undefined) return undefined;
    this.entries.delete(cmdId);
    if (entry.ack !== null && entry.expiresAt <= nowMs) return undefined;
    this.entries.set(cmdId, entry);
    return entry;
  }

  pending(cmdId: string, promise: Promise<AckMessage>): void {
    this.entries.set(cmdId, { ack: null, promise, expiresAt: Number.POSITIVE_INFINITY });
    this.prune();
  }

  complete(cmdId: string, ack: AckMessage, nowMs: number): void {
    const entry = this.entries.get(cmdId);
    const expiresAt = nowMs + LIMITS.cmdCacheTtlMs;
    if (entry === undefined) this.entries.set(cmdId, { ack, promise: Promise.resolve(ack), expiresAt });
    else {
      entry.ack = ack;
      entry.expiresAt = expiresAt;
    }
    this.prune();
  }

  /** Oldest completed entries go first; running commands are never evicted. */
  private prune(): void {
    if (this.entries.size <= LIMITS.cmdCacheSize) return;
    for (const [cmdId, entry] of this.entries) {
      if (this.entries.size <= LIMITS.cmdCacheSize) break;
      if (entry.ack !== null) this.entries.delete(cmdId);
    }
  }
}

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return data.toString('utf8');
}

/** Raw `type` of a client message for `error.inReplyTo`. */
function rawType(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string') {
      return value.type.slice(0, 100);
    }
  } catch {
    // not JSON
  }
  return null;
}

/** Command names a remote window may send (raw strings, for messages that failed to parse). */
const REMOTE_ALLOWED_NAMES: ReadonlySet<string> = new Set(REMOTE_ALLOWED_COMMANDS);
/** … and those of the level `manage` (WP-107). */
const REMOTE_MANAGE_NAMES: ReadonlySet<string> = new Set(REMOTE_MANAGE_COMMANDS);

/** Raw `cmd.name` of a command message that failed to parse (for REMOTE_NOT_ALLOWED); null if absent. */
function rawCommandName(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || !('cmd' in value)) return null;
    const cmd: unknown = value.cmd;
    if (typeof cmd === 'object' && cmd !== null && 'name' in cmd && typeof cmd.name === 'string') {
      return cmd.name.slice(0, 100);
    }
  } catch {
    // not JSON
  }
  return null;
}

/**
 * Remote connections of the level `control` never see the remote-access state (pairing window, peer,
 * log counter – §B.6) nor login links; `manage` sees both (§B.13: without a desktop the sign-in of
 * `claude` opens in the controlling computer's browser). The pairing code is never in HostState.
 */
function redactForRemote(host: HostState): HostState {
  // Also the links of a running profile login (security review WP-82): whoever opens one and signs
  // in hands that account to the CLI on this computer – they stay on this computer.
  const loginLinks = host.profiles.some(
    (profile) => profile.login.url !== null || profile.login.manualUrl !== null,
  );
  if (host.remoteAccess === null && !loginLinks) return host;
  return {
    ...host,
    remoteAccess: null,
    profiles: loginLinks
      ? host.profiles.map((profile) =>
          profile.login.url === null && profile.login.manualUrl === null
            ? profile
            : { ...profile, login: { ...profile.login, url: null, manualUrl: null } },
        )
      : host.profiles,
  };
}

/** Only these summary fields are throttled (A.2); every other change is sent immediately. */
function withoutThrottledFields(
  summary: SessionSummary,
): Omit<SessionSummary, 'context' | 'lastActivityAt' | 'lastResultExcerpt'> {
  const { context: _context, lastActivityAt: _activity, lastResultExcerpt: _excerpt, ...rest } = summary;
  return rest;
}

function defaultValidation(): OutgoingValidation {
  return isTestRun() ? 'throw' : 'off';
}

// =====================================================================================
// Hub
// =====================================================================================

export function createSyncHub(options: SyncHubOptions): SyncHub {
  const { source, instance } = options;
  const timing: HubTiming = { ...DEFAULT_HUB_TIMING, ...options.timing };
  const validation = options.validation ?? defaultValidation();
  const now = options.now ?? (() => new Date());
  const log = (options.logger ?? rootLogger).child({ module: 'hub' });

  const conns = new Set<Conn>();
  const entries = new Map<EntryId, EntryState>();
  const summaries = new Map<EntryId, SummaryState>();
  const cmdCache = new CommandCache();
  let heartbeat: NodeJS.Timeout | null = null;
  let invalidOutgoing = 0;

  // ---- outgoing validation (R0-28; `log` also in production, R3-05) ----

  function checkOutgoing<T>(schema: z.ZodType<T>, value: T, what: string): boolean {
    if (validation === 'off') return true;
    const parsed = schema.safeParse(value);
    if (parsed.success && isDeepStrictEqual(parsed.data, value)) return true;
    const detail = parsed.success
      ? 'value changes under parse (undefined instead of null, missing default or extra key)'
      : `${parsed.error.issues[0]?.path.map(String).join('.') ?? ''}: ${parsed.error.issues[0]?.message ?? 'invalid'}`;
    if (validation === 'throw') throw new Error(`SyncHub: invalid ${what} – ${detail}`);
    invalidOutgoing += 1;
    if (shouldLogRepeated(invalidOutgoing)) {
      log.error({ what, detail, count: invalidOutgoing }, 'invalid outgoing value dropped');
    }
    return false;
  }

  // ---- sending ----

  function sendText(conn: Conn, text: string): void {
    if (conn.state === 'closed' || conn.socket.readyState !== SOCKET_OPEN) return;
    if (conn.socket.bufferedAmount > HUB_LIMITS.maxBufferedBytes) {
      log.warn({ clientId: conn.clientId }, 'slow consumer, closing');
      closeConn(conn, WS_CLOSE_SLOW_CONSUMER, 'slow consumer');
      return;
    }
    conn.socket.send(text);
  }

  /**
   * WP-167: a message above the payload limit would make the other computer drop the whole connection –
   * it is not sent there, but logged. Local windows have no limit for what they receive.
   */
  function tooLargeFor(conn: Conn, text: string, what: string): boolean {
    if (conn.origin !== 'remote' || !exceedsBytes(text, LIMITS.wsMaxPayloadBytes)) return false;
    log.error(
      { what, bytes: Buffer.byteLength(text, 'utf8'), max: LIMITS.wsMaxPayloadBytes },
      'message too large for a remote connection – not sent',
    );
    return true;
  }

  /** False: too large for this remote connection (an ack becomes an error ack, so nobody waits for it). */
  function send(conn: Conn, message: ServerMessage): boolean {
    const text = JSON.stringify(message);
    if (!tooLargeFor(conn, text, message.type)) {
      sendText(conn, text);
      return true;
    }
    if (message.type === 'ack') {
      const error = makeError('PAYLOAD_TOO_LARGE', {
        bytes: Buffer.byteLength(text, 'utf8'),
        max: LIMITS.wsMaxPayloadBytes,
      });
      sendText(conn, JSON.stringify({ type: 'ack', cmdId: message.cmdId, ok: false, error }));
    }
    return false;
  }

  function broadcast(message: ServerMessage): void {
    const text = JSON.stringify(message);
    for (const conn of conns) {
      if (conn.state === 'open' && !tooLargeFor(conn, text, message.type)) sendText(conn, text);
    }
  }

  function sendError(conn: Conn, error: ErrorPayload, inReplyTo: string | null): void {
    send(conn, { type: 'error', error, inReplyTo });
  }

  function closeConn(conn: Conn, code: number, reason: string): void {
    const socket = conn.socket;
    try {
      socket.close(code, reason);
    } catch (error) {
      log.debug({ err: error }, 'socket close failed');
    }
    setTimeout(() => {
      if (socket.readyState !== 3 /* CLOSED */) socket.terminate();
    }, timing.closeGraceMs).unref();
  }

  // ---- presence ----

  /**
   * Last focus per window (`clientId`) across reconnects (ADR-129, WP41-04): a window that comes
   * back unfocused (server restart, network, standby) keeps its rank for the notification target
   * instead of starting as "never focused". Map order = age of the last focus; bounded by
   * HUB_LIMITS.focusMemory (oldest out first).
   */
  const focusMemory = new Map<ClientId, Date>();

  function rememberFocus(clientId: ClientId, at: Date): void {
    focusMemory.delete(clientId);
    focusMemory.set(clientId, at);
    for (const oldest of focusMemory.keys()) {
      if (focusMemory.size <= HUB_LIMITS.focusMemory) break;
      focusMemory.delete(oldest);
    }
  }

  function presenceList(): ClientPresence[] {
    const list: ClientPresence[] = [];
    for (const conn of conns) {
      if (conn.state !== 'open' || conn.clientId === null || conn.presence === null) continue;
      const entry: ClientPresence = {
        clientId: conn.clientId,
        presence: conn.presence,
        lastFocusAt: conn.lastFocusAt,
        connectedAt: conn.connectedAt,
      };
      // Local connections keep their old shape (origin/kind absent = a local window).
      if (conn.origin === 'remote') {
        entry.origin = 'remote';
        entry.kind = conn.kind;
      }
      list.push(entry);
    }
    return list;
  }

  function notifyPresence(): void {
    try {
      source.onPresenceChanged(presenceList());
    } catch (error) {
      log.error({ err: error }, 'onPresenceChanged failed');
    }
  }

  // ---- entries: seq, view, ring buffer, deltas ----

  function entryFor(entryId: EntryId): EntryState {
    let entry = entries.get(entryId);
    if (entry === undefined) {
      entry = {
        entryId,
        seq: 0,
        view: null,
        loading: null,
        ring: [],
        ringChars: 0,
        deltas: new Map(),
        deltaTimer: null,
        subscribers: new Set(),
        evictTimer: null,
      };
      entries.set(entryId, entry);
    }
    return entry;
  }

  /** Only warm entries keep a ring buffer (a cold one has no client that could replay). */
  function isWarm(entry: EntryState): boolean {
    return entry.subscribers.size > 0 || entry.loading !== null || entry.evictTimer !== null;
  }

  function assign(entry: EntryState, op: SessionOp): RingOp {
    entry.seq += 1;
    const seq = entry.seq;
    const json = JSON.stringify({ seq, at: now().toISOString(), op });
    if (entry.view !== null) entry.view = trimItems(applySessionOp(entry.view, op), LIMITS.snapshotItems);
    const ringOp: RingOp = { seq, json };
    if (isWarm(entry)) {
      entry.ring.push(ringOp);
      entry.ringChars += json.length;
      while (
        entry.ring.length > LIMITS.ringBufferOps ||
        (entry.ringChars > HUB_LIMITS.ringBufferChars && entry.ring.length > 1)
      ) {
        const dropped = entry.ring.shift();
        if (dropped !== undefined) entry.ringChars -= dropped.json.length;
      }
    }
    return ringOp;
  }

  function takeDeltas(entry: EntryState, out: RingOp[]): void {
    if (entry.deltaTimer !== null) {
      clearTimeout(entry.deltaTimer);
      entry.deltaTimer = null;
    }
    if (entry.deltas.size === 0) return;
    const pending = [...entry.deltas.values()];
    entry.deltas.clear();
    for (const delta of pending) {
      const op: SessionOp = {
        op: 'item.delta',
        itemId: delta.itemId,
        field: delta.field,
        append: delta.parts.join(''),
      };
      // WP-167: checked once per merged delta, not per piece (`throw` reports at `publishOps`).
      if (validation === 'throw' || checkOutgoing(sessionOpSchema, op, `op ${op.op} of ${entry.entryId}`)) {
        out.push(assign(entry, op));
      }
    }
  }

  function sendOps(entry: EntryState, ops: readonly RingOp[]): void {
    if (ops.length === 0 || entry.subscribers.size === 0) return;
    for (const part of opsParts(ops)) {
      const text = opsMessage(entry.entryId, part);
      for (const conn of [...entry.subscribers]) {
        if (!tooLargeFor(conn, text, 'session.ops')) sendText(conn, text);
      }
    }
  }

  function opsMessage(entryId: EntryId, ops: readonly RingOp[]): string {
    return `{"type":"session.ops","entryId":${JSON.stringify(entryId)},"ops":[${ops.map((o) => o.json).join(',')}]}`;
  }

  /** WP-167: a batch of ops in messages of at most `HUB_LIMITS.opsMessageBytes` (one op at least). */
  function opsParts(ops: readonly RingOp[]): (readonly RingOp[])[] {
    if (!opsExceed(ops)) return [ops];
    const parts: RingOp[][] = [];
    let part: RingOp[] = [];
    let bytes = 0;
    for (const op of ops) {
      const size = Buffer.byteLength(op.json, 'utf8');
      if (part.length > 0 && bytes + size > HUB_LIMITS.opsMessageBytes) {
        parts.push(part);
        part = [];
        bytes = 0;
      }
      part.push(op);
      bytes += size;
    }
    parts.push(part);
    return parts;
  }

  /** The ops together are above `HUB_LIMITS.opsMessageBytes`. */
  function opsExceed(ops: readonly RingOp[]): boolean {
    let chars = 0;
    for (const op of ops) chars += op.json.length;
    if (chars * 3 <= HUB_LIMITS.opsMessageBytes) return false;
    let bytes = 0;
    for (const op of ops) bytes += Buffer.byteLength(op.json, 'utf8');
    return bytes > HUB_LIMITS.opsMessageBytes;
  }

  function scheduleDeltaFlush(entry: EntryState): void {
    if (entry.deltaTimer !== null || entry.deltas.size === 0) return;
    entry.deltaTimer = setTimeout(() => {
      entry.deltaTimer = null;
      const out: RingOp[] = [];
      takeDeltas(entry, out);
      sendOps(entry, out);
    }, timing.deltaFlushMs);
    entry.deltaTimer.unref();
  }

  function publishOps(entryId: EntryId, ops: SessionOp[]): void {
    // Validate first: a rejected op (throw mode) must not leave seqs assigned but unsent.
    // Deltas are checked when they are merged (takeDeltas).
    const valid = ops.filter(
      (op) =>
        (op.op === 'item.delta' && validation !== 'throw') ||
        checkOutgoing(sessionOpSchema, op, `op ${op.op} of ${entryId}`),
    );
    if (valid.length === 0) return;
    const entry = entryFor(entryId);
    const out: RingOp[] = [];
    for (const op of valid) {
      if (op.op === 'item.delta') {
        const key = `${op.itemId}\u0000${op.field}`;
        const pending = entry.deltas.get(key);
        if (pending === undefined)
          entry.deltas.set(key, { itemId: op.itemId, field: op.field, parts: [op.append] });
        else pending.parts.push(op.append);
        continue;
      }
      // Pending deltas go out before any other op of the entry (order stays intact).
      takeDeltas(entry, out);
      out.push(assign(entry, op));
    }
    sendOps(entry, out);
    scheduleDeltaFlush(entry);
  }

  function scheduleEviction(entry: EntryState): void {
    if (entry.evictTimer !== null || entry.subscribers.size > 0) return;
    entry.evictTimer = setTimeout(() => {
      entry.evictTimer = null;
      if (entry.subscribers.size > 0 || entry.loading !== null) return;
      // Flush pending deltas (their seqs must not be reused), then drop the cache. The seq stays.
      takeDeltas(entry, []);
      entry.view = null;
      entry.ring = [];
      entry.ringChars = 0;
    }, timing.evictAfterMs);
    entry.evictTimer.unref();
  }

  function cancelEviction(entry: EntryState): void {
    if (entry.evictTimer === null) return;
    clearTimeout(entry.evictTimer);
    entry.evictTimer = null;
  }

  function subscribersChanged(entry: EntryState): void {
    try {
      source.onSubscribersChanged(entry.entryId, entry.subscribers.size);
    } catch (error) {
      log.error({ err: error }, 'onSubscribersChanged failed');
    }
  }

  function addSubscriber(entry: EntryState, conn: Conn): void {
    conn.subscriptions.add(entry.entryId);
    if (entry.subscribers.has(conn)) return;
    entry.subscribers.add(conn);
    cancelEviction(entry);
    subscribersChanged(entry);
  }

  function removeSubscriber(entry: EntryState, conn: Conn): void {
    conn.subscriptions.delete(entry.entryId);
    if (!entry.subscribers.delete(conn)) return;
    subscribersChanged(entry);
    if (entry.subscribers.size === 0) scheduleEviction(entry);
  }

  async function ensureView(entry: EntryState): Promise<SessionViewState | null> {
    if (entry.view !== null) return entry.view;
    if (entry.loading === null) {
      const loading = (async () => {
        const loaded = await source.loadView(entry.entryId);
        if (loaded === null) return null;
        // WP-167: the loaded view already contains the deltas still collected – they get their seqs now
        // (with `view` null they are not applied), else their text would stand in the view twice.
        const out: RingOp[] = [];
        takeDeltas(entry, out);
        sendOps(entry, out);
        // R0-20: the hub owns the seq; the loaded view reflects every op published so far.
        entry.view ??= trimItems({ ...loaded, entryId: entry.entryId, seq: entry.seq }, LIMITS.snapshotItems);
        return entry.view;
      })();
      entry.loading = loading;
      const clear = () => {
        if (entry.loading === loading) entry.loading = null;
      };
      void loading.then(clear, clear);
    }
    return entry.loading;
  }

  function buildSnapshot(entry: EntryState, view: SessionViewState): SessionSnapshot {
    // R0-11: keep the snapshot's items under snapshotMaxChars, dropping the oldest (newest stays).
    // WP-167: counted in bytes, and less when decisions and detail need the room.
    const rest = jsonBytes({ decisions: view.decisions, detail: view.detail });
    const items = newestWithin(
      view.items.slice(Math.max(0, view.items.length - LIMITS.snapshotItems)),
      Math.min(LIMITS.snapshotMaxChars, HUB_LIMITS.snapshotMessageBytes - rest),
    );
    const hasEarlier = view.hasEarlier || items.length < view.items.length;
    return {
      type: 'session.snapshot',
      entryId: entry.entryId,
      seq: entry.seq,
      items,
      hasEarlier,
      decisions: view.decisions,
      detail: view.detail,
    };
  }

  /** The ops after `sinceSeq` (also none); null = a snapshot is needed (gap, or too much – WP-167). */
  function replayOf(entry: EntryState, sinceSeq: number): RingOp[] | null {
    if (sinceSeq > entry.seq) return null;
    if (sinceSeq === entry.seq) return [];
    const first = entry.ring[0];
    if (first === undefined || first.seq > sinceSeq + 1) return null;
    const ops = entry.ring.filter((o) => o.seq > sinceSeq);
    return opsExceed(ops) ? null : ops;
  }

  async function handleSubscribe(conn: Conn, entryId: EntryId, sinceSeq: number | undefined): Promise<void> {
    const gen = (conn.subscribeGen.get(entryId) ?? 0) + 1;
    conn.subscribeGen.set(entryId, gen);
    const entry = entryFor(entryId);
    cancelEviction(entry);
    let view: SessionViewState | null;
    try {
      view = await ensureView(entry);
    } catch (error) {
      log.error({ err: error, entryId }, 'loadView failed');
      if (conn.subscribeGen.get(entryId) === gen) {
        send(conn, { type: 'session.unavailable', entryId, error: makeError('INTERNAL_ERROR') });
      }
      if (entry.subscribers.size === 0) scheduleEviction(entry);
      return;
    }
    if (conn.state !== 'open' || conn.subscribeGen.get(entryId) !== gen) {
      if (entry.subscribers.size === 0) scheduleEviction(entry);
      return;
    }
    if (view === null) {
      removeSubscriber(entry, conn);
      send(conn, { type: 'session.unavailable', entryId, error: makeError('ENTRY_NOT_FOUND') });
      if (entry.seq === 0 && entry.subscribers.size === 0) {
        cancelEviction(entry);
        entries.delete(entryId);
      }
      return;
    }
    const replay = sinceSeq === undefined ? null : replayOf(entry, sinceSeq);
    if (replay !== null) {
      sendText(conn, opsMessage(entryId, replay));
    } else {
      // R1-02: ops published while `ensureView` settled replaced `entry.view` (and raised the seq);
      // the snapshot must come from that current view, not from the awaited (older) one.
      const snapshot = buildSnapshot(entry, entry.view ?? view);
      if (!checkOutgoing(sessionSnapshotSchema, snapshot, `snapshot of ${entryId}`)) {
        removeSubscriber(entry, conn);
        send(conn, { type: 'session.unavailable', entryId, error: makeError('INTERNAL_ERROR') });
        return;
      }
      if (!send(conn, snapshot)) {
        removeSubscriber(entry, conn);
        send(conn, { type: 'session.unavailable', entryId, error: makeError('PAYLOAD_TOO_LARGE') });
        if (entry.subscribers.size === 0) scheduleEviction(entry);
        return;
      }
    }
    addSubscriber(entry, conn);
  }

  function handleUnsubscribe(conn: Conn, entryId: EntryId): void {
    conn.subscribeGen.set(entryId, (conn.subscribeGen.get(entryId) ?? 0) + 1);
    const entry = entries.get(entryId);
    if (entry !== undefined) removeSubscriber(entry, conn);
  }

  // ---- commands ----

  async function execute(cmd: Command, cmdId: string, clientId: ClientId, conn: Conn): Promise<AckMessage> {
    // A remote connection detached by closeRemote (or closed) runs nothing – checked right before
    // the command reaches the source (WP-76 §B.8).
    if (conn.origin === 'remote' && conn.state !== 'open') {
      return { type: 'ack', cmdId, ok: false, error: makeError('HOST_REVOKED') };
    }
    // WP-107: the level at the moment of the command; a stale generation runs nothing.
    const level = conn.origin === 'remote' ? levelOf(conn) : null;
    if (conn.origin === 'remote' && level === null) {
      return { type: 'ack', cmdId, ok: false, error: makeError('HOST_REVOKED') };
    }
    if (level !== null && !isRemoteAllowedCommand(cmd.name, level)) {
      return { type: 'ack', cmdId, ok: false, error: makeError('REMOTE_NOT_ALLOWED', { command: cmd.name }) };
    }
    try {
      if (level !== null) reportExecuted(conn, cmd.name);
      const result = await source.handleCommand(
        cmd,
        level === null ? { clientId, cmdId } : { clientId, cmdId, access: level },
      );
      const schema: z.ZodType = commandResultSchemas[cmd.name];
      const parsed = schema.safeParse(result);
      if (!parsed.success) {
        log.error(
          { cmd: cmd.name, issue: parsed.error.issues[0] },
          'command result does not match its schema',
        );
        return {
          type: 'ack',
          cmdId,
          ok: false,
          error: makeError('INTERNAL_ERROR', { reason: 'invalid_result' }),
        };
      }
      return { type: 'ack', cmdId, ok: true, result: parsed.data };
    } catch (error) {
      if (error instanceof CommandError) {
        const payload = errorPayloadSchema.safeParse(error.error);
        if (payload.success) return { type: 'ack', cmdId, ok: false, error: payload.data };
        log.error({ cmd: cmd.name, error: error.error }, 'CommandError with invalid payload');
      } else {
        log.error({ err: error, cmd: cmd.name }, 'command failed');
      }
      return { type: 'ack', cmdId, ok: false, error: makeError('INTERNAL_ERROR') };
    }
  }

  /** Duplicate cmdId: the cached ack, or – while the command still runs – the same result later. */
  function sendCached(conn: Conn, entry: CmdCacheEntry): void {
    if (entry.ack !== null) {
      send(conn, entry.ack);
      return;
    }
    void entry.promise.then((ack) => {
      send(conn, ack);
    });
  }

  /** Remote `cmdId`s never meet local ones in the idempotency cache (no cached local ack leaks). */
  function cacheKey(conn: Conn, cmdId: string): string {
    return conn.origin === 'remote' ? `remote\u0000${cmdId}` : cmdId;
  }

  /**
   * WP-107: the coupling level of a remote connection now – unknown values count as `control`, null =
   * the connection's generation is stale. Local connections: null (never asked).
   */
  function levelOf(conn: Conn): RemotePeerLevel | null {
    const access = conn.socket.remote;
    if (access === undefined) return 'control';
    let raw: unknown;
    try {
      raw = access.level();
    } catch {
      return null;
    }
    if (raw === null) return null;
    const parsed = remotePeerLevelSchema.safeParse(raw);
    return parsed.success ? parsed.data : 'control';
  }

  /** `hello.access` / `CommandContext.access` of a connection. */
  function accessOf(conn: Conn): ConnectionAccess {
    return conn.origin === 'remote' ? (levelOf(conn) ?? 'control') : 'local';
  }

  /** The command report of a remote socket (connection log); a failing report never stops the command. */
  function reportExecuted(conn: Conn, name: CommandName): void {
    try {
      conn.socket.remote?.executed?.(name);
    } catch (error) {
      log.warn({ err: error, command: name }, 'remote command report failed');
    }
  }

  /** The host state as this connection may see it (redacted for remote `control`). */
  function hostFor(conn: Conn, host: HostState): HostState {
    if (conn.origin !== 'remote' || levelOf(conn) === 'manage') return host;
    return redactForRemote(host);
  }

  /** May this remote connection send a command of this (raw) name at all? The relay sends none. */
  function remoteMayTry(conn: Conn, name: string | null): boolean {
    if (conn.kind === 'relay' || name === null) return false;
    if (REMOTE_ALLOWED_NAMES.has(name)) return true;
    return REMOTE_MANAGE_NAMES.has(name) && levelOf(conn) === 'manage';
  }

  /** REMOTE_NOT_ALLOWED for a command a remote connection may not send. */
  function refuseRemote(conn: Conn, cmdId: string, command: string): void {
    log.warn({ command, kind: conn.kind, address: conn.remote?.address ?? null }, 'remote command refused');
    send(conn, { type: 'ack', cmdId, ok: false, error: makeError('REMOTE_NOT_ALLOWED', { command }) });
  }

  function handleCmd(conn: Conn, cmdId: string, cmd: Command): void {
    const clientId = conn.clientId;
    if (clientId === null) return;
    if (
      conn.origin === 'remote' &&
      (conn.kind === 'relay' || !isRemoteAllowedCommand(cmd.name, levelOf(conn) ?? 'control'))
    ) {
      refuseRemote(conn, cmdId, cmd.name);
      return;
    }
    const key = cacheKey(conn, cmdId);
    const cached = cmdCache.get(key, now().getTime());
    if (cached !== undefined) {
      sendCached(conn, cached);
      return;
    }
    const promise = execute(cmd, cmdId, clientId, conn);
    cmdCache.pending(key, promise);
    void promise.then((ack) => {
      cmdCache.complete(key, ack, now().getTime());
      send(conn, ack);
    });
  }

  // ---- incoming messages ----

  function countInvalid(conn: Conn): void {
    const t = now().getTime();
    conn.invalidAt = conn.invalidAt.filter((at) => t - at < timing.invalidWindowMs);
    conn.invalidAt.push(t);
    if (conn.invalidAt.length > HUB_LIMITS.maxInvalidMessages) {
      closeConn(conn, WS_CLOSE.PROTOCOL_ERROR, 'too many invalid messages');
    }
  }

  /** Why this hello's `kind` cannot be accepted (null = fine): a relay only remote, at most one. */
  function relayRefusal(conn: Conn, kind: ClientKind): string | null {
    if (kind !== 'relay') return null;
    if (conn.origin !== 'remote') return 'relay_local';
    for (const other of conns) {
      if (other !== conn && other.origin === 'remote' && other.kind === 'relay' && other.state === 'open') {
        return 'relay_exists';
      }
    }
    return null;
  }

  function handleHello(conn: Conn, message: ClientHelloMessage): void {
    if (message.protocolVersion !== PROTOCOL_VERSION) {
      sendError(
        conn,
        makeError('PROTOCOL_VERSION_MISMATCH', { server: PROTOCOL_VERSION, client: message.protocolVersion }),
        'clientHello',
      );
      closeConn(conn, WS_CLOSE.PROTOCOL_VERSION_MISMATCH, 'protocol version mismatch');
      return;
    }
    const refusal = relayRefusal(conn, message.kind);
    if (refusal !== null) {
      log.warn({ reason: refusal, origin: conn.origin }, 'relay hello refused');
      sendError(conn, makeError('INVALID_MESSAGE', { reason: refusal }), 'clientHello');
      closeConn(conn, WS_CLOSE.PROTOCOL_ERROR, 'relay not accepted');
      return;
    }
    let host: HostState;
    let list: SessionSummary[];
    try {
      host = source.hostState();
      list = source.listSummaries();
    } catch (error) {
      log.error({ err: error }, 'source failed during handshake');
      closeConn(conn, 1011, 'internal error');
      return;
    }
    conn.state = 'open';
    conn.kind = message.kind;
    conn.clientId = message.clientId;
    conn.presence = message.presence;
    if (message.presence.focused) {
      conn.lastFocusAt = now();
      rememberFocus(message.clientId, conn.lastFocusAt);
    } else {
      conn.lastFocusAt = focusMemory.get(message.clientId) ?? null;
    }
    if (checkOutgoing(hostStateSchema, host, 'host state')) {
      send(conn, { type: 'host.state', host: hostFor(conn, host) });
    }
    const valid = list.filter((summary) =>
      checkOutgoing(sessionSummarySchema, summary, `summary ${summary.entryId}`),
    );
    send(conn, { type: 'summaries.snapshot', summaries: valid });
    notifyPresence();
  }

  function onMessage(conn: Conn, data: RawData, isBinary: boolean): void {
    if (conn.state === 'closed') return;
    if (isBinary) {
      sendError(conn, makeError('INVALID_MESSAGE', { reason: 'binary' }), null);
      if (conn.state === 'awaiting-hello') closeConn(conn, WS_CLOSE.PROTOCOL_ERROR, 'clientHello required');
      else countInvalid(conn);
      return;
    }
    const text = rawToString(data);
    const parsed = parseClientMessage(text);

    if (conn.state === 'awaiting-hello') {
      if (parsed.ok && parsed.message.type === 'clientHello') {
        handleHello(conn, parsed.message);
        return;
      }
      const error = parsed.ok ? makeError('INVALID_MESSAGE', { reason: 'hello_required' }) : parsed.error;
      sendError(conn, error, rawType(text));
      closeConn(conn, WS_CLOSE.PROTOCOL_ERROR, 'clientHello required');
      return;
    }

    if (!parsed.ok) {
      const remoteName = conn.origin === 'remote' && parsed.cmdId !== null ? rawCommandName(text) : null;
      if (parsed.cmdId === null) sendError(conn, parsed.error, rawType(text));
      else if (conn.origin === 'remote' && !remoteMayTry(conn, remoteName)) {
        // Fail closed: an unknown or not allowed name gets no validation detail.
        refuseRemote(conn, parsed.cmdId, remoteName ?? 'unknown');
      } else {
        // Validation failures are cached like results (a resend gets the same ack).
        const key = cacheKey(conn, parsed.cmdId);
        const cached = cmdCache.get(key, now().getTime());
        if (cached !== undefined) sendCached(conn, cached);
        else {
          const ack: AckMessage = { type: 'ack', cmdId: parsed.cmdId, ok: false, error: parsed.error };
          cmdCache.complete(key, ack, now().getTime());
          send(conn, ack);
        }
      }
      countInvalid(conn);
      return;
    }

    const message = parsed.message;
    switch (message.type) {
      case 'clientHello':
        sendError(conn, makeError('INVALID_MESSAGE', { reason: 'duplicate_hello' }), 'clientHello');
        countInvalid(conn);
        return;
      case 'presence':
        conn.presence = message.presence;
        if (message.presence.focused) {
          conn.lastFocusAt = now();
          if (conn.clientId !== null) rememberFocus(conn.clientId, conn.lastFocusAt);
        }
        notifyPresence();
        return;
      case 'subscribe':
        if (conn.kind === 'relay') {
          // The relay watches channel 1 and receives notifications only (ADR-207).
          sendError(conn, makeError('REMOTE_NOT_ALLOWED', { command: 'subscribe' }), 'subscribe');
          return;
        }
        void handleSubscribe(conn, message.entryId, message.sinceSeq);
        return;
      case 'unsubscribe':
        handleUnsubscribe(conn, message.entryId);
        return;
      case 'cmd':
        handleCmd(conn, message.cmdId, message.cmd);
        return;
    }
  }

  /** Detaches a connection (idempotent): no more sends, subscriptions gone, presence updated. */
  function onClose(conn: Conn): void {
    if (conn.state === 'closed') return;
    const wasOpen = conn.state === 'open';
    conn.state = 'closed';
    conns.delete(conn);
    for (const entryId of [...conn.subscriptions]) {
      const entry = entries.get(entryId);
      if (entry !== undefined) removeSubscriber(entry, conn);
    }
    conn.subscriptions.clear();
    conn.subscribeGen.clear();
    if (wasOpen) notifyPresence();
    if (conns.size === 0) stopHeartbeat();
  }

  function ensureHeartbeat(): void {
    if (heartbeat !== null || timing.heartbeatMs <= 0) return;
    heartbeat = setInterval(() => {
      for (const conn of conns) {
        if (!conn.alive) {
          conn.socket.terminate();
          continue;
        }
        conn.alive = false;
        try {
          conn.socket.ping();
        } catch {
          conn.socket.terminate();
        }
      }
    }, timing.heartbeatMs);
    heartbeat.unref();
  }

  function stopHeartbeat(): void {
    if (heartbeat === null) return;
    clearInterval(heartbeat);
    heartbeat = null;
  }

  function connect(socket: HubSocket, origin: ConnectionOrigin, remote: RemoteConnectionInfo | null): void {
    const conn: Conn = {
      socket,
      state: 'awaiting-hello',
      origin,
      kind: 'window',
      remote,
      clientId: null,
      presence: null,
      lastFocusAt: null,
      connectedAt: now(),
      subscriptions: new Set(),
      subscribeGen: new Map(),
      invalidAt: [],
      alive: true,
    };
    conns.add(conn);
    socket.on('message', (data, isBinary) => {
      try {
        onMessage(conn, data, isBinary);
      } catch (error) {
        log.error({ err: error }, 'message handling failed');
        closeConn(conn, 1011, 'internal error');
      }
    });
    socket.on('close', () => {
      onClose(conn);
    });
    socket.on('error', (error) => {
      log.debug({ err: error }, 'socket error');
    });
    socket.on('pong', () => {
      conn.alive = true;
    });
    send(conn, {
      type: 'hello',
      protocolVersion: PROTOCOL_VERSION,
      buildId: instance.buildId,
      serverInstanceId: instance.serverInstanceId,
      serverVersion: instance.serverVersion,
      serverStartedAt: instance.startedAt,
      // WP-107 (§B.13): display only – every command is checked with the level of its moment.
      access: accessOf(conn),
    });
    ensureHeartbeat();
  }

  function handleConnection(socket: HubSocket): void {
    connect(socket, 'local', null);
  }

  // ---- remote connections (RemoteHubAttach, WP-78b) ----

  function handleRemoteConnection(socket: HubSocket, info: RemoteConnectionInfo): void {
    log.debug({ address: info.address, port: info.port }, 'remote connection');
    connect(socket, 'remote', { address: info.address, port: info.port });
  }

  function remoteConnections(): number {
    let count = 0;
    for (const conn of conns) if (conn.origin === 'remote') count += 1;
    return count;
  }

  /**
   * Unpair, key renewed, role left (§B.8 step 1): every remote connection is detached now (nothing
   * is sent to it any more, nothing it sends runs, presence drops it) and gets the close frame.
   */
  function closeRemote(code: number, reason?: HostRevokedReason): void {
    const remote = [...conns].filter((conn) => conn.origin === 'remote');
    if (remote.length === 0) return;
    log.info({ code, connections: remote.length }, 'closing remote connections');
    for (const conn of remote) {
      onClose(conn);
      closeConn(conn, code, reason ?? (code === WS_CLOSE.HOST_REVOKED ? 'coupling revoked' : 'closing'));
    }
  }

  // ---- channel 1: summaries (status immediately, context/activity ≤ 1/s per entry) ----

  function sendSummaryNow(state: SummaryState, summary: SessionSummary): void {
    if (state.timer !== null) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    state.pending = null;
    // WP-167: checked when it goes out, not for every state the throttle drops (`throw` reports at once).
    if (
      validation !== 'throw' &&
      !checkOutgoing(sessionSummarySchema, summary, `summary ${summary.entryId}`)
    ) {
      return;
    }
    state.last = summary;
    state.lastSentAt = now().getTime();
    broadcast({ type: 'summary.upsert', summary });
  }

  function publishSummary(summary: SessionSummary, urgent: boolean): void {
    if (validation === 'throw') checkOutgoing(sessionSummarySchema, summary, `summary ${summary.entryId}`);
    let state = summaries.get(summary.entryId);
    if (state === undefined) {
      state = { last: null, lastSentAt: 0, pending: null, timer: null };
      summaries.set(summary.entryId, state);
    }
    const significant =
      urgent ||
      state.last === null ||
      !isDeepStrictEqual(withoutThrottledFields(state.last), withoutThrottledFields(summary));
    const elapsed = now().getTime() - state.lastSentAt;
    if (significant || elapsed >= timing.summaryThrottleMs) {
      sendSummaryNow(state, summary);
      return;
    }
    state.pending = summary;
    if (state.timer !== null) return;
    const current = state;
    current.timer = setTimeout(() => {
      current.timer = null;
      if (current.pending !== null) sendSummaryNow(current, current.pending);
    }, timing.summaryThrottleMs - elapsed);
    current.timer.unref();
  }

  function removeSummary(entryId: EntryId): void {
    const state = summaries.get(entryId);
    if (state !== undefined) {
      if (state.timer !== null) clearTimeout(state.timer);
      summaries.delete(entryId);
    }
    broadcast({ type: 'summary.remove', entryId });
    const entry = entries.get(entryId);
    if (entry === undefined) return;
    for (const conn of [...entry.subscribers]) {
      removeSubscriber(entry, conn);
      send(conn, { type: 'session.unavailable', entryId, error: makeError('ENTRY_NOT_FOUND') });
    }
    takeDeltas(entry, []);
    cancelEviction(entry);
    entry.view = null;
    entry.ring = [];
    entry.ringChars = 0;
  }

  function publishHostState(host: HostState): void {
    if (!checkOutgoing(hostStateSchema, host, 'host state')) return;
    const text = JSON.stringify({ type: 'host.state', host });
    let redacted: string | null = null;
    for (const conn of conns) {
      if (conn.state !== 'open') continue;
      if (conn.origin === 'remote' && levelOf(conn) !== 'manage') {
        redacted ??= JSON.stringify({ type: 'host.state', host: redactForRemote(host) });
        sendText(conn, redacted);
      } else {
        sendText(conn, text);
      }
    }
  }

  function notify(clientId: ClientId, notification: Notification): void {
    const message: z.infer<typeof notifySchema> = { type: 'notify', notification };
    if (!checkOutgoing(notifySchema, message, 'notification')) return;
    const text = JSON.stringify(message);
    for (const conn of conns) if (conn.state === 'open' && conn.clientId === clientId) sendText(conn, text);
  }

  /** WP-160: like `notify`, without a session behind it. */
  function notifySchedule(clientId: ClientId, notification: ScheduleNotification): void {
    const message: z.infer<typeof notifyScheduleSchema> = { type: 'notify.schedule', notification };
    if (!checkOutgoing(notifyScheduleSchema, message, 'schedule notification')) return;
    const text = JSON.stringify(message);
    for (const conn of conns) if (conn.state === 'open' && conn.clientId === clientId) sendText(conn, text);
  }

  function clearNotification(entryId: EntryId): void {
    broadcast({ type: 'notify.clear', entryId });
  }

  function closeAll(code: number): void {
    for (const conn of [...conns])
      closeConn(conn, code, code === WS_CLOSE.AUTH_REVOKED ? 'auth revoked' : 'closing');
  }

  function dispose(): void {
    stopHeartbeat();
    for (const state of summaries.values()) {
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = null;
    }
    for (const entry of entries.values()) {
      if (entry.deltaTimer !== null) clearTimeout(entry.deltaTimer);
      entry.deltaTimer = null;
      cancelEviction(entry);
    }
  }

  return {
    publishOps,
    publishSummary,
    removeSummary,
    publishHostState,
    notify,
    notifySchedule,
    clearNotification,
    presence: presenceList,
    closeAll,
    handleConnection,
    handleRemoteConnection,
    remoteConnections,
    closeRemote,
    dispose,
    inspect: (entryId) => {
      const entry = entries.get(entryId);
      if (entry === undefined) return null;
      return {
        seq: entry.seq,
        cached: entry.view !== null,
        ringSize: entry.ring.length,
        subscribers: entry.subscribers.size,
        pendingDeltas: entry.deltas.size,
      };
    },
    stats: () => ({ invalidOutgoing }),
    attach: (app, attachOptions) => {
      app.route({
        method: 'GET',
        url: WS_PATH,
        // Second line (R1-01): a rejected upgrade gets the HTTP error answer, never a 101.
        preValidation: (request, reply, done) => {
          const error = attachOptions.authorizeUpgrade(request);
          if (error !== null) {
            replyHttpError(reply, error);
            return;
          }
          done();
        },
        handler: (_request, reply) =>
          sendHttpError(reply, makeError('INVALID_MESSAGE', { reason: 'upgrade_required' })),
        wsHandler: (socket, request) => {
          // Last resort if hooks were ever bypassed: an unauthorized socket never reaches the hub.
          if (attachOptions.authorizeUpgrade(request) !== null) {
            log.error('unauthorized WebSocket reached the WS handler – terminated');
            socket.terminate();
            return;
          }
          handleConnection(socket);
        },
      });
      app.addHook('onClose', (_instance, done) => {
        dispose();
        done();
      });
    },
  };
}
