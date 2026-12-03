/**
 * WP-130 (ADR-275): the engine follows the CLI's working directory – `fake:worktree` (EnterWorktree
 * into a folder under the fake files root, `init.cwd` there in the next turns) and
 * `fake:worktree-exit` (back). `Entry.workDir` persists and reaches the summary, the branch lookup
 * runs in the new folder; the start folder (`Entry.cwd`) never changes.
 */
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import { FAKE_WORKTREE_EXIT_ANSWER, FAKE_WORKTREE_NAME } from '../backend/fake/phase3';
import { CommandError } from '../sync/ports';
import {
  HARNESS_CWD,
  createEngineHarness,
  type EngineHarness,
  type EngineHarnessOptions,
} from './testing/harness';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const harnesses: EngineHarness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

async function setup(options: EngineHarnessOptions = {}): Promise<EngineHarness> {
  const h = await createEngineHarness(options);
  harnesses.push(h);
  return h;
}

async function idle(h: EngineHarness, entryId: EntryId): Promise<void> {
  await h.waitFor(() => h.facts(entryId).runState === 'idle');
  await h.settle();
}

describe('working directory of the CLI (WP-130, ADR-275)', () => {
  it('EnterWorktree → workDir in entry and summary, the branch looked up there; ExitWorktree → back', async () => {
    const lookups: string[] = [];
    const h = await setup({
      gitBranch: (cwd) => {
        lookups.push(cwd);
        return Promise.resolve(null);
      },
    });
    const entryId = await h.create('fake:worktree');
    await idle(h, entryId);
    const worktree = h.stores.registry.get(entryId)?.workDir ?? null;
    expect(worktree).not.toBeNull();
    expect(path.basename(worktree ?? '')).toBe(FAKE_WORKTREE_NAME);
    expect(h.stores.registry.get(entryId)?.cwd).toBe(HARNESS_CWD);
    expect(h.summary(entryId).workDir).toBe(worktree);
    await h.waitFor(() => lookups.includes(worktree ?? ''));

    // The next turn's init reports the worktree: it stays.
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Reply with exactly: OK' } });
    await h.waitFor(() => h.facts(entryId).runState !== 'idle');
    await idle(h, entryId);
    expect(h.stores.registry.get(entryId)?.workDir).toBe(worktree);

    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'fake:worktree-exit' } });
    await h.waitFor(() =>
      h.publisher
        .opsOf(entryId)
        .some(
          (op) =>
            op.op === 'item.upsert' &&
            op.item.kind === 'assistant_text' &&
            op.item.text === FAKE_WORKTREE_EXIT_ANSWER,
        ),
    );
    await idle(h, entryId);
    expect(h.stores.registry.get(entryId)?.workDir).toBeNull();
    expect(h.summary(entryId).workDir).toBeNull();
  });

  it('a new process starts in cwd (resume refused, worktree gone): its init ends the working directory', async () => {
    const h = await setup();
    const entryId = await h.create('fake:worktree');
    await idle(h, entryId);
    expect(h.stores.registry.get(entryId)?.workDir).not.toBeNull();
    // The fake does not re-enter the worktree on resume – like a CLI that refused it.
    await h.cmd({ name: 'session.close', entryId });
    await h.waitFor(() => h.facts(entryId).runState === 'sleeping');
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Reply with exactly: OK' } });
    await h.waitFor(() => h.stores.registry.get(entryId)?.workDir === null);
    await idle(h, entryId);
    expect(h.stores.registry.get(entryId)?.cwd).toBe(HARNESS_CWD);
  });

  it('the worktree is gone (removed outside a turn): the next branch lookup falls back to cwd', async () => {
    const gone = new Set<string>();
    const lookups: string[] = [];
    const h = await setup({
      checkCwd: (cwd) =>
        gone.has(cwd) ? Promise.reject(new CommandError(makeError('CWD_NOT_FOUND'))) : Promise.resolve(),
      gitBranch: (cwd) => {
        lookups.push(cwd);
        return Promise.resolve(null);
      },
    });
    const entryId = await h.create('fake:worktree');
    await idle(h, entryId);
    const worktree = h.stores.registry.get(entryId)?.workDir ?? null;
    if (worktree === null) throw new Error('workDir missing');
    gone.add(worktree);
    lookups.length = 0;
    // The end of the next turn looks the branch up (its init still names the worktree: no change).
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Reply with exactly: OK' } });
    await h.waitFor(() => h.stores.registry.get(entryId)?.workDir === null);
    await idle(h, entryId);
    expect(h.summary(entryId).workDir).toBeNull();
    await h.waitFor(() => lookups.includes(HARNESS_CWD));
    expect(lookups).not.toContain(worktree);
  });

  it('another error of the folder check keeps the working directory', async () => {
    let failing: string | null = null;
    const h = await setup({
      checkCwd: (cwd) => (cwd === failing ? Promise.reject(new Error('EBUSY')) : Promise.resolve()),
    });
    const entryId = await h.create('fake:worktree');
    await idle(h, entryId);
    const worktree = h.stores.registry.get(entryId)?.workDir ?? null;
    expect(worktree).not.toBeNull();
    failing = worktree;
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'Reply with exactly: OK' } });
    await h.waitFor(() => h.facts(entryId).runState !== 'idle');
    await idle(h, entryId);
    expect(h.stores.registry.get(entryId)?.workDir).toBe(worktree);
  });
});
