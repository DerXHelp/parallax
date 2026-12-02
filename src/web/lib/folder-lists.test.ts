/** WP-128 (ADR-269): a folder's look as a favorite or only as a look – both lists of a computer. */
import { describe, expect, it } from 'vitest';
import { WIN32_PATHS } from '@shared/paths';
import { sampleBlobId, sampleFavorite, sampleFolderIcon } from '@shared/samples';
import { folderIconOf, withFolderLook, withoutFolderLook, type FolderLists } from './favorite-list';

const SHOP = sampleFavorite({ path: 'D:\\work\\shop', name: 'Shop' });
const API = sampleFavorite({ path: 'D:\\work\\api', name: 'API', profileId: null });
const TOOLS = sampleFolderIcon({ path: 'D:\\work\\tools', name: 'Tools' });
const DOCS = sampleFolderIcon({ path: 'D:\\work\\docs', name: 'Docs', image: sampleBlobId(9) });
const LISTS: FolderLists = { favorites: [SHOP, API], folderIcons: [TOOLS, DOCS] };

describe('withFolderLook', () => {
  it('a new favorite goes to the end of the bar; the looks stay untouched', () => {
    const next = sampleFavorite({ path: 'D:\\work\\new' });
    expect(withFolderLook(LISTS, next, true, WIN32_PATHS)).toEqual({ favorites: [SHOP, API, next] });
  });

  it('a new look goes to the looks, without a profile; the favorites stay untouched', () => {
    const next = sampleFavorite({ path: 'D:\\work\\new', image: sampleBlobId(2) });
    expect(withFolderLook(LISTS, next, false, WIN32_PATHS)).toEqual({
      folderIcons: [TOOLS, DOCS, folderIconOf(next)],
    });
    expect(folderIconOf(next)).not.toHaveProperty('profileId');
  });

  it('a look that becomes a favorite leaves the looks (another spelling too)', () => {
    const next = sampleFavorite({ path: 'd:\\WORK\\tools', name: 'Tools', symbol: 'wrench' });
    expect(withFolderLook(LISTS, next, true, WIN32_PATHS, TOOLS.path)).toEqual({
      favorites: [SHOP, API, next],
      folderIcons: [DOCS],
    });
  });

  it('a favorite that becomes a look leaves the bar and keeps its look', () => {
    const next = { ...SHOP, color: 'red' as const };
    expect(withFolderLook(LISTS, next, false, WIN32_PATHS, SHOP.path)).toEqual({
      favorites: [API],
      folderIcons: [TOOLS, DOCS, folderIconOf(next)],
    });
  });

  it('editing keeps the place; a changed folder takes the old one out of both lists', () => {
    const edited = sampleFolderIcon({ path: 'D:\\work\\docs2', name: 'Docs' });
    const next = { ...edited, profileId: null };
    expect(withFolderLook(LISTS, next, false, WIN32_PATHS, DOCS.path)).toEqual({
      folderIcons: [TOOLS, edited],
    });
    const favorite = { ...SHOP, path: 'D:\\work\\tools' };
    expect(withFolderLook(LISTS, favorite, true, WIN32_PATHS, SHOP.path)).toEqual({
      favorites: [favorite, API],
      folderIcons: [DOCS],
    });
  });
});

describe('withoutFolderLook', () => {
  it('takes the folder out of whichever list holds it', () => {
    expect(withoutFolderLook(LISTS, 'd:\\work\\SHOP', WIN32_PATHS)).toEqual({ favorites: [API] });
    expect(withoutFolderLook(LISTS, DOCS.path, WIN32_PATHS)).toEqual({ folderIcons: [TOOLS] });
    expect(withoutFolderLook(LISTS, 'D:\\elsewhere', WIN32_PATHS)).toBeNull();
  });

  it('a folder in both lists (another window) leaves both', () => {
    const both: FolderLists = { favorites: [SHOP], folderIcons: [sampleFolderIcon({ path: SHOP.path })] };
    expect(withoutFolderLook(both, SHOP.path, WIN32_PATHS)).toEqual({ favorites: [], folderIcons: [] });
  });
});
