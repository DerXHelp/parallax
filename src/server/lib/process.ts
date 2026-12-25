/**
 * Process helpers of the server (WP-11 owns this file; WP-13 and WP-21 use it). Every spawn goes
 * through here: always an argument array, `shell: false`, `windowsHide: true` (C.8, C.10), only
 * ABSOLUTE `.exe` paths (C.7; a `.cmd`/`.bat` would need a shell; a bare name like `git` would be
 * searched in the child's cwd first by libuv – a planted `git.exe` in a cloned repo, R1-04 /
 * ADR-022). Resolve bare names with `resolveExecutable`/`searchPath` (lib/windows.ts) or
 * `systemTool()`. stderr of a piped child is always read (F.16: a full stderr pipe blocks the
 * child). Process trees end with `taskkill /PID <pid> /T /F`. Contract: docs/architecture.md §2.2.
 *
 * The ONE exception from `windowsHide: true` (CLAUDE.md "Windows", ADR-144, proposal WP-50 §6):
 * `spawnGui`/`spawnExplorer` start visible GUI programs after a user click (editor, Explorer,
 * default program) – absolute `.exe` only, block list, PE subsystem GUI, no shell, detached.
 *
 * POSIX (WP-103, WP-100 §5.2): absolute paths after the POSIX path rules, executable; every hidden
 * child starts `detached` – its own process group and session – so `killProcessTree` ends it with
 * its group: `SIGTERM` to the groups of the tree, after a grace `SIGKILL`; descendants that opened a
 * group or session of their own (`setsid`) are found in `/proc` first (WP-101 §1.4). The process
 * list comes from `/proc` (lib/procfs.ts). `spawnGui` has no PE check there (Linux has no GUI flag);
 * it uses the POSIX block list.
 *
 * WP-167: this file only collects the public functions; they live in processBase.ts (checks, tool paths),
 * processSpawn.ts, processTree.ts, processQuery.ts, processGui.ts and userPrograms.ts. Other folders
 * import (and tests mock) `lib/process`, never the parts.
 */
export { assertSpawnableFile, errnoCode, explorerPath, systemTool, type RunFileResult } from './processBase';
export {
  explorerArgument,
  guiEnvironment,
  spawnExplorer,
  spawnGui,
  type ExplorerMode,
  type GuiChild,
  type GuiSpawnFn,
  type GuiStartOptions,
  type SpawnGuiOptions,
} from './processGui';
export {
  childProcesses,
  descendantsOf,
  listProcesses,
  processInfo,
  processStartTime,
  queryProcesses,
  type ProcessFilter,
  type ProcessInfo,
  type ProcessLookup,
  type ProcessQueryFailure,
  type ProcessQueryOptions,
  type ProcessQueryResult,
} from './processQuery';
export {
  runFile,
  spawnHidden,
  type RunFileFn,
  type RunFileOptions,
  type SpawnHiddenOptions,
} from './processSpawn';
export {
  isProcessAlive,
  KILL_TREE_GRACE_MS,
  killProcessTree,
  posixKillTargets,
  type KillTreeOptions,
  type PosixKillDeps,
  type PosixKillTargets,
} from './processTree';
export {
  isUserProgram,
  keepUserProgram,
  keepUserWindow,
  runningUserPrograms,
  userPrograms,
  type UserProgram,
} from './userPrograms';
