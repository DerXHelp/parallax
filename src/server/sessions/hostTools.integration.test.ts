/**
 * WP-165 (ADR-327) – a session started by a tool call of another one, through the real manager with
 * the FakeBackend (`fake:start-session <folder> [| message]`): approval, new and existing folder,
 * profile, mode, Remote Control, the start limit, who gets the tools and when.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { Entry } from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import { sampleEntry } from '@shared/samples';
import type { HostStartInput, HostStartResult, HostTools, StartSessionRequest } from '../backend/types';
import { HOST_PATH_RULES, pathModuleOf } from '../lib/paths';
import { CommandError, type HostCommandHandler } from '../sync/ports';
import { hostFolder, knownProjects, REMOTE_WAIT_MS, START_LIMIT, START_WINDOW_MS } from './hostTools';
import { createEngineHarness, type EngineHarness, type EngineHarnessOptions } from './testing/harness';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const paths = pathModuleOf(HOST_PATH_RULES);
const ROOT = HOST_PATH_RULES.flavor === 'win32' ? 'D:\\work' : '/srv/work';
const at = (...parts: string[]): string => paths.join(ROOT, ...parts);

const harnesses: EngineHarness[] = [];
afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

interface Folders {
  known: Set<string>;
  created: string[];
}

/** Folders in memory: `checkCwd` and `fs.createDirectory` agree on them. */
async function setup(
  options: EngineHarnessOptions = {},
  known: readonly string[] = [],
): Promise<{ h: EngineHarness; folders: Folders }> {
  const folders: Folders = { known: new Set([ROOT, at('caller'), at('old'), ...known]), created: [] };
  const createDirectory: HostCommandHandler = {
    names: ['fs.createDirectory'],
    handle: (cmd) => {
      if (cmd.name !== 'fs.createDirectory') return Promise.reject(new Error('unexpected'));
      if (!folders.known.has(cmd.parent)) return Promise.reject(new CommandError(makeError('CWD_NOT_FOUND')));
      const folder = paths.join(cmd.parent, cmd.folderName);
      folders.known.add(folder);
      folders.created.push(folder);
      return Promise.resolve({ path: folder });
    },
  };
  const h = await createEngineHarness({
    hostCommands: [createDirectory],
    checkCwd: (cwd) => {
      const issue = HOST_PATH_RULES.issue(cwd);
      if (issue !== null)
        return Promise.reject(new CommandError(makeError('PATH_REJECTED', { reason: issue })));
      return folders.known.has(cwd)
        ? Promise.resolve()
        : Promise.reject(new CommandError(makeError('CWD_NOT_FOUND')));
    },
    ...options,
  });
  harnesses.push(h);
  return { h, folders };
}

const ON: EngineHarnessOptions = { remoteControl: { atStartup: true } };

async function untilIdle(h: EngineHarness, entryId: EntryId): Promise<void> {
  await h.waitFor(() => h.facts(entryId).runState === 'idle');
  await h.settle();
}

/** An idle session with Remote Control connected. */
async function caller(h: EngineHarness, remote = true): Promise<EntryId> {
  const entryId = await h.create('Reply with exactly: OK', { cwd: at('caller') });
  await untilIdle(h, entryId);
  if (remote) await h.waitFor(() => h.summary(entryId).remoteControl.state === 'connected');
  return entryId;
}

function entry(h: EngineHarness, id: EntryId): Entry {
  const found = h.stores.registry.get(id);
  if (found === undefined) throw new Error('no entry');
  return found;
}

const others = (h: EngineHarness, id: EntryId): Entry[] =>
  h.stores.registry.list().filter((e) => e.id !== id);

/** The latest start request of an entry. */
function request(h: EngineHarness, id: EntryId): StartSessionRequest {
  const found = h.backend.starts.filter((req) => req.entryId === id).at(-1);
  if (found === undefined) throw new Error('never started');
  return found;
}

function toolsOf(h: EngineHarness, id: EntryId): HostTools {
  const { hostTools } = request(h, id);
  if (hostTools === undefined) throw new Error('no host tools');
  return hostTools;
}

const input = (folder: string, more: Partial<HostStartInput> = {}): HostStartInput => ({
  folder,
  createFolder: true,
  title: null,
  prompt: null,
  ...more,
});

function started(result: HostStartResult): Extract<HostStartResult, { ok: true }> {
  if (!result.ok) throw new Error(JSON.stringify(result.refusal));
  return result;
}

describe('start_session (WP-165)', () => {
  it('asks first; then a new folder and a connected session without a prompt', async () => {
    const { h, folders } = await setup(ON);
    const id = await caller(h);
    await h.cmd({
      name: 'session.sendPrompt',
      entryId: id,
      prompt: { text: `fake:start-session ${at('garden')}` },
    });
    await h.waitFor(() => h.facts(id).decisions.permission === 1);
    expect(folders.created).toEqual([]);
    expect(others(h, id)).toEqual([]);
    const [decision] = await h.decisions(id);
    if (decision === undefined) throw new Error('no decision');
    await h.cmd({
      name: 'decision.respond',
      entryId: id,
      decisionId: decision.id,
      response: { kind: 'permission', response: { behavior: 'allow', remember: null, acceptEdits: false } },
    });
    await untilIdle(h, id);
    expect(folders.created).toEqual([at('garden')]);
    const [made] = others(h, id);
    if (made === undefined) throw new Error('no new session');
    expect(made).toMatchObject({
      cwd: at('garden'),
      title: 'garden',
      profileId: entry(h, id).profileId,
      remoteControlWanted: true,
    });
    expect(h.summary(made.id).remoteControl.state).toBe('connected');
    expect(h.session(made.id).sent).toEqual([]);
  });

  it('uses an existing folder, sends the first message and answers with the link', async () => {
    const { h, folders } = await setup(ON);
    const id = await caller(h);
    const result = started(
      await toolsOf(h, id).startSession(
        input(at('old') + paths.sep, {
          createFolder: false,
          title: 'Old one',
          prompt: 'Reply with exactly: OK',
        }),
      ),
    );
    expect(result).toMatchObject({
      folder: at('old'),
      folderCreated: false,
      title: 'Old one',
      remote: 'connected',
    });
    expect(result.sessionUrl).toMatch(/^https:\/\/claude\.ai\/code\/session_/);
    expect(folders.created).toEqual([]);
    const [made] = others(h, id);
    expect(h.session(made?.id ?? id).sent).toHaveLength(1);
  });

  it('refuses a missing folder, a missing parent and an unsafe path – nothing is created', async () => {
    const { h, folders } = await setup(ON);
    const id = await caller(h);
    const tools = toolsOf(h, id);
    expect(await tools.startSession(input(at('nope'), { createFolder: false }))).toEqual({
      ok: false,
      refusal: { reason: 'folder_missing' },
    });
    expect(await tools.startSession(input(at('nope', 'deeper')))).toMatchObject({
      refusal: { reason: 'error', error: { code: 'CWD_NOT_FOUND' } },
    });
    expect(await tools.startSession(input('garden'))).toMatchObject({
      refusal: { reason: 'error', error: { code: 'PATH_REJECTED' } },
    });
    expect(folders.created).toEqual([]);
    expect(others(h, id)).toEqual([]);
  });

  it('switches Remote Control on even when new sessions have it off', async () => {
    const { h } = await setup(ON);
    const id = await caller(h);
    await h.cmd({ name: 'settings.update', patch: { remoteControl: { newSessions: 'off' } } });
    expect(started(await toolsOf(h, id).startSession(input(at('garden')))).remote).toBe('connected');
  });

  it('never hands bypassPermissions on', async () => {
    const { h } = await setup({ ...ON, allowsBypass: true });
    const id = await caller(h);
    await h.cmd({ name: 'session.setPermissionMode', entryId: id, mode: 'bypassPermissions' });
    started(await toolsOf(h, id).startSession(input(at('garden'))));
    expect(others(h, id)[0]?.permissionMode).toBe('default');
  });

  it(`starts at most ${String(START_LIMIT)} sessions per window`, async () => {
    const { h } = await setup(ON);
    const id = await caller(h);
    const tools = toolsOf(h, id);
    // Attempts that created nothing do not count.
    for (let i = 0; i < START_LIMIT; i += 1) await tools.startSession(input(at('nope', 'deeper')));
    for (let i = 0; i < START_LIMIT; i += 1) started(await tools.startSession(input(at(`p${String(i)}`))));
    expect(await tools.startSession(input(at('more')))).toMatchObject({ refusal: { reason: 'limit' } });
    h.timers.advance(START_WINDOW_MS);
    started(await tools.startSession(input(at('more'))));
  });

  it('nothing starts when an emergency stop came while the folder was checked', async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { h } = await setup({
      ...ON,
      checkCwd: (cwd) => (cwd === at('garden') ? gate : Promise.resolve()),
    });
    const id = await caller(h);
    const pending = toolsOf(h, id).startSession(input(at('garden')));
    await h.manager.stopWork();
    (release as (() => void) | null)?.();
    expect(await pending).toMatchObject({
      refusal: { reason: 'error', error: { code: 'SESSION_NOT_RUNNING' } },
    });
    expect(others(h, id)).toEqual([]);
  });
});

describe('waiting for Remote Control (WP-165)', () => {
  it('a failure is reported, the session stays', async () => {
    const { h } = await setup({ remoteControl: { atStartup: false, enable: 'auth' } });
    const id = await caller(h, false);
    await h.cmd({ name: 'session.setRemoteControl', entryId: id, enabled: true });
    const result = started(await toolsOf(h, id).startSession(input(at('garden'))));
    expect(result).toMatchObject({
      remote: 'failed',
      remoteError: { code: 'REMOTE_CONTROL_AUTH' },
      sessionUrl: null,
    });
    expect(others(h, id)).toHaveLength(1);
  });

  it('waits for the link when `connected` comes before the answer that carries it', async () => {
    const { h } = await setup(ON);
    const id = await caller(h);
    const start = h.backend.start.bind(h.backend);
    vi.spyOn(h.backend, 'start').mockImplementation((req) => {
      const session = start(req);
      const enable = session.setRemoteControl.bind(session);
      vi.spyOn(session, 'setRemoteControl').mockImplementation(async (on, remote) => {
        const answer = await enable(on, remote);
        await h.waitFor(() => others(h, id).some((e) => h.summary(e.id).remoteControl.state === 'connected'));
        return answer;
      });
      return session;
    });
    const result = started(await toolsOf(h, id).startSession(input(at('garden'))));
    expect(result.remote).toBe('connected');
    expect(result.sessionUrl).toMatch(/^https:/);
  });

  it('ends the wait when Remote Control of the new session is switched off', async () => {
    const { h } = await setup(ON);
    const id = await caller(h);
    const never = new Promise<never>(() => undefined);
    const start = h.backend.start.bind(h.backend);
    vi.spyOn(h.backend, 'start').mockImplementation((req) => {
      const session = start(req);
      vi.spyOn(session, 'setRemoteControl').mockImplementation((on) =>
        on ? never : Promise.resolve({ ok: true, info: null }),
      );
      return session;
    });
    const pending = toolsOf(h, id).startSession(input(at('garden')));
    await h.waitFor(() => others(h, id).some((e) => h.summary(e.id).remoteControl.state === 'connecting'));
    const made = others(h, id)[0];
    if (made === undefined) throw new Error('no new session');
    await h.cmd({ name: 'session.setRemoteControl', entryId: made.id, enabled: false });
    expect(started(await pending).remote).toBe('failed');
  });

  it('answers `pending` after the waiting time', async () => {
    const { h } = await setup(ON);
    const id = await caller(h);
    const never = new Promise<never>(() => undefined);
    const start = h.backend.start.bind(h.backend);
    vi.spyOn(h.backend, 'start').mockImplementation((req) => {
      const session = start(req);
      vi.spyOn(session, 'setRemoteControl').mockReturnValue(never);
      return session;
    });
    const pending = toolsOf(h, id).startSession(input(at('garden')));
    await h.waitFor(() => others(h, id).some((e) => h.summary(e.id).remoteControl.state === 'connecting'));
    h.timers.advance(REMOTE_WAIT_MS);
    expect(started(await pending)).toMatchObject({ remote: 'pending', startError: null });
  });
});

describe('who gets the tools (WP-165)', () => {
  const enabled = (h: EngineHarness, id: EntryId): boolean =>
    h.session(id).calls.some((call) => call.fn === 'enableHostTools');

  it('from the start with Remote Control; follow_claude and switching it on add them later', async () => {
    const { h } = await setup(ON);
    const first = await caller(h);
    // Claude's default is known only after the first readiness.
    expect(request(h, first).hostToolsAtStart).toBe(false);
    expect(enabled(h, first)).toBe(true);
    const second = await caller(h);
    expect(request(h, second).hostToolsAtStart).toBe(true);
    expect(enabled(h, second)).toBe(false);
  });

  it('without Remote Control none; switched off again: refused, gone after the next start', async () => {
    const { h } = await setup();
    const id = await caller(h, false);
    expect(request(h, id).hostToolsAtStart).toBe(false);
    expect(enabled(h, id)).toBe(false);
    await h.cmd({ name: 'session.setRemoteControl', entryId: id, enabled: true });
    expect(enabled(h, id)).toBe(true);
    await h.cmd({ name: 'session.setRemoteControl', entryId: id, enabled: false });
    expect(await toolsOf(h, id).startSession(input(at('garden')))).toEqual({
      ok: false,
      refusal: { reason: 'remote_control_off' },
    });
    expect(toolsOf(h, id).listProjects().folders).toEqual([]);
    await h.cmd({ name: 'session.close', entryId: id });
    await h.cmd({ name: 'session.sendPrompt', entryId: id, prompt: { text: 'Reply with exactly: OK' } });
    await untilIdle(h, id);
    expect(request(h, id).hostToolsAtStart).toBe(false);
  });

  it('never a run of a plan', async () => {
    const { h } = await setup(ON);
    const result = await h.manager.startScheduledRun(
      {
        cwd: at('caller'),
        profileId: h.manager.hostState().profiles[0]?.id ?? '',
        title: 'Nightly',
        model: null,
        permissionMode: null,
        prompt: 'Reply with exactly: OK',
        worktree: null,
        scheduledRun: {
          scheduleId: `sc_${'0'.repeat(32)}`,
          runId: `sr_${'0'.repeat(32)}`,
          dueAt: '2026-12-25T00:00:00.000Z',
          autoContinues: 0,
          autoContinueEnded: false,
          attended: false,
          workStartedAt: null,
          deadlineAt: null,
          stopped: null,
        },
      },
      h.manager.scriptArrival(),
    );
    await untilIdle(h, result.entryId);
    expect(request(h, result.entryId).hostTools).toBeUndefined();
  });
});

describe('folders (WP-165)', () => {
  it('hostFolder: Git Bash form, slashes and a trailing separator; unsafe paths unchanged', () => {
    expect(hostFolder('/d/develop/garden/', WIN32_PATHS)).toBe('D:\\develop\\garden');
    expect(hostFolder(' D:/develop//garden ', WIN32_PATHS)).toBe('D:\\develop\\garden');
    expect(hostFolder('D:\\', WIN32_PATHS)).toBe('D:\\');
    expect(hostFolder('\\\\server\\share', WIN32_PATHS)).toBe('\\\\server\\share');
    expect(hostFolder('/home/x/garden/', POSIX_PATHS)).toBe('/home/x/garden');
    expect(hostFolder('/', POSIX_PATHS)).toBe('/');
  });

  it('knownProjects: newest first, once per folder, favorites, parents by size, hidden ones left out', () => {
    const e = (cwd: string, day: number): Entry =>
      sampleEntry({ cwd, worktree: null, lastActivityAt: `2026-12-0${String(day)}T00:00:00.000Z` });
    const favorite = {
      path: 'D:\\house\\plan',
      name: '',
      symbol: 'folder',
      text: '',
      color: 'blue',
      profileId: null,
      image: null,
    } as const;
    const base = { favorites: [favorite], presentation: { active: false, hiddenProjects: [] } };
    const entries = [e('D:\\dev\\a', 1), e('D:\\dev\\b', 3), e('d:\\DEV\\a', 2), e('D:\\print\\x', 4)];
    const all = knownProjects(entries, base, WIN32_PATHS);
    expect(all.folders).toEqual(['D:\\print\\x', 'D:\\dev\\b', 'd:\\DEV\\a', 'D:\\house\\plan']);
    expect(all.parents[0]).toEqual({ folder: 'D:\\dev', projects: 2 });
    const presenting = {
      ...base,
      presentation: { active: true, hiddenProjects: [{ hostId: 'local', path: 'd:\\dev\\b' }] },
    };
    expect(knownProjects(entries, presenting as never, WIN32_PATHS).folders).not.toContain('D:\\dev\\b');
  });
});
