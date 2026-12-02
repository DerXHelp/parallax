/**
 * Detection of a copied controlling computer (docs/wp/WP-76.md §B.15.5, ADR-261). Every process of the
 * controlling computer makes up a secret `s` per coupling that never leaves its memory; it travels in
 * REMOTE_HEADERS.instance of every request over the proven connection. Here only `c = SHA-384(s)` is
 * kept – in the order of first contact, the last one is the CURRENT one.
 *
 * Admission of a connection (one after the other, outside the queue of the service's operations):
 * 1. current process → let in;
 * 2. unknown process on a connection accepted LATER than the one the current process came with → written
 *    first, then: it is current, every connection of the previous one ends, and the highest accept
 *    number given out so far is noted as the end of the previous one;
 * 3. unknown process on an EARLIER connection → the late first request of a dead process: noted as
 *    ended, refused, never misuse;
 * 4. known but ended process on a connection accepted AFTER its end → two living processes → misuse.
 *    On an earlier connection → refused.
 * Nothing has an effect before its process is written; a failed write only refuses the connection.
 */
import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import { LIMITS } from '@shared/common';
import { remoteInstanceSecretSchema } from '@shared/http';
import type { RemoteInstanceId } from '@shared/model';
import { logger as rootLogger, registerSecret, unregisterSecret } from '../lib/logger';
import type { RemoteSocketInfo } from './listener';
import type { RemoteSecurityStore } from './securityStore';

/** `ended`: refused without a trace; `misuse`: the coupling was ended because of a copy. */
export type Admission = 'admitted' | 'ended' | 'misuse';

/** `c` of a process secret as it travels in the header. */
export function instanceIdOf(secret: string): RemoteInstanceId {
  return createHash('sha384').update(Buffer.from(secret, 'base64url')).digest('base64url');
}

export interface InstanceAdmissionDeps {
  store: Pick<RemoteSecurityStore, 'coupling' | 'addInstance'>;
  info(socket: object): RemoteSocketInfo | undefined;
  /** Proven, current generation, coupling not expired, open (§B.8). */
  isCurrent(socket: object): boolean;
  /** Pin of the current coupling. */
  pin(): string | null;
  generation(): number;
  /** Highest accept number given out so far. */
  lastAccepted(): number;
  /**
   * The connection now belongs to process `id`. `fresh` = it brought a new process (its token is never
   * given back). False = no place left (the connection was ended).
   */
  place(socket: object, id: string, fresh: boolean): boolean;
  /** Ends every admitted connection of process `id`. */
  endInstance(id: string): void;
  /** An ended process came back on a new connection (synchronous: the coupling is gone afterwards). */
  onTwoInstances(socket: object): void;
  now(): Date;
  logger?: Logger;
}

interface SocketInstance {
  id: string;
  result: Promise<Admission>;
}

export class InstanceAdmission {
  private readonly log: Logger;
  private readonly sockets = new WeakMap<object, SocketInstance>();
  private chain: Promise<unknown> = Promise.resolve();
  /** The coupling `current` and `ended` belong to. */
  private pin: string | null = null;
  /** The current process and the accept number of the connection it came with (0 = before this start). */
  private current: { id: string; accepted: number } | null = null;
  /** Ended processes with the accept number noted at their end; missing = before this start. */
  private ended = new Map<string, number>();
  private secret: string | null = null;

  constructor(private readonly deps: InstanceAdmissionDeps) {
    this.log = (deps.logger ?? rootLogger).child({ module: 'remoteInstances' });
  }

  /** Process of an admitted or waiting connection. */
  instanceOf(socket: object): string | null {
    return this.sockets.get(socket)?.id ?? null;
  }

  /** The secret of the current process is no longer needed (the coupling ended). */
  forget(): void {
    if (this.secret !== null) unregisterSecret(this.secret);
    this.secret = null;
  }

  /**
   * The verdict on a request. The first one on a connection (also an upgrade) decides its process, at
   * once; later ones wait for the same verdict. A missing, malformed or different value ends it.
   */
  admit(socket: object, header: string | string[] | undefined): Promise<Admission> {
    const parsed = remoteInstanceSecretSchema.safeParse(header);
    if (!parsed.success) return Promise.resolve('ended');
    const id = instanceIdOf(parsed.data);
    const known = this.sockets.get(socket);
    if (known !== undefined) return known.id === id ? known.result : Promise.resolve('ended');
    const secret = parsed.data;
    registerSecret(secret);
    const result = this.chain.then(async () => {
      try {
        return await this.decide(socket, id, secret);
      } catch (error) {
        this.log.error({ err: error }, 'admission failed');
        return 'ended' as const;
      } finally {
        if (this.secret !== secret) unregisterSecret(secret);
      }
    });
    this.chain = result;
    this.sockets.set(socket, { id, result });
    return result;
  }

  /** The state of the coupling that is in force now (from the file after a start). */
  private sync(pin: string): void {
    if (this.pin === pin) return;
    this.forget();
    this.pin = pin;
    this.ended = new Map();
    const coupling = this.deps.store.coupling();
    const last = coupling?.pin === pin ? coupling.instances.at(-1) : undefined;
    this.current = last === undefined ? null : { id: last.id, accepted: 0 };
  }

  private async decide(socket: object, id: string, secret: string): Promise<Admission> {
    const info = this.deps.info(socket);
    const pin = this.deps.pin();
    if (info === undefined || pin === null || !this.deps.isCurrent(socket)) return 'ended';
    this.sync(pin);
    const current = this.current;

    if (current?.id === id) return this.letIn(socket, id, secret, false);

    const noted = this.deps.store.coupling();
    const known = noted?.pin === pin && noted.instances.some((entry) => entry.id === id);
    if (known) {
      if (info.accepted <= (this.ended.get(id) ?? 0)) return 'ended';
      this.deps.onTwoInstances(socket);
      return 'misuse';
    }

    const iso = this.deps.now().toISOString();
    const record = { id, firstAt: iso, lastAt: iso, address: info.address.slice(0, 64) };
    const generation = this.deps.generation();
    const late = current !== null && info.accepted < current.accepted;
    try {
      await this.deps.store.addInstance(pin, record, late ? 'before_newest' : 'newest');
    } catch (error) {
      this.log.error({ err: error }, 'process of the coupled computer not stored – refused');
      return 'ended';
    }
    if (this.deps.generation() !== generation || this.deps.pin() !== pin) return 'ended';
    if (late) {
      this.end(id);
      return 'ended';
    }
    // In the file it is the newest now: current in memory, too – even if its connection is gone already.
    this.current = { id, accepted: info.accepted };
    if (current !== null) {
      this.end(current.id);
      this.deps.endInstance(current.id);
    }
    if (!this.deps.isCurrent(socket)) return 'ended';
    return this.letIn(socket, id, secret, true);
  }

  /** Notes the end of a process, once; at most as many as the file keeps (the oldest go first). */
  private end(id: string): void {
    if (this.ended.has(id)) return;
    this.ended.set(id, this.deps.lastAccepted());
    for (const old of this.ended.keys()) {
      if (this.ended.size <= LIMITS.remoteInstancesMax) break;
      this.ended.delete(old);
    }
  }

  private letIn(socket: object, id: string, secret: string, fresh: boolean): Admission {
    if (!this.deps.place(socket, id, fresh)) return 'ended';
    if (this.secret !== secret) {
      this.forget();
      this.secret = secret;
    }
    return 'admitted';
  }
}
