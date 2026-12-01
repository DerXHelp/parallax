/** WP-119 (ADR-258): the pure helpers of favorite folders. */
import { describe, expect, it } from 'vitest';
import { STANDARD_PROFILE_ID } from '@shared/common';
import { DEFAULT_REMOTE_CONTROL_SUMMARY, type ProfileDefaults, type SessionSummary } from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import {
  sampleFavorite,
  sampleId,
  sampleStatusFacts,
  sampleSummary,
  sampleWorktreeRef,
} from '@shared/samples';
import { movedFavorite, suggestedLetters, withFavorite, withoutFavorite } from './favorite-list';
import { distinctFavorites, favoriteLetters, favoriteName, favoriteNames, findFavorite } from './favorites';
import { isUnusedSession, quickStart, type QuickStartInput } from './quick-start';

const SHOP = sampleFavorite({ path: 'D:\\work\\shop', name: 'Shop' });
const API = sampleFavorite({ path: 'D:\\work\\api', name: 'API' });
const APP = sampleFavorite({ path: 'D:\\work\\app', name: 'App' });
const LIST = [SHOP, API, APP];
const WORK = sampleId('pf', 2);

describe('letters and names', () => {
  it.each([
    ['', ''],
    ['VA', 'VA'],
    ['V', 'V'],
    ['VAX', 'VA'],
    [' ö-2 ', 'ö2'],
    // A combining accent belongs to its letter; emoji and signs are no letters.
    ['e\u0301x', '\u00e9x'],
    ['🚀!', ''],
  ])('favoriteLetters(%j) = %j', (text, letters) => {
    expect(favoriteLetters(text)).toBe(letters);
  });

  it.each([
    ['Vereins-App', 'VA'],
    ['my big project', 'MB'],
    ['shop', 'SH'],
    ['x', 'X'],
    ['---', ''],
  ])('suggestedLetters(%j) = %j', (name, letters) => {
    expect(suggestedLetters(name)).toBe(letters);
  });

  it('shows the short name, else the folder, else the path (a drive)', () => {
    expect(favoriteName(SHOP, WIN32_PATHS)).toBe('Shop');
    expect(favoriteName({ name: '  ', path: 'D:\\work\\shop' }, WIN32_PATHS)).toBe('shop');
    expect(favoriteName({ name: '', path: '/home/user/shop' }, POSIX_PATHS)).toBe('shop');
    expect(favoriteName({ name: '', path: 'D:\\' }, WIN32_PATHS)).toMatch(/^D:/);
  });
});

describe('favoriteNames', () => {
  const names = (...favorites: { name?: string; path: string }[]) =>
    favoriteNames(
      favorites.map(({ name = '', path }) => ({ name, path })),
      WIN32_PATHS,
    );

  it('tells folders of the same name apart, as far as they have no name of their own', () => {
    expect(
      names({ path: 'D:\\work\\a\\api' }, { path: 'D:\\work\\b\\api' }, { path: 'D:\\work\\web' }),
    ).toEqual(['a\\api', 'b\\api', 'web']);
    expect(names({ path: 'D:\\work\\a\\api', name: 'Shop' }, { path: 'D:\\work\\b\\api' })).toEqual([
      'Shop',
      'api',
    ]);
    expect(names({ path: 'D:\\work\\a\\api', name: 'api' }, { path: 'D:\\work\\b\\api' })).toEqual([
      'api',
      'b\\api',
    ]);
    // Given names are the user's business.
    expect(names({ path: 'D:\\a', name: 'X' }, { path: 'D:\\b', name: 'X' })).toEqual(['X', 'X']);
  });

  it('shows the whole path when the parent folders have the same name too', () => {
    expect(names({ path: 'D:\\one\\src\\api' }, { path: 'D:\\two\\src\\api' })).toEqual([
      'D:\\one\\src\\api',
      'D:\\two\\src\\api',
    ]);
  });
});

describe('the list', () => {
  it('finds a folder by the path rules of its computer, never a subfolder', () => {
    expect(findFavorite(LIST, 'd:/WORK/Shop/', WIN32_PATHS)).toBe(SHOP);
    expect(findFavorite(LIST, 'D:\\work\\shop\\src', WIN32_PATHS)).toBeNull();
    const posix = [sampleFavorite({ path: '/home/user/shop' })];
    expect(findFavorite(posix, '/home/user/shop/', POSIX_PATHS)).toBe(posix[0]);
    expect(findFavorite(posix, '/home/user/Shop', POSIX_PATHS)).toBeNull();
  });

  it('keeps the first of two spellings of a folder', () => {
    const twice = sampleFavorite({ path: 'd:\\work\\SHOP', name: 'Again' });
    expect(distinctFavorites([SHOP, API, twice], WIN32_PATHS)).toEqual([SHOP, API]);
  });

  it('adds at the end, replaces a known folder in its place', () => {
    const next = sampleFavorite({ path: 'D:\\work\\new' });
    expect(withFavorite(LIST, next, WIN32_PATHS)).toEqual([...LIST, next]);
    const renamed = { ...API, path: 'd:\\work\\API', name: 'Backend' };
    expect(withFavorite(LIST, renamed, WIN32_PATHS)).toEqual([SHOP, renamed, APP]);
  });

  it('editing keeps the place, also with another folder – and drops the other entry for that folder', () => {
    const moved = { ...SHOP, path: 'D:\\work\\shop2' };
    expect(withFavorite(LIST, moved, WIN32_PATHS, SHOP.path)).toEqual([moved, API, APP]);
    const taken = { ...SHOP, path: APP.path };
    expect(withFavorite(LIST, taken, WIN32_PATHS, SHOP.path)).toEqual([taken, API]);
    // Removed in another window meanwhile: saved as a new one.
    expect(withFavorite([API], moved, WIN32_PATHS, SHOP.path)).toEqual([API, moved]);
  });

  it('removes and moves; nothing to do = null', () => {
    expect(withoutFavorite(LIST, 'd:\\work\\api', WIN32_PATHS)).toEqual([SHOP, APP]);
    expect(withoutFavorite(LIST, 'D:\\work\\other', WIN32_PATHS)).toBeNull();
    expect(movedFavorite(LIST, API.path, -1, WIN32_PATHS)).toEqual([API, SHOP, APP]);
    expect(movedFavorite(LIST, API.path, 1, WIN32_PATHS)).toEqual([SHOP, APP, API]);
    expect(movedFavorite(LIST, SHOP.path, -1, WIN32_PATHS)).toBeNull();
    expect(movedFavorite(LIST, APP.path, 1, WIN32_PATHS)).toBeNull();
    expect(movedFavorite(LIST, 'D:\\work\\other', 1, WIN32_PATHS)).toBeNull();
    expect(LIST).toEqual([SHOP, API, APP]);
  });
});

const DEFAULTS: ProfileDefaults = { model: 'opus', permissionMode: 'plan', effort: 'high' };

/** A session nobody has used yet, as the profile makes it. */
function unused(p: Partial<SessionSummary> = {}): SessionSummary {
  return sampleSummary({
    cwd: SHOP.path,
    title: '',
    titleSource: 'none',
    sessionId: null,
    status: sampleStatusFacts({ runState: 'sleeping', lastTurn: null, queuedPrompts: 0 }),
    permissionMode: DEFAULTS.permissionMode,
    modelSetting: DEFAULTS.model,
    effort: DEFAULTS.effort,
    fastMode: null,
    remoteControl: { ...DEFAULT_REMOTE_CONTROL_SUMMARY },
    ...p,
  });
}

describe('isUnusedSession', () => {
  it('is a session that never started and holds nothing', () => {
    expect(isUnusedSession(unused())).toBe(true);
  });

  it.each<[string, Partial<SessionSummary>]>([
    ['archived', { archived: true }],
    ['a conversation', { sessionId: '8a1f0c52-0000-4000-8000-000000000001' }],
    ['its own title', { title: 'Mine', titleSource: 'custom' }],
    ['a draft', { hasDraft: true }],
    ['a worktree', { worktree: sampleWorktreeRef() }],
    ['starting', { status: sampleStatusFacts({ runState: 'starting' }) }],
    ['a waiting message', { status: sampleStatusFacts({ runState: 'sleeping', queuedPrompts: 1 }) }],
  ])('is not: %s', (_name, patch) => {
    expect(isUnusedSession(unused(patch))).toBe(false);
  });
});

describe('quickStart', () => {
  const KEY = 'local:en_00000000000000000000000000000001';
  const input = (p: Partial<QuickStartInput> = {}): QuickStartInput => ({
    favorite: SHOP,
    rules: WIN32_PATHS,
    profile: { id: STANDARD_PROFILE_ID, usable: true, defaults: DEFAULTS },
    remoteControl: false,
    ownWorktree: false,
    sessions: [],
    ...p,
  });

  it('creates a session with the profile', () => {
    expect(quickStart(input())).toEqual({ kind: 'create', profileId: STANDARD_PROFILE_ID });
    // Used sessions of the folder never count.
    expect(
      quickStart(input({ sessions: [{ sessionKey: KEY, summary: sampleSummary({ cwd: SHOP.path }) }] })),
    ).toEqual({ kind: 'create', profileId: STANDARD_PROFILE_ID });
  });

  it('shows the newest unused session of the folder with that profile again', () => {
    const at = (minute: number) => `2026-11-12T10:0${String(minute)}:00.000Z`;
    const sessions = [
      { sessionKey: `${KEY}a`, summary: unused({ createdAt: at(1) }) },
      { sessionKey: `${KEY}b`, summary: unused({ createdAt: at(3), cwd: 'd:\\WORK\\shop\\' }) },
      { sessionKey: `${KEY}c`, summary: unused({ createdAt: at(2) }) },
      { sessionKey: `${KEY}d`, summary: unused({ createdAt: at(9), profileId: WORK }) },
      { sessionKey: `${KEY}e`, summary: unused({ createdAt: at(9), cwd: 'D:\\work\\shop\\src' }) },
    ];
    expect(quickStart(input({ sessions }))).toEqual({ kind: 'reuse', sessionKey: `${KEY}b` });
    expect(quickStart(input({ sessions, profile: { id: WORK, usable: true, defaults: DEFAULTS } }))).toEqual({
      kind: 'reuse',
      sessionKey: `${KEY}d`,
    });
  });

  it('asks when the profile cannot run a session or none is known', () => {
    expect(quickStart(input({ profile: { id: WORK, usable: false, defaults: DEFAULTS } }))).toEqual({
      kind: 'dialog',
      reason: 'profile',
    });
    expect(quickStart(input({ profile: null }))).toEqual({ kind: 'dialog', reason: 'profile' });
  });

  it('asks when the project starts in a worktree', () => {
    const sessions = [{ sessionKey: KEY, summary: unused() }];
    expect(quickStart(input({ ownWorktree: true, sessions }))).toEqual({
      kind: 'dialog',
      reason: 'worktree',
    });
    expect(quickStart(input({ sessions }))).toEqual({ kind: 'reuse', sessionKey: KEY });
  });

  it.each<[string, Partial<SessionSummary>]>([
    ['another permission mode', { permissionMode: 'bypassPermissions' }],
    ['no permission mode of its own', { permissionMode: null }],
    ['another model', { modelSetting: 'haiku' }],
    ['another effort', { effort: null }],
    ['fast mode', { fastMode: true }],
    ['Remote Control', { remoteControl: { ...DEFAULT_REMOTE_CONTROL_SUMMARY, wanted: true } }],
  ])('an unused session that is not like a new one is not shown again: %s', (_name, patch) => {
    expect(quickStart(input({ sessions: [{ sessionKey: KEY, summary: unused(patch) }] })).kind).toBe(
      'create',
    );
  });

  it('Remote Control of new sessions: the unused one that has it counts', () => {
    const wanted = unused({ remoteControl: { ...DEFAULT_REMOTE_CONTROL_SUMMARY, wanted: true } });
    const sessions = [{ sessionKey: KEY, summary: wanted }];
    expect(quickStart(input({ remoteControl: true, sessions })).kind).toBe('reuse');
    expect(
      quickStart(input({ remoteControl: true, sessions: [{ sessionKey: KEY, summary: unused() }] })).kind,
    ).toBe('create');
  });

  it('compares folders exactly on Linux', () => {
    const favorite = sampleFavorite({ path: '/home/user/shop' });
    const posix = (cwd: string) =>
      quickStart(
        input({
          favorite,
          rules: POSIX_PATHS,
          sessions: [{ sessionKey: KEY, summary: unused({ cwd }) }],
        }),
      ).kind;
    expect(posix('/home/user/shop/')).toBe('reuse');
    expect(posix('/home/user/Shop')).toBe('create');
  });
});
