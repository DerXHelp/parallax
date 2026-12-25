/**
 * Ends process trees: Windows `taskkill /T /F`, POSIX the groups and sessions of the tree from `/proc`
 * (split from process.ts in WP-167).
 */
import { spawn } from 'node:child_process';
import { sleep } from './async';
import { logger } from './logger';
import { assertSpawnableFile, collector, errnoCode, systemTool, type RunFileResult } from './processBase';
import { createProcfsReader, isEndedState, type ProcStat } from './procfs';

/**
 * True if a process with this PID exists (EPERM = exists, but belongs to someone else). Linux: a
 * zombie (ended, not yet reaped – `kill(pid, 0)` still succeeds) counts as gone.
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (errnoCode(error) !== 'EPERM') return false;
  }
  if (process.platform !== 'linux') return true;
  // Unreadable (no /proc, or ended just now): `kill` said it exists.
  const row = createProcfsReader().stat(pid);
  return row === null || !isEndedState(row.state);
}

function assertPid(pid: number): void {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new RangeError(`invalid pid: ${String(pid)}`);
  if (pid === process.pid) throw new RangeError('refusing to kill the own process tree');
}

/** taskkill exit code for "process not found". */
const TASKKILL_NOT_FOUND = 128;

/** POSIX: how long the tree has for `SIGTERM` before `SIGKILL` (claude flushes its transcript). */
export const KILL_TREE_GRACE_MS = 2_000;
/** POSIX: how long a `SIGKILL`ed process may take to disappear (a zombie counts as gone). */
const KILL_TREE_REAP_MS = 2_000;
const KILL_TREE_POLL_MS = 50;

/** What the POSIX `killProcessTree` needs (seam: tests fake the table and record the signals). */
export interface PosixKillDeps {
  /** The process table (default `/proc`); null = unknown → only the process and the group it leads. */
  table(): ProcStat[] | null;
  /** One process now, for the liveness checks while waiting. */
  stat(pid: number): ProcStat | null;
  /** `process.kill`; a negative target is a process group. `0` only probes. May throw (ESRCH, EPERM). */
  kill(target: number, signal: NodeJS.Signals | 0): void;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** The server's own PID (never signalled, nor its group or session). */
  ownPid: number;
}

export interface KillTreeOptions {
  /** Test seam (default `process.platform`). */
  platform?: NodeJS.Platform;
  /** POSIX: `SIGTERM` → at most this long → `SIGKILL` (default KILL_TREE_GRACE_MS). */
  graceMs?: number;
  /** POSIX test seam (default: `/proc` and `process.kill`). */
  posix?: PosixKillDeps;
}

/**
 * Ends `pid` and all its descendants. A process that is already gone is not an error. Rejects if
 * the process still runs afterwards.
 * - Windows: `taskkill /PID <pid> /T /F` (C.8).
 * - POSIX (WP-103): the tree from `/proc` (`posixKillTargets`), `SIGTERM` to its process groups and
 *   to members outside them, at most `graceMs` for them to end, then `SIGKILL` to whatever is left.
 *   Never the server itself, its group or its session.
 */
export async function killProcessTree(pid: number, options: KillTreeOptions = {}): Promise<void> {
  assertPid(pid);
  if ((options.platform ?? process.platform) !== 'win32') {
    await killPosixTree(pid, options.graceMs ?? KILL_TREE_GRACE_MS, options.posix ?? defaultPosixKillDeps());
    return;
  }
  const result = await runTaskkill(pid);
  if (result.exitCode === 0 || result.exitCode === TASKKILL_NOT_FOUND) return;
  if (!isProcessAlive(pid)) return;
  throw new Error(
    `taskkill /PID ${pid} /T /F failed (exit ${String(result.exitCode)}): ${result.stderr.trim().slice(0, 500)}`,
  );
}

/** taskkill itself is run without the timeout-kill path of runFile (no recursion). */
function runTaskkill(pid: number): Promise<RunFileResult> {
  return new Promise<RunFileResult>((resolve, reject) => {
    const taskkill = systemTool('taskkill.exe');
    assertSpawnableFile(taskkill);
    const child = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = collector(64 * 1024);
    const stderr = collector(64 * 1024);
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 15_000);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ exitCode: code, signal, stdout: stdout.text(), stderr: stderr.text(), timedOut: false });
    });
  });
}

// ---- POSIX process trees (WP-103) ----

function defaultPosixKillDeps(): PosixKillDeps {
  const reader = createProcfsReader();
  return {
    table: () => reader.table(),
    stat: (pid) => reader.stat(pid),
    kill: (target, signal) => {
      process.kill(target, signal);
    },
    sleep,
    now: Date.now,
    ownPid: process.pid,
  };
}

/** Process groups signalled as a whole, and every process of the tree. */
export interface PosixKillTargets {
  /** `kill(-pgid)`: groups the tree created (led by a member or by `root`), never the server's own. */
  groups: number[];
  /** Every process of the tree (liveness; signalled one by one unless its group is in `groups`). */
  processes: ProcStat[];
}

/**
 * The tree of `root` in a `/proc` table (pure): `root`, its descendants (by parent PID; a "child"
 * that started before its parent is a reused PID) and every process in a group or session the tree
 * created – also descendants that left with `setsid` and orphans whose parent already ended (WP-101
 * §1.4). A group/session id is the PID of its leader and Linux hands out no PID that still names
 * one, so the group and session `root` led are its own even after `root` ended. The server itself
 * (`ownPid`), init and the server's own group and session never belong to a tree.
 */
export function posixKillTargets(table: readonly ProcStat[], root: number, ownPid: number): PosixKillTargets {
  const self = table.find((row) => row.pid === ownPid);
  const foreignGroup = (id: number): boolean => id <= 1 || id === ownPid || id === self?.pgid;
  const foreignSession = (id: number): boolean => id <= 1 || id === ownPid || id === self?.sid;
  const members = new Map<number, ProcStat>();
  const groups = new Set<number>();
  const sessions = new Set<number>();
  if (!foreignGroup(root)) groups.add(root);
  if (!foreignSession(root)) sessions.add(root);
  const add = (row: ProcStat): boolean => {
    if (row.pid <= 1 || row.pid === ownPid || members.has(row.pid)) return false;
    members.set(row.pid, row);
    if (row.pgid === row.pid && !foreignGroup(row.pid)) groups.add(row.pid);
    if (row.sid === row.pid && !foreignSession(row.pid)) sessions.add(row.pid);
    return true;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const row of table) {
      if (members.has(row.pid)) continue;
      const parent = members.get(row.ppid);
      const belongs =
        row.pid === root ||
        groups.has(row.pgid) ||
        sessions.has(row.sid) ||
        (parent !== undefined && row.startTicks >= parent.startTicks);
      if (belongs && add(row)) changed = true;
    }
  }
  const processes = [...members.values()];
  return {
    groups: [...groups].filter((group) => processes.some((p) => p.pgid === group)),
    processes,
  };
}

function trySignal(deps: PosixKillDeps, target: number, signal: NodeJS.Signals): void {
  try {
    deps.kill(target, signal);
  } catch (error) {
    // ESRCH: gone meanwhile; EPERM: not ours (the liveness check after SIGKILL decides).
    logger.debug({ target, signal, code: errnoCode(error) }, 'killProcessTree: signal not delivered');
  }
}

/** The processes of `watched` that still run after at most `ms` (same start time, not a zombie). */
async function survivors(deps: PosixKillDeps, watched: readonly ProcStat[], ms: number): Promise<ProcStat[]> {
  const deadline = deps.now() + ms;
  for (;;) {
    const alive = watched.filter((p) => {
      const now = deps.stat(p.pid);
      return now !== null && now.startTicks === p.startTicks && !isEndedState(now.state);
    });
    if (alive.length === 0 || deps.now() >= deadline) return alive;
    await deps.sleep(KILL_TREE_POLL_MS);
  }
}

async function killPosixTree(pid: number, graceMs: number, deps: PosixKillDeps): Promise<void> {
  const table = deps.table();
  if (table === null) {
    await killPosixWithoutTable(pid, graceMs, deps);
    return;
  }
  const { groups, processes } = posixKillTargets(table, pid, deps.ownPid);
  if (processes.length === 0) return;
  const grouped = new Set(groups);
  // Each group of the targets as a whole, the others one by one.
  const send = (signal: NodeJS.Signals, targets: readonly ProcStat[]): void => {
    const hit = new Set(targets.map((p) => p.pgid));
    for (const group of groups) if (hit.has(group)) trySignal(deps, -group, signal);
    for (const p of targets) if (!grouped.has(p.pgid)) trySignal(deps, p.pid, signal);
  };
  send('SIGTERM', processes);
  const left = await survivors(deps, processes, graceMs);
  if (left.length === 0) return;
  send('SIGKILL', left);
  const stuck = await survivors(deps, left, KILL_TREE_REAP_MS);
  if (stuck.some((p) => p.pid === pid)) {
    throw new Error(`kill ${String(pid)} failed: the process still runs after SIGKILL`);
  }
}

/**
 * Without a process table (no `/proc`): the process and the group it leads (`spawnHidden` starts
 * children detached). Not the group of our parent (it may be ours).
 */
async function killPosixWithoutTable(pid: number, graceMs: number, deps: PosixKillDeps): Promise<void> {
  const alive = (): boolean => {
    try {
      deps.kill(pid, 0);
      return true;
    } catch (error) {
      return errnoCode(error) === 'EPERM';
    }
  };
  const send = (signal: NodeJS.Signals): void => {
    if (pid !== process.ppid) trySignal(deps, -pid, signal);
    trySignal(deps, pid, signal);
  };
  const waitEnd = async (ms: number): Promise<boolean> => {
    const deadline = deps.now() + ms;
    while (alive()) {
      if (deps.now() >= deadline) return false;
      await deps.sleep(KILL_TREE_POLL_MS);
    }
    return true;
  };
  if (!alive()) return;
  send('SIGTERM');
  if (await waitEnd(graceMs)) return;
  send('SIGKILL');
  if (!(await waitEnd(KILL_TREE_REAP_MS))) {
    throw new Error(`kill ${String(pid)} failed: the process still runs after SIGKILL`);
  }
}
