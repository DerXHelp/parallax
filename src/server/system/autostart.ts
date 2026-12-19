/**
 * Autostart shortcut (ADR-110): `Parallax.lnk` in the user's Startup folder
 * (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`, from the given `env` – a temp folder
 * in tests). Target = the real `node.exe` (`realpath(process.execPath)`: fnm/nvm multishell paths are
 * temporary), arguments = tsx CLI, `--tsconfig`, the launcher's `main.ts` and `--autostart` (one
 * command line, `windowsCommandLine`), working directory = the repo, window minimized (7). Live: L10
 * (WP-41).
 *
 * ADR-326: the shortcut file is written and read in this process (lib/shellLink.ts, the documented
 * Shell Link format; the target's item ID list from shell32) – no script host. Before, a hidden
 * Windows PowerShell with `-EncodedCommand` drove `WScript.Shell` – a hidden script host with an
 * encoded command, a pattern virus scanners count towards a downloader. The file access is a seam
 * (`ShortcutFs`; tests: memory).
 *
 * WP-86: an installation starts through `<root>\start.mjs` (`installedLauncherCommand`), and the
 * same code also keeps the start menu shortcut `Parallax.lnk` (with `parallax.ico`). Which
 * existing shortcut is own, deferred or foreign decides system/markers.ts (`entryOwner` on the
 * shortcut's arguments, like the `.desktop` entries of system/xdg.ts).
 *
 * `launcherCommand`/`installedLauncherCommand` are also the base of the protocol handler
 * (system/protocol.ts).
 */
import { mkdir, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathFlavorOfShape, windowsPathIssue } from '@shared/paths';
import { PRODUCT_NAME } from '@shared/product';
import { toError } from '../lib/async';
import { windowsCommandLine } from '../lib/cmdline';
import { writeFileAtomic } from '../lib/fs';
import { fsErrorCode } from '../lib/paths';
import { SW_SHOWMINNOACTIVE, decodeShellLink, encodeShellLink, shellIdList } from '../lib/shellLink';
import { getEnvVar } from '../lib/windows';
import { PACKAGE_NODE_FLAGS } from '../launcher/release';
import {
  LAUNCHER_ONLY_MARKERS,
  entryOwner,
  installStartScript,
  type EntryMarkers,
  type EntryOwner,
} from './markers';
import { fileState } from './memo';
import { TEST_RUN_REFUSAL, isTestProcess, type SystemOpResult } from './run';

export { LAUNCHER_MARKER } from './markers';

/** How to start the launcher (shortcut target, protocol handler command). */
export interface StartCommand {
  /** Absolute node.exe (realpath of process.execPath). */
  node: string;
  args: string[];
  /** Working directory: the repo root, or the root folder of an installation. */
  cwd: string;
}

export interface LauncherCommandOptions {
  /** ≠ null: the server does not run on the default data directory → `--home=<home>` (ADR-110). */
  home?: string | null;
  /** Default `process.execPath`. */
  execPath?: string;
  /** Default `fs.promises.realpath`. */
  realpath?: (file: string) => Promise<string>;
}

/** R4-12: another data directory is only integrated with `--system-integration=on`. */
function homeArgs(home: string | null): string[] {
  return home === null ? [] : [`--home=${home}`, '--system-integration=on'];
}

/**
 * `realpath(process.execPath)` + `[<repo>\node_modules\tsx\dist\cli.mjs, '--tsconfig',
 * <repo>\src\server\tsconfig.json, <repo>\src\server\launcher\main.ts, (--home=<home>,
 * --system-integration=on,) …extra]`. R4-12: another data directory is only integrated with
 * `--system-integration=on` (`auto` turns it off there) – the server the shortcut or the protocol
 * handler starts gets the same mode, so it can undo the registration through its settings.
 */
export async function launcherCommand(
  repoRoot: string,
  extra: readonly string[],
  opts: LauncherCommandOptions = {},
): Promise<StartCommand> {
  const node = await (opts.realpath ?? realpath)(opts.execPath ?? process.execPath);
  // WP-106: joined the way the repo root is written (`/…` on Linux), Windows as before.
  const join = (pathFlavorOfShape(repoRoot) === 'posix' ? path.posix : path.win32).join;
  return {
    node,
    args: [
      join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      '--tsconfig',
      join(repoRoot, 'src', 'server', 'tsconfig.json'),
      join(repoRoot, 'src', 'server', 'launcher', 'main.ts'),
      ...homeArgs(opts.home ?? null),
      ...extra,
    ],
    cwd: repoRoot,
  };
}

/**
 * The start command of an installation (WP-86 §3, plan §8.1): `realpath(process.execPath)` +
 * `['--use-system-ca', '--use-env-proxy', <root>\start.mjs, (--home=<home>,
 * --system-integration=on,) …extra]`, working directory = the root folder (never a version
 * folder: a long-lived process would lock it against the cleanup).
 */
export async function installedLauncherCommand(
  installRoot: string,
  extra: readonly string[],
  opts: LauncherCommandOptions = {},
): Promise<StartCommand> {
  const node = await (opts.realpath ?? realpath)(opts.execPath ?? process.execPath);
  return {
    node,
    args: [...PACKAGE_NODE_FLAGS, installStartScript(installRoot), ...homeArgs(opts.home ?? null), ...extra],
    cwd: installRoot,
  };
}

export const AUTOSTART_LINK_NAME = `${PRODUCT_NAME}.lnk`;
/** The start menu shortcut has the same name (`<Programs>\Parallax.lnk`). */
export const START_MENU_LINK_NAME = AUTOSTART_LINK_NAME;
/**
 * `ShowCommand` 7 = minimized, not activated (the launcher's console only flashes in the taskbar) –
 * autostart and start menu.
 */
export const AUTOSTART_WINDOW_STYLE = SW_SHOWMINNOACTIVE;

/** `<APPDATA>\Microsoft\Windows\Start Menu\Programs`, or null without a safe APPDATA. */
function programsFolder(env: NodeJS.ProcessEnv): string | null {
  // Windows semantics on every host (case-insensitive names): this is the Windows folder.
  const appData = getEnvVar(env, 'APPDATA', 'win32');
  if (appData === undefined || windowsPathIssue(appData) !== null) return null;
  return path.win32.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
}

/** `<APPDATA>\Microsoft\Windows\Start Menu\Programs\Startup\Parallax.lnk`, or null without a safe APPDATA. */
export function autostartLinkPath(env: NodeJS.ProcessEnv): string | null {
  const programs = programsFolder(env);
  return programs === null ? null : path.win32.join(programs, 'Startup', AUTOSTART_LINK_NAME);
}

/** `<APPDATA>\Microsoft\Windows\Start Menu\Programs\Parallax.lnk`, or null without a safe APPDATA. */
export function startMenuLinkPath(env: NodeJS.ProcessEnv): string | null {
  const programs = programsFolder(env);
  return programs === null ? null : path.win32.join(programs, START_MENU_LINK_NAME);
}

/**
 * A shortcut that belongs to the user or another program (R4-11): the removal leaves it alone
 * (`ok`), the creation refuses to replace it (CR2-03, `reason: 'foreign'`).
 */
export const FOREIGN_SHORTCUT = 'foreign';
/**
 * A shortcut of an installation seen from a clone (WP-86): left alone by both actions, a success
 * (`{ ok: true, deferred: true }`).
 */
export const DEFERRED_SHORTCUT = 'deferred';

/** File access of the shortcuts (tests: `memoryShortcutFs`). */
export interface ShortcutFs {
  /** The file's bytes, null if it does not exist; other errors throw. */
  read(file: string): Promise<Buffer | null>;
  /** Writes atomically, the folder created if missing. */
  write(file: string, data: Buffer): Promise<void>;
  /** Deletes; a missing file is fine. */
  remove(file: string): Promise<void>;
  /** Size and time for the ADR-229 memo (`absent` if missing). */
  state(file: string): Promise<string>;
  /** The target's item ID list (`shellIdList`), null if Windows cannot resolve it. */
  idList(target: string): Buffer | null;
}

export const nodeShortcutFs: ShortcutFs = {
  async read(file) {
    try {
      return await readFile(file);
    } catch (error) {
      if (fsErrorCode(error) === 'ENOENT') return null;
      throw error;
    }
  },
  async write(file, data) {
    await mkdir(path.win32.dirname(file), { recursive: true });
    await writeFileAtomic(file, data);
  },
  async remove(file) {
    await rm(file, { force: true });
  },
  state: fileState,
  idList: shellIdList,
};

/**
 * The injected file access, else the real one – which a test run never gets (every call rejects,
 * like `systemRunner`): no test reaches the real Startup folder or start menu through a forgotten
 * seam.
 */
export function shortcutFs(fs?: ShortcutFs): ShortcutFs {
  if (fs !== undefined) return fs;
  if (!isTestProcess()) return nodeShortcutFs;
  const refuse = (): Promise<never> => Promise.reject(new Error(TEST_RUN_REFUSAL));
  return {
    read: refuse,
    write: refuse,
    remove: refuse,
    state: () => Promise.resolve('absent'),
    idList: () => null,
  };
}

/** A fake item ID list for `target` (tests): one item carrying the UTF-16 path, then the terminator. */
export function fakeIdList(target: string): Buffer {
  const name = Buffer.from(target, 'utf16le');
  const item = Buffer.alloc(2 + name.length);
  item.writeUInt16LE(item.length, 0);
  name.copy(item, 2);
  return Buffer.concat([item, Buffer.alloc(2)]);
}

/**
 * Shortcuts in memory (tests, like `memoryDesktopFs`): `files` maps a path to its bytes, the ID list
 * is `fakeIdList` (null for a target in `unresolvable`).
 */
export function memoryShortcutFs(
  initial: Readonly<Record<string, Buffer>> = {},
): ShortcutFs & { files: Map<string, Buffer>; unresolvable: Set<string> } {
  const files = new Map(Object.entries(initial));
  const unresolvable = new Set<string>();
  let writes = 0;
  const versions = new Map<string, number>();
  return {
    files,
    unresolvable,
    read: (file) => Promise.resolve(files.get(file) ?? null),
    write: (file, data) => {
      files.set(file, data);
      writes += 1;
      versions.set(file, writes);
      return Promise.resolve();
    },
    remove: (file) => {
      files.delete(file);
      return Promise.resolve();
    },
    state: (file) => {
      const data = files.get(file);
      return Promise.resolve(
        data === undefined ? 'absent' : `${String(data.length)}:${String(versions.get(file) ?? 0)}`,
      );
    },
    idList: (target) => (unresolvable.has(target) ? null : fakeIdList(target)),
  };
}

export interface ShortcutOptions {
  /** Default `nodeShortcutFs` – never in a test run (`shortcutFs`). */
  fs?: ShortcutFs;
  /** Which existing shortcut is own/deferred (system/markers.ts); default `LAUNCHER_ONLY_MARKERS`. */
  markers?: EntryMarkers;
}

/**
 * Who holds `link`: nobody, Parallax (own/deferred, by the markers in its arguments) or anybody
 * else – also a file that is no shortcut (never touched).
 */
async function holder(link: string, fs: ShortcutFs, markers: EntryMarkers): Promise<EntryOwner | 'none'> {
  const data = await fs.read(link);
  if (data === null) return 'none';
  const fields = decodeShellLink(data);
  if (fields === null) return 'foreign';
  return entryOwner(fields.arguments, markers);
}

function failure(action: string, link: string, error: unknown): SystemOpResult {
  return { ok: false, reason: `${action} ${link}: ${fsErrorCode(error) ?? toError(error).message}` };
}

/** Creates or refreshes a shortcut (folder created if missing); see `createAutostartShortcut`. */
async function createShortcut(
  link: string,
  command: StartCommand,
  icon: string | null,
  opts: ShortcutOptions,
): Promise<SystemOpResult> {
  const fs = shortcutFs(opts.fs);
  let current: EntryOwner | 'none';
  try {
    current = await holder(link, fs, opts.markers ?? LAUNCHER_ONLY_MARKERS);
  } catch (error) {
    return failure('read', link, error);
  }
  if (current === 'foreign') return { ok: false, reason: FOREIGN_SHORTCUT };
  if (current === 'deferred') return { ok: true, deferred: true };
  const idList = fs.idList(command.node);
  if (idList === null) return { ok: false, reason: `target not resolvable: ${command.node}` };
  let data: Buffer;
  try {
    data = encodeShellLink({
      idList,
      description: PRODUCT_NAME,
      workingDirectory: command.cwd,
      arguments: windowsCommandLine(command.args),
      iconPath: icon,
      showCommand: AUTOSTART_WINDOW_STYLE,
    });
  } catch (error) {
    return { ok: false, reason: toError(error).message };
  }
  try {
    await fs.write(link, data);
    return { ok: true };
  } catch (error) {
    return failure('write', link, error);
  }
}

/** Removes an own shortcut (a missing one is fine); foreign and deferred ones stay (`ok`). */
async function removeShortcut(link: string, opts: ShortcutOptions): Promise<SystemOpResult> {
  const fs = shortcutFs(opts.fs);
  let current: EntryOwner | 'none';
  try {
    current = await holder(link, fs, opts.markers ?? LAUNCHER_ONLY_MARKERS);
  } catch (error) {
    return failure('read', link, error);
  }
  if (current === 'deferred') return { ok: true, deferred: true };
  if (current !== 'own') return { ok: true };
  try {
    await fs.remove(link);
    return { ok: true };
  } catch (error) {
    return failure('remove', link, error);
  }
}

/**
 * Creates the shortcut `link` for `command` or replaces the own one (Startup folder created if
 * missing); a shortcut without an own marker in its arguments belongs to someone else and is
 * never replaced (CR2-03: `{ ok: false, reason: FOREIGN_SHORTCUT }`, consistent with R4-11) – or,
 * with a deferred marker, to an installation (`{ ok: true, deferred: true }`, left alone).
 */
export function createAutostartShortcut(
  link: string,
  command: StartCommand,
  opts: ShortcutOptions,
): Promise<SystemOpResult> {
  return createShortcut(link, command, null, opts);
}

/**
 * Removes the own shortcut `link` (a missing one is fine); one whose arguments carry no own marker
 * belongs to someone else and stays (R4-11, also `ok`; with a deferred marker `deferred: true`).
 */
export function removeAutostartShortcut(link: string, opts: ShortcutOptions): Promise<SystemOpResult> {
  return removeShortcut(link, opts);
}

/**
 * WP-86: the start menu shortcut `link` (`startMenuLinkPath`) for `command`, with `icon`
 * (`<installRoot>\parallax.ico`, `IconLocation = <icon>,0`) and the minimized window (7), else a
 * console with the node icon opens; the same marker rules as the autostart shortcut.
 */
export function createStartMenuShortcut(
  link: string,
  command: StartCommand,
  icon: string,
  opts: ShortcutOptions,
): Promise<SystemOpResult> {
  return createShortcut(link, command, icon, opts);
}

/** WP-86: removes the own start menu shortcut (the same rules as `removeAutostartShortcut`). */
export function removeStartMenuShortcut(link: string, opts: ShortcutOptions): Promise<SystemOpResult> {
  return removeShortcut(link, opts);
}

/** Does the shortcut exist (no shortcut decoding)? */
export async function autostartLinkExists(link: string, fs?: ShortcutFs): Promise<boolean> {
  try {
    return (await shortcutFs(fs).read(link)) !== null;
  } catch {
    return false;
  }
}
