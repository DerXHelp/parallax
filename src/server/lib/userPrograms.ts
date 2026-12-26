/** Programs and windows the user works in, spared by shutdown and update (split from process.ts in WP-167). */
import { queryProcesses, type ProcessInfo, type ProcessQueryOptions } from './processQuery';

/** A program the user works in; `startedAt` null = unknown (then only the PID counts). */
export interface UserProgram {
  pid: number;
  startedAt: Date | null;
}

/** Two readings of one creation time differ at most by this (Linux: whole seconds, lib/procfs.ts). */
const START_TIME_TOLERANCE_MS = 1_000;
/** More entries than this are not kept (ended console windows leave no exit event). */
const USER_PROGRAMS_MAX = 200;

/**
 * Security review WP-109: direct children of the server the user sees and works in – GUI programs of
 * `spawnGui`, the terminal emulator of the Linux console and shell window and (WP-167) the console
 * windows of Windows, direct children since ADR-326. Neither the shutdown sweep
 * (`launcher/shutdown.ts`) nor the orchestrator of an update (`applyUpdate.ts`) ends them.
 */
const keptUserPrograms = new Map<number, Date | null>();

/**
 * Registers a program without an exit event (a console window of lib/consoleWindow.ts). It stays
 * registered after its end; its start time tells it from a later process with the same PID.
 */
export function keepUserWindow(program: UserProgram): void {
  keptUserPrograms.delete(program.pid);
  keptUserPrograms.set(program.pid, program.startedAt);
  const oldest = keptUserPrograms.keys().next().value;
  if (keptUserPrograms.size > USER_PROGRAMS_MAX && oldest !== undefined) keptUserPrograms.delete(oldest);
}

/** Registers a started user program until its exit (no pid: nothing to keep). */
export function keepUserProgram(child: {
  readonly pid?: number | undefined;
  once(event: 'exit', listener: () => void): unknown;
}): void {
  const pid = child.pid;
  if (pid === undefined) return;
  keptUserPrograms.set(pid, null);
  child.once('exit', () => {
    keptUserPrograms.delete(pid);
  });
}

/** The registered user programs (see `keepUserProgram`, `keepUserWindow`). */
export function userPrograms(): UserProgram[] {
  return [...keptUserPrograms].map(([pid, startedAt]) => ({ pid, startedAt }));
}

/** Is `running` one of `programs` – the same PID and, when known, the same start time? */
export function isUserProgram(
  running: Pick<ProcessInfo, 'pid' | 'startedAt'>,
  programs: readonly UserProgram[],
): boolean {
  return programs.some(
    ({ pid, startedAt }) =>
      pid === running.pid &&
      (startedAt === null ||
        Math.abs(startedAt.getTime() - running.startedAt.getTime()) <= START_TIME_TOLERANCE_MS),
  );
}

/**
 * The registered user programs that run now, all with their start time – for another process (the
 * orchestrator of an update). Without a process list only those whose start time is known already.
 */
export async function runningUserPrograms(
  options: ProcessQueryOptions = {},
): Promise<{ pid: number; startedAt: Date }[]> {
  const kept = userPrograms();
  const listed = await queryProcesses({ pids: kept.map(({ pid }) => pid) }, options);
  if (listed.kind === 'ok') {
    return listed.processes
      .filter((found) => isUserProgram(found, kept))
      .map(({ pid, startedAt }) => ({ pid, startedAt }));
  }
  return kept.flatMap(({ pid, startedAt }) => (startedAt === null ? [] : [{ pid, startedAt }]));
}
