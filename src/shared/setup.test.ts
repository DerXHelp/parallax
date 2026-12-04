import { describe, expect, it } from 'vitest';
import { launcherRemoteRequestSchema, launcherSetupRequestSchema, launcherSetupResponseSchema } from './http';
import { FOLDER_IMAGE_MAX_BYTES } from './model';
import {
  SETUP_IMAGE_BASE64_MAX_CHARS,
  setupDocumentSchema,
  setupMarkerFileSchema,
  setupProfileKey,
} from './setup';

describe('setup file (WP-146)', () => {
  it('fills the defaults of a short file', () => {
    const doc = setupDocumentSchema.parse({
      schemaVersion: 1,
      profiles: [{ name: ' Work ' }],
      favorites: [{ path: '/srv/app' }],
      projects: { '/srv/app': {} },
    });
    expect(doc.profiles?.[0]).toEqual({
      name: 'Work',
      color: 'slate',
      default: false,
      executable: null,
      configDir: null,
      env: {},
      contextWindow: null,
      args: [],
      passRawArgs: false,
      defaults: { model: null, permissionMode: null, effort: null },
    });
    expect(doc.favorites?.[0]).toEqual({
      path: '/srv/app',
      name: '',
      symbol: 'folder',
      text: '',
      color: 'blue',
      image: null,
      profile: null,
    });
    expect(doc.projects?.['/srv/app']).toEqual({
      setup: '',
      teardown: '',
      shell: null,
      ports: false,
      worktreeDefault: false,
    });
    expect(doc.settings).toBeUndefined();
    expect(doc.share).toBeUndefined();
  });

  it('is strict everywhere: a misspelt key is an error with its place', () => {
    const cases: [unknown, (string | number)[]][] = [
      [{ schemaVersion: 1, favourites: [] }, []],
      [{ schemaVersion: 1, profiles: [{ name: 'A', colour: 'red' }] }, ['profiles', 0]],
      [
        { schemaVersion: 1, profiles: [{ name: 'A', defaults: { modell: 'x' } }] },
        ['profiles', 0, 'defaults'],
      ],
      [{ schemaVersion: 1, projects: { '/a': { setUp: 'x' } } }, ['projects', '/a']],
      [{ schemaVersion: 1, favorites: [{ path: '/a', icon: 'x' }] }, ['favorites', 0]],
      [{ schemaVersion: 1, folderIcons: [{ path: '/a', profile: 'x' }] }, ['folderIcons', 0]],
      [{ schemaVersion: 1, settings: { language: 'de' } }, ['settings']],
      [
        { schemaVersion: 1, settings: { console: { defaultShell: 'bash', gitDir: 'C:\\Git' } } },
        ['settings', 'console'],
      ],
      [{ schemaVersion: 1, share: { role: 'share' } }, ['share']],
    ];
    for (const [input, at] of cases) {
      const result = setupDocumentSchema.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(at);
      expect(result.error?.issues[0]?.code).toBe('unrecognized_keys');
    }
  });

  it('needs schema version 1 and refuses duplicates and a second default', () => {
    expect(setupDocumentSchema.safeParse({}).success).toBe(false);
    expect(setupDocumentSchema.safeParse({ schemaVersion: 2 }).success).toBe(false);
    const result = setupDocumentSchema.safeParse({
      schemaVersion: 1,
      profiles: [
        { name: 'Work', default: true },
        { name: 'work', default: true },
      ],
      favorites: [{ path: '/a' }, { path: '/a' }],
      folderIcons: [{ path: '/b' }, { path: '/b' }],
    });
    expect(result.error?.issues.map((issue) => [issue.path.join('.'), issue.message])).toEqual([
      ['profiles.1.name', 'duplicate profile name'],
      ['profiles.1.default', 'more than one default'],
      ['favorites.1.path', 'duplicate path'],
      ['folderIcons.1.path', 'duplicate path'],
    ]);
  });

  it('checks values like the settings do', () => {
    const bad = [
      { settings: { idleSleep: { minutes: 1 } } },
      { settings: { updates: { registry: 'http://mirror.example/npm' } } },
      { settings: { remoteControl: { newSessions: 'maybe' } } },
      { settings: { console: { defaultShell: 'tcsh' } } },
      { share: { port: 80 } },
      { share: { bindAddress: '::1' } },
      { favorites: [{ path: '/a', text: 'TOOLONGTEXT' }] },
      { favorites: [{ path: '/a', color: 'orange' }] },
      { profiles: [{ name: 'A', defaults: { permissionMode: 'yolo' } }] },
      { profiles: [{ name: 'A', contextWindow: 5 }] },
    ];
    for (const part of bad)
      expect(setupDocumentSchema.safeParse({ schemaVersion: 1, ...part }).success).toBe(false);
    const good = setupDocumentSchema.parse({
      schemaVersion: 1,
      settings: {
        idleSleep: { enabled: false },
        updates: { check: false, registry: 'https://mirror.example/npm' },
        remoteControl: { newSessions: 'off' },
        console: { defaultShell: 'zsh' },
      },
      share: { enabled: false, port: 4800, bindAddress: '192.168.1.20' },
    });
    expect(good.settings?.idleSleep).toEqual({ enabled: false });
    expect(good.share).toEqual({ enabled: false, port: 4800, bindAddress: '192.168.1.20' });
    expect(setupDocumentSchema.parse({ schemaVersion: 1, share: {} }).share).toEqual({ enabled: true });
  });

  it('compares profile names without case and outer spaces', () => {
    expect(setupProfileKey('  Work ')).toBe(setupProfileKey('WORK'));
  });

  it('the marker file', () => {
    const marker = {
      schemaVersion: 1,
      appliedAt: '2026-12-05T10:00:00.000Z',
      appVersion: '1.2.3',
      documentHash: 'a'.repeat(64),
      forced: false,
    };
    expect(setupMarkerFileSchema.parse(marker)).toEqual(marker);
    expect(setupMarkerFileSchema.safeParse({ ...marker, documentHash: 'xyz' }).success).toBe(false);
  });
});

describe('launcher contracts (WP-146)', () => {
  it('setup request: defaults, pictures as base64 within the limit', () => {
    const parsed = launcherSetupRequestSchema.parse({ document: { schemaVersion: 1 } });
    expect(parsed).toEqual({ document: { schemaVersion: 1 }, images: {}, force: false, check: false });
    expect(SETUP_IMAGE_BASE64_MAX_CHARS).toBeGreaterThanOrEqual((FOLDER_IMAGE_MAX_BYTES * 4) / 3);
    const ok = { document: { schemaVersion: 1 }, images: { 'a.png': 'cG5n' } };
    expect(launcherSetupRequestSchema.safeParse(ok).success).toBe(true);
    expect(launcherSetupRequestSchema.safeParse({ ...ok, images: { 'a.png': 'not base64!' } }).success).toBe(
      false,
    );
    const huge = 'A'.repeat(SETUP_IMAGE_BASE64_MAX_CHARS + 4);
    expect(launcherSetupRequestSchema.safeParse({ ...ok, images: { 'a.png': huge } }).success).toBe(false);
  });

  it('setup response', () => {
    const response = {
      outcome: 'applied',
      appliedAt: '2026-12-05T10:00:00.000Z',
      sameDocument: null,
      changes: [{ area: 'favorite', key: '/srv/app', action: 'create' }],
      issues: [{ level: 'warning', field: 'favorites[0].path', reason: 'missing_folder', issue: null }],
    };
    expect(launcherSetupResponseSchema.parse(response)).toEqual(response);
    expect(launcherSetupResponseSchema.safeParse({ ...response, outcome: 'done' }).success).toBe(false);
  });

  it('remote enable takes the port and address of "Share"', () => {
    expect(
      launcherRemoteRequestSchema.parse({ action: 'enable', port: 4714, bindAddress: '10.0.0.5' }),
    ).toEqual({
      action: 'enable',
      port: 4714,
      bindAddress: '10.0.0.5',
    });
    expect(launcherRemoteRequestSchema.parse({ action: 'enable' })).toEqual({ action: 'enable' });
    expect(launcherRemoteRequestSchema.safeParse({ action: 'enable', port: 80 }).success).toBe(false);
  });
});
