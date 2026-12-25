/**
 * What every repository operation starts from (WP-111, split from repo.ts in WP-167): the `GitContext`,
 * the call builder and the lookups of root, commits and current branch.
 */
import { stat } from 'node:fs/promises';
import { makeError } from '@shared/errors';
import type { PathRules } from '@shared/paths';
import { assertNoUnsafeLink, HOST_PATH_RULES } from '../lib/paths';
import { CommandError } from '../sync/ports';
import { hostPath, rootInCwdSpelling } from './parse';
import type { GitCall, GitRunner } from './runner';

export interface GitContext {
  runner: GitRunner;
  env: Readonly<Record<string, string>>;
  rules: PathRules;
}

export function call(
  ctx: GitContext,
  cwd: string,
  op: GitCall['op'],
  mode: GitCall['mode'],
  args: readonly string[],
  extra: Partial<Pick<GitCall, 'timeoutMs' | 'maxOutputBytes' | 'readsWorktree' | 'input'>> = {},
): GitCall {
  return { cwd, env: ctx.env, op, mode, args, ...extra };
}

export function firstLine(text: string): string {
  return (text.split(/\r?\n/)[0] ?? '').trim();
}

/**
 * `folder` is a folder git can run in, also through a junction or symbolic link (WP-167; never through
 * one that leads to a path the rules reject, e.g. a share).
 */
export async function isFolder(folder: string, rules: PathRules = HOST_PATH_RULES): Promise<boolean> {
  try {
    await assertNoUnsafeLink(folder, undefined, rules);
    return (await stat(folder)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Root of the worktree `cwd` belongs to (host spelling; `cwd`'s spelling when it lies inside), or
 * null when `cwd` is in no repository (or is missing). Throws GIT_NOT_FOUND / GIT_FAILED (timeout).
 */
export async function worktreeRoot(ctx: GitContext, cwd: string): Promise<string | null> {
  if (ctx.rules.issue(cwd) !== null || !(await isFolder(cwd, ctx.rules))) return null;
  const result = await ctx.runner.run(call(ctx, cwd, 'status', 'read', ['rev-parse', '--show-toplevel']));
  if (result.exitCode !== 0) return null;
  const line = firstLine(result.stdout);
  if (line === '') return null;
  const root = hostPath(line, ctx.rules);
  if (ctx.rules.issue(root) !== null) return null;
  return rootInCwdSpelling(root, cwd, ctx.rules);
}

/** Like `worktreeRoot`, but NOT_A_GIT_REPO {path} instead of null. */
export async function requireRoot(ctx: GitContext, cwd: string): Promise<string> {
  const root = await worktreeRoot(ctx, cwd);
  if (root === null) throw new CommandError(makeError('NOT_A_GIT_REPO', { path: cwd }));
  return root;
}

/** Commit of `ref` (`<ref>^{commit}`), or null when it does not resolve. */
export async function resolveCommit(ctx: GitContext, cwd: string, ref: string): Promise<string | null> {
  const result = await ctx.runner.run(
    call(ctx, cwd, 'status', 'read', [
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      `${ref}^{commit}`,
    ]),
  );
  if (result.exitCode !== 0) return null;
  const sha = firstLine(result.stdout).toLowerCase();
  return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha) ? sha : null;
}

/** Commit of `HEAD`, or null (no commit yet, no repository). */
export function headCommit(ctx: GitContext, cwd: string): Promise<string | null> {
  return resolveCommit(ctx, cwd, 'HEAD');
}

/** Merge base of two commits, or null. */
export async function mergeBase(ctx: GitContext, cwd: string, a: string, b: string): Promise<string | null> {
  const result = await ctx.runner.run(
    call(ctx, cwd, 'diff', 'read', ['merge-base', '--end-of-options', a, b]),
  );
  if (result.exitCode !== 0) return null;
  const sha = firstLine(result.stdout).toLowerCase();
  return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(sha) ? sha : null;
}

/** Current branch (short name) of the worktree, or null (detached, unborn without a name, error). */
export async function currentBranch(ctx: GitContext, cwd: string): Promise<string | null> {
  const result = await ctx.runner.run(
    call(ctx, cwd, 'status', 'read', ['symbolic-ref', '--quiet', '--short', 'HEAD']),
  );
  if (result.exitCode !== 0) return null;
  const branch = firstLine(result.stdout);
  return branch === '' ? null : branch;
}

/** Absolute host path of a repository-relative git path; null if it would leave the root or is unsafe. */
export function absoluteIn(root: string, relative: string, rules: PathRules): string | null {
  const segments = relative.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const full = rules.join(root, segments.join(rules.separator));
  return rules.issue(full) === null && rules.isInside(full, root) ? full : null;
}
