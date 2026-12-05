import { liveWorktree, type WorktreeRef } from '@shared/model';

/**
 * The port block of a worktree session (ADR-251): 10 ports from `WorktreeRef.portBase`; the first one
 * reaches Claude, the project's setup and teardown and every terminal of the session as
 * `PARALLAX_WORKTREE_PORT`. WP-151: shared by the worktree notice, the session header and the terminal tab.
 */

/** Ports of one worktree's block. */
export const WORKTREE_PORT_BLOCK = 10;

/** The variable that carries the first port of the block (the server's `WORKTREE_PORT_ENV`). */
export const WORKTREE_PORT_ENV = 'PARALLAX_WORKTREE_PORT';

export interface PortRange {
  from: number;
  to: number;
}

/** First and last port of the block that starts at `portBase`. */
export function portRange(portBase: number): PortRange {
  return { from: portBase, to: portBase + WORKTREE_PORT_BLOCK - 1 };
}

/** The block of a session's worktree while it exists (removed worktree, no block: null). */
export function worktreePorts(worktree: WorktreeRef | null | undefined): PortRange | null {
  const portBase = liveWorktree(worktree)?.portBase ?? null;
  return portBase === null ? null : portRange(portBase);
}
