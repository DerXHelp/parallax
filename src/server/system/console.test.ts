import { describe, expect, it } from 'vitest';
import type { ConsoleLaunchSpec } from '../claude/ports';
import type { ConsoleWindowSpec, OpenedConsoleWindow } from '../lib/consoleWindow';
import { createConsoleLauncher } from './console';
import type { ConsoleWindowFn } from './run';

const STARTED = new Date('2026-10-16T08:00:00.123Z');

function fakeWindow(result: OpenedConsoleWindow | Error = { pid: 4242, startedAt: STARTED }): {
  openWindow: ConsoleWindowFn;
  calls: ConsoleWindowSpec[];
} {
  const calls: ConsoleWindowSpec[] = [];
  const openWindow: ConsoleWindowFn = (spec) => {
    calls.push(spec);
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  };
  return { openWindow, calls };
}


const SPEC: ConsoleLaunchSpec = {
  executablePath: 'C:\\Users\\u\\.local\\bin\\claude.exe',
  args: [
    '--resume',
    '9b779de6-0000-4000-8000-000000000001',
    '--model',
    'claude opus',
    '--settings',
    '{"a":"b c"}',
  ],
  env: {
    SystemRoot: 'C:\\Windows',
    PATH: 'C:\\Windows',
    PARALLAX: '1',
    PARALLAX_ENTRY_ID: 'en_0123456789abcdef0123456789abcdef',
    PSModulePath: 'C:\\Users\\u\\Documents\\PowerShell\\Modules',
  },
  explicitEnv: {},
  cwd: 'D:\\work\\Projekt Ärger',
};

describe('createConsoleLauncher().open (ADR-104, ADR-326)', () => {
  it('opens the window with exactly the spec: program, arguments, folder and environment unchanged', async () => {
    const { openWindow, calls } = fakeWindow();
    const result = await createConsoleLauncher({ openWindow, platform: 'win32' }).open(SPEC);
    expect(result).toEqual({ kind: 'opened', process: { pid: 4242, startedAt: STARTED } });
    expect(calls).toEqual([
      { executablePath: SPEC.executablePath, args: SPEC.args, cwd: SPEC.cwd, env: SPEC.env },
    ]);
    // No PowerShell in between: its own variables stay exactly as the spec has them (no R4-04 carriers).
    expect(calls[0]?.env).toBe(SPEC.env);
  });

  it('an unknown start time stays null', async () => {
    const { openWindow } = fakeWindow({ pid: 17, startedAt: null });
    expect(await createConsoleLauncher({ openWindow, platform: 'win32' }).open(SPEC)).toEqual({
      kind: 'opened',
      process: { pid: 17, startedAt: null },
    });
  });

  it('a refused start → failed with the reason, never thrown', async () => {
    const { openWindow } = fakeWindow(new Error('CreateProcessW failed (5)'));
    const result = await createConsoleLauncher({ openWindow, platform: 'win32' }).open(SPEC);
    expect(result).toEqual({
      kind: 'failed',
      reason: 'console window could not be opened: CreateProcessW failed (5)',
    });
  });

  it.each<[string, Partial<ConsoleLaunchSpec>, NodeJS.Platform, RegExp]>([
    ['not Windows', {}, 'linux', /not Windows/],
    ['a bare name', { executablePath: 'claude' }, 'win32', /only \.exe files/],
    ['a .cmd shim', { executablePath: 'C:\\npm\\claude.cmd' }, 'win32', /only \.exe files/],
    ['a UNC exe', { executablePath: '\\\\server\\share\\claude.exe' }, 'win32', /absolute \.exe/],
    ['a UNC cwd', { cwd: '\\\\server\\share' }, 'win32', /working directory rejected \(unc\)/],
  ])('refuses %s without starting anything', async (_name, patch, platform, reason) => {
    const { openWindow, calls } = fakeWindow();
    const result = await createConsoleLauncher({ openWindow, platform }).open({ ...SPEC, ...patch });
    if (result.kind !== 'failed') throw new Error('expected failed');
    expect(result.reason).toMatch(reason);
    expect(calls).toEqual([]);
  });
});

describe('createConsoleLauncher().state (ADR-104, ADR-051)', () => {
  const started = new Date('2026-10-16T08:00:00.000Z');
  const state = (
    opts: Parameters<typeof createConsoleLauncher>[0],
    startedAt: Date | null = started,
    pid: number | null = 4242,
  ) => createConsoleLauncher({ platform: 'win32', openWindow: fakeWindow().openWindow, ...opts }).state({ pid, startedAt });

  it('running, ended (gone or PID reused), unknown (no pid, failed query)', async () => {
    const alive = () => true;
    expect(await state({ isAlive: () => false })).toBe('ended');
    expect(
      await state({ isAlive: alive, startTime: () => Promise.resolve(new Date(started.getTime() + 4_000)) }),
    ).toBe('running');
    expect(
      await state({ isAlive: alive, startTime: () => Promise.resolve(new Date(started.getTime() + 60_000)) }),
    ).toBe('ended');
    expect(await state({ isAlive: alive, startTime: () => Promise.resolve(null) })).toBe('unknown');
    expect(await state({ isAlive: alive, startTime: () => Promise.reject(new Error('x')) })).toBe('unknown');
    expect(await state({ isAlive: alive }, null)).toBe('running');
    expect(await state({ isAlive: alive }, started, null)).toBe('unknown');
  });

  it('R4-05: the creation time once per process, then only the liveness check; again after CONSOLE_RECHECK_MS', async () => {
    let clock = 0;
    let alive = true;
    const queries: number[] = [];
    let actual = new Date(started.getTime() + 1_000);
    const launcher = createConsoleLauncher({
      platform: 'win32',
      openWindow: fakeWindow().openWindow,
      isAlive: () => alive,
      now: () => clock,
      startTime: (pid) => {
        queries.push(pid);
        return Promise.resolve(actual);
      },
    });
    const proc = { pid: 4242, startedAt: started };
    // Two checks at once share one query.
    expect(await Promise.all([launcher.state(proc), launcher.state(proc)])).toEqual(['running', 'running']);
    for (let i = 0; i < 11; i += 1) {
      clock += 5_000;
      expect(await launcher.state(proc)).toBe('running');
    }
    expect(queries).toEqual([4242]);
    clock += 5_000;
    // 60 s after the first confirmation: verified again (PID reuse).
    actual = new Date(started.getTime() + 600_000);
    expect(await launcher.state(proc)).toBe('ended');
    expect(queries).toEqual([4242, 4242]);
    // A dead PID is `ended` at once, without any query.
    alive = false;
    expect(await launcher.state({ pid: 4243, startedAt: started })).toBe('ended');
    expect(queries).toHaveLength(2);
    // A failed query is not remembered.
    alive = true;
    const failing = createConsoleLauncher({
      platform: 'win32',
      openWindow: fakeWindow().openWindow,
      isAlive: () => true,
      now: () => clock,
      startTime: (pid) => {
        queries.push(pid);
        return Promise.resolve(null);
      },
    });
    expect(await failing.state(proc)).toBe('unknown');
    expect(await failing.state(proc)).toBe('unknown');
    expect(queries).toHaveLength(4);
  });

  it('by default reads the process start time natively – never through the window opener (ADR-229)', async () => {
    const { openWindow, calls } = fakeWindow();
    const launcher = createConsoleLauncher({ openWindow, platform: 'win32', isAlive: () => true });
    const self = new Date(Date.now() - process.uptime() * 1000);
    // Natively: Windows x64 (node:ffi) and Linux (/proc, lib/procfs.ts).
    const native = (process.platform === 'win32' && process.arch === 'x64') || process.platform === 'linux';
    expect(await launcher.state({ pid: process.pid, startedAt: self })).toBe(native ? 'running' : 'unknown');
    expect(calls).toEqual([]);
  });
});
