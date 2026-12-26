/**
 * Command line of the launcher: its own flags plus the server flags of `loadConfig` (config.ts),
 * which resolves home and port exactly like the server does (flags > PARALLAX_* env > settings.json
 * > defaults, ADR-111).
 *
 * Phase 2: `--open <uri>`/`--open=<uri>` (the protocol handler `parallax:`, ADR-109) and
 * `--autostart` (the autostart shortcut, ADR-110). The handler is registered as
 * `"<node>" <launcher…> --open "%1"`, so the URI is always the LAST argument: anything after it is
 * refused – a crafted link that smuggles `" --home=… "` into `%1` cannot add options (R5). WP-81
 * (ADR-211): the link names the session (`parallax://session/<id>`) or a session of another
 * computer (`parallax://session/<hostId>/<id>`, the toast of a controlling computer) – `OPEN_LINK_FORMS`.
 * WP-161: or the dialog "Plans" (`parallax://schedules[/<hostId>][/<scheduleId>]`, the toast of a plan).
 *
 * WP-87b: `--apply-update=<v>` (+ `--restore`, `--wait-pid=<pid>`) makes this process the
 * orchestrator of a version switch (applyUpdate.ts), started by the server of the old version
 * (update/handoff.ts `orchestratorCommand`). It needs `--install-root` and `--wait-pid` and cannot
 * be combined with `--open`, `--autostart` or `--print-url`.
 *
 * WP-107 (docs/wp/WP-100.md §5.3/§5.8, WP-76 §B.13): `--server` runs the server in the foreground
 * without Chrome (systemd, SSH; `--print-url` prints the sign-in address for a tunnel). Two
 * subcommands as the FIRST argument: `parallax service install|uninstall|status` (systemd user
 * service, Linux) and `parallax remote status|enable|disable|pair [--level <level>] [--replace]|cancel|
 * unpair [--stop-work]|level <level>` (the running server's "Share" over `POST /api/launcher/remote`;
 * WP-123: `--replace` ends an existing coupling for the new window, `--stop-work` also ends all running
 * Claude work of this computer). Their remaining flags are server flags (`--home`, `--port`,
 * `--key-store` …).
 *
 * WP-146 (ADR-299): `--version` prints the version of this launcher; `parallax status [--wait=<s>]`
 * reports the running server of the data folder (exit 3 = none); `parallax setup <file> [--force]
 * [--check]` applies a setup file once per data folder; `remote enable [--port <n>] [--bind <ipv4>]`
 * sets the listener of "Share" (here `--port` is that port, not the server's). `--wait=<s>` lets
 * `status`, `setup` and `remote` wait up to that many seconds for the server (a service that starts).
 */
import { z } from 'zod';
import { launcherRemoteRequestSchema, type LauncherRemoteRequest } from '@shared/http';
import { REMOTE_PEER_LEVELS, remotePeerLevelSchema } from '@shared/model';
import type { ServerConfig } from '../config';
import { HOST_PATH_RULES } from '../lib/paths';
import { APPLY_UPDATE_FLAG, RESTORE_FLAG, SPARE_FLAG, WAIT_PID_FLAG } from '../update/handoff';
import { releaseVersionSchema } from './release';

/** `--apply-update` and its companions (WP-87b, docs/wp/WP-87.md §2.2). */
export interface ApplyUpdateArgs {
  /** Target version (`versions\<v>` must be staged). */
  version: string;
  /** `--restore`: switch with the backup of that version (`needsRestore`). */
  restore: boolean;
  /** `--wait-pid`: PID of the server that hands over. */
  waitPid: number;
  /** `--spare`: windows of the user (PID, start time) that must survive the old server (WP-167). */
  spare?: readonly { pid: number; startedAt: Date }[];
}

/** WP-107: the systemd user service (Linux). */
export const SERVICE_ACTIONS = ['install', 'uninstall', 'status'] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];

/** WP-107: the actions of `parallax remote` (`launcherRemoteRequestSchema`). */
export const REMOTE_ACTIONS = ['status', 'enable', 'disable', 'pair', 'cancel', 'unpair', 'level'] as const;

/** WP-107: a subcommand instead of a start; WP-146: `status` and `setup`. */
export type LauncherCommand =
  | { kind: 'service'; action: ServiceAction }
  | { kind: 'remote'; request: LauncherRemoteRequest }
  | { kind: 'status' }
  | { kind: 'setup'; file: string; force: boolean; check: boolean };

/** WP-146: the subcommands (the first argument, after a leading `--install-root`). */
export const LAUNCHER_COMMANDS = ['service', 'remote', 'status', 'setup'] as const;

/** WP-146: longest `--wait`. */
export const MAX_WAIT_SECONDS = 600;

export interface LauncherArgs {
  /** `--print-url`: print the address with the one-time code instead of opening Chrome. */
  printUrl: boolean;
  /** WP-107 `--server`: the server in the foreground, no Chrome (systemd, SSH). */
  server: boolean;
  /** WP-107: `parallax service …` / `parallax remote …`; null = a start. */
  command: LauncherCommand | null;
  /** `--no-build`: do not check/build `dist`. */
  build: boolean;
  /** `--help` / `-h`. */
  help: boolean;
  /** WP-146 `--version`: print the version, start nothing. */
  version: boolean;
  /** WP-146 `--wait=<s>` of `status`, `setup`, `remote`: wait up to that long for the server; null = not. */
  wait: number | null;
  /**
   * `--open <uri>`: raw URI (checked with parseHostSessionProtocolUri / parseSchedulesProtocolUri by
   * cli.ts); null = none.
   */
  open: string | null;
  /** `--autostart`: started by the autostart shortcut (window only if the settings say so). */
  autostart: boolean;
  /**
   * `--install-root <dir>` (WP-85, package mode): root folder of an installation, passed by its
   * `start.mjs`; working directory of server and Chrome instead of the version folder. null = none.
   */
  installRoot: string | null;
  /** WP-87b `--apply-update=<v>`: run as the orchestrator of a version switch; null = normal start. */
  applyUpdate: ApplyUpdateArgs | null;
  /** A malformed launcher option (main.ts: exit 2, nothing started); null = fine. */
  problem: string | null;
  /** Everything else, for loadConfig({ argv }). */
  serverArgv: string[];
}

const OWN_FLAGS: Readonly<Record<string, (args: LauncherArgs) => void>> = {
  '--print-url': (args) => {
    args.printUrl = true;
  },
  '--no-build': (args) => {
    args.build = false;
  },
  '--help': (args) => {
    args.help = true;
  },
  '-h': (args) => {
    args.help = true;
  },
  '--version': (args) => {
    args.version = true;
  },
  '--autostart': (args) => {
    args.autostart = true;
  },
  '--server': (args) => {
    args.server = true;
  },
};

const OPEN_FLAG = '--open';
const INSTALL_ROOT_FLAG = '--install-root';

/** The accepted forms of an `--open` link (messages and usage). */
export const OPEN_LINK_FORMS =
  'parallax://session/<id>, parallax://session/<computer>/<id> or parallax://schedules[/<computer>][/<plan>]';

const waitPidSchema = z
  .string()
  .regex(/^\d{1,10}$/u)
  .transform(Number)
  .pipe(z.number().int().positive().max(0xffffffff));

/** `<pid>:<start ms>,…` (update/handoff.ts `orchestratorCommand`). */
const spareSchema = z
  .string()
  .regex(/^\d{1,10}:\d{1,15}(?:,\d{1,10}:\d{1,15})*$/u)
  .transform((text) =>
    text.split(',').map((item) => {
      const [pid, startedAt] = item.split(':').map(Number);
      return { pid: pid ?? 0, startedAt: new Date(startedAt ?? 0) };
    }),
  );

/** `--flag=<value>` or `--flag <value>`: the value and how many arguments it took; null = not this flag. */
function valueOf(
  argv: readonly string[],
  i: number,
  flag: string,
): { value: string | undefined; skip: number } | null {
  const arg = argv[i] ?? '';
  if (arg === flag) return { value: argv[i + 1], skip: 1 };
  if (arg.startsWith(`${flag}=`)) return { value: arg.slice(flag.length + 1), skip: 0 };
  return null;
}

interface ApplyFlags {
  version: string | null;
  restore: boolean;
  waitPid: string | null;
  spare: string | null;
}

/** The orchestrator flags (WP-87b) together; null = none given, a string = the problem. */
function applyUpdateArgs(raw: ApplyFlags, args: LauncherArgs): ApplyUpdateArgs | string | null {
  if (raw.version === null) {
    if (raw.restore || raw.waitPid !== null || raw.spare !== null) {
      return `${RESTORE_FLAG}, ${WAIT_PID_FLAG} and ${SPARE_FLAG} belong to ${APPLY_UPDATE_FLAG}`;
    }
    return null;
  }
  const version = releaseVersionSchema.safeParse(raw.version);
  if (!version.success) return `${APPLY_UPDATE_FLAG} needs a release version (X.Y.Z or X.Y.Z-rc.N)`;
  const waitPid = waitPidSchema.safeParse(raw.waitPid ?? '');
  if (raw.waitPid === null || !waitPid.success) {
    return `${APPLY_UPDATE_FLAG} needs ${WAIT_PID_FLAG}=<pid> of the server that hands over`;
  }
  if (args.installRoot === null) return `${APPLY_UPDATE_FLAG} needs ${INSTALL_ROOT_FLAG}=<dir>`;
  if (args.open !== null || args.autostart || args.printUrl || args.server) {
    return `${APPLY_UPDATE_FLAG} cannot be combined with ${OPEN_FLAG}, --autostart, --print-url or --server`;
  }
  const spare = spareSchema.safeParse(raw.spare ?? '');
  if (raw.spare !== null && !spare.success) return `${SPARE_FLAG} needs <pid>:<start time>[,...]`;
  return {
    version: version.data,
    restore: raw.restore,
    waitPid: waitPid.data,
    ...(spare.success ? { spare: spare.data } : {}),
  };
}

const LEVEL_FLAG = '--level';
/** WP-146. */
const WAIT_FLAG = '--wait';
const PORT_FLAG = '--port';
const BIND_FLAG = '--bind';
const FORCE_FLAG = '--force';
const CHECK_FLAG = '--check';

const waitSecondsSchema = z
  .string()
  .regex(/^\d{1,4}$/u)
  .transform(Number)
  .pipe(z.number().int().min(1).max(MAX_WAIT_SECONDS));

const sharePortSchema = z
  .string()
  .regex(/^\d{1,5}$/u)
  .transform(Number)
  .pipe(z.number().int().min(1024).max(65535));
/** WP-123: `remote pair --replace`, `remote unpair --stop-work`. */
const REPLACE_FLAG = '--replace';
const STOP_WORK_FLAG = '--stop-work';

/** `--install-root`'s value into `args` (false = refused, `args.problem` says why). */
function takeInstallRoot(value: string | undefined, args: LauncherArgs): boolean {
  // WP-107: the rules of this computer (Linux: `/opt/…`, never a Windows path).
  const issue = value === undefined ? 'empty' : HOST_PATH_RULES.issue(value);
  if (issue !== null) {
    args.problem = `${INSTALL_ROOT_FLAG} needs an absolute local folder (${issue})`;
    return false;
  }
  args.installRoot = value ?? null;
  return true;
}

/**
 * WP-146: `--wait=<s>` / `--wait <s>` at `rest[i]` – how many arguments it took (0 = another flag,
 * -1 = refused, `args.problem` says why).
 */
function takeWait(rest: readonly string[], i: number, args: LauncherArgs): number {
  const value = valueOf(rest, i, WAIT_FLAG);
  if (value === null) return 0;
  const parsed = waitSecondsSchema.safeParse(value.value ?? '');
  if (!parsed.success) {
    args.problem = `${WAIT_FLAG} needs whole seconds from 1 to ${String(MAX_WAIT_SECONDS)}`;
    return -1;
  }
  args.wait = parsed.data;
  return value.skip + 1;
}

/** WP-146 `setup <file> [--force] [--check] [--wait=<s>]` (`rest` starts with `setup`). */
function parseSetup(rest: readonly string[], args: LauncherArgs): void {
  let file: string | null = null;
  let force = false;
  let check = false;
  for (let i = 1; i < rest.length; i++) {
    const arg = rest[i] ?? '';
    const took = takeWait(rest, i, args);
    if (took < 0) return;
    if (took > 0) {
      i += took - 1;
      continue;
    }
    if (arg === FORCE_FLAG) force = true;
    else if (arg === CHECK_FLAG) check = true;
    else if (!arg.startsWith('-') && file === null) file = arg;
    else if (!collectCommandFlag(arg, args)) return;
  }
  if (file === null) {
    if (!args.help) args.problem = 'setup needs the setup file: parallax setup <file.json>';
    return;
  }
  args.command = { kind: 'setup', file, force, check };
}

/** `remote enable --port <n> --bind <ipv4>` at `rest[i]`: arguments taken (0 = another flag, -1 = refused). */
function takeShareFlag(
  rest: readonly string[],
  i: number,
  args: LauncherArgs,
  share: { port?: number; bindAddress?: string },
): number {
  const port = valueOf(rest, i, PORT_FLAG);
  if (port !== null) {
    const parsed = sharePortSchema.safeParse(port.value ?? '');
    if (!parsed.success) {
      args.problem = `remote enable ${PORT_FLAG} needs the port of "Share" (1024-65535)`;
      return -1;
    }
    share.port = parsed.data;
    return port.skip + 1;
  }
  const bind = valueOf(rest, i, BIND_FLAG);
  if (bind !== null) {
    const parsed = z.ipv4().safeParse(bind.value ?? '');
    if (!parsed.success) {
      args.problem = `remote enable ${BIND_FLAG} needs an IPv4 address of this computer (0.0.0.0 = all)`;
      return -1;
    }
    share.bindAddress = parsed.data;
    return bind.skip + 1;
  }
  return 0;
}

/** WP-107: `service …` / `remote …`, WP-146: `status`, `setup …` (`rest` starts with the subcommand). */
function parseCommand(rest: readonly string[], args: LauncherArgs): void {
  const [kind, action] = rest;
  if (kind === 'setup') {
    parseSetup(rest, args);
    return;
  }
  if (kind === 'status') {
    args.command = { kind: 'status' };
    for (let i = 1; i < rest.length; i++) {
      const took = takeWait(rest, i, args);
      if (took < 0) return;
      if (took > 0) {
        i += took - 1;
        continue;
      }
      if (!collectCommandFlag(rest[i] ?? '', args)) return;
    }
    return;
  }
  let i = 2;
  if (kind === 'service') {
    const parsed = z.enum(SERVICE_ACTIONS).safeParse(action);
    if (!parsed.success) {
      args.problem = `service needs one of ${SERVICE_ACTIONS.join(', ')}`;
      return;
    }
    args.command = { kind: 'service', action: parsed.data };
  } else {
    const parsed = z.enum(REMOTE_ACTIONS).safeParse(action);
    if (!parsed.success) {
      args.problem = `remote needs one of ${REMOTE_ACTIONS.join(', ')}`;
      return;
    }
    let level: string | undefined;
    let replace = false;
    let stopWork = false;
    const share: { port?: number; bindAddress?: string } = {};
    if (parsed.data === 'level') {
      level = rest[2];
      i = 3;
      if (!remotePeerLevelSchema.safeParse(level).success) {
        args.problem = `remote level needs ${REMOTE_PEER_LEVELS.join(' or ')}`;
        return;
      }
    }
    for (; i < rest.length; i++) {
      const waited = takeWait(rest, i, args);
      if (waited < 0) return;
      if (waited > 0) {
        i += waited - 1;
        continue;
      }
      if (parsed.data === 'enable') {
        const took = takeShareFlag(rest, i, args, share);
        if (took < 0) return;
        if (took > 0) {
          i += took - 1;
          continue;
        }
      }
      const value = parsed.data === 'pair' ? valueOf(rest, i, LEVEL_FLAG) : null;
      if (value !== null) {
        i += value.skip;
        level = value.value ?? '';
        if (!remotePeerLevelSchema.safeParse(level).success) {
          args.problem = `${LEVEL_FLAG} needs ${REMOTE_PEER_LEVELS.join(' or ')}`;
          return;
        }
        continue;
      }
      if (parsed.data === 'pair' && rest[i] === REPLACE_FLAG) {
        replace = true;
        continue;
      }
      if (parsed.data === 'unpair' && rest[i] === STOP_WORK_FLAG) {
        stopWork = true;
        continue;
      }
      if (!collectCommandFlag(rest[i] ?? '', args)) return;
    }
    const request = launcherRemoteRequestSchema.safeParse({
      action: parsed.data,
      ...(level === undefined ? {} : { level }),
      ...(replace ? { replace } : {}),
      ...(stopWork ? { stopWork } : {}),
      ...share,
    });
    if (!request.success) {
      args.problem = `remote ${parsed.data}: invalid arguments`;
      return;
    }
    args.command = { kind: 'remote', request: request.data };
    return;
  }
  for (; i < rest.length; i++) {
    if (!collectCommandFlag(rest[i] ?? '', args)) return;
  }
}

/** A flag after a subcommand: `--help`, else a server flag; positionals are refused. */
function collectCommandFlag(arg: string, args: LauncherArgs): boolean {
  if (arg === '--help' || arg === '-h') {
    args.help = true;
    return true;
  }
  if (!arg.startsWith('-')) {
    args.problem = `unexpected argument "${arg.slice(0, 100)}"`;
    return false;
  }
  args.serverArgv.push(arg);
  return true;
}

/**
 * `--` is skipped: pnpm 12 passes it on literally (`pnpm start -- --port=4800`), and loadConfig
 * (`parseArgs` without positionals) would reject it as an unexpected argument (WP-20a gap 2).
 */
export function parseLauncherArgs(argv: readonly string[]): LauncherArgs {
  const args: LauncherArgs = {
    printUrl: false,
    server: false,
    command: null,
    build: true,
    help: false,
    version: false,
    wait: null,
    open: null,
    autostart: false,
    installRoot: null,
    applyUpdate: null,
    problem: null,
    serverArgv: [],
  };
  const apply: ApplyFlags = { version: null, restore: false, waitPid: null, spare: null };
  // WP-107: a subcommand comes first – after the `--install-root` that start.mjs puts in front.
  const rest = argv.filter((arg) => arg !== '--');
  let start = 0;
  let rootValue: string | undefined | null = null;
  while (start < rest.length) {
    const root = valueOf(rest, start, INSTALL_ROOT_FLAG);
    if (root === null) break;
    rootValue = root.value;
    start += root.skip + 1;
  }
  if ((LAUNCHER_COMMANDS as readonly (string | undefined)[]).includes(rest[start])) {
    if (rootValue !== null && !takeInstallRoot(rootValue, args)) return args;
    parseCommand(rest.slice(start), args);
    return args;
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (args.open !== null) {
      // R5: the URI of `--open` is the last argument (see the file comment).
      args.problem = `${OPEN_FLAG} must be the last option, got "${arg.slice(0, 100)}" after it`;
      break;
    }
    if (arg === '--') continue;
    if (arg === OPEN_FLAG || arg.startsWith(`${OPEN_FLAG}=`)) {
      const value = arg === OPEN_FLAG ? argv[i + 1] : arg.slice(OPEN_FLAG.length + 1);
      if (arg === OPEN_FLAG) i += 1;
      if (value === undefined || value === '') {
        args.problem = `${OPEN_FLAG} needs a ${OPEN_LINK_FORMS} link`;
        break;
      }
      args.open = value;
      continue;
    }
    if (arg === INSTALL_ROOT_FLAG || arg.startsWith(`${INSTALL_ROOT_FLAG}=`)) {
      const value = arg === INSTALL_ROOT_FLAG ? argv[i + 1] : arg.slice(INSTALL_ROOT_FLAG.length + 1);
      if (arg === INSTALL_ROOT_FLAG) i += 1;
      if (!takeInstallRoot(value, args)) break;
      continue;
    }
    const version = valueOf(argv, i, APPLY_UPDATE_FLAG);
    if (version !== null) {
      i += version.skip;
      apply.version = version.value ?? '';
      continue;
    }
    const waitPid = valueOf(argv, i, WAIT_PID_FLAG);
    if (waitPid !== null) {
      i += waitPid.skip;
      apply.waitPid = waitPid.value ?? '';
      continue;
    }
    const spare = valueOf(argv, i, SPARE_FLAG);
    if (spare !== null) {
      i += spare.skip;
      apply.spare = spare.value ?? '';
      continue;
    }
    if (arg === RESTORE_FLAG) {
      apply.restore = true;
      continue;
    }
    const own = OWN_FLAGS[arg];
    if (own === undefined) args.serverArgv.push(arg);
    else own(args);
  }
  if (args.problem === null && args.open !== null && args.autostart) {
    args.problem = `${OPEN_FLAG} and --autostart cannot be combined`;
  }
  if (args.problem === null && args.server && (args.open !== null || args.autostart)) {
    args.problem = `--server cannot be combined with ${OPEN_FLAG} or --autostart`;
  }
  if (args.problem === null) {
    const applied = applyUpdateArgs(apply, args);
    if (typeof applied === 'string') args.problem = applied;
    else args.applyUpdate = applied;
  }
  return args;
}

/**
 * Arguments for `dist/server.js`: the resolved values, so launcher and server agree (CR-11: also
 * `--toasts`, so `parallax --toasts=off` reaches the server like `PARALLAX_TOASTS=off`; Phase 2:
 * the port from settings.json and `--system-integration`).
 */
export function serverArgsFor(
  config: Pick<
    ServerConfig,
    'home' | 'port' | 'backend' | 'logLevel' | 'validation' | 'toasts' | 'systemIntegration'
  > &
    Partial<Pick<ServerConfig, 'keyStore' | 'desktop'>>,
): string[] {
  return [
    `--home=${config.home}`,
    `--port=${String(config.port)}`,
    `--backend=${config.backend}`,
    `--log-level=${config.logLevel}`,
    `--validate=${config.validation}`,
    `--toasts=${config.toasts}`,
    `--system-integration=${config.systemIntegration}`,
    // WP-107: the opt-in of the key file (Linux) reaches the server like the other flags.
    ...(config.keyStore === 'file' ? ['--key-store=file'] : []),
    // WP-109: server mode (`--server`) keeps the server without desktop, also after an update.
    ...(config.desktop === 'off' ? ['--desktop=off'] : []),
  ];
}

/** Was a port asked for (`--port`/`PARALLAX_PORT`)? Only then a running server elsewhere gets a hint (V2-13). */
export function portRequested(serverArgv: readonly string[], env: NodeJS.ProcessEnv): boolean {
  return (
    serverArgv.some((arg) => arg === '--port' || arg.startsWith('--port=')) ||
    (env.PARALLAX_PORT ?? '') !== ''
  );
}

export const LAUNCHER_USAGE = [
  'Usage: parallax [--port=<n>] [--home=<dir>] [--backend=sdk|fake] [--log-level=<level>]',
  '                [--validate=off|log|throw] [--toasts=native|off]',
  '                [--system-integration=auto|on|off] [--no-build] [--print-url]',
  '                [--autostart] [--install-root=<dir>] [--help]',
  '                [--open <parallax://session/<id>|parallax://schedules>]',
  '       parallax --version',
  '       parallax --server [--print-url] [server options]',
  '       parallax service install|uninstall|status [server options]',
  '       parallax status [--wait=<seconds>]',
  '       parallax setup <file.json> [--force] [--check] [--wait=<seconds>]',
  '       parallax remote status|disable|cancel',
  '       parallax remote enable [--port <n>] [--bind <ipv4>]',
  '       parallax remote pair [--level control|manage] [--replace]',
  '       parallax remote unpair [--stop-work]',
  '       parallax remote level control|manage',
  '',
  'Starts the Parallax server in the background (building it first if needed) and opens a Chrome',
  'app window. If Parallax already runs, only another window is opened.',
  '  --port=<n>     server port (default: the port in the settings, else 4711; also PARALLAX_PORT)',
  '  --home=<dir>   data directory (default %LOCALAPPDATA%\\Parallax; also PARALLAX_HOME)',
  '  --backend=...  sdk (default, real claude) or fake (no tokens, for trying it out and E2E;',
  '                 also PARALLAX_BACKEND) - fake needs its own --home, never the real data',
  '                 directory',
  '  --validate=... check of outgoing data: log (default: log and drop), throw (tests), off',
  '                 (also PARALLAX_VALIDATE)',
  '  --toasts=...   native Windows toasts when no window can show a notification: native',
  '                 (default) or off (also PARALLAX_TOASTS)',
  '  --system-integration=...',
  '                 autostart shortcut and the parallax: link handler: auto (default: only the',
  '                 server on the default data directory with the real claude), on (also on',
  '                 another --home, for tests by hand), off (also PARALLAX_SYSTEM_INTEGRATION)',
  '  --no-build     do not check or rebuild dist/',
  '  --print-url    print the sign-in address (valid 60 s) instead of opening Chrome',
  '  --autostart    used by the autostart shortcut: starts the server, opens a window only if',
  '                 "open a window at logon" is on in the settings',
  '  --install-root=<dir>',
  '                 root folder of an installation (passed by its start.mjs): working folder of',
  '                 the server and the Chrome window',
  '  --open <link>  open the session of a parallax://session/<id> link, or of a session of',
  '                 another computer: parallax://session/<computer>/<id>; parallax://schedules',
  '                 [/<computer>][/<plan>] opens the plans (a click on a notification); must be',
  '                 the last option',
  '  --apply-update=<version> --wait-pid=<pid> [--restore]',
  '                 internal: started by the Parallax server to switch an installation to a',
  '                 prepared version (needs --install-root)',
  '  --server       server mode: runs the server in the foreground without a window and logs to',
  '                 the console as well (a systemd service, a computer without a desktop); with',
  '                 --print-url it prints the sign-in address (for an SSH tunnel)',
  '  --key-store=file',
  '                 Linux without a keyring or systemd-creds: keep the keys of "Several computers"',
  '                 in a file only you can read (a copy of the data folder contains them)',
  '  service ...    Linux: the systemd user service "parallax" (parallax --server): install',
  '                 (and start), uninstall, status',
  '  remote ...     "Share" of the running server from the command line: status, enable,',
  '                 disable, pair (shows the pairing code here; --level manage also allows',
  '                 settings, profiles and updates; --replace ends the coupling there is), cancel,',
  '                 unpair (--stop-work also ends all running Claude work of this computer),',
  '                 level control|manage; enable --port/--bind: port (default 4713) and IPv4',
  '                 address (default 0.0.0.0 = all) of "Share"',
  '  --version      print the version of this Parallax',
  '  status         does a server run for the data folder? Exit 0 = yes, 3 = no',
  '  setup <file>   profiles, projects, favorites, folder icons, server settings and "Share"',
  '                 from a JSON setup file (README "Einrichtung per Datei"), once per data',
  '                 folder; --force applies it again (its lists replace the existing ones),',
  '                 --check only shows what would change',
  '  --wait=<s>     status, setup, remote: wait up to <s> seconds for the server (a service',
  '                 that is still starting)',
].join('\n');
