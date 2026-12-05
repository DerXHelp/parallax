import { describe, expect, it } from 'vitest';
import { sampleTime, sampleWorktreeRef } from '@shared/samples';
import { portRange, worktreePorts, WORKTREE_PORT_ENV } from './worktree-ports';

/** WP-151: the port block of a worktree session. */

describe('worktree ports', () => {
  it('a block of ten ports', () => {
    expect(portRange(41000)).toEqual({ from: 41000, to: 41009 });
    expect(WORKTREE_PORT_ENV).toBe('PARALLAX_WORKTREE_PORT');
  });

  it('only a live worktree with a block has ports', () => {
    expect(worktreePorts(sampleWorktreeRef({ portBase: 41020 }))).toEqual({ from: 41020, to: 41029 });
    expect(worktreePorts(sampleWorktreeRef({ portBase: null }))).toBeNull();
    expect(worktreePorts(sampleWorktreeRef({ removedAt: sampleTime(5) }))).toBeNull();
    expect(worktreePorts(null)).toBeNull();
    expect(worktreePorts(undefined)).toBeNull();
  });
});
