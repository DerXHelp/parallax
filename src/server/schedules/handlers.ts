/**
 * The host commands `schedule.*` (WP-160 §5.1, protocol.ts) – a `HostCommandHandler` over the planner,
 * late bound to the session engine (`Scheduler.attachEngine` in compose.ts). The hub parsed the command
 * (zod) and checked the level of a paired computer (`REMOTE_ALLOWED_COMMANDS`: get, runNow, markSeen;
 * `REMOTE_MANAGE_COMMANDS`: save, delete, setPaused, setAllPaused).
 *
 * `schedule.save` checks like `session.create`: SCHEDULE_NOT_FOUND for an unknown `id`,
 * SCHEDULE_LIMIT_REACHED {max}, the profile (PROFILE_NOT_FOUND), the folder (`checkCwd`), the mode
 * (MODE_NOT_ALLOWED), a worktree only in a git repository (NOT_A_GIT_REPO). `schedule.runNow` keeps the
 * stop epoch and the access of the command (taken before anything is awaited) and skips the checks for
 * lateness, a busy previous run and a known limit (`manual`).
 */
import type { CommandResult, HostCommand, HostCommandName } from '@shared/protocol';
import { CommandError, type CommandContext, type HostCommandHandler } from '../sync/ports';
import { makeError } from '@shared/errors';
import type { Scheduler } from './scheduler';

export const SCHEDULE_COMMAND_NAMES = [
  'schedule.save',
  'schedule.get',
  'schedule.delete',
  'schedule.setPaused',
  'schedule.setAllPaused',
  'schedule.runNow',
  'schedule.markSeen',
] as const satisfies readonly HostCommandName[];

export function createScheduleCommands(scheduler: Scheduler): HostCommandHandler {
  return {
    names: SCHEDULE_COMMAND_NAMES,
    async handle(cmd: HostCommand, ctx: CommandContext): Promise<unknown> {
      switch (cmd.name) {
        case 'schedule.save': {
          const input = cmd.schedule;
          scheduler.assertSavable(input);
          await scheduler.engine().checkScheduleTarget({
            cwd: input.cwd,
            profileId: input.profileId,
            permissionMode: input.permissionMode,
            worktree: input.worktree !== null,
          });
          // Checked again synchronously (another save may have come in while the folder was checked).
          return scheduler.save(input) satisfies CommandResult<'schedule.save'>;
        }
        case 'schedule.get':
          return scheduler.get(cmd.scheduleId) satisfies CommandResult<'schedule.get'>;
        case 'schedule.delete':
          scheduler.remove(cmd.scheduleId);
          return {} satisfies CommandResult<'schedule.delete'>;
        case 'schedule.setPaused':
          return scheduler.setPaused(
            cmd.scheduleId,
            cmd.paused,
          ) satisfies CommandResult<'schedule.setPaused'>;
        case 'schedule.setAllPaused':
          scheduler.setAllPaused(cmd.paused);
          return {} satisfies CommandResult<'schedule.setAllPaused'>;
        case 'schedule.runNow': {
          // WP-123: the stop epoch (and a paired computer's epoch) of the command's arrival.
          const arrival = scheduler.engine().scriptArrival(ctx.access);
          return (await scheduler.runNow(cmd.scheduleId, arrival)) satisfies CommandResult<'schedule.runNow'>;
        }
        case 'schedule.markSeen':
          scheduler.markSeen(cmd.scheduleId);
          return {} satisfies CommandResult<'schedule.markSeen'>;
        default:
          throw new CommandError(makeError('NOT_IMPLEMENTED', { command: cmd.name }));
      }
    },
  };
}
