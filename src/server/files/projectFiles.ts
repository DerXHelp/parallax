/**
 * File list of a project for the @ picker (`files.project`, ADR-151): `git ls-files -z` through the git
 * runner (`git/runner.ts`, WP-167: absolute `git`, hardened reads, no `GIT_DIR` of the environment), 5 s,
 * at most 8 MB output. No repository, no git or a failure → a bounded
 * walk (no links/junctions, ignore list, depth ≤ 12, 3 s). At most LIMITS.projectFilesMax paths
 * (`truncated`). Cached per entry for 30 s; a finished Write/Edit drops the cache (files.service) –
 * also while a listing runs: its answer is given but not kept (WP-167).
 * WP-103: the walk joins with the separator of the host's path rules (`ProjectFilesDeps.rules`); on
 * POSIX a `\` is part of a file name and stays.
 */
import { LIMITS, type EntryId } from '@shared/common';
import type { PathRules } from '@shared/paths';
import type { CommandResult } from '@shared/protocol';
import { definedEnv } from '../backend/spawn';
import { createGitRunner } from '../git/runner';
import { HOST_PATH_RULES, pathModuleOf } from '../lib/paths';
import type { RunFileFn } from '../lib/process';
import type { FileFs } from './fileFs';

export type ProjectFileList = CommandResult<'files.project'>;

export const GIT_LS_FILES_ARGS: readonly string[] = [
  'ls-files',
  '-z',
  '--cached',
  '--others',
  '--exclude-standard',
];
export const GIT_LS_FILES_TIMEOUT_MS = 5_000;
export const GIT_LS_FILES_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
export const PROJECT_WALK_BUDGET_MS = 3_000;
export const PROJECT_WALK_MAX_DEPTH = 12;
export const PROJECT_FILES_CACHE_MS = 30_000;

/** Folders the walk never enters (lower case): tool output, dependencies, VCS data, system folders. */
export const PROJECT_WALK_IGNORED: ReadonlySet<string> = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'build',
  'out',
  'target',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  'coverage',
  '.idea',
  '.vs',
  '$recycle.bin',
  'system volume information',
]);

export interface ProjectFilesDeps {
  fs: FileFs;
  /** Absolute git.exe or null (default: resolveExecutable('git', process.env)). */
  resolveGit: () => Promise<string | null>;
  run?: RunFileFn;
  /** Environment of git (default: process.env). */
  env?: Record<string, string>;
  now?: () => number;
  /** Path rules of the walk (default `HOST_PATH_RULES`, WP-103). */
  rules?: PathRules;
}

export interface ProjectFiles {
  /** `cwd` must be checked (safe, existing folder) by the caller. */
  list(entryId: EntryId, cwd: string): Promise<ProjectFileList>;
  invalidate(entryId: EntryId): void;
}

/**
 * NUL-separated git output → unique relative paths ('/' separators). Every path ends with NUL, so
 * the last part is '' after a complete output, or a cut path when the output hit the size limit
 * (`cut`) – dropped either way. POSIX (WP-103): a `\` belongs to the name and is kept.
 */
export function parseLsFiles(stdout: string, rules: PathRules = HOST_PATH_RULES): string[] {
  const parts = stdout.split('\0');
  parts.pop();
  const seen = new Set<string>();
  const files: string[] = [];
  for (const part of parts) {
    if (part === '' || seen.has(part)) continue;
    seen.add(part);
    files.push(rules.flavor === 'win32' ? part.replace(/\\/g, '/') : part);
  }
  return files;
}

function limited(files: string[], truncated: boolean): { files: string[]; truncated: boolean } {
  if (files.length <= LIMITS.projectFilesMax) return { files, truncated };
  return { files: files.slice(0, LIMITS.projectFilesMax), truncated: true };
}

/** Breadth first (shallow files first, so a cut list keeps the top of the project). */
async function walk(
  fs: FileFs,
  root: string,
  now: () => number,
  rules: PathRules,
): Promise<{ files: string[]; truncated: boolean }> {
  const join = pathModuleOf(rules).join;
  const deadline = now() + PROJECT_WALK_BUDGET_MS;
  const files: string[] = [];
  const queue: { dir: string; rel: string; depth: number }[] = [{ dir: root, rel: '', depth: 0 }];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (now() > deadline || files.length > LIMITS.projectFilesMax) return { files, truncated: true };
    let entries;
    try {
      entries = await fs.readdir(next.dir);
    } catch {
      continue; // unreadable or vanished folder, or a timeout: skip it
    }
    const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of sorted) {
      // Links and junctions are never followed (they may lead out of the project or to a share).
      if (entry.isSymbolicLink()) continue;
      const rel = next.rel === '' ? entry.name : `${next.rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (PROJECT_WALK_IGNORED.has(entry.name.toLowerCase())) continue;
        if (next.depth + 1 <= PROJECT_WALK_MAX_DEPTH) {
          queue.push({ dir: join(next.dir, entry.name), rel, depth: next.depth + 1 });
        }
      } else if (entry.isFile()) {
        files.push(rel);
      }
    }
  }
  return { files, truncated: false };
}

export function createProjectFiles(deps: ProjectFilesDeps): ProjectFiles {
  const now = deps.now ?? (() => Date.now());
  const git = createGitRunner({
    resolve: () => deps.resolveGit(),
    ...(deps.run === undefined ? {} : { runFile: deps.run }),
    now,
  });
  const rules = deps.rules ?? HOST_PATH_RULES;
  const cache = new Map<EntryId, { cwd: string; at: number; list: ProjectFileList }>();
  /** Counts `invalidate` per entry: a listing that began before it is not cached. */
  const generations = new Map<EntryId, number>();

  const fromGit = async (cwd: string): Promise<{ files: string[]; truncated: boolean } | null> => {
    try {
      const result = await git.run({
        cwd,
        env: deps.env ?? definedEnv(process.env),
        args: GIT_LS_FILES_ARGS,
        op: 'status',
        mode: 'read',
        timeoutMs: GIT_LS_FILES_TIMEOUT_MS,
        maxOutputBytes: GIT_LS_FILES_MAX_OUTPUT_BYTES,
      });
      if (result.exitCode !== 0) return null;
      return { files: parseLsFiles(result.stdout, rules), truncated: result.truncated };
    } catch {
      return null; // no git, a timeout, or it could not be started (AppLocker, gone)
    }
  };

  return {
    list: async (entryId, cwd) => {
      const cached = cache.get(entryId);
      if (cached?.cwd === cwd && now() - cached.at < PROJECT_FILES_CACHE_MS) {
        return cached.list;
      }
      const generation = generations.get(entryId) ?? 0;
      const listed = await fromGit(cwd);
      const found = listed ?? (await walk(deps.fs, cwd, now, rules));
      const { files, truncated } = limited(found.files, found.truncated);
      const list: ProjectFileList = { root: cwd, files, truncated, source: listed === null ? 'walk' : 'git' };
      if ((generations.get(entryId) ?? 0) === generation) cache.set(entryId, { cwd, at: now(), list });
      return list;
    },
    invalidate: (entryId) => {
      generations.set(entryId, (generations.get(entryId) ?? 0) + 1);
      cache.delete(entryId);
    },
  };
}
