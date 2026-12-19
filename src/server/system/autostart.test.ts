import { stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeTempHome } from '../http/testServer';
import { windowsCommandLine } from '../lib/cmdline';
import { decodeShellLink, encodeShellLink, isIdList, type ShellLinkFields } from '../lib/shellLink';
import {
  FOREIGN_SHORTCUT,
  LAUNCHER_MARKER,
  autostartLinkExists,
  autostartLinkPath,
  createAutostartShortcut,
  createStartMenuShortcut,
  fakeIdList,
  installedLauncherCommand,
  launcherCommand,
  memoryShortcutFs,
  nodeShortcutFs,
  removeAutostartShortcut,
  removeStartMenuShortcut,
  startMenuLinkPath,
  type ShortcutFs,
  type StartCommand,
} from './autostart';
import {
  INSTALL_MARKER,
  entryMarkers,
  entryOwner,
  installIconPath,
  installationOnlyMarkers,
  type EntryOwner,
} from './markers';
import { TEST_RUN_REFUSAL } from './run';

const REPO = 'D:\\dev\\Parallax Repo';
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
/** Shortcut paths from a real temp APPDATA need Windows paths (the folder is created). */
const onWindows = process.platform === 'win32';
const LINK = 'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Parallax.lnk';

/** A shortcut file as another program (or an older Parallax) left it: `args` on `target`. */
function shortcutBytes(args: string, target = NODE): Buffer {
  return encodeShellLink({
    idList: fakeIdList(target),
    description: '',
    workingDirectory: '',
    arguments: args,
    iconPath: null,
    showCommand: 1,
  });
}

function fieldsOf(fs: { files: Map<string, Buffer> }, link: string): ShellLinkFields | null {
  const data = fs.files.get(link);
  return data === undefined ? null : decodeShellLink(data);
}

/** File access whose `op` fails with `code` (the others work in memory). */
function failingFs(op: 'read' | 'write' | 'remove', code: string, initial: Record<string, Buffer> = {}): ShortcutFs {
  const fs = memoryShortcutFs(initial);
  const error = Object.assign(new Error(code), { code });
  return { ...fs, [op]: () => Promise.reject(error) };
}

describe('launcherCommand (ADR-110)', () => {
  it('realpath(process.execPath) + tsx CLI, tsconfig, launcher main.ts, extra', async () => {
    const realpaths: string[] = [];
    const command = await launcherCommand(REPO, ['--autostart'], {
      execPath: 'C:\\Users\\u\\AppData\\Local\\fnm_multishells\\123_456\\node.exe',
      realpath: (file) => {
        realpaths.push(file);
        return Promise.resolve(NODE);
      },
    });
    expect(realpaths).toEqual(['C:\\Users\\u\\AppData\\Local\\fnm_multishells\\123_456\\node.exe']);
    expect(command).toEqual({
      node: NODE,
      args: [
        `${REPO}\\node_modules\\tsx\\dist\\cli.mjs`,
        '--tsconfig',
        `${REPO}\\src\\server\\tsconfig.json`,
        `${REPO}\\src\\server\\launcher\\main.ts`,
        '--autostart',
      ],
      cwd: REPO,
    });
  });

  it('another data directory adds --home=<home> and --system-integration=on before the extra arguments (R4-12)', async () => {
    const command = await launcherCommand(REPO, ['--autostart'], {
      home: 'D:\\temp\\px home',
      realpath: () => Promise.resolve(NODE),
    });
    expect(command.args.slice(-3)).toEqual([
      '--home=D:\\temp\\px home',
      '--system-integration=on',
      '--autostart',
    ]);
    // The default data directory needs neither (auto integrates it).
    const plain = await launcherCommand(REPO, ['--autostart'], { realpath: () => Promise.resolve(NODE) });
    expect(plain.args.some((a) => a.startsWith('--home=') || a.startsWith('--system-integration'))).toBe(
      false,
    );
  });

  it('WP-106: a POSIX repo root gives POSIX paths (Linux clone)', async () => {
    const command = await launcherCommand('/home/demo/dev/parallax', ['--autostart'], {
      realpath: () => Promise.resolve('/usr/bin/node'),
    });
    expect(command).toEqual({
      node: '/usr/bin/node',
      args: [
        '/home/demo/dev/parallax/node_modules/tsx/dist/cli.mjs',
        '--tsconfig',
        '/home/demo/dev/parallax/src/server/tsconfig.json',
        '/home/demo/dev/parallax/src/server/launcher/main.ts',
        '--autostart',
      ],
      cwd: '/home/demo/dev/parallax',
    });
    const installed = await installedLauncherCommand('/opt/parallax', [], {
      realpath: () => Promise.resolve('/usr/bin/node'),
    });
    expect(installed.args).toEqual(['--use-system-ca', '--use-env-proxy', '/opt/parallax/start.mjs']);
  });

  it('uses the real node.exe by default', async () => {
    const command = await launcherCommand(REPO, []);
    expect(path.isAbsolute(command.node)).toBe(true);
    expect(command.node.toLowerCase()).toMatch(/node\.exe$|node$/);
  });
});

describe('autostart shortcut (ADR-110)', () => {
  const COMMAND: StartCommand = {
    node: NODE,
    args: [
      `${REPO}\\node_modules\\tsx\\dist\\cli.mjs`,
      '--tsconfig',
      `${REPO}\\src\\server\\tsconfig.json`,
      '--autostart',
    ],
    cwd: REPO,
  };

  it('path from APPDATA; none without a safe APPDATA', () => {
    expect(autostartLinkPath({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' })).toBe(
      'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Parallax.lnk',
    );
    expect(autostartLinkPath({ appdata: 'C:\\x' })).toBe(
      'C:\\x\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Parallax.lnk',
    );
    expect(autostartLinkPath({})).toBeNull();
    expect(autostartLinkPath({ APPDATA: '\\\\server\\roaming' })).toBeNull();
  });

  it('creates it directly (no script host): ID list of node.exe, arguments, folder, minimized, no icon', async () => {
    const fs = memoryShortcutFs();
    expect(await createAutostartShortcut(LINK, COMMAND, { fs })).toEqual({ ok: true });
    expect(fieldsOf(fs, LINK)).toEqual({
      description: 'Parallax',
      relativePath: '',
      workingDirectory: REPO,
      arguments: windowsCommandLine(COMMAND.args),
      iconLocation: '',
      iconIndex: 0,
      showCommand: 7,
      idList: fakeIdList(NODE),
    });
    expect(await autostartLinkExists(LINK, fs)).toBe(true);
    expect(await autostartLinkExists(`${LINK}.other`, fs)).toBe(false);
  });

  it('CR2-03: refreshes an own shortcut, never replaces a foreign one or a file that is no shortcut', async () => {
    const own = shortcutBytes('D:\\old\\src\\server\\launcher\\main.ts --autostart');
    const fs = memoryShortcutFs({ [LINK]: own });
    expect(await createAutostartShortcut(LINK, COMMAND, { fs })).toEqual({ ok: true });
    expect(fieldsOf(fs, LINK)?.arguments).toBe(windowsCommandLine(COMMAND.args));
    // R4-11: e.g. a `Parallax.lnk` the user made on `parallax.cmd` in Phase 1.
    for (const other of [shortcutBytes('D:\\dev\\repo\\parallax.cmd --autostart'), Buffer.from('lnk')]) {
      const foreign = memoryShortcutFs({ [LINK]: other });
      expect(await createAutostartShortcut(LINK, COMMAND, { fs: foreign })).toEqual({
        ok: false,
        reason: FOREIGN_SHORTCUT,
      });
      expect(foreign.files.get(LINK)).toBe(other);
    }
  });

  it('R4-11: removes an own shortcut only; a foreign or missing one is a success', async () => {
    const fs = memoryShortcutFs({ [LINK]: shortcutBytes(`${REPO}\\src\\server\\launcher\\main.ts --autostart`) });
    expect(await removeAutostartShortcut(LINK, { fs })).toEqual({ ok: true });
    expect(fs.files.has(LINK)).toBe(false);
    expect(await removeAutostartShortcut(LINK, { fs })).toEqual({ ok: true });
    const foreignBytes = shortcutBytes('--other');
    const foreign = memoryShortcutFs({ [LINK]: foreignBytes });
    expect(await removeAutostartShortcut(LINK, { fs: foreign })).toEqual({ ok: true });
    expect(foreign.files.get(LINK)).toBe(foreignBytes);
  });

  it('failures are results, never thrown; an unresolvable node.exe writes nothing', async () => {
    const own = { [LINK]: shortcutBytes(`${LAUNCHER_MARKER} --autostart`) };
    expect(await createAutostartShortcut(LINK, COMMAND, { fs: failingFs('read', 'EACCES') })).toEqual({
      ok: false,
      reason: `read ${LINK}: EACCES`,
    });
    expect(await createAutostartShortcut(LINK, COMMAND, { fs: failingFs('write', 'EPERM') })).toEqual({
      ok: false,
      reason: `write ${LINK}: EPERM`,
    });
    expect(await removeAutostartShortcut(LINK, { fs: failingFs('remove', 'EBUSY', own) })).toEqual({
      ok: false,
      reason: `remove ${LINK}: EBUSY`,
    });
    const fs = memoryShortcutFs();
    fs.unresolvable.add(NODE);
    expect(await createAutostartShortcut(LINK, COMMAND, { fs })).toEqual({
      ok: false,
      reason: `target not resolvable: ${NODE}`,
    });
    expect(fs.files.size).toBe(0);
  });

  it('R6: a test run without injected file access is refused before anything is read or written', async () => {
    expect(await createAutostartShortcut(LINK, COMMAND, {})).toEqual({
      ok: false,
      reason: `read ${LINK}: ${TEST_RUN_REFUSAL}`,
    });
    expect(await removeAutostartShortcut(LINK, {})).toEqual({
      ok: false,
      reason: `read ${LINK}: ${TEST_RUN_REFUSAL}`,
    });
    expect(await autostartLinkExists(LINK)).toBe(false);
  });

  it.runIf(onWindows)('on disk: the Startup folder is created, Windows resolves node.exe', async () => {
    const appData = await makeTempHome('appdata-');
    const link = autostartLinkPath({ APPDATA: appData });
    if (link === null) throw new Error('no link path');
    const command: StartCommand = {
      node: process.execPath,
      args: [`${REPO}\\src\\server\\launcher\\main.ts`, '--autostart'],
      cwd: REPO,
    };
    expect(await createAutostartShortcut(link, command, { fs: nodeShortcutFs })).toEqual({ ok: true });
    expect((await stat(path.dirname(link))).isDirectory()).toBe(true);
    const data = await nodeShortcutFs.read(link);
    const fields = data === null ? null : decodeShellLink(data);
    expect(fields?.arguments).toBe(windowsCommandLine(command.args));
    expect(fields?.idList !== null && fields?.idList !== undefined && isIdList(fields.idList)).toBe(true);
    expect(await removeAutostartShortcut(link, { fs: nodeShortcutFs })).toEqual({ ok: true });
    expect(await nodeShortcutFs.read(link)).toBeNull();
  });
});

const ROOT = 'C:\\Users\\u\\AppData\\Local\\Programs\\Parallax';
const OTHER_ROOT = 'D:\\Tools\\Parallax';
const COMMAND_OF_REPO: StartCommand = {
  node: NODE,
  args: [`${REPO}\\src\\server\\launcher\\main.ts`, '--autostart'],
  cwd: REPO,
};

describe('installedLauncherCommand (WP-86)', () => {
  it('realpath(process.execPath) + node flags, <root>\\start.mjs, extra; working directory = the root', async () => {
    const realpaths: string[] = [];
    const command = await installedLauncherCommand(ROOT, ['--autostart'], {
      execPath: 'C:\\Users\\u\\AppData\\Local\\fnm_multishells\\1_2\\node.exe',
      realpath: (file) => {
        realpaths.push(file);
        return Promise.resolve(NODE);
      },
    });
    expect(realpaths).toEqual(['C:\\Users\\u\\AppData\\Local\\fnm_multishells\\1_2\\node.exe']);
    expect(command).toEqual({
      node: NODE,
      args: ['--use-system-ca', '--use-env-proxy', `${ROOT}\\start.mjs`, '--autostart'],
      cwd: ROOT,
    });
  });

  it('another data directory adds --home and --system-integration=on before the extra arguments', async () => {
    const command = await installedLauncherCommand(ROOT, ['--open'], {
      home: 'D:\\temp\\px home',
      realpath: () => Promise.resolve(NODE),
    });
    expect(command.args).toEqual([
      '--use-system-ca',
      '--use-env-proxy',
      `${ROOT}\\start.mjs`,
      '--home=D:\\temp\\px home',
      '--system-integration=on',
      '--open',
    ]);
    // The script path is normalized (forward slashes, trailing separator).
    const slashes = await installedLauncherCommand('C:/Apps/Parallax/', [], {
      realpath: () => Promise.resolve(NODE),
    });
    expect(slashes.args[2]).toBe('C:\\Apps\\Parallax\\start.mjs');
  });
});

describe('entry markers (WP-86): clone / installation / uninstaller × old / new / other / foreign', () => {
  const OLD = `"${NODE}" "D:\\dev\\repo\\node_modules\\tsx\\dist\\cli.mjs" --tsconfig x "D:\\dev\\repo\\src\\server\\launcher\\main.ts" --autostart`;
  const NEW = `"${NODE}" --use-system-ca --use-env-proxy ${ROOT}\\start.mjs --open "%1"`;
  const OTHER = `"${NODE}" --use-system-ca --use-env-proxy "${OTHER_ROOT}\\start.mjs" --autostart`;
  const FOREIGN = '"C:\\Program Files\\Other\\other.exe" "%1"';
  const PHASE1 = 'D:\\dev\\repo\\parallax.cmd --autostart';

  it('the marker lists', () => {
    expect(INSTALL_MARKER).toBe('\\start.mjs');
    expect(entryMarkers(null)).toEqual({ own: [LAUNCHER_MARKER], defer: ['\\start.mjs'] });
    expect(entryMarkers(ROOT)).toEqual({ own: [LAUNCHER_MARKER, `${ROOT}\\start.mjs`], defer: [] });
    expect(installationOnlyMarkers(ROOT)).toEqual({ own: [`${ROOT}\\start.mjs`], defer: [] });
    expect(installIconPath(ROOT)).toBe(`${ROOT}\\parallax.ico`);
  });

  const rows: [string, string, EntryOwner, EntryOwner, EntryOwner][] = [
    // command, clone, installation, uninstaller
    ['old (launcher\\main.ts)', OLD, 'own', 'own', 'foreign'],
    ['new (<root>\\start.mjs)', NEW, 'deferred', 'own', 'own'],
    ['new, other case', NEW.toUpperCase(), 'deferred', 'own', 'own'],
    ['another installation', OTHER, 'deferred', 'foreign', 'foreign'],
    ['foreign program', FOREIGN, 'foreign', 'foreign', 'foreign'],
    ['phase-1 shortcut on parallax.cmd', PHASE1, 'foreign', 'foreign', 'foreign'],
  ];
  it.each(rows)('%s', (_name, command, clone, installation, uninstaller) => {
    expect(entryOwner(command, entryMarkers(null))).toBe(clone);
    expect(entryOwner(command, entryMarkers(ROOT))).toBe(installation);
    expect(entryOwner(command, installationOnlyMarkers(ROOT))).toBe(uninstaller);
  });

  it('a root with umlauts still matches what reg.exe prints in the OEM code page (U+FFFD, ?)', () => {
    // Like a user folder with umlauts (the default root lies below %LOCALAPPDATA%).
    const root = 'D:\\Bürotools\\Größe Ü\\Parallax';
    const markers = entryMarkers(root);
    expect(entryOwner(`"${NODE}" "${root}\\start.mjs" --open "%1"`, markers)).toBe('own');
    const garbled = `"${NODE}" "D:\\B\uFFFDrotools\\Gr\uFFFD\uFFFDe \uFFFD\\Parallax\\start.mjs" --open "%1"`;
    expect(entryOwner(garbled, markers)).toBe('own');
    const unmapped = `"${NODE}" "D:\\B?rotools\\Gr??e ?\\Parallax\\start.mjs"`;
    expect(entryOwner(unmapped, markers)).toBe('own');
    // Only non-ASCII folds: another ASCII letter is another path.
    const other = `"${NODE}" "D:\\Bxrotools\\Grxxe x\\Parallax\\start.mjs"`;
    expect(entryOwner(other, markers)).toBe('foreign');
  });
});

describe('shortcut markers (WP-86)', () => {
  const INSTALLED: StartCommand = {
    node: NODE,
    args: ['--use-system-ca', '--use-env-proxy', `${ROOT}\\start.mjs`, '--autostart'],
    cwd: ROOT,
  };
  const installationLink = () => shortcutBytes(`--use-system-ca --use-env-proxy ${ROOT}\\start.mjs --autostart`);
  const cloneLink = () => shortcutBytes(`"${REPO}\\src\\server\\launcher\\main.ts" --autostart`);

  it('a clone leaves the shortcut of an installation alone: deferred, a success for both actions', async () => {
    const bytes = installationLink();
    const fs = memoryShortcutFs({ [LINK]: bytes });
    const markers = entryMarkers(null);
    expect(await createAutostartShortcut(LINK, COMMAND_OF_REPO, { fs, markers })).toEqual({
      ok: true,
      deferred: true,
    });
    expect(await removeAutostartShortcut(LINK, { fs, markers })).toEqual({ ok: true, deferred: true });
    expect(fs.files.get(LINK)).toBe(bytes);
  });

  it('an installation takes over the shortcut of a clone; another program\'s stays', async () => {
    const fs = memoryShortcutFs({ [LINK]: cloneLink() });
    expect(await createAutostartShortcut(LINK, INSTALLED, { fs, markers: entryMarkers(ROOT) })).toEqual({ ok: true });
    expect(fieldsOf(fs, LINK)).toMatchObject({
      arguments: `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs --autostart`,
      workingDirectory: ROOT,
      iconLocation: '',
    });
    const other = memoryShortcutFs({ [LINK]: shortcutBytes('--use-system-ca D:\\Tools\\Parallax\\start.mjs') });
    expect(await createAutostartShortcut(LINK, INSTALLED, { fs: other, markers: entryMarkers(ROOT) })).toEqual({
      ok: false,
      reason: FOREIGN_SHORTCUT,
    });
  });

  it('the uninstaller removes only the shortcut of exactly this installation', async () => {
    const markers = installationOnlyMarkers(ROOT);
    const clone = memoryShortcutFs({ [LINK]: cloneLink() });
    expect(await removeAutostartShortcut(LINK, { fs: clone, markers })).toEqual({ ok: true });
    expect(clone.files.has(LINK)).toBe(true);
    const own = memoryShortcutFs({ [LINK]: installationLink() });
    expect(await removeAutostartShortcut(LINK, { fs: own, markers })).toEqual({ ok: true });
    expect(own.files.has(LINK)).toBe(false);
  });
});

describe('start menu shortcut (WP-86)', () => {
  const INSTALLED: StartCommand = {
    node: NODE,
    args: ['--use-system-ca', '--use-env-proxy', `${ROOT}\\start.mjs`],
    cwd: ROOT,
  };

  it('path from APPDATA; none without a safe APPDATA', () => {
    expect(startMenuLinkPath({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' })).toBe(
      'C:\\Users\\u\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Parallax.lnk',
    );
    expect(startMenuLinkPath({})).toBeNull();
    expect(startMenuLinkPath({ APPDATA: '\\\\server\\roaming' })).toBeNull();
  });

  it('creates it with the icon and the minimized window; a foreign one is never replaced', async () => {
    const link = 'C:\\x\\Start Menu\\Programs\\Parallax.lnk';
    const fs = memoryShortcutFs();
    const icon = installIconPath(ROOT);
    expect(await createStartMenuShortcut(link, INSTALLED, icon, { fs, markers: entryMarkers(ROOT) })).toEqual({
      ok: true,
    });
    expect(fieldsOf(fs, link)).toEqual({
      description: 'Parallax',
      relativePath: '',
      workingDirectory: ROOT,
      arguments: `--use-system-ca --use-env-proxy ${ROOT}\\start.mjs`,
      iconLocation: `${ROOT}\\parallax.ico`,
      iconIndex: 0,
      showCommand: 7,
      idList: fakeIdList(NODE),
    });
    // A foreign start menu shortcut (e.g. one the user made) is never replaced.
    const foreign = memoryShortcutFs({ [link]: shortcutBytes('--mine') });
    expect(
      await createStartMenuShortcut(link, INSTALLED, icon, { fs: foreign, markers: entryMarkers(ROOT) }),
    ).toEqual({ ok: false, reason: FOREIGN_SHORTCUT });
  });

  it('removes it with the given markers', async () => {
    const link = 'C:\\x\\Start Menu\\Programs\\Parallax.lnk';
    const fs = memoryShortcutFs({ [link]: shortcutBytes(`--use-system-ca --use-env-proxy ${ROOT}\\start.mjs`) });
    expect(await removeStartMenuShortcut(link, { fs, markers: installationOnlyMarkers(ROOT) })).toEqual({
      ok: true,
    });
    expect(fs.files.size).toBe(0);
  });
});
