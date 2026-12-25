import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { POSIX_PATHS, WIN32_PATHS, type PathRules } from '@shared/paths';
import type { CommandOf } from '@shared/protocol';
import { SAMPLE_IDS, sampleId, sampleWorktreeRef } from '@shared/samples';
import { makeTempHome } from '../http/testServer';
import { createGitCommands, sessionDiffBase, type GitCommandDeps, type GitEntry } from './commands';
import type { GitRunner } from './runner';
import { createTestRepo } from './testRepo';

const CTX = { clientId: SAMPLE_IDS.client, cmdId: 'c1' };

/**
 * Deps of `createGitCommands` around `runner`; `entry` = the only known entry (SAMPLE_IDS.entry).
 * `entryEnv`/`hostEnv` are the spies of the two environments.
 */
function depsWith(
  runner: GitRunner,
  options: { rules?: PathRules; entry?: GitEntry; env?: Record<string, string> } = {},
) {
  const env = options.env ?? {};
  const entryEnv = vi.fn(() => Promise.resolve(env));
  const hostEnv = vi.fn(() => env);
  const deps: GitCommandDeps = {
    runner,
    ...(options.rules === undefined ? {} : { rules: options.rules }),
    entry: (entryId) => (entryId === SAMPLE_IDS.entry ? (options.entry ?? null) : null),
    env: entryEnv,
    hostEnv,
    sessionFiles: () => Promise.resolve(null),
    setBaseSha: vi.fn(),
    headChanged: vi.fn(),
    removeWorktree: vi.fn(() => Promise.resolve()),
  };
  return { deps, entryEnv, hostEnv };
}

/** A runner that must never run (the path is rejected before git starts); `calls` counts every try. */
function untouchedRunner() {
  const calls = vi.fn();
  const fail = (): Promise<never> => {
    calls();
    return Promise.reject(new Error('git must not run'));
  };
  const runner: GitRunner = { run: fail, ok: fail, executable: () => Promise.resolve(null) };
  return { runner, calls };
}

function branchesOf(cwd: string): CommandOf<'git.branches'> {
  return { name: 'git.branches', cwd };
}

describe('sessionDiffBase (ADR-253)', () => {
  it('a worktree session: the merge base with baseRef, even after baseRef moved on', async () => {
    const repo = await createTestRepo();
    const fork = (await repo.git(['rev-parse', 'HEAD'])).trim();
    const wt = path.join(repo.root, '.claude', 'worktrees', 'side');
    await repo.git(['worktree', 'add', '-q', '-b', 'side', wt]);
    await repo.write('later.txt', 'main moves on\n');
    await repo.commitAll('later on main');
    await repo.git(['commit', '-q', '--allow-empty', '-m', 'work on side'], wt);
    const worktree = sampleWorktreeRef({
      repoRoot: repo.root,
      path: wt,
      branch: 'side',
      baseRef: 'main',
      baseSha: fork,
    });
    const remember = vi.fn();
    expect(await sessionDiffBase(repo.ctx, { cwd: wt, worktree, baseSha: null }, remember)).toBe(fork);
    // baseRef gone: the stored baseSha.
    const gone = { ...worktree, baseRef: 'deleted-branch' };
    expect(await sessionDiffBase(repo.ctx, { cwd: wt, worktree: gone, baseSha: null }, remember)).toBe(fork);
    expect(remember).not.toHaveBeenCalled();
  });

  it('a stored base that no longer exists: the current HEAD, not stored; none yet: HEAD, stored', async () => {
    const repo = await createTestRepo();
    const head = (await repo.git(['rev-parse', 'HEAD'])).trim();
    const remember = vi.fn();
    const unknown = 'c'.repeat(40);
    expect(
      await sessionDiffBase(repo.ctx, { cwd: repo.root, worktree: null, baseSha: unknown }, remember),
    ).toBe(head);
    expect(remember).not.toHaveBeenCalled();
    expect(await sessionDiffBase(repo.ctx, { cwd: repo.root, worktree: null, baseSha: null }, remember)).toBe(
      head,
    );
    expect(remember).toHaveBeenCalledWith(head);
  });

  it("WP-130 (ADR-275): the CLI's worktree from an older commit: the merge base with baseSha, never stored", async () => {
    const repo = await createTestRepo();
    const fork = (await repo.git(['rev-parse', 'HEAD'])).trim();
    await repo.write('local.txt', 'an unpushed commit on main\n');
    const baseSha = await repo.commitAll('local work');
    // Like EnterWorktree with `fresh`: the worktree starts at an older commit than the session's base.
    const wt = path.join(repo.root, '.claude', 'worktrees', 'fix');
    await repo.git(['worktree', 'add', '-q', '-b', 'worktree-fix', wt, fork]);
    await repo.git(['commit', '-q', '--allow-empty', '-m', 'work in the worktree'], wt);
    const remember = vi.fn();
    expect(
      await sessionDiffBase(repo.ctx, { cwd: wt, worktree: null, baseSha, followed: true }, remember),
    ).toBe(fork);
    // No base yet (an entry from before WP-111): the worktree's HEAD, not stored.
    const head = (await repo.git(['rev-parse', 'HEAD'], wt)).trim();
    expect(
      await sessionDiffBase(repo.ctx, { cwd: wt, worktree: null, baseSha: null, followed: true }, remember),
    ).toBe(head);
    expect(remember).not.toHaveBeenCalled();
  });

  it('an unborn repository: null (the empty tree), nothing stored', async () => {
    const repo = await createTestRepo({ empty: true });
    const remember = vi.fn();
    expect(
      await sessionDiffBase(repo.ctx, { cwd: repo.root, worktree: null, baseSha: null }, remember),
    ).toBeNull();
    expect(remember).not.toHaveBeenCalled();
  });
});

describe('createGitCommands', () => {
  it('without deps (the scaffolding): NOT_IMPLEMENTED for every name', async () => {
    const handler = createGitCommands();
    expect(handler.names).toContain('worktree.remove');
    await expect(
      handler.handle({ name: 'git.status', entryId: SAMPLE_IDS.entry }, CTX),
    ).rejects.toMatchObject({ error: { code: 'NOT_IMPLEMENTED' } });
  });
});

describe('git.branches {cwd} (WP-161, plan form without a session)', () => {
  it("the repository's branches from any folder inside it, with the host's environment", async () => {
    const repo = await createTestRepo();
    await repo.git(['branch', 'feature/a']);
    await mkdir(path.join(repo.root, 'src'));
    const { deps, entryEnv, hostEnv } = depsWith(repo.runner, { env: repo.env });
    const handler = createGitCommands(deps);
    for (const cwd of [repo.root, path.join(repo.root, 'src')]) {
      const result = (await handler.handle(branchesOf(cwd), CTX)) as {
        branches: { name: string; current: boolean }[];
        truncated: boolean;
      };
      expect(result.truncated).toBe(false);
      expect(result.branches.map((b) => b.name).sort()).toEqual(['feature/a', 'main']);
      expect(result.branches.find((b) => b.name === 'main')?.current).toBe(true);
    }
    expect(hostEnv).toHaveBeenCalled();
    expect(entryEnv).not.toHaveBeenCalled();
  });

  it('a folder outside a repository or a missing folder: NOT_A_GIT_REPO with the path', async () => {
    const repo = await createTestRepo();
    const plain = await makeTempHome('plain-');
    const handler = createGitCommands(depsWith(repo.runner, { env: repo.env }).deps);
    for (const cwd of [plain, path.join(plain, 'missing')]) {
      await expect(handler.handle(branchesOf(cwd), CTX)).rejects.toMatchObject({
        error: { code: 'NOT_A_GIT_REPO', params: { path: cwd } },
      });
    }
  });

  it('Windows rules: UNC, device and ADS paths are rejected before git runs', async () => {
    const { runner, calls } = untouchedRunner();
    const handler = createGitCommands(depsWith(runner, { rules: WIN32_PATHS }).deps);
    for (const cwd of [
      '\\\\server\\share\\repo',
      '\\\\?\\C:\\repo',
      '\\\\.\\C:\\repo',
      '//server/share/repo',
      'C:\\repo:stream',
      'C:\\repo\\..\\other',
      'repo',
    ]) {
      await expect(handler.handle(branchesOf(cwd), CTX)).rejects.toMatchObject({
        error: { code: 'NOT_A_GIT_REPO', params: { path: cwd } },
      });
    }
    expect(calls).not.toHaveBeenCalled();
  });

  it('Linux rules: pseudo file systems, relative and dot segments are rejected before git runs', async () => {
    const { runner, calls } = untouchedRunner();
    const handler = createGitCommands(depsWith(runner, { rules: POSIX_PATHS }).deps);
    for (const cwd of ['/proc/self/cwd', '/sys/kernel', '/dev/shm', 'repo', '/home/u/../root', 'C:\\repo']) {
      await expect(handler.handle(branchesOf(cwd), CTX)).rejects.toMatchObject({
        error: { code: 'NOT_A_GIT_REPO', params: { path: cwd } },
      });
    }
    expect(calls).not.toHaveBeenCalled();
  });

  it("with entryId unchanged: the entry's folder and environment; an unknown entry: ENTRY_NOT_FOUND", async () => {
    const repo = await createTestRepo();
    const { deps, entryEnv, hostEnv } = depsWith(repo.runner, {
      env: repo.env,
      entry: { cwd: repo.root, worktree: null, baseSha: null },
    });
    const handler = createGitCommands(deps);
    const result = (await handler.handle({ name: 'git.branches', entryId: SAMPLE_IDS.entry }, CTX)) as {
      branches: { name: string }[];
    };
    expect(result.branches.map((b) => b.name)).toEqual(['main']);
    expect(entryEnv).toHaveBeenCalledWith(SAMPLE_IDS.entry);
    expect(hostEnv).not.toHaveBeenCalled();
    await expect(
      handler.handle({ name: 'git.branches', entryId: sampleId('en', 2) }, CTX),
    ).rejects.toMatchObject({ error: { code: 'ENTRY_NOT_FOUND' } });
  });
});

describe('git.diff {onlySessionFiles} behind a link (WP-167)', () => {
  it("files the session names through the link count as the session's files", async () => {
    const repo = await createTestRepo();
    await repo.write('mine.txt', 'm\n');
    await repo.write('other.txt', 'o\n');
    const link = path.join(await makeTempHome('link-'), 'linked');
    await symlink(repo.root, link, 'junction');
    const { deps } = depsWith(repo.runner, {
      env: repo.env,
      entry: { cwd: link, worktree: null, baseSha: null },
    });
    deps.sessionFiles = () => Promise.resolve([path.join(link, 'mine.txt')]);
    const result = (await createGitCommands(deps).handle(
      { name: 'git.diff', entryId: SAMPLE_IDS.entry, scope: 'uncommitted', onlySessionFiles: true },
      CTX,
    )) as { files: { path: string }[] };
    expect(result.files.map((file) => file.path)).toEqual(['mine.txt']);
  });
});
