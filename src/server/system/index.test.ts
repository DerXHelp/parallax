import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { settingsSchema, type Settings } from '@shared/model';
import { SAMPLE_IDS } from '@shared/samples';
import { makeTempHome } from '../http/testServer';
import type { RunFileFn, RunFileOptions } from '../lib/process';
import { decodeShellLink, encodeShellLink, type ShellLinkFields } from '../lib/shellLink';
import {
  autostartLinkPath,
  fakeIdList,
  memoryShortcutFs,
  startMenuLinkPath,
  type ShortcutFs,
  type StartCommand,
} from './autostart';
import {
  AUTOSTART_WARNING_ID,
  PROTOCOL_WARNING_ID,
  UNSUPPORTED_PLATFORM,
  createSystemIntegration,
} from './index';
import { memoryMemo } from './memo';
import { PROTOCOL_COMMAND_KEY, PROTOCOL_KEY } from './protocol';
import {
  HOME_MISSING,
  URL_HANDLER_FILE,
  URL_HANDLER_MIME,
  desktopExecValue,
  memoryDesktopFs,
  parseDesktopExec,
} from './xdg';

/** The Windows suites work on a real temp APPDATA with Windows paths (shortcut existence checks). */
const onWindows = process.platform === 'win32';

const REPO = 'D:\\dev\\parallax';
const NODE = 'C:\\Program Files\\nodejs\\node.exe';

const settings = (autostart: boolean, openOnClick: boolean): Settings =>
  settingsSchema.parse({
    autostart: { enabled: autostart, openWindow: true },
    notifications: { openOnClick },
  });

interface Call {
  tool: 'lnk' | 'reg';
  /** `lnk`: `[create|remove, path]`; `reg`: the reg.exe arguments. */
  args: readonly string[];
  env: Record<string, string>;
  /** `lnk create`: the written shortcut. */
  link?: ShellLinkFields;
}

/** A shortcut file with `args` on node.exe (another program's, an older Parallax's). */
function shortcutBytes(args: string): Buffer {
  return encodeShellLink({
    idList: fakeIdList(NODE),
    description: '',
    workingDirectory: '',
    arguments: args,
    iconPath: null,
    showCommand: 1,
  });
}

/**
 * A simulated machine: the shortcuts in memory (written and removed through `shortcutFs`, recorded
 * as `lnk` calls), reg.exe works on an in-memory
 * HKCU (`<key>|<value name>`; a key exists while it or a subkey has a value, and like reg.exe a
 * `/ve` query of an existing key without a default value answers "(value not set)").
 * `failShortcut`/`failReg` make the tools fail, `failQuery` the reg.exe queries; `inFlight`
 * checks that nothing overlaps. `setLink`/`linkArgs` (WP-86) place and read a shortcut's arguments.
 */
function machine(
  p: {
    failShortcut?: boolean;
    failReg?: boolean;
    failQuery?: 'timeout' | 'spawn' | 'exit';
    hkcu?: Record<string, string>;
  } = {},
) {
  const calls: Call[] = [];
  const hkcu = new Map(Object.entries(p.hkcu ?? {}));
  const lnk = memoryShortcutFs();
  let inFlight = 0;
  let maxInFlight = 0;
  const busy = async (): Promise<void> => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight -= 1;
  };
  const denied = () => Object.assign(new Error('EACCES'), { code: 'EACCES' });
  const shortcutFs: ShortcutFs & { files: Map<string, Buffer> } = {
    ...lnk,
    write: async (file, data) => {
      await busy();
      const link = decodeShellLink(data);
      calls.push({ tool: 'lnk', args: ['create', file], env: {}, ...(link === null ? {} : { link }) });
      if (p.failShortcut === true) throw denied();
      await lnk.write(file, data);
    },
    remove: async (file) => {
      await busy();
      calls.push({ tool: 'lnk', args: ['remove', file], env: {} });
      if (p.failShortcut === true) throw denied();
      await lnk.remove(file);
    },
  };
  const setLink = (file: string, args: string): void => {
    lnk.files.set(file, shortcutBytes(args));
  };
  const linkArgs = (file: string): string | undefined => {
    const data = lnk.files.get(file);
    return data === undefined ? undefined : decodeShellLink(data)?.arguments;
  };
  const run: RunFileFn = async (_file, args, options: RunFileOptions) => {
    await busy();
    const env = options.env ?? {};
    const ok = (stdout: string) => ({ exitCode: 0, signal: null, stdout, stderr: '', timedOut: false });
    const fail = (stderr: string) => ({ exitCode: 1, signal: null, stdout: '', stderr, timedOut: false });
    calls.push({ tool: 'reg', args, env });
    const [verb, key] = args;
    if (verb === 'query') {
      if (p.failQuery === 'timeout') {
        return { exitCode: null, signal: 'SIGKILL', stdout: '', stderr: '', timedOut: true };
      }
      if (p.failQuery === 'spawn') throw new Error('spawn EPERM');
      if (p.failQuery === 'exit') return { ...fail('ERROR: out of memory'), exitCode: 5 };
      const value = hkcu.get(`${key ?? ''}|`);
      if (value !== undefined) return ok(`\r\n${key ?? ''}\r\n    (Default)    REG_SZ    ${value}\r\n`);
      const prefix = (key ?? '').toLowerCase();
      const exists = [...hkcu.keys()].some(
        (k) => k.toLowerCase().startsWith(`${prefix}\\`) || k.toLowerCase().startsWith(`${prefix}|`),
      );
      return exists
        ? ok(`\r\n${key ?? ''}\r\n    (Default)    REG_SZ    (value not set)\r\n`)
        : fail('ERROR: not found');
    }
    if (p.failReg === true) return fail('ERROR: Access is denied.');
    if (verb === 'add') {
      const name = args[2] === '/ve' ? '' : (args[3] ?? '');
      const data = args[args.indexOf('/d') + 1] ?? '';
      hkcu.set(`${key ?? ''}|${name}`, data);
    }
    if (verb === 'delete') {
      for (const k of [...hkcu.keys()])
        if (k.toLowerCase().startsWith((key ?? '').toLowerCase())) hkcu.delete(k);
    }
    return ok('The operation completed successfully.');
  };
  return {
    run,
    shortcutFs,
    setLink,
    linkArgs,
    calls,
    hkcu,
    maxInFlight: () => maxInFlight,
  };
}

async function world(p: Parameters<typeof machine>[0] & { home?: 'default' | 'other' } = {}) {
  const appData = await makeTempHome('sys-appdata-');
  const localAppData = await makeTempHome('sys-local-');
  const env = { APPDATA: appData, LOCALAPPDATA: localAppData, SystemRoot: 'C:\\Windows' };
  const home = p.home === 'other' ? 'D:\\px-live' : path.join(localAppData, 'Parallax');
  const m = machine(p);
  const command = (extra: readonly string[], homeArg: string | null): Promise<StartCommand> =>
    Promise.resolve({
      node: NODE,
      args: [
        `${REPO}\\src\\server\\launcher\\main.ts`,
        ...(homeArg === null ? [] : [`--home=${homeArg}`]),
        ...extra,
      ],
      cwd: REPO,
    });
  const link = autostartLinkPath(env);
  if (link === null) throw new Error('no link');
  return { m, env, link, home, command, now: () => new Date('2026-10-16T08:00:00.000Z') };
}

describe.runIf(onWindows)('createSystemIntegration (ADR-109, ADR-110)', () => {
  it('available: false → nothing happens, no launch URI, no warnings', async () => {
    const w = await world();
    const integration = createSystemIntegration({
      available: false,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
    });
    await integration.apply(settings(true, true));
    expect(w.m.calls).toEqual([]);
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
    expect(integration.schedulesLaunchUri({ hostId: 'local', scheduleId: null })).toBeNull();
    expect(integration.warnings()).toEqual([]);
    expect(integration.available).toBe(false);
  });

  it('on: creates the shortcut and registers the handler; the toast gets the launch URI', async () => {
    const w = await world();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    let changes = 0;
    integration.onChange(() => (changes += 1));
    await integration.apply(settings(true, true));
    const shortcut = w.m.calls.find((c) => c.tool === 'lnk');
    expect(shortcut?.args).toEqual(['create', w.link]);
    expect(shortcut?.link).toMatchObject({
      idList: fakeIdList(NODE),
      arguments: `${REPO}\\src\\server\\launcher\\main.ts --autostart`,
      workingDirectory: REPO,
      showCommand: 7,
    });
    // Default data directory: no --home in the commands.
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toBe(
      `"${NODE}" ${REPO}\\src\\server\\launcher\\main.ts --open "%1"`,
    );
    expect(w.m.hkcu.get(`${PROTOCOL_KEY}|`)).toBe('URL:Parallax');
    expect(w.m.hkcu.get(`${PROTOCOL_KEY}|URL Protocol`)).toBe('');
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBe(`parallax://session/${SAMPLE_IDS.entry}`);
    // WP-161: the handler serves the whole scheme – plan links go through the same command.
    expect(integration.schedulesLaunchUri({ hostId: 'local', scheduleId: SAMPLE_IDS.schedule })).toBe(
      `parallax://schedules/${SAMPLE_IDS.schedule}`,
    );
    expect(integration.schedulesLaunchUri({ hostId: 'computer-b', scheduleId: null })).toBe(
      'parallax://schedules/computer-b',
    );
    expect(integration.warnings()).toEqual([]);
    expect(changes).toBe(1);
    // The same settings again: nothing to do (no shortcut write per unrelated setting).
    const before = w.m.calls.length;
    await integration.apply(settings(true, true));
    expect(w.m.calls).toHaveLength(before);
    expect(changes).toBe(1);
  });

  it('another data directory (--system-integration=on): the commands carry --home', async () => {
    const w = await world({ home: 'other' });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(true, true));
    expect(w.m.calls.find((c) => c.tool === 'lnk')?.link?.arguments).toBe(
      `${REPO}\\src\\server\\launcher\\main.ts --home=D:\\px-live --autostart`,
    );
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toContain('--home=D:\\px-live --open "%1"');
  });

  it('off: removes an existing shortcut and the own handler; the launch URI is gone', async () => {
    const w = await world();
    w.m.setLink(w.link, `${REPO}\\src\\server\\launcher\\main.ts --autostart`);
    const own = `"${NODE}" ${REPO}\\src\\server\\launcher\\main.ts --open "%1"`;
    w.m.hkcu.set(`${PROTOCOL_COMMAND_KEY}|`, own);
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(false, false));
    expect(w.m.calls.find((c) => c.tool === 'lnk')?.args).toEqual(['remove', w.link]);
    expect(w.m.linkArgs(w.link)).toBeUndefined();
    expect(w.m.calls.filter((c) => c.tool === 'reg').map((c) => c.args[0])).toEqual(['query', 'delete']);
    expect(w.m.hkcu.size).toBe(0);
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
    expect(integration.schedulesLaunchUri({ hostId: 'local', scheduleId: null })).toBeNull();
  });

  it('off with nothing installed: no shortcut write at all (only the registry query)', async () => {
    const w = await world();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(false, false));
    expect(w.m.calls.map((c) => `${c.tool} ${c.args[0] ?? ''}`)).toEqual(['reg query']);
  });

  it('failures become host warnings (ids system:autostart / system:protocol), never a throw', async () => {
    const w = await world({ failShortcut: true, failReg: true });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
      now: w.now,
    });
    let changes = 0;
    integration.onChange(() => (changes += 1));
    await integration.apply(settings(true, true));
    expect(integration.warnings()).toEqual([
      {
        id: AUTOSTART_WARNING_ID,
        error: { code: 'AUTOSTART_FAILED', params: { reason: `write ${w.link}: EACCES` } },
        at: '2026-10-16T08:00:00.000Z',
      },
      {
        id: PROTOCOL_WARNING_ID,
        error: {
          code: 'PROTOCOL_HANDLER_FAILED',
          params: { reason: 'reg.exe exit 1: ERROR: Access is denied.' },
        },
        at: '2026-10-16T08:00:00.000Z',
      },
    ]);
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
    expect(changes).toBe(1);
    // A failed state is tried again on the next apply; the same failure is no new change.
    await integration.apply(settings(true, true));
    expect(changes).toBe(1);
    // Switched off: the warnings go away.
    await integration.apply(settings(false, false));
    expect(integration.warnings()).toEqual([]);
    expect(changes).toBe(2);
  });

  it('a foreign parallax handler is never overwritten (PROTOCOL_HANDLER_FAILED foreign)', async () => {
    const foreign = '"C:\\Program Files\\Other\\other.exe" "%1"';
    const w = await world({ hkcu: { [`${PROTOCOL_COMMAND_KEY}|`]: foreign } });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(false, true));
    expect(integration.warnings().map((x) => x.error)).toEqual([
      { code: 'PROTOCOL_HANDLER_FAILED', params: { reason: 'foreign' } },
    ]);
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toBe(foreign);
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
  });

  it.each(['timeout', 'spawn', 'exit'] as const)(
    'CR2-01: a failed registry query (%s) is no free key – nothing is written, a warning instead',
    async (failQuery) => {
      const w = await world({ failQuery });
      const integration = createSystemIntegration({
        available: true,
        repoRoot: REPO,
        home: w.home,
        run: w.m.run,
        shortcutFs: w.m.shortcutFs,
        env: w.env,
        platform: 'win32',
        command: w.command,
      });
      await integration.apply(settings(false, true));
      expect(w.m.calls.filter((c) => c.tool === 'reg').map((c) => c.args[0])).not.toContain('add');
      expect(integration.warnings().map((x) => x.error.code)).toEqual(['PROTOCOL_HANDLER_FAILED']);
      expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
    },
  );

  it('CR2-01: an existing parallax key without a recognizable own command is foreign (never overwritten)', async () => {
    // E.g. a handler of another program with only the scheme key, or a verb other than shell\open.
    const hkcu = {
      [`${PROTOCOL_KEY}|`]: 'URL:Other App',
      [`${PROTOCOL_KEY}|URL Protocol`]: '',
      [`${PROTOCOL_KEY}\\shell\\view\\command|`]: '"C:\\Other\\app.exe" "%1"',
    };
    const w = await world({ hkcu });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(false, true));
    expect(integration.warnings().map((x) => x.error)).toEqual([
      { code: 'PROTOCOL_HANDLER_FAILED', params: { reason: 'foreign' } },
    ]);
    expect(Object.fromEntries(w.m.hkcu)).toEqual(hkcu);
    // Switching it off leaves the foreign key alone as well.
    await integration.apply(settings(false, false));
    expect(Object.fromEntries(w.m.hkcu)).toEqual(hkcu);
    expect(w.m.calls.filter((c) => c.tool === 'reg').map((c) => c.args[0])).not.toContain('delete');
  });

  it('CR2-03: a foreign Parallax.lnk is never replaced (AUTOSTART_FAILED foreign); off leaves it alone', async () => {
    const w = await world();
    // R4-11: e.g. a `Parallax.lnk` the user made on `parallax.cmd` in Phase 1.
    const users = 'D:\\dev\\repo\\parallax.cmd --autostart';
    w.m.setLink(w.link, users);
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(true, false));
    expect(integration.warnings().map((x) => x.error)).toEqual([
      { code: 'AUTOSTART_FAILED', params: { reason: 'foreign' } },
    ]);
    // Off: the removal keeps the foreign shortcut too (R4-11) – no warning any more.
    await integration.apply(settings(false, false));
    expect(integration.warnings()).toEqual([]);
    expect(w.m.linkArgs(w.link)).toBe(users);
    expect(w.m.calls.filter((c) => c.tool === 'lnk')).toEqual([]);
  });

  it('applies run one after another, never in parallel', async () => {
    const w = await world();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await Promise.all([
      integration.apply(settings(true, true)),
      integration.apply(settings(false, false)),
      integration.apply(settings(true, false)),
    ]);
    expect(w.m.maxInFlight()).toBe(1);
    // The last apply wins.
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
    expect(w.m.hkcu.has(`${PROTOCOL_COMMAND_KEY}|`)).toBe(false);
  });

  it('missing APPDATA is a warning, not an error', async () => {
    const w = await world();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: { SystemRoot: 'C:\\Windows' },
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(true, false));
    expect(integration.warnings().map((x) => x.error.params.reason)).toEqual(['APPDATA is not set']);
  });

  it('onChange can be unsubscribed; a throwing listener does not break apply', async () => {
    const w = await world({ failReg: true });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    let calls = 0;
    const off = integration.onChange(() => (calls += 1));
    integration.onChange(() => {
      throw new Error('listener');
    });
    off();
    await expect(integration.apply(settings(false, true))).resolves.toBeUndefined();
    expect(calls).toBe(0);
  });
});

const ROOT = 'C:\\Users\\u\\AppData\\Local\\Programs\\Parallax';
const logLine = z.object({
  level: z.number(),
  msg: z.string(),
  entry: z.string().optional(),
  reason: z.string().optional(),
});

function captureLog() {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(chunk.toString('utf8'));
      done();
    },
  });
  return {
    logger: pino({ level: 'info' }, sink),
    entries: () => lines.map((line) => logLine.parse(JSON.parse(line))),
  };
}

describe.runIf(onWindows)('createSystemIntegration: installation and clone (WP-86)', () => {
  const INSTALLED_AUTOSTART = `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs --autostart`;
  const INSTALLED_PROTOCOL = `"${NODE}" --use-system-ca --use-env-proxy ${ROOT}\\start.mjs --open "%1"`;
  const LEFT_ALONE = 'entry belongs to an installation - left alone';

  it('clone: the entries of an installation stay – no warning, an info log, no launch URI', async () => {
    const w = await world({ hkcu: { [`${PROTOCOL_COMMAND_KEY}|`]: INSTALLED_PROTOCOL } });
    w.m.setLink(w.link, INSTALLED_AUTOSTART);
    const log = captureLog();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
      logger: log.logger,
    });
    let changes = 0;
    integration.onChange(() => (changes += 1));
    await integration.apply(settings(true, true));
    expect(integration.warnings()).toEqual([]);
    expect(changes).toBe(0);
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
    expect(w.m.linkArgs(w.link)).toBe(INSTALLED_AUTOSTART);
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toBe(INSTALLED_PROTOCOL);
    expect(w.m.calls.filter((c) => c.tool === 'lnk')).toEqual([]);
    // Off leaves them alone as well.
    await integration.apply(settings(false, false));
    expect(integration.warnings()).toEqual([]);
    expect(w.m.linkArgs(w.link)).toBe(INSTALLED_AUTOSTART);
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toBe(INSTALLED_PROTOCOL);
    expect(w.m.calls.filter((c) => c.tool === 'reg').map((c) => c.args[0])).toEqual(['query', 'query']);
    expect(
      log
        .entries()
        .filter((e) => e.msg === LEFT_ALONE)
        .map((e) => [e.level, e.entry]),
    ).toEqual([
      [30, 'autostart'],
      [30, 'protocol'],
      [30, 'autostart'],
      [30, 'protocol'],
    ]);
    expect(log.entries().filter((e) => e.level >= 40)).toEqual([]);
    // A clone keeps no start menu shortcut.
    const startMenu = startMenuLinkPath(w.env);
    expect(w.m.calls.some((c) => c.args[1] === startMenu)).toBe(false);
  });

  it('installation: <root>\\start.mjs, old clone entries bent over, the start menu ensured once per start', async () => {
    const clone = `"${NODE}" ${REPO}\\src\\server\\launcher\\main.ts --open "%1"`;
    const w = await world({ hkcu: { [`${PROTOCOL_COMMAND_KEY}|`]: clone } });
    w.m.setLink(w.link, `${REPO}\\src\\server\\launcher\\main.ts --autostart`);
    const node = await realpath(process.execPath);
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      installRoot: ROOT,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
    });
    await integration.apply(settings(true, true));
    expect(integration.warnings()).toEqual([]);
    expect(w.m.linkArgs(w.link)).toBe(INSTALLED_AUTOSTART);
    // The old clone shortcut (launcher\\main.ts) is own for an installation and bent over.
    const autostart = w.m.calls.find((c) => c.args[1] === w.link);
    expect(autostart?.link).toMatchObject({ idList: fakeIdList(node), workingDirectory: ROOT, iconLocation: '' });
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toBe(
      `"${node}" --use-system-ca --use-env-proxy ${ROOT}\\start.mjs --open "%1"`,
    );
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBe(`parallax://session/${SAMPLE_IDS.entry}`);
    const startMenu = startMenuLinkPath(w.env);
    const menuCalls = () => w.m.calls.filter((c) => c.args[1] === startMenu);
    expect(menuCalls().map((c) => [c.args[0], c.link])).toEqual([
      [
        'create',
        expect.objectContaining({
          idList: fakeIdList(node),
          arguments: `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs`,
          workingDirectory: ROOT,
          iconLocation: `${ROOT}\\parallax.ico`,
          showCommand: 7,
        }),
      ],
    ]);
    // Once per server start, independent of the settings; off removes the own entries.
    await integration.apply(settings(false, false));
    expect(menuCalls()).toHaveLength(1);
    expect(w.m.linkArgs(w.link)).toBeUndefined();
    expect(w.m.hkcu.size).toBe(0);
    expect(integration.warnings()).toEqual([]);
  });

  it('ADR-229: a new start with the same memo writes no shortcut and runs no reg.exe; a new node.exe does', async () => {
    const w = await world();
    const memo = memoryMemo();
    const start = (command = w.command) =>
      createSystemIntegration({
        available: true,
        repoRoot: REPO,
        home: w.home,
        run: w.m.run,
        shortcutFs: w.m.shortcutFs,
        env: w.env,
        platform: 'win32',
        command,
        memo,
      });
    await start().apply(settings(true, true));
    const first = w.m.calls.length;
    expect(first).toBeGreaterThan(0);
    expect(memo.data().registered).toBe(true);

    const again = start();
    await again.apply(settings(true, true));
    expect(w.m.calls).toHaveLength(first);
    expect(again.toastLaunchUri(SAMPLE_IDS.entry)).toBe(`parallax://session/${SAMPLE_IDS.entry}`);
    expect(again.warnings()).toEqual([]);

    // Another node.exe (e.g. after a Node update): both entries are written again – once.
    const moved = (extra: readonly string[], homeArg: string | null): Promise<StartCommand> =>
      w.command(extra, homeArg).then((cmd) => ({ ...cmd, node: 'C:\\nodejs-26\\node.exe' }));
    await start(moved).apply(settings(true, true));
    const second = w.m.calls.length;
    expect(second).toBeGreaterThan(first);
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toContain('C:\\nodejs-26\\node.exe');
    await start(moved).apply(settings(true, true));
    expect(w.m.calls).toHaveLength(second);

    // Switched off: removed once, the next start with the same settings does nothing.
    await start(moved).apply(settings(false, false));
    const off = w.m.calls.length;
    expect(w.m.hkcu.size).toBe(0);
    const later = start(moved);
    await later.apply(settings(false, false));
    expect(w.m.calls).toHaveLength(off);
    expect(later.toastLaunchUri(SAMPLE_IDS.entry)).toBeNull();
  });

  it('ADR-229: the start menu shortcut of an installation is not rewritten while command and file stay', async () => {
    const w = await world();
    const memo = memoryMemo();
    const startMenu = startMenuLinkPath(w.env);
    const menuCalls = () => w.m.calls.filter((c) => c.args[1] === startMenu);
    const start = () =>
      createSystemIntegration({
        available: true,
        repoRoot: REPO,
        installRoot: ROOT,
        home: w.home,
        run: w.m.run,
        shortcutFs: w.m.shortcutFs,
        env: w.env,
        platform: 'win32',
        memo,
      });
    await start().apply(settings(false, false));
    expect(menuCalls()).toHaveLength(1);
    await start().apply(settings(false, false));
    expect(menuCalls()).toHaveLength(1);
    // The shortcut changed on disk (another program, by hand) → ensured again.
    if (startMenu === null) throw new Error('no start menu path');
    w.m.setLink(startMenu, `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs --changed-by-hand`);
    await start().apply(settings(false, false));
    expect(menuCalls()).toHaveLength(2);
  });

  it('installation on another data directory: autostart and protocol carry --home, the start menu never', async () => {
    const w = await world({ home: 'other' });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      installRoot: ROOT,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
    });
    await integration.apply(settings(true, true));
    expect(w.m.linkArgs(w.link)).toBe(
      `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs --home=D:\\px-live --system-integration=on --autostart`,
    );
    expect(w.m.hkcu.get(`${PROTOCOL_COMMAND_KEY}|`)).toContain(
      `${ROOT}\\start.mjs --home=D:\\px-live --system-integration=on --open "%1"`,
    );
    expect(w.m.linkArgs(startMenuLinkPath(w.env) ?? '')).toBe(
      `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs`,
    );
  });

  it("installation: another installation's shortcut is foreign (AUTOSTART_FAILED foreign, never replaced)", async () => {
    const other = '--use-system-ca --use-env-proxy D:\\Tools\\Parallax\\start.mjs --autostart';
    const w = await world();
    w.m.setLink(w.link, other);
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      installRoot: ROOT,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
    });
    await integration.apply(settings(true, false));
    expect(integration.warnings().map((x) => x.error)).toEqual([
      { code: 'AUTOSTART_FAILED', params: { reason: 'foreign' } },
    ]);
    expect(w.m.linkArgs(w.link)).toBe(other);
  });

  it('installation: a failing start menu shortcut is only logged – no host warning, no onChange, no retry', async () => {
    const w = await world({ failShortcut: true });
    const log = captureLog();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: REPO,
      installRoot: ROOT,
      home: w.home,
      run: w.m.run,
      shortcutFs: w.m.shortcutFs,
      env: w.env,
      platform: 'win32',
      command: w.command,
      logger: log.logger,
    });
    let changes = 0;
    integration.onChange(() => (changes += 1));
    await integration.apply(settings(false, false));
    expect(integration.warnings()).toEqual([]);
    expect(changes).toBe(0);
    expect(
      log
        .entries()
        .filter((e) => e.msg === 'start menu shortcut failed')
        .map((e) => [e.level, e.reason]),
    ).toEqual([[40, `write ${startMenuLinkPath(w.env) ?? ''}: EACCES`]]);
    await integration.apply(settings(false, true));
    expect(w.m.calls.filter((c) => c.tool === 'lnk')).toHaveLength(1);
  });

  it('available: false or another platform → no start menu shortcut either', async () => {
    const w = await world();
    for (const [available, platform] of [
      [false, 'win32'],
      [true, 'darwin'],
    ] as const) {
      const integration = createSystemIntegration({
        available,
        repoRoot: REPO,
        installRoot: ROOT,
        home: w.home,
        run: w.m.run,
        shortcutFs: w.m.shortcutFs,
        env: w.env,
        platform,
        command: w.command,
      });
      await integration.apply(settings(false, false));
    }
    expect(w.m.calls.filter((c) => c.tool === 'lnk')).toEqual([]);
  });
});

describe('createSystemIntegration on other platforms', () => {
  it('a platform without integration: switched-on entries are warnings, never a spawn', async () => {
    const m = machine();
    const integration = createSystemIntegration({
      available: true,
      repoRoot: '/Users/demo/parallax',
      home: '/Users/demo/px',
      run: m.run,
      env: { HOME: '/Users/demo' },
      platform: 'darwin',
      command: () => Promise.reject(new Error('never asked')),
    });
    await integration.apply(settings(true, true));
    expect(integration.warnings().map((x) => x.error.params.reason)).toEqual([
      UNSUPPORTED_PLATFORM,
      UNSUPPORTED_PLATFORM,
    ]);
    expect(m.calls).toEqual([]);
    await integration.apply(settings(false, false));
    expect(integration.warnings()).toEqual([]);
    expect(m.calls).toEqual([]);
  });
});

// =====================================================================================
// Linux (WP-106): .desktop entries and xdg-mime
// =====================================================================================

describe('createSystemIntegration on Linux (WP-106)', () => {
  const HOME = '/home/demo';
  const LINUX_REPO = '/home/demo/dev/parallax';
  const LINUX_NODE = '/usr/bin/node';
  const AUTOSTART = `${HOME}/.config/autostart/parallax.desktop`;
  const HANDLER = `${HOME}/.local/share/applications/${URL_HANDLER_FILE}`;
  const PROGRAM = `${HOME}/.local/share/applications/parallax.desktop`;
  const INSTALL = '/home/demo/.local/share/parallax-app';

  /** xdg-mime on a memory `mimeapps.list`; `fail` makes it exit 1. */
  function desktop(p: { handler?: string; fail?: boolean } = {}) {
    const mime: { handler: string | null } = { handler: p.handler ?? null };
    const calls: { file: string; args: readonly string[] }[] = [];
    const run: RunFileFn = (file, args) => {
      calls.push({ file, args });
      const done = (stdout: string, exitCode = 0) =>
        Promise.resolve({ exitCode, signal: null, stdout, stderr: '', timedOut: false });
      if (path.posix.basename(file) !== 'xdg-mime') return done('', 127);
      if (p.fail === true) return done('', 1);
      if (args[0] === 'query') return done(mime.handler === null ? '' : `${mime.handler}\n`);
      if (args[0] === 'default') {
        mime.handler = args[1] ?? null;
        return done('');
      }
      return done('', 2);
    };
    return { run, calls, mime, fs: memoryDesktopFs() };
  }

  const command = (extra: readonly string[], homeArg: string | null): Promise<StartCommand> =>
    Promise.resolve({
      node: LINUX_NODE,
      args: [
        `${LINUX_REPO}/src/server/launcher/main.ts`,
        ...(homeArg === null ? [] : [`--home=${homeArg}`]),
        ...extra,
      ],
      cwd: LINUX_REPO,
    });

  function execOf(text: string | undefined): string[] | null {
    const exec = text === undefined ? null : desktopExecValue(text);
    return exec === null ? null : parseDesktopExec(exec);
  }

  function linux(d: ReturnType<typeof desktop>, extra: { installRoot?: string; home?: string } = {}) {
    return createSystemIntegration({
      available: true,
      repoRoot: LINUX_REPO,
      ...(extra.installRoot === undefined ? {} : { installRoot: extra.installRoot }),
      home: extra.home ?? `${HOME}/.local/share/parallax`,
      run: d.run,
      env: { HOME, DISPLAY: ':0' },
      platform: 'linux',
      command,
      desktopFs: d.fs,
      memo: memoryMemo(),
    });
  }

  it('on: autostart entry, handler entry and xdg-mime default; the toast gets the launch URI', async () => {
    const d = desktop();
    const integration = linux(d);
    await integration.apply(settings(true, true));
    expect(integration.warnings()).toEqual([]);
    expect(execOf(d.fs.files.get(AUTOSTART))).toEqual([
      LINUX_NODE,
      `${LINUX_REPO}/src/server/launcher/main.ts`,
      '--autostart',
    ]);
    expect(d.fs.files.get(AUTOSTART)).toContain('StartupWMClass=parallax');
    expect(d.fs.files.get(AUTOSTART)).toContain(`Path=${LINUX_REPO}`);
    const handler = d.fs.files.get(HANDLER) ?? '';
    expect(handler).toContain(`MimeType=${URL_HANDLER_MIME};`);
    expect(handler).toContain('NoDisplay=true');
    expect(desktopExecValue(handler)).toMatch(/ --open %u$/);
    expect(d.calls.map((c) => c.args.join(' '))).toEqual([
      `query default ${URL_HANDLER_MIME}`,
      `default ${URL_HANDLER_FILE} ${URL_HANDLER_MIME}`,
    ]);
    expect(d.mime.handler).toBe(URL_HANDLER_FILE);
    expect(integration.toastLaunchUri(SAMPLE_IDS.entry)).toBe(`parallax://session/${SAMPLE_IDS.entry}`);
    // WP-161: `x-scheme-handler/parallax` covers plan links too (xdg-open → launcher --open).
    expect(integration.schedulesLaunchUri({ hostId: 'computer-b', scheduleId: SAMPLE_IDS.schedule })).toBe(
      `parallax://schedules/computer-b/${SAMPLE_IDS.schedule}`,
    );
    // No program entry for a clone.
    expect(d.fs.files.has(PROGRAM)).toBe(false);
  });

  it('another data directory: the commands carry --home', async () => {
    const d = desktop();
    await linux(d, { home: '/srv/px-live' }).apply(settings(true, true));
    expect(execOf(d.fs.files.get(AUTOSTART))).toContain('--home=/srv/px-live');
    expect(execOf(d.fs.files.get(HANDLER))).toEqual([
      LINUX_NODE,
      `${LINUX_REPO}/src/server/launcher/main.ts`,
      '--home=/srv/px-live',
      '--open',
    ]);
  });

  it('off: removes the own entries; foreign entries and another default handler stay', async () => {
    const d = desktop();
    await linux(d).apply(settings(true, true));
    const off = linux(d);
    await off.apply(settings(false, false));
    expect(d.fs.files.has(AUTOSTART)).toBe(false);
    expect(d.fs.files.has(HANDLER)).toBe(false);
    expect(off.warnings()).toEqual([]);

    const foreign = desktop({ handler: 'other-app.desktop' });
    foreign.fs.files.set(AUTOSTART, '[Desktop Entry]\nType=Application\nExec=/usr/bin/other-app --tray\n');
    const integration = linux(foreign);
    await integration.apply(settings(true, true));
    expect(integration.warnings().map((x) => [x.id, x.error.params.reason])).toEqual([
      [AUTOSTART_WARNING_ID, 'foreign'],
      [PROTOCOL_WARNING_ID, 'foreign'],
    ]);
    expect(foreign.fs.files.get(AUTOSTART)).toContain('other-app');
    expect(foreign.fs.files.has(HANDLER)).toBe(false);
    expect(foreign.mime.handler).toBe('other-app.desktop');
    await linux(foreign).apply(settings(false, false));
    expect(foreign.fs.files.get(AUTOSTART)).toContain('other-app');
  });

  it('failures are warnings: no HOME, xdg-mime failing', async () => {
    const d = desktop({ fail: true });
    const integration = linux(d);
    await integration.apply(settings(false, true));
    expect(integration.warnings().map((x) => x.error.params.reason)).toEqual(['xdg-mime exit 1: ']);
    expect(d.fs.files.has(HANDLER)).toBe(false);

    const noHome = createSystemIntegration({
      available: true,
      repoRoot: LINUX_REPO,
      home: '/srv/px',
      run: d.run,
      env: {},
      platform: 'linux',
      command,
      desktopFs: d.fs,
      memo: memoryMemo(),
    });
    await noHome.apply(settings(true, true));
    expect(noHome.warnings().map((x) => x.error.params.reason)).toEqual([HOME_MISSING, HOME_MISSING]);
    expect(d.fs.files.size).toBe(0);
  });

  it('installation: <root>/start.mjs, the program entry with <root>/parallax.svg, a clone entry bent over', async () => {
    const d = desktop();
    // The clone's autostart entry of an earlier start.
    await linux(d).apply(settings(true, false));
    expect(execOf(d.fs.files.get(AUTOSTART))?.[1]).toBe(`${LINUX_REPO}/src/server/launcher/main.ts`);
    const installed = (extra: readonly string[]): Promise<StartCommand> =>
      Promise.resolve({ node: LINUX_NODE, args: [`${INSTALL}/start.mjs`, ...extra], cwd: INSTALL });
    const integration = createSystemIntegration({
      available: true,
      repoRoot: `${INSTALL}/app`,
      installRoot: INSTALL,
      home: `${HOME}/.local/share/parallax`,
      run: d.run,
      env: { HOME, DISPLAY: ':0' },
      platform: 'linux',
      command: installed,
      desktopFs: d.fs,
      memo: memoryMemo(),
    });
    await integration.apply(settings(true, false));
    expect(integration.warnings()).toEqual([]);
    expect(execOf(d.fs.files.get(AUTOSTART))).toEqual([LINUX_NODE, `${INSTALL}/start.mjs`, '--autostart']);
    const program = d.fs.files.get(PROGRAM) ?? '';
    expect(execOf(program)).toEqual([LINUX_NODE, `${INSTALL}/start.mjs`]);
    expect(program).toContain(`Icon=${INSTALL}/parallax.svg`);
    expect(program).toContain('Categories=Development;');

    // The clone afterwards leaves the installation's entry alone (deferred, no warning).
    const clone = linux(d);
    await clone.apply(settings(true, false));
    expect(clone.warnings()).toEqual([]);
    expect(execOf(d.fs.files.get(AUTOSTART))?.[1]).toBe(`${INSTALL}/start.mjs`);
  });
});
