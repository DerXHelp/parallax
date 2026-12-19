/**
 * A program in its own visible console window (ADR-104, ADR-326): `CreateProcessW` with
 * `CREATE_NEW_CONSOLE`, kernel32 through `node:ffi` (lib/ffi.ts) – the way Windows itself opens a
 * console program in a new window, without a started helper. Node/libuv cannot do it: it always
 * hands std handles to the child (a console program would read NUL instead of its window) and
 * `detached` means `DETACHED_PROCESS` (no console at all).
 *
 * - Program: `lpApplicationName` is the absolute `.exe` (no search path); the command line is the
 *   quoted program plus `windowsCommandLine(args)` (lib/cmdline.ts).
 * - Environment: exactly the given one as a block (`CREATE_UNICODE_ENVIRONMENT`, lib/envBlock.ts).
 * - No handle inheritance, no std handles: the window's own console is the program's stdio.
 * - `STARTF_USESHOWWINDOW` + `SW_SHOWNORMAL`: shown normally, even when this server was started
 *   hidden (its own `wShowWindow` must not reach the new window).
 * - No `CREATE_NEW_PROCESS_GROUP`, and before the first start this process stops ignoring Ctrl+C
 *   (`SetConsoleCtrlHandler(NULL, FALSE)`, like terminal/conpty.ts): the flag is inherited, and a
 *   detached server has it set – Ctrl+C in the window would reach no program.
 * - The creation time comes from the new process handle (`GetProcessTimes`); both handles are
 *   closed before returning.
 *
 * Layouts (x64): STARTUPINFOW 104 bytes (`cb` 0, `dwFlags` 60, `wShowWindow` 64);
 * PROCESS_INFORMATION 24 bytes (`hProcess` 0, `hThread` 8, `dwProcessId` 16).
 * Null binding (no `node:ffi`, not Windows x64): the caller reports it (ADR-231: no fallback).
 */
import { programCommandLine } from './cmdline';
import { environmentBlock } from './envBlock';
import { openLibrary, type FfiFunction } from './ffi';
import { fileTimeToDate } from './processNative';

/** What to start: absolute `.exe`, arguments, working directory and the complete environment. */
export interface ConsoleWindowSpec {
  executablePath: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
}

/** The started program; `startedAt` null when its creation time could not be read. */
export interface OpenedConsoleWindow {
  pid: number;
  startedAt: Date | null;
}

export class ConsoleWindowError extends Error {
  constructor(
    readonly step: string,
    readonly code: number,
  ) {
    super(`${step} failed (${code})`);
    this.name = 'ConsoleWindowError';
  }
}

export const CREATE_NEW_CONSOLE = 0x0000_0010;
export const CREATE_UNICODE_ENVIRONMENT = 0x0000_0400;
export const STARTF_USESHOWWINDOW = 0x0000_0001;
export const SW_SHOWNORMAL = 1;
export const STARTUPINFOW_BYTES = 104;
const STARTUPINFO_FLAGS_OFFSET = 60;
const STARTUPINFO_SHOW_OFFSET = 64;
const PROCESS_INFORMATION_BYTES = 24;
const PI_PROCESS_OFFSET = 0;
const PI_THREAD_OFFSET = 8;
const PI_PID_OFFSET = 16;

/** The arguments of `CreateProcessW` (without the out buffer), built without calling anything. */
export interface ConsoleWindowCall {
  applicationName: Buffer;
  /** Writable, as `CreateProcessW` wants it. */
  commandLine: Buffer;
  inheritHandles: 0;
  creationFlags: number;
  environment: Buffer;
  currentDirectory: Buffer;
  startupInfo: Buffer;
}

function wide(text: string): Buffer {
  return Buffer.from(`${text}\0`, 'utf16le');
}

/** The `CreateProcessW` arguments of `spec` (see the file comment). */
export function consoleWindowCall(spec: ConsoleWindowSpec): ConsoleWindowCall {
  const startupInfo = Buffer.alloc(STARTUPINFOW_BYTES);
  startupInfo.writeUInt32LE(STARTUPINFOW_BYTES, 0);
  startupInfo.writeUInt32LE(STARTF_USESHOWWINDOW, STARTUPINFO_FLAGS_OFFSET);
  startupInfo.writeUInt16LE(SW_SHOWNORMAL, STARTUPINFO_SHOW_OFFSET);
  return {
    applicationName: wide(spec.executablePath),
    commandLine: wide(programCommandLine(spec.executablePath, spec.args)),
    inheritHandles: 0,
    creationFlags: CREATE_NEW_CONSOLE | CREATE_UNICODE_ENVIRONMENT,
    environment: environmentBlock(spec.env),
    currentDirectory: wide(spec.cwd),
    startupInfo,
  };
}

/** Starts `spec` in a new console window; throws `ConsoleWindowError` when Windows refuses. */
export type ConsoleWindowOpener = (spec: ConsoleWindowSpec) => OpenedConsoleWindow;

let cached: ConsoleWindowOpener | null | undefined;

/** The kernel32 binding, or null without `node:ffi`/kernel32 symbols (cached for the process). */
export function loadConsoleWindowOpener(): ConsoleWindowOpener | null {
  if (cached !== undefined) return cached;
  cached = null;
  const k = openLibrary('kernel32.dll', {
    CreateProcessW: {
      return: 'int32',
      arguments: ['buffer', 'buffer', 'pointer', 'pointer', 'int32', 'uint32', 'buffer', 'buffer', 'buffer', 'buffer'],
    },
    GetProcessTimes: { return: 'int32', arguments: ['pointer', 'buffer', 'buffer', 'buffer', 'buffer'] },
    CloseHandle: { return: 'int32', arguments: ['pointer'] },
    GetLastError: { return: 'uint32', arguments: [] },
    SetConsoleCtrlHandler: { return: 'int32', arguments: ['pointer', 'int32'] },
  });
  if (k === null) return cached;
  const call = (fn: FfiFunction, ...args: unknown[]): unknown => fn(...args);
  const lastError = (): number => {
    const code = call(k.GetLastError);
    return typeof code === 'number' ? code : -1;
  };
  const closeHandle = (handle: bigint): void => {
    if (handle === 0n) return;
    try {
      call(k.CloseHandle, handle);
    } catch {
      // nothing left to do
    }
  };
  const creationTime = (handle: bigint): Date | null => {
    try {
      const created = Buffer.alloc(8);
      const unused = [Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8)];
      return call(k.GetProcessTimes, handle, created, ...unused) === 0 ? null : fileTimeToDate(created);
    } catch {
      return null;
    }
  };

  let ctrlCInheritable = false;
  cached = (spec) => {
    if (!ctrlCInheritable) {
      call(k.SetConsoleCtrlHandler, null, 0);
      ctrlCInheritable = true;
    }
    const args = consoleWindowCall(spec);
    const info = Buffer.alloc(PROCESS_INFORMATION_BYTES);
    const created = call(
      k.CreateProcessW,
      args.applicationName,
      args.commandLine,
      null,
      null,
      args.inheritHandles,
      args.creationFlags,
      args.environment,
      args.currentDirectory,
      args.startupInfo,
      info,
    );
    if (created === 0) throw new ConsoleWindowError('CreateProcessW', lastError());
    const processHandle = info.readBigUInt64LE(PI_PROCESS_OFFSET);
    try {
      return { pid: info.readUInt32LE(PI_PID_OFFSET), startedAt: creationTime(processHandle) };
    } finally {
      closeHandle(info.readBigUInt64LE(PI_THREAD_OFFSET));
      closeHandle(processHandle);
    }
  };
  return cached;
}
