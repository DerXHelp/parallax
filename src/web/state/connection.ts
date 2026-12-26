import { BUILD_ID } from '@shared/build';
import {
  LOCAL_HOST_ID,
  makeSessionKey,
  parseSessionKey,
  type ClientId,
  type EntryId,
  type HostId,
} from '@shared/common';
import { makeError, type ErrorCode, type ErrorPayload } from '@shared/errors';
import {
  PROTOCOL_VERSION,
  WS_CLOSE,
  cmdMessageSchema,
  parseCommandResult,
  parseServerMessage,
  type AckMessage,
  type ClientMessage,
  type Command,
  type CommandResult,
  type HelloMessage,
  type PresenceState,
  type SeqOp,
  type ServerMessage,
} from '@shared/protocol';
import { applySeqOps, viewStateFromSnapshot, type SessionViewState } from '@shared/sync';
import { DEFAULT_BACKOFF, backoffDelay, type BackoffOptions } from '@web/lib/backoff';
import { newCmdId } from '@web/lib/ids';
import type { AuthCheckResult } from './auth';
import { RELOAD_GUARD_MS, getWindowClientId, sessionReloadGuard, type ReloadGuard } from './client-id';
import { selectSessionHidden } from './presentation';
import {
  clientStore,
  removeSessions,
  updateHost,
  updateSession,
  type ClientState,
  type ClientStore,
  type ConnectionStatus,
  type HostPhase,
  type HostRecord,
  type SessionRecord,
} from './store';
import type { Transport } from './transport';

/**
 * Connection to one host (WP-02 §7, architecture §5): handshake with resync/reload, reconnect with
 * backoff (auth status first, §5.1), ref-counted subscriptions with `sinceSeq`, ops through the
 * shared reducer once per animation frame, commands with `cmdId` and a promise per `ack`,
 * presence after every change (debounced). `hostId` exists only here; the wire knows `entryId`.
 * Close 4503 ends in "server stopped"; close 4504 (restart for an update, WP-88b) in `restarting`:
 * attempts every 1–3 s for up to 5 min, then "server stopped" with UPDATE_RESTART_FAILED.
 */

/** A command failed: `error` is the server's (or a client-side) ErrorPayload – translate with `tError`. */
export class ClientCommandError extends Error {
  readonly error: ErrorPayload;

  constructor(error: ErrorPayload) {
    super(error.message ?? error.code);
    this.name = 'ClientCommandError';
    this.error = error;
  }

  get code(): ErrorCode {
    return this.error.code;
  }
}

/** Errors of `send()` as ErrorPayload (anything else becomes INTERNAL_ERROR). */
export function errorPayloadOf(error: unknown): ErrorPayload {
  return error instanceof ClientCommandError ? error.error : makeError('INTERNAL_ERROR');
}

/** WP-02 §10.3. */
export interface HostConnection {
  readonly hostId: HostId;
  status(): ConnectionStatus;
  /**
   * Resolves with the typed `ack.result` (`commandResultSchemas[cmd.name]`); rejects with
   * `ClientCommandError`. Generic over the command object (call-compatible with WP-02 §10.3).
   */
  send<C extends Command>(cmd: C): Promise<CommandResult<C['name']>>;
  /** Ref-counted; the returned function unsubscribes (idempotent). */
  subscribe(entryId: EntryId): () => void;
}

/** What the app (bootstrap, playground, tests) controls in addition. */
export interface ManagedHostConnection extends HostConnection {
  start(): void;
  /** Ends everything: transport closed, timers cleared, open commands → CONNECTION_LOST. */
  stop(): void;
  /** Skips the backoff wait / re-checks the sign-in (buttons in banners and the auth gate). */
  retryNow(): void;
  /**
   * "Stop server" that also works from an outdated window (V2-04, phase `version-mismatch`): there
   * the normal connection is closed, so a short-lived socket does the handshake (same protocol
   * version, no subscriptions), sends only `server.shutdown` and ends with the ack or close 4503 –
   * the host then shows "server stopped". While `open` it is a plain `send`. Rejects with
   * `ClientCommandError` (protocol differs, refused, no answer within `timeoutMs`) – never hangs.
   */
  shutdownServer(timeoutMs?: number): Promise<void>;
  /** Applies queued session ops now instead of on the next animation frame (tests). */
  flush(): void;
}

export interface HostConnectionOptions {
  hostId: HostId;
  /** Called for every connection attempt (may return the same instance). */
  createTransport: () => Transport;
  /** Auth status before every attempt (architecture §5.1); omitted = always signed in. */
  checkAuth?: () => Promise<AuthCheckResult>;
  /** Home host compares `buildId` and reloads on a mismatch (WP-02 §7.1); default true. */
  homeHost?: boolean;
  /**
   * WP-80: a window connection to another computer through this server's forwarder
   * (`hostWsPath`). Never a home host (no `buildId` reload). Close 4502 → reconnect with backoff,
   * commands fail at once with HOST_UNREACHABLE until the next `hello`; close 4410 or another
   * protocol in `hello` → phase `incompatible`; close 4403 → phase `revoked` (both without retry
   * until `retryNow()`). Default false.
   */
  remote?: boolean;
  /** Default: BUILD_ID of this bundle. */
  buildId?: string;
  /** Default: getWindowClientId(). */
  clientId?: ClientId;
  /** Default: `location.reload()`. */
  reload?: () => void;
  reloadGuard?: ReloadGuard;
  backoff?: BackoffOptions;
  random?: () => number;
  now?: () => number;
  /** Open commands fail with COMMAND_TIMEOUT after this (default 60 s). */
  commandTimeoutMs?: number;
  /** Delay before an unsubscribe is sent (StrictMode remounts, quick switching); default 1500 ms. */
  unsubscribeDelayMs?: number;
  /** Views of unsubscribed sessions kept for a quick re-subscribe with `sinceSeq` (LRU, default 8). */
  maxCachedViews?: number;
  /** Presence debounce (A.9: 250 ms). */
  presenceDebounceMs?: number;
  /** An open socket without `hello` is dropped and retried after this (default 10 s, R1W-11). */
  helloTimeoutMs?: number;
  /** Batches ops per frame; default requestAnimationFrame (setTimeout while hidden). */
  scheduleFrame?: (callback: () => void) => void;
  store?: ClientStore;
}

export const COMMAND_TIMEOUT_MS = 60_000;
export const UNSUBSCRIBE_DELAY_MS = 1500;
export const MAX_CACHED_VIEWS = 8;
export const PRESENCE_DEBOUNCE_MS = 250;
export const HELLO_TIMEOUT_MS = 10_000;
/**
 * After this many attempts in a row with a valid sign-in whose socket closed before `hello`, the
 * host record flags `upgradeRejected` (the server answers HTTP but refuses the WebSocket, V1-15).
 */
export const UPGRADE_REJECTED_AFTER = 3;
/** `shutdownServer()` from an outdated window gives up after this (V2-04). */
export const SHUTDOWN_TIMEOUT_MS = 15_000;
/**
 * Close 4504 (WP-87 §0.3 no. 5): a restarting host keeps trying this long, then shows "server
 * stopped" with UPDATE_RESTART_FAILED `reason: 'timeout'` (worst case of a switch ≈ 3.5 min).
 */
export const RESTART_RECONNECT_WINDOW_MS = 5 * 60_000;
/**
 * Attempts while restarting: 2 s ± 50 % = every 1–3 s, without growth. The spread keeps several
 * windows from knocking on the starting server in step.
 */
export const RESTART_BACKOFF: BackoffOptions = { initialMs: 2000, maxMs: 2000, factor: 1, jitter: 0.5 };
const MAX_NOTIFICATIONS = 20;

/** rAF while visible; rAF does not run in hidden windows, so a timer backs it up. */
export function defaultScheduleFrame(callback: () => void): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    callback();
  };
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (!hidden && typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  setTimeout(run, hidden ? 100 : 250);
}

interface PendingCommand {
  readonly text: string;
  readonly settle: (ack: AckMessage) => void;
  readonly fail: (error: ErrorPayload) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Subscription {
  count: number;
  /** Pending delayed unsubscribe. */
  releaseTimer: ReturnType<typeof setTimeout> | null;
  /** A gap re-subscribe (`sinceSeq`) is on its way. */
  resyncPending: boolean;
}

const CLOSED_PHASES: ReadonlySet<HostPhase> = new Set<HostPhase>([
  'unauthenticated',
  'server-stopped',
  'version-mismatch',
  'incompatible',
  'revoked',
  'stopped',
]);

/** Steps of one attempt; while restarting (close 4504) the host stays `restarting` through them. */
const ATTEMPT_PHASES: ReadonlySet<HostPhase> = new Set<HostPhase>([
  'checking-auth',
  'connecting',
  'reconnecting',
]);

function statusOf(phase: HostPhase, everConnected: boolean): ConnectionStatus {
  if (phase === 'open') return 'open';
  if (phase === 'reconnecting' || phase === 'restarting') return 'reconnecting';
  if (CLOSED_PHASES.has(phase)) return 'closed';
  return everConnected ? 'reconnecting' : 'connecting';
}

/**
 * The session of this computer the window shows. WP-167: not one the presentation mode hides – the pane
 * shows nothing of it, so the server must not take it for read or keep its notifications back.
 */
function viewedEntry(state: ClientState, hostId: HostId): EntryId | null {
  const selected = state.selectedSession === null ? null : parseSessionKey(state.selectedSession);
  if (selected?.hostId !== hostId) return null;
  const summary = state.hosts[hostId]?.summaries[selected.entryId];
  return summary !== undefined && selectSessionHidden(state, hostId, summary) ? null : selected.entryId;
}

function presenceOf(state: ClientState, hostId: HostId): PresenceState {
  const systemNotifications = state.presence.systemNotifications;
  return {
    focused: state.presence.focused,
    visible: state.presence.visible,
    typing: state.presence.typing,
    viewingEntryId: viewedEntry(state, hostId),
    // WP22-03 (optional field): only when the window reports it.
    ...(systemNotifications === undefined ? {} : { systemNotifications }),
  };
}

export function createHostConnection(options: HostConnectionOptions): ManagedHostConnection {
  const hostId = options.hostId;
  const store = options.store ?? clientStore;
  const remote = options.remote ?? false;
  const homeHost = !remote && (options.homeHost ?? true);
  const buildId = options.buildId ?? BUILD_ID;
  const clientId = options.clientId ?? getWindowClientId();
  const reload =
    options.reload ??
    (() => {
      window.location.reload();
    });
  const reloadGuard = options.reloadGuard ?? sessionReloadGuard;
  const backoff = options.backoff ?? DEFAULT_BACKOFF;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const commandTimeoutMs = options.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
  const unsubscribeDelayMs = options.unsubscribeDelayMs ?? UNSUBSCRIBE_DELAY_MS;
  const maxCachedViews = options.maxCachedViews ?? MAX_CACHED_VIEWS;
  const presenceDebounceMs = options.presenceDebounceMs ?? PRESENCE_DEBOUNCE_MS;
  const helloTimeoutMs = options.helloTimeoutMs ?? HELLO_TIMEOUT_MS;
  const scheduleFrame = options.scheduleFrame ?? defaultScheduleFrame;

  let started = false;
  let phase: HostPhase = 'idle';
  let everConnected = false;
  /** Bumped on every attempt and on stop(): stale async results are dropped. */
  let generation = 0;
  let transport: Transport | null = null;
  let helloReceived = false;
  let lastInstanceId: string | null = null;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let helloTimer: ReturnType<typeof setTimeout> | null = null;
  /** The auth check of the current attempt said "signed in" (V1-15). */
  let authConfirmed = false;
  /** Attempts in a row: signed in, but the socket closed before `hello`. */
  let rejectedUpgrades = 0;
  /** Close 4504: epoch ms when the restart gives up; null = no restart in progress. */
  let restartDeadline: number | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  /** WP-80 (remote, close 4502): commands fail with this until the next `hello`. */
  let unreachable: ErrorPayload | null = null;

  const subscriptions = new Map<EntryId, Subscription>();
  /** Unsubscribed entries whose view is still cached, oldest first. */
  const cachedOrder: EntryId[] = [];
  const pending = new Map<string, PendingCommand>();
  const opQueue = new Map<EntryId, SeqOp[][]>();
  let frameScheduled = false;

  let presenceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSentPresence: string | null = null;
  let unsubscribeStore: (() => void) | null = null;

  const keyOf = (entryId: EntryId) => makeSessionKey(hostId, entryId);
  const sessionRecord = (entryId: EntryId): SessionRecord | undefined =>
    store.getState().sessions[keyOf(entryId)];
  const viewOf = (entryId: EntryId): SessionViewState | null => sessionRecord(entryId)?.view ?? null;

  function setPhase(requested: HostPhase, patch: Partial<HostRecord> = {}): void {
    // While restarting, an attempt's steps stay `restarting` (one banner, no flicker); anything
    // else (open, unauthenticated, version-mismatch, server-stopped, stopped) ends the restart.
    const next = restartDeadline !== null && ATTEMPT_PHASES.has(requested) ? 'restarting' : requested;
    if (next !== 'restarting') clearRestart();
    phase = next;
    if (next === 'open') everConnected = true;
    updateHost(store, hostId, () => ({
      phase: next,
      status: statusOf(next, everConnected),
      everConnected,
      restartDeadline,
      ...(requested === 'reconnecting' || requested === 'restarting' ? {} : { nextAttemptAt: null }),
      ...patch,
    }));
  }

  function count(counter: keyof HostRecord['counters']): void {
    updateHost(store, hostId, (host) => ({
      counters: { ...host.counters, [counter]: host.counters[counter] + 1 },
    }));
  }

  // ---- sending ----

  function transmit(message: ClientMessage | string): boolean {
    if (transport === null || !helloReceived) return false;
    try {
      transport.send(typeof message === 'string' ? message : JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  function failAllPending(code: ErrorCode): void {
    const entries = [...pending.values()];
    pending.clear();
    for (const entry of entries) entry.fail(makeError(code));
  }

  // ---- lifecycle ----

  function clearReconnectTimer(): void {
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  function clearHelloTimer(): void {
    if (helloTimer !== null) clearTimeout(helloTimer);
    helloTimer = null;
  }

  function clearRestart(): void {
    if (restartTimer !== null) clearTimeout(restartTimer);
    restartTimer = null;
    restartDeadline = null;
  }

  function closeTransport(): void {
    const current = transport;
    transport = null;
    helloReceived = false;
    clearHelloTimer();
    current?.close();
  }

  function scheduleReconnect(error: ErrorPayload): void {
    clearReconnectTimer();
    let delay: number;
    if (restartDeadline === null) {
      delay = backoffDelay(attempt, backoff, random);
      attempt++;
    } else {
      // Restarting: every 1–3 s, no growth (the server is expected back within minutes).
      delay = backoffDelay(0, RESTART_BACKOFF, random);
    }
    setPhase('reconnecting', { nextAttemptAt: now() + delay, error });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void beginAttempt();
    }, delay);
  }

  /**
   * Close 4504 (WP-87 §1.3): the server restarts for an update or a rollback. Open commands end
   * (the next server is another instance), then attempts every 1–3 s – each with the auth check –
   * until a `hello` (handled as usual: a new build reloads the window) or the deadline.
   */
  function beginRestart(): void {
    failAllPending('CONNECTION_LOST');
    clearRestart();
    restartDeadline = now() + RESTART_RECONNECT_WINDOW_MS;
    restartTimer = setTimeout(restartExpired, RESTART_RECONNECT_WINDOW_MS);
    scheduleReconnect(makeError('CONNECTION_LOST', { code: WS_CLOSE.SERVER_RESTARTING }));
  }

  /** No server came back in time: "server stopped" with UPDATE_RESTART_FAILED (timeout). */
  function restartExpired(): void {
    restartTimer = null;
    if (restartDeadline === null) return;
    // Drops an auth check in flight and the socket of the current attempt.
    generation++;
    clearReconnectTimer();
    closeTransport();
    failAllPending('CONNECTION_LOST');
    setPhase('server-stopped', { error: makeError('UPDATE_RESTART_FAILED', { reason: 'timeout' }) });
  }

  async function beginAttempt(): Promise<void> {
    const own = ++generation;
    clearReconnectTimer();
    authConfirmed = false;
    if (options.checkAuth !== undefined) {
      setPhase('checking-auth');
      let result: AuthCheckResult;
      try {
        result = await options.checkAuth();
      } catch {
        result = { kind: 'unreachable' };
      }
      if (own !== generation) return;
      if (result.kind === 'unreachable') {
        scheduleReconnect(makeError('CONNECTION_LOST'));
        return;
      }
      if (result.kind === 'unauthenticated') {
        failAllPending('AUTH_REQUIRED');
        setPhase('unauthenticated', {
          authCodeRejected: result.codeRejected,
          error: makeError('AUTH_REQUIRED'),
        });
        return;
      }
      // A restarted server is visible before the WS (architecture §5.1 step 5).
      if (lastInstanceId !== null && result.serverInstanceId !== lastInstanceId) {
        fullResync();
        lastInstanceId = result.serverInstanceId;
      }
      authConfirmed = true;
    }
    openTransport();
  }

  function openTransport(): void {
    closeTransport();
    setPhase('connecting');
    const current = options.createTransport();
    transport = current;
    // A socket that opens but never says hello (hanging server) must not stay "connecting" (R1W-11).
    helloTimer = setTimeout(() => {
      helloTimer = null;
      if (transport !== current || helloReceived) return;
      closeTransport();
      scheduleReconnect(makeError('CONNECTION_LOST', { reason: 'hello-timeout' }));
    }, helloTimeoutMs);
    current.connect(
      (text) => {
        if (transport === current) handleText(text);
      },
      (code) => {
        if (transport === current) handleClose(code);
      },
    );
  }

  function handleClose(code: number): void {
    const hadHello = helloReceived;
    transport = null;
    helloReceived = false;
    clearHelloTimer();
    if (!hadHello && authConfirmed) rejectedUpgrades++;
    if (code === WS_CLOSE.AUTH_REVOKED) {
      failAllPending('AUTH_REQUIRED');
      setPhase('unauthenticated', { error: makeError('AUTH_REQUIRED') });
      return;
    }
    if (code === WS_CLOSE.SERVER_SHUTDOWN) {
      failAllPending('CONNECTION_LOST');
      setPhase('server-stopped', { error: makeError('SERVER_SHUTTING_DOWN') });
      return;
    }
    if (code === WS_CLOSE.SERVER_RESTARTING) {
      beginRestart();
      return;
    }
    if (code === WS_CLOSE.PROTOCOL_VERSION_MISMATCH) {
      versionMismatch(null);
      return;
    }
    if (remote && handleRemoteClose(code)) return;
    // 1006 (also a rejected upgrade), 1000, 1001, 4400 …: back to the auth check, then reconnect.
    scheduleReconnect(makeError('CONNECTION_LOST', { code }));
    if (rejectedUpgrades >= UPGRADE_REJECTED_AFTER)
      updateHost(store, hostId, () => ({ upgradeRejected: true }));
  }

  /**
   * WP-80: the close codes of the forwarder (`WS_CLOSE`, WP-76 §C). 4502 → reconnect with the
   * normal backoff, commands fail at once meanwhile; 4410/4403 → closed until `retryNow()` (no
   * reload, no loop). True when the code was one of them.
   */
  function handleRemoteClose(code: number): boolean {
    if (code === WS_CLOSE.HOST_UNREACHABLE) {
      unreachable = makeError('HOST_UNREACHABLE');
      failAllPending('HOST_UNREACHABLE');
      scheduleReconnect(unreachable);
      return true;
    }
    if (code === WS_CLOSE.HOST_INCOMPATIBLE) {
      failAllPending('HOST_INCOMPATIBLE');
      setPhase('incompatible', { error: makeError('HOST_INCOMPATIBLE') });
      return true;
    }
    if (code === WS_CLOSE.HOST_REVOKED) {
      failAllPending('HOST_REVOKED');
      setPhase('revoked', { error: makeError('HOST_REVOKED') });
      return true;
    }
    return false;
  }

  /** Why a command cannot go out now (closed phase, restart, unreachable computer); null = it can. */
  function blockedBy(): ErrorPayload | null {
    if (phase === 'incompatible') return makeError('HOST_INCOMPATIBLE');
    if (phase === 'revoked') return makeError('HOST_REVOKED');
    // Restarting: the next server is another instance, which would drop the command anyway.
    if (CLOSED_PHASES.has(phase) || phase === 'restarting' || !started) return makeError('CONNECTION_LOST');
    return unreachable;
  }

  /** Full resync (new serverInstanceId): drop summaries, views, seqs and open commands of this host. */
  function fullResync(): void {
    opQueue.clear();
    failAllPending('CONNECTION_LOST');
    const keys = Object.keys(store.getState().sessions).filter(
      (key) => parseSessionKey(key)?.hostId === hostId,
    );
    removeSessions(store, keys);
    cachedOrder.length = 0;
    for (const sub of subscriptions.values()) sub.resyncPending = false;
    updateHost(store, hostId, () => ({ summaries: {}, summariesLoaded: false }));
  }

  function versionMismatch(hello: HelloMessage | null): void {
    closeTransport();
    failAllPending('CONNECTION_LOST');
    const error = makeError('PROTOCOL_VERSION_MISMATCH', {
      clientProtocol: PROTOCOL_VERSION,
      serverProtocol: hello?.protocolVersion ?? null,
      clientBuild: buildId,
      serverBuild: hello?.buildId ?? null,
    });
    const last = reloadGuard.read();
    const at = now();
    // Without a place to remember the last reload, never reload automatically (loop guard, R1W-12).
    const guardWorks = reloadGuard.available?.() ?? true;
    if (homeHost && guardWorks && (last === null || at - last >= RELOAD_GUARD_MS)) {
      reloadGuard.write(at);
      setPhase('version-mismatch', { error });
      reload();
      return;
    }
    setPhase('version-mismatch', { error });
  }

  // ---- incoming ----

  function handleText(text: string): void {
    const parsed = parseServerMessage(text);
    if (parsed.ok === 'ignored') {
      count('ignoredMessages');
      return;
    }
    if (!parsed.ok) {
      count('invalidMessages');
      return;
    }
    const message = parsed.message;
    if (!helloReceived) {
      if (message.type === 'hello') handleHello(message);
      else count('ignoredMessages');
      return;
    }
    handleMessage(message);
  }

  function handleHello(hello: HelloMessage): void {
    const protocolOk = hello.protocolVersion === PROTOCOL_VERSION;
    const buildOk = !homeHost || hello.buildId === buildId;
    if (remote && !protocolOk) {
      // ADR-209: another computer on another protocol is incompatible – never a reload.
      closeTransport();
      failAllPending('HOST_INCOMPATIBLE');
      setPhase('incompatible', {
        error: makeError('HOST_INCOMPATIBLE', {
          protocol: hello.protocolVersion,
          version: hello.serverVersion,
        }),
      });
      return;
    }
    if (!protocolOk || !buildOk) {
      versionMismatch(hello);
      return;
    }
    unreachable = null;
    if (lastInstanceId !== null && lastInstanceId !== hello.serverInstanceId) fullResync();
    const sameInstance = lastInstanceId === hello.serverInstanceId;
    lastInstanceId = hello.serverInstanceId;
    helloReceived = true;
    clearHelloTimer();
    attempt = 0;
    rejectedUpgrades = 0;

    const presence = presenceOf(store.getState(), hostId);
    lastSentPresence = JSON.stringify(presence);
    transmit({
      type: 'clientHello',
      protocolVersion: PROTOCOL_VERSION,
      buildId,
      clientId,
      presence,
      kind: 'window',
    });
    setPhase('open', {
      error: null,
      serverInstanceId: hello.serverInstanceId,
      serverVersion: hello.serverVersion,
      authCodeRejected: false,
      upgradeRejected: false,
    });

    for (const [entryId, sub] of subscriptions) {
      if (sub.count > 0) {
        sendSubscribe(entryId, sameInstance);
      } else {
        // A delayed unsubscribe: the new socket has no subscription anyway.
        if (sub.releaseTimer !== null) clearTimeout(sub.releaseTimer);
        releaseNow(entryId, false);
      }
    }
    // Same instance: unacknowledged commands again with the SAME cmdId (idempotent on the server).
    for (const entry of pending.values()) transmit(entry.text);
  }

  function handleMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'hello':
        // A second hello on the same socket is not expected; treat it like a new handshake.
        helloReceived = false;
        handleHello(message);
        return;
      case 'host.state':
        updateHost(store, hostId, () => ({ hostState: message.host }));
        return;
      case 'summaries.snapshot':
        updateHost(store, hostId, () => ({
          summaries: Object.fromEntries(message.summaries.map((summary) => [summary.entryId, summary])),
          summariesLoaded: true,
        }));
        return;
      case 'summary.upsert':
        updateHost(store, hostId, (host) => ({
          summaries: { ...host.summaries, [message.summary.entryId]: message.summary },
        }));
        return;
      case 'summary.remove':
        updateHost(store, hostId, (host) => {
          const summaries = { ...host.summaries };
          Reflect.deleteProperty(summaries, message.entryId);
          return { summaries };
        });
        return;
      case 'session.snapshot': {
        // Queued ops are older than the snapshot (the WS is ordered) – it contains their effect.
        opQueue.delete(message.entryId);
        const sub = subscriptions.get(message.entryId);
        // A late snapshot after the release would sit in the store outside the LRU (R1W-18).
        if (sub === undefined) return;
        sub.resyncPending = false;
        updateSession(store, keyOf(message.entryId), () => ({
          view: viewStateFromSnapshot(message),
          unavailable: null,
          loading: false,
        }));
        return;
      }
      case 'session.ops': {
        const batches = opQueue.get(message.entryId);
        if (batches === undefined) opQueue.set(message.entryId, [message.ops]);
        else batches.push(message.ops);
        scheduleFlush();
        return;
      }
      case 'session.unavailable':
        opQueue.delete(message.entryId);
        if (!subscriptions.has(message.entryId)) return;
        updateSession(store, keyOf(message.entryId), () => ({
          view: null,
          unavailable: message.error,
          loading: false,
        }));
        return;
      case 'ack': {
        const entry = pending.get(message.cmdId);
        if (entry === undefined) return;
        pending.delete(message.cmdId);
        entry.settle(message);
        return;
      }
      case 'error':
        count('serverErrors');
        updateHost(store, hostId, () => ({ lastServerError: message.error }));
        return;
      case 'notify': {
        const notification = {
          ...message.notification,
          hostId,
          sessionKey: keyOf(message.notification.entryId),
        };
        store.setState((state) => ({
          notifications: [...state.notifications.filter((n) => n.id !== notification.id), notification].slice(
            -MAX_NOTIFICATIONS,
          ),
        }));
        return;
      }
      case 'notify.clear': {
        const sessionKey = keyOf(message.entryId);
        store.setState((state) => ({
          notifications: state.notifications.filter((n) => n.sessionKey !== sessionKey),
        }));
        return;
      }
      case 'notify.schedule': {
        // WP-160: kept like `notify` (a repeated id of the same host replaces); web/notifications delivers each once.
        const notice = { ...message.notification, hostId };
        store.setState((state) => ({
          scheduleNotices: [
            ...state.scheduleNotices.filter((n) => n.id !== notice.id || n.hostId !== hostId),
            notice,
          ].slice(-MAX_NOTIFICATIONS),
        }));
        return;
      }
    }
  }

  // ---- ops per animation frame ----

  function scheduleFlush(): void {
    if (frameScheduled) return;
    frameScheduled = true;
    scheduleFrame(flush);
  }

  function flush(): void {
    frameScheduled = false;
    if (opQueue.size === 0) return;
    const queued = [...opQueue];
    opQueue.clear();
    const state = store.getState();
    const updates: Record<string, SessionRecord> = {};
    for (const [entryId, batches] of queued) {
      const key = keyOf(entryId);
      const record = state.sessions[key];
      // No snapshot yet: these ops predate our subscription; the snapshot follows.
      if (record === undefined || record.view === null) continue;
      let view: SessionViewState = record.view;
      let loading = record.loading;
      for (const ops of batches) {
        const result = applySeqOps(view, ops);
        if (result.gap) {
          requestResync(entryId, view.seq);
          break;
        }
        view = result.state;
        loading = false;
        const sub = subscriptions.get(entryId);
        if (sub !== undefined) sub.resyncPending = false;
      }
      if (view !== record.view || loading !== record.loading) updates[key] = { ...record, view, loading };
    }
    if (Object.keys(updates).length > 0) {
      store.setState((current) => ({ sessions: { ...current.sessions, ...updates } }));
    }
  }

  /** Gap in live ops (ops[0].seq ≠ lastSeq + 1): subscribe again with sinceSeq = lastSeq. */
  function requestResync(entryId: EntryId, seq: number): void {
    const sub = subscriptions.get(entryId);
    if (sub === undefined || sub.resyncPending) return;
    sub.resyncPending = true;
    transmit({ type: 'subscribe', entryId, sinceSeq: seq });
  }

  // ---- subscriptions ----

  function sendSubscribe(entryId: EntryId, sameInstance: boolean): void {
    const view = sameInstance ? viewOf(entryId) : null;
    const sub = subscriptions.get(entryId);
    if (sub !== undefined) sub.resyncPending = false;
    updateSession(store, keyOf(entryId), () => ({ loading: true, unavailable: null }));
    transmit(
      view === null ? { type: 'subscribe', entryId } : { type: 'subscribe', entryId, sinceSeq: view.seq },
    );
  }

  function touchCache(entryId: EntryId): void {
    const index = cachedOrder.indexOf(entryId);
    if (index >= 0) cachedOrder.splice(index, 1);
  }

  function releaseNow(entryId: EntryId, sendUnsubscribe: boolean): void {
    const sub = subscriptions.get(entryId);
    if (sub === undefined || sub.count > 0) return;
    subscriptions.delete(entryId);
    if (sendUnsubscribe) transmit({ type: 'unsubscribe', entryId });
    // No record (e.g. after a full resync) → nothing to cache; never create an empty one (R1W-18).
    if (sessionRecord(entryId) === undefined) return;
    updateSession(store, keyOf(entryId), () => ({ loading: false }));
    // Keep the view for a quick re-subscribe with sinceSeq; evict the oldest beyond the limit
    // (B "Transkripte nicht abonnierter Sessions werden aus dem Cache verdrängt").
    touchCache(entryId);
    cachedOrder.push(entryId);
    const evicted = cachedOrder.splice(0, Math.max(0, cachedOrder.length - maxCachedViews));
    removeSessions(store, evicted.map(keyOf));
  }

  function subscribe(entryId: EntryId): () => void {
    let sub = subscriptions.get(entryId);
    if (sub === undefined) {
      sub = { count: 0, releaseTimer: null, resyncPending: false };
      subscriptions.set(entryId, sub);
    }
    sub.count++;
    if (sub.count === 1 && started) {
      if (sub.releaseTimer !== null) {
        // Still subscribed on the server (delayed unsubscribe not sent yet).
        clearTimeout(sub.releaseTimer);
        sub.releaseTimer = null;
      } else {
        touchCache(entryId);
        if (phase === 'open') sendSubscribe(entryId, true);
        else updateSession(store, keyOf(entryId), (record) => ({ loading: record.view === null }));
      }
    }
    let released = false;
    const own = sub;
    return () => {
      if (released) return;
      released = true;
      own.count--;
      // A stopped connection must not touch the store any more (a successor may own the keys).
      if (!started || own.count > 0 || subscriptions.get(entryId) !== own) return;
      own.releaseTimer = setTimeout(() => {
        own.releaseTimer = null;
        releaseNow(entryId, true);
      }, unsubscribeDelayMs);
    };
  }

  // ---- commands ----

  function send<C extends Command>(cmd: C): Promise<CommandResult<C['name']>> {
    const blocked = blockedBy();
    if (blocked !== null) return Promise.reject(new ClientCommandError(blocked));
    const cmdId = newCmdId();
    const parsed = cmdMessageSchema.safeParse({ type: 'cmd', cmdId, cmd });
    if (!parsed.success) {
      const path = parsed.error.issues[0]?.path.map(String).join('.') ?? '';
      return Promise.reject(new ClientCommandError(makeError('VALIDATION_FAILED', { path })));
    }
    const name: C['name'] = cmd.name;
    const text = JSON.stringify(parsed.data);
    return new Promise<CommandResult<C['name']>>((resolve, reject) => {
      const entry: PendingCommand = {
        text,
        timer: null,
        settle: (ack) => {
          if (entry.timer !== null) clearTimeout(entry.timer);
          if (!ack.ok) {
            reject(new ClientCommandError(ack.error));
            return;
          }
          const result = parseCommandResult(name, ack.result);
          if (result === null)
            reject(new ClientCommandError(makeError('INVALID_MESSAGE', { reason: 'result', name })));
          else resolve(result);
        },
        fail: (error) => {
          if (entry.timer !== null) clearTimeout(entry.timer);
          reject(new ClientCommandError(error));
        },
      };
      entry.timer = setTimeout(() => {
        pending.delete(cmdId);
        reject(new ClientCommandError(makeError('COMMAND_TIMEOUT', { name })));
      }, commandTimeoutMs);
      pending.set(cmdId, entry);
      transmit(text);
    });
  }

  /** See `ManagedHostConnection.shutdownServer` (V2-04). */
  function shutdownServer(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    if (started && phase === 'open') return send({ name: 'server.shutdown' }).then(() => undefined);
    if (!started || phase !== 'version-mismatch') {
      return Promise.reject(new ClientCommandError(makeError('CONNECTION_LOST')));
    }
    const own = generation;
    const socket = options.createTransport();
    const cmdId = newCmdId();
    return new Promise<void>((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const stopped = () => {
        // The server goes down: every window shows "server stopped" (like close 4503).
        if (own === generation && phase === 'version-mismatch') {
          setPhase('server-stopped', { error: makeError('SERVER_SHUTTING_DOWN') });
        }
      };
      const finish = (error: ErrorPayload | null) => {
        if (done) return;
        done = true;
        if (timer !== null) clearTimeout(timer);
        socket.close();
        if (error === null) {
          stopped();
          resolve();
        } else {
          reject(new ClientCommandError(error));
        }
      };
      timer = setTimeout(() => {
        finish(makeError('COMMAND_TIMEOUT', { name: 'server.shutdown' }));
      }, timeoutMs);
      const onText = (text: string) => {
        const parsed = parseServerMessage(text);
        if (parsed.ok !== true) return;
        const message = parsed.message;
        if (message.type === 'hello') {
          if (message.protocolVersion !== PROTOCOL_VERSION) {
            finish(
              makeError('PROTOCOL_VERSION_MISMATCH', {
                clientProtocol: PROTOCOL_VERSION,
                serverProtocol: message.protocolVersion,
                clientBuild: buildId,
                serverBuild: message.buildId,
              }),
            );
            return;
          }
          const hello: ClientMessage = {
            type: 'clientHello',
            protocolVersion: PROTOCOL_VERSION,
            buildId,
            clientId,
            presence: presenceOf(store.getState(), hostId),
            kind: 'window',
          };
          const cmd: ClientMessage = { type: 'cmd', cmdId, cmd: { name: 'server.shutdown' } };
          try {
            socket.send(JSON.stringify(hello));
            socket.send(JSON.stringify(cmd));
          } catch {
            finish(makeError('CONNECTION_LOST'));
          }
          return;
        }
        if (message.type === 'ack' && message.cmdId === cmdId) finish(message.ok ? null : message.error);
      };
      const onClose = (code: number) => {
        finish(code === WS_CLOSE.SERVER_SHUTDOWN ? null : makeError('CONNECTION_LOST', { code }));
      };
      try {
        socket.connect(onText, onClose);
      } catch {
        finish(makeError('CONNECTION_LOST'));
      }
    });
  }

  // ---- presence (A.9) ----

  function schedulePresence(): void {
    if (presenceTimer !== null) clearTimeout(presenceTimer);
    presenceTimer = setTimeout(() => {
      presenceTimer = null;
      if (phase !== 'open') return;
      const presence = presenceOf(store.getState(), hostId);
      const text = JSON.stringify(presence);
      if (text === lastSentPresence) return;
      if (transmit({ type: 'presence', presence })) lastSentPresence = text;
    }, presenceDebounceMs);
  }

  function onStoreChange(state: ClientState, previous: ClientState): void {
    if (
      state.presence !== previous.presence ||
      state.selectedSession !== previous.selectedSession ||
      // The presentation mode was turned on or off, or the project marked.
      (state.hosts !== previous.hosts && viewedEntry(state, hostId) !== viewedEntry(previous, hostId))
    ) {
      schedulePresence();
    }
  }

  // ---- public ----

  return {
    hostId,
    status: () => statusOf(phase, everConnected),
    send,
    subscribe,
    start() {
      if (started) return;
      started = true;
      unsubscribeStore = store.subscribe(onStoreChange);
      void beginAttempt();
    },
    stop() {
      if (!started) return;
      started = false;
      generation++;
      clearReconnectTimer();
      clearHelloTimer();
      if (presenceTimer !== null) clearTimeout(presenceTimer);
      presenceTimer = null;
      for (const sub of subscriptions.values()) {
        if (sub.releaseTimer !== null) clearTimeout(sub.releaseTimer);
      }
      unsubscribeStore?.();
      unsubscribeStore = null;
      closeTransport();
      failAllPending('CONNECTION_LOST');
      setPhase('stopped');
    },
    retryNow() {
      if (!started || phase === 'open' || phase === 'connecting' || phase === 'checking-auth') return;
      // Restarting without a pending timer: an attempt is on its way (the phase hides its steps).
      if (phase === 'restarting' && reconnectTimer === null) return;
      void beginAttempt();
    },
    shutdownServer,
    flush,
  };
}

// ---------------------------------------------------------------------------------------------
// Connection manager: this computer ('local') and the coupled ones (state/remote-hosts.ts)
// ---------------------------------------------------------------------------------------------

const connections = new Map<HostId, ManagedHostConnection>();
let registryVersion = 0;
const registryListeners = new Set<() => void>();

function registryChanged(): void {
  registryVersion++;
  for (const listener of [...registryListeners]) listener();
}

/** Changes whenever a connection is (un)registered (hooks re-subscribe sessions then). */
export function getConnectionRegistryVersion(): number {
  return registryVersion;
}

export function subscribeConnectionRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => {
    registryListeners.delete(listener);
  };
}

/** Registers (and replaces) the connection of its host; the previous one is stopped. */
export function registerConnection(connection: ManagedHostConnection): void {
  const previous = connections.get(connection.hostId);
  if (previous === connection) return;
  previous?.stop();
  connections.set(connection.hostId, connection);
  registryChanged();
}

/** Stops and forgets one host (or all hosts). */
export function unregisterConnection(hostId?: HostId): void {
  const ids = hostId === undefined ? [...connections.keys()] : [hostId];
  let changed = false;
  for (const id of ids) {
    const connection = connections.get(id);
    if (connection === undefined) continue;
    connection.stop();
    connections.delete(id);
    changed = true;
  }
  if (changed) registryChanged();
}

export function listConnections(): ManagedHostConnection[] {
  return [...connections.values()];
}

/** "Retry now" / "Check again" buttons: skips the backoff or re-checks the sign-in. */
export function retryConnection(hostId: HostId = LOCAL_HOST_ID): void {
  connections.get(hostId)?.retryNow();
}

/** "Stop server" of the "Parallax was updated" view (V2-04, `ManagedHostConnection.shutdownServer`). */
export function shutdownServer(hostId: HostId = LOCAL_HOST_ID): Promise<void> {
  const connection = connections.get(hostId);
  if (connection === undefined) return Promise.reject(new ClientCommandError(makeError('CONNECTION_LOST')));
  return connection.shutdownServer();
}

/** Stand-in while no connection is registered (tests, playground before start): rejects and ignores. */
function detachedConnection(hostId: HostId): HostConnection {
  return {
    hostId,
    status: () => 'closed',
    send: () => Promise.reject(new ClientCommandError(makeError('CONNECTION_LOST'))),
    subscribe: () => () => undefined,
  };
}

/** WP-02 §10.3. Unknown hosts get a detached stand-in (never throws). */
export function getConnection(hostId: HostId = LOCAL_HOST_ID): HostConnection {
  return connections.get(hostId) ?? detachedConnection(hostId);
}
