/**
 * WP-122/123 (docs/wp/WP-76.md §B.15.3, §B.15.5): what the composition must wire between the coupling
 * and the rest – the emergency stop reaches the engine, and the controlling side is sealed in the same
 * tick in which the home lock goes (else a restart could look like a second process of this home).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLock } from '../lib/homeLock';
import type * as HostsModule from '../hosts/service';
import type * as RemoteModule from '../remote/service';
import { makeTempHome } from '../http/testServer';
import { loadConfig } from '../config';
import { startServer } from './compose';

interface Seen {
  order: string[];
  remote: unknown;
  hostsClose: (() => Promise<void>) | null;
}
const seen = vi.hoisted((): Seen => ({ order: [], remote: null, hostsClose: null }));

vi.mock('../hosts/service', async (importOriginal) => {
  const original = await importOriginal<typeof HostsModule>();
  return {
    ...original,
    createHostsService: (...args: Parameters<typeof original.createHostsService>) => {
      const service = original.createHostsService(...args);
      const { hostsClose } = seen;
      return {
        ...service,
        seal: () => {
          seen.order.push('seal');
          service.seal();
        },
        ...(hostsClose === null ? {} : { close: hostsClose }),
      };
    },
  };
});

vi.mock('../remote/service', async (importOriginal) => {
  const original = await importOriginal<typeof RemoteModule>();
  return {
    ...original,
    createRemoteAccessService: (...args: Parameters<typeof original.createRemoteAccessService>) => {
      seen.remote = args[0];
      return original.createRemoteAccessService(...args);
    },
  };
});

const cleanups: (() => Promise<unknown>)[] = [];
beforeEach(() => {
  seen.order = [];
  seen.remote = null;
  seen.hostsClose = null;
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function start(homeLock: HomeLock | null = null) {
  const home = await makeTempHome('wp123-');
  const server = await startServer({
    config: loadConfig({
      argv: ['--backend=fake', '--port=0', `--home=${home}`, '--validate=throw', '--toasts=off'],
      env: {},
    }),
    webRoot: null,
    signals: null,
    fakeSpeed: 0,
    exit: () => undefined,
    homeLock,
  });
  cleanups.push(() => server.shutdown.stop('command'));
  return server;
}

/** Records the release, and what ran before it in the same tick. */
function recordingLock(): HomeLock {
  return {
    pipe: null,
    exclusive: false,
    release: () => {
      seen.order.push('release');
      queueMicrotask(() => seen.order.push('next tick'));
      return Promise.resolve();
    },
  };
}

describe('composition: coupling', () => {
  it('seals the controlling side right before the home lock goes', async () => {
    const server = await start(recordingLock());
    await server.shutdown.stop('command');
    const at = seen.order.lastIndexOf('release');
    expect(seen.order.slice(at - 1, at + 2)).toEqual(['seal', 'release', 'next tick']);
  });

  it('… also when its own shutdown step failed', async () => {
    seen.hostsClose = () => Promise.reject(new Error('close failed'));
    const server = await start(recordingLock());
    await server.shutdown.stop('command');
    expect(seen.order.slice(-3)).toEqual(['seal', 'release', 'next tick']);
  });

  it('the remote access gets the emergency stop of the engine', async () => {
    const server = await start();
    const stop = vi.spyOn(server.manager, 'stopWork');
    (seen.remote as RemoteModule.RemoteAccessServiceOptions).stopWork?.();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
