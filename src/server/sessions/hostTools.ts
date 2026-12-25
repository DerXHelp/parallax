/**
 * WP-165 (ADR-327): what the tools of the MCP server `parallax` do (backend/parallaxTools.ts) – Claude
 * starts an independent session from a session with Remote Control, e.g. when the user is away and has
 * only the Claude app.
 *
 * - Allowed only while the calling entry wants Remote Control (`Entry.remoteControlWanted`; not the
 *   live state, a lost connection changes nothing). Runs of a plan never get the tools (nobody asked).
 * - `startSession`: the folder is checked (`checkCwd`) and, when asked, created with the host command
 *   `fs.createDirectory` (one level); then the core of `session.create` with the profile of the caller
 *   (same account in the Claude app), Remote Control on whatever the setting says, and a process also
 *   without a prompt – a session without a process is not in the Claude app. Never `bypassPermissions`.
 * - At most START_LIMIT starts per START_WINDOW_MS and computer. What arrived before an emergency stop
 *   starts nothing after it (WP-123).
 * - The answer waits at most REMOTE_WAIT_MS for the bridge.
 */
import { randomBytes } from 'node:crypto';
import { clientIdSchema } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { Entry, Settings } from '@shared/model';
import { fromGitBashPath, type PathRules } from '@shared/paths';
import type { HostProjects, HostStartInput, HostStartResult, HostTools } from '../backend/types';
import { HOST_PATH_RULES, pathModuleOf } from '../lib/paths';
import { CommandError, type HostCommandHandler } from '../sync/ports';
import { createSessionCore, type CommandEngine } from './commands';
import { errorMessage, errorPayloadOf, type EntryState } from './entryState';
import { isProjectHiddenWhilePresenting, projectOf } from './notifier';
import { capTitle } from './summary';
import { scriptArrival, type ScriptArrival } from './worktrees';

export const START_LIMIT = 5;
export const START_WINDOW_MS = 10 * 60_000;
export const REMOTE_WAIT_MS = 30_000;
export const PROJECTS_MAX = 50;
export const PARENTS_MAX = 20;

/** The known project folders, newest first, and the folders they are in (most projects first). */
export function knownProjects(
  entries: readonly Entry[],
  settings: Pick<Settings, 'favorites' | 'presentation'>,
  rules: PathRules = HOST_PATH_RULES,
): HostProjects {
  const used = [...entries].sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
  const folders = new Map<string, string>();
  const candidates = [...used, ...settings.favorites.map((f) => ({ cwd: f.path, worktree: null }))];
  for (const candidate of candidates) {
    if (isProjectHiddenWhilePresenting(candidate, settings.presentation, rules)) continue;
    const folder = projectOf(candidate);
    const key = rules.key(folder);
    if (!folders.has(key)) folders.set(key, folder);
  }
  const paths = pathModuleOf(rules);
  const parents = new Map<string, { folder: string; projects: number }>();
  for (const folder of folders.values()) {
    const parent = paths.dirname(folder);
    if (rules.equal(parent, folder)) continue;
    const known = parents.get(rules.key(parent));
    if (known === undefined) parents.set(rules.key(parent), { folder: parent, projects: 1 });
    else known.projects += 1;
  }
  return {
    folders: [...folders.values()].slice(0, PROJECTS_MAX),
    parents: [...parents.values()].sort((a, b) => b.projects - a.projects).slice(0, PARENTS_MAX),
    truncated: folders.size > PROJECTS_MAX || parents.size > PARENTS_MAX,
  };
}

/** The folder as Claude wrote it → the host's spelling (Git Bash form, `/` on Windows, no `\` at the end). */
export function hostFolder(raw: string, rules: PathRules = HOST_PATH_RULES): string {
  const text = raw.trim();
  const path = rules.flavor === 'win32' ? (fromGitBashPath(text) ?? text) : text;
  // An unsafe path stays as it is – the checks name the reason.
  if (rules.issue(path) !== null) return path;
  const paths = pathModuleOf(rules);
  const normal = paths.normalize(path);
  return normal === paths.parse(normal).root ? normal : normal.replace(/[\\/]+$/, '');
}

function refusedWith(error: ErrorPayload): HostStartResult {
  return { ok: false, refusal: { reason: 'error', error } };
}

function isMissing(error: unknown): boolean {
  return error instanceof CommandError && error.error.code === 'CWD_NOT_FOUND';
}

/** `fs.createDirectory` (host/fsCommands.ts); true = created, false = it exists meanwhile. */
async function createFolder(
  handlers: readonly HostCommandHandler[],
  folder: string,
  rules: PathRules,
): Promise<boolean> {
  const handler = handlers.find((h) => h.names.includes('fs.createDirectory'));
  if (handler === undefined) {
    throw new CommandError(makeError('NOT_IMPLEMENTED', { command: 'fs.createDirectory' }));
  }
  const parent = pathModuleOf(rules).dirname(folder);
  try {
    await handler.handle(
      { name: 'fs.createDirectory', parent, folderName: rules.baseName(folder) },
      {
        clientId: clientIdSchema.parse(`cl_${randomBytes(16).toString('hex')}`),
        cmdId: `tool-${randomBytes(6).toString('hex')}`,
        access: 'local',
      },
    );
    return true;
  } catch (error) {
    if (error instanceof CommandError && error.error.code === 'FOLDER_EXISTS') return false;
    throw error;
  }
}

type Remote = Pick<Extract<HostStartResult, { ok: true }>, 'remote' | 'remoteError' | 'sessionUrl'>;

function remoteOf(s: EntryState): Remote | null {
  const { state, error, sessionUrl } = s.remote;
  if (state === 'connected') return { remote: 'connected', remoteError: null, sessionUrl };
  // Switched off meanwhile: nothing comes any more.
  if (state === 'failed' || !s.entry.remoteControlWanted) {
    return { remote: 'failed', remoteError: error, sessionUrl: null };
  }
  return null;
}

/** Until the bridge of the new session is up or has failed, its process ended, or the time is over. */
async function waitForRemote(engine: CommandEngine, s: EntryState): Promise<Remote> {
  const done = Promise.withResolvers<undefined>();
  const finish = (): void => {
    done.resolve(undefined);
  };
  const check = (): void => {
    const known = remoteOf(s);
    // `connected` can come before the answer that carries the link – then a further change follows.
    if (known !== null && (known.remote !== 'connected' || known.sessionUrl !== null)) finish();
  };
  s.remoteListeners.add(check);
  const timer = engine.core.timers.setTimeout(finish, REMOTE_WAIT_MS);
  const exited = s.runtime?.exited;
  if (exited === undefined) finish();
  else void exited.then(finish);
  check();
  await done.promise;
  s.remoteListeners.delete(check);
  timer.cancel();
  const known = remoteOf(s);
  if (known !== null) return known;
  if (s.runtime === null) return { remote: 'failed', remoteError: s.entry.lastError, sessionUrl: null };
  return { remote: 'pending', remoteError: null, sessionUrl: s.remote.sessionUrl };
}

/** The tools of every session of this engine (one start limit for all of them). */
export function createHostToolsFactory(
  engine: CommandEngine,
  rules: PathRules = HOST_PATH_RULES,
): (caller: EntryState) => HostTools | null {
  const { core } = engine;
  let starts: { at: number }[] = [];

  /** Takes one of the START_LIMIT places; null = none is free. Returns how to give it back. */
  const takePlace = (): (() => void) | null => {
    const now = core.now().getTime();
    starts = starts.filter(({ at }) => now - at < START_WINDOW_MS);
    if (starts.length >= START_LIMIT) return null;
    const place = { at: now };
    starts.push(place);
    return () => {
      starts = starts.filter((other) => other !== place);
    };
  };

  const start = async (caller: EntryState, input: HostStartInput): Promise<HostStartResult> => {
    const arrival = scriptArrival(core, {});
    core.assertRunning();
    if (!caller.entry.remoteControlWanted) return { ok: false, refusal: { reason: 'remote_control_off' } };
    const folder = hostFolder(input.folder, rules);
    let missing = false;
    try {
      await core.checkCwd(folder);
    } catch (error) {
      if (!isMissing(error)) throw error;
      missing = true;
    }
    if (missing && !input.createFolder) return { ok: false, refusal: { reason: 'folder_missing' } };
    const releasePlace = takePlace();
    if (releasePlace === null) {
      return {
        ok: false,
        refusal: { reason: 'limit', max: START_LIMIT, minutes: START_WINDOW_MS / 60_000 },
      };
    }
    try {
      return await startIn(caller, input, { folder, missing, arrival });
    } catch (error) {
      // No entry was created – a wrong parent folder must not use the limit up.
      releasePlace();
      throw error;
    }
  };

  /** Creates folder and entry (throws while there is no entry), then waits for the bridge. */
  const startIn = async (
    caller: EntryState,
    input: HostStartInput,
    { folder, missing, arrival }: { folder: string; missing: boolean; arrival: ScriptArrival },
  ): Promise<HostStartResult> => {
    const assertStillWanted = (): void => {
      core.assertRunning();
      if (!caller.entry.remoteControlWanted) {
        throw new CommandError(makeError('SESSION_NOT_RUNNING', { reason: 'remote_control_off' }));
      }
      if (core.stopEpoch() !== arrival.since) {
        throw new CommandError(makeError('SESSION_NOT_RUNNING', { reason: 'stopped' }));
      }
    };
    assertStillWanted();
    const folderCreated = missing && (await createFolder(engine.hostCommands, folder, rules));
    assertStillWanted();

    const { profileId } = caller.entry;
    // The mode a new session of this profile gets. Bypass is never handed on – also when only Claude's
    // own settings could name it (unknown here) and the profile would allow it.
    const mode =
      core.profile(profileId)?.defaults.permissionMode ??
      caller.runtime?.launch.sdkOptions.permissionMode ??
      null;
    const risky = mode === 'bypassPermissions' || (mode === null && core.allowsBypass(profileId));
    const title = capTitle(input.title?.trim() ?? '') || capTitle(rules.baseName(folder) || folder);
    const prompt = input.prompt?.trim() ?? '';
    const { entryId } = await createSessionCore(
      engine,
      {
        cwd: folder,
        profileId,
        title,
        ...(risky ? { permissionMode: 'default' } : {}),
        ...(prompt === '' ? {} : { prompt: { text: prompt, attachments: [], pastes: [] } }),
        remoteControl: true,
        startNow: true,
      },
      { clientId: null, arrival },
    );
    core.log.info(
      { entryId, by: caller.id, folderCreated, withPrompt: prompt !== '' },
      'session started by a tool call of another session',
    );
    const s = engine.state(entryId);
    const created = { ok: true, title, folder, folderCreated } as const;
    if (s === undefined || s.runtime === null) {
      const startError = s?.entry.lastError ?? makeError('SESSION_NOT_RUNNING');
      return { ...created, startError, remote: 'failed', remoteError: null, sessionUrl: null };
    }
    return { ...created, startError: null, ...(await waitForRemote(engine, s)) };
  };

  return (caller) => {
    if (caller.entry.scheduledRun !== null) return null;
    return {
      listProjects: () => {
        // Off meanwhile (the server stays until the next process start): nothing to pick from.
        if (!caller.entry.remoteControlWanted) return { folders: [], parents: [], truncated: false };
        return knownProjects(core.stores.registry.list(), core.stores.settings.get(), rules);
      },
      startSession: async (input) => {
        try {
          return await start(caller, input);
        } catch (error) {
          if (!(error instanceof CommandError)) {
            core.log.warn({ err: error, entryId: caller.id }, 'starting a session by a tool call failed');
          }
          return refusedWith(errorPayloadOf(error, makeError('INTERNAL_ERROR', {}, errorMessage(error))));
        }
      },
    };
  };
}
