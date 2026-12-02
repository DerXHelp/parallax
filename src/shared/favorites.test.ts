/** WP-119 (ADR-258): favorite folders in the settings. */
import { describe, expect, it } from 'vitest';
import { LIMITS } from './common';
import {
  DEFAULT_FAVORITE_SYMBOL,
  favoriteSchema,
  folderIconSchema,
  hostStateSchema,
  settingsFileSchema,
  settingsPatchSchema,
  settingsSchema,
} from './model';
import { isRemoteAllowedCommand } from './protocol';
import { sampleBlobId, sampleFavorite, sampleFolderIcon, sampleHostState, sampleSettings } from './samples';

const PATH = 'D:\\work\\sample';

describe('favorites (ADR-258)', () => {
  it('settings of an older build load without favorites', () => {
    const { favorites: _f, ...older } = sampleSettings();
    expect(settingsSchema.parse(older).favorites).toEqual([]);
    expect(settingsFileSchema.parse({ schemaVersion: 1, settings: {} }).settings.favorites).toEqual([]);
  });

  it('only the path is needed; everything else has a default', () => {
    expect(favoriteSchema.parse({ path: PATH })).toEqual({
      path: PATH,
      name: '',
      symbol: DEFAULT_FAVORITE_SYMBOL,
      text: '',
      color: 'blue',
      profileId: null,
      image: null,
    });
  });

  it('keeps a symbol this build does not know (a newer build wrote it)', () => {
    const settings = settingsSchema.parse({ favorites: [{ path: PATH, symbol: 'flux-capacitor-2' }] });
    expect(settings.favorites[0]?.symbol).toBe('flux-capacitor-2');
  });

  it.each(['', 'Rocket', 'a b', '-a', 'a-', '../x', 'x'.repeat(41)])('refuses the symbol %j', (symbol) => {
    expect(favoriteSchema.safeParse({ path: PATH, symbol }).success).toBe(false);
  });

  it('a patch replaces the whole list in its order and never injects an empty one', () => {
    const first = sampleFavorite();
    const second = sampleFavorite({ path: 'D:\\work\\other', name: '' });
    expect(settingsPatchSchema.parse({ favorites: [second, first] })).toEqual({ favorites: [second, first] });
    expect(settingsPatchSchema.parse({ theme: 'dark' })).toEqual({ theme: 'dark' });
  });

  it('is capped', () => {
    const many = Array.from({ length: LIMITS.favoritesMax + 1 }, (_, i) =>
      sampleFavorite({ path: `D:\\work\\p${String(i)}` }),
    );
    expect(settingsPatchSchema.safeParse({ favorites: many }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ favorites: many.slice(1) }).success).toBe(true);
    const name = 'x'.repeat(LIMITS.favoriteNameChars + 1);
    expect(favoriteSchema.safeParse({ path: PATH, name }).success).toBe(false);
  });

  it('a host that does not name the feature has none', () => {
    const host = sampleHostState();
    const { favorites: _f, ...features } = host.features;
    expect(hostStateSchema.parse({ ...host, features }).features.favorites).toBe(false);
  });

  it('over remote access: starting is allowed, changing the list needs "manage"', () => {
    expect(isRemoteAllowedCommand('session.create', 'control')).toBe(true);
    expect(isRemoteAllowedCommand('settings.update', 'control')).toBe(false);
    expect(isRemoteAllowedCommand('settings.update', 'manage')).toBe(true);
  });
});

/** WP-128 (ADR-269): pictures of their own and looks of folders that are no favorites. */
describe('folder icons (ADR-269)', () => {
  it('settings of an older build load without folder icons; favorites of an older build without a picture', () => {
    const { folderIcons: _i, ...older } = sampleSettings();
    expect(settingsSchema.parse(older).folderIcons).toEqual([]);
    const settings = settingsSchema.parse({ favorites: [{ path: PATH }] });
    expect(settings.favorites[0]?.image).toBeNull();
  });

  it('a picture is a blob id – nothing else', () => {
    expect(favoriteSchema.parse({ path: PATH, image: sampleBlobId(7) }).image).toBe(sampleBlobId(7));
    for (const image of [
      '',
      'x'.repeat(64),
      sampleBlobId(0xabc).toUpperCase(),
      '../blob',
      'data:image/png;base64,AA',
    ]) {
      expect(favoriteSchema.safeParse({ path: PATH, image }).success).toBe(false);
    }
  });

  it('a folder icon has the look of a favorite, but no profile', () => {
    expect(folderIconSchema.parse({ path: PATH })).toEqual({
      path: PATH,
      name: '',
      symbol: DEFAULT_FAVORITE_SYMBOL,
      text: '',
      color: 'blue',
      image: null,
    });
    // An unknown key (a profile) is dropped, not refused: the list stays valid.
    expect(folderIconSchema.parse({ ...sampleFolderIcon(), profileId: null })).toEqual(sampleFolderIcon());
  });

  it('a patch replaces the list and never injects one; capped', () => {
    const icon = sampleFolderIcon();
    expect(settingsPatchSchema.parse({ folderIcons: [icon] })).toEqual({ folderIcons: [icon] });
    expect(settingsPatchSchema.parse({ favorites: [] })).toEqual({ favorites: [] });
    const many = Array.from({ length: LIMITS.folderIconsMax + 1 }, (_, i) =>
      sampleFolderIcon({ path: `D:\\work\\p${String(i)}` }),
    );
    expect(settingsPatchSchema.safeParse({ folderIcons: many }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ folderIcons: many.slice(1) }).success).toBe(true);
  });

  it('a host that does not name the feature has none', () => {
    const host = sampleHostState();
    const { folderIcons: _f, ...features } = host.features;
    expect(hostStateSchema.parse({ ...host, features }).features.folderIcons).toBe(false);
  });
});
