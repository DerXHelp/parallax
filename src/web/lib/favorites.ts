import type { Favorite } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { pathTail } from './path-display';

/**
 * Favorite folders (WP-119, ADR-258) – pure helpers: which favorite a folder is, its name and its
 * letters. Folders are compared by the path rules of their computer; a favorite is the folder itself,
 * never its subfolders. Changes of the list: `favorite-list.ts`, "start a session here": `quick-start.ts`
 * (both only in lazy chunks – this module is part of the start chunk).
 */

/** Letters of a favorite (shown instead of the symbol). */
export const FAVORITE_LETTERS_MAX = 2;

/** The letters as shown: at most two letters or digits, nothing else; '' = the symbol. */
export function favoriteLetters(text: string): string {
  return Array.from(text.normalize('NFC'))
    .filter((char) => /^[\p{L}\p{N}]$/u.test(char))
    .slice(0, FAVORITE_LETTERS_MAX)
    .join('');
}

/** What the UI calls the favorite: its short name, else the folder's name, else the path (a drive). */
export function favoriteName(favorite: Pick<Favorite, 'name' | 'path'>, rules: PathRules): string {
  const name = favorite.name.trim();
  if (name !== '') return name;
  return rules.baseName(favorite.path) || favorite.path;
}

/**
 * The names of a computer's favorites, told apart: folders of the same name without a short name show
 * their parent folder too (`a\api`, `b\api`), in doubt the whole path. A given name stays as it is.
 */
export function favoriteNames(
  favorites: readonly Pick<Favorite, 'name' | 'path'>[],
  rules: PathRules,
): string[] {
  let names = favorites.map((favorite) => favoriteName(favorite, rules));
  for (const longer of [(path: string) => pathTail(path, 2), (path: string) => path]) {
    const current = names;
    names = favorites.map((favorite, index) => {
      const name = current[index] ?? '';
      const same = current.filter((other) => other === name).length > 1;
      return same && favorite.name.trim() === '' ? longer(favorite.path) : name;
    });
  }
  return names;
}

/** The favorite that is `path` (the first one, should the list hold the folder twice). */
export function findFavorite<T extends { path: string }>(
  favorites: readonly T[],
  path: string,
  rules: PathRules,
): T | null {
  const key = rules.key(path);
  return favorites.find((favorite) => rules.key(favorite.path) === key) ?? null;
}

/** The list without a second spelling of the same folder (the first one wins; WP-128: also folder icons). */
export function distinctFavorites<T extends { path: string }>(
  favorites: readonly T[],
  rules: PathRules,
): T[] {
  const seen = new Set<string>();
  return favorites.filter((favorite) => {
    const key = rules.key(favorite.path);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
