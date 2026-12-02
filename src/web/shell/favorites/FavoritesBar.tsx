import { lazy, Suspense } from 'react';
import { useStore } from 'zustand';
import { selectCanAddFavorites, useFavorites } from '@web/state/favorites';
import { clientStore } from '@web/state/store';
import { SlotBoundary } from '../SlotBoundary';
import { FavoriteIcon } from './FavoriteIcon';

const FavoritesToolbar = lazy(() =>
  import('./FavoritesToolbar').then((module) => ({ default: module.FavoritesToolbar })),
);

export interface FavoritesBarProps {
  /** `bar` = a row under the title of the sidebar, `rail` = a column in the collapsed sidebar. */
  variant: 'bar' | 'rail';
  /** A session was started or chosen (the sidebar as an overlay closes). */
  onChoose?: (sessionKey: string) => void;
}

/** Many favorites scroll: the sessions below keep their room. */
export const BAR_CLASS: Readonly<Record<FavoritesBarProps['variant'], string>> = {
  bar: 'mx-1.5 mb-1 flex max-h-28 shrink-0 flex-wrap gap-1 overflow-y-auto p-0.5',
  rail: 'flex max-h-[40%] w-full shrink-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto py-0.5',
};

/** The same tiles without function: nothing below moves when the bar arrives. */
function Placeholder({ variant }: Pick<FavoritesBarProps, 'variant'>) {
  const { list } = useFavorites();
  const canAdd = useStore(clientStore, selectCanAddFavorites);
  return (
    <div aria-hidden className={BAR_CLASS[variant]}>
      {list.map((item) => (
        <FavoriteIcon key={item.key} favorite={item.favorite} hostId={item.hostId} size="tile" />
      ))}
      {canAdd ? <span className="size-7 shrink-0" /> : null}
    </div>
  );
}

/**
 * The favorites of every computer as tiles (WP-119, ADR-258): a click starts a session there at once.
 * Nothing at all without favorites; with them the interactive part comes with a lazy chunk (start-chunk
 * budget) – should it fail to load, the tiles stay as a picture and one notice offers to reload.
 */
export function FavoritesBar(props: FavoritesBarProps) {
  const { list } = useFavorites();
  if (list.length === 0) return null;
  const placeholder = <Placeholder variant={props.variant} />;
  return (
    <SlotBoundary fallback={() => placeholder}>
      <Suspense fallback={placeholder}>
        <FavoritesToolbar {...props} />
      </Suspense>
    </SlotBoundary>
  );
}
