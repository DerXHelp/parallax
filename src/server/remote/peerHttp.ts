/**
 * HTTP of the coupled computer (`peerHttp`, docs/wp/WP-76.md §B.6): a Fastify instance on its own
 * `http.Server` that never listens – the listener hands it proven sockets
 * (`server.emit('connection', socket)`).
 *
 * Before Fastify sees a request (and before every WebSocket upgrade):
 * 1. the socket must be a proven `peer` socket of the CURRENT coupling generation (else destroyed,
 *    no answer – second layer, default deny);
 * 2. `Origin`, `Sec-Fetch-*` or `Cookie` → 403 ORIGIN_REJECTED and close (`browser_rejected`);
 * 3. exactly `DELETE peer/self` is done here: it only takes rights away, whatever version or process
 *    asks (WP-120, §B.15.4);
 * 4. `parallax-version`/`parallax-protocol` must equal this server's → else 409 HOST_INCOMPATIBLE
 *    {version, protocol} and close (`version_mismatch`);
 * 5. the process behind it is admitted (`parallax-instance`, `instances.ts`, §B.15.5): refused → the
 *    socket ends without an answer, a second living process → HOST_REVOKED {reason:'misuse'};
 * 6. still current → the contact is noted, and only now anything has an effect.
 *
 * Routes: only REMOTE_PATHS except `pair` (an `onRoute` allowlist refuses any other route, also
 * from `registerContent`); unknown → 404. The WebSocket upgrade exists only on REMOTE_PATHS.ws
 * (`ws`, `noServer`, no compression, `maxPayload`) and hands a guarded socket to the hub – with the
 * coupling level of the moment (`level()`, null once the generation is stale) and a report of every
 * command it runs (WP-107, §B.13) – and on REMOTE_PATHS.terminalWs (WP-107, E3), handed to
 * `onTerminal` (refused with 404 while no terminal is attached).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  fastify,
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import type { Logger } from 'pino';
import { WebSocketServer, type WebSocket } from 'ws';
import { LIMITS } from '@shared/common';
import { ERROR_CATALOG, makeError, type ErrorPayload } from '@shared/errors';
import { REMOTE_HEADERS, REMOTE_PATHS, type RemoteHealthResponse } from '@shared/http';
import type { RemotePeerLevel } from '@shared/model';
import { PROTOCOL_VERSION, type CommandName } from '@shared/protocol';
import type { ServerInstance } from '../config';
import { sendError } from '../http/reply';
import { logger as rootLogger } from '../lib/logger';
import type { RemoteSocketAccess } from '../sync/hub';
import { CommandError } from '../sync/ports';
import { hasBrowserHeaders, isPeerSelfDelete, pathOf, remoteVersionOf, reportsMisuse } from './headers';
import { GuardedHubSocket } from './hubSocket';
import type { Admission } from './instances';
import { REMOTE_LIMITS } from './limits';
import type { RemoteConnectionInfo, RemoteHubAttach } from './ports';

/** Methods allowed per route pattern (HEAD comes with GET). */
const PEER_ROUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [REMOTE_PATHS.health, new Set(['GET', 'HEAD'])],
  [REMOTE_PATHS.blob, new Set(['GET', 'HEAD'])],
  [REMOTE_PATHS.file, new Set(['GET', 'HEAD'])],
  [REMOTE_PATHS.attachments, new Set(['POST'])],
  [REMOTE_PATHS.peerSelf, new Set(['DELETE'])],
]);

/** For the content routes of WP-78b (`src/server/http/content.ts`). */
export interface RemoteContentContext {
  /** The request's connection still belongs to the current coupling – check before EVERY effect (§B.8). */
  isCurrent(request: FastifyRequest): boolean;
}

/** Registers blob/file/attachments on the peer app (routes outside the allowlist are refused). */
export type RegisterRemoteContent = (
  app: FastifyInstance,
  context: RemoteContentContext,
) => void | Promise<void>;

export interface PeerHttpHooks {
  hub: RemoteHubAttach;
  /** Proven socket of the current generation. */
  isCurrent(socket: object): boolean;
  connectionInfo(socket: object): RemoteConnectionInfo;
  /** A request (or upgrade) of the coupled computer passed the browser check. */
  onVersion(socket: object, appVersion: string | null, compatible: boolean): void;
  onRejected(socket: object, kind: 'browser_rejected' | 'version_mismatch'): void;
  /** The process behind a request (the first one of a socket decides it, at once; §B.15.5). */
  admit(socket: object, header: string | string[] | undefined): Promise<Admission>;
  /** An admitted request of the current coupling: the contact counts (§B.15.1). */
  onContact(socket: object): void;
  /** What the sharing computer knows about the coupling (`health`, §B.15.5); null without one. */
  coupling(): RemoteHealthResponse['coupling'];
  /**
   * DELETE peer/self: the coupling ends at once, sparing `socket` for the answer; resolves once that is
   * written, throws CommandError. `misuse` = the other computer reports a copy of itself (§B.15.6).
   */
  unpairSelf(socket: object, misuse: boolean): Promise<void>;
  /** A WebSocket of the coupled computer opened (+1) or closed (-1). */
  onWebSocket(delta: 1 | -1): void;
  /** WP-107: the level of the current coupling (absent = `control`). */
  level?(): RemotePeerLevel;
  /** WP-107: the hub runs `command` for a window of the coupled computer (connection log). */
  onCommand?(socket: object, command: CommandName): void;
  /**
   * WP-107 (E3): a terminal WebSocket of a proven peer socket; false = no terminal here (the upgrade
   * is refused with 404).
   */
  onTerminal?(ws: WebSocket, current: () => boolean): boolean;
}

export interface PeerHttpOptions {
  instance: ServerInstance;
  hostName: () => string;
  hooks: PeerHttpHooks;
  registerContent?: RegisterRemoteContent;
  logger?: Logger;
  /** Default REMOTE_LIMITS.peerFirstRequestMs. */
  firstRequestMs?: number;
}

export interface PeerHttp {
  readonly app: FastifyInstance;
  /** Hands a proven socket to HTTP. */
  emit(socket: Duplex): void;
  /** A socket that became a hub WebSocket (its close frame may still leave, §B.15.7). */
  isHubSocket(socket: object): boolean;
  close(): Promise<void>;
}

/** A refused socket whose coupling just ended gets at most this long for its answer. */
const REJECT_LINGER_MS = 2_000;

function body(error: ErrorPayload): string {
  return JSON.stringify(error);
}

/** Answers with `error` and closes the connection after the answer. */
function rejectRequest(res: ServerResponse, socket: Duplex, error: ErrorPayload): void {
  const text = body(error);
  res.writeHead(ERROR_CATALOG[error.code].http, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    connection: 'close',
  });
  res.end(text, () => {
    socket.destroy();
  });
}

function rejectUpgrade(socket: Duplex, error: ErrorPayload): void {
  const text = body(error);
  const status = ERROR_CATALOG[error.code].http;
  socket.end(
    `HTTP/1.1 ${String(status)} Rejected\r\nContent-Type: application/json; charset=utf-8\r\n` +
      `Content-Length: ${String(Buffer.byteLength(text))}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n${text}`,
    () => {
      socket.destroy();
    },
  );
}

export async function createPeerHttp(options: PeerHttpOptions): Promise<PeerHttp> {
  const { hooks, instance } = options;
  const log = (options.logger ?? rootLogger).child({ module: 'remotePeerHttp' });
  const incompatible = (): ErrorPayload =>
    makeError('HOST_INCOMPATIBLE', { version: instance.serverVersion, protocol: PROTOCOL_VERSION });

  /** The checks before Fastify / the upgrade, in the order of §B.15.5; `run` = everything passed. */
  const admit = (
    req: IncomingMessage,
    socket: Duplex,
    reject: (error: ErrorPayload) => void,
    run: () => void,
  ): void => {
    if (!hooks.isCurrent(socket)) {
      socket.destroy();
      return;
    }
    if (hasBrowserHeaders(req.headers)) {
      hooks.onRejected(socket, 'browser_rejected');
      reject(makeError('ORIGIN_REJECTED'));
      return;
    }
    if (isPeerSelfDelete(req.method, req.url)) {
      run();
      return;
    }
    const version = remoteVersionOf(req.headers, instance.serverVersion);
    hooks.onVersion(socket, version.version, version.compatible);
    if (!version.compatible) {
      hooks.onRejected(socket, 'version_mismatch');
      reject(incompatible());
      return;
    }
    hooks
      .admit(socket, req.headers[REMOTE_HEADERS.instance])
      .then((admission) => {
        if (admission === 'misuse') {
          reject(makeError('HOST_REVOKED', { reason: 'misuse' }));
          // The answer is all this socket still gets to do.
          setTimeout(() => socket.destroy(), REJECT_LINGER_MS).unref();
          return;
        }
        if (admission !== 'admitted' || !hooks.isCurrent(socket)) {
          socket.destroy();
          return;
        }
        hooks.onContact(socket);
        run();
      })
      .catch((error: unknown) => {
        log.error({ err: error }, 'request not admitted');
        socket.destroy();
      });
  };

  const holder: { server: Server | null } = { server: null };
  /** Sockets that started a request or an upgrade (the first-request deadline is over for them). */
  const started = new WeakSet<object>();
  const hubSockets = new WeakSet<object>();
  const firstRequestMs = options.firstRequestMs ?? REMOTE_LIMITS.peerFirstRequestMs;
  // Typed as the base logger so the app is a plain FastifyInstance (like http/app.ts).
  const fastifyLogger: FastifyBaseLogger = log;
  const app = fastify({
    loggerInstance: fastifyLogger,
    logController: new LogController({ disableRequestLogging: true }),
    serverFactory: (handler) => {
      const created = createServer((req, res) => {
        started.add(req.socket);
        admit(
          req,
          req.socket,
          (error) => {
            rejectRequest(res, req.socket, error);
          },
          () => {
            handler(req, res);
          },
        );
      });
      holder.server = created;
      return created;
    },
  });

  app.addHook('onRoute', (route) => {
    const methods = (Array.isArray(route.method) ? route.method : [route.method]).map((method) =>
      String(method).toUpperCase(),
    );
    const allowed = PEER_ROUTES.get(route.url);
    if (allowed === undefined || methods.some((method) => !allowed.has(method))) {
      throw new Error(`route not allowed on remote access: ${methods.join(',')} ${route.url}`);
    }
  });
  app.setNotFoundHandler((request, reply) =>
    sendError(reply, makeError('ROUTE_NOT_FOUND', { path: pathOf(request.url).slice(0, 200) })),
  );
  app.setErrorHandler((error: { statusCode?: number; code?: string }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status === 413) return sendError(reply, makeError('PAYLOAD_TOO_LARGE'));
    if (status >= 400 && status < 500)
      return sendError(reply, makeError('VALIDATION_FAILED', { reason: error.code ?? 'request' }));
    log.error({ err: error, path: pathOf(request.url) }, 'remote request failed');
    return sendError(reply, makeError('INTERNAL_ERROR'));
  });

  app.get(REMOTE_PATHS.health, (): RemoteHealthResponse => ({
    appVersion: instance.serverVersion,
    protocolVersion: PROTOCOL_VERSION,
    buildId: instance.buildId,
    hostName: options.hostName(),
    serverInstanceId: instance.serverInstanceId,
    coupling: hooks.coupling(),
  }));

  app.delete(REMOTE_PATHS.peerSelf, async (request, reply) => {
    const socket = request.raw.socket;
    if (!hooks.isCurrent(socket)) {
      reply.hijack();
      socket.destroy();
      return reply;
    }
    void reply.header('connection', 'close');
    reply.raw.once('finish', () => {
      socket.destroy();
    });
    try {
      await hooks.unpairSelf(socket, reportsMisuse(request.raw.headers));
    } catch (error) {
      return sendError(
        reply,
        error instanceof CommandError ? error.error : makeError('REMOTE_ACCESS_FAILED', { reason: 'store' }),
      );
    }
    return {};
  });

  if (options.registerContent !== undefined) {
    await options.registerContent(app, { isCurrent: (request) => hooks.isCurrent(request.raw.socket) });
  }
  await app.ready();
  const http = holder.server;
  if (http === null) throw new Error('peer HTTP server was not created');

  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: LIMITS.wsMaxPayloadBytes,
    clientTracking: false,
  });
  http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    started.add(socket);
    socket.on('error', () => undefined);
    admit(
      req,
      socket,
      (error) => {
        rejectUpgrade(socket, error);
      },
      () => {
        upgrade(req, socket, head);
      },
    );
  });
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const target = pathOf(req.url);
    const terminal = target === REMOTE_PATHS.terminalWs && hooks.onTerminal !== undefined;
    if ((target !== REMOTE_PATHS.ws && !terminal) || req.method !== 'GET') {
      rejectUpgrade(socket, makeError('ROUTE_NOT_FOUND', { path: target.slice(0, 200) }));
      return;
    }
    const current = (): boolean => hooks.isCurrent(socket);
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (!current()) {
        ws.terminate();
        return;
      }
      if (terminal) {
        if (hooks.onTerminal?.(ws, current) !== true) ws.close(1011, 'no terminal');
        return;
      }
      hooks.onWebSocket(1);
      ws.once('close', () => {
        hooks.onWebSocket(-1);
      });
      const access: RemoteSocketAccess = {
        level: () => (current() ? (hooks.level?.() ?? 'control') : null),
        executed: (command) => {
          hooks.onCommand?.(socket, command);
        },
      };
      hubSockets.add(socket);
      hooks.hub.handleRemoteConnection(
        new GuardedHubSocket(ws, current, access),
        hooks.connectionInfo(socket),
      );
    });
  };
  http.on('connect', (_req: IncomingMessage, socket: Duplex) => {
    socket.destroy();
  });
  http.on('clientError', (_error: Error, socket: Duplex) => {
    socket.destroy();
  });

  return {
    app,
    emit(socket) {
      // A proven socket that never sends a request would hold one of the peer slots for good.
      const idle = setTimeout(() => {
        if (!started.has(socket)) socket.destroy();
      }, firstRequestMs);
      idle.unref();
      socket.once('close', () => {
        clearTimeout(idle);
      });
      http.emit('connection', socket);
    },
    isHubSocket: (socket) => hubSockets.has(socket),
    async close() {
      wss.close();
      await app.close();
    },
  };
}
