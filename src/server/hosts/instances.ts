/**
 * The process identifiers of this controlling computer (docs/wp/WP-76.md §B.15.5, ADR-261): per own key
 * a secret `s` of 32 random bytes, made up once and kept in memory as long as this process lives (also
 * over changes of the role) – never in a file, a log line, an error or `HostState`. It travels only in
 * REMOTE_HEADERS.instance over the proven connection; stored and compared is `c = SHA-384(s)`.
 */
import { randomBytes } from 'node:crypto';
import type { RemoteInstanceId } from '@shared/model';
import { registerSecret } from '../lib/logger';
import { instanceIdOf } from '../remote/instances';

export interface OwnInstance {
  readonly secret: string;
  readonly id: RemoteInstanceId;
}

const SECRET_BYTES = 32;

/** The identifiers of one process, by the pin of the own key. */
export function createOwnInstances(): (ownPin: string) => OwnInstance {
  const instances = new Map<string, OwnInstance>();
  return (ownPin) => {
    let instance = instances.get(ownPin);
    if (instance === undefined) {
      const secret = randomBytes(SECRET_BYTES).toString('base64url');
      registerSecret(secret);
      instance = { secret, id: instanceIdOf(secret) };
      instances.set(ownPin, instance);
    }
    return instance;
  };
}
