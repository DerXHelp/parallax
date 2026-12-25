/**
 * Visible console window for `claude --resume <id>` and for "Open shell in folder" (ADR-104,
 * ADR-326; port `ConsoleLauncher`, system/ports.ts): `CreateProcessW` with `CREATE_NEW_CONSOLE` in
 * this process (lib/consoleWindow.ts, `node:ffi`). Until ADR-326 a hidden Windows PowerShell ran a
 * constant `-EncodedCommand` script with `Start-Process` – a hidden script host with an encoded
 * command is a pattern virus scanners count towards a downloader. Without PowerShell in between the
 * window gets exactly `ConsoleLaunchSpec.env` (built by
 * buildEnv: profile env, CLAUDE_CONFIG_DIR, PARALLAX=1, PARALLAX_ENTRY_ID) – the R4-04 handling of
 * PowerShell's own `PSModulePath`/`PSExecutionPolicyPreference` is gone with it. `cmd /c start`
 * stays forbidden (C.10). Without `node:ffi` the window cannot open (ADR-231: no fallback). Any
 * failure → `{kind: 'failed', reason}`; never throws. A test run never opens a real window
 * (`systemConsoleOpener`, system/run.ts).
 *
 * `state()`: `isProcessAlive(pid)` (gone → `ended`); with a known start time also the exact
 * creation time (± 5 s, PID reuse → `ended`) – R4-05: one native query (ADR-229, no PowerShell) when
 * a process is first seen, then only the instant liveness check, the creation time again every
 * `CONSOLE_RECHECK_MS`; a failed query → `unknown` (never counts as ended, ADR-051). Live (L6):
 * Windows Terminal as the default terminal, AppLocker/CLM → WP-41.
 */
import { windowsPathIssue } from '@shared/paths';
import type { ConsoleLaunchSpec } from '../claude/ports';
import { toError } from '../lib/async';
import { assertSpawnableFile, isProcessAlive, keepUserWindow, processStartTime } from '../lib/process';
import type { ConsoleLauncher, ConsoleOpenResult } from './ports';
import { systemConsoleOpener, type ConsoleWindowFn } from './run';

/** Tolerance of the start time comparison (PID reuse check, like the orphan cleanup). */
export const CONSOLE_START_TOLERANCE_MS = 5_000;
/** R4-05: a console's creation time is verified again (PID reuse) at most this often. */
export const CONSOLE_RECHECK_MS = 60_000;

export interface ConsoleLauncherOptions extends ConsoleStateOptions {
  /** Default `CreateProcessW` with a new console – never in a test run (system/run.ts). */
  openWindow?: ConsoleWindowFn;
}

export function consoleFailed(reason: string): ConsoleOpenResult {
  return { kind: 'failed', reason: reason.slice(0, 500) };
}

/** The liveness part of the launcher options (shared by the Windows and the Linux console). */
export interface ConsoleStateOptions {
  platform?: NodeJS.Platform;
  /** Default `isProcessAlive`. */
  isAlive?: (pid: number) => boolean;
  /** Exact creation time of `pid`; null = unknown (default `processStartTime`, natively). */
  startTime?: (pid: number) => Promise<Date | null>;
  /** Clock of the re-check interval (default `Date.now`). */
  now?: () => number;
}

/**
 * `ConsoleLauncher.state` (file comment): alive, and – with a known start time – the same process
 * (± 5 s); the creation time once per process, then every `CONSOLE_RECHECK_MS` (R4-05). Linux
 * (WP-106): the same check over `/proc` (lib/procfs.ts behind `processStartTime`).
 */
export function createConsoleStateCheck(opts: ConsoleStateOptions = {}): ConsoleLauncher['state'] {
  const platform = opts.platform ?? process.platform;
  const isAlive = opts.isAlive ?? isProcessAlive;
  const startTime = opts.startTime ?? ((pid: number) => processStartTime(pid, { platform }));
  const now = opts.now ?? Date.now;
  /** R4-05: `pid:startedAt` → when its creation time was last confirmed (or the running query). */
  const verified = new Map<string, number>();
  const pending = new Map<string, Promise<Date | null>>();

  /** One creation-time query per process at a time (two checks at once share it). */
  const queryStart = (key: string, pid: number): Promise<Date | null> => {
    const running = pending.get(key);
    if (running !== undefined) return running;
    const query = startTime(pid).finally(() => {
      pending.delete(key);
    });
    pending.set(key, query);
    return query;
  };

  return async (proc) => {
    if (proc.pid === null) return 'unknown';
    const key = `${String(proc.pid)}:${String(proc.startedAt?.getTime() ?? '')}`;
    try {
      if (!isAlive(proc.pid)) {
        verified.delete(key);
        return 'ended';
      }
      if (proc.startedAt === null) return 'running';
      // R4-05: the creation time once per process, then again every CONSOLE_RECHECK_MS only.
      const confirmed = verified.get(key);
      if (confirmed !== undefined && now() - confirmed < CONSOLE_RECHECK_MS) return 'running';
      const actual = await queryStart(key, proc.pid);
      if (actual === null) return 'unknown';
      if (Math.abs(actual.getTime() - proc.startedAt.getTime()) > CONSOLE_START_TOLERANCE_MS) {
        verified.delete(key);
        return 'ended';
      }
      verified.set(key, now());
      return 'running';
    } catch {
      return 'unknown';
    }
  };
}

export function createConsoleLauncher(opts: ConsoleLauncherOptions = {}): ConsoleLauncher {
  const openWindow = systemConsoleOpener(opts.openWindow);
  const platform = opts.platform ?? process.platform;
  const state = createConsoleStateCheck(opts);

  return {
    open: async (spec: ConsoleLaunchSpec): Promise<ConsoleOpenResult> => {
      if (platform !== 'win32') return consoleFailed('not Windows');
      try {
        assertSpawnableFile(spec.executablePath, 'win32');
      } catch (error) {
        return consoleFailed(toError(error).message);
      }
      const cwdIssue = windowsPathIssue(spec.cwd);
      if (cwdIssue !== null) return consoleFailed(`working directory rejected (${cwdIssue})`);
      try {
        const opened = await openWindow({
          executablePath: spec.executablePath,
          args: spec.args,
          cwd: spec.cwd,
          env: spec.env,
        });
        // A direct child of this server: "Stop server" and an update must not end it (WP-167).
        keepUserWindow({ pid: opened.pid, startedAt: opened.startedAt });
        return { kind: 'opened', process: { pid: opened.pid, startedAt: opened.startedAt } };
      } catch (error) {
        return consoleFailed(`console window could not be opened: ${toError(error).message}`);
      }
    },
    state,
  };
}

/**
 * WP-106: a check a launcher can answer BEFORE the SDK query is closed (`session.openExternal`):
 * the reason it cannot open a window right now (no terminal emulator), or null. Registered by the
 * launchers that need one (the Linux console); the port stays as it is.
 */
export type ConsolePreflight = (spec: ConsoleLaunchSpec) => Promise<string | null>;

const preflights = new WeakMap<ConsoleLauncher, ConsolePreflight>();

/** Registers the preflight of `launcher` (see `ConsolePreflight`). */
export function withConsolePreflight<T extends ConsoleLauncher>(launcher: T, preflight: ConsolePreflight): T {
  preflights.set(launcher, preflight);
  return launcher;
}

/** The preflight of `launcher`, or null (Windows, fake, test launchers: none). */
export function consolePreflight(launcher: ConsoleLauncher): ConsolePreflight | null {
  return preflights.get(launcher) ?? null;
}
