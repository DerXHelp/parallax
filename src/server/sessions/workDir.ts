/**
 * WP-130 (ADR-275): the working directory of the CLI, followed from what it reports – `EnterWorktree`
 * moves it into a worktree (the live result names `worktreePath`), `ExitWorktree` back to the start
 * folder. `system/init` (every turn, `SessionDetail.init.cwd`) confirms it: the CLI back in `cwd`
 * (a resume it refused inside the worktree, a worktree that is gone) ends the working directory; any
 * other folder there changes nothing (a Bash `cd` is no worktree switch).
 *
 * Only calls of the main agent, finished without an error, each once per process. A path with an
 * issue (relative, UNC, device …) is ignored. The start and resume folder stays `Entry.cwd` – the
 * CLI re-enters the worktree on resume by itself.
 */
import { z } from 'zod';
import type { Entry } from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { SessionOp } from '@shared/protocol';
import { HOST_PATH_RULES } from '../lib/paths';

/** Tool calls remembered per process at most (the oldest is forgotten first). */
export const WORK_DIR_SEEN_MAX = 256;

/** The live `tool_use_result` of `EnterWorktree` (tolerant: other fields pass). */
const enterResultSchema = z.object({ worktreePath: z.string().min(1) });

export interface WorkDirChange {
  /** The new `Entry.workDir`; undefined = unchanged. */
  workDir?: string | null;
  /**
   * An `ExitWorktree` call is under way inside a worktree (from its first upsert to its end) – keep
   * off the worktree folder (HEAD watch) so the CLI can delete it.
   */
  exiting: boolean;
}

export class WorkDirTracker {
  private readonly seen = new Set<string>();
  /** `ExitWorktree` calls started and not ended yet (the end comes with the result or the turn's end). */
  private readonly exits = new Set<string>();

  constructor(
    private readonly rules: PathRules = HOST_PATH_RULES,
    private readonly max = WORK_DIR_SEEN_MAX,
  ) {}

  /** What `ops` change for an entry in `entry.cwd` that works in `entry.workDir` now. */
  observe(ops: readonly SessionOp[], entry: Pick<Entry, 'cwd' | 'workDir'>): WorkDirChange {
    let current = entry.workDir;
    for (const op of ops) {
      if (op.op === 'detail.patch') {
        const cwd = op.patch.init?.cwd;
        if (cwd !== undefined && current !== null && this.rules.equal(cwd, entry.cwd)) current = null;
        continue;
      }
      if (op.op !== 'item.upsert' || op.item.kind !== 'tool_call') continue;
      const item = op.item;
      if (item.parentToolUseId !== null) continue;
      if (item.toolName !== 'EnterWorktree' && item.toolName !== 'ExitWorktree') continue;
      if (item.toolName === 'ExitWorktree') {
        if (isUnderWay(item.status)) this.exits.add(item.toolUseId);
        else this.exits.delete(item.toolUseId);
      }
      if (item.status !== 'done') continue;
      if (item.result === null || item.result.isError || this.seen.has(item.toolUseId)) continue;
      this.remember(item.toolUseId);
      if (item.toolName === 'ExitWorktree') {
        current = null;
        continue;
      }
      const parsed = enterResultSchema.safeParse(item.result.structured);
      if (!parsed.success) continue;
      const path = parsed.data.worktreePath;
      if (this.rules.issue(path) !== null) continue;
      current = this.rules.equal(path, entry.cwd) ? null : path;
    }
    const exiting = current !== null && this.exits.size > 0;
    return current === entry.workDir ? { exiting } : { workDir: current, exiting };
  }

  /** The turn ended: a call that never reported its end (interrupted) is no longer under way. */
  endTurn(): void {
    this.exits.clear();
  }

  private remember(toolUseId: string): void {
    this.seen.add(toolUseId);
    if (this.seen.size <= this.max) return;
    const [oldest] = this.seen;
    if (oldest !== undefined) this.seen.delete(oldest);
  }
}

function isUnderWay(status: string): boolean {
  return status === 'pending' || status === 'awaiting_decision' || status === 'running';
}
