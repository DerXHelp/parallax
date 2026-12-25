/** Hidden child processes: `spawnHidden` and `runFile` (split from process.ts in WP-167; rules there). */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { toError } from './async';
import { logger } from './logger';
import { assertSpawnableFile, collector, errnoCode, type RunFileResult } from './processBase';
import { killProcessTree } from './processTree';

export interface RunFileOptions {
  cwd?: string;
  /** Full environment of the child (e.g. from buildEnv()); default: inherit process.env. */
  env?: Record<string, string>;
  /** Hard limit; on expiry the whole process tree is killed and `timedOut` is true. */
  timeoutMs: number;
  /** Per stream (stdout, stderr); more output is read and discarded. Default 1 MiB. */
  maxOutputBytes?: number;
  /**
   * Ends the process tree like the timeout (`timedOut: true`), e.g. at the server shutdown (V3-15);
   * already aborted → nothing is started.
   */
  signal?: AbortSignal;
  /**
   * Text for the child's stdin (UTF-8, then EOF), e.g. a list too long for the command line (WP-167).
   * Without it stdin is closed (`ignore`).
   */
  input?: string;
}

/** Signature of `runFile` (seam for tests and for the lookups in lib/registry.ts, claude/). */
export type RunFileFn = (
  file: string,
  args: readonly string[],
  options: RunFileOptions,
) => Promise<RunFileResult>;

export interface SpawnHiddenOptions extends Omit<SpawnOptions, 'shell' | 'windowsHide'> {
  /**
   * Receives stderr text when stderr is piped (the default). Without it the text goes to the
   * debug log. The stream is consumed in any case, also when the caller adds own listeners.
   */
  onStderr?: (text: string) => void;
}

const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
/** After a kill, wait at most this long for the `close` event before giving up on it. */
const CLOSE_GRACE_MS = 5_000;
const STDERR_LOG_CHARS = 2_000;

/**
 * POSIX (WP-103): a hidden child leads its own process group (and session), so `killProcessTree`
 * reaches everything it starts; an explicit `detached` of the caller wins. Windows: unchanged.
 */
function withProcessGroup(options: SpawnOptions): SpawnOptions {
  if (process.platform === 'win32') return options;
  return { ...options, detached: options.detached ?? true };
}

/**
 * spawn() with `shell: false` and `windowsHide: true` (cannot be overridden). A piped stderr is
 * always consumed (F.16); see `onStderr`. The caller must handle the child's `error` event
 * (spawn failures such as ENOENT arrive there) and should end trees with killProcessTree().
 * POSIX: `detached` (own process group) unless the caller says otherwise.
 */
export function spawnHidden(
  file: string,
  args: readonly string[],
  options: SpawnHiddenOptions = {},
): ChildProcess {
  assertSpawnableFile(file);
  const { onStderr, ...spawnOptions } = options;
  const child = spawn(file, [...args], {
    ...withProcessGroup(spawnOptions),
    shell: false,
    windowsHide: true,
  });
  const stderr = child.stderr;
  if (stderr !== null) {
    stderr.setEncoding('utf8');
    stderr.on('data', (chunk: string) => {
      if (onStderr !== undefined) {
        onStderr(chunk);
      } else {
        logger.debug({ pid: child.pid, stderr: chunk.slice(0, STDERR_LOG_CHARS) }, 'child stderr');
      }
    });
  }
  return child;
}

/**
 * Runs `file args` to completion (like execFile, but never through a shell). Resolves for any exit
 * code; rejects only when the process cannot be started (ENOENT, EACCES, …). On timeout (or an
 * aborted `signal`) the whole process tree is killed (`killProcessTree`: Windows `taskkill /T /F`,
 * POSIX the process groups of the tree), so no grandchild survives.
 */
export function runFile(
  file: string,
  args: readonly string[],
  options: RunFileOptions,
): Promise<RunFileResult> {
  const max = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  return new Promise<RunFileResult>((resolve, reject) => {
    const abortSignal = options.signal;
    if (abortSignal?.aborted === true) {
      resolve({ exitCode: null, signal: null, stdout: '', stderr: '', timedOut: true });
      return;
    }
    let child: ChildProcess;
    try {
      assertSpawnableFile(file);
      child = spawn(
        file,
        [...args],
        withProcessGroup({
          cwd: options.cwd,
          env: options.env,
          shell: false,
          windowsHide: true,
          stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        }),
      );
    } catch (error) {
      reject(toError(error));
      return;
    }
    const stdout = collector(max);
    const stderr = collector(max);
    let timedOut = false;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const finish = (exitCode: number | null, signal: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      abortSignal?.removeEventListener('abort', stop);
      resolve({ exitCode, signal, stdout: stdout.text(), stderr: stderr.text(), timedOut });
    };

    /** Timeout or abort: the whole tree is ended, then `close` is awaited (bounded). */
    const stop = (): void => {
      if (settled || timedOut) return;
      clearTimeout(timer);
      timedOut = true;
      const pid = child.pid;
      const kill = pid === undefined ? Promise.resolve() : killProcessTree(pid);
      void kill
        .catch((error: unknown) => {
          logger.warn({ pid, err: error }, 'runFile: killing the timed-out process tree failed');
          child.kill('SIGKILL');
        })
        .finally(() => {
          graceTimer = setTimeout(() => {
            finish(null, 'SIGKILL');
          }, CLOSE_GRACE_MS);
        });
    };
    const timer = setTimeout(stop, options.timeoutMs);
    abortSignal?.addEventListener('abort', stop, { once: true });

    if (options.input !== undefined && child.stdin !== null) {
      // A child that ends without reading its input breaks the pipe (EPIPE): its exit code tells.
      child.stdin.on('error', (error) => {
        logger.debug({ pid: child.pid, code: errnoCode(error) }, 'runFile: stdin closed early');
      });
      child.stdin.end(options.input, 'utf8');
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
    });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      abortSignal?.removeEventListener('abort', stop);
      reject(error);
    });
    child.once('close', (code, signal) => {
      finish(code, signal);
    });
  });
}
