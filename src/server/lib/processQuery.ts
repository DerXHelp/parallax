/**
 * Process queries (orphan cleanup at server start, shutdown sweep) – R2-02; split from process.ts in WP-167.
 * ADR-229, ADR-231: in this process through `node:ffi` (lib/processNative.ts) – never PowerShell.
 * Without `node:ffi` (switched off, the permission model, not Windows x64) every query is unknown.
 * Linux (WP-103): `/proc` (lib/procfs.ts), no `node:ffi` needed.
 */
import { loadNativeProcessApi, type NativeProcessApi } from './processNative';

/** Identity of a running process, for the orphan cleanup on the next start (B, C.8). */
export interface ProcessInfo {
  pid: number;
  /** Image name, e.g. `claude.exe` (Linux: `comm`, the started file's base name cut to 15 bytes). */
  name: string;
  parentPid: number | null;
  /**
   * Creation time (UTC). PID + name + start time identify a process; PIDs alone are reused.
   * Linux: the same value in every process, up to 1 s earlier than the real start (lib/procfs.ts).
   */
  startedAt: Date;
}

/**
 * Why a query gave no answer: the native snapshot failed (`failed`), or there is no native process
 * list – neither Windows nor Linux, or no `node:ffi` on Windows (`unsupported`). NEVER the same as
 * "the process is gone".
 */
export type ProcessQueryFailure = 'failed' | 'unsupported';

/** Result of `queryProcesses` (R2-02: an unknown answer is not an empty one). */
export type ProcessQueryResult =
  { kind: 'ok'; processes: ProcessInfo[] } | { kind: 'unknown'; reason: ProcessQueryFailure; detail: string };

/** Three-valued lookup of one PID (`processInfo`). */
export type ProcessLookup =
  | { kind: 'found'; info: ProcessInfo }
  | { kind: 'missing' }
  | { kind: 'unknown'; reason: ProcessQueryFailure; detail: string };

/** Processes with one of these PIDs and/or one of these parent PIDs. */
export interface ProcessFilter {
  pids?: readonly number[];
  parentPids?: readonly number[];
}

export interface ProcessQueryOptions {
  /** Test seam (default `process.platform`). */
  platform?: NodeJS.Platform;
  /** Test seam: the native process list (default `loadNativeProcessApi()`); null = none. */
  native?: NativeProcessApi | null;
}

let defaultNative: NativeProcessApi | null | undefined;

function unknownResult(reason: ProcessQueryFailure, detail: string): ProcessQueryResult {
  return { kind: 'unknown', reason, detail: detail.trim().slice(0, 500) };
}

/**
 * Processes of the native snapshot that `wanted` accepts (null = all), with their start times.
 * A process whose start time cannot be read (another user's, a protected one) is left out – it is
 * never one of this user's session processes. Unknown off Windows and Linux and without `node:ffi`
 * on Windows.
 */
function nativeQuery(
  options: ProcessQueryOptions,
  wanted: ((entry: { pid: number; parentPid: number }) => boolean) | null,
): ProcessQueryResult {
  const platform = options.platform ?? process.platform;
  if (platform !== 'win32' && platform !== 'linux') {
    return unknownResult('unsupported', 'no native process list on this platform');
  }
  if (options.native === undefined && defaultNative === undefined) defaultNative = loadNativeProcessApi();
  const api = options.native === undefined ? defaultNative : options.native;
  if (api === null || api === undefined) {
    return unknownResult('unsupported', 'no native process list (node:ffi is not available)');
  }
  const entries = api.entries();
  if (entries === null) return unknownResult('failed', 'process snapshot failed');
  const processes: ProcessInfo[] = [];
  for (const entry of entries) {
    if (entry.pid <= 0 || (wanted !== null && !wanted(entry))) continue;
    const startedAt = entry.startedAt !== undefined ? entry.startedAt : api.startedAt(entry.pid);
    if (startedAt === null) continue;
    processes.push({ pid: entry.pid, name: entry.name, parentPid: entry.parentPid, startedAt });
  }
  return { kind: 'ok', processes };
}

/** A synchronous query as a promise (a thrown RangeError of an invalid PID rejects it). */
function settled(query: () => ProcessQueryResult): Promise<ProcessQueryResult> {
  return new Promise((resolve) => {
    resolve(query());
  });
}

function assertPids(pids: readonly number[]): void {
  for (const pid of pids) {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new RangeError(`invalid pid: ${String(pid)}`);
  }
}

/**
 * Name, parent and start time of every process matching `filter` (natively, ADR-229; one snapshot
 * for many PIDs and their children). Three-valued: a failure is `unknown`, never an empty list.
 * Meant for the orphan cleanup and the shutdown sweep, not for hot paths. An empty filter answers
 * `ok []` without a snapshot; an invalid PID rejects with a RangeError.
 */
export function queryProcesses(
  filter: ProcessFilter,
  options: ProcessQueryOptions = {},
): Promise<ProcessQueryResult> {
  return settled(() => {
    const pids = new Set(filter.pids ?? []);
    const parents = new Set(filter.parentPids ?? []);
    assertPids([...pids, ...parents]);
    if (pids.size === 0 && parents.size === 0) return { kind: 'ok', processes: [] };
    return nativeQuery(options, (entry) => pids.has(entry.pid) || parents.has(entry.parentPid));
  });
}

/**
 * EVERY process of the machine (name, parent, start time; natively ≈ 10–30 ms; three-valued like
 * queryProcesses). For the periodic snapshot of the session process trees (WP22-06, R2-03); the
 * descendants are computed with `descendantsOf`.
 */
export function listProcesses(options: ProcessQueryOptions = {}): Promise<ProcessQueryResult> {
  return settled(() => nativeQuery(options, null));
}

/**
 * All descendants of `root` in `processes` (children, grandchildren …; by ParentProcessId). PIDs
 * are reused and a ParentProcessId may name a dead parent whose PID went to a newer process: a
 * child is only counted when it started at or after its parent (a child is never older than its
 * parent). Pure; `root` itself is not part of the result.
 */
export function descendantsOf(processes: readonly ProcessInfo[], root: ProcessInfo): ProcessInfo[] {
  const byParent = new Map<number, ProcessInfo[]>();
  for (const p of processes) {
    if (p.parentPid === null || p.pid === p.parentPid) continue;
    byParent.set(p.parentPid, [...(byParent.get(p.parentPid) ?? []), p]);
  }
  const out: ProcessInfo[] = [];
  const seen = new Set<number>([root.pid]);
  const queue: ProcessInfo[] = [root];
  for (let parent = queue.shift(); parent !== undefined; parent = queue.shift()) {
    for (const child of byParent.get(parent.pid) ?? []) {
      if (seen.has(child.pid) || child.startedAt.getTime() < parent.startedAt.getTime()) continue;
      seen.add(child.pid);
      out.push(child);
      queue.push(child);
    }
  }
  return out;
}

/** Three-valued identity of `pid` (see queryProcesses): found / missing / unknown. */
export async function processInfo(pid: number, options: ProcessQueryOptions = {}): Promise<ProcessLookup> {
  assertPids([pid]);
  const result = await queryProcesses({ pids: [pid] }, options);
  if (result.kind === 'unknown') return result;
  const info = result.processes.find((p) => p.pid === pid);
  return info === undefined ? { kind: 'missing' } : { kind: 'found', info };
}

/** Start time of `pid`; null if it is missing OR the lookup failed (use processInfo to tell them apart). */
export async function processStartTime(pid: number, options: ProcessQueryOptions = {}): Promise<Date | null> {
  const lookup = await processInfo(pid, options);
  return lookup.kind === 'found' ? lookup.info.startedAt : null;
}

/**
 * Direct children of `pid` (by their parent PID), e.g. for the shutdown sweep
 * (launcher/shutdown.ts). PIDs are reused – a caller must also compare the start time (a child is
 * never older than its parent). Three-valued like queryProcesses.
 */
export async function childProcesses(
  pid: number,
  options: ProcessQueryOptions = {},
): Promise<ProcessQueryResult> {
  assertPids([pid]);
  const result = await queryProcesses({ parentPids: [pid] }, options);
  if (result.kind === 'unknown') return result;
  return { kind: 'ok', processes: result.processes.filter((p) => p.parentPid === pid) };
}
