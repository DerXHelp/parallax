import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LIMITS, type ProfileId } from '@shared/common';
import { makeError } from '@shared/errors';
import {
  launcherSetupRequestSchema,
  launcherSetupResponseSchema,
  type LauncherSetupRequest,
  type LauncherSetupRequestInput,
} from '@shared/http';
import {
  FOLDER_IMAGE_EDGE_PX,
  FOLDER_IMAGE_MAX_BYTES,
  settingsPatchSchema,
  type HostState,
  type ProfileIssue,
} from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS, type PathRules } from '@shared/paths';
import type { Command } from '@shared/protocol';
import {
  sampleBlobId,
  sampleFavorite,
  sampleFolderIcon,
  sampleHostState,
  sampleId,
  sampleProfileSummary,
  sampleProjectSettings,
  sampleSettings,
  sampleTime,
} from '@shared/samples';
import { SETUP_ISSUE_FIELD_MAX, setupMarkerFileSchema } from '@shared/setup';
import { CommandError } from '../sync/ports';
import { runSetup, setupDocumentHash, type FolderKind, type SetupDeps } from './apply';
import { setupMarkerPath } from './marker';

const temp = mkdtempSync(path.join(os.tmpdir(), 'parallax-setup-unit-'));
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});
let homes = 0;
function freshHome(): string {
  homes += 1;
  return path.join(temp, `home-${String(homes)}`);
}

const u32 = (value: number): number[] => [
  value >>> 24,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];
/** A PNG header (all `pngSize` reads) plus a few bytes of body. */
function png(width: number, height: number, extra = 16): string {
  const bytes = [
    ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    ...u32(13),
    ...Buffer.from('IHDR'),
    ...u32(width),
    ...u32(height),
    8,
    6,
    0,
    0,
    0,
    ...new Array<number>(extra).fill(7),
  ];
  return Buffer.from(bytes).toString('base64');
}

interface World {
  deps: SetupDeps;
  state: HostState;
  commands: Command[];
  blobs: { name: string | null; size: unknown }[];
}

/** A fake engine: profiles and settings like the real handlers, every command recorded. */
function world(
  p: {
    state?: Partial<HostState>;
    home?: string;
    folders?: Record<string, FolderKind>;
    validate?: (cmd: Extract<Command, { name: 'profile.validate' }>) => ProfileIssue[];
    fail?: Command['name'];
    rules?: PathRules;
  } = {},
): World {
  const state = sampleHostState({ settings: sampleSettings(), ...p.state });
  const commands: Command[] = [];
  const blobs: World['blobs'] = [];
  let next = 0x100;
  const deps: SetupDeps = {
    home: p.home ?? freshHome(),
    appVersion: '1.2.3',
    rules: p.rules ?? POSIX_PATHS,
    now: () => new Date(sampleTime(60)),
    context: () => ({ clientId: sampleId('cl', 9), cmdId: 'setup', access: 'local' }),
    probe: (folder) => Promise.resolve(p.folders?.[folder] ?? 'dir'),
    blobs: {
      put: (data, mediaType, name, size) => {
        blobs.push({ name: name ?? null, size });
        return {
          blobId: sampleBlobId(blobs.length),
          mediaType,
          bytes: typeof data === 'string' ? data.length : data.length,
          width: null,
          height: null,
          name: name ?? null,
        };
      },
    },
    target: {
      hostState: () => state,
      handleCommand: (cmd) => {
        commands.push(cmd);
        if (cmd.name === p.fail) return Promise.reject(new CommandError(makeError('INTERNAL_ERROR')));
        switch (cmd.name) {
          case 'profile.validate':
            return Promise.resolve({ issues: p.validate?.(cmd) ?? [] });
          case 'profile.save': {
            const id: ProfileId = cmd.profile.id ?? sampleId('pf', (next += 1));
            const others = state.profiles.filter((profile) => profile.id !== id);
            const old = state.profiles.find((profile) => profile.id === id);
            state.profiles = [
              ...others,
              sampleProfileSummary({
                id,
                name: cmd.profile.name,
                isDefault: old?.isDefault ?? false,
                builtin: old?.builtin ?? false,
              }),
            ];
            return Promise.resolve({ profileId: id });
          }
          case 'profile.setDefault':
            state.profiles = state.profiles.map((profile) => ({
              ...profile,
              isDefault: profile.id === cmd.profileId,
            }));
            return Promise.resolve({});
          case 'settings.update':
            state.settings = { ...state.settings, ...settingsPatchSchema.parse(cmd.patch) };
            return Promise.resolve({ settings: state.settings });
          default:
            return Promise.resolve({});
        }
      },
    },
  };
  return { deps, state, commands, blobs };
}

function request(
  input: Omit<Partial<LauncherSetupRequestInput>, 'document'> & { document: unknown },
): LauncherSetupRequest {
  return launcherSetupRequestSchema.parse(input);
}

const FULL = {
  schemaVersion: 1,
  profiles: [
    { name: 'standard', defaults: { model: 'opus' } },
    {
      name: 'Work',
      color: 'blue',
      default: true,
      configDir: '/home/u/.claude-work',
      env: { HTTPS_PROXY: 'x' },
    },
  ],
  projects: { '/srv/app': { setup: 'pnpm install --frozen-lockfile', ports: true } },
  favorites: [
    { path: '/srv/app', name: 'App', profile: 'work', image: 'icons/app.png' },
    { path: '/srv/docs', symbol: 'book' },
  ],
  folderIcons: [{ path: '/srv/lib', text: 'L', image: 'icons/app.png' }],
  settings: {
    idleSleep: { minutes: 90 },
    promptSuggestions: true,
    remoteControl: { newSessions: 'on' },
    updates: { check: false },
    console: { defaultShell: 'bash' },
  },
  share: { port: 4714 },
} as const;

describe('runSetup (WP-146)', () => {
  it('first run: profiles, default, pictures, one settings.update, Share, the marker', async () => {
    const w = world({
      state: {
        settings: sampleSettings({
          favorites: [
            sampleFavorite({ path: '/srv/old' }),
            sampleFavorite({ path: '/srv/app', name: 'Old' }),
          ],
          projects: { '/srv/keep': sampleProjectSettings() },
          idleSleep: { enabled: false, minutes: 30 },
        }),
      },
    });
    const result = await runSetup(
      request({ document: FULL, images: { 'icons/app.png': png(64, 32) } }),
      w.deps,
    );

    expect(result.outcome).toBe('applied');
    expect(result.appliedAt).toBe(sampleTime(60));
    expect(result.issues).toEqual([]);
    // "Share" first (it can fail for reasons no check sees), then profiles and settings.
    expect(w.commands.map((cmd) => cmd.name)).toEqual([
      'profile.validate',
      'profile.validate',
      'multiHost.configure',
      'profile.save',
      'profile.save',
      'profile.setDefault',
      'settings.update',
    ]);
    // "standard" is the built-in "Standard" (case-insensitive) – overwritten, not doubled.
    const saves = w.commands.filter((cmd) => cmd.name === 'profile.save');
    expect(saves[0]).toMatchObject({
      profile: { id: 'standard', name: 'standard', executable: { kind: 'auto' } },
    });
    expect(saves[0]?.profile.defaults).toEqual({ model: 'opus', permissionMode: null, effort: null });
    expect(saves[1]?.profile.id).toBeUndefined();
    expect(saves[1]?.profile).toMatchObject({ configDir: '/home/u/.claude-work', env: { HTTPS_PROXY: 'x' } });
    const work = w.state.profiles.find((profile) => profile.name === 'Work');
    expect(work?.isDefault).toBe(true);

    // One picture for both entries, with its pixel size.
    expect(w.blobs).toEqual([{ name: 'app.png', size: { width: 64, height: 32 } }]);
    const settings = w.state.settings;
    expect(settings.favorites.map((f) => [f.path, f.name])).toEqual([
      ['/srv/old', 'Sample'],
      ['/srv/app', 'App'],
      ['/srv/docs', ''],
    ]);
    expect(settings.favorites[1]).toMatchObject({ profileId: work?.id, image: sampleBlobId(1) });
    expect(settings.favorites[2]).toMatchObject({
      profileId: null,
      image: null,
      symbol: 'book',
      color: 'blue',
    });
    expect(settings.folderIcons).toEqual([
      { path: '/srv/lib', name: '', symbol: 'folder', text: 'L', color: 'blue', image: sampleBlobId(1) },
    ]);
    expect(Object.keys(settings.projects)).toEqual(['/srv/keep', '/srv/app']);
    expect(settings.projects['/srv/app']).toEqual({
      setup: 'pnpm install --frozen-lockfile',
      teardown: '',
      shell: null,
      ports: true,
      worktreeDefault: false,
    });
    // Nested settings join the current values field by field.
    expect(settings.idleSleep).toEqual({ enabled: false, minutes: 90 });
    expect(settings.updates).toEqual({ check: false, registry: null });
    expect(settings.console.defaultShell).toBe('bash');
    expect(settings.remoteControl).toEqual({ newSessions: 'on' });
    expect(settings.promptSuggestions).toBe(true);
    expect(w.commands[2]).toEqual({ name: 'multiHost.configure', role: 'share', port: 4714 });

    expect(result.changes).toEqual([
      { area: 'profile', key: 'standard', action: 'update' },
      { area: 'profile', key: 'Work', action: 'create' },
      { area: 'profile', key: 'Work', action: 'set' },
      { area: 'project', key: '/srv/app', action: 'create' },
      { area: 'favorite', key: '/srv/app', action: 'update' },
      { area: 'favorite', key: '/srv/docs', action: 'create' },
      { area: 'folderIcon', key: '/srv/lib', action: 'create' },
      { area: 'setting', key: 'idleSleep', action: 'set' },
      { area: 'setting', key: 'promptSuggestions', action: 'set' },
      { area: 'setting', key: 'remoteControl', action: 'set' },
      { area: 'setting', key: 'updates', action: 'set' },
      { area: 'setting', key: 'console', action: 'set' },
      { area: 'share', key: 'on', action: 'set' },
    ]);
    const marker = setupMarkerFileSchema.parse(
      JSON.parse(readFileSync(setupMarkerPath(w.deps.home), 'utf8')),
    );
    expect(marker).toEqual({
      schemaVersion: 1,
      appliedAt: sampleTime(60),
      appVersion: '1.2.3',
      documentHash: setupDocumentHash(request({ document: FULL, images: { 'icons/app.png': png(64, 32) } })),
      forced: false,
    });
  });

  it('once per data folder: a second run changes nothing and tells whether the file is the same', async () => {
    const home = freshHome();
    const doc = { schemaVersion: 1, settings: { promptSuggestions: true } };
    expect((await runSetup(request({ document: doc }), world({ home }).deps)).outcome).toBe('applied');

    const again = world({ home });
    expect(await runSetup(request({ document: doc }), again.deps)).toEqual({
      outcome: 'already',
      appliedAt: sampleTime(60),
      sameDocument: true,
      changes: [],
      issues: [],
    });
    const changed = await runSetup(
      request({ document: { ...doc, settings: { promptSuggestions: false } }, check: true }),
      again.deps,
    );
    expect(changed).toMatchObject({ outcome: 'already', sameDocument: false });
    expect(again.commands).toEqual([]);
  });

  it('--force applies again: the lists of the file replace the existing ones (removals listed)', async () => {
    const home = freshHome();
    const first = world({ home });
    await runSetup(request({ document: { schemaVersion: 1 } }), first.deps);
    const w = world({
      home,
      state: {
        settings: sampleSettings({
          favorites: [sampleFavorite({ path: '/srv/old' }), sampleFavorite({ path: '/srv/app' })],
          folderIcons: [sampleFolderIcon({ path: '/srv/icon' })],
          projects: { '/srv/keep': sampleProjectSettings() },
          promptSuggestions: true,
        }),
      },
    });
    const doc = {
      schemaVersion: 1,
      favorites: [{ path: '/srv/app', name: 'App' }],
      projects: { '/srv/app': {} },
    };
    const result = await runSetup(request({ document: doc, force: true }), w.deps);
    expect(result.outcome).toBe('applied');
    expect(w.state.settings.favorites.map((f) => f.path)).toEqual(['/srv/app']);
    expect(Object.keys(w.state.settings.projects)).toEqual(['/srv/app']);
    // Lists the file does not name stay as they are, and so do settings it does not name.
    expect(w.state.settings.folderIcons.map((f) => f.path)).toEqual(['/srv/icon']);
    expect(w.state.settings.promptSuggestions).toBe(true);
    expect(result.changes).toEqual([
      { area: 'project', key: '/srv/app', action: 'create' },
      { area: 'project', key: '/srv/keep', action: 'remove' },
      { area: 'favorite', key: '/srv/app', action: 'update' },
      { area: 'favorite', key: '/srv/old', action: 'remove' },
    ]);
    const marker = setupMarkerFileSchema.parse(JSON.parse(readFileSync(setupMarkerPath(home), 'utf8')));
    expect(marker.forced).toBe(true);
  });

  it('--check reports without changing anything (only the profile check runs)', async () => {
    const w = world();
    const result = await runSetup(
      request({ document: FULL, images: { 'icons/app.png': png(16, 16) }, check: true }),
      w.deps,
    );
    expect(result.outcome).toBe('checked');
    expect(result.changes.length).toBeGreaterThan(5);
    expect(w.commands.every((cmd) => cmd.name === 'profile.validate')).toBe(true);
    expect(w.blobs).toEqual([]);
    expect(existsSync(setupMarkerPath(w.deps.home))).toBe(false);
  });

  it('one error refuses the whole file; warnings only hint', async () => {
    const w = world({
      state: {
        multiHost: { role: 'control', port: 4713, bindAddress: '0.0.0.0' },
        settings: sampleSettings({
          favorites: Array.from({ length: 30 }, (_, i) => sampleFavorite({ path: `/srv/f${String(i)}` })),
        }),
      },
      folders: { '/srv/missing': 'missing', '/srv/file': 'file', '/srv/plain/.git': 'missing' },
      validate: (cmd) =>
        cmd.profile.name === 'Bad'
          ? [
              {
                level: 'error',
                issue: makeError('PROFILE_INVALID', { field: 'executable', reason: 'not_found' }),
              },
              { level: 'warning', issue: makeError('PROFILE_BYPASS_ENABLED') },
            ]
          : [],
    });
    const doc = {
      schemaVersion: 1,
      profiles: [{ name: 'Bad', executable: '/opt/nothing/claude' }],
      projects: {
        'srv/relative': {},
        '/srv/trailing/': {},
        '/srv/plain': { shell: 'cmd' },
        '/srv/missing': {},
      },
      favorites: [
        { path: '/srv/new', profile: 'Nobody' },
        { path: '/srv/file', image: 'a.png' },
        { path: '/srv/x', image: 'missing.png' },
        { path: '/srv/y', image: 'big.png' },
        { path: '/srv/z', image: 'jpeg.png' },
      ],
      settings: { console: { defaultShell: 'powershell' } },
      share: {},
    };
    const images = {
      'a.png': png(FOLDER_IMAGE_EDGE_PX + 1, 10),
      'big.png': Buffer.alloc(FOLDER_IMAGE_MAX_BYTES + 1, 1).toString('base64'),
      'jpeg.png': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64'),
    };
    const result = await runSetup(request({ document: doc, images }), w.deps);

    expect(result.outcome).toBe('rejected');
    expect(w.commands.map((cmd) => cmd.name)).toEqual(['profile.validate']);
    expect(existsSync(setupMarkerPath(w.deps.home))).toBe(false);
    const found = result.issues.map((issue) => `${issue.level} ${issue.field} ${issue.reason}`);
    expect(found).toEqual(
      expect.arrayContaining([
        'error profiles[0].executable profile',
        'warning profiles[0] profile',
        'error favorites[0].profile unknown_profile',
        'warning favorites[1].path not_a_folder',
        'error favorites[1].image image_too_large',
        'error favorites[2].image image_missing',
        'error favorites[3].image image_file_too_big',
        'error favorites[4].image image_not_png',
        'error projects["srv/relative"] path',
        'error projects["/srv/trailing/"] not_normalized',
        'warning projects["/srv/plain"] not_a_repository',
        'error projects["/srv/plain"].shell shell_unavailable',
        'warning projects["/srv/missing"] missing_folder',
        'error settings.console.defaultShell shell_unavailable',
        'error favorites too_many',
        'error share.enabled role_conflict',
      ]),
    );
    expect(result.issues.find((issue) => issue.reason === 'path')?.issue).toEqual(
      makeError('PATH_REJECTED', { reason: 'not_absolute' }),
    );
  });

  it('a name several profiles of this computer share cannot be resolved', async () => {
    const twins = [
      sampleProfileSummary(),
      sampleProfileSummary({ id: sampleId('pf', 1), name: 'Twin', isDefault: false, builtin: false }),
      sampleProfileSummary({ id: sampleId('pf', 2), name: 'twin', isDefault: false, builtin: false }),
    ];
    const w = world({ state: { profiles: twins } });
    const result = await runSetup(
      request({
        document: {
          schemaVersion: 1,
          profiles: [{ name: 'TWIN' }],
          favorites: [{ path: '/srv/a', profile: 'Twin' }],
        },
      }),
      w.deps,
    );
    // The favorite names the file's profile (it comes first); that one already refuses the file.
    expect(result.issues.map((issue) => `${issue.field} ${issue.reason}`)).toEqual([
      'profiles[0].name ambiguous_profile',
    ]);
    const lone = await runSetup(
      request({ document: { schemaVersion: 1, favorites: [{ path: '/srv/a', profile: 'Twin' }] } }),
      world({ state: { profiles: twins } }).deps,
    );
    expect(lone.issues.map((issue) => `${issue.field} ${issue.reason}`)).toEqual([
      'favorites[0].profile ambiguous_profile',
    ]);
  });

  it('a favorite may name an existing profile of this computer', async () => {
    const other = sampleProfileSummary({
      id: sampleId('pf', 7),
      name: 'Review',
      isDefault: false,
      builtin: false,
    });
    const w = world({ state: { profiles: [sampleProfileSummary(), other] } });
    const result = await runSetup(
      request({ document: { schemaVersion: 1, favorites: [{ path: '/srv/a', profile: 'review' }] } }),
      w.deps,
    );
    expect(result.outcome).toBe('applied');
    expect(w.state.settings.favorites[0]?.profileId).toBe(sampleId('pf', 7));
  });

  it('a command that fails while applying throws; no marker, so a second run applies again', async () => {
    const w = world({ fail: 'settings.update' });
    await expect(
      runSetup(request({ document: { schemaVersion: 1, settings: { promptSuggestions: true } } }), w.deps),
    ).rejects.toBeInstanceOf(CommandError);
    expect(existsSync(setupMarkerPath(w.deps.home))).toBe(false);
  });

  it('"Share" runs first: refused there, nothing else changes', async () => {
    const w = world({ fail: 'multiHost.configure' });
    await expect(
      runSetup(request({ document: FULL, images: { 'icons/app.png': png(64, 32) } }), w.deps),
    ).rejects.toBeInstanceOf(CommandError);
    expect(w.commands.map((cmd) => cmd.name)).toEqual([
      'profile.validate',
      'profile.validate',
      'multiHost.configure',
    ]);
    expect(w.blobs).toEqual([]);
    expect(existsSync(setupMarkerPath(w.deps.home))).toBe(false);
  });

  it('"Share" off ends only a "Share" that is on – never the role "Control other computers"', async () => {
    const off = { schemaVersion: 1, share: { enabled: false } };
    for (const role of ['control', 'off'] as const) {
      const w = world({ state: { multiHost: { role, port: 4713, bindAddress: '0.0.0.0' } } });
      const result = await runSetup(request({ document: off }), w.deps);
      expect(result).toMatchObject({ outcome: 'applied', changes: [] });
      expect(w.commands).toEqual([]);
    }
    const sharing = world({ state: { multiHost: { role: 'share', port: 4713, bindAddress: '0.0.0.0' } } });
    const result = await runSetup(request({ document: off }), sharing.deps);
    expect(result.changes).toEqual([{ area: 'share', key: 'off', action: 'set' }]);
    expect(sharing.commands).toEqual([{ name: 'multiHost.configure', role: 'off' }]);
  });

  it('projects by the path rules: an existing spelling wins, the same repository twice is refused', async () => {
    const state = {
      settings: sampleSettings({ projects: { 'C:\\work\\shop': sampleProjectSettings() } }),
    };
    for (const force of [false, true]) {
      const w = world({ rules: WIN32_PATHS, state });
      const result = await runSetup(
        request({ document: { schemaVersion: 1, projects: { 'C:/Work/shop': { ports: true } } }, force }),
        w.deps,
      );
      expect(result.outcome).toBe('applied');
      expect(result.changes).toEqual([{ area: 'project', key: 'C:\\work\\shop', action: 'update' }]);
      expect(Object.keys(w.state.settings.projects)).toEqual(['C:\\work\\shop']);
      expect(w.state.settings.projects['C:\\work\\shop']?.ports).toBe(true);
    }
    const twice = await runSetup(
      request({ document: { schemaVersion: 1, projects: { 'D:\\repo': {}, 'd:/REPO': {} } } }),
      world({ rules: WIN32_PATHS }).deps,
    );
    expect(twice.outcome).toBe('rejected');
    expect(twice.issues).toContainEqual({
      level: 'error',
      field: 'projects["d:/REPO"]',
      reason: 'duplicate',
      issue: null,
    });
  });

  it('a long project path fits the answer (the answer must never fail after a run)', async () => {
    // Folders of 40 characters up to the longest path the settings take.
    const key = `/srv${'/'.padEnd(41, 'x').repeat(24)}`;
    expect(key.length).toBeLessThanOrEqual(LIMITS.pathChars);
    expect(key.length).toBeGreaterThan(950);
    const w = world({ folders: { [key]: 'missing' } });
    const result = await runSetup(
      request({ document: { schemaVersion: 1, projects: { [key]: {} } } }),
      w.deps,
    );
    expect(result.outcome).toBe('applied');
    expect(result.issues[0]).toMatchObject({ level: 'warning', reason: 'missing_folder' });
    expect(result.issues[0]?.field.length).toBeLessThanOrEqual(SETUP_ISSUE_FIELD_MAX);
    expect(launcherSetupResponseSchema.safeParse(result).success).toBe(true);
  });

  it('a damaged marker counts as not set up', async () => {
    const home = freshHome();
    const w = world({ home });
    await runSetup(request({ document: { schemaVersion: 1 } }), w.deps);
    writeFileSync(setupMarkerPath(home), '{ broken');
    const again = await runSetup(request({ document: { schemaVersion: 1 } }), world({ home }).deps);
    expect(again.outcome).toBe('applied');
  });

  it('setupDocumentHash covers the document and the bytes of its pictures', () => {
    const base = request({ document: { schemaVersion: 1 }, images: { 'a.png': png(1, 1) } });
    expect(setupDocumentHash(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(setupDocumentHash(base)).toBe(setupDocumentHash({ ...base }));
    expect(setupDocumentHash({ ...base, images: { 'a.png': png(2, 1) } })).not.toBe(setupDocumentHash(base));
    expect(setupDocumentHash({ ...base, document: { schemaVersion: 1, favorites: [] } })).not.toBe(
      setupDocumentHash(base),
    );
  });
});
