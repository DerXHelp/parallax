/**
 * Installing a package into an installation root and switching versions (WP-86, docs/wp/WP-83.md
 * §8.3 and §7):
 *
 * 1. `release.json` of the package: Ed25519 signature (keys of THIS code – the installed version's
 *    after a hand-over), schema, Node version (`minNode`, with minor and patch).
 * 2. The unpacked package: only plain files (no links, junctions, hardlinks, data streams, names
 *    that differ only in case, non-ASCII names) and exactly the files of release.json with their
 *    SHA-256 – a foreign file aborts.
 * 3. Copy exactly the listed files into `versions\.staging-<v>-…` (content only: no data streams,
 *    no mark of the web) and check the copy again; the Agent SDK joins it (install/sdk.ts, checked
 *    against the signed `integrity`); everything is flushed to the disk (WP-167: before current.json
 *    can name it); then rename to `versions\<v>`. An intact `versions\<v>` (same
 *    release.json, every file, the SDK) is kept as is.
 * 4. Root files (`start.mjs`, `parallax.cmd` from the version's `root\` or the own templates,
 *    `parallax.ico`; only when changed), `current.json` (`previous` = the version before), the
 *    Start menu shortcut, the cleanup (versions.ts). Linux (WP-108): `parallax` (POSIX sh, mode
 *    755) and `parallax.svg` instead of the `.cmd` and the `.ico`, and the `parallax` command in
 *    `~/.local/bin` (install/command.ts).
 *
 * The parts are shared with the update (WP-87, docs/wp/WP-87.md §1.9): `stageVersion` = steps 1–3
 * without switching, `switchVersion`/`restoreCurrent` = the root files and current.json of step 4
 * and their way back, `verifyVersion` = the full check of an installed version folder.
 *
 * A running Parallax does not stop the installation: its version folder stays untouched (the
 * cleanup protects it) and the caller tells the user to restart.
 */
import { chmod, mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { compareVersions } from '@shared/version';
import { toError } from '../lib/async';
import { withFsRetry, writeFileAtomic } from '../lib/fs';
import { fsErrorCode } from '../lib/paths';
import { comparePackageFiles, sha256File, walkPackage, type PackageFile } from '../launcher/packageFiles';
import {
  AGENT_SDK_PACKAGE,
  RELEASE_FILE,
  RELEASE_PUBLIC_KEYS,
  RELEASE_SIGNATURE_FILE,
  releaseInfoSchema,
  schemasDiffer,
  verifyReleaseSignature,
  type ReleaseInfo,
} from '../launcher/release';
import { SCRIPT_MODE, type CommandResult } from './command';
import {
  CACHE_DIR,
  CURRENT_FILE,
  DOWNLOADS_DIR,
  InstallError,
  PACKAGE_ROOT_DIR,
  START_SCRIPT,
  STAGING_PREFIX,
  TRASH_PREFIX,
  VERSIONS_DIR,
  assertNotRealUserFolder,
  iconFile,
  readCurrent,
  startCommandFile,
  versionDir,
  writeCurrent,
  type CurrentFile,
  type InstallErrorReason,
} from './layout';
import { SdkError } from './sdk';
import {
  cleanupVersions,
  folderStamp,
  listInstalledVersions,
  versionOfBuild,
  type CleanupResult,
} from './versions';

/** What the SDK step gets (install/sdk.ts `provideSdk` without its seams). */
export interface SdkRequest {
  spec: ReleaseInfo['sdk'];
  /** `<staging>\node_modules\@anthropic-ai\claude-agent-sdk` (missing). */
  target: string;
  cacheDir: string;
  tempDir: string;
  tarball?: string;
  registry?: string;
}

export interface InstallDeps {
  /** Puts the checked Agent SDK into `request.target`; resolves with where it came from. */
  provideSdk: (request: SdkRequest) => Promise<string>;
  /** Creates or refreshes the Start menu shortcut on `<root>\start.mjs`: null = done, else why not. */
  startMenu: (root: string) => Promise<string | null>;
  /**
   * Linux (WP-108): writes the `parallax` command (`~/.local/bin/parallax`, install/command.ts) for
   * `root`. Missing (Windows, tests) = no command.
   */
  command?: (root: string) => Promise<CommandResult>;
  /** Build id of the server running on the data directory (lock file + health), or null. */
  runningBuildId: () => Promise<string | null>;
  /** One line for the user. */
  log: (line: string) => void;
  now?: () => Date;
  /** Test seam (default `syncTree`). */
  syncTree?: (dir: string) => Promise<void>;
}

export interface InstallOptions {
  /** The unpacked package (release.json, dist/, node_modules/ …). */
  packageDir: string;
  root: string;
  /** `--sdk-tarball`: the SDK from this file only (checked the same way). */
  sdkTarball?: string;
  /** `--registry`: the registry for the SDK download. */
  registry?: string;
  /** `--allow-downgrade` (see `assertDowngradeAllowed`). */
  allowDowngrade?: boolean;
  /** Test seam: release keys (default `RELEASE_PUBLIC_KEYS`). */
  keys?: readonly string[];
  /** Test seam (default `process.versions.node`). */
  nodeVersion?: string;
}

export interface InstallResult {
  version: string;
  previous: string | null;
  /** `versions\<v>` was intact and kept (nothing copied, no SDK step). */
  reused: boolean;
  /** Version of a running server, when it is not the installed one (restart needed). */
  runningOther: string | null;
  /** The server runs, but its build is no installed version (e.g. from a checkout). */
  runningForeign: boolean;
  cleanup: CleanupResult;
  /** Why the Start menu shortcut is missing, or null. */
  startMenuProblem: string | null;
  /** Linux: the `parallax` command (written or why not); null without that step (Windows). */
  command: CommandResult | null;
}

const SDK_PREFIX = `node_modules/${AGENT_SDK_PACKAGE}/`.toLowerCase();
const COPY_CONCURRENCY = 16;

const sdkPackageSchema = z.object({ name: z.string(), version: z.string() });

/**
 * The reason of a failed installation step (WP-87 maps it to an update error code):
 * `InstallError.reason`, `sdk` for an `SdkError` of the SDK step, else `io`.
 */
export function installErrorReason(error: unknown): InstallErrorReason {
  if (error instanceof InstallError) return error.reason;
  if (error instanceof SdkError) return 'sdk';
  return 'io';
}

/** release.json + signature of `dir`, checked with `keys`. */
export async function readSignedRelease(
  dir: string,
  keys: readonly string[] = RELEASE_PUBLIC_KEYS,
): Promise<{ release: ReleaseInfo; bytes: Buffer }> {
  const file = path.join(dir, RELEASE_FILE);
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (error) {
    const missing = fsErrorCode(error) === 'ENOENT';
    throw new InstallError(
      missing
        ? `${file} is missing - is ${dir} an unpacked Parallax package?`
        : `${file} could not be read: ${toError(error).message}`,
      { cause: error, reason: missing ? 'files' : 'io' },
    );
  }
  let signature: string;
  try {
    signature = await readFile(path.join(dir, RELEASE_SIGNATURE_FILE), 'utf8');
  } catch (error) {
    throw new InstallError(
      `${RELEASE_SIGNATURE_FILE} is missing in ${dir} - only signed release packages can be installed`,
      { cause: error, reason: 'signature' },
    );
  }
  if (!verifyReleaseSignature(bytes, signature, keys)) {
    throw new InstallError(
      `${file}: invalid signature - the package was changed or is no Parallax release. ` +
        'Download it again from the Parallax releases on GitHub.',
      { reason: 'signature' },
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new InstallError(`${file} is not valid JSON`, { cause: error, reason: 'files' });
  }
  const parsed = releaseInfoSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InstallError(`${file} is invalid: ${z.prettifyError(parsed.error)}`, { reason: 'files' });
  }
  return { release: parsed.data, bytes };
}

/** Throws unless `nodeVersion` is at least `release.minNode`. */
export function checkNodeVersion(release: ReleaseInfo, nodeVersion: string = process.versions.node): void {
  if ((compareVersions(nodeVersion, release.minNode) ?? -1) < 0) {
    throw new InstallError(
      `Parallax ${release.version} needs Node.js ${release.minNode} or newer, this is ${nodeVersion}. ` +
        'Update Node.js (https://nodejs.org/) and start the installation again.',
      { reason: 'node' },
    );
  }
}

interface FileProgress {
  signal?: AbortSignal | undefined;
  /** First with `done = 0`, then after each file. */
  onFile?: ((done: number, total: number) => void) | undefined;
}

/** `rel` → SHA-256 of every file (in list order; like packageFiles `hashFiles`, with progress). */
async function hashListed(
  dir: string,
  files: readonly PackageFile[],
  progress: FileProgress,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  progress.onFile?.(0, files.length);
  let done = 0;
  for (const file of files) {
    progress.signal?.throwIfAborted();
    out[file.rel] = await sha256File(path.join(dir, ...file.rel.split('/')));
    progress.onFile?.(++done, files.length);
  }
  return out;
}

/** Throws unless `dir` holds exactly the files of release.json (`skipSdk`: the SDK folder is ignored). */
async function checkFiles(
  dir: string,
  release: ReleaseInfo,
  what: string,
  skipSdk: boolean,
  progress: FileProgress = {},
): Promise<number> {
  const walk = await walkPackage(dir);
  const files = skipSdk
    ? walk.files.filter((file) => !file.rel.toLowerCase().startsWith(SDK_PREFIX))
    : walk.files;
  const problems = comparePackageFiles(
    { files, problems: walk.problems },
    await hashListed(dir, files, progress),
    release.files,
    [RELEASE_FILE, RELEASE_SIGNATURE_FILE],
  );
  if (problems.length > 0) {
    const shown = problems.slice(0, 20).join('\n  ');
    const more = problems.length > 20 ? `\n  ... and ${String(problems.length - 20)} more` : '';
    throw new InstallError(`${what} does not match release.json:\n  ${shown}${more}`, { reason: 'files' });
  }
  return Object.keys(release.files).length;
}

/** The files a copy of the package holds: the listed ones, release.json and its signature. */
function copiedFiles(release: ReleaseInfo): string[] {
  return [...Object.keys(release.files), RELEASE_FILE, RELEASE_SIGNATURE_FILE];
}

/**
 * `work` for every item, at most `limit` at a time. The first failure stops every worker; it is
 * thrown once all of them have stopped (so the caller can remove the folder).
 */
async function forEachLimited<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = items.values();
  const state: { failure: Error | null } = { failure: null };
  const worker = async (): Promise<void> => {
    for (const item of queue) {
      try {
        await work(item);
      } catch (error) {
        state.failure ??= toError(error);
      }
      if (state.failure !== null) return;
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  if (state.failure !== null) throw state.failure;
}

/** Copies exactly the listed files (content only), a few at a time. */
async function copyListed(
  from: string,
  to: string,
  release: ReleaseInfo,
  progress: FileProgress,
): Promise<void> {
  const rels = copiedFiles(release);
  let done = 0;
  progress.onFile?.(0, rels.length);
  await forEachLimited(rels, COPY_CONCURRENCY, async (rel) => {
    progress.signal?.throwIfAborted();
    const parts = rel.split('/');
    const target = path.join(to, ...parts);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, await readFile(path.join(from, ...parts)));
    progress.onFile?.(++done, rels.length);
  });
}

/** Throws (`sdk`) unless the Agent SDK in `dir` has the name and version of release.json. */
async function checkSdk(dir: string, release: ReleaseInfo): Promise<void> {
  const file = path.join(dir, 'node_modules', ...AGENT_SDK_PACKAGE.split('/'), 'package.json');
  let sdk: z.infer<typeof sdkPackageSchema>;
  try {
    sdk = sdkPackageSchema.parse(JSON.parse(await readFile(file, 'utf8')));
  } catch (error) {
    throw new InstallError(`The Agent SDK in ${dir} is missing or damaged (${file}).`, {
      cause: error,
      reason: 'sdk',
    });
  }
  if (sdk.name !== release.sdk.name || sdk.version !== release.sdk.version) {
    throw new InstallError(
      `The Agent SDK in ${dir} is ${sdk.name} ${sdk.version}, release.json names ${release.sdk.name} ` +
        `${release.sdk.version}.`,
      { reason: 'sdk' },
    );
  }
}

/** Is `dir` an intact installation of exactly this release (same release.json bytes, files, SDK)? */
async function isIntact(
  dir: string,
  bytes: Buffer,
  release: ReleaseInfo,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  try {
    if (!(await readFile(path.join(dir, RELEASE_FILE))).equals(bytes)) return false;
    await checkSdk(dir, release);
    await checkFiles(dir, release, dir, true, { signal });
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

/**
 * Flushes every file below `dir` (and, on POSIX, the folders) to the disk: a power loss after the
 * switch must not leave a version folder with empty files that current.json names.
 */
export async function syncTree(dir: string): Promise<void> {
  const flush = async (target: string, flags: string): Promise<void> => {
    const handle = await withFsRetry(() => open(target, flags));
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  };
  const folders = [dir];
  const files: string[] = [];
  for (let folder = folders[0], at = 0; folder !== undefined; folder = folders[++at]) {
    for (const item of await readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, item.name);
      if (item.isDirectory()) folders.push(full);
      else if (item.isFile()) files.push(full);
    }
  }
  await forEachLimited(files, COPY_CONCURRENCY, (file) => flush(file, 'r+'));
  // Windows cannot flush a folder; NTFS journals its entries itself.
  if (process.platform !== 'win32') for (const folder of folders.reverse()) await flush(folder, 'r');
}

/**
 * `staging` becomes `target`; an existing (damaged) `target` goes to the trash first – and comes
 * back when the second rename fails: the version current.json may name is never just gone.
 */
export async function moveIntoPlace(
  staging: string,
  target: string,
  now: Date,
  move: (from: string, to: string) => Promise<void> = (from, to) => withFsRetry(() => rename(from, to)),
): Promise<void> {
  const trash = path.join(
    path.dirname(target),
    `${TRASH_PREFIX}${folderStamp(now)}-${path.basename(target)}`,
  );
  let trashed = false;
  try {
    await move(target, trash);
    trashed = true;
  } catch (error) {
    if (fsErrorCode(error) !== 'ENOENT') {
      throw new InstallError(
        `${target} is in use - stop Parallax ("Stop server" in the menu) and install again`,
        { cause: error, reason: 'in_use' },
      );
    }
  }
  try {
    await move(staging, target);
  } catch (error) {
    let kept = '';
    if (trashed) {
      try {
        await move(trash, target);
      } catch {
        kept = ` (the version folder before is ${trash})`;
      }
    }
    throw new InstallError(
      `${target} could not be put in place: ${toError(error).message}${kept} - install again`,
      { cause: error },
    );
  }
  if (trashed) await rm(trash, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}

/** Writes `file` only when its content differs (atomic). */
async function writeIfChanged(file: string, data: Buffer | string): Promise<void> {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  try {
    if ((await readFile(file)).equals(bytes)) return;
  } catch {
    // missing: write it
  }
  await writeFileAtomic(file, bytes);
}

/** Content of `file`, or null when it (or its folder) does not exist; other failures throw. */
async function readIfThere(file: string): Promise<Buffer | null> {
  try {
    return await withFsRetry(() => readFile(file));
  } catch (error) {
    const code = fsErrorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw new InstallError(`${file} could not be read: ${toError(error).message}`, { cause: error });
  }
}

/**
 * start.mjs and the start script of the platform (`parallax.cmd`, Linux `parallax` with mode 755)
 * copied from `versions\<v>\root\` – the signed files of the package (scripts/release-pack.ts
 * writes them from install/templates.ts, release.json lists them; every package since 2.0.0 has
 * them) – and the icon of the platform (`parallax.ico`, Linux `parallax.svg`; from the version
 * folder, when it has one). ADR-326: no script text is generated here – a script that writes batch
 * and shell files from embedded text is what virus scanners take for a dropper. A version without
 * its root files is refused before anything is written.
 */
export async function writeRootFiles(
  root: string,
  version: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const own = path.join(versionDir(root, version), PACKAGE_ROOT_DIR);
  const command = startCommandFile(platform);
  const packaged = async (name: string): Promise<Buffer> => {
    const bytes = await readIfThere(path.join(own, name));
    if (bytes === null) {
      throw new InstallError(
        `${PACKAGE_ROOT_DIR}/${name} is missing in version ${version} - install Parallax again from its package.`,
      );
    }
    return bytes;
  };
  const startScript = await packaged(START_SCRIPT);
  const startCommand = await packaged(command);
  await writeIfChanged(path.join(root, START_SCRIPT), startScript);
  const commandFile = path.join(root, command);
  await writeIfChanged(commandFile, startCommand);
  if (platform !== 'win32') await chmod(commandFile, SCRIPT_MODE);
  const icon = iconFile(platform);
  let bytes: Buffer | null = null;
  try {
    bytes = await readFile(path.join(versionDir(root, version), icon));
  } catch {
    // a package without an icon: the shortcut shows node's
  }
  if (bytes !== null) await writeIfChanged(path.join(root, icon), bytes);
}

/** current.json, or null when it is missing or damaged (logged). */
async function currentOrNull(root: string, log: (line: string) => void): Promise<CurrentFile | null> {
  try {
    return await readCurrent(root);
  } catch (error) {
    log(`Note: ${toError(error).message} - it is written again.`);
    return null;
  }
}

/** release.json of an installed version (not checked against a signature: see `verifyVersion`). */
async function readInstalledRelease(root: string, version: string): Promise<ReleaseInfo> {
  const file = path.join(versionDir(root, version), RELEASE_FILE);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    throw new InstallError(`${file} could not be read: ${toError(error).message}`, {
      cause: error,
      reason: 'files',
    });
  }
  const parsed = releaseInfoSchema.safeParse(raw);
  if (!parsed.success) {
    throw new InstallError(`${file} is invalid: ${z.prettifyError(parsed.error)}`, { reason: 'files' });
  }
  if (parsed.data.version !== version) {
    throw new InstallError(`${file} names version ${parsed.data.version}, not ${version}`, {
      reason: 'files',
    });
  }
  return parsed.data;
}

/** Root files and current.json for `version`. */
async function pointTo(root: string, version: string, previous: string | null): Promise<void> {
  await readInstalledRelease(root, version);
  await writeRootFiles(root, version);
  await writeCurrent(root, { schemaVersion: 1, version, previous });
}

/** The running server's version among the installed ones (see InstallResult). */
async function runningState(
  root: string,
  installedVersion: string,
  deps: InstallDeps,
): Promise<{ running: string | null; runningOther: string | null; runningForeign: boolean }> {
  const buildId = await deps.runningBuildId();
  const running = versionOfBuild(await listInstalledVersions(root), buildId);
  return {
    running,
    runningOther: running !== null && running !== installedVersion ? running : null,
    runningForeign: buildId !== null && running === null,
  };
}

/** The steps of `stageVersion`, in this order: check the package, copy and check the copy, the SDK. */
export type StageStep = 'check' | 'copy' | 'sdk';

export interface StageOptions extends InstallOptions {
  /** Aborts between files and steps (throws the signal's reason); the staging folder is removed. */
  signal?: AbortSignal;
  /**
   * Progress per file (the caller throttles): `check` = files of the package hashed, `copy` = files
   * copied and then hashed again in the copy (total = twice the copied files), `sdk` = 0 or 1 of 1.
   * An intact version folder (`reused`) reports only `check`.
   */
  onProgress?: (step: StageStep, done: number, total: number) => void;
}

export interface StageResult {
  release: ReleaseInfo;
  /** The bytes of release.json (signed). */
  bytes: Buffer;
  /** `versions\<v>`. */
  dir: string;
  /** `versions\<v>` was intact and kept (nothing copied, no SDK step). */
  reused: boolean;
}

export type StageDeps = Pick<InstallDeps, 'provideSdk' | 'log' | 'now' | 'syncTree'>;

/**
 * Steps 1–3 without switching (docs/wp/WP-87.md §1.9): signature, Node version, the package's
 * files, copy into `versions\.staging-…`, check of the copy, the SDK, rename to `versions\<v>` – or
 * an intact `versions\<v>` is kept. current.json and the root files stay as they are.
 */
export async function stageVersion(options: StageOptions, deps: StageDeps): Promise<StageResult> {
  const now = deps.now ?? (() => new Date());
  const { root, signal } = options;
  const report = options.onProgress ?? (() => undefined);
  assertNotRealUserFolder(root);
  signal?.throwIfAborted();
  const { release, bytes } = await readSignedRelease(options.packageDir, options.keys);
  checkNodeVersion(release, options.nodeVersion);
  deps.log(`Installing Parallax ${release.version} into ${root} ...`);
  const count = await checkFiles(options.packageDir, release, options.packageDir, false, {
    signal,
    onFile: (done, total) => {
      report('check', done, total);
    },
  });
  deps.log(`Package checked: signature and ${String(count)} files.`);

  const versions = path.join(root, VERSIONS_DIR);
  await mkdir(versions, { recursive: true });
  const dir = versionDir(root, release.version);
  if (await isIntact(dir, bytes, release, signal)) {
    deps.log(`Parallax ${release.version} is already installed and intact - kept.`);
    return { release, bytes, dir, reused: true };
  }
  const staging = path.join(
    versions,
    `${STAGING_PREFIX}${release.version}-${folderStamp(now())}-${String(process.pid)}`,
  );
  const copies = copiedFiles(release).length;
  try {
    await copyListed(options.packageDir, staging, release, {
      signal,
      onFile: (done) => {
        report('copy', done, copies * 2);
      },
    });
    await checkFiles(staging, release, `The copy in ${staging}`, false, {
      signal,
      onFile: (done) => {
        report('copy', copies + Math.min(done, copies), copies * 2);
      },
    });
    signal?.throwIfAborted();
    report('sdk', 0, 1);
    const source = await deps.provideSdk({
      spec: release.sdk,
      target: path.join(staging, 'node_modules', ...AGENT_SDK_PACKAGE.split('/')),
      cacheDir: path.join(root, CACHE_DIR),
      tempDir: path.join(root, DOWNLOADS_DIR),
      ...(options.sdkTarball === undefined ? {} : { tarball: options.sdkTarball }),
      ...(options.registry === undefined ? {} : { registry: options.registry }),
    });
    deps.log(`Agent SDK ${release.sdk.version}: checked against release.json (${source}).`);
    report('sdk', 1, 1);
    await (deps.syncTree ?? syncTree)(staging);
    signal?.throwIfAborted();
    await moveIntoPlace(staging, dir, now());
  } finally {
    await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
  return { release, bytes, dir, reused: false };
}

export interface SwitchOptions {
  /**
   * current.json `previous`. Default: the version current.json named before – or, when that is
   * `version` already, its `previous`.
   */
  previous?: string | null;
  /** Gets the note about a damaged current.json. */
  log: (line: string) => void;
}

export interface SwitchResult {
  previous: string | null;
  /** current.json before the switch (null: missing or damaged) – for `restoreCurrent`. */
  before: CurrentFile | null;
}

/**
 * Switches the root to the installed `version`: the root files (`writeRootFiles`) and current.json.
 * Nothing is checked beyond release.json of the version (`verifyVersion` does the full check).
 */
export async function switchVersion(
  root: string,
  version: string,
  options: SwitchOptions,
): Promise<SwitchResult> {
  assertNotRealUserFolder(root);
  const before = await currentOrNull(root, options.log);
  const previous =
    options.previous !== undefined
      ? options.previous
      : before === null
        ? null
        : before.version !== version
          ? before.version
          : before.previous;
  await pointTo(root, version, previous);
  return { previous, before };
}

/**
 * The way back of `switchVersion`: current.json as it was (written like the installer writes it,
 * so a file of the installer comes back byte for byte; `null` = there was none: it is deleted),
 * then the root files of that version. current.json first: it decides what start.mjs loads.
 */
export async function restoreCurrent(root: string, before: CurrentFile | null): Promise<void> {
  assertNotRealUserFolder(root);
  if (before === null) {
    await withFsRetry(() => rm(path.join(root, CURRENT_FILE), { force: true }));
    return;
  }
  await writeCurrent(root, before);
  await readInstalledRelease(root, before.version);
  await writeRootFiles(root, before.version);
}

/**
 * Full check of `versions\<version>` (before switching to a prepared version, docs/wp/WP-87.md
 * §2.2): signature of its release.json with `keys`, its version, every listed file with its hash
 * (no file too many), name and version of the Agent SDK. Throws `InstallError` (`signature`,
 * `files`, `sdk`, `io`); returns the release.
 */
export async function verifyVersion(
  root: string,
  version: string,
  keys: readonly string[] = RELEASE_PUBLIC_KEYS,
): Promise<ReleaseInfo> {
  assertNotRealUserFolder(root);
  const dir = versionDir(root, version);
  const { release } = await readSignedRelease(dir, keys);
  if (release.version !== version) {
    throw new InstallError(`${dir}: release.json names version ${release.version}`, { reason: 'files' });
  }
  await checkSdk(dir, release);
  await checkFiles(dir, release, dir, true);
  return release;
}

/**
 * Why the installed `version` cannot install a package or start (WP-167), or null: every listed file
 * with its hash and `<root>\start.mjs` as that version ships it. The Agent SDK does not count (an
 * installer runs without it) and neither does the signature: this only decides WHO installs – a
 * package always is checked against the release keys.
 */
export async function installedProblem(root: string, version: string): Promise<string | null> {
  try {
    const dir = versionDir(root, version);
    await checkFiles(dir, await readInstalledRelease(root, version), dir, true);
    const packaged = await readIfThere(path.join(dir, PACKAGE_ROOT_DIR, START_SCRIPT));
    const used = await readIfThere(path.join(root, START_SCRIPT));
    if (used === null || (packaged !== null && !used.equals(packaged))) {
      return `${path.join(root, START_SCRIPT)} is missing or changed`;
    }
    return null;
  } catch (error) {
    return toError(error).message;
  }
}

/**
 * Throws when `target` is older than the current version and stores its data in another format (or
 * the current version is too damaged to tell): it could drop fields or set files aside (WP-83 §9.4).
 * The way back with the data of before is "Back to …" in the app; `allowed` = `--allow-downgrade`.
 */
async function assertDowngradeAllowed(
  root: string,
  target: Pick<ReleaseInfo, 'version' | 'schemas'>,
  allowed: boolean,
): Promise<void> {
  if (allowed) return;
  const current = await readCurrent(root).catch(() => null);
  if (current === null || (compareVersions(target.version, current.version) ?? 0) >= 0) return;
  const release = await readInstalledRelease(root, current.version).catch(() => null);
  if (release !== null && !schemasDiffer(target.schemas, release.schemas)) return;
  throw new InstallError(
    `Parallax ${target.version} is older than the installed ${current.version} and stores its data in another ` +
      'format: settings and sessions written since then could be lost. To go back with a backup of your data, ' +
      `use "Updates" in the settings of Parallax. To switch anyway: "${path.join(root, startCommandFile())}" ` +
      '--use <version> or --install <unpacked package> with --allow-downgrade.',
  );
}

export async function installPackage(options: InstallOptions, deps: InstallDeps): Promise<InstallResult> {
  const now = deps.now ?? (() => new Date());
  const root = options.root;
  assertNotRealUserFolder(root);
  const { release: target } = await readSignedRelease(options.packageDir, options.keys);
  await assertDowngradeAllowed(root, target, options.allowDowngrade === true);
  const { release, reused } = await stageVersion(options, deps);
  const { previous } = await switchVersion(root, release.version, { log: deps.log });
  const startMenuProblem = await deps.startMenu(root);
  const command = deps.command === undefined ? null : await deps.command(root);
  const state = await runningState(root, release.version, deps);
  const cleanup = await cleanupVersions(root, [release.version, previous, state.running], now());
  return {
    version: release.version,
    previous,
    reused,
    runningOther: state.runningOther,
    runningForeign: state.runningForeign,
    cleanup,
    startMenuProblem,
    command,
  };
}

export interface UseResult {
  version: string;
  previous: string | null;
  /** It was the current version already. */
  unchanged: boolean;
  runningOther: string | null;
}

/**
 * `--use <version>`: switches current.json to an installed version (its release.json and SDK must
 * be there; the files were checked when it was installed).
 */
export async function useVersion(
  root: string,
  version: string,
  deps: InstallDeps,
  options: { allowDowngrade?: boolean } = {},
): Promise<UseResult> {
  assertNotRealUserFolder(root);
  const installed = await listInstalledVersions(root);
  const entry = installed.find((item) => item.version === version && item.buildId !== null);
  const sdkPackage = path.join(
    versionDir(root, version),
    'node_modules',
    ...AGENT_SDK_PACKAGE.split('/'),
    'package.json',
  );
  let sdkThere = true;
  try {
    await readFile(sdkPackage);
  } catch {
    sdkThere = false;
  }
  if (entry === undefined || !sdkThere) {
    const list = installed.map((item) => item.version).join(', ') || 'none';
    throw new InstallError(
      `Parallax ${version} is not installed (completely) in ${root}. Installed: ${list}.`,
      { reason: 'files' },
    );
  }
  const old = await currentOrNull(root, deps.log);
  const state = await runningState(root, version, deps);
  if (old?.version === version) {
    return { version, previous: old.previous, unchanged: true, runningOther: state.runningOther };
  }
  await assertDowngradeAllowed(
    root,
    await readInstalledRelease(root, version),
    options.allowDowngrade === true,
  );
  const previous = old?.version ?? null;
  await pointTo(root, version, previous);
  await deps.startMenu(root);
  return { version, previous, unchanged: false, runningOther: state.runningOther };
}
