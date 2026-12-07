/**
 * Key store of the server mode on Ubuntu 26.04 against the real `systemd-creds --user` (WP-157, ADR-309) – run by
 * the CI job `systemd-creds` as an unprivileged user in a 26.04 container with systemd as PID 1; never part of
 * `pnpm test` (it needs systemd ≥ 256 and changes nothing outside its temp folder).
 *
 *   pnpm exec tsx --tsconfig tsconfig.tools.json scripts/linux/creds-check.ts
 *
 * Checks, each one line (English), exit code 0 = all passed, 1 = a check failed:
 *  1. `systemd-creds --user` is usable (`available()` = encrypt + decrypt of a sample).
 *  2. Protect/unprotect round trip for the purposes `identity` and `coupling:<id>`.
 *  3. The credential name binds the purpose: a ciphertext does not open under another purpose.
 *  4. The platform store in mode `auto` picks `systemd_creds` (no keyring in the container), never the file.
 *  5. An identity created through it is written as `systemd_creds` and loads again in a new store (new process
 *     state: nothing cached).
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import { keyFileSchema } from '@shared/model';
import { createIdentityStore, keyFilePath } from '../../src/server/secure/identityStore';
import { createPlatformKeyStore } from '../../src/server/secure/platformKeyStore';
import { KeyStoreError } from '../../src/server/secure/ports';
import { createSystemdCredsKeyStore } from '../../src/server/secure/systemdCredsKeyStore';

const logger = pino({ level: 'silent' });
let failed = 0;

function report(ok: boolean, name: string, detail = ''): void {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail === '' ? '' : ` (${detail})`}\n`);
}

function reasonOf(error: unknown): string {
  return error instanceof KeyStoreError ? error.reason : error instanceof Error ? error.name : 'unknown';
}

async function main(): Promise<void> {
  if (process.platform !== 'linux') {
    process.stdout.write('creds-check: Linux only\n');
    process.exitCode = 1;
    return;
  }
  const store = createSystemdCredsKeyStore({ logger });
  const usable = await store.available();
  report(usable, 'systemd-creds --user is usable');
  if (!usable) {
    process.exitCode = 1;
    return;
  }

  for (const purpose of ['identity', 'coupling:h-creds-check'] as const) {
    const secret = randomBytes(64);
    try {
      const sealed = await store.protect(purpose, secret);
      const back = await store.unprotect(purpose, sealed);
      report(back.equals(secret) && !sealed.includes(secret), `round trip for ${purpose}`);
      back.fill(0);
    } catch (error) {
      report(false, `round trip for ${purpose}`, reasonOf(error));
    }
  }

  const sealed = await store.protect('coupling:h-one', randomBytes(32));
  try {
    const opened = await store.unprotect('coupling:h-two', sealed);
    opened.fill(0);
    report(false, 'another purpose cannot open the ciphertext', 'it opened');
  } catch (error) {
    report(error instanceof KeyStoreError, 'another purpose cannot open the ciphertext', reasonOf(error));
  }

  const home = await mkdtemp(path.join(os.tmpdir(), 'parallax-creds-check-'));
  try {
    const platformStore = createPlatformKeyStore({ home, mode: 'auto', logger });
    try {
      const available = await platformStore.available();
      report(
        available && platformStore.scheme === 'systemd_creds',
        'the platform store picks systemd-creds',
        platformStore.scheme ?? 'none',
      );
      const created = await createIdentityStore({ home, keyStore: platformStore, logger }).create('identity');
      const file = keyFileSchema.parse(JSON.parse(await readFile(keyFilePath(home, 'identity'), 'utf8')));
      report(file.scheme === 'systemd_creds', 'the key file names systemd_creds', file.scheme);
      const loaded = await createIdentityStore({ home, keyStore: platformStore, logger }).load('identity');
      report(loaded?.pin === created.pin, 'the identity loads again in a new store');
    } finally {
      platformStore.close();
    }
  } catch (error) {
    report(false, 'identity through the platform store', reasonOf(error));
  } finally {
    await rm(home, { recursive: true, force: true });
  }

  process.stdout.write(failed === 0 ? 'creds-check: all passed\n' : `creds-check: ${failed} failed\n`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error: unknown) => {
  process.stdout.write(`creds-check crashed: ${reasonOf(error)}\n`);
  process.exitCode = 2;
});
