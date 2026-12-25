/**
 * Which programs may be started and under which path (split from process.ts in WP-167): the checks and
 * helpers that starting, ending and GUI programs share. Rules: process.ts.
 */
import path from 'node:path';
import { POSIX_PATHS, windowsPathIssue } from '@shared/paths';
import { isSpawnableIfPresent, posixSystemTool } from './executables';
import { fsErrorCode } from './paths';

export interface RunFileResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** `code` of a Node system error (ENOENT, ESRCH, EPERM …); same rule as `fsErrorCode` (lib/paths.ts). */
export function errnoCode(error: unknown): string | undefined {
  return fsErrorCode(error) ?? undefined;
}

/**
 * Throws a TypeError unless `file` can be started safely without a shell (R1-04):
 * - Windows: an absolute, safe path (`@shared/paths`: no relative/drive-relative, UNC, device or
 *   ADS path) ending in `.exe`. Bare names (`git`, `explorer.exe`) are refused – libuv would look
 *   in the child's cwd before the PATH unless `NoDefaultCurrentDirectoryInExePath` is set.
 *   `.cmd`/`.bat`/`.ps1`/`.com` are refused (they need a shell or are not what we resolved).
 * - POSIX (WP-103): a path the POSIX rules accept (absolute, no `.`/`..`, no control character, not
 *   below `/proc`, `/sys`, `/dev`); on this machine also no existing non-executable file (a folder,
 *   a FIFO, a file without `x` bit). A missing file passes – the spawn reports ENOENT as on Windows.
 *   Scripts with a shebang are fine: the kernel starts them without a shell.
 */
export function assertSpawnableFile(file: string, platform: NodeJS.Platform = process.platform): void {
  if (file === '' || file.includes('\0')) throw new TypeError('spawn: empty or invalid executable');
  if (platform !== 'win32') {
    const issue = POSIX_PATHS.issue(file);
    if (issue !== null)
      throw new TypeError(`spawn: only absolute paths are started (${issue}), got "${file}"`);
    // The file system is only asked on its own platform (tests check the POSIX rules on Windows too).
    if (platform === process.platform && !isSpawnableIfPresent(file)) {
      throw new TypeError(`spawn: not an executable file, got "${file}"`);
    }
    return;
  }
  if (path.win32.extname(file).toLowerCase() !== '.exe') {
    throw new TypeError(`spawn: only .exe files are started (no shell), got "${path.win32.basename(file)}"`);
  }
  const issue = windowsPathIssue(file);
  if (issue !== null) {
    throw new TypeError(
      `spawn: only absolute .exe paths are started (${issue}), got "${path.win32.basename(file)}" – ` +
        'resolve bare names with resolveExecutable()/systemTool()',
    );
  }
}

/** A Windows tool name (`tar.exe`, `WindowsPowerShell\v1.0\powershell.exe`) – never a POSIX tool. */
function isWindowsToolName(name: string): boolean {
  return /\.exe$/i.test(name) || name.includes('\\');
}

/**
 * Absolute path of a system tool, never resolved through PATH: Windows `%SystemRoot%\System32\<name>`;
 * POSIX (WP-103) `/usr/bin/<name>` or `/bin/<name>`, whichever is executable (lib/executables.ts) –
 * callers pass the POSIX name there (`tar`, not `tar.exe`). A Windows tool name keeps its System32
 * path on every platform (as before WP-103): only Windows code paths ask for one (registry, toasts,
 * taskkill), and off Windows `assertSpawnableFile` refuses it – an error, never a surprise program.
 */
export function systemTool(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== 'win32' && !isWindowsToolName(name)) return posixSystemTool(name);
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? 'C:\\Windows';
  return path.win32.join(root, 'System32', name);
}

/** `%SystemRoot%\explorer.exe` (Explorer lives in the Windows folder, not in System32). */
export function explorerPath(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.windir ?? 'C:\\Windows';
  return path.win32.join(root, 'explorer.exe');
}

/** Collects up to `max` bytes of a stream; the rest is read and dropped (the pipe never fills up). */
export function collector(max: number): { push(chunk: Buffer): void; text(): string } {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    push(chunk) {
      if (size >= max) return;
      const part = size + chunk.length > max ? chunk.subarray(0, max - size) : chunk;
      chunks.push(part);
      size += part.length;
    },
    text() {
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}
