/**
 * The launcher's command line flow (main.ts runs it with the real dependencies): arguments →
 * `loadConfig` → `runLauncher` → console messages and the exit code. Separate from main.ts so the
 * flow is unit-tested (main.ts only wires `process`).
 *
 * Exit codes: 0 = done, 2 = bad option or link (nothing started), 3 = data of a newer Parallax,
 * else 1. Phase 2: `--open <uri>` is checked with `parseHostSessionProtocolUri` BEFORE anything
 * starts (ADR-109, R5) – `parallax://session/<id>` (this computer) or, WP-81 (ADR-211), the toast of
 * a controlling computer `parallax://session/<hostId>/<id>`; the window then selects
 * `<hostId>:<id>`. WP-161: or, with `parseSchedulesProtocolUri`, a plan link
 * `parallax://schedules[/<hostId>][/<scheduleId>]` (the toast of a plan) – the window opens the dialog
 * "Plans" (`#schedules=`). `--autostart` opens a window only if `settings.autostart.openWindow` (settings
 * read-only, ADR-110).
 *
 * WP-87b: `--apply-update` branches off before `launch` into the orchestrator
 * (`runApplyUpdate`, applyUpdate.ts). Its stdout belongs to the handshake with the server
 * (update/handoff.ts): a bad option there answers `PARALLAX-APPLY-FAILED spawn`, notes go to the
 * update log.
 *
 * WP-107: `--server` (foreground, no Chrome, `--print-url` for an SSH tunnel; exit code = the
 * server's), `parallax service …` (systemd user service, systemdService.ts) and `parallax remote …`
 * (`POST /api/launcher/remote` of the running server; the pairing code only on this console).
 *
 * WP-146 (ADR-299): `--version`, `parallax status [--wait=<s>]` (exit 0 = a server runs for the data
 * folder, 3 = none), `parallax setup <file> [--force] [--check]` (setupFile.ts reads the file and its
 * pictures, `POST /api/launcher/setup` applies it; exit 1 when it was refused or stopped) and `--wait`
 * for `remote` and `setup`: up to that many seconds for a server that is still starting.
 */
import type { EntryId, HostId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import { LIMITS } from '@shared/common';
import {
  serverOrigin,
  parseHostSessionProtocolUri,
  parseSchedulesProtocolUri,
  type SchedulesTarget,
  type LauncherRemoteRequest,
  type LauncherRemoteResponse,
  type LauncherSetupRequestInput,
  type LauncherSetupResponse,
} from '@shared/http';
import {
  DEFAULT_AUTOSTART,
  FOLDER_IMAGE_EDGE_PX,
  FOLDER_IMAGE_MAX_BYTES,
  type RemoteNotice,
} from '@shared/model';
import type { SetupArea, SetupChange, SetupIssue } from '@shared/setup';
import { ConfigError, loadConfig, readSettingsFile, type ServerConfig, type SettingsPeek } from '../config';
import { APPLY_UPDATE_FLAG, handshakeLine, readyTimeoutMs } from '../update/handoff';
import type { ApplyUpdateRequest } from './applyUpdate';
import {
  LAUNCHER_USAGE,
  OPEN_LINK_FORMS,
  parseLauncherArgs,
  portRequested,
  serverArgsFor,
  type ApplyUpdateArgs,
  type LauncherArgs,
  type LauncherCommand,
  type ServiceAction,
} from './args';
import { setupMarkerPath } from '../setup/marker';
import type { LauncherRemoteResult, LauncherSetupResult } from './client';
import { LauncherError, type LauncherOptions, type LauncherResult } from './launcher';
import { loadSetupFile, type SetupFileResult } from './setupFile';

/** WP-107 `--server`: the start (like a window start, without one) and a report once it runs. */
export interface ServeRequest {
  options: LauncherOptions;
  onStarted(result: LauncherResult): void;
}

/** `existing`: a server of this home runs already (none started); `ended`: the server's exit code. */
export type ServeOutcome = { kind: 'existing'; port: number; pid: number } | { kind: 'ended'; code: number };

/** WP-107 `parallax remote …`: the answer of the running server, or none runs. */
export type RemoteCallResult = LauncherRemoteResult | { kind: 'not_running' };

/** WP-146 `parallax status`: the running server of the data folder, or none. */
export type StatusCallResult =
  { kind: 'running'; port: number; pid: number; version: string } | { kind: 'not_running' };

/** WP-146 `parallax setup …`: the answer of the running server, or none runs. */
export type SetupCallResult = LauncherSetupResult | { kind: 'not_running' };

/** WP-107 `parallax service …`. */
export interface ServiceRequest {
  action: ServiceAction;
  /** WP-146: the data folder (`install` waits for its server). */
  home: string;
  /** Flags after `--server` in the unit (`--home=…`, `--port=…`, `--key-store=file`, `--backend=fake`). */
  serverArgs: string[];
  installRoot: string | null;
}

export interface LauncherCliDeps {
  env: NodeJS.ProcessEnv;
  /** Base of a relative `--home` (default `process.cwd()`). */
  cwd?: string;
  /** One line to stdout / stderr. */
  out(line: string): void;
  fail(line: string): void;
  /** `runLauncher` with the real dependencies of `options.home`. */
  launch(options: LauncherOptions): Promise<LauncherResult>;
  /** WP-87b: `runApplyUpdate` with the real dependencies (main.ts); resolves with the exit code. */
  applyUpdate(request: ApplyUpdateRequest): Promise<number>;
  /** Default `readSettingsFile` (read-only). */
  readSettings?(home: string): SettingsPeek;
  /** WP-107 `--server` (main.ts); absent = not offered. */
  serve?(request: ServeRequest): Promise<ServeOutcome>;
  /** WP-107 `parallax remote …` against the running server of `home`. */
  remote?: (home: string, request: LauncherRemoteRequest) => Promise<RemoteCallResult>;
  /** WP-107 `parallax service …`; resolves with the exit code. */
  service?(request: ServiceRequest): Promise<number>;
  /** WP-146 `--version` (main.ts: release.json, else package.json). */
  version?: string;
  /** WP-146 `parallax status`. */
  status?: (home: string) => Promise<StatusCallResult>;
  /** WP-146 `parallax setup …` against the running server of `home`. */
  setup?: (home: string, body: LauncherSetupRequestInput) => Promise<SetupCallResult>;
  /** WP-146: reads the setup file and its pictures (default `loadSetupFile`). */
  loadSetup?: (file: string, cwd: string) => Promise<SetupFileResult>;
  /** WP-146 `--wait`: seams of the polling (default `setTimeout`, `Date.now`). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** WP-146: how often `--wait` asks again. */
export const WAIT_STEP_MS = 500;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * WP-146 `--wait`: calls `call` until it finds a server or `seconds` are over (null = once). A call that
 * finds no server changes nothing, so asking again is safe.
 */
async function untilRunning<T extends { kind: string }>(
  call: () => Promise<T>,
  seconds: number | null,
  deps: LauncherCliDeps,
): Promise<T> {
  const now = (): number => deps.now?.() ?? Date.now();
  const deadline = now() + (seconds ?? 0) * 1000;
  for (;;) {
    const result = await call();
    if (result.kind !== 'not_running' || now() >= deadline) return result;
    await (deps.sleep ?? defaultSleep)(WAIT_STEP_MS);
  }
}

/** No server for the data folder (after `--wait`, if given). */
function notRunningText(home: string, wait: number | null): string {
  return (
    `Parallax does not run for ${home}${wait === null ? '' : ` (waited ${String(wait)} s)`} - start it first ` +
    '("parallax --server" or the service), then try again.'
  );
}

/** At most this many characters of a refused link are echoed (it comes from any web page). */
const LINK_ECHO_CHARS = 120;

export async function runLauncherCli(argv: readonly string[], deps: LauncherCliDeps): Promise<number> {
  const args = parseLauncherArgs(argv);
  if (args.help) {
    deps.out(LAUNCHER_USAGE);
    return 0;
  }
  if (args.version && args.problem === null && args.command === null) {
    deps.out(deps.version ?? 'unknown');
    return 0;
  }
  if (args.problem !== null) {
    // The server waits for a handshake line: answer at once instead of letting it wait.
    if (argv.some((arg) => arg === APPLY_UPDATE_FLAG || arg.startsWith(`${APPLY_UPDATE_FLAG}=`))) {
      deps.out(handshakeLine({ kind: 'failed', reason: 'spawn' }));
    }
    deps.fail(`Invalid option: ${args.problem}\n\n${LAUNCHER_USAGE}`);
    return 2;
  }
  if (args.applyUpdate !== null && args.installRoot !== null) {
    return applyUpdateCli(args.applyUpdate, args.installRoot, args.serverArgv, deps);
  }
  let entryId: EntryId | null = null;
  let hostId: HostId | null = null;
  let schedules: SchedulesTarget | null = null;
  if (args.open !== null) {
    const session = parseHostSessionProtocolUri(args.open);
    // WP-161: a plan link (the toast of a plan) opens the dialog "Plans" instead.
    schedules = session === null ? parseSchedulesProtocolUri(args.open) : null;
    if (session === null && schedules === null) {
      deps.fail(
        `Invalid Parallax link "${args.open.slice(0, LINK_ECHO_CHARS)}" - expected ${OPEN_LINK_FORMS}. ` +
          'Nothing was started.',
      );
      return 2;
    }
    if (session !== null) ({ entryId, hostId } = session);
  }
  const loaded = loadCliConfig(args, deps);
  if (typeof loaded === 'number') return loaded;
  const config = loaded;
  if (args.command !== null) return commandCli(args.command, args, config, deps);
  const peek = (deps.readSettings ?? readSettingsFile)(config.home);
  for (const note of new Set([...config.notes, ...(peek.note === null ? [] : [peek.note])])) {
    deps.out(`Note: ${note}`);
  }
  const openWindow = args.autostart
    ? (peek.settings?.autostart.openWindow ?? DEFAULT_AUTOSTART.openWindow)
    : true;
  const options: LauncherOptions = {
    home: config.home,
    port: config.port,
    // WP-86: the server registers start.mjs of this installation (autostart, protocol, Start menu).
    serverArgs: [
      ...serverArgsFor(config),
      ...(args.installRoot === null ? [] : [`--install-root=${args.installRoot}`]),
    ],
    build: args.build,
    printUrl: args.printUrl,
    installRoot: args.installRoot,
    backend: config.backend,
    // V2-13: a port from the settings is a request too (the hint says when it takes effect).
    portExplicit: portRequested(args.serverArgv, deps.env) || (peek.settings?.port ?? null) !== null,
    entryId,
    hostId,
    schedules,
    openWindow,
  };
  // WP-109: the server of `--server` has no desktop (no console window, editor, toasts …).
  if (args.server) {
    const serverOptions: LauncherOptions =
      config.desktop === 'off'
        ? options
        : { ...options, serverArgs: [...options.serverArgs, '--desktop=off'] };
    return serverModeCli(serverOptions, config, deps);
  }
  try {
    const result = await deps.launch(options);
    deps.out(resultMessage(result, config, args.printUrl));
    return 0;
  } catch (error) {
    if (error instanceof LauncherError) {
      deps.fail(error.message);
      return error.exitCode;
    }
    deps.fail(
      `Unexpected launcher error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    return 1;
  }
}

/** loadConfig for the launcher (bad option → exit 2 with the usage). */
function loadCliConfig(args: LauncherArgs, deps: LauncherCliDeps): ServerConfig | number {
  let config: ServerConfig;
  try {
    config = loadConfig({
      argv: args.serverArgv,
      env: deps.env,
      ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
    });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    deps.fail(`Invalid option: ${error.message}\n\n${LAUNCHER_USAGE}`);
    return 2;
  }
  if (config.dev) {
    deps.fail('--dev is for "pnpm dev" (Vite + dev server); the launcher starts the built app.');
    return 2;
  }
  return config;
}

/** The launcher's last resort for an unexpected error (stack to stderr, exit 1). */
function unexpected(error: unknown, deps: LauncherCliDeps): number {
  if (error instanceof LauncherError) {
    deps.fail(error.message);
    return error.exitCode;
  }
  deps.fail(
    `Unexpected launcher error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  return 1;
}

/**
 * WP-107 `--server`: the server in the foreground without Chrome; with `--print-url` the sign-in
 * address. A server of this home that runs already is adopted on POSIX (WP-109, supervise.ts); on
 * Windows it is an error (a service must not end "fine").
 */
async function serverModeCli(
  options: LauncherOptions,
  config: ServerConfig,
  deps: LauncherCliDeps,
): Promise<number> {
  if (deps.serve === undefined) {
    deps.fail('--server is not available in this launcher.');
    return 2;
  }
  try {
    const outcome = await deps.serve({
      // The address only with --print-url; never Chrome (printUrl suppresses the window).
      options: {
        ...options,
        printUrl: true,
        openWindow: options.printUrl,
        entryId: null,
        hostId: null,
        schedules: null,
      },
      onStarted: (result) => {
        deps.out(
          `Parallax server runs on ${serverOrigin(result.port)} (PID ${String(result.pid)}, data: ${config.home}) - ` +
            'stop it with Ctrl+C.',
        );
      },
    });
    if (outcome.kind === 'existing') {
      deps.fail(
        `Parallax already runs on ${serverOrigin(outcome.port)} (PID ${String(outcome.pid)}) for ${config.home} - ` +
          '--server starts no second server. Stop the other one first.',
      );
      return 1;
    }
    return outcome.code;
  } catch (error) {
    return unexpected(error, deps);
  }
}

/** WP-107: `service …` / `remote …`. */
async function commandCli(
  command: LauncherCommand,
  args: LauncherArgs,
  config: ServerConfig,
  deps: LauncherCliDeps,
): Promise<number> {
  if (command.kind === 'service') {
    if (deps.service === undefined) {
      deps.fail('"parallax service" is not available in this launcher.');
      return 2;
    }
    try {
      return await deps.service({
        action: command.action,
        home: config.home,
        serverArgs: [
          `--home=${config.home}`,
          ...(portRequested(args.serverArgv, deps.env) ? [`--port=${String(config.port)}`] : []),
          ...(config.backend === 'fake' ? ['--backend=fake'] : []),
          ...(config.keyStore === 'file' ? ['--key-store=file'] : []),
        ],
        installRoot: args.installRoot,
      });
    } catch (error) {
      return unexpected(error, deps);
    }
  }
  if (command.kind === 'status') return statusCli(args, config, deps);
  if (command.kind === 'setup') return setupCli(command, args, config, deps);
  if (deps.remote === undefined) {
    deps.fail('"parallax remote" is not available in this launcher.');
    return 2;
  }
  const remote = deps.remote;
  let result: RemoteCallResult;
  try {
    result = await untilRunning(() => remote(config.home, command.request), args.wait, deps);
  } catch (error) {
    return unexpected(error, deps);
  }
  switch (result.kind) {
    case 'not_running':
      deps.fail(notRunningText(config.home, args.wait));
      return 1;
    case 'token_invalid':
      deps.fail('The running server rejected the launcher token (the lock file belongs to another server).');
      return 1;
    case 'failed':
      deps.fail(`No answer from the running server (${result.reason}).`);
      return 1;
    case 'refused':
      deps.fail(remoteRefusal(result.error));
      return 1;
    case 'ok':
      for (const line of remoteLines(command.request, result.response)) deps.out(line);
      return 0;
  }
}

/** WP-146 `parallax status [--wait=<s>]`: 0 = a server runs for the data folder, 3 = none. */
async function statusCli(args: LauncherArgs, config: ServerConfig, deps: LauncherCliDeps): Promise<number> {
  if (deps.status === undefined) {
    deps.fail('"parallax status" is not available in this launcher.');
    return 2;
  }
  const status = deps.status;
  let result: StatusCallResult;
  try {
    result = await untilRunning(() => status(config.home), args.wait, deps);
  } catch (error) {
    return unexpected(error, deps);
  }
  if (result.kind === 'not_running') {
    deps.out(
      args.wait === null
        ? `Parallax does not run for ${config.home}.`
        : `Parallax did not start within ${String(args.wait)} s for ${config.home}.`,
    );
    return 3;
  }
  deps.out(
    `Parallax ${result.version} runs on ${serverOrigin(result.port)} (PID ${String(result.pid)}, data: ${config.home}).`,
  );
  return 0;
}

/** WP-146 `parallax setup <file> [--force] [--check] [--wait=<s>]`. */
async function setupCli(
  command: Extract<LauncherCommand, { kind: 'setup' }>,
  args: LauncherArgs,
  config: ServerConfig,
  deps: LauncherCliDeps,
): Promise<number> {
  if (deps.setup === undefined) {
    deps.fail('"parallax setup" is not available in this launcher.');
    return 2;
  }
  const setup = deps.setup;
  let loaded: SetupFileResult;
  try {
    loaded = await (deps.loadSetup ?? ((file, cwd) => loadSetupFile(file, { cwd })))(
      command.file,
      deps.cwd ?? process.cwd(),
    );
  } catch (error) {
    return unexpected(error, deps);
  }
  if (loaded.kind === 'error') {
    for (const line of loaded.lines) deps.fail(line);
    return 1;
  }
  const { body, file } = loaded;
  let result: SetupCallResult;
  try {
    result = await untilRunning(
      () => setup(config.home, { ...body, force: command.force, check: command.check }),
      args.wait,
      deps,
    );
  } catch (error) {
    return unexpected(error, deps);
  }
  switch (result.kind) {
    case 'not_running':
      deps.fail(notRunningText(config.home, args.wait));
      return 1;
    case 'token_invalid':
      deps.fail('The running server rejected the launcher token (the lock file belongs to another server).');
      return 1;
    case 'failed':
      deps.fail(`No answer from the running server (${result.reason}).`);
      return 1;
    case 'refused':
      deps.fail(setupRefusalText(result.error));
      return 1;
    case 'ok': {
      const lines = setupLines(result.response, { file, home: config.home, force: command.force });
      for (const line of lines.out) deps.out(line);
      for (const line of lines.fail) deps.fail(line);
      return result.response.outcome === 'rejected' ? 1 : 0;
    }
  }
}

const AREA_WORDS: Readonly<Record<SetupArea, string>> = {
  profile: 'profile',
  project: 'project',
  favorite: 'favorite',
  folderIcon: 'folder icon',
  setting: 'setting',
  share: 'Share',
};

function changeLine(change: SetupChange): string {
  if (change.area === 'share') return `  "Share": ${change.key}`;
  if (change.area === 'profile' && change.action === 'set')
    return `  profile "${change.key}": becomes the default`;
  const key = change.area === 'profile' ? `"${change.key}"` : change.key;
  return `  ${AREA_WORDS[change.area]} ${key}: ${change.action}`;
}

const LIST_LIMITS: Readonly<Record<string, number>> = {
  favorites: LIMITS.favoritesMax,
  folderIcons: LIMITS.folderIconsMax,
  projects: LIMITS.projectsMax,
};

/** A finding of the server in words. */
export function setupIssueText(issue: SetupIssue): string {
  switch (issue.reason) {
    case 'path':
      return `the path is not allowed (${String(issue.issue?.params.reason ?? 'path')})`;
    case 'not_normalized':
      return 'write the folder like git shows it - without a trailing or doubled separator';
    case 'missing_folder':
      return 'the folder does not exist (yet)';
    case 'not_a_folder':
      return 'this is a file, not a folder';
    case 'not_a_repository':
      return 'no git repository here (no .git) - the settings apply once it is one';
    case 'duplicate':
      return 'the same folder twice';
    case 'image_missing':
      return 'the picture did not arrive';
    case 'image_file_too_big':
      return `the picture is larger than ${String(FOLDER_IMAGE_MAX_BYTES >> 10)} KB`;
    case 'image_not_png':
      return 'the picture is no PNG';
    case 'image_too_large':
      return `the picture is larger than ${String(FOLDER_IMAGE_EDGE_PX)} x ${String(FOLDER_IMAGE_EDGE_PX)} px`;
    case 'unknown_profile':
      return 'no profile of that name, neither in the file nor on this computer';
    case 'ambiguous_profile':
      return 'several profiles of this computer have that name - rename them in Parallax first';
    case 'shell_unavailable':
      return 'this shell does not exist on this kind of computer';
    case 'too_many':
      return `too many entries together with the existing ones (at most ${String(LIST_LIMITS[issue.field] ?? '?')})`;
    case 'role_conflict':
      return 'this computer controls other computers - remove them before it shares itself';
    case 'profile': {
      const params = Object.entries(issue.issue?.params ?? {})
        .map(([name, value]) => `${name}=${String(value)}`)
        .join(', ');
      return `profile check: ${issue.issue?.code ?? 'unknown'}${params === '' ? '' : ` (${params})`}`;
    }
    default:
      return issue.reason;
  }
}

/** What `parallax setup` prints: the changes and findings (stdout) and errors (stderr). */
export function setupLines(
  response: LauncherSetupResponse,
  context: { file: string; home: string; force: boolean },
): { out: string[]; fail: string[] } {
  const out: string[] = [];
  const fail: string[] = [];
  if (response.outcome === 'already') {
    out.push(`Parallax was set up on ${response.appliedAt ?? 'an earlier day'} - nothing changed.`);
    if (response.sameDocument === false) {
      out.push(
        `${context.file} differs from the file applied then; "parallax setup --force" applies it again ` +
          '(its lists replace the existing ones).',
      );
    }
    return { out, fail };
  }
  const heading =
    response.outcome === 'checked'
      ? `Check of ${context.file} (nothing is changed):`
      : response.outcome === 'rejected'
        ? `Setup from ${context.file} - refused:`
        : `Setup from ${context.file}${context.force ? ' (--force)' : ''}:`;
  out.push(heading);
  if (response.changes.length === 0) out.push('  (nothing to do)');
  for (const change of response.changes) out.push(changeLine(change));
  for (const issue of response.issues) {
    const line = `${issue.level === 'error' ? 'Error' : 'Warning'} ${issue.field}: ${setupIssueText(issue)}`;
    if (issue.level === 'error') fail.push(line);
    else out.push(line);
  }
  if (response.outcome === 'applied') {
    out.push(
      `Done - recorded in ${setupMarkerPath(context.home)}; later runs change nothing ` +
        '("parallax setup --force" applies the file again).',
    );
  } else if (response.outcome === 'checked') {
    out.push('Check only - nothing changed.');
  } else {
    fail.push('Nothing changed - fix the errors above and run "parallax setup" again.');
  }
  return { out, fail };
}

/** A refused `parallax remote …` in words (the codes of the settings page). */
/** A refusal of `POST /api/launcher/setup`: before the run nothing changed, while applying parts may have. */
export function setupRefusalText(error: ErrorPayload): string {
  if (error.code === 'ROUTE_NOT_FOUND') {
    return (
      'The running server does not know "parallax setup" - it is older than this launcher. Restart it ' +
      '("parallax service install" or "parallax --server") and try again. Nothing was changed.'
    );
  }
  const beforeRun =
    error.code === 'PAYLOAD_TOO_LARGE' ||
    error.code === 'ORIGIN_REJECTED' ||
    (error.code === 'VALIDATION_FAILED' && error.params.reason === 'body');
  if (beforeRun) return `The server refused the setup: ${remoteRefusal(error)} Nothing was changed.`;
  return (
    `The setup stopped: ${remoteRefusal(error)} Parts may be applied already; the setup is not ` +
    'recorded - fix it and run "parallax setup" again.'
  );
}

export function remoteRefusal(error: ErrorPayload): string {
  const reason = typeof error.params.reason === 'string' ? error.params.reason : null;
  switch (error.code) {
    case 'REMOTE_KEYSTORE_UNAVAILABLE':
      return (
        'No key store is usable on this computer: unlock a keyring, use systemd-creds (systemd 256 or newer) ' +
        'or start Parallax with --key-store=file.'
      );
    case 'REMOTE_ROLE_CONFLICT':
      return 'This computer controls other computers - remove them before it shares itself.';
    case 'VALIDATION_FAILED':
      return reason === 'not_paired'
        ? 'No computer is coupled.'
        : reason === 'paired'
          ? 'A computer is coupled. "parallax remote pair --replace" ends that coupling (it needs the new ' +
            'code to connect again) and opens a pairing window.'
          : reason === 'role'
            ? 'Sharing is off - "parallax remote enable" first.'
            : `Refused (${error.code}${reason === null ? '' : `: ${reason}`}).`;
    default:
      return `Refused (${error.code}${reason === null ? '' : `: ${reason}`}).`;
  }
}

/** A security notice of "Share" (WP-76 §B.15.7); it is confirmed in the settings page. */
function noticeLine(notice: RemoteNotice): string {
  const from = notice.address === null ? '' : ` (${notice.address})`;
  switch (notice.kind) {
    case 'misuse':
      return `Notice ${notice.at}: the coupling was ended because of misuse - ${misuseText(notice.detail)}${from}.`;
    case 'expired':
      return `Notice ${notice.at}: the coupling expired.`;
    case 'removed_remotely':
      return `Notice ${notice.at}: the other computer ended the coupling${from}.`;
    case 'address_changed':
      return `Notice ${notice.at}: the coupled computer connected from another address${from}.`;
  }
}

function misuseText(detail: string | null): string {
  switch (detail) {
    case 'wrong_secret':
      return 'its key was used with a wrong secret';
    case 'two_instances':
      return 'it was used by two programs at the same time';
    case 'reported':
      return 'the other computer reported a copy of itself';
    default:
      return 'unknown';
  }
}

/** What `parallax remote …` prints for an answer (the pairing code only here). */
export function remoteLines(request: LauncherRemoteRequest, response: LauncherRemoteResponse): string[] {
  const lines: string[] = [];
  if (request.action === 'pair' && response.code !== null) {
    lines.push(`Pairing code: ${response.code}`);
    lines.push(
      `Valid until ${response.expiresAt ?? 'unknown'} - enter it on the controlling computer ` +
        '(Settings > Several computers > Add computer).',
    );
    lines.push(
      request.level === 'manage'
        ? 'Level: manage - it may also change settings, profiles and updates of this computer.'
        : 'Level: control - sessions, files and the terminal.',
    );
  }
  const state = response.remoteAccess;
  if (state === null) {
    lines.push('Sharing is off on this computer.');
    return lines;
  }
  lines.push(
    state.listening
      ? `Sharing is on - listening on port ${String(state.port ?? 0)}.`
      : `Sharing is on but not listening${state.error === null ? '' : ` (${state.error.code})`}.`,
  );
  lines.push(
    `Computer: ${state.hostName}; addresses: ${state.addresses.length === 0 ? 'none found' : state.addresses.join(', ')}.`,
  );
  lines.push(
    state.peer === null
      ? 'Not coupled.'
      : `Coupled with ${state.peer.name} (level ${state.peer.level}, since ${state.peer.pairedAt})` +
          `${state.peer.connected ? ', connected' : ''}.`,
  );
  if (state.peer !== null && state.peer.validity === 'clock') {
    lines.push('It is refused: the clock of this computer is behind the time of the coupling.');
  } else if (state.peer !== null && state.peer.validity !== 'valid') {
    lines.push('The coupling has expired - pair again.');
  } else if (state.peer !== null && state.peer.expiresAt !== null) {
    lines.push(
      `The coupling ends on ${state.peer.expiresAt} (90 days after the pairing, 30 days without a connection).`,
    );
  }
  for (const notice of state.notices) lines.push(noticeLine(notice));
  if (state.pairingExpiresAt !== null && request.action !== 'pair') {
    lines.push(`A pairing window is open until ${state.pairingExpiresAt}.`);
  }
  for (const check of state.checks) {
    if (check.status !== 'ok') lines.push(`Check ${check.id}: ${check.status}.`);
  }
  if (state.unseenRejected > 0)
    lines.push(`Rejected attempts since last seen: ${String(state.unseenRejected)}.`);
  return lines;
}

/** `--apply-update`: the server configuration like a normal start, then the orchestrator. */
async function applyUpdateCli(
  apply: ApplyUpdateArgs,
  installRoot: string,
  serverArgv: readonly string[],
  deps: LauncherCliDeps,
): Promise<number> {
  const refuse = (message: string): number => {
    deps.out(handshakeLine({ kind: 'failed', reason: 'spawn' }));
    deps.fail(message);
    return 2;
  };
  let config: ServerConfig;
  try {
    config = loadConfig({
      argv: [...serverArgv],
      env: deps.env,
      ...(deps.cwd === undefined ? {} : { cwd: deps.cwd }),
    });
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    return refuse(`Invalid option: ${error.message}`);
  }
  if (config.dev) return refuse('--dev cannot be combined with --apply-update.');
  try {
    return await deps.applyUpdate({
      ...apply,
      installRoot,
      home: config.home,
      port: config.port,
      // Like a normal start of a package (WP-86): the new version gets the same flags.
      serverArgs: [...serverArgsFor(config), `--install-root=${installRoot}`],
      backend: config.backend,
      readyTimeoutMs: readyTimeoutMs(deps.env),
      toasts: config.toasts,
      notes: config.notes,
    });
  } catch (error) {
    // runApplyUpdate never throws; this is the last resort (stderr, not the handshake pipe).
    deps.fail(
      `Unexpected orchestrator error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    return 1;
  }
}

function resultMessage(result: LauncherResult, config: ServerConfig, printUrl: boolean): string {
  const origin = serverOrigin(result.port);
  if (!result.window) {
    return result.mode === 'started'
      ? `Parallax runs on ${origin} (PID ${String(result.pid)}, data: ${config.home}) - no window (autostart).`
      : `Parallax already runs on ${origin} - no window (autostart).`;
  }
  return result.mode === 'started'
    ? `Parallax runs on ${origin} (PID ${String(result.pid)}, data: ${config.home}).`
    : `Parallax already runs on ${origin} - ${printUrl ? 'new sign-in code above' : 'opened another window'}.`;
}
