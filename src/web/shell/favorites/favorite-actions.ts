import { movedFavorite, withoutFavorite } from '@web/lib/favorite-list';
import { findFavorite } from '@web/lib/favorites';
import { errorPayloadOf } from '@web/state/connection';
import { changeFavorites } from '@web/state/favorite-changes';
import type { HostFavorite } from '@web/state/favorites';
import { showErrorNotice, showTextNotice } from '@web/state/notices';

/** Changes of the favorites from a menu (WP-119): a refusal of the server becomes a notice. */

function report(change: Promise<unknown>): void {
  change.catch((error: unknown) => {
    showErrorNotice(errorPayloadOf(error));
  });
}

/** One place earlier (-1) or later (1) – within the favorites of its computer. */
export function moveFavorite({ hostId, favorite }: HostFavorite, delta: -1 | 1): void {
  report(changeFavorites(hostId, (list, rules) => movedFavorite(list, favorite.path, delta, rules)));
}

/** Takes the favorite off the list; the notice offers to put it back in its place. */
export function removeFavorite(item: HostFavorite): void {
  const { hostId, favorite } = item;
  let place = 0;
  const removal = changeFavorites(hostId, (list, rules) => {
    const found = findFavorite(list, favorite.path, rules);
    place = found === null ? list.length : list.indexOf(found);
    return withoutFavorite(list, favorite.path, rules);
  });
  report(
    removal.then((settings) => {
      if (settings === null) return;
      showTextNotice(
        'favorites.notices.removed',
        { name: item.name },
        {
          id: 'favorite-removed',
          action: {
            label: 'favorites.notices.undo',
            run: () => {
              report(
                changeFavorites(hostId, (list, rules) =>
                  findFavorite(list, favorite.path, rules) === null
                    ? [...list.slice(0, place), favorite, ...list.slice(place)]
                    : null,
                ),
              );
            },
          },
        },
      );
    }),
  );
}
