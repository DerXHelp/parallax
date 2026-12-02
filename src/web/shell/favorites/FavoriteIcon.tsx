import { FolderIcon } from 'lucide-react';
import { DEFAULT_FAVORITE_SYMBOL, type Favorite } from '@shared/model';
import { cn } from '@web/lib/cn';
import { favoriteLetters } from '@web/lib/favorites';
import { FAVORITE_TEXT, FAVORITE_TINT } from './favorite-colors';
import { symbolKey, useFavoriteSymbols } from './symbol-loader';

export type FavoriteIconSize = 'sm' | 'tile' | 'corner';

const BOX: Readonly<Record<FavoriteIconSize, string>> = {
  sm: 'size-3.5 rounded-[3px] text-[0.5rem]',
  tile: 'size-7 rounded-md text-2xs',
  corner: 'bg-sidebar size-3 rounded-[3px] text-[0.4375rem]',
};

const SYMBOL: Readonly<Record<FavoriteIconSize, string>> = {
  sm: 'size-3.5',
  tile: 'size-4',
  corner: 'size-2.5',
};

export type FavoriteLook = Pick<Favorite, 'symbol' | 'text' | 'color'>;

/**
 * The mark of a favorite folder (WP-119): its letters, else its symbol, in its color. Decorative – the
 * name of the favorite is always next to it or in the accessible name of its button. `size`: `sm` in a
 * line of text (14 px), `tile` fills its button (28 px), `corner` sits on the corner of another icon
 * (12 px on the sidebar's own surface – what lies below does not shine through).
 */
export function FavoriteIcon({
  favorite,
  size = 'sm',
  className,
}: {
  favorite: FavoriteLook;
  size?: FavoriteIconSize;
  className?: string;
}) {
  const letters = favoriteLetters(favorite.text);
  const symbols = useFavoriteSymbols(letters === '' && favorite.symbol !== DEFAULT_FAVORITE_SYMBOL);
  const Icon = symbols[symbolKey(symbols, favorite.symbol)] ?? FolderIcon;
  return (
    <span
      aria-hidden
      data-slot="favorite-icon"
      data-color={favorite.color}
      data-symbol={letters === '' ? favorite.symbol : undefined}
      data-letters={letters === '' ? undefined : letters}
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-sans leading-none font-semibold select-none',
        FAVORITE_TEXT[favorite.color],
        BOX[size],
        (size === 'tile' || (size === 'sm' && letters !== '')) && FAVORITE_TINT[favorite.color],
        className,
      )}
    >
      {letters === '' ? (
        <Icon className={SYMBOL[size]} />
      ) : (
        // WP-126 §4: the letters' line is trimmed to cap height and baseline (a flex item is a block,
        // where `text-box` applies) – otherwise the font's ascent and descent decide where they sit,
        // and in the 14 px box they ended up above the middle.
        <span data-slot="favorite-letters" className="[text-box:trim-both_cap_alphabetic]">
          {letters}
        </span>
      )}
    </span>
  );
}
