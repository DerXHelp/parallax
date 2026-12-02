/**
 * The remote-access listener of the sharing computer (docs/wp/WP-76.md §B.6, §B.10):
 *
 * 1. A `net.Server` takes the TCP connections and applies the limits BEFORE TLS (at most 64 in
 *    total, 4 at a time per address, token bucket 10/min with burst 5 per address).
 * 2. A non-listening `tls.Server` (§B.3 profile, own ML-DSA-87 certificate, `requestCert`,
 *    `rejectUnauthorized: false`, 10 s handshake) gets the raw sockets.
 * 3. `secureConnection` classifies SYNCHRONOUSLY from memory and notes the class on the socket:
 *    resumed session → `tls_failed`; no / non-ML-DSA-87 client certificate → `bad_certificate`
 *    (also while a pairing window is open); pin of the coupling → `peer` with the current
 *    generation → connection proof (§B.9) → only then `onPeer`; open pairing window → `pairing` →
 *    `onPairing`; otherwise `revoked_key` / `unknown_key`. Everything else is destroyed.
 *
 * Every socket of the coupled computer stays in a list; `destroyPeerSockets()` (unpair, renewed
 * key, sharing off, role switch) ends them at once. Handlers check `isCurrentPeer()` before every
 * effect (the second layer, default deny).
 *
 * WP-120 (§B.15.5, §B.15.6): every TCP connection has an accept number (per process, never reset). A
 * proven socket first waits for the admission of its process (`instances.ts`): at most `peerWaiting` of
 * them, the oldest gives way; `peerSockets`, the address slot and the token are settled at the admission,
 * so a copy cannot lock the real computer out before it is recognized. A complete but wrong proof with
 * the right key is `onWrongSecret`; everything else that fails is only logged.
 */
import {
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
  type Socket,
} from 'node:net';
import { createServer as createTlsServer, type Server as TlsServer, type TLSSocket } from 'node:tls';
import type { Logger } from 'pino';
import { logger as rootLogger } from '../lib/logger';
import { fsErrorCode } from '../lib/paths';
import { proveAsServer } from '../secure/connectionProof';
import type { Identity } from '../secure/ports';
import { pinsEqual, tryPinOfCertificate } from '../secure/pins';
import { TLS_PROFILE, privateKeyPem, profileViolation } from '../secure/tlsProfile';
import { normalizeRemoteAddress, normalizeRemotePort } from './addresses';
import { Concurrency, REMOTE_LIMITS, TokenBuckets, type RemoteLimits } from './limits';
import type { RemoteEventRecord } from './eventLog';
import type { RemoteEventInput } from './ports';

export type RemoteSocketClass = 'peer' | 'pairing';

export interface RemoteSocketInfo {
  readonly cls: RemoteSocketClass;
  /** Coupling generation at classification (`peer`); -1 for `pairing`. */
  readonly generation: number;
  /** Pairing window at classification (`pairing`); null for `peer`. */
  readonly windowId: string | null;
  readonly address: string;
  readonly port: number | null;
  /** `peer`: the connection proof succeeded. */
  proven: boolean;
  /** Accept number of the TCP connection (rises over the whole process, also over restarts of the listener). */
  readonly accepted: number;
  /** `peer`: the process of the coupled computer it was admitted with (`instances.ts`). */
  instance: string | null;
}

/** The coupling as the listener needs it (memory only). */
export interface ListenerCoupling {
  pin: string;
  generation: number;
  /** kAuth (plaintext, only in memory while the coupling is active). */
  authKey: Buffer;
}

export interface RemoteListenerHooks {
  coupling(): ListenerCoupling | null;
  /** Current coupling generation (changes with every change of the coupling). */
  generation(): number;
  /** The coupling is in force right now (not expired, clock believable); checked before every effect. */
  valid(): boolean;
  isRevoked(pin: string): boolean;
  /** A complete proof with the right key but the wrong secret, for the coupling in force (misuse, §B.15.6). */
  onWrongSecret(info: RemoteSocketInfo): void;
  /** Id of the open, not expired pairing window, or null. */
  pairingWindowId(): string | null;
  record(event: RemoteEventRecord): void;
  /** A proven socket of the coupled computer → peer HTTP. */
  onPeer(socket: TLSSocket, info: RemoteSocketInfo): void;
  /** A socket for the open pairing window → pairing HTTP. */
  onPairing(socket: TLSSocket, info: RemoteSocketInfo): void;
  /** Number of proven peer sockets changed (`connected` / `disconnected`, HostState). */
  onPeerCount(count: number, info: RemoteSocketInfo): void;
}

export type ListenFailure = 'port_in_use' | 'bind' | 'listen';

export class RemoteListenError extends Error {
  constructor(readonly reason: ListenFailure) {
    super(`remote access listener: ${reason}`);
    this.name = 'RemoteListenError';
  }
}

export interface RemoteListenerOptions {
  hooks: RemoteListenerHooks;
  limits?: RemoteLimits;
  logger?: Logger;
}

const noop = (): void => undefined;

/** Key of one live TCP connection (address and source port); null without a port. */
function slotKey(address: string, port: number | null): string | null {
  return port === null ? null : `${address}|${port}`;
}

export class RemoteListener {
  private readonly hooks: RemoteListenerHooks;
  private readonly limits: RemoteLimits;
  private readonly log: Logger;
  private net: NetServer | null = null;
  private tls: TlsServer | null = null;
  private bound: { address: string; port: number } | null = null;
  private readonly raw = new Set<Socket>();
  private readonly peers = new Set<TLSSocket>();
  private readonly proven = new Set<TLSSocket>();
  /** Proven, process not admitted yet (oldest first). */
  private readonly waiting = new Set<TLSSocket>();
  private readonly admitted = new Set<TLSSocket>();
  private readonly pairing = new Set<TLSSocket>();
  private readonly infos = new WeakMap<object, RemoteSocketInfo>();
  private readonly concurrency = new Concurrency();
  /** Release of the address slot per live raw connection (`slotKey`). */
  private readonly slots = new Map<string, () => void>();
  /** Accept number per live raw connection (`slotKey`). */
  private readonly numbers = new Map<string, number>();
  private accepted = 0;
  private readonly buckets: TokenBuckets;

  constructor(options: RemoteListenerOptions) {
    this.hooks = options.hooks;
    this.limits = options.limits ?? REMOTE_LIMITS;
    this.log = (options.logger ?? rootLogger).child({ module: 'remoteListener' });
    this.buckets = new TokenBuckets(this.limits.perAddressBurst, this.limits.perAddressPerMinute);
  }

  get listening(): boolean {
    return this.bound !== null;
  }

  /** Address and port actually bound (port 0 → the OS-assigned one), or null. */
  address(): { address: string; port: number } | null {
    return this.bound;
  }

  async start(
    identity: Identity,
    bindAddress: string,
    port: number,
  ): Promise<{ address: string; port: number }> {
    if (this.net !== null) throw new Error('listener already started');
    const tls = this.createTls(identity);
    const net = createNetServer({ noDelay: true }, (socket) => {
      this.onRaw(socket);
    });
    net.maxConnections = this.limits.maxConnections;
    net.on('drop', (data) => {
      this.hooks.record({
        kind: 'rate_limited',
        address: normalizeRemoteAddress(data?.remoteAddress),
        port: normalizeRemotePort(data?.remotePort),
      });
    });
    this.net = net;
    this.tls = tls;
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          reject(error);
        };
        net.once('error', onError);
        net.listen({ host: bindAddress, port, exclusive: true }, () => {
          net.off('error', onError);
          resolve();
        });
      });
    } catch (error) {
      this.net = null;
      this.tls = null;
      const code = fsErrorCode(error);
      throw new RemoteListenError(
        code === 'EADDRINUSE'
          ? 'port_in_use'
          : code === 'EADDRNOTAVAIL' || code === 'EACCES'
            ? 'bind'
            : 'listen',
      );
    }
    net.on('error', (error) => {
      this.log.error({ err: error }, 'listener error');
    });
    const address = net.address() as AddressInfo;
    this.bound = { address: address.address, port: address.port };
    this.log.info({ address: address.address, port: address.port }, 'remote access listening');
    return this.bound;
  }

  /** Closes the port and destroys every connection (idempotent). */
  async stop(): Promise<void> {
    const net = this.net;
    this.net = null;
    this.tls = null;
    this.bound = null;
    if (net === null) return;
    const closed = new Promise<void>((resolve) => {
      net.close(() => {
        resolve();
      });
    });
    for (const socket of [...this.peers, ...this.pairing]) socket.destroy();
    for (const socket of this.raw) socket.destroy();
    await closed;
    this.log.info('remote access stopped');
  }

  /** New identity (renewed key) for new handshakes; open connections are not touched. */
  setIdentity(identity: Identity): void {
    const tls = this.tls;
    if (tls === null) return;
    const key = privateKeyPem(identity);
    try {
      tls.setSecureContext({ ...TLS_PROFILE, key, cert: identity.certificatePem });
    } finally {
      key.fill(0);
    }
  }

  info(socket: object): RemoteSocketInfo | undefined {
    return this.infos.get(socket);
  }

  /** A proven socket of the CURRENT coupling generation (check before every effect, §B.8). */
  isCurrentPeer(socket: object): boolean {
    const info = this.infos.get(socket);
    if (info?.cls !== 'peer' || !info.proven || info.generation !== this.hooks.generation()) return false;
    return 'destroyed' in socket && socket.destroyed === false && this.hooks.valid();
  }

  /** Highest accept number given out so far. */
  lastAccepted(): number {
    return this.accepted;
  }

  /** Infos of the sockets whose process is admitted. */
  admittedInfos(): RemoteSocketInfo[] {
    const infos: RemoteSocketInfo[] = [];
    for (const socket of this.admitted) {
      const info = this.infos.get(socket);
      if (info !== undefined) infos.push(info);
    }
    return infos;
  }

  /**
   * The process `id` behind a proven socket is admitted: it gets one of the `peerSockets` places (else it
   * is ended, false), its address slot is free again – and its token, unless it brought a new process.
   */
  admitPeer(socket: object, id: string, fresh: boolean): boolean {
    const info = this.infos.get(socket);
    const tls = [...this.proven].find((entry) => entry === socket);
    if (info === undefined || tls === undefined || !this.isCurrentPeer(socket)) return false;
    if (this.admitted.has(tls)) return true;
    if (this.admitted.size >= this.limits.peerSockets) {
      tls.destroy();
      this.hooks.record({ kind: 'rate_limited', address: info.address, port: info.port });
      return false;
    }
    info.instance = id;
    this.waiting.delete(tls);
    this.admitted.add(tls);
    const slot = slotKey(info.address, info.port);
    if (slot !== null) this.slots.get(slot)?.();
    if (!fresh) this.buckets.refund(info.address);
    return true;
  }

  /** Ends every socket admitted for process `id`; their places are free at once (not only on 'close'). */
  destroyInstance(id: string): void {
    for (const socket of [...this.admitted]) {
      if (this.infos.get(socket)?.instance !== id) continue;
      this.admitted.delete(socket);
      socket.destroy();
    }
  }

  peerCount(): number {
    return this.proven.size;
  }

  pairingCount(): number {
    return this.pairing.size;
  }

  /**
   * Ends every peer socket at once. `except` stays open (it still answers); sockets of `linger` get
   * `closeLingerMs` to send their close frame – their generation is stale, nothing they send counts.
   */
  destroyPeerSockets(options: { except?: object | null; linger?: (socket: object) => boolean } = {}): void {
    for (const socket of [...this.peers]) {
      if (socket === options.except) continue;
      if (options.linger?.(socket) !== true) {
        socket.destroy();
        continue;
      }
      const timer = setTimeout(() => {
        socket.destroy();
      }, this.limits.closeLingerMs);
      timer.unref();
      socket.once('close', () => {
        clearTimeout(timer);
      });
    }
  }

  destroyPairingSockets(except?: object): void {
    for (const socket of [...this.pairing]) if (socket !== except) socket.destroy();
  }

  // ---- internals ----

  private createTls(identity: Identity): TlsServer {
    const key = privateKeyPem(identity);
    try {
      const server = createTlsServer(
        {
          ...TLS_PROFILE,
          key,
          cert: identity.certificatePem,
          requestCert: true,
          rejectUnauthorized: false,
          handshakeTimeout: this.limits.handshakeTimeoutMs,
        },
        (socket) => {
          this.classify(socket);
        },
      );
      server.on('tlsClientError', (_error, socket) => {
        socket.destroy();
        this.hooks.record({
          kind: 'tls_failed',
          address: normalizeRemoteAddress(socket.remoteAddress),
          port: normalizeRemotePort(socket.remotePort),
        });
      });
      return server;
    } finally {
      key.fill(0);
    }
  }

  private onRaw(socket: Socket): void {
    socket.on('error', noop);
    const address = normalizeRemoteAddress(socket.remoteAddress);
    const port = normalizeRemotePort(socket.remotePort);
    const tls = this.tls;
    if (tls === null) {
      socket.destroy();
      return;
    }
    if (!this.concurrency.acquire(address, this.limits.perAddressConcurrent)) {
      socket.destroy();
      this.hooks.record({ kind: 'rate_limited', address, port });
      return;
    }
    this.raw.add(socket);
    this.accepted += 1;
    const number = this.accepted;
    // The address slot is freed on close – or earlier, once the process of the coupled computer behind
    // it is admitted (then only `peerSockets` limits it; WP-79 follow-up, §B.15.5).
    const slot = slotKey(address, port);
    if (slot !== null) this.numbers.set(slot, number);
    let held = true;
    const release = (): void => {
      if (!held) return;
      held = false;
      this.concurrency.release(address);
      if (slot !== null && this.slots.get(slot) === release) this.slots.delete(slot);
    };
    if (slot !== null) this.slots.set(slot, release);
    socket.once('close', () => {
      this.raw.delete(socket);
      if (slot !== null && this.numbers.get(slot) === number) this.numbers.delete(slot);
      release();
    });
    if (!this.buckets.take(address)) {
      socket.destroy();
      this.hooks.record({ kind: 'rate_limited', address, port });
      return;
    }
    tls.emit('connection', socket);
  }

  private classify(socket: TLSSocket): void {
    socket.on('error', noop);
    const address = normalizeRemoteAddress(socket.remoteAddress);
    const port = normalizeRemotePort(socket.remotePort);
    const reject = (kind: RemoteEventInput['kind']): void => {
      socket.destroy();
      this.hooks.record({ kind, address, port });
    };
    if (this.tls === null) {
      socket.destroy();
      return;
    }
    // 1./2. Resumed session, protocol, cipher, client certificate type (§B.6, never throws).
    const violation = profileViolation(socket, 'server');
    if (violation !== null) {
      reject(violation === 'certificate' ? 'bad_certificate' : 'tls_failed');
      return;
    }
    let pin: string | null = null;
    try {
      pin = tryPinOfCertificate(socket.getPeerX509Certificate()?.raw);
    } catch {
      pin = null;
    }
    if (pin === null) {
      reject('bad_certificate');
      return;
    }
    // 3. The coupled computer → connection proof first.
    const coupling = this.hooks.coupling();
    if (coupling !== null && pinsEqual(pin, coupling.pin)) {
      const slot = slotKey(address, port);
      const accepted = slot === null ? undefined : this.numbers.get(slot);
      // Without its accept number nothing can be said about its process (the connection is gone already).
      if (accepted === undefined) socket.destroy();
      else this.acceptPeer(socket, coupling, address, port, accepted);
      return;
    }
    // 4. Open pairing window.
    const windowId = this.hooks.pairingWindowId();
    if (windowId !== null) {
      if (this.pairing.size >= this.limits.pairingSockets) {
        reject('pair_rate_limited');
        return;
      }
      const info: RemoteSocketInfo = {
        cls: 'pairing',
        generation: -1,
        windowId,
        address,
        port,
        proven: false,
        accepted: 0,
        instance: null,
      };
      this.infos.set(socket, info);
      this.pairing.add(socket);
      socket.once('close', () => {
        this.pairing.delete(socket);
      });
      this.hooks.onPairing(socket, info);
      return;
    }
    // 5. Unknown or revoked key.
    reject(this.hooks.isRevoked(pin) ? 'revoked_key' : 'unknown_key');
  }

  private acceptPeer(
    socket: TLSSocket,
    coupling: ListenerCoupling,
    address: string,
    port: number | null,
    accepted: number,
  ): void {
    const info: RemoteSocketInfo = {
      cls: 'peer',
      generation: coupling.generation,
      windowId: null,
      address,
      port,
      proven: false,
      accepted,
      instance: null,
    };
    this.infos.set(socket, info);
    this.peers.add(socket);
    socket.once('close', () => {
      this.peers.delete(socket);
      this.waiting.delete(socket);
      this.admitted.delete(socket);
      if (this.proven.delete(socket)) this.hooks.onPeerCount(this.proven.size, info);
    });
    void proveAsServer(socket, coupling.authKey, this.limits.proofTimeoutMs).then((failure) => {
      const current = this.tls !== null && info.generation === this.hooks.generation();
      if (failure !== null) {
        socket.destroy();
        // A plain close is nothing. The right key with a complete wrong proof is misuse (§B.15.6) –
        // unless the coupling changed meanwhile; every other failure is only logged.
        if (failure === 'closed') return;
        if (failure === 'mismatch' && current) this.hooks.onWrongSecret(info);
        else this.hooks.record({ kind: 'proof_failed', address, port, detail: failure });
        return;
      }
      if (socket.destroyed || !current) {
        socket.destroy();
        return;
      }
      info.proven = true;
      this.proven.add(socket);
      // The oldest one without an admitted process gives way (§B.15.5).
      for (const oldest of this.waiting) {
        if (this.waiting.size < this.limits.peerWaiting) break;
        this.waiting.delete(oldest);
        oldest.destroy();
      }
      this.waiting.add(socket);
      this.hooks.onPeerCount(this.proven.size, info);
      this.hooks.onPeer(socket, info);
    });
  }
}
