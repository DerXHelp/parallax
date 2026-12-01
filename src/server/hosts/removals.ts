/**
 * Pending removals of a controlling computer (docs/wp/WP-76.md §B.15.4): couplings that were removed
 * here – or reported because of a copy (`misuse`, §B.15.5) – while the other computer could not confirm
 * it. Each one only ever sends `DELETE peer/self`: no watcher, no window, no content, no process.
 *
 * Before every attempt the key file must still be the one the removal belongs to. Attempts repeat with a
 * growing delay while the role `control` is active, until
 * - the other computer confirms (2xx, or HOST_REVOKED over the proven connection),
 * - it refused the key at least FINAL_REFUSALS times over FINAL_REFUSALS_MS (somebody on the way can
 *   cause single refusals),
 * - `until` is reached (the coupling has expired over there anyway), or
 * - the key is gone.
 * Then `ended` deletes what is left; as long as that fails, it is tried again.
 */
import type { Logger } from 'pino';
import type { HostId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { PendingRemovalRecord } from '@shared/model';
import { PinnedAgent, type PinnedAgentOptions } from '../secure/pinnedAgent';
import { pinsEqual } from '../secure/pins';
import { KeyStoreError, type Identity, type KeyStore } from '../secure/ports';
import { SECRET_BYTES } from '../secure/tlsProfile';
import { connectionFailure } from './failures';
import { FINAL_REFUSALS, FINAL_REFUSALS_MS, hostTarget, requestUnpair } from './link';

export type RemovalEnd = 'confirmed' | 'refused' | 'expired' | 'key';

export interface PendingRemovalsDeps {
  find(hostId: HostId): PendingRemovalRecord | null;
  /** Where the computer is now (its entry may have moved since). */
  target(removal: PendingRemovalRecord): { address: string; port: number };
  loadIdentity(hostId: HostId): Promise<Identity | null>;
  keyStore: Pick<KeyStore, 'unprotect'>;
  appVersion: string;
  timeoutMs: number;
  /** Delays between attempts (the last one repeats). */
  backoffMs: readonly number[];
  agentOptions?: Pick<PinnedAgentOptions, 'connectTimeoutMs' | 'proofTimeoutMs'>;
  now: () => Date;
  monotonic: () => number;
  /** Deletes what is left of it; rejects when that could not be written. */
  ended(removal: PendingRemovalRecord, how: RemovalEnd): Promise<void>;
  /** `lastError` of one changed. */
  changed(): void;
  logger: Logger;
}

interface Job {
  ownPin: string;
  attempt: number;
  refusals: number;
  refusedSince: number;
  lastError: ErrorPayload | null;
  timer: NodeJS.Timeout | null;
  agent: PinnedAgent | null;
  /** Once decided, only `ended` is repeated. */
  end: RemovalEnd | null;
  stopped: boolean;
}

function newJob(removal: PendingRemovalRecord): Job {
  return {
    ownPin: removal.ownPin,
    attempt: 0,
    refusals: 0,
    refusedSince: 0,
    lastError: null,
    timer: null,
    agent: null,
    end: null,
    stopped: false,
  };
}

type Outcome = { end: RemovalEnd } | { error: ErrorPayload };

export class PendingRemovals {
  private readonly jobs = new Map<HostId, Job>();

  constructor(private readonly deps: PendingRemovalsDeps) {}

  /** Starts (over) to ask for `removal`, the first time after `delayMs`. */
  start(removal: PendingRemovalRecord, delayMs = 0): void {
    this.cancel(removal.hostId);
    const job = newJob(removal);
    this.jobs.set(removal.hostId, job);
    this.schedule(removal.hostId, job, delayMs);
  }

  /** The delay before the first repetition (a removal was just tried by hand). */
  get firstDelayMs(): number {
    return this.deps.backoffMs[0] ?? 60_000;
  }

  lastError(hostId: HostId): ErrorPayload | null {
    return this.jobs.get(hostId)?.lastError ?? null;
  }

  /** Ends the attempts for one computer at once, also a running connection. */
  cancel(hostId: HostId): void {
    const job = this.jobs.get(hostId);
    if (job === undefined) return;
    this.jobs.delete(hostId);
    job.stopped = true;
    if (job.timer !== null) clearTimeout(job.timer);
    job.agent?.destroy();
  }

  /** Role left, shutdown: everything ends synchronously (the entries stay). */
  stop(): void {
    for (const hostId of [...this.jobs.keys()]) this.cancel(hostId);
  }

  /** One attempt outside the list (a report that could not be written down). */
  async once(removal: PendingRemovalRecord): Promise<boolean> {
    const outcome = await this.ask(removal, newJob(removal));
    return 'end' in outcome && outcome.end === 'confirmed';
  }

  private schedule(hostId: HostId, job: Job, delayMs: number): void {
    if (job.stopped) return;
    job.timer = setTimeout(() => {
      job.timer = null;
      void this.run(hostId, job);
    }, delayMs);
    job.timer.unref();
  }

  private async run(hostId: HostId, job: Job): Promise<void> {
    const removal = this.deps.find(hostId);
    if (removal?.ownPin !== job.ownPin) {
      this.cancel(hostId);
      return;
    }
    if (job.end === null) {
      const outcome = await this.ask(removal, job);
      if (job.stopped) return;
      if ('error' in outcome) {
        job.lastError = outcome.error;
        this.deps.logger.info(
          { hostId, reason: outcome.error.params.reason ?? outcome.error.code, attempt: job.attempt },
          'removed computer not told yet',
        );
        this.deps.changed();
      } else job.end = outcome.end;
    }
    if (job.end !== null) {
      try {
        await this.deps.ended(removal, job.end);
        this.deps.logger.info({ hostId, how: job.end, reason: removal.reason }, 'pending removal ended');
        if (this.jobs.get(hostId) === job) this.cancel(hostId);
        return;
      } catch (error) {
        this.deps.logger.error({ err: error, hostId }, 'end of a pending removal not stored');
      }
    }
    const { backoffMs } = this.deps;
    const delay = backoffMs[Math.min(job.attempt, backoffMs.length - 1)] ?? 60_000;
    job.attempt += 1;
    this.schedule(hostId, job, delay);
  }

  /** One question. Never rejects. */
  private async ask(removal: PendingRemovalRecord, job: Job): Promise<Outcome> {
    const { deps } = this;
    if (deps.now().getTime() >= Date.parse(removal.until)) return { end: 'expired' };
    try {
      const identity = await deps.loadIdentity(removal.hostId);
      if (identity === null || !pinsEqual(identity.pin, removal.ownPin)) return { end: 'key' };
      const authKey = await deps.keyStore.unprotect(
        `auth:${removal.hostId}`,
        Buffer.from(removal.authKey, 'base64'),
      );
      try {
        if (authKey.length !== SECRET_BYTES) return { end: 'key' };
        if (job.stopped) return { error: makeError('HOST_UNREACHABLE', { reason: 'closed' }) };
        job.agent = new PinnedAgent({
          identity,
          peerCertificateDer: Buffer.from(removal.peerCertificate, 'base64'),
          peerPin: removal.peerPin,
          authKey,
          keepAlive: false,
          ...deps.agentOptions,
        });
      } catch (error) {
        // The stored certificate does not match its pin: the entry can never be used.
        if (error instanceof TypeError) return { end: 'key' };
        throw error;
      } finally {
        authKey.fill(0);
      }
      const answer = await requestUnpair(job.agent, hostTarget(deps.target(removal)), deps.appVersion, {
        timeoutMs: deps.timeoutMs,
        misuse: removal.reason === 'misuse',
      });
      if (answer.confirmed) return { end: 'confirmed' };
      job.refusals = 0;
      return { error: makeError('HOST_UNREACHABLE', { reason: `status_${String(answer.status)}` }) };
    } catch (error) {
      if (error instanceof KeyStoreError) return { error: makeError('REMOTE_KEYSTORE_UNAVAILABLE') };
      const failure = connectionFailure(error);
      if (failure.kind === 'refused') {
        const at = deps.monotonic();
        if (job.refusals === 0) job.refusedSince = at;
        job.refusals += 1;
        if (job.refusals >= FINAL_REFUSALS && at - job.refusedSince >= FINAL_REFUSALS_MS) {
          return { end: 'refused' };
        }
      }
      return { error: failure.error };
    } finally {
      job.agent?.destroy();
      job.agent = null;
    }
  }
}
