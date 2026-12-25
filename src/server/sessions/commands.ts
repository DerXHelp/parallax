/**
 * Commands of the engine (WP-13 §3.5.6; WP-02 §7.5, vorrangig architecture §5.2; Phase 2 WP-30
 * §4.12). General rules: shutdown running → SERVER_SHUTTING_DOWN; unknown entry → ENTRY_NOT_FOUND;
 * runState `external` → only the console-safe commands, else SESSION_EXTERNAL; archived entry →
 * only the read-mode commands, else SESSION_ARCHIVED (ADR-106) – both gates are checked again
 * inside the lifecycle lock (`assertEntryGate`, R4-01); host commands (`profile.*`,
 * `fs.listDirectory`; Phase 3 `file.*`, `files.*`, `editor.detect` – ADR-140) go to the
 * `HostCommandHandler` with that name (ADR-101), none → NOT_IMPLEMENTED; unexpected errors → logged, INTERNAL_ERROR. Results match
 * `commandResultSchemas` (the hub checks them again). WP-34: image attachments (attachments.ts,
 * ADR-103), external console (external.ts, ADR-104), continue after the rate limit
 * (continuePlan.ts, ADR-112). Phase 3 (WP-51, WP-50 §4.12): PDF/file attachments and pastes
 * (attachments.ts, ADR-146), `session.stopTask` (ADR-149), `plan.list`/`plan.read` (ADR-148) and
 * `approve_fresh_context` (freshContext.ts, ADR-147). WP-63: `session.remove` (remove from
 * Parallax only, files stay). WP-64: `session.setRemoteControl` and the Remote Control default of
 * new entries (remoteControl.ts); archive/remove end the remote session first. WP-67:
 * `session.info`, `session.mcpAction`, `session.reload` (sessionInfo.ts; only with a running
 * process, no auto-wake). WP-69: `session.subagentTranscript` (subagentTranscript.ts; reads the CLI's
 * agent transcript, no process needed). WP-70: `session.setOutputStyle` (outputStyle.ts; a dormant
 * entry starts without a turn). WP-77: `session.setDraft` (ADR-210; every entry state) – a sent
 * prompt clears the draft it was sent from. WP-110 (routing only): `session.setUnread` (unread.ts,
 * WP-112) and `session.create` with `worktree` (worktrees.ts, WP-111). WP-111: the git service's
 * commands `git.*`/`worktree.*` (worktrees.ts → git/commands.ts) and `review.*` (review.ts) are host
 * commands the engine answers itself (they need its entries); `session.create` records the diff base
 * (`Entry.baseSha` = HEAD, ADR-253) and creates a worktree (CR10: `git worktree add` and the files of
 * the start prompt before the entry – a failure is the command's error; then asynchronously
 * `.worktreeinclude` and the setup, state `worktreeSetup`, the start prompt waits for the setup); start
 * commands answer SESSION_BUSY while it runs, "Start anyway" (`session.resume`/`sendPrompt` after a
 * failed setup) releases the held prompt. WP-123: every command remembers the stop epoch of its arrival;
 * after an emergency stop (stopWork.ts) it starts nothing and sends nothing any more. WP-141 (ADR-294):
 * `decision.reviewPlan`/`cancelPlanReview` (planReview/run.ts) and `decision.resolvePlanFinding` (broker).
 * WP-161: `session.schedulePrompt`/`session.laterPrompt` ("Send later", laterPrompts.ts; archiving discards
 * them); every own command on the run of a plan marks it attended (never stopped for its maximum run
 * time) – except those that only read or touch Parallax's own marks (`UNATTENDED_COMMANDS`).
 */
import { rm, rmdir } from 'node:fs/promises';
import { LIMITS, type ClientId, type PermissionMode, type ProfileId } from '@shared/common';
import { makeError } from '@shared/errors';
import {
  currentSessionId,
  draftTotalChars,
  editorExecutableIssue,
  type Entry,
  type PlanDecision,
  type Settings,
  type SettingsPatch,
} from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { ScheduledRun } from '@shared/schedules';
import * as repo from '../git/repo';
import { HOST_PATH_RULES, pathModuleOf } from '../lib/paths';
import {
  isHostCommand,
  type Command,
  type CommandOf,
  type CommandResult,
  type HostCommand,
  type SessionOp,
} from '@shared/protocol';
import { isGitCommand } from '../git/commands';
import { newestWithin } from '../sync/lib/payload';
import { CommandError, type CommandContext, type HostCommandHandler } from '../sync/ports';
import { checkAttachments, checkPastes, materializeAttachments, type PromptAttachments } from './attachments';
import { applyModelSettings, claudeModelOf, updateClaudeModel } from './claudeSettings';
import { cancelContinue, planContinue } from './continuePlan';
import {
  assertEntryGate,
  assertWithoutWork,
  commandError,
  errorMessage,
  errorPayloadOf,
  gaugeOf,
  type EngineCore,
  type EntryCommand,
  type EntryState,
  type HeldStart,
  type StopEpoch,
} from './entryState';
import { consoleCommand, openExternal, openInTerminal, returnFromExternal } from './external';
import { approveFreshContext } from './freshContext';
import { catalogOrFallback, toModelCatalog } from './models';
import { endRemoteBeforeClose, setRemoteControl } from './remoteControl';
import { cancelPlanReview, startPlanReview } from './planReview/run';
import { closeRuntime, deliverPrompt, startRuntime } from './runtime';
import { setOutputStyle } from './outputStyle';
import { mcpAction, readSessionInfo, reloadSession } from './sessionInfo';
import { askSideQuestion, cancelSideQuestion, deleteSideQuestionThread } from './sideQuestions';
import { readSubagentTranscript } from './subagentTranscript';
import { capTitle, implementPlanPrompt, newConversation, titleFromPrompt } from './summary';
import { handleReviewCommand, isReviewCommand } from './review';
import { reportUndelivered } from './stopWork';
import { discardLaterPrompts, laterPromptAction, schedulePrompt } from './laterPrompts';
import { deliverOwnPrompt } from './ownPrompt';
import { regenerateTitle } from './titles';
import { setUnread } from './unread';
import {
  addSessionWorktree,
  createSessionWorktree,
  engineGitRunner,
  finishSessionWorktree,
  handleGitCommand,
  hostGitEnv,
  releaseHeldStart,
  scriptArrival,
  scriptOrigin,
  sessionBaseSha,
  setupBusy,
  setupRunning,
  type ScriptArrival,
  type WorktreePlan,
} from './worktrees';

export interface CommandEngine {
  readonly core: EngineCore;
  state(entryId: string): EntryState | undefined;
  /** Registers a new entry (registry + summary) and returns its state. */
  createEntry(entry: Entry, promptTitle: string | null): EntryState;
  /**
   * WP-63: drops a (closed) entry from the engine, the registry and every window (`summary.remove`,
   * host state); its files stay on disk.
   */
  removeEntry(s: EntryState): void;
  /** Entries with a process (counted BEFORE closing, R0-19). */
  runningCount(): number;
  /** server.shutdown: flag + `setImmediate(onShutdownRequested)` after the ack. */
  requestShutdown(): void;
  /** ADR-101: handlers of the host commands (names disjoint). */
  readonly hostCommands: readonly HostCommandHandler[];
  /** After a successful settings.update: host state, sleep re-plan, `onSettingsChanged`. */
  settingsChanged(prev: Settings, next: Settings): void;
}

export async function handleCommand(
  engine: CommandEngine,
  cmd: Command,
  ctx: CommandContext,
): Promise<unknown> {
  try {
    engine.core.assertRunning();
    switch (cmd.name) {
      case 'session.create':
        return await createSession(engine, cmd, ctx);
      case 'settings.update': {
        assertSettingsAccess(cmd.patch, ctx);
        assertHostSettings(cmd.patch);
        const prev = engine.core.stores.settings.get();
        const settings = engine.core.stores.settings.update(cmd.patch);
        engine.settingsChanged(prev, settings);
        return { settings } satisfies CommandResult<'settings.update'>;
      }
      case 'server.shutdown': {
        const sessionsStopped = engine.runningCount();
        engine.requestShutdown();
        return { sessionsStopped } satisfies CommandResult<'server.shutdown'>;
      }
      default:
        if (isHostCommand(cmd)) return await hostCommand(engine, cmd, ctx);
        return await entryCommand(engine, cmd, ctx);
    }
  } catch (error) {
    if (error instanceof CommandError) throw error;
    engine.core.reportError(error, `command ${cmd.name}`);
    throw new CommandError(makeError('INTERNAL_ERROR', { command: cmd.name }));
  }
}

/** WP-111: commands that start the process – refused while the worktree is created or set up. */
const SETUP_BLOCKED: ReadonlySet<EntryCommand['name']> = new Set<EntryCommand['name']>([
  'session.sendPrompt',
  'session.resume',
  'session.regenerateTitle',
  'session.askSideQuestion',
  'session.setOutputStyle',
  'session.openExternal',
  'session.openInTerminal',
  'session.switchConversation',
  'decision.respond',
]);

/**
 * WP-161 (§2 D): commands that do not count as the user taking part in a scheduled run – they only read,
 * or touch what is Parallax's own (draft, unread mark, pin).
 */
const UNATTENDED_COMMANDS: ReadonlySet<EntryCommand['name']> = new Set<EntryCommand['name']>([
  'transcript.loadEarlier',
  'session.getContext',
  'session.refreshModels',
  'session.info',
  'session.subagentTranscript',
  'session.consoleCommand',
  'plan.list',
  'plan.read',
  'session.setDraft',
  'session.setUnread',
  'session.setPinned',
]);

function notImplemented(name: string): CommandError {
  return commandError('NOT_IMPLEMENTED', { command: name });
}

/**
 * WP-102: the shared schema accepts an editor path of either shape (Windows or POSIX); a host stores
 * only one its own rules accept → VALIDATION_FAILED {field: 'editor.executable', reason}.
 */
export function assertHostSettings(patch: SettingsPatch, rules: PathRules = HOST_PATH_RULES): void {
  const executable = patch.editor?.executable;
  if (executable === undefined || executable === null) return;
  const issue = editorExecutableIssue(executable, rules);
  if (issue !== null) throw commandError('VALIDATION_FAILED', { field: 'editor.executable', reason: issue });
}

/**
 * Security review WP-109 (WP-76 §B.13): settings that start programs on this computer's desktop – the
 * editor and the console (terminal emulator, Git Bash) – change only from a window of this computer.
 * The view "Manage" hides those sections; the server enforces it.
 */
export const LOCAL_ONLY_SETTINGS = ['editor', 'console'] as const satisfies readonly (keyof SettingsPatch)[];

export function assertSettingsAccess(patch: SettingsPatch, ctx: CommandContext): void {
  if ((ctx.access ?? 'local') === 'local') return;
  if (LOCAL_ONLY_SETTINGS.some((key) => patch[key] !== undefined)) {
    throw commandError('REMOTE_NOT_ALLOWED', { command: 'settings.update' });
  }
}

/** ADR-101: the handler that lists the name; its CommandErrors pass through unchanged. */
async function hostCommand(engine: CommandEngine, cmd: HostCommand, ctx: CommandContext): Promise<unknown> {
  // WP-111: answered by the engine (entries, environments, review state).
  if (isGitCommand(cmd)) return handleGitCommand(engine, cmd, ctx);
  if (isReviewCommand(cmd)) return handleReviewCommand(engine, cmd);
  const handler = engine.hostCommands.find((h) => h.names.includes(cmd.name));
  if (handler === undefined) throw notImplemented(cmd.name);
  return handler.handle(cmd, ctx);
}

/** C.3 / R0-09: `bypassPermissions` only if the profile allows it. */
function assertModeAllowed(core: EngineCore, profileId: ProfileId, mode: string | null | undefined): void {
  if (mode === 'bypassPermissions' && !core.allowsBypass(profileId)) {
    throw commandError('MODE_NOT_ALLOWED', { mode, profileId });
  }
}

/** WP-160: where a plan starts its runs (`schedule.save`). */
export interface ScheduleTarget {
  cwd: string;
  profileId: ProfileId;
  /** null = the profile's default mode. */
  permissionMode: PermissionMode | null;
  /** Every run in a new worktree (the folder must be in a git repository). */
  worktree: boolean;
}

/**
 * WP-160 (`schedule.save`): the checks of `session.create` for a plan – the profile (PROFILE_NOT_FOUND),
 * the folder (`checkCwd`: CWD_NOT_FOUND …), the mode (MODE_NOT_ALLOWED) and, with the worktree option, a
 * git repository (NOT_A_GIT_REPO). Throws CommandError.
 */
export async function checkScheduleTarget(core: EngineCore, target: ScheduleTarget): Promise<void> {
  const profile = core.profile(target.profileId);
  if (profile === undefined) throw commandError('PROFILE_NOT_FOUND', { profileId: target.profileId });
  await core.checkCwd(target.cwd);
  assertModeAllowed(core, target.profileId, target.permissionMode ?? profile.defaults.permissionMode);
  if (!target.worktree) return;
  const ctx: repo.GitContext = { runner: engineGitRunner(), env: hostGitEnv(), rules: HOST_PATH_RULES };
  let root: string | null = null;
  try {
    root = await repo.worktreeRoot(ctx, target.cwd);
  } catch (error) {
    core.log.debug({ err: error }, 'schedule target: git could not tell the repository');
  }
  if (root === null) throw commandError('NOT_A_GIT_REPO', { path: target.cwd });
}

async function controlCall<T>(
  method: string,
  call: () => Promise<T>,
  core: EngineCore,
  entryId: string,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    core.log.warn({ err: error, entryId, method }, 'control request failed');
    throw commandError('CLAUDE_CONTROL_FAILED', { method });
  }
}

// ---- session.create ----

async function createSession(
  engine: CommandEngine,
  cmd: CommandOf<'session.create'>,
  ctx: CommandContext,
): Promise<CommandResult<'session.create'>> {
  // WP-123: what arrived before an emergency stop starts nothing after it.
  const arrival = scriptArrival(engine.core, ctx);
  return createSessionCore(engine, cmd, { clientId: ctx.clientId, arrival });
}

/**
 * WP-160: what `session.create` and the run of a plan have in common – the command's fields plus
 * `scheduledRun` (`Entry.scheduledRun`; absent = an ordinary session).
 */
export type NewSessionInput = Omit<CommandOf<'session.create'>, 'name'> & {
  scheduledRun?: ScheduledRun;
  /** WP-165: Remote Control on, whatever `settings.remoteControl.newSessions` says. */
  remoteControl?: true;
  /** WP-165: start the process also without a prompt (else the Claude app does not show the session). */
  startNow?: true;
};

/**
 * WP-160 (ADR-315): the shared core of `session.create` – checks, worktree, entry, start prompt. `clientId`
 * null = no window sent it (a scheduled run); `arrival` = the stop epoch and origin taken when the
 * command (or the plan's start) arrived. The run of a plan writes the registry at once after its entry
 * exists (write-ahead of the planner, WP-160 §5.2).
 */
export async function createSessionCore(
  engine: CommandEngine,
  cmd: NewSessionInput,
  { clientId, arrival }: { clientId: ClientId | null; arrival: ScriptArrival },
): Promise<CommandResult<'session.create'>> {
  const core = engine.core;
  const profileId = cmd.profileId ?? core.claude.profiles.getDefault().id;
  const profile = core.profile(profileId);
  if (profile === undefined) throw commandError('PROFILE_NOT_FOUND', { profileId });
  await core.checkCwd(cmd.cwd);
  const permissionMode = cmd.permissionMode ?? profile.defaults.permissionMode;
  assertModeAllowed(core, profileId, permissionMode);
  const entryId = core.ids.newId('en');
  // WP-111 (ADR-250): the worktree is checked and reserved before the entry – a refusal creates
  // nothing; `git worktree add` and the setup run once the entry exists (finishSessionWorktree).
  const plan: WorktreePlan | null =
    cmd.worktree === undefined
      ? null
      : await createSessionWorktree(core, cmd.cwd, cmd.worktree, { profileId, entryId });
  let pastes: readonly string[];
  let checked: PromptAttachments;
  let baseSha: string | null;
  try {
    // ADR-103/146: pastes and attachments are checked before the entry exists (a bad one creates
    // nothing); files are materialized once the entry exists.
    pastes = checkPastes(cmd.prompt?.text ?? '', cmd.prompt?.pastes ?? []);
    checked = await checkAttachments(core.stores.blobs, cmd.prompt?.attachments ?? [], {
      files: core.stores.attachments !== null,
    });
    // ADR-253: the session diff starts at HEAD of now (a worktree: its base).
    baseSha = plan?.ref.baseSha ?? (await sessionBaseSha(core, cmd.cwd, profileId, entryId));
    core.assertRunning();
  } catch (error) {
    plan?.release();
    throw error;
  }
  const worktree = plan?.ref ?? null;
  const prompt = cmd.prompt;
  // CR10 (code review WP-117): a new worktree exists before its entry. The files of the start prompt
  // first (cheap to drop again), then `git worktree add`; either failure is the error of this command
  // and leaves no entry (and no entry whose folder is missing).
  let held: PromptAttachments | null = null;
  if (plan?.create === true) {
    try {
      if (prompt !== undefined)
        held = await materializeAttachments(core.stores.attachments, entryId, checked);
      await addSessionWorktree(core, plan);
    } catch (error) {
      plan.release();
      if (held !== null && held.paths.length > 0) await discardAttachments(core, entryId);
      core.log.warn({ err: error, entryId }, 'session.create: the worktree could not be prepared');
      throw error instanceof CommandError
        ? error
        : new CommandError(makeError('INTERNAL_ERROR', {}, errorMessage(error)));
    }
  }

  const now = core.now().toISOString();
  // WP-64: `on`/`off` decide now; `follow_claude` starts from the last known default of this
  // profile and takes Claude's own setting after the first readiness.
  const newSessions = core.stores.settings.get().remoteControl.newSessions;
  const remoteControlWanted =
    cmd.remoteControl === true ||
    newSessions === 'on' ||
    (newSessions === 'follow_claude' && core.remoteControlDefault(profileId) === true);
  const given = cmd.title?.trim() ?? '';
  const promptTitle = cmd.prompt === undefined ? null : titleFromPrompt(cmd.prompt.text);
  const entry: Entry = {
    id: entryId,
    createdAt: now,
    profileId,
    cwd: worktree?.path ?? cmd.cwd,
    title: given !== '' ? capTitle(given) : (promptTitle ?? ''),
    titleSource: given !== '' ? 'custom' : promptTitle !== null ? 'prompt' : 'none',
    pinned: false,
    archived: false,
    lastActivityAt: now,
    conversations: [newConversation(core.ids.newId('cv'), now)],
    modelSetting: cmd.model ?? profile.defaults.model,
    lastModel: null,
    claudeModel: null,
    permissionMode,
    effort: cmd.effort ?? profile.defaults.effort,
    fastMode: null,
    cliVersion: null,
    apiKeySource: null,
    lastRunState: 'sleeping',
    contextPct: null,
    lastError: null,
    lastResultExcerpt: null,
    unread: false,
    context: null,
    gitBranch: null,
    external: null,
    continueAt: null,
    remoteControlWanted,
    turnSummary: null,
    lastSeenAt: null,
    worktree,
    baseSha,
    workDir: null,
    pendingStart: null,
    openTextQuestions: 0,
    textQuestionPreview: null,
    scheduledRun: cmd.scheduledRun ?? null,
    laterPromptAt: null,
    laterPromptsHeld: 0,
  };
  const s = engine.createEntry(entry, promptTitle);
  // CR1: the entry carries the port block now (and git has branch and folder) – reservations end.
  plan?.release();
  if (entry.scheduledRun !== null) {
    // WP-160 (§5.2): the run's entry is on disk before its start – a crash now resolves `queued` to it.
    core.stores.registry.flush().catch((error: unknown) => {
      core.log.warn({ err: error, entryId }, 'registry not flushed after a scheduled run was created');
    });
  }
  s.followClaudeDefault = cmd.remoteControl !== true && newSessions === 'follow_claude';
  if (plan?.create === true) {
    // WP-111 (ADR-251): the worktree is finished (and set up) now; the first prompt waits for it.
    s.setWorktreeSetup({ state: 'creating', exitCode: null, terminalId: null, interrupted: false });
    if (prompt !== undefined && held !== null) {
      const start: HeldStart = { text: prompt.text, attachments: held, pastes, clientId, heldAt: now };
      // WP-151: kept in `Entry.pendingStart` – a restart during the setup does not lose it.
      if (core.stopEpoch() === arrival.since) s.setHeldStart(start);
      else reportUndelivered(core, s, start.text);
    }
    void finishSessionWorktree(core, s, plan, arrival);
    return { entryId: entry.id, messageUuid: null };
  }
  if (prompt === undefined && cmd.startNow !== true) return { entryId: entry.id, messageUuid: null };
  const { since } = arrival;
  try {
    if (prompt === undefined) {
      await s.lifecycle.run(() => startRuntime(s, core, { byClientId: clientId, since }));
      return { entryId: entry.id, messageUuid: null };
    }
    const messageUuid = await s.lifecycle.run(async () => {
      const attachments = await materializeForNewEntry(core, s, checked);
      await startRuntime(s, core, { byClientId: clientId, since });
      return deliverPrompt(s, core, prompt.text, 'next', since, { attachments, pastes, own: true });
    });
    return { entryId: entry.id, messageUuid };
  } catch (error) {
    if (error instanceof CommandError && error.error.code === 'SERVER_SHUTTING_DOWN') throw error;
    if (core.stopEpoch() !== since && prompt !== undefined) reportUndelivered(core, s, prompt.text);
    // The entry exists; the start failure shows as status `error` in its summary.
    core.log.warn({ err: error, entryId: entry.id }, 'session.create: start failed');
    return { entryId: entry.id, messageUuid: null };
  }
}

/** CR10: the copied files of a start prompt whose entry was never created (best effort). */
async function discardAttachments(core: EngineCore, entryId: string): Promise<void> {
  const store = core.stores.attachments;
  if (store === null) return;
  try {
    const dir = await store.dir(entryId);
    await rm(dir, { recursive: true, force: true });
    // The entry's folder, if nothing else is in it.
    await rmdir(pathModuleOf(HOST_PATH_RULES).dirname(dir)).catch(() => undefined);
  } catch (error) {
    core.log.debug({ err: error, entryId }, 'attachments of a failed session.create not removed');
  }
}

/**
 * ADR-146: the files of the first prompt go into the new entry's attachment folder before its
 * start; a failure ends like a failed start (status `error`, px item, lastError) – nothing starts.
 */
async function materializeForNewEntry(
  core: EngineCore,
  s: EntryState,
  checked: PromptAttachments,
): Promise<PromptAttachments> {
  try {
    return await materializeAttachments(core.stores.attachments, s.id, checked);
  } catch (error) {
    core.log.warn({ err: error, entryId: s.id }, 'session.create: attachments could not be materialized');
    const payload = errorPayloadOf(error, makeError('INTERNAL_ERROR', {}, errorMessage(error)));
    s.failStart(payload);
    throw new CommandError(payload);
  }
}

// ---- commands of one entry ----

async function entryCommand(engine: CommandEngine, cmd: EntryCommand, ctx: CommandContext): Promise<unknown> {
  const { clientId } = ctx;
  // WP-123: what arrived before an emergency stop starts nothing after it.
  const since = engine.core.stopEpoch();
  const s = engine.state(cmd.entryId);
  if (s === undefined) throw commandError('ENTRY_NOT_FOUND', { entryId: cmd.entryId });
  // Checked again inside the lifecycle lock by every command that waits for it (R4-01).
  assertEntryGate(s, cmd.name);
  const core = engine.core;
  // WP-111 (ADR-251): nothing starts in a worktree that is still created or set up.
  if (SETUP_BLOCKED.has(cmd.name) && setupRunning(s)) throw setupBusy(s);
  // WP-161 (§2 D): the user took part in this run – Parallax never stops it for its maximum run time.
  if (!UNATTENDED_COMMANDS.has(cmd.name)) s.markAttended();
  switch (cmd.name) {
    case 'session.sendPrompt':
      // "Start anyway" after a failed setup: the held prompt first.
      if (s.worktreeSetup?.state === 'failed') await releaseHeldStart(core, s, since, clientId);
      return sendPrompt(core, s, cmd, clientId, since);
    // WP-161: "Send later" (laterPrompts.ts).
    case 'session.schedulePrompt':
      return schedulePrompt(core, s, cmd);
    case 'session.laterPrompt':
      return laterPromptAction(core, s, cmd, since, clientId);
    case 'session.interrupt':
      return interrupt(core, s);
    case 'session.setModel': {
      const runtime = running(s);
      if (runtime !== null) {
        // WP-73 (ADR-199): "Default" follows Claude's settings – the CLI's own `set_model` default
        // would switch to its built-in default model instead (e.g. Opus instead of 'opusplan').
        const target = cmd.model ?? (await defaultModelOf(s, runtime));
        await controlCall('setModel', () => runtime.agent.setModel(target), core, s.id);
      }
      s.patch((e) => ({ ...e, modelSetting: cmd.model }));
      return {} satisfies CommandResult<'session.setModel'>;
    }
    case 'session.setPermissionMode': {
      assertModeAllowed(core, s.entry.profileId, cmd.mode);
      const runtime = running(s);
      let mode = cmd.mode;
      if (runtime !== null) {
        // WP-156: the CLI may apply another mode (managed settings) – the entry shows the one in effect.
        const applied = await controlCall(
          'setPermissionMode',
          () => runtime.agent.setPermissionMode(cmd.mode),
          core,
          s.id,
        );
        mode = applied ?? cmd.mode;
      }
      // Idle the CLI reports nothing (F.2): the engine takes the mode over locally; dormant it
      // applies on the next resume (C.3-checked again).
      s.patch((e) => ({ ...e, permissionMode: mode }));
      return {} satisfies CommandResult<'session.setPermissionMode'>;
    }
    case 'session.setEffort': {
      const runtime = running(s);
      if (runtime !== null) {
        await controlCall(
          'applyFlagSettings',
          () => runtime.agent.applyFlagSettings({ effortLevel: cmd.effort }),
          core,
          s.id,
        );
      }
      s.patch((e) => ({ ...e, effort: cmd.effort }));
      return {} satisfies CommandResult<'session.setEffort'>;
    }
    case 'session.setFastMode': {
      // §4.12: running → flag setting first (failure: CLAUDE_CONTROL_FAILED, nothing stored);
      // dormant → stored, the next start passes it (StartSessionRequest.fastMode).
      const runtime = running(s);
      if (runtime !== null) {
        await controlCall(
          'applyFlagSettings',
          () => runtime.agent.applyFlagSettings({ fastMode: cmd.enabled }),
          core,
          s.id,
        );
      }
      s.patch((e) => (e.fastMode === cmd.enabled ? e : { ...e, fastMode: cmd.enabled }));
      return {} satisfies CommandResult<'session.setFastMode'>;
    }
    case 'session.setPinned':
      s.patch((e) => (e.pinned === cmd.pinned ? e : { ...e, pinned: cmd.pinned }));
      return {} satisfies CommandResult<'session.setPinned'>;
    case 'session.setArchived':
      return setArchived(core, s, cmd.archived);
    case 'session.rename':
      return rename(core, s, cmd.title, since);
    case 'session.close':
      s.cancelRetry();
      await s.lifecycle.run(() => closeRuntime(s, core, 'user'));
      return {} satisfies CommandResult<'session.close'>;
    case 'session.resume':
      s.cancelRetry();
      // WP-111: "Start anyway" after a failed setup (the held start prompt goes out with the start);
      // WP-151: also after a restart interrupted the setup (`interrupted`).
      if (s.worktreeSetup?.state === 'failed') await releaseHeldStart(core, s, since, clientId);
      await s.lifecycle.run(async () => {
        assertEntryGate(s, cmd.name);
        if (s.runtime === null) await startRuntime(s, core, { byClientId: clientId, since });
      });
      return {} satisfies CommandResult<'session.resume'>;
    case 'decision.respond':
      return respond(core, s, cmd, clientId, since);
    // WP-93 (ADR-234): annotations of an open plan decision (no answer, no lifecycle lock).
    case 'decision.annotatePlan':
      s.broker.annotatePlan(cmd.decisionId, cmd.annotations);
      return {} satisfies CommandResult<'decision.annotatePlan'>;
    // WP-141 (ADR-294): a read-only second opinion on an open plan (planReview/run.ts).
    case 'decision.reviewPlan':
      await startPlanReview(core, s, cmd, since);
      return {} satisfies CommandResult<'decision.reviewPlan'>;
    case 'decision.cancelPlanReview':
      cancelPlanReview(s, cmd.decisionId);
      return {} satisfies CommandResult<'decision.cancelPlanReview'>;
    case 'decision.resolvePlanFinding':
      s.broker.resolvePlanFinding(cmd.decisionId, cmd.reviewId, cmd.findingId, cmd.state);
      return {} satisfies CommandResult<'decision.resolvePlanFinding'>;
    case 'transcript.loadEarlier': {
      if (!s.entry.conversations.some((c) => c.id === cmd.conversationId)) {
        throw commandError('CONVERSATION_NOT_FOUND', { conversationId: cmd.conversationId });
      }
      const page = await core.stores.transcripts.readBefore(
        s.id,
        cmd.conversationId,
        cmd.beforeOrder,
        cmd.limit,
      );
      // WP-167: the answer fits into one message, also to a controlling computer; the rest is one more page.
      const items = newestWithin(page.items, LIMITS.snapshotMaxChars);
      return {
        items,
        hasEarlier: page.hasEarlier || items.length < page.items.length,
      } satisfies CommandResult<'transcript.loadEarlier'>;
    }
    case 'session.getContext':
      return getContext(core, s, cmd.detail);
    case 'session.refreshModels':
      return refreshModels(core, s);
    case 'session.switchConversation':
      return switchConversation(core, s, cmd.conversationId, clientId);
    // Phase 2 (WP-34): external console (ADR-104), continue after the rate limit (ADR-112).
    case 'session.openExternal':
      return openExternal(core, s, clientId, since);
    // 102e: "Continue in terminal" – the same handoff into an embedded terminal.
    case 'session.openInTerminal':
      return openInTerminal(core, s, clientId, since, scriptOrigin(ctx));
    case 'session.reclaim':
      return returnFromExternal(core, s, 'command');
    case 'session.consoleCommand':
      return consoleCommand(core, s);
    case 'session.continueAfterLimit':
      if (!cmd.enabled) {
        cancelContinue(s);
        return { continueAt: null } satisfies CommandResult<'session.continueAfterLimit'>;
      }
      return { continueAt: planContinue(core, s) } satisfies CommandResult<'session.continueAfterLimit'>;
    // Phase 3 (WP-50 §4.12): stop one task (ADR-149) and the plan versions (ADR-148).
    case 'session.stopTask':
      return stopTask(core, s, cmd.taskId);
    // WP-65: move foreground work to the background, generate the title again.
    case 'session.backgroundTasks':
      return backgroundTasks(core, s, cmd.toolUseId);
    case 'session.regenerateTitle':
      s.cancelRetry();
      await s.lifecycle.run(async () => {
        assertEntryGate(s, cmd.name);
        // generateSessionTitle needs a process: a dormant session starts like session.resume.
        if (s.runtime === null) await startRuntime(s, core, { byClientId: clientId, since });
      });
      await regenerateTitle(s, core, since);
      return {} satisfies CommandResult<'session.regenerateTitle'>;
    case 'plan.list':
      return planList(core, s);
    case 'plan.read': {
      const text = await core.stores.decisions.readPlan(s.id, cmd.version);
      if (text === null) throw commandError('PLAN_NOT_FOUND', { version: cmd.version });
      // WP-93: the annotations kept in the version's record (none when it was trimmed).
      const record = s.broker.planRecords().find((candidate) => candidate.planVersion === cmd.version);
      return {
        version: cmd.version,
        text,
        annotations: record?.annotations ?? [],
      } satisfies CommandResult<'plan.read'>;
    }
    // WP-63: remove from Parallax only (files stay on disk).
    case 'session.remove':
      return removeSession(engine, s);
    // WP-64: Remote Control (the wish; a running process is switched at once).
    case 'session.setRemoteControl':
      return setRemoteControl(core, s, cmd.enabled);
    // WP-66: side questions (sideQuestions.ts) and taking a queued prompt back.
    case 'session.askSideQuestion': {
      const itemId = await s.lifecycle.run(async () => {
        assertEntryGate(s, cmd.name);
        // Like a prompt: a dormant session is started (no turn) – the CLI answers from its state.
        if (s.runtime === null) await startRuntime(s, core, { byClientId: clientId, since });
        return askSideQuestion(core, s, cmd.question, cmd.threadId);
      });
      return { itemId } satisfies CommandResult<'session.askSideQuestion'>;
    }
    case 'session.cancelSideQuestion':
      cancelSideQuestion(core, s, cmd.itemId);
      return {} satisfies CommandResult<'session.cancelSideQuestion'>;
    case 'session.deleteSideQuestion':
      await deleteSideQuestionThread(core, s, cmd.threadId);
      return {} satisfies CommandResult<'session.deleteSideQuestion'>;
    case 'session.withdrawQueued':
      return withdrawQueued(core, s, cmd.messageUuid);
    // WP-67: session info with tabs, MCP actions and reloads (sessionInfo.ts).
    case 'session.info':
      return readSessionInfo(core, s, cmd.section);
    case 'session.mcpAction':
      return mcpAction(core, s, cmd.server, cmd.action);
    case 'session.reload':
      return reloadSession(core, s, cmd.what);
    // WP-69: a subagent's own transcript (file only, also dormant/archived/external).
    case 'session.subagentTranscript':
      return readSubagentTranscript(core, s, cmd);
    // WP-70: the project's output style (updateSettings needs a process: a dormant one starts).
    case 'session.setOutputStyle':
      s.cancelRetry();
      await s.lifecycle.run(async () => {
        assertEntryGate(s, cmd.name);
        if (s.runtime === null) await startRuntime(s, core, { byClientId: clientId, since });
      });
      await setOutputStyle(core, s, cmd.style);
      return {} satisfies CommandResult<'session.setOutputStyle'>;
    // WP-77 (ADR-210): the synchronized composer draft – every entry state.
    case 'session.setDraft':
      return setDraft(core, s, cmd, clientId);
    // WP-110 (F6): every entry state (the mark is Parallax's own).
    case 'session.setUnread':
      return setUnread(core, s, cmd);
    // WP-159 (ADR-312): "questions in text" – every entry state (the answers are Parallax's own).
    case 'textQuestions.update': {
      const textQuestion = await s.textQuestions.update(cmd.textQuestionId, {
        answer: cmd.answer,
        dismissed: cmd.dismissed,
      });
      return { textQuestion } satisfies CommandResult<'textQuestions.update'>;
    }
    case 'textQuestions.dismissMany':
      await s.textQuestions.dismissMany(cmd.textQuestionIds, cmd.dismissed);
      return {} satisfies CommandResult<'textQuestions.dismissMany'>;
    case 'textQuestions.addPassage': {
      const textQuestion = await s.textQuestions.addPassage(cmd.itemId, cmd.quote, cmd.answer);
      return { textQuestion } satisfies CommandResult<'textQuestions.addPassage'>;
    }
  }
}

/**
 * WP-77 `session.setDraft` (ADR-210): the last writer wins in the order the commands arrive –
 * `baseRev` is never refused, an overwritten newer draft is only logged. A draft above
 * `LIMITS.draftTotalChars` (text + pastes) → DRAFT_TOO_LARGE; every paste stands verbatim in the
 * text (like `PromptInput.pastes`, VALIDATION_FAILED `paste_not_in_text`). `rev` = old rev + 1
 * (`EntryState.nextDraftRev`), `clientId` = the writing window; null clears (result `rev: null`).
 * WP-167: while the stored draft cannot be read, the command fails – it is never overwritten unseen.
 */
async function setDraft(
  core: EngineCore,
  s: EntryState,
  cmd: CommandOf<'session.setDraft'>,
  clientId: ClientId,
): Promise<CommandResult<'session.setDraft'>> {
  if (!s.draftKnown) {
    try {
      await s.loadDraft();
    } catch (error) {
      core.log.warn({ err: error, entryId: s.id }, 'draft refused: the stored one is unreadable');
      throw commandError('INTERNAL_ERROR', { reason: 'draft_unreadable' });
    }
  }
  const current = s.draft?.rev ?? null;
  if (cmd.baseRev !== current) {
    core.log.debug({ entryId: s.id, baseRev: cmd.baseRev, rev: current }, 'draft written over another state');
  }
  const input = cmd.draft;
  if (input === null) {
    s.setDraft(null);
    return { rev: null };
  }
  const chars = draftTotalChars(input);
  if (chars > LIMITS.draftTotalChars) {
    throw commandError('DRAFT_TOO_LARGE', { chars, max: LIMITS.draftTotalChars });
  }
  checkPastes(input.text, input.pastes);
  const rev = s.nextDraftRev();
  s.setDraft({
    text: input.text,
    pastes: [...input.pastes],
    rev,
    updatedAt: core.now().toISOString(),
    clientId,
  });
  return { rev };
}

/**
 * WP-66 `session.withdrawQueued` (`cancelAsyncMessage`): a prompt the CLI still holds in its queue
 * leaves it (true; the `command_lifecycle cancelled` that follows changes nothing more). A prompt
 * still `sending` (not acknowledged by the CLI) leaves the queue in any case – the CLI marks one it
 * holds before its queue as cancelled. `false` for a `queued` one = already taken over (also folded
 * into the running turn, sdk-findings Nr. 9): nothing changes. Unknown uuid → not withdrawn.
 */
async function withdrawQueued(
  core: EngineCore,
  s: EntryState,
  messageUuid: string,
): Promise<CommandResult<'session.withdrawQueued'>> {
  const entry = s.queue.list().find((p) => p.messageUuid === messageUuid);
  if (entry === undefined) return { withdrawn: false, text: null };
  const runtime = running(s);
  if (runtime === null) throw commandError('SESSION_NOT_RUNNING', { entryId: s.id });
  const cancelled = await controlCall(
    'cancelAsyncMessage',
    () => runtime.agent.withdrawQueued(messageUuid),
    core,
    s.id,
  );
  const current = s.queue.list().find((p) => p.messageUuid === messageUuid);
  // Taken over meanwhile (started/completed removed it) or reported as taken over.
  if (!cancelled && current?.state !== 'sending') return { withdrawn: false, text: null };
  if (s.queue.remove(messageUuid)) s.publishQueue();
  core.log.info({ entryId: s.id, messageUuid, cancelled }, 'queued prompt withdrawn');
  return { withdrawn: true, text: entry.text.text };
}

/**
 * WP-63 `session.remove`: in the lifecycle lock a running process is closed first like
 * `session.close` (also during a turn; open decisions end with the process, `process_exit`), a
 * scheduled "continue" and every timer are dropped; then the entry leaves the engine, the registry
 * and every window (`summary.remove`; subscribers get `session.unavailable`). Nothing on disk is
 * deleted: the claude transcript, `entries/<entryId>/` (transcript log, decisions, plan versions,
 * attachments, file index, command cache) and the blobs stay – no start-up cleanup touches them.
 * Allowed for archived and external entries too (an external console keeps running on its own).
 * A command that waited for the lock meanwhile answers ENTRY_NOT_FOUND (`assertEntryGate`).
 */
async function removeSession(engine: CommandEngine, s: EntryState): Promise<CommandResult<'session.remove'>> {
  const core = engine.core;
  s.cancelRetry();
  await s.lifecycle.run(async () => {
    if (s.removed) return;
    cancelContinue(s);
    // WP-64: the remote session in the Claude app ends with the entry.
    await endRemoteBeforeClose(core, s);
    await closeRuntime(s, core, 'remove');
    engine.removeEntry(s);
  });
  // WP-111 (ADR-254): the review comments go with the entry.
  core.stores.review?.remove(s.id).catch((error: unknown) => {
    core.log.warn({ err: error, entryId: s.id }, 'review comments of a removed entry could not be deleted');
  });
  return {};
}

/**
 * ADR-149: the process runs (else SESSION_NOT_RUNNING; external → SESSION_EXTERNAL at the gate);
 * the task is a background task or a running/background tool-call task (else TASK_NOT_FOUND).
 * The effect arrives later as `task_notification stopped`.
 */
async function stopTask(
  core: EngineCore,
  s: EntryState,
  taskId: string,
): Promise<CommandResult<'session.stopTask'>> {
  const runtime = running(s);
  if (runtime === null) throw commandError('SESSION_NOT_RUNNING', { entryId: s.id });
  if (!hasStoppableTask(s, taskId)) throw commandError('TASK_NOT_FOUND', { taskId });
  await controlCall('stopTask', () => runtime.agent.stopTask(taskId), core, s.id);
  return {};
}

/**
 * WP-65: `backgroundTasks(toolUseId?)` like Ctrl+B in the terminal. The process runs (else
 * SESSION_NOT_RUNNING); a given tool use is a running main-thread Bash/Agent call and the CLI found it
 * (else TASK_NOT_FOUND); a failed request → CLAUDE_CONTROL_FAILED. The task panel shows the result.
 */
async function backgroundTasks(
  core: EngineCore,
  s: EntryState,
  toolUseId: string | null,
): Promise<CommandResult<'session.backgroundTasks'>> {
  const runtime = running(s);
  if (runtime === null) throw commandError('SESSION_NOT_RUNNING', { entryId: s.id });
  if (toolUseId !== null) {
    const call = s.findToolCall(toolUseId);
    if (call === null || (call.status !== 'running' && call.status !== 'pending')) {
      throw commandError('TASK_NOT_FOUND', { taskId: toolUseId });
    }
  }
  const moved = await controlCall(
    'backgroundTasks',
    () => runtime.agent.backgroundTasks(toolUseId),
    core,
    s.id,
  );
  if (!moved) throw commandError('TASK_NOT_FOUND', { taskId: toolUseId ?? '' });
  return {};
}

function hasStoppableTask(s: EntryState, taskId: string): boolean {
  const view = s.mirror;
  if (view === null) return false;
  if (view.detail.backgroundTasks.some((t) => t.taskId === taskId)) return true;
  return view.items.some(
    (item) =>
      item.kind === 'tool_call' &&
      item.task?.taskId === taskId &&
      (item.status === 'running' || item.status === 'background'),
  );
}

/**
 * ADR-148: every kept record with a plan version, ascending; `stored` = plans/v<N>.md exists (CR3-09:
 * known versions without reading their text, planIndex.ts).
 */
async function planList(core: EngineCore, s: EntryState): Promise<CommandResult<'plan.list'>> {
  const versions = await Promise.all(
    s.broker.planRecords().map(async (record) => ({
      version: record.planVersion,
      decisionId: record.id,
      conversationId: record.conversationId,
      createdAt: record.createdAt,
      resolvedAt: record.resolvedAt,
      outcome: record.outcome,
      planFilePath: record.planFilePath,
      stored: await planStored(core, s.id, record.planVersion),
    })),
  );
  return { versions };
}

async function planStored(core: EngineCore, entryId: string, version: number): Promise<boolean> {
  try {
    return await core.stores.decisions.planStored(entryId, version);
  } catch (error) {
    core.log.warn({ err: error, entryId, version }, 'plan version unreadable');
    return false;
  }
}

/** The runtime if a process runs and accepts control requests. */
function running(s: EntryState): NonNullable<EntryState['runtime']> | null {
  const runtime = s.runtime;
  return runtime !== null && s.phase === 'running' && runtime.alive && !runtime.closing ? runtime : null;
}

async function sendPrompt(
  core: EngineCore,
  s: EntryState,
  cmd: CommandOf<'session.sendPrompt'>,
  clientId: ClientId,
  since: StopEpoch,
): Promise<CommandResult<'session.sendPrompt'>> {
  const text = cmd.prompt.text;
  const list = cmd.prompt.attachments;
  // ADR-146: every paste occurs in the text (nothing changes otherwise).
  const pastes = checkPastes(text, cmd.prompt.pastes);
  // WP-77 (ADR-210): the draft the prompt was sent from – cleared once the prompt went out, unless a
  // window wrote a new one meanwhile (typing on while a dormant session starts).
  const draftAtSend = s.draft;
  const messageUuid = await s.lifecycle.run(async () => {
    // R4-01: handed off or archived while this prompt waited for the lock.
    assertEntryGate(s, cmd.name);
    // ADR-103/146: the attachments are checked (and files materialized) before anything starts, is
    // sent or changes – inside the lock, so a Stop right after this prompt still waits for it (R2-15).
    const checked = await checkAttachments(core.stores.blobs, list, {
      files: core.stores.attachments !== null,
    });
    const attachments = await materializeAttachments(core.stores.attachments, s.id, checked);
    // CR2-04: only a prompt past both checks changes plan, retry and title (the title still shows
    // before its own start waits for an orphan check). WP-161: the core shared with "Send later".
    const sent = await deliverOwnPrompt(core, s, {
      text,
      attachments,
      pastes,
      priority: cmd.priority,
      since,
      byClientId: clientId,
    });
    // WP-159: the answers go out with this prompt ("sent (queued)" until it is delivered).
    s.textQuestions.markPending(cmd.textQuestionIds ?? [], sent);
    return sent;
  });
  if (draftAtSend !== null && s.draft === draftAtSend) s.setDraft(null);
  return { messageUuid };
}

async function interrupt(core: EngineCore, s: EntryState): Promise<CommandResult<'session.interrupt'>> {
  // R2-15: Stop right after the first prompt – the start (and the delivery) still runs in the lock:
  // wait for it, then stop the turn it began instead of dropping the request.
  if (running(s) === null && s.lifecycle.pending > 0) await s.lifecycle.idle();
  const runtime = running(s);
  // Idle/dormant: nothing to stop (F.10).
  if (runtime === null) return { stillQueued: [] };
  // Open decisions first (deny + interrupt), else the turn may hang in requires_action (§3.4).
  s.broker.cancel('all', 'interrupted', 'deny-interrupt');
  const result = await controlCall('interrupt', () => runtime.agent.interrupt(), core, s.id);
  return { stillQueued: [...result.stillQueued] };
}

/**
 * ADR-106: `true` only without work (SESSION_BUSY) – ends a running process, clears the entry's
 * notifications and a scheduled "continue"; `false` only clears the flag. Both idempotent.
 */
async function setArchived(
  core: EngineCore,
  s: EntryState,
  archived: boolean,
): Promise<CommandResult<'session.setArchived'>> {
  if (!archived) {
    s.patch((e) => (e.archived ? { ...e, archived: false } : e));
    return {};
  }
  if (s.entry.archived) return {};
  s.cancelRetry();
  await s.lifecycle.run(async () => {
    // R4-01: handed off while waiting (never "archived + external") – or archived meanwhile.
    assertEntryGate(s, 'session.setArchived');
    if (s.entry.archived) return;
    assertWithoutWork(s);
    // The flag first: from here on every other command answers SESSION_ARCHIVED (also one that
    // waits for this lock – the lock bodies check the gate again, startRuntime refuses archived
    // entries).
    s.patch((e) => ({ ...e, archived: true }));
    // ADR-112: a scheduled "continue" is dropped (timer, continueAt, wakeupAt).
    cancelContinue(s);
    // WP-161: so are the messages scheduled for later.
    discardLaterPrompts(core, s);
    // WP-64: the remote session in the Claude app ends with the archiving (the wish stays).
    await endRemoteBeforeClose(core, s);
    await closeRuntime(s, core, 'archive');
  });
  s.cancelRetry();
  core.clearNotifications(s.id);
  return {};
}

async function rename(
  core: EngineCore,
  s: EntryState,
  title: string | null,
  since: StopEpoch,
): Promise<CommandResult<'session.rename'>> {
  if (title === null) {
    // Back to the automatic title (no CLI call).
    const promptTitle = s.promptTitle;
    s.patch((e) => ({
      ...e,
      title: promptTitle ?? '',
      titleSource: promptTitle === null ? 'none' : 'prompt',
    }));
    return {};
  }
  const next = capTitle(title);
  s.patch((e) => ({ ...e, title: next, titleSource: 'custom' }));
  // §4.12: in an external console only the local title (the console owns the Claude session).
  if (s.facts.runState === 'external') return {};
  if (running(s) !== null) {
    renameRunning(core, s, next, since);
    return {};
  }
  await s.lifecycle.run(async () => {
    if (running(s) !== null) {
      renameRunning(core, s, next, since);
      return;
    }
    const sessionId = currentSessionId(s.entry);
    if (sessionId === null || s.facts.runState === 'external') return;
    // R2-08: renameSession writes the Claude JSONL – an orphaned claude.exe may still write it.
    await s.orphanCleanup;
    try {
      const launch = await core.claude.launchSpecFor(s.entry.profileId, s.id);
      // C.6: only dormant sessions are renamed through the SDK.
      await core.backend.renameSession({ sessionId, cwd: s.entry.cwd, launch, title: next });
    } catch (error) {
      core.log.warn({ err: error, entryId: s.id }, 'renameSession failed – the local title stays');
    }
  });
  return {};
}

/**
 * Running: the CLI renames itself through its `/rename` command (F.8); the echo is recognized.
 * deliverPrompt sets `pendingRename` – and resets it when send() refuses the prompt (CR2 follow-up).
 */
function renameRunning(core: EngineCore, s: EntryState, title: string, since: StopEpoch): void {
  try {
    deliverPrompt(s, core, `/rename ${title}`, 'next', since);
  } catch (error) {
    core.log.warn({ err: error, entryId: s.id }, '/rename prompt could not be sent – the local title stays');
  }
}

/**
 * ADR-107 / §4.12: an earlier conversation becomes the current one again. Target ∈ conversations
 * (CONVERSATION_NOT_FOUND) with a Claude session (SESSION_NOT_STARTED), without work
 * (SESSION_BUSY); the current one already → no-op. The process is closed, the current conversation
 * ends with `switched` (its title saved), the target moves to the end (`endedAt/endReason` null);
 * ops: `conversation.reset{trigger 'switch', hasEarlier}` + the target's log tail as `item.upsert`
 * + `detail.patch{conversationId, conversations}`. Title: not `custom` → the target's title. The
 * next prompt resumes the target's Claude session (`currentSessionId`).
 */
async function switchConversation(
  core: EngineCore,
  s: EntryState,
  conversationId: string,
  clientId: ClientId,
): Promise<CommandResult<'session.switchConversation'>> {
  s.cancelRetry();
  await s.lifecycle.run(async () => {
    // R4-01: never switch while (or after) a console took the conversation over.
    assertEntryGate(s, 'session.switchConversation');
    const target = s.entry.conversations.find((c) => c.id === conversationId);
    if (target === undefined) throw commandError('CONVERSATION_NOT_FOUND', { conversationId });
    const previous = s.conversation();
    if (target.id === previous.id) return;
    if (target.sessionId === null) throw commandError('SESSION_NOT_STARTED', { entryId: s.id });
    assertWithoutWork(s);
    // Read first: a failing read changes nothing.
    const tail = await core.stores.transcripts.readTail(s.id, target.id, LIMITS.snapshotItems);
    // R4-08 (ADR-112): a scheduled "continue" belongs to the conversation that is left.
    cancelContinue(s);
    await closeRuntime(s, core, 'switch');
    // Expired cards (A.10) belong to the conversation that is left.
    s.broker.closeExpired(clientId);
    const at = core.now().toISOString();
    const keepCustom = s.entry.titleSource === 'custom';
    s.patch((e) => ({
      ...e,
      conversations: [
        ...e.conversations
          .filter((c) => c.id !== target.id)
          .map((c) =>
            c.id === previous.id
              ? { ...c, endedAt: at, endReason: 'switched' as const, title: e.title === '' ? null : e.title }
              : c,
          ),
        { ...target, endedAt: null, endReason: null },
      ],
      title: keepCustom ? e.title : (target.title ?? ''),
      titleSource: keepCustom ? 'custom' : target.title === null ? 'none' : 'ai',
      // The gauge belonged to the conversation that was left (like /clear).
      context: null,
      contextPct: null,
    }));
    s.promptTitle = null;
    s.pendingRename = null;
    s.resetInTurn = false;
    s.lastSdkMaxTokens = null;
    const ops: SessionOp[] = [
      {
        op: 'conversation.reset',
        conversationId: target.id,
        previousConversationId: previous.id,
        trigger: 'switch',
        hasEarlier: tail.hasEarlier,
      },
      ...tail.items.map((item): SessionOp => ({ op: 'item.upsert', item })),
      { op: 'detail.patch', patch: { conversationId: target.id, conversations: s.entry.conversations } },
    ];
    // The tail is already in the target's log.
    s.emit(ops, { log: false });
    // WP-66: a side question left pending in that log (server crash) ends `failed`.
    s.repairStaleSideQuestions(tail.items);
  });
  return {};
}

async function respond(
  core: EngineCore,
  s: EntryState,
  cmd: CommandOf<'decision.respond'>,
  clientId: ClientId,
  since: StopEpoch,
): Promise<CommandResult<'decision.respond'>> {
  const response = cmd.response;
  // ADR-147: while "implement with a fresh context" runs, nothing else is answered (double click).
  if (s.freshContextRunning) throw commandError('SESSION_BUSY', { entryId: s.id });
  if (response.kind === 'plan' && response.response.behavior !== 'revise') {
    assertModeAllowed(core, s.entry.profileId, response.response.mode);
  }
  if (response.kind === 'plan') {
    const approval = response.response;
    if (approval.behavior === 'approve_fresh_context') {
      return approveFreshContext(
        core,
        s,
        { decisionId: cmd.decisionId, response, approval },
        clientId,
        since,
      );
    }
  }
  const result = s.broker.respond(cmd.decisionId, response, clientId);
  if (result.kind === 'resolved') return { outcome: result.outcome };
  if (result.kind === 'fresh-context') return { outcome: result.outcome };

  // "Fortsetzen & Plan freigeben" (A.10, diagram g): resume with the mode, then the plan prompt.
  s.cancelRetry();
  try {
    await s.lifecycle.run(async () => {
      assertEntryGate(s, 'decision.respond');
      const runtime = running(s);
      if (runtime === null) {
        await startRuntime(s, core, { byClientId: clientId, since, permissionMode: result.mode });
      } else {
        const applied = await controlCall(
          'setPermissionMode',
          () => runtime.agent.setPermissionMode(result.mode),
          core,
          s.id,
        );
        s.patch((e) => ({ ...e, permissionMode: applied ?? result.mode }));
      }
      deliverPrompt(s, core, planPrompt(result.decision), 'next', since);
    });
  } catch (error) {
    s.broker.releaseExpired(cmd.decisionId);
    throw error;
  }
  const outcome = { type: 'plan_approved', mode: result.mode, edited: false, freshContext: false } as const;
  s.broker.resolveExpired(cmd.decisionId, outcome, clientId);
  return { outcome };
}

function planPrompt(decision: PlanDecision): string {
  return implementPlanPrompt(decision.planFilePath, decision.plan);
}

async function getContext(
  core: EngineCore,
  s: EntryState,
  detail: 'summary' | 'full',
): Promise<CommandResult<'session.getContext'>> {
  const runtime = running(s);
  if (runtime === null) throw commandError('SESSION_NOT_RUNNING', { entryId: s.id });
  let raw: unknown;
  try {
    raw = await runtime.agent.getContextUsage(detail);
  } catch (error) {
    core.log.warn({ err: error, entryId: s.id }, 'getContextUsage failed');
    throw commandError('CLAUDE_CONTROL_FAILED', { method: 'getContextUsage', detail });
  }
  const context = core.normalizer.normalizeContextUsage(
    raw,
    { contextWindow: runtime.launch.contextWindow, modelWindows: s.modelWindows },
    core.now(),
    detail,
  );
  if (context === null) throw commandError('CLAUDE_CONTROL_FAILED', { detail });
  if (detail === 'summary') s.setContext(gaugeOf(context));
  return { context };
}

async function refreshModels(
  core: EngineCore,
  s: EntryState,
): Promise<CommandResult<'session.refreshModels'>> {
  const runtime = running(s);
  // Dormant: the profile's last catalog, before any start the CLI aliases (WP22-01).
  if (runtime === null) return { models: catalogOrFallback(core.models(s.entry.profileId)).options };
  // WP-73: the list and Claude's settings together (an edited settings.json shows on the next open).
  const [raw, settings] = await Promise.all([
    controlCall('supportedModels', () => runtime.agent.supportedModels(), core, s.id),
    runtime.agent.readClaudeSettings(),
  ]);
  const catalog = applyModelSettings(core, s, runtime.launch, toModelCatalog(raw), settings);
  return { models: catalog.options };
}

/**
 * WP-73 (ADR-199): the model "Default" means for a running process – read fresh (settings may have
 * changed since the start), the last known value when unreadable; null = the CLI's own default.
 */
async function defaultModelOf(
  s: EntryState,
  runtime: NonNullable<EntryState['runtime']>,
): Promise<string | null> {
  const settings = await runtime.agent.readClaudeSettings();
  const claudeModel = claudeModelOf(runtime.launch, settings, s.entry.claudeModel);
  updateClaudeModel(s, claudeModel);
  return claudeModel;
}
