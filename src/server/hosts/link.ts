/**
 * One coupled computer while the role `control` is active (docs/wp/WP-76.md §B.6 "Steuernder
 * Rechner: Client", WP-75 §4.3): its `PinnedAgent` (all TLS options, pins and the connection proof),
 * the watcher (relay), the window connections and the HTTP requests of the forwarder.
 *
 * Watcher: `GET /remote/v1/health` (versions), then one lasting WebSocket with `clientHello.kind:
 * 'relay'` – no subscriptions, no commands. The first `host.state` (sent once the hub accepted the
 * relay's `clientHello`; `hello` comes before that) makes the computer `connected`;
 * `notify`/`notify.clear`/`notify.schedule` go to the relay listeners. The backoff starts over only after a
 * connection held `stableMs` (a relay accepted and dropped at once must not loop every second).
 * Failures:
 * - unreachable → retry with backoff (no loop: one timer, growing delays);
 * - other version (409, `hello`) → `incompatible`, no retry until `hosts.reconnect`;
 * - our key refused after the handshake twice in a row → `revoked`; that could also be somebody on the
 *   way, so the watcher goes on asking every `revokedRetryMs` (WP-120, §B.15.4) until it was refused at
 *   least FINAL_REFUSALS times over FINAL_REFUSALS_MS;
 * - HOST_REVOKED over the proven connection → `revoked` for good (pair again), except `expired`, which
 *   the other computer may still take back for 15 minutes (§B.15.1).
 * `incompatible` and `revoked` also end the window connections (HOST_INCOMPATIBLE/HOST_REVOKED).
 *
 * WP-120 (§B.15.5): every request carries this process (REMOTE_HEADERS.instance); the list of processes
 * in the `health` answer is compared (`inspect`) on every connect, once the relay is accepted and every
 * `couplingCheckMs`. A process that is not ours ends everything here (`foreign`). Until the first answer
 * proved that the other computer took this process in, windows and requests wait (otherwise all of
 * them would come as "new process" at once).
 */
import { randomBytes } from 'node:crypto';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Readable } from 'node:stream';
import type { Logger } from 'pino';
import { WebSocket, type RawData } from 'ws';
import { errorPayloadSchema, makeError, type ErrorPayload } from '@shared/errors';
import {
  REMOTE_HEADERS,
  REMOTE_PATHS,
  REMOTE_REASON_MISUSE,
  remoteHealthResponseSchema,
  type RemoteHealthResponse,
} from '@shared/http';
import type { HostRecord, RemoteHost, RemoteHostStatus, RemoteInstance } from '@shared/model';
import {
  HOST_REVOKED_REASONS,
  PROTOCOL_VERSION,
  WS_CLOSE,
  parseServerMessage,
  type ClientHelloMessage,
  type HostRevokedReason,
} from '@shared/protocol';
import { toError } from '../lib/async';
import { shouldLogRepeated } from '../lib/logger';
import {
  PinnedConnectionError,
  REMOTE_WS_CLIENT_OPTIONS,
  remoteVersionHeaders,
  type PinnedAgent,
} from '../secure/pinnedAgent';
import { connectionFailure, type ConnectionFailure } from './failures';
import { HostForwarderError, type RelayEvents, type UpstreamRequest, type UpstreamResponse } from './ports';
import { markWindowClosed } from './windows';

/** The WebSocket paths of the other computer the forwarder opens (WP-107: also the terminal). */
export type RemoteSocketPath = typeof REMOTE_PATHS.ws | typeof REMOTE_PATHS.terminalWs;

export interface HostsTiming {
  /** Delays between attempts while a computer is unreachable (the last one repeats). */
  backoffMs: readonly number[];
  /**
   * Second attempt after the other side dropped our key (before the computer counts as revoked).
   * Longer than the sharing side needs to notice dead sockets (heartbeat 30 s, two misses): a full
   * peer table refuses like a revoked key and must not end the coupling (security review).
   */
  revokeConfirmMs: number;
  /** A relay connection must hold this long before the backoff starts over. */
  stableMs: number;
  /** Health check, whole request. */
  healthTimeoutMs: number;
  /** `DELETE /remote/v1/peer/self` when a computer is removed. */
  unpairTimeoutMs: number;
  /** Forwarded HTTP requests: longest pause of the socket. */
  requestIdleMs: number;
  /** The relay hears nothing (no message, no ping) this long → closed and connected again. */
  relayIdleMs: number;
  /** Next question while `revoked` is not proven (§B.15.4). */
  revokedRetryMs: number;
  /** The list of processes is compared this often while connected (§B.15.5). */
  couplingCheckMs: number;
  /** A coupling whose process could not be written down is tried again. */
  storeRetryMs: number;
}

/** So many refusals after the handshake … */
export const FINAL_REFUSALS = 3;
/** … over at least this long count as "the coupling is gone" (§B.15.4). */
export const FINAL_REFUSALS_MS = 24 * 60 * 60_000;

export const HOSTS_TIMING: HostsTiming = {
  backoffMs: [1_000, 2_000, 5_000, 10_000, 30_000, 60_000],
  revokeConfirmMs: 70_000,
  stableMs: 30_000,
  healthTimeoutMs: 10_000,
  unpairTimeoutMs: 5_000,
  requestIdleMs: 30_000,
  // The hub pings every 30 s (HubTiming.heartbeatMs): two missed pings and a margin.
  relayIdleMs: 75_000,
  revokedRetryMs: 15 * 60_000,
  couplingCheckMs: 15 * 60_000,
  storeRetryMs: 60_000,
};

export interface HostLimits {
  /**
   * Window connections per computer. The sharing computer takes at most 16 sockets of the coupled
   * computer (WP-76 §B.10: windows + relay + HTTP): 12 windows + 1 relay + `httpSockets`.
   */
  windows: number;
  /** Concurrent HTTP sockets of the HTTP agent (blob, file, upload; WebSockets have their own agent). */
  httpSockets: number;
}

export const HOST_LIMITS: HostLimits = { windows: 12, httpSockets: 2 };

/**
 * The agents of one coupling (security review WP-82): HTTP at most `httpSockets` at a time, the
 * WebSockets (windows, watcher) on their own agent – never queued behind a slow download, and with
 * them the short `health` and unpair requests (one more socket: 12 + 1 + 2 + 1 = 16). Both
 * share one HandshakeGate, so the set-ups stay below the sharing side's per-address limit.
 */
export interface LinkAgents {
  http: PinnedAgent;
  ws: PinnedAgent;
  /** Secret of this process for this coupling (REMOTE_HEADERS.instance); written down before (§B.15.5). */
  instance: string;
}

export function destroyAgents(agents: LinkAgents | null): void {
  agents?.http.destroy();
  agents?.ws.destroy();
}

/** Largest body read from a health or error answer. */
const SMALL_BODY_BYTES = 16 * 1024;

export interface HostLinkDeps {
  appVersion: string;
  buildId: string;
  timing: HostsTiming;
  limits: HostLimits;
  logger: Logger;
  now: () => Date;
  /** Milliseconds that never jump (refusals over 24 h). */
  monotonic: () => number;
  /** Status, version or error changed. */
  changed: () => void;
  /** The relay connected (its `hello` was accepted). */
  connected: (at: Date) => void;
  /** Compares what the other computer knows about this coupling; a process that is not ours, or null. */
  inspect: (coupling: NonNullable<RemoteHealthResponse['coupling']>) => RemoteInstance | null;
  /** `inspect` found a copy (everything here has ended already): store and report it. */
  foreign: (instance: RemoteInstance) => void;
  /** The other computer said over a proven connection why it ended the coupling. */
  revoked: (reason: HostRevokedReason) => void;
  relay: RelayEvents;
}

/** Status, versions and error of a computer as `HostState.remoteHosts` shows them. */
type LinkState = Pick<RemoteHost, 'status' | 'appVersion' | 'protocolVersion' | 'lastError'>;

/** What the answer to `health` means. */
type HealthResult =
  | { kind: 'ok'; coupling: RemoteHealthResponse['coupling'] }
  | { kind: 'incompatible'; version: string | null; protocol: number | null }
  | { kind: 'revoked'; revocation: Revocation }
  | { kind: 'failure'; failure: ConnectionFailure };

function revokedError(revoked: Revocation): ErrorPayload {
  return makeError('HOST_REVOKED', revoked.reason === null ? {} : { reason: revoked.reason });
}

/** Reads at most `max` bytes of `stream` (more → null, stream destroyed). Never rejects. */
export function readSmallBody(stream: Readable, max = SMALL_BODY_BYTES): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (value: Buffer | null): void => {
      if (done) return;
      done = true;
      resolve(value);
    };
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) {
        stream.destroy();
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    stream.once('end', () => {
      finish(Buffer.concat(chunks));
    });
    stream.once('error', () => {
      finish(null);
    });
    stream.once('close', () => {
      finish(size <= max ? Buffer.concat(chunks) : null);
    });
  });
}

function parseJson(body: Buffer | null): unknown {
  if (body === null) return null;
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    return null;
  }
}

/** Version and protocol of a HOST_INCOMPATIBLE answer of the other computer (unknown → null). */
function incompatibleVersions(body: Buffer | null): { version: string | null; protocol: number | null } {
  const parsed = errorPayloadSchema.safeParse(parseJson(body));
  if (!parsed.success || parsed.data.code !== 'HOST_INCOMPATIBLE') return { version: null, protocol: null };
  const { version, protocol } = parsed.data.params;
  return {
    version: typeof version === 'string' && version.length <= 64 ? version : null,
    protocol: typeof protocol === 'number' && Number.isInteger(protocol) && protocol > 0 ? protocol : null,
  };
}

export interface Revocation {
  reason: HostRevokedReason | null;
}

function revocation(reason: unknown): Revocation {
  return { reason: HOST_REVOKED_REASONS.find((known) => known === reason) ?? null };
}

/** A HOST_REVOKED answer over a proven connection (null = something else). */
export function revokedAnswer(body: Buffer | null): Revocation | null {
  const parsed = errorPayloadSchema.safeParse(parseJson(body));
  if (!parsed.success || parsed.data.code !== 'HOST_REVOKED') return null;
  return revocation(parsed.data.params.reason);
}

function unreachable(reason: string): ErrorPayload {
  return makeError('HOST_UNREACHABLE', { reason });
}

function flatHeaders(message: IncomingMessage): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(message.headers)) {
    headers[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : value;
  }
  return headers;
}

const BLOB_PATH = /^\/remote\/v1\/blob\/[0-9a-f]{64}$/u;
/** A query string as `URLSearchParams.toString()` writes it (no raw spaces, `#`, CR/LF …). */
const SAFE_QUERY = /^[A-Za-z0-9%._~&=+*-]*$/u;

/** The forwarded requests the HTTP layer may ask for (defence in depth besides its fixed mapping). */
function forwardable(request: UpstreamRequest): boolean {
  if (!SAFE_QUERY.test(request.query)) return false;
  const read = request.method === 'GET' || request.method === 'HEAD';
  if (BLOB_PATH.test(request.path)) return read && request.query === '';
  if (request.path === REMOTE_PATHS.file) return read;
  if (request.path === REMOTE_PATHS.attachments) return request.method === 'POST';
  return false;
}

/** A request of the forwarder, or one of this module (`DELETE /remote/v1/peer/self`). */
export type LinkRequest = Omit<UpstreamRequest, 'method'> & { method: UpstreamRequest['method'] | 'DELETE' };

/** Host for `https.request` (IPv6 without brackets) and port of a record. */
export function hostTarget(record: Pick<HostRecord, 'address' | 'port'>): { host: string; port: number } {
  return { host: record.address.replace(/^\[(.*)\]$/u, '$1'), port: record.port };
}

/**
 * One HTTPS request to a coupled computer over its agent (all TLS options, pins and the connection
 * proof live there); only the version headers, the process (`instance`), `content-type` and
 * `content-length` are sent. `timeoutMs` bounds the whole request, `idleMs` the longest pause of the
 * socket. The request waits for one of the agent's `maxSockets` slots (`requestSlot`, WP-167).
 */
export async function upstreamRequest(
  agent: PinnedAgent,
  target: { host: string; port: number },
  appVersion: string,
  request: LinkRequest,
  options: { timeoutMs?: number; idleMs?: number; instance?: string; reason?: string } = {},
): Promise<UpstreamResponse> {
  const signals = [
    ...(request.signal === undefined ? [] : [request.signal]),
    ...(options.timeoutMs === undefined ? [] : [AbortSignal.timeout(options.timeoutMs)]),
  ];
  const headers: Record<string, string> = { ...remoteVersionHeaders(appVersion) };
  const contentType = request.headers['content-type'];
  const contentLength = request.headers['content-length'];
  if (contentType !== undefined) headers['content-type'] = contentType;
  if (contentLength !== undefined) headers['content-length'] = contentLength;
  if (options.instance !== undefined) headers[REMOTE_HEADERS.instance] = options.instance;
  if (options.reason !== undefined) headers[REMOTE_HEADERS.reason] = options.reason;
  const signal = signals.length <= 1 ? signals[0] : AbortSignal.any(signals);
  // A body may break while the request waits: never uncaught, the request below fails then.
  if (request.body !== undefined && !Buffer.isBuffer(request.body)) request.body.on('error', () => undefined);
  const releaseSlot = await agent.requestSlot(signal);
  return new Promise<UpstreamResponse>((resolve, reject) => {
    let req: ClientRequest;
    try {
      req = httpsRequest(
        {
          agent,
          host: target.host,
          port: target.port,
          method: request.method,
          path: request.query === '' ? request.path : `${request.path}?${request.query}`,
          headers,
          ...(signal === undefined ? {} : { signal }),
        },
        (res) => {
          // A late error (idle timeout, abort) must never become uncaught; consumers add their own.
          res.on('error', () => undefined);
          resolve({ status: res.statusCode ?? 0, headers: flatHeaders(res), body: res });
        },
      );
    } catch (error) {
      releaseSlot();
      reject(toError(error));
      return;
    }
    if (options.idleMs !== undefined) {
      req.setTimeout(options.idleMs, () => {
        req.destroy(new PinnedConnectionError('timeout'));
      });
    }
    req.on('error', reject);
    // Node hands the socket back to the pool right after 'close': free the slot after that.
    req.once('close', () => {
      process.nextTick(releaseSlot);
    });
    const body = request.body;
    if (body === undefined) req.end();
    else if (Buffer.isBuffer(body)) req.end(body);
    else if (body.destroyed) req.destroy(body.errored ?? new PinnedConnectionError('network'));
    else {
      body.on('error', (error: Error) => {
        req.destroy(error);
      });
      body.pipe(req);
    }
  });
}

/**
 * `DELETE /remote/v1/peer/self` over `agent` (§B.8, §B.15.4): it needs neither a version nor a process.
 * `confirmed` only for a 2xx answer or HOST_REVOKED – both over a proven connection. Rejects like
 * `upstreamRequest`.
 */
export async function requestUnpair(
  agent: PinnedAgent,
  target: { host: string; port: number },
  appVersion: string,
  options: { timeoutMs: number; misuse?: boolean },
): Promise<{ confirmed: boolean; status: number }> {
  const response = await upstreamRequest(
    agent,
    target,
    appVersion,
    { method: 'DELETE', path: REMOTE_PATHS.peerSelf, query: '', headers: {} },
    {
      timeoutMs: options.timeoutMs,
      ...(options.misuse === true ? { reason: REMOTE_REASON_MISUSE } : {}),
    },
  );
  const { status } = response;
  if (status >= 200 && status < 300) {
    response.body.resume();
    return { confirmed: true, status };
  }
  const revoked = revokedAnswer(await readSmallBody(response.body));
  // `expired` may be taken back for 15 minutes (§B.15.1), everything else is final.
  return { confirmed: revoked !== null && revoked.reason !== 'expired', status };
}

export class HostLink {
  record: HostRecord;
  private readonly deps: HostLinkDeps;
  private readonly log: Logger;
  private agents: LinkAgents | null = null;
  private state: LinkState = {
    status: 'connecting',
    appVersion: null,
    protocolVersion: null,
    lastError: null,
  };
  private lastConnectedAt: string | null;
  private relaySocket: WebSocket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private attempt = 0;
  private refusals = 0;
  /** Monotonic time of the first of `refusals`. */
  private refusedSince = 0;
  /** The coupling is over – proven, or refused long enough. Nothing is tried until `attach`. */
  private over = false;
  /** The key is being loaded (at first) or an attempt of the watcher is under way. */
  private attempting = true;
  /** The other computer answered a request of this process once. */
  private introduced = false;
  private readonly introductions = new Set<() => void>();
  private checkTimer: NodeJS.Timeout | null = null;
  /** Raised by every new attempt and by stop(): callbacks of an older attempt do nothing. */
  private cycle = 0;
  private stopped = false;
  private readonly windows = new Set<WebSocket>();
  private pendingWindows = 0;
  private invalidMessages = 0;
  private suspects = 0;
  /** The relay's client id on the other computer (stable while this server runs). */
  private readonly relayClientId = `cl_${randomBytes(16).toString('hex')}`;

  constructor(record: HostRecord, deps: HostLinkDeps) {
    this.record = record;
    this.deps = deps;
    this.log = deps.logger.child({ hostId: record.hostId });
    this.lastConnectedAt = record.lastConnectedAt;
  }

  view(): RemoteHost {
    const { hostId, name, color, address, port, addedAt } = this.record;
    return {
      hostId,
      name,
      color,
      address,
      port,
      ...this.state,
      lastConnectedAt: this.lastConnectedAt,
      addedAt,
      // Filled in by the service (from hosts-security.json).
      couplingExpiresAt: null,
      notice: null,
    };
  }

  get status(): RemoteHostStatus {
    return this.state.status;
  }

  /** The coupling's agent is loaded (false after a failed load: `hosts.reconnect` loads again). */
  get hasAgent(): boolean {
    return this.agents !== null;
  }

  /** Window connections that are open (diagnostics and tests). */
  windowCount(): number {
    return this.windows.size;
  }

  /** The coupling's agents are ready: start the watcher. */
  attach(agents: LinkAgents): void {
    if (this.stopped) {
      destroyAgents(agents);
      return;
    }
    destroyAgents(this.agents);
    this.agents = agents;
    this.over = false;
    this.introduced = false;
    this.reconnect();
  }

  /** The other computer confirmed a report (§B.15.5): there is nothing left to ask it for. */
  settled(): void {
    if (this.agents === null) this.over = true;
  }

  /** The coupling could not be loaded (key store, key file) or was reported – no agent, no retry. */
  failLoad(status: 'unreachable' | 'revoked', error: ErrorPayload): void {
    this.attemptEnded();
    this.setState({ ...this.state, status, lastError: error });
  }

  /** `hosts.reconnect`: a fresh attempt now (also after `incompatible` and `revoked`). */
  reconnect(): void {
    this.attempt = 0;
    this.refusals = 0;
    this.connect('connecting');
  }

  /** New name, color, address or port; another address or port ends the windows and connects again. */
  update(record: HostRecord): void {
    const moved = record.address !== this.record.address || record.port !== this.record.port;
    this.record = record;
    if (!moved) {
      this.deps.changed();
      return;
    }
    this.closeWindows(WS_CLOSE.HOST_UNREACHABLE);
    if (this.agents !== null) this.reconnect();
    else this.deps.changed();
  }

  /** Ends everything (role left, computer removed, shutdown); windows close with `code`. */
  stop(code: number): void {
    this.stopped = true;
    this.halt(code);
  }

  /** Ends every connection and the agents at once (kAuth is zeroed); `attach` brings new ones. */
  private halt(code: number): void {
    this.cycle += 1;
    this.clearTimer();
    this.closeRelay();
    this.closeWindows(code);
    destroyAgents(this.agents);
    this.agents = null;
    this.attemptEnded();
  }

  private haltAsRevoked(error: ErrorPayload): void {
    this.halt(WS_CLOSE.HOST_REVOKED);
    this.setState({ ...this.state, status: 'revoked', lastError: error });
  }

  closeWindows(code: number): void {
    for (const ws of [...this.windows]) {
      markWindowClosed(ws, code);
      ws.terminate();
    }
    this.windows.clear();
  }

  // ---- forwarder ----

  /**
   * Opens a window connection (open, version-checked by the other side) – or, WP-107 (E3), a
   * terminal connection (`REMOTE_PATHS.terminalWs`; counted like windows). Throws HostForwarderError.
   */
  async connectWindow(signal?: AbortSignal, path: RemoteSocketPath = REMOTE_PATHS.ws): Promise<WebSocket> {
    this.requireUsable();
    if (this.windows.size + this.pendingWindows >= this.deps.limits.windows) {
      this.log.warn({ limit: this.deps.limits.windows }, 'too many window connections to this computer');
      throw new HostForwarderError(unreachable('limit'));
    }
    this.pendingWindows += 1;
    try {
      await this.introduction(signal);
      this.requireUsable();
      return await this.openWindow(signal, path);
    } finally {
      this.pendingWindows -= 1;
    }
  }

  private openWindow(signal: AbortSignal | undefined, path: RemoteSocketPath): Promise<WebSocket> {
    let ws: WebSocket;
    try {
      ws = this.openSocket(path);
    } catch (error) {
      return Promise.reject(new HostForwarderError(connectionFailure(error).error));
    }
    return new Promise<WebSocket>((resolve, reject) => {
      let settled = false;
      const settle = (outcome: () => void): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        outcome();
      };
      const fail = (error: ErrorPayload): void => {
        settle(() => {
          ws.terminate();
          reject(new HostForwarderError(error));
        });
      };
      const onAbort = (): void => {
        fail(unreachable('closed'));
      };
      ws.once('open', () => {
        settle(() => {
          if (this.stopped) {
            ws.terminate();
            reject(new HostForwarderError(makeError('HOST_NOT_FOUND')));
            return;
          }
          this.windows.add(ws);
          ws.once('close', (code: number, reason: Buffer) => {
            const own = !this.windows.delete(ws);
            // Over the proven connection, like the relay (which may not be there right now).
            if (!own && code === WS_CLOSE.HOST_REVOKED) this.setRevoked(revocation(reason.toString('utf8')));
          });
          resolve(ws);
        });
      });
      ws.on('unexpected-response', (req, res) => {
        void readSmallBody(res).then((body) => {
          req.destroy();
          if (res.statusCode === 409) {
            const versions = incompatibleVersions(body);
            this.setIncompatible(versions.version, versions.protocol);
            fail(this.incompatibleError(versions.version, versions.protocol));
            return;
          }
          const revoked = revokedAnswer(body);
          if (revoked !== null) {
            this.setRevoked(revoked);
            fail(revokedError(revoked));
          } else fail(unreachable(`status_${String(res.statusCode ?? 0)}`));
        });
      });
      // Stays for the socket's lifetime: a late error must never become uncaught.
      ws.on('error', (error: Error) => {
        if (settled) return;
        const failure = connectionFailure(error);
        this.noteSuspect(failure);
        if (failure.kind === 'refused') {
          // Only the watcher decides `revoked` (a full connection table looks the same).
          this.kick();
          fail(unreachable('closed'));
        } else fail(failure.error);
      });
      ws.once('close', () => {
        fail(unreachable('closed'));
      });
      if (signal?.aborted === true) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** A forwarded request (fixed paths only). Throws HostForwarderError; a 4xx/5xx is a normal answer. */
  async request(request: UpstreamRequest): Promise<UpstreamResponse> {
    if (!forwardable(request)) throw new TypeError('request not forwarded');
    this.requireUsable();
    await this.introduction(request.signal);
    this.requireUsable();
    try {
      return await this.send(request, { idleMs: this.deps.timing.requestIdleMs });
    } catch (error) {
      if (request.signal?.aborted === true) throw new HostForwarderError(unreachable('closed'));
      const failure = connectionFailure(error);
      this.noteSuspect(failure);
      if (failure.kind === 'refused') {
        this.kick();
        throw new HostForwarderError(unreachable('closed'));
      }
      throw new HostForwarderError(failure.error);
    }
  }

  /**
   * `DELETE /remote/v1/peer/self` (§B.8 step 1): true when the other computer confirmed or had
   * already dropped this coupling, proven; false when that is not known (WP-120: the service asks
   * again later, §B.15.4).
   */
  async unpairRemote(): Promise<boolean> {
    if (this.isOver()) return true;
    if (this.agents === null) return false;
    try {
      const answer = await requestUnpair(this.agents.ws, this.target(), this.deps.appVersion, {
        timeoutMs: this.deps.timing.unpairTimeoutMs,
      });
      return answer.confirmed;
    } catch (error) {
      // The other computer closes the relay before it answers: that HOST_REVOKED (proven) ended the
      // agents and with them this request.
      if (this.isOver()) return true;
      this.log.info(
        { reason: connectionFailure(error).error.params.reason ?? 'refused' },
        'unpair not delivered',
      );
      return false;
    }
  }

  private isOver(): boolean {
    return this.over;
  }

  // ---- watcher ----

  private connect(status: RemoteHostStatus): void {
    const cycle = ++this.cycle;
    this.clearTimer();
    this.closeRelay();
    if (this.stopped || this.agents === null) return;
    if (status === 'connecting') this.setState({ ...this.state, status, lastError: null });
    this.attempting = true;
    void this.runCycle(cycle);
  }

  /** Windows and requests wait for the first answer to this process (§B.15.5), never after a failure. */
  private introduction(signal?: AbortSignal): Promise<void> {
    if (this.introduced || !this.attempting || signal?.aborted === true) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        this.introductions.delete(done);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      this.introductions.add(done);
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  private attemptEnded(): void {
    this.attempting = false;
    for (const done of [...this.introductions]) done();
  }

  private current(cycle: number): boolean {
    return cycle === this.cycle && !this.stopped;
  }

  private async runCycle(cycle: number): Promise<void> {
    const health = await this.health();
    if (!this.current(cycle)) return;
    if (health.kind === 'failure') {
      this.onFailure(health.failure);
      return;
    }
    if (!this.accept(health)) return;
    this.introduced = true;
    this.attemptEnded();
    this.openRelay(cycle);
  }

  /** What an answer of `health` means; false = the watcher is done. */
  private accept(health: Exclude<HealthResult, { kind: 'failure' }>): boolean {
    if (health.kind === 'incompatible') {
      this.setIncompatible(health.version, health.protocol);
      return false;
    }
    if (health.kind === 'revoked') {
      this.setRevoked(health.revocation);
      return false;
    }
    const foreign = health.coupling === null ? null : this.deps.inspect(health.coupling);
    if (foreign !== null) {
      this.log.warn('the other computer was used by a process that is not ours – a copy of this computer');
      this.haltAsRevoked(makeError('HOST_REVOKED', { reason: 'misuse' }));
      this.deps.foreign(foreign);
      return false;
    }
    // Not refused any more: refusals count from the start, and a `revoked` from refusals was none.
    this.refusals = 0;
    this.setState({
      ...this.state,
      appVersion: this.deps.appVersion,
      protocolVersion: PROTOCOL_VERSION,
      ...(this.state.status === 'revoked' ? { status: 'connecting', lastError: null } : {}),
    });
    return true;
  }

  /** Compares the processes once more (§B.15.5); a failed request changes nothing, the relay decides. */
  private async recheck(cycle: number): Promise<void> {
    const health = await this.health();
    if (!this.current(cycle)) return;
    if (health.kind !== 'failure' && !this.accept(health)) return;
    if (this.checkTimer !== null) clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => {
      this.checkTimer = null;
      if (this.current(cycle)) void this.recheck(cycle);
    }, this.deps.timing.couplingCheckMs);
    this.checkTimer.unref();
  }

  private async health(): Promise<HealthResult> {
    let response: UpstreamResponse;
    try {
      response = await this.send(
        { method: 'GET', path: REMOTE_PATHS.health, query: '', headers: {} },
        { timeoutMs: this.deps.timing.healthTimeoutMs },
        true,
      );
    } catch (error) {
      return { kind: 'failure', failure: connectionFailure(error) };
    }
    const body = await readSmallBody(response.body);
    if (response.status === 409) return { kind: 'incompatible', ...incompatibleVersions(body) };
    const failure = (reason: string): { kind: 'failure'; failure: ConnectionFailure } => ({
      kind: 'failure',
      failure: { kind: 'unreachable', error: unreachable(reason), suspect: false },
    });
    if (response.status !== 200) {
      const revoked = revokedAnswer(body);
      return revoked === null
        ? failure(`status_${String(response.status)}`)
        : { kind: 'revoked', revocation: revoked };
    }
    const parsed = remoteHealthResponseSchema.safeParse(parseJson(body));
    if (!parsed.success) return failure('closed');
    const { appVersion, protocolVersion, coupling } = parsed.data;
    if (appVersion !== this.deps.appVersion || protocolVersion !== PROTOCOL_VERSION) {
      return { kind: 'incompatible', version: appVersion, protocol: protocolVersion };
    }
    return { kind: 'ok', coupling };
  }

  private openRelay(cycle: number): void {
    let ws: WebSocket;
    try {
      ws = this.openSocket();
    } catch (error) {
      this.onFailure(connectionFailure(error));
      return;
    }
    this.relaySocket = ws;
    let opened = false;
    let accepted = false;
    let acceptedAt = 0;
    let handled = false;
    let socketError: unknown = null;
    let idle: NodeJS.Timeout | null = null;
    const alive = (): void => {
      if (idle !== null) clearTimeout(idle);
      idle = setTimeout(() => {
        this.log.info('relay silent – reconnecting');
        ws.terminate();
      }, this.deps.timing.relayIdleMs);
      idle.unref();
    };
    ws.on('unexpected-response', (req, res) => {
      handled = true;
      void readSmallBody(res).then((body) => {
        req.destroy();
        ws.terminate();
        if (!this.current(cycle)) return;
        if (res.statusCode === 409) {
          const versions = incompatibleVersions(body);
          this.setIncompatible(versions.version, versions.protocol);
          return;
        }
        const revoked = revokedAnswer(body);
        if (revoked !== null) this.setRevoked(revoked);
        else {
          this.onFailure({
            kind: 'unreachable',
            error: unreachable(`status_${String(res.statusCode ?? 0)}`),
            suspect: false,
          });
        }
      });
    });
    ws.on('open', () => {
      opened = true;
      alive();
      const hello: ClientHelloMessage = {
        type: 'clientHello',
        protocolVersion: PROTOCOL_VERSION,
        buildId: this.deps.buildId,
        clientId: this.relayClientId,
        presence: { focused: false, visible: false, viewingEntryId: null, typing: false },
        kind: 'relay',
      };
      ws.send(JSON.stringify(hello));
    });
    ws.on('ping', alive);
    ws.on('message', (data: RawData, isBinary: boolean) => {
      alive();
      if (!this.current(cycle) || isBinary) return;
      this.onRelayMessage(ws, data, () => {
        if (accepted) return;
        accepted = true;
        acceptedAt = Date.now();
        this.onConnected();
        // A copy may have come between the first check and this relay.
        void this.recheck(cycle);
      });
    });
    ws.on('error', (error: Error) => {
      socketError = error;
    });
    ws.on('close', (code: number, reason: Buffer) => {
      if (idle !== null) clearTimeout(idle);
      if (this.relaySocket === ws) this.relaySocket = null;
      if (handled || !this.current(cycle)) return;
      const wasConnected = this.state.status === 'connected';
      if (!opened) {
        const failure = connectionFailure(socketError ?? new PinnedConnectionError('network'));
        // `health` was answered a moment ago, so the coupling exists (a full table refuses the same way).
        if (failure.kind === 'unreachable') this.onFailure(failure);
        else this.onFailure({ kind: 'unreachable', error: unreachable('closed'), suspect: false });
      } else if (code === WS_CLOSE.HOST_REVOKED) {
        this.log.info('coupling revoked by the other computer');
        this.setRevoked(revocation(reason.toString('utf8')));
      } else if (code === WS_CLOSE.PROTOCOL_VERSION_MISMATCH) {
        this.setIncompatible(null, null);
      } else {
        if (wasConnected && Date.now() - acceptedAt >= this.deps.timing.stableMs) this.attempt = 0;
        this.onFailure({ kind: 'unreachable', error: unreachable('closed'), suspect: false });
      }
    });
  }

  private onRelayMessage(ws: WebSocket, data: RawData, accepted: () => void): void {
    const text = Buffer.isBuffer(data)
      ? data.toString('utf8')
      : Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.from(data).toString('utf8');
    const parsed = parseServerMessage(text);
    if (parsed.ok !== true) {
      this.invalidMessages += 1;
      if (parsed.ok === false && shouldLogRepeated(this.invalidMessages)) {
        this.log.warn({ error: parsed.error }, 'invalid message from the relay');
      }
      return;
    }
    const message = parsed.message;
    switch (message.type) {
      case 'hello':
        if (message.protocolVersion !== PROTOCOL_VERSION || message.serverVersion !== this.deps.appVersion) {
          this.setIncompatible(message.serverVersion.slice(0, 64), message.protocolVersion);
          ws.close();
          return;
        }
        return;
      case 'host.state':
        accepted();
        return;
      case 'notify':
        this.emitRelay((listener) => {
          listener.notify(this.record.hostId, message.notification);
        });
        return;
      case 'notify.clear':
        this.emitRelay((listener) => {
          listener.clear(this.record.hostId, message.entryId);
        });
        return;
      // WP-160: notices about plans of that computer.
      case 'notify.schedule':
        this.emitRelay((listener) => {
          listener.notifySchedule(this.record.hostId, message.notification);
        });
        return;
      default:
        return;
    }
  }

  private emitRelay(deliver: (listener: RelayEvents) => void): void {
    try {
      deliver(this.deps.relay);
    } catch (error) {
      this.log.error({ err: error }, 'relay listener failed');
    }
  }

  private onConnected(): void {
    const at = this.deps.now();
    this.refusals = 0;
    this.lastConnectedAt = at.toISOString();
    this.setState({
      status: 'connected',
      appVersion: this.deps.appVersion,
      protocolVersion: PROTOCOL_VERSION,
      lastError: null,
    });
    this.log.info('computer connected');
    this.deps.connected(at);
  }

  private onFailure(failure: ConnectionFailure): void {
    this.attemptEnded();
    this.noteSuspect(failure);
    const revoked = this.state.status === 'revoked';
    if (failure.kind === 'refused') {
      const at = this.deps.monotonic();
      if (this.refusals === 0) this.refusedSince = at;
      this.refusals += 1;
      if (this.refusals >= FINAL_REFUSALS && at - this.refusedSince >= FINAL_REFUSALS_MS) {
        this.log.warn('the other computer has refused this coupling for a day – it is over');
        this.over = true;
        this.haltAsRevoked((revoked ? this.state.lastError : null) ?? makeError('HOST_REVOKED'));
      } else if (revoked) this.schedule(this.deps.timing.revokedRetryMs);
      else if (this.refusals >= 2) {
        this.log.warn('the other computer refuses this coupling – revoked');
        this.showRevoked(makeError('HOST_REVOKED'));
      } else this.schedule(this.deps.timing.revokeConfirmMs);
      return;
    }
    if (revoked) {
      this.schedule(this.deps.timing.revokedRetryMs);
      return;
    }
    this.refusals = 0;
    this.setState({ ...this.state, status: 'unreachable', lastError: failure.error });
    const delays = this.deps.timing.backoffMs;
    const delay = delays[Math.min(this.attempt, delays.length - 1)] ?? 60_000;
    this.attempt += 1;
    // ±20 % so that several computers do not retry in lockstep.
    this.schedule(Math.round(delay * (0.8 + Math.random() * 0.4)));
  }

  private noteSuspect(failure: ConnectionFailure): void {
    if (!failure.suspect) return;
    this.suspects += 1;
    if (shouldLogRepeated(this.suspects)) {
      this.log.warn(
        { count: this.suspects },
        'the computer at this address is not the coupled one (pin or coupling secret)',
      );
    }
  }

  /** A window or request was refused after the handshake: let the watcher check soon. */
  private kick(): void {
    if (this.stopped || this.agents === null || this.timer === null) return;
    if (this.state.status === 'unreachable' || this.state.status === 'connecting') {
      this.schedule(0);
    }
  }

  /** HOST_REVOKED over the proven connection: over, unless the other computer may still take it back. */
  private setRevoked(revoked: Revocation): void {
    if (this.stopped || this.agents === null) return;
    if (revoked.reason === 'expired') this.showRevoked(revokedError(revoked));
    else {
      this.over = true;
      this.haltAsRevoked(revokedError(revoked));
    }
    if (revoked.reason !== null) this.deps.revoked(revoked.reason);
  }

  /** `revoked` as far as known; asked again every `revokedRetryMs`. */
  private showRevoked(error: ErrorPayload): void {
    this.cycle += 1;
    this.closeRelay();
    this.closeWindows(WS_CLOSE.HOST_REVOKED);
    this.attemptEnded();
    this.setState({ ...this.state, status: 'revoked', lastError: error });
    this.schedule(this.deps.timing.revokedRetryMs);
  }

  private incompatibleError(version: string | null, protocol: number | null): ErrorPayload {
    return makeError('HOST_INCOMPATIBLE', {
      ...(version === null ? {} : { version }),
      ...(protocol === null ? {} : { protocol }),
    });
  }

  private setIncompatible(version: string | null, protocol: number | null): void {
    // The closing relay and a running check belong to the old attempt: they must not retry.
    this.cycle += 1;
    this.attemptEnded();
    this.clearTimer();
    this.closeRelay();
    this.closeWindows(WS_CLOSE.HOST_INCOMPATIBLE);
    this.setState({
      status: 'incompatible',
      appVersion: version ?? this.state.appVersion,
      protocolVersion: protocol ?? this.state.protocolVersion,
      lastError: this.incompatibleError(version, protocol),
    });
  }

  /** Why windows and requests are refused right away (null = try). */
  private refusal(): ErrorPayload | null {
    if (this.stopped) return makeError('HOST_NOT_FOUND');
    if (this.state.status === 'revoked') return this.state.lastError ?? makeError('HOST_REVOKED');
    if (this.state.status === 'incompatible') {
      return this.incompatibleError(this.state.appVersion, this.state.protocolVersion);
    }
    if (this.agents === null && !this.attempting) return this.state.lastError ?? unreachable('closed');
    return null;
  }

  private requireUsable(): void {
    const refusal = this.refusal();
    if (refusal !== null) throw new HostForwarderError(refusal);
  }

  private setState(next: LinkState): void {
    const before = JSON.stringify(this.state);
    this.state = next;
    if (JSON.stringify(next) !== before) this.deps.changed();
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect(this.state.status);
    }, delayMs);
    this.timer.unref();
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private closeRelay(): void {
    const ws = this.relaySocket;
    this.relaySocket = null;
    ws?.terminate();
    if (this.checkTimer !== null) clearTimeout(this.checkTimer);
    this.checkTimer = null;
  }

  // ---- transport ----

  private target(): { host: string; port: number } {
    return hostTarget(this.record);
  }

  private openSocket(path: RemoteSocketPath = REMOTE_PATHS.ws): WebSocket {
    const agents = this.agents;
    if (agents === null) throw new PinnedConnectionError('destroyed');
    const { host, port } = this.target();
    const urlHost = host.includes(':') ? `[${host}]` : host;
    // Only the two fixed paths – never one from a request (§B.13).
    return new WebSocket(`wss://${urlHost}:${String(port)}${path}`, {
      agent: agents.ws,
      ...REMOTE_WS_CLIENT_OPTIONS,
      headers: {
        ...remoteVersionHeaders(this.deps.appVersion),
        [REMOTE_HEADERS.instance]: agents.instance,
      },
    });
  }

  /**
   * One HTTPS request over the coupling's HTTP agent (version and process headers added). `aside`:
   * over the WebSocket agent, whose connections do not wait behind running downloads (`health`).
   */
  private send(
    request: LinkRequest,
    options: { timeoutMs?: number; idleMs?: number },
    aside = false,
  ): Promise<UpstreamResponse> {
    const agents = this.agents;
    if (agents === null) return Promise.reject(new PinnedConnectionError('destroyed'));
    return upstreamRequest(aside ? agents.ws : agents.http, this.target(), this.deps.appVersion, request, {
      ...options,
      instance: agents.instance,
    });
  }
}
