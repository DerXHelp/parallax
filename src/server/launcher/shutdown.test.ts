import { EventEmitter } from 'node:events';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ProcessModule from '../lib/process';
import { createConsoleLauncher } from '../system/console';
import {
  childProcesses,
  keepUserProgram,
  killProcessTree,
  userPrograms,
  type ProcessInfo,
} from '../lib/process';
import {
  FORCED_EXIT_CODE,
  createServerShutdown,
  killChildProcessTrees,
  type ServerShutdownOptions,
  type SignalTarget,
} from './shutdown';

// The default sweep of createServerShutdown (sparePids, WP-87b) lists and ends children through
// lib/process – replaced here; every other test injects its own forceKill/list/kill.
vi.mock('../lib/process', async (importOriginal) => ({
  ...(await importOriginal<typeof ProcessModule>()),
  childProcesses: vi.fn(),
  killProcessTree: vi.fn(),
}));

const silent = pino({ level: 'silent' });

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('server shutdown frame (C.8, R0-19)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function setup(over: Partial<ServerShutdownOptions> = {}) {
    const events: string[] = [];
    const exits: number[] = [];
    const shutdown = createServerShutdown({
      logger: silent,
      exit: (code) => {
        events.push(`exit ${String(code)}`);
        exits.push(code);
      },
      forceKill: () => {
        events.push('force-kill');
        return Promise.resolve();
      },
      steps: [
        { name: 'http', run: () => void events.push('http') },
        {
          name: 'stores',
          run: async () => {
            await Promise.resolve();
            events.push('stores');
          },
        },
        { name: 'lock', run: () => void events.push('lock') },
      ],
      ...over,
    });
    return { shutdown, events, exits };
  }

  it('stops the sessions, then the steps in order, then exits with 0', async () => {
    const { shutdown, events } = setup({
      stopSessions: () => {
        events.push('sessions');
        return Promise.resolve();
      },
    });
    expect(shutdown.stopping).toBe(false);
    const done = shutdown.stop('command');
    expect(shutdown.stopping).toBe(true);
    await vi.runAllTimersAsync();
    await done;
    expect(events).toEqual(['sessions', 'http', 'stores', 'lock', 'exit 0']);
  });

  it('is idempotent: a second stop returns the same run', async () => {
    const { shutdown, exits } = setup({ stopSessions: () => Promise.resolve() });
    const first = shutdown.stop('command');
    const second = shutdown.stop('signal', 9);
    expect(second).toBe(first);
    await vi.runAllTimersAsync();
    await first;
    expect(exits).toEqual([0]);
  });

  it('force-kills the remaining process trees when close() takes longer than the grace period', async () => {
    const closing = deferred();
    const { shutdown, events } = setup({
      graceMs: 5_000,
      stopSessions: async () => {
        events.push('sessions:start');
        await closing.promise;
        events.push('sessions:end');
      },
    });
    const done = shutdown.stop('command');
    await vi.advanceTimersByTimeAsync(4_999);
    expect(events).toEqual(['sessions:start']);
    await vi.advanceTimersByTimeAsync(1);
    expect(events).toEqual(['sessions:start', 'force-kill']);
    // After the kill the queries end (process exit) and the shutdown continues.
    closing.resolve();
    await vi.runAllTimersAsync();
    await done;
    expect(events).toEqual([
      'sessions:start',
      'force-kill',
      'sessions:end',
      'http',
      'stores',
      'lock',
      'exit 0',
    ]);
  });

  it('does not force-kill when the sessions close in time', async () => {
    const { shutdown, events } = setup({
      stopSessions: async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
      },
    });
    const done = shutdown.stop('command');
    await vi.runAllTimersAsync();
    await done;
    expect(events).not.toContain('force-kill');
  });

  it('bounds hanging sessions and steps and still exits', async () => {
    const { shutdown, events, exits } = setup({
      graceMs: 100,
      sessionsTimeoutMs: 1_000,
      stepTimeoutMs: 50,
      stopSessions: () => new Promise<void>(() => undefined),
      steps: [
        { name: 'hangs', run: () => new Promise<void>(() => undefined) },
        {
          name: 'throws',
          run: () => {
            throw new Error('boom');
          },
        },
        { name: 'rejects', run: () => Promise.reject(new Error('nope')) },
        { name: 'last', run: () => void events.push('last') },
      ],
    });
    const done = shutdown.stop('error', 1);
    await vi.runAllTimersAsync();
    await done;
    expect(events).toEqual(['force-kill', 'last', 'exit 1']);
    expect(exits).toEqual([1]);
  });

  it('WP-87b: the default sweep spares the PIDs of sparePids (the update orchestrator)', async () => {
    const started = new Date(Date.now() + 1_000);
    const child = (pid: number, name: string): ProcessInfo => ({
      pid,
      name,
      parentPid: process.pid,
      startedAt: started,
    });
    vi.mocked(childProcesses).mockResolvedValue({
      kind: 'ok',
      processes: [child(301, 'claude.exe'), child(302, 'node.exe'), child(303, 'claude.exe')],
    });
    const killed: number[] = [];
    vi.mocked(killProcessTree).mockImplementation((pid) => {
      killed.push(pid);
      return Promise.resolve();
    });
    const spare = vi.fn(() => [302]);
    const shutdown = createServerShutdown({
      logger: silent,
      exit: () => undefined,
      graceMs: 100,
      sparePids: spare,
      stopSessions: () => new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
    });
    const done = shutdown.stop('command');
    expect(spare).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    await done;
    expect(spare).toHaveBeenCalledTimes(1);
    expect(killed).toEqual([301, 303]);
  });

  it('works without an engine hook (no force kill)', async () => {
    const { shutdown, events } = setup();
    const done = shutdown.stop('signal');
    await vi.runAllTimersAsync();
    await done;
    expect(events).toEqual(['http', 'stores', 'lock', 'exit 0']);
  });

  it('signals: the first stops gracefully, a second one exits at once; uninstall removes the handlers', async () => {
    const emitter = new EventEmitter();
    const target: SignalTarget = {
      on: (event, listener) => emitter.on(event, listener),
      off: (event, listener) => emitter.off(event, listener),
    };
    const closing = deferred();
    const { shutdown, events, exits } = setup({ stopSessions: () => closing.promise });
    const uninstall = shutdown.installSignalHandlers(target);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'])
      expect(emitter.listenerCount(signal)).toBe(1);
    emitter.emit('SIGTERM');
    expect(shutdown.stopping).toBe(true);
    emitter.emit('SIGINT');
    expect(exits).toEqual([FORCED_EXIT_CODE]);
    closing.resolve();
    await vi.runAllTimersAsync();
    expect(events.at(-1)).toBe('exit 0');
    uninstall();
    expect(emitter.listenerCount('SIGINT')).toBe(0);
  });
});

describe('killChildProcessTrees (taskkill /T /F of the remaining children)', () => {
  const child = (pid: number, name: string, startedAt: string): ProcessInfo => ({
    pid,
    name,
    parentPid: 100,
    startedAt: new Date(startedAt),
  });

  it('ends every direct child tree started after the server, except the own CIM query', async () => {
    const killed: number[] = [];
    const count = await killChildProcessTrees({
      parentPid: 100,
      since: new Date('2026-10-15T08:00:00.000Z'),
      list: (pid) => {
        expect(pid).toBe(100);
        return Promise.resolve({
          kind: 'ok',
          processes: [
            child(201, 'claude.exe', '2026-10-15T08:05:00.000Z'),
            child(202, 'powershell.exe', '2026-10-15T08:30:00.000Z'),
            child(203, 'claude.exe', '2026-10-14T23:00:00.000Z'),
            child(204, 'node.exe', '2026-10-15T08:10:00.000Z'),
          ],
        });
      },
      kill: (pid) => {
        killed.push(pid);
        return pid === 204 ? Promise.reject(new Error('access denied')) : Promise.resolve();
      },
      logger: silent,
    });
    expect(killed).toEqual([201, 204]);
    expect(count).toBe(1);
  });

  it('WP-87b: never ends a child in except (the update orchestrator)', async () => {
    const killed: number[] = [];
    const count = await killChildProcessTrees({
      parentPid: 100,
      since: new Date('2026-10-15T08:00:00.000Z'),
      except: [205],
      list: () =>
        Promise.resolve({
          kind: 'ok',
          processes: [
            child(201, 'claude.exe', '2026-10-15T08:05:00.000Z'),
            child(205, 'node.exe', '2026-10-15T09:00:00.000Z'),
          ],
        }),
      kill: (pid) => {
        killed.push(pid);
        return Promise.resolve();
      },
      logger: silent,
    });
    expect(killed).toEqual([201]);
    expect(count).toBe(1);
  });

  it('never ends a program the user sees (review WP-109: terminal window, editor on Linux)', async () => {
    const killed: number[] = [];
    const listed = () =>
      Promise.resolve({
        kind: 'ok' as const,
        processes: [
          child(201, 'claude', '2026-10-15T08:05:00.000Z'),
          child(206, 'kitty', '2026-10-15T09:00:00.000Z'),
        ],
      });
    const kill = (pid: number) => {
      killed.push(pid);
      return Promise.resolve();
    };
    const since = new Date('2026-10-15T08:00:00.000Z');
    await killChildProcessTrees({
      parentPid: 100,
      since,
      userPrograms: [{ pid: 206, startedAt: null }],
      list: listed,
      kill,
      logger: silent,
    });
    expect(killed).toEqual([201]);
    // The default comes from keepUserProgram: a started program counts until its exit.
    const exit: (() => void)[] = [];
    keepUserProgram({ pid: 206, once: (_event, listener) => exit.push(listener) });
    expect(userPrograms().map(({ pid }) => pid)).toContain(206);
    await killChildProcessTrees({ parentPid: 100, since, list: listed, kill, logger: silent });
    expect(killed).toEqual([201, 201]);
    for (const listener of exit) listener();
    expect(userPrograms().map(({ pid }) => pid)).not.toContain(206);
  });

  it('WP-167: spares a console window by PID and start time, not a later process with its PID', async () => {
    const openedAt = new Date('2026-10-15T09:00:00.000Z');
    const opened = await createConsoleLauncher({
      platform: 'win32',
      openWindow: () => Promise.resolve({ pid: 207, startedAt: openedAt }),
    }).open({ executablePath: 'C:\\demo\\claude.exe', args: [], cwd: 'C:\\demo', env: {}, explicitEnv: {} });
    expect(opened.kind).toBe('opened');
    const killed: number[] = [];
    const sweep = (startedAt: string) =>
      killChildProcessTrees({
        parentPid: 100,
        since: new Date('2026-10-15T08:00:00.000Z'),
        list: () => Promise.resolve({ kind: 'ok', processes: [child(207, 'claude.exe', startedAt)] }),
        kill: (pid) => {
          killed.push(pid);
          return Promise.resolve();
        },
        logger: silent,
      });
    await sweep('2026-10-15T09:00:00.000Z');
    expect(killed).toEqual([]);
    await sweep('2026-10-15T09:30:00.000Z');
    expect(killed).toEqual([207]);
  });

  it('ends nothing when the children cannot be listed (R2-02: unknown is not "none")', async () => {
    const kill = vi.fn(() => Promise.resolve());
    const count = await killChildProcessTrees({
      parentPid: 100,
      list: () => Promise.resolve({ kind: 'unknown', reason: 'failed', detail: 'process snapshot failed' }),
      kill,
      logger: silent,
    });
    expect(count).toBe(0);
    expect(kill).not.toHaveBeenCalled();
  });
});
