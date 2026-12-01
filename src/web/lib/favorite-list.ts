import type { Favorite } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { distinctFavorites, FAVORITE_LETTERS_MAX, favoriteLetters, findFavorite } from './favorites';

/**
 * Changes of the favorites of one computer (WP-119, `settings.favorites`) – pure, the list itself is
 * never touched – and the letters the dialog suggests.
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
export function withFavorite(
  favorites: readonly Favorite[],
  next: Favorite,
  rules: PathRules,
  previousPath: string | null = null,
): Favorite[] {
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
export function withoutFavorite(
  favorites: readonly Favorite[],
  path: string,
  rules: PathRules,
): Favorite[] | null {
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
