import type { Favorite, FolderIcon } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { distinctFavorites, FAVORITE_LETTERS_MAX, favoriteLetters, findFavorite } from './favorites';

/**
 * Changes of the favorites of one computer (WP-119, `settings.favorites`) – pure, the list itself is
 * never touched – and the letters the dialog suggests. WP-128: the same for the looks of folders that
 * are no favorites (`settings.folderIcons`), and a change that moves a folder from one list to the other.
 */

/** Letters for a name: the initials of its first two words, else its first two letters ("Shop" → "SH"). */
export function suggestedLetters(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const initials = words.slice(0, FAVORITE_LETTERS_MAX).map((word) => Array.from(word)[0] ?? '');
  return favoriteLetters(words.length > 1 ? initials.join('') : (words[0] ?? '')).toLocaleUpperCase();
}

/**
 * The list with `next` in the place of the favorite `previousPath` (editing), else in the place of the
 * one for its own folder, else at the end. Another entry for the same folder goes away.
 */
export function withFavorite<T extends { path: string }>(
  favorites: readonly T[],
  next: T,
  rules: PathRules,
  previousPath: string | null = null,
): T[] {
  const list = distinctFavorites(favorites, rules);
  const previous = previousPath === null ? null : findFavorite(list, previousPath, rules);
  const place = previous ?? findFavorite(list, next.path, rules);
  if (place === null) return [...list, next];
  const key = rules.key(next.path);
  return list.flatMap((favorite) => {
    if (favorite === place) return [next];
    return rules.key(favorite.path) === key ? [] : [favorite];
  });
}

/** The list without the favorite `path`; null = it was not there. */
export function withoutFavorite<T extends { path: string }>(
  favorites: readonly T[],
  path: string,
  rules: PathRules,
): T[] | null {
  const key = rules.key(path);
  const rest = favorites.filter((favorite) => rules.key(favorite.path) !== key);
  return rest.length === favorites.length ? null : rest;
}

/** The list with the favorite `path` one place earlier (-1) or later (1); null = it cannot move there. */
export function movedFavorite(
  favorites: readonly Favorite[],
  path: string,
  delta: -1 | 1,
  rules: PathRules,
): Favorite[] | null {
  const list = distinctFavorites(favorites, rules);
  const key = rules.key(path);
  const from = list.findIndex((favorite) => rules.key(favorite.path) === key);
  const moved = list[from];
  const to = from + delta;
  if (moved === undefined || to < 0 || to >= list.length) return null;
  list.splice(from, 1);
  list.splice(to, 0, moved);
  return list;
}

/** Both lists of a computer (WP-128). */
export interface FolderLists {
  favorites: readonly Favorite[];
  folderIcons: readonly FolderIcon[];
}

/** What a change sends: only the lists that changed (`settings.update` replaces each whole). */
export interface FolderListsPatch {
  favorites?: Favorite[];
  folderIcons?: FolderIcon[];
}

/** The look of a favorite as the look of a folder that is none (the profile is dropped). */
export function folderIconOf(favorite: Favorite): FolderIcon {
  const { profileId: _profileId, ...icon } = favorite;
  return icon;
}

/** `list` without the folders `paths` (null = none of them was there). */
function withoutPaths<T extends { path: string }>(
  list: readonly T[],
  paths: readonly string[],
  rules: PathRules,
): T[] | null {
  let rest: T[] | null = null;
  for (const path of paths) rest = withoutFavorite(rest ?? list, path, rules) ?? rest;
  return rest;
}

/**
 * WP-128: saves the look `next` of a folder – as a favorite (`pinned`) or only as its look – in the
 * place of the entry `previousPath` of the same list (else at the end), and takes the folder (its old
 * and its new path) out of the other list. A favorite that becomes a look loses its place in the bar;
 * a look that becomes a favorite goes to the end of the bar.
 */
export function withFolderLook(
  lists: FolderLists,
  next: Favorite,
  pinned: boolean,
  rules: PathRules,
  previousPath: string | null = null,
): FolderListsPatch {
  const paths = previousPath === null ? [next.path] : [previousPath, next.path];
  if (pinned) {
    const folderIcons = withoutPaths(lists.folderIcons, paths, rules);
    return {
      favorites: withFavorite(lists.favorites, next, rules, previousPath),
      ...(folderIcons === null ? {} : { folderIcons }),
    };
  }
  const favorites = withoutPaths(lists.favorites, paths, rules);
  return {
    folderIcons: withFavorite(lists.folderIcons, folderIconOf(next), rules, previousPath),
    ...(favorites === null ? {} : { favorites }),
  };
}

/** WP-128: the folder `path` out of both lists; null = it was in neither. */
export function withoutFolderLook(
  lists: FolderLists,
  path: string,
  rules: PathRules,
): FolderListsPatch | null {
  const favorites = withoutFavorite(lists.favorites, path, rules);
  const folderIcons = withoutFavorite(lists.folderIcons, path, rules);
  if (favorites === null && folderIcons === null) return null;
  return { ...(favorites === null ? {} : { favorites }), ...(folderIcons === null ? {} : { folderIcons }) };
}
