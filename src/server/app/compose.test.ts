/**
 * `startServer()` in-process (FakeBackend speed 0, temp PARALLAX_HOME, port 0, no signal handlers,
 * `exit` recorded): lock file, static UI, shutdown hook, single instance (5), newer store (3),
 * port in use (4) with a complete cleanup; the Phase-2 wiring (WP-40): host state (port, system
 * integration), host commands over the persistent profile store, the system integration seam and
 * the fake console. The process view (tsx, real exit codes, WS flow) is in
 * `main.integration.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import {
  API_PATHS,
  attachmentUploadResponseSchema,
  authCookieName,
  fileUrl,
  type LauncherSetupRequestInput,
} from '@shared/http';
import {
  sessionFilesFileSchema,
  WINDOWS_HOST_CAPABILITIES,
  type HostWarning,
  type Settings,
} from '@shared/model';
import { commandResultSchemas, type Command } from '@shared/protocol';
import {
  sampleConversation,
  sampleEntry,
  sampleHostState,
  sampleId,
  sampleProfile,
  sampleProfileInput,
  sampleSummary,
  sampleTime,
  sampleToken,
  sampleUpdateRelease,
} from '@shared/samples';
import { loadConfig } from '../config';
import { SESSION_FILES_FILE } from '../files/sessionIndex';
import { cookieFromSetCookie, makeTempHome, rawRequest } from '../http/testServer';
import { checkHealth, requestLauncherSetup } from '../launcher/client';
import { SERVER_EXIT_CODES } from '../launcher/exitCodes';
import { readServerLock, serverLockPath } from '../launcher/lockFile';
import type { ServerShutdown, SignalTarget } from '../launcher/shutdown';
import { acquireHomeLock, type HomeLock } from '../lib/homeLock';
import { createLogger } from '../lib/logger';
import { hostCapabilities } from '../lib/platform';
import { attachmentsDir } from '../store/attachments';
import { entryDir } from '../store/decisions';
import type { CommandContext } from '../sync/ports';
import type { SystemIntegration } from '../system/ports';
import type { UpdateService } from '../update/ports';
import { createFakeUpdateService } from '../update/testing';
import {
  desktopCapabilities,
  FAKE_FILES_HOME_DIR,
  fileEntryLookup,
  observedPublisher,
  resumedSessionId,
  safeHomeDir,
  terminalClosingPublisher,
  StartupError,
  startServer,
  type RunningServer,
} from './compose';
import { installCrashHandlers } from './crash';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempHome(): Promise<string> {
  const home = await makeTempHome('wp20a-compose-');
  cleanups.push(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  return home;
}

interface Started {
  server: RunningServer;
  exits: number[];
}

/** A system integration whose `apply` runs `hook` – the server calls it after listen and the lock file. */
function systemHook(hook: () => Promise<void> | void): SystemIntegration {
  return {
    available: true,
    apply: async () => {
      await hook();
    },
    toastLaunchUri: () => null,
    schedulesLaunchUri: () => null,
    warnings: () => [],
    onChange: () => () => undefined,
  };
}

async function start(
  home: string,
  options: {
    port?: number;
    webRoot?: string | null;
    homeLock?: HomeLock;
    signals?: SignalTarget;
    systemIntegration?: SystemIntegration;
    updateService?: UpdateService;
  } = {},
): Promise<Started> {
  const exits: number[] = [];
  const config = loadConfig({
    argv: ['--backend=fake', `--port=${String(options.port ?? 0)}`, `--home=${home}`, '--validate=throw'],
    env: {},
  });
  const server = await startServer({
    config,
    webRoot: options.webRoot ?? null,
    signals: options.signals ?? null,
    fakeSpeed: 0,
    exit: (code) => exits.push(code),
    homeLock: options.homeLock ?? null,
    ...(options.systemIntegration === undefined ? {} : { systemIntegration: options.systemIntegration }),
    ...(options.updateService === undefined ? {} : { updateService: options.updateService }),
  });
  cleanups.push(() => server.shutdown.stop('command'));
  return { server, exits };
}

async function startError(promise: Promise<unknown>): Promise<StartupError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof StartupError)) throw new Error(`expected a StartupError, got ${String(error)}`);
  return error;
}

describe('startServer (composition)', () => {
  it('listens, writes the lock file with the actual port, serves dist/web and shuts down in order', async () => {
    const home = await tempHome();
    const webRoot = path.join(home, 'web');
    await mkdir(webRoot);
    await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>Parallax</title>');
    const { server, exits } = await start(home, { webRoot });

    expect(server.port).toBeGreaterThan(0);
    const lock = await readServerLock(home);
    expect(lock).toEqual({ kind: 'ok', lock: server.lock.lock });
    expect(server.lock.lock).toMatchObject({
      port: server.port,
      pid: process.pid,
      serverInstanceId: server.instance.serverInstanceId,
      launcherToken: server.auth.launcherToken,
    });
    expect(await checkHealth(server.port)).toMatchObject({
      kind: 'ok',
      health: { serverInstanceId: server.instance.serverInstanceId },
    });
    const page = await rawRequest(server.port, {
      method: 'GET',
      path: '/',
      headers: { host: `127.0.0.1:${String(server.port)}` },
    });
    expect(page.status).toBe(200);
    expect(page.body).toContain('<title>Parallax</title>');
    expect(server.manager.hostState()).toMatchObject({ backend: 'fake', dev: false, setupRequired: false });
    // WP-140 review: this server knows plan annotations of kind `replace` (the web offers "Replace…").
    expect(server.manager.hostState().features).toMatchObject({
      folderIcons: true,
      planReplace: true,
      planReview: true,
      textQuestions: true,
      // WP-161: stage 2 of the scheduled sessions (one-off plans, "send later" …).
      schedules: true,
      schedulesV2: true,
    });

    await server.shutdown.stop('command');
    expect(exits).toEqual([SERVER_EXIT_CODES.ok]);
    expect(server.app.server.listening).toBe(false);
    expect(await readServerLock(home)).toEqual({ kind: 'missing' });
    // Commands after the shutdown are refused by the engine.
    await expect(server.manager.handleCommand({ name: 'server.shutdown' }, ctx())).rejects.toMatchObject({
      error: { code: 'SERVER_SHUTTING_DOWN' },
    });
  });

  it('releases the home lock of main.ts after the lock file; background work starts after listen (R2-05)', async () => {
    const home = await tempHome();
    const acquired = await acquireHomeLock(home);
    if (acquired.kind !== 'acquired') throw new Error('home lock busy');
    const order: string[] = [];
    const homeLock: HomeLock = {
      pipe: acquired.lock.pipe,
      exclusive: acquired.lock.exclusive,
      release: async () => {
        order.push(`homeLock (lock file ${(await readServerLock(home)).kind})`);
        await acquired.lock.release();
      },
    };
    const checked: string[] = [];
    const { server } = await start(home, {
      homeLock,
      systemIntegration: systemHook(async () => {
        // Only after listen: the lock file exists already.
        checked.push(`${home} (lock file ${(await readServerLock(home)).kind})`);
        order.push('system');
      }),
    });
    await vi.waitFor(() => {
      expect(checked).toEqual([`${home} (lock file ok)`]);
    });
    if (process.platform === 'win32') expect((await acquireHomeLock(home)).kind).toBe('busy');

    await server.shutdown.stop('command');
    expect(order).toEqual(['system', 'homeLock (lock file missing)']);
    const again = await acquireHomeLock(home);
    expect(again.kind).toBe('acquired');
    if (again.kind === 'acquired') await again.lock.release();
  });

  it('a signal (SIGTERM, Ctrl+C) runs the same shutdown: exit 0, lock file gone (R3-17)', async () => {
    const home = await tempHome();
    const signals = new EventEmitter();
    const { server, exits } = await start(home, { signals });
    expect(signals.listenerCount('SIGTERM')).toBe(1);
    expect(await checkHealth(server.port)).toMatchObject({ kind: 'ok', health: { backend: 'fake' } });
    signals.emit('SIGTERM');
    await vi.waitFor(() => {
      expect(exits).toEqual([SERVER_EXIT_CODES.ok]);
    });
    expect(server.app.server.listening).toBe(false);
    expect(await readServerLock(home)).toEqual({ kind: 'missing' });
  });

  it('CR-10: an unexpected error during the start (after listen) ends the server in order, like main.ts wires it', async () => {
    const home = await tempHome();
    const target = new EventEmitter();
    const immediateExits: number[] = [];
    const exits: number[] = [];
    // The wiring of main.ts: the crash handler sees the frame as soon as startServer reports it.
    let running: RunningServer | null = null;
    let frame: ServerShutdown | null = null;
    const uninstall = installCrashHandlers({
      log: createLogger({ level: 'silent' }),
      shutdown: () => running?.shutdown ?? frame,
      exit: (code) => immediateExits.push(code),
      target,
    });
    cleanups.push(() => {
      uninstall();
      return Promise.resolve();
    });
    const config = loadConfig({
      argv: ['--backend=fake', '--port=0', `--home=${home}`, '--validate=throw', '--toasts=off'],
      env: {},
    });
    let lockAtCrash = false;
    running = await startServer({
      config,
      webRoot: null,
      signals: null,
      fakeSpeed: 0,
      exit: (code) => exits.push(code),
      homeLock: null,
      onShutdownFrame: (shutdown) => {
        frame = shutdown;
      },
      // Called after listen and the lock file, while startServer has not returned yet.
      systemIntegration: systemHook(() => {
        lockAtCrash = existsSync(serverLockPath(home));
        target.emit('unhandledRejection', new Error('boom during the start'));
      }),
    });
    const started = running;
    cleanups.push(() => started.shutdown.stop('command'));
    await vi.waitFor(() => {
      expect(exits).toEqual([SERVER_EXIT_CODES.failure]);
    });
    expect(lockAtCrash).toBe(true);
    expect(immediateExits).toEqual([]);
    expect(running.app.server.listening).toBe(false);
    expect(await readServerLock(home)).toEqual({ kind: 'missing' });
  });

  it('CR-10: a shutdown that began during the start is awaited by a failing step – no second cleanup', async () => {
    const home = await tempHome();
    const blocker: Server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          blocker.close(() => {
            resolve();
          });
        }),
    );
    const address = blocker.address();
    if (address === null || typeof address === 'string') throw new Error('blocker not listening');
    let releases = 0;
    const homeLock: HomeLock = {
      pipe: null,
      exclusive: false,
      release: () => {
        releases += 1;
        return Promise.resolve();
      },
    };
    const exits: number[] = [];
    const config = loadConfig({
      argv: ['--backend=fake', `--port=${String(address.port)}`, `--home=${home}`, '--toasts=off'],
      env: {},
    });
    const error = await startError(
      startServer({
        config,
        webRoot: null,
        signals: null,
        fakeSpeed: 0,
        exit: (code) => exits.push(code),
        homeLock,
        // E.g. an unexpected error (crash handler) or a signal right before listen.
        onShutdownFrame: (shutdown) => {
          void shutdown.stop('error', SERVER_EXIT_CODES.failure);
        },
      }),
    );
    expect(error.exitCode).toBe(SERVER_EXIT_CODES.portInUse);
    expect(exits).toEqual([SERVER_EXIT_CODES.failure]);
    expect(releases).toBe(1);
    expect(await readServerLock(home)).toEqual({ kind: 'missing' });
  });

  it('refuses a second server on the same PARALLAX_HOME (exit code 5)', async () => {
    const home = await tempHome();
    const first = await start(home);
    const error = await startError(start(home));
    expect(error.exitCode).toBe(SERVER_EXIT_CODES.alreadyRunning);
    expect(error.message).toContain(`port ${String(first.server.port)}`);
    // The first server is untouched.
    expect(await readServerLock(home)).toMatchObject({ kind: 'ok', lock: { port: first.server.port } });
  });

  it('aborts with exit code 3 on a store of a newer Parallax and leaves the file unchanged', async () => {
    const home = await tempHome();
    const file = path.join(home, 'processes.json');
    const content = `${JSON.stringify({ schemaVersion: 7, records: [] })}\n`;
    await writeFile(file, content);
    const error = await startError(start(home));
    expect(error.exitCode).toBe(SERVER_EXIT_CODES.storeVersionTooNew);
    expect(error.message).toContain('processes.json was written by a newer Parallax');
    expect(await readFile(file, 'utf8')).toBe(content);
    expect(await readServerLock(home)).toEqual({ kind: 'missing' });
  });

  it('port in use → exit code 4, everything closed again (a new start on the same home works)', async () => {
    const home = await tempHome();
    const blocker: Server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve));
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          blocker.close(() => {
            resolve();
          });
        }),
    );
    const address = blocker.address();
    if (address === null || typeof address === 'string') throw new Error('blocker not listening');

    const error = await startError(start(home, { port: address.port }));
    expect(error.exitCode).toBe(SERVER_EXIT_CODES.portInUse);
    expect(error.message).toContain('EADDRINUSE');
    expect(await readServerLock(home)).toEqual({ kind: 'missing' });

    const again = await start(home);
    expect(await checkHealth(again.server.port)).toMatchObject({ kind: 'ok' });
  });

  it.each(['profiles.json', 'model-catalogs.json', 'account-limits.json'])(
    'aborts with exit code 3 on a %s of a newer Parallax (Phase-2 stores)',
    async (name) => {
      const home = await tempHome();
      const file = path.join(home, name);
      const content = `${JSON.stringify({ schemaVersion: 9, profiles: {} })}\n`;
      await writeFile(file, content);
      const error = await startError(start(home));
      expect(error.exitCode).toBe(SERVER_EXIT_CODES.storeVersionTooNew);
      expect(error.message).toContain(`${name} was written by a newer Parallax`);
      expect(await readFile(file, 'utf8')).toBe(content);
      expect(await readServerLock(home)).toEqual({ kind: 'missing' });
    },
  );
});

describe('startServer: Phase-2 wiring (WP-40)', () => {
  it('host state: actual port, no system integration; profile.* and fs.listDirectory reach their handlers', async () => {
    const home = await tempHome();
    const project = path.join(home, 'project');
    await mkdir(project);
    const { server } = await start(home);
    const { manager } = server;
    expect(manager.hostState()).toMatchObject({ port: server.port, systemIntegration: false });

    const saved = await manager.handleCommand({ name: 'profile.save', profile: hostProfileInput() }, ctx());
    const profileId = (saved as { profileId: string }).profileId;
    expect(manager.hostState().profiles.map((p) => p.name)).toEqual(['Standard', 'Work']);
    // A new profile is checked in the background – it never stays "checking" (WP-40).
    await vi.waitFor(() => {
      expect(manager.hostState().profiles.find((p) => p.id === profileId)?.claude.state).toBe('ok');
    });
    // The fake integration reads the same store: "Profil testen" works for the new profile.
    expect(await manager.handleCommand({ name: 'profile.test', profileId }, ctx())).toMatchObject({
      claude: { state: 'ok' },
    });

    // entryCount comes from the registry: a session of the profile protects it against deletion.
    await manager.handleCommand({ name: 'session.create', cwd: project, profileId }, ctx());
    await expect(manager.handleCommand({ name: 'profile.delete', profileId }, ctx())).rejects.toMatchObject({
      error: { code: 'PROFILE_IN_USE', params: { count: 1 } },
    });
    expect(await manager.handleCommand({ name: 'profile.get', profileId }, ctx())).toMatchObject({
      entryCount: 1,
    });
    expect(manager.hostState().profiles.find((p) => p.id === profileId)?.entryCount).toBe(1);

    const listing = await manager.handleCommand(
      { name: 'fs.listDirectory', path: home, showHidden: false },
      ctx(),
    );
    expect(listing).toMatchObject({ path: home });
    const entries = (listing as { entries: { name: string; kind: string }[] }).entries;
    expect(entries.map((entry) => `${entry.name}:${entry.kind}`)).toContain('project:directory');

    // The profile store is flushed and closed with the other stores.
    await server.shutdown.stop('command');
    const file: unknown = JSON.parse(await readFile(path.join(home, 'profiles.json'), 'utf8'));
    expect(file).toMatchObject({ profiles: [{ id: 'standard' }, { id: profileId, name: 'Work' }] });
  });

  it('a profile change reaches the engine (onProfileChanged → host state)', async () => {
    const home = await tempHome();
    const { server } = await start(home);
    const changed = vi.spyOn(server.manager, 'onProfileChanged');
    await server.manager.handleCommand({ name: 'profile.save', profile: hostProfileInput() }, ctx());
    expect(changed).toHaveBeenCalled();
  });

  it('R4-06: a changed config dir is checked again in the background (no stale "ok")', async () => {
    const home = await tempHome();
    const { server } = await start(home);
    const { manager } = server;
    const input = hostProfileInput({ env: {}, configDir: null });
    const saved = await manager.handleCommand({ name: 'profile.save', profile: input }, ctx());
    const profileId = (saved as { profileId: string }).profileId;
    const claude = () => manager.hostState().profiles.find((p) => p.id === profileId)?.claude;
    await vi.waitFor(() => {
      expect(claude()?.state).toBe('ok');
    });
    const first = claude()?.checkedAt ?? null;
    expect(first).not.toBeNull();
    // A later check gets a later timestamp (real clock of the fake integration).
    await vi.waitFor(() => {
      expect(Date.now()).toBeGreaterThan(Date.parse(first ?? ''));
    });
    await manager.handleCommand(
      { name: 'profile.save', profile: { ...input, id: profileId, configDir: path.join(home, 'cfg') } },
      ctx(),
    );
    await vi.waitFor(() => {
      expect(claude()).toMatchObject({ state: 'ok' });
      expect(claude()?.checkedAt).not.toBe(first);
    });
  });

  it('R4-13: the shutdown waits for the profile checks; every step completes', async () => {
    const home = await tempHome();
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      destination: { write: (line: string) => lines.push(line) },
    });
    const config = loadConfig({
      argv: ['--backend=fake', '--port=0', `--home=${home}`, '--validate=throw', '--toasts=off'],
      env: {},
    });
    const server = await startServer({
      config,
      webRoot: null,
      signals: null,
      fakeSpeed: 0,
      exit: () => undefined,
      homeLock: null,
      logger,
    });
    cleanups.push(() => server.shutdown.stop('command'));
    await server.shutdown.stop('command');
    const done = lines
      .map((line) => JSON.parse(line) as { msg?: string; stepsMs?: Record<string, number> })
      .find((entry) => entry.msg === 'shutdown: done');
    expect(Object.keys(done?.stepsMs ?? {})).toEqual([
      'sessions',
      // WP-78a: the listener for other computers ends before the HTTP server.
      'multiHost',
      'http',
      'system',
      'profileChecks',
      'login',
      'files',
      // WP-112: running search workers end before the stores close.
      'search',
      'update',
      'stores',
      'lock',
      'homeLock',
    ]);
    expect(lines.filter((line) => line.includes('step did not complete'))).toEqual([]);
  });

  it('system integration: applied after listen and after every settings.update; warnings and changes reach the host state', async () => {
    const home = await tempHome();
    const applied: Settings[] = [];
    let warnings: HostWarning[] = [];
    const listeners = new Set<() => void>();
    const system: SystemIntegration = {
      available: true,
      apply: (settings) => {
        applied.push(settings);
        return Promise.resolve();
      },
      toastLaunchUri: () => null,
      schedulesLaunchUri: () => null,
      warnings: () => warnings,
      onChange: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const { server } = await start(home, { systemIntegration: system });
    expect(server.manager.hostState().systemIntegration).toBe(true);
    await vi.waitFor(() => {
      expect(applied).toHaveLength(1);
    });
    expect(applied[0]?.autostart).toEqual({ enabled: false, openWindow: true });

    await server.manager.handleCommand(
      { name: 'settings.update', patch: { autostart: { enabled: true, openWindow: false } } },
      ctx(),
    );
    await vi.waitFor(() => {
      expect(applied.at(-1)?.autostart).toEqual({ enabled: true, openWindow: false });
    });

    const publish = vi.spyOn(server.manager, 'publishHostState');
    warnings = [
      {
        id: 'system:autostart',
        error: makeError('AUTOSTART_FAILED', { reason: 'blocked' }),
        at: sampleTime(1),
      },
    ];
    for (const listener of listeners) listener();
    expect(publish).toHaveBeenCalled();
    expect(server.manager.hostState().warnings).toContainEqual(warnings[0]);
  });

  it('WP-87: a checkout has updates off (unsupported, not packaged)', async () => {
    const { server } = await start(await tempHome());
    const host = server.manager.hostState();
    expect(host.app).toMatchObject({ buildId: server.instance.buildId, packaged: false });
    expect(host.update.status).toBe('unsupported');
    await expect(server.manager.handleCommand({ name: 'update.check' }, ctx())).rejects.toMatchObject({
      error: { code: 'UPDATE_NOT_PACKAGED' },
    });
  });

  it('WP-87: the update service gets its commands, settings, start and close; its changes reach the host state', async () => {
    const home = await tempHome();
    const update = createFakeUpdateService({
      app: { version: '1.0.0', packaged: true },
      state: { status: 'idle' },
      uploadDir: home,
    });
    const { server } = await start(home, { updateService: update });
    expect(update.started()).toBe(true);
    expect(server.manager.hostState()).toMatchObject({
      app: { version: '1.0.0', packaged: true },
      update: { status: 'idle' },
    });

    await server.manager.handleCommand({ name: 'update.check' }, ctx());
    expect(update.commands.map((command) => command.name)).toEqual(['update.check']);
    await server.manager.handleCommand(
      { name: 'settings.update', patch: { updates: { check: false, registry: null } } },
      ctx(),
    );
    expect(update.settingsSeen.at(-1)?.updates).toEqual({ check: false, registry: null });

    const publish = vi.spyOn(server.manager, 'publishHostState');
    const release = sampleUpdateRelease();
    update.setState({ status: 'available', available: release });
    expect(publish).toHaveBeenCalled();
    expect(server.manager.hostState().update).toMatchObject({
      status: 'available',
      available: release,
    });

    await server.shutdown.stop('command');
    expect(update.closed()).toBe(true);
  });

  it('fake console: openExternal hands the session over; after it ended the console turn comes back', async () => {
    const home = await tempHome();
    const project = path.join(home, 'console');
    await mkdir(project);
    const { server } = await start(home);
    const { manager } = server;
    const created = await manager.handleCommand(
      { name: 'session.create', cwd: project, prompt: { text: 'hello', attachments: [], pastes: [] } },
      ctx(),
    );
    const entryId = (created as { entryId: EntryId }).entryId;
    const summary = () => manager.listSummaries().find((s) => s.entryId === entryId);
    await vi.waitFor(() => {
      expect(summary()?.status.runState).toBe('idle');
    });

    const opened = await manager.handleCommand({ name: 'session.openExternal', entryId }, ctx());
    expect((opened as { pid: number }).pid).toBeGreaterThanOrEqual(50_000);
    expect(summary()?.external).toMatchObject({ running: true });

    // Fake console: 1.5 s, then the engine's check (every 5 s) takes the session back.
    await vi.waitFor(
      () => {
        expect(summary()?.external).toBeNull();
      },
      { timeout: 20_000, interval: 200 },
    );
    expect(summary()?.status.runState).toBe('sleeping');
    const view = await manager.loadView(entryId);
    const texts = (view?.items ?? []).map((item) =>
      item.kind === 'system' && item.event === 'handoff'
        ? `handoff:${item.phase}:${String(item.importedItems)}`
        : item.kind === 'assistant_text'
          ? item.text
          : item.kind,
    );
    expect(texts).toContain('handoff:external:0');
    expect(texts.some((text) => text.startsWith('handoff:returned:') && !text.endsWith(':0'))).toBe(true);
  });

  it('fileEntryLookup: cwd exactly as stored, every conversation, the --add-dir folders of the profile', () => {
    let entry = sampleEntry({
      cwd: 'D:\\work\\Sample',
      conversations: [
        sampleConversation({ id: sampleId('cv', 1) }),
        sampleConversation({ id: sampleId('cv', 2) }),
      ],
    });
    const dirs = WINDOWS_HOST ? ['D:\\shared', 'E:\\docs'] : ['/srv/shared', '/srv/docs'];
    const profile = sampleProfile({ args: ['--add-dir', dirs[0] ?? '', '--add-dir', dirs[1] ?? ''] });
    const lookup = fileEntryLookup(
      { get: (id) => (id === entry.id ? entry : undefined) },
      { get: (id) => (id === profile.id ? profile : undefined) },
    );
    expect(entry.profileId).toBe(profile.id);
    expect(lookup.entry(entry.id)).toEqual({
      cwd: 'D:\\work\\Sample',
      additionalDirectories: dirs,
      conversationIds: [sampleId('cv', 1), sampleId('cv', 2)],
    });
    expect(lookup.entry(sampleId('en', 999))).toBeNull();
    // A deleted profile: no extra roots.
    entry = { ...entry, profileId: sampleId('pf', 999) };
    expect(lookup.entry(entry.id)?.additionalDirectories).toEqual([]);
    // WP-130 (ADR-275): in the CLI's worktree that folder is the project, the start folder stays a root.
    entry = { ...entry, workDir: 'D:\\work\\Sample\\.claude\\worktrees\\fix' };
    expect(lookup.entry(entry.id)).toMatchObject({
      cwd: 'D:\\work\\Sample\\.claude\\worktrees\\fix',
      additionalDirectories: ['D:\\work\\Sample'],
    });
  });

  it('terminalClosingPublisher (WP-99): archiving or removing an entry ends its terminals, everything passes through', () => {
    const calls: string[] = [];
    const hub = {
      publishOps: (entryId: EntryId) => calls.push(`ops:${entryId}`),
      publishSummary: (summary: { entryId: string; archived: boolean }) =>
        calls.push(`summary:${summary.entryId}:${String(summary.archived)}`),
      removeSummary: (entryId: EntryId) => calls.push(`remove:${entryId}`),
      publishHostState: () => calls.push('host'),
      notify: () => calls.push('notify'),
      notifySchedule: () => calls.push('notifySchedule'),
      clearNotification: () => calls.push('clear'),
      presence: () => [],
      closeAll: () => calls.push('closeAll'),
    };
    const publisher = terminalClosingPublisher(hub, {
      closeEntry: (entryId, reason) => calls.push(`terminals:${entryId}:${reason}`),
    });
    const summary = sampleSummary();
    publisher.publishSummary(summary, false);
    publisher.publishSummary({ ...summary, archived: true }, false);
    publisher.removeSummary(summary.entryId);
    publisher.publishOps(summary.entryId, []);
    publisher.publishHostState(sampleHostState());
    publisher.closeAll(4503);
    const id = summary.entryId;
    expect(calls).toEqual([
      `summary:${id}:false`,
      `terminals:${id}:archived`,
      `summary:${id}:true`,
      `terminals:${id}:removed`,
      `remove:${id}`,
      `ops:${id}`,
      'host',
      'closeAll',
    ]);
  });

  it('observedPublisher: the observer sees each op batch first; a throwing observer is logged (throttled), the hub still gets it', () => {
    const calls: string[] = [];
    const hub = {
      publishOps: (entryId: EntryId) => calls.push(`hub:${entryId}`),
      publishSummary: () => calls.push('summary'),
      removeSummary: () => calls.push('remove'),
      publishHostState: () => calls.push('host'),
      notify: () => calls.push('notify'),
      notifySchedule: () => calls.push('notifySchedule'),
      clearNotification: () => calls.push('clear'),
      presence: () => [],
      closeAll: () => calls.push('closeAll'),
    };
    const lines: string[] = [];
    const log = createLogger({ level: 'info', destination: { write: (line: string) => lines.push(line) } });
    let clock = 0;
    let fail = false;
    const publisher = observedPublisher(
      hub,
      (entryId, ops) => {
        calls.push(`observe:${entryId}:${String(ops.length)}`);
        if (fail) throw new Error('index broken');
      },
      log,
      () => clock,
    );
    const entryId = sampleId('en', 1);
    publisher.publishOps(entryId, [{ op: 'detail.patch', patch: { todos: null } }]);
    expect(calls).toEqual([`observe:${entryId}:1`, `hub:${entryId}`]);
    fail = true;
    publisher.publishOps(entryId, []);
    publisher.publishOps(entryId, []);
    clock = 60_000;
    publisher.publishOps(entryId, []);
    expect(calls.filter((call) => call.startsWith('hub:'))).toHaveLength(4);
    const warnings = lines.filter((line) => line.includes('observing ops failed'));
    expect(warnings).toHaveLength(2);
    expect(warnings[1]).toContain('"suppressed":1');
    // Everything else goes through unchanged.
    publisher.publishHostState(sampleHostState());
    publisher.closeAll(4503);
    expect(calls.slice(-2)).toEqual(['host', 'closeAll']);
  });

  it('resumedSessionId reads the id after --resume of a console spec', () => {
    expect(resumedSessionId(['--resume', 'abc'])).toBe('abc');
    expect(resumedSessionId(['--model', 'haiku', '--resume', 'x-1'])).toBe('x-1');
    expect(resumedSessionId(['--resume'])).toBeNull();
    expect(resumedSessionId([])).toBeNull();
  });
});

describe('startServer: Phase-3 wiring (WP-60)', () => {
  it('fake:files feeds the session index; file.*, /api/file and the recording opener work end to end; files.json after the shutdown', async () => {
    const home = await tempHome();
    const project = path.join(home, 'project');
    await mkdir(project);
    await writeFile(path.join(project, 'README.md'), '# Project\n');
    const lines: string[] = [];
    const logger = createLogger({
      level: 'info',
      destination: { write: (line: string) => lines.push(line) },
    });
    const config = loadConfig({
      argv: ['--backend=fake', '--port=0', `--home=${home}`, '--validate=throw', '--toasts=off'],
      env: {},
    });
    const server = await startServer({
      config,
      webRoot: null,
      signals: null,
      fakeSpeed: 0,
      exit: () => undefined,
      homeLock: null,
      logger,
    });
    cleanups.push(() => server.shutdown.stop('command'));
    const { manager } = server;
    const run = (cmd: Command): Promise<unknown> => manager.handleCommand(cmd, ctx());

    const created = await manager.handleCommand(
      { name: 'session.create', cwd: project, prompt: { text: 'fake:files', attachments: [], pastes: [] } },
      ctx(),
    );
    const entryId = (created as { entryId: EntryId }).entryId;
    const summary = () => manager.listSummaries().find((s) => s.entryId === entryId);
    await vi.waitFor(() => {
      expect(summary()?.status.runState).toBe('idle');
    });

    // The engine's ops reached the file index (observedPublisher → observeOps): read, written, edited
    // – real files of the FakeBackend below <home>\fake-files, never in the project.
    const listed = commandResultSchemas['files.session'].parse(await run({ name: 'files.session', entryId }));
    const byName = new Map(listed.files.map((file) => [path.basename(file.path), file]));
    expect(byName.get('notes.md')?.ops).toEqual(['read']);
    expect(byName.get('new-file.txt')?.ops).toEqual(['written']);
    expect(byName.get('app.ts')?.ops).toEqual(['edited']);
    const fakeRoot = path.join(home, FAKE_FILES_HOME_DIR);
    for (const file of listed.files) expect(file.path.startsWith(`${fakeRoot}${path.sep}`)).toBe(true);
    const appPath = byName.get('app.ts')?.path ?? '';

    // Listed files are readable for the session (access 'session'); the project readme via the cwd.
    const stat = async (file: string) =>
      commandResultSchemas['file.stat'].parse(await run({ name: 'file.stat', entryId, path: file })).file;
    expect(await stat(appPath)).toMatchObject({ kind: 'text', access: 'session' });
    const readme = path.join(project, 'README.md');
    expect((await stat(readme)).access).toBe('cwd');
    // L15: a network path is refused before any file system access.
    await expect(
      manager.handleCommand({ name: 'file.stat', entryId, path: '\\\\fake-host\\share\\x.txt' }, ctx()),
    ).rejects.toMatchObject({ error: { code: 'PATH_REJECTED' } });

    // FakeBackend → recording opener: logs, starts nothing. VS Code is a preset on both platforms (the
    // default Notepad++ opens like the default program on Linux, which refuses `.ts`).
    await run({
      name: 'settings.update',
      patch: { editor: { preset: 'vscode', executable: null, args: [] } },
    });
    await run({ name: 'file.open', entryId, path: appPath, target: 'editor', line: 12, col: null });
    await run({ name: 'file.open', entryId, path: project, target: 'explorer', line: null, col: null });
    const opened = lines
      .map((line) => JSON.parse(line) as { msg?: string })
      .flatMap((entry) => (entry.msg?.startsWith('file.open (fake): ') === true ? [entry.msg] : []));
    expect(opened).toEqual([`file.open (fake): editor ${appPath}`, `file.open (fake): explorer ${project}`]);

    // GET /api/file: guard class "file" – Sec-Fetch-Site same-origin is required (L16).
    const { code } = server.auth.issueAuthCode();
    const login = await rawRequest(server.port, {
      method: 'POST',
      path: API_PATHS.auth,
      headers: { origin: server.origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const cookie = cookieFromSetCookie(login.headers['set-cookie'], authCookieName(server.port)) ?? '';
    expect(cookie).not.toBe('');
    const page = await rawRequest(server.port, {
      method: 'GET',
      path: fileUrl(entryId, readme),
      headers: { cookie, 'sec-fetch-site': 'same-origin' },
    });
    expect(page.status).toBe(200);
    expect(page.body).toBe('# Project\n');
    const direct = await rawRequest(server.port, {
      method: 'GET',
      path: fileUrl(entryId, readme),
      headers: { cookie },
    });
    expect(direct.status).toBe(403);

    // Upload of a non-image file → the engine materializes it in the attachment store of the home.
    const uploaded = await rawRequest(server.port, {
      method: 'POST',
      path: `${API_PATHS.attachments}?name=data.xlsx`,
      headers: {
        cookie,
        origin: server.origin,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: 'fake spreadsheet',
    });
    expect(uploaded.status).toBe(200);
    const { attachment } = attachmentUploadResponseSchema.parse(JSON.parse(uploaded.body));
    await manager.handleCommand(
      {
        name: 'session.sendPrompt',
        entryId,
        prompt: { text: 'Here is the sheet', attachments: [{ blobId: attachment.blobId }], pastes: [] },
        priority: 'next',
      },
      ctx(),
    );
    const assistantTexts = async () =>
      ((await manager.loadView(entryId))?.items ?? []).flatMap((item) =>
        item.kind === 'assistant_text' ? [item.text] : [],
      );
    await vi.waitFor(async () => {
      expect(await assistantTexts()).toContain('Fake: received 0 document(s), 1 file(s)');
    });
    const materialized = path.join(
      attachmentsDir(home, entryId),
      attachment.blobId.slice(0, 16),
      'data.xlsx',
    );
    expect(await readFile(materialized, 'utf8')).toBe('fake spreadsheet');

    // The shutdown flushes the debounced index before the stores close.
    await server.shutdown.stop('command');
    const index = sessionFilesFileSchema.parse(
      JSON.parse(await readFile(path.join(entryDir(home, entryId), SESSION_FILES_FILE), 'utf8')),
    );
    expect(index.files.map((file) => file.path)).toContain(appPath);
  });
});

const WINDOWS_HOST = process.platform === 'win32';

/** `sampleProfileInput` with folders this host's profile checks accept (WP-103: POSIX paths on Linux). */
function hostProfileInput(
  p: Parameters<typeof sampleProfileInput>[0] = {},
): ReturnType<typeof sampleProfileInput> {
  const base = sampleProfileInput(p);
  if (WINDOWS_HOST) return base;
  return {
    ...base,
    configDir: base.configDir === null ? null : '/home/demo/.claude-work',
    args: ['--add-dir', '/srv/shared'],
    ...p,
  };
}

function ctx(): CommandContext {
  return { clientId: sampleId('cl', 1), cmdId: randomUUID() };
}

describe('safeHomeDir (102e)', () => {
  it('passes a home folder the host accepts and drops unsafe or failing ones', () => {
    const home = process.platform === 'win32' ? 'D:\\Home\\demo' : '/home/demo';
    expect(safeHomeDir(() => home)).toBe(home);
    expect(safeHomeDir(() => '')).toBeNull();
    expect(safeHomeDir(() => 'relative')).toBeNull();
    expect(
      safeHomeDir(() => {
        throw new Error('no home');
      }),
    ).toBeNull();
  });
});

describe('desktopCapabilities (WP-106, WP-109)', () => {
  const never = () => {
    throw new Error('the terminal setting is only read on Linux with the SDK backend');
  };

  it('Windows: everything; the FakeBackend everything (it only records); other platforms hostCapabilities()', async () => {
    expect(await desktopCapabilities({ backend: 'sdk', desktop: 'auto' }, never, 'win32')).toEqual(
      WINDOWS_HOST_CAPABILITIES,
    );
    expect(await desktopCapabilities({ backend: 'fake', desktop: 'auto' }, never, 'linux')).toEqual(
      WINDOWS_HOST_CAPABILITIES,
    );
    expect(await desktopCapabilities({ backend: 'sdk', desktop: 'auto' }, never, 'darwin')).toEqual(
      hostCapabilities('darwin'),
    );
  });

  it('server mode (--desktop=off): no desktop action on any platform', async () => {
    for (const platform of ['win32', 'linux'] as const) {
      const capabilities = await desktopCapabilities({ backend: 'sdk', desktop: 'off' }, never, platform);
      expect(Object.values(capabilities).every((value) => !value)).toBe(true);
    }
  });
});

describe('startServer: parallax setup (WP-146)', () => {
  it('the launcher endpoint applies a setup file into the real stores, once', async () => {
    const home = await tempHome();
    const app = path.join(home, 'work', 'app');
    await mkdir(path.join(app, '.git'), { recursive: true });
    const { server } = await start(home);
    const document: LauncherSetupRequestInput['document'] = {
      schemaVersion: 1,
      profiles: [{ name: 'Work', color: 'blue', default: true, defaults: { effort: 'high' } }],
      projects: { [app]: { setup: 'pnpm install --frozen-lockfile', worktreeDefault: true } },
      favorites: [{ path: app, name: 'App', profile: 'Work' }],
      settings: { idleSleep: { minutes: 120 }, updates: { check: false } },
    };

    const first = await requestLauncherSetup(server.port, server.auth.launcherToken, { document });
    expect(first).toMatchObject({ kind: 'ok', response: { outcome: 'applied', issues: [] } });

    const state = server.manager.hostState();
    const work = state.profiles.find((profile) => profile.name === 'Work');
    expect(work).toMatchObject({ isDefault: true, color: 'blue', defaults: { effort: 'high' } });
    expect(state.settings.favorites).toEqual([
      { path: app, name: 'App', symbol: 'folder', text: '', color: 'blue', profileId: work?.id, image: null },
    ]);
    expect(state.settings.projects[app]).toMatchObject({ worktreeDefault: true });
    expect(state.settings.idleSleep).toEqual({ enabled: true, minutes: 120 });
    expect(state.settings.updates.check).toBe(false);
    expect(existsSync(path.join(home, 'setup.json'))).toBe(true);

    const again = await requestLauncherSetup(server.port, server.auth.launcherToken, { document });
    expect(again).toMatchObject({ kind: 'ok', response: { outcome: 'already', sameDocument: true } });
    expect(server.manager.hostState().profiles.filter((profile) => profile.name === 'Work')).toHaveLength(1);
    // Without the token: refused before anything is read.
    const foreign = await requestLauncherSetup(server.port, sampleToken(9), { document });
    expect(foreign.kind).toBe('token_invalid');
  });
});
