import type { LucideIcon } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_FAVORITE_SYMBOL } from '@shared/model';

/**
 * The symbols of favorites (WP-119) come with a lazy chunk (`favorite-symbols.ts`): loaded by the first
 * favorite that shows one, the plain folder stands in until then (and for a slug this version does not
 * know, or when the chunk cannot be loaded).
 */

export type Symbols = Readonly<Record<string, LucideIcon>>;

let symbols: Symbols | null = null;
let loading = false;
const listeners = new Set<() => void>();

export function loadFavoriteSymbols(): void {
  if (symbols !== null || loading) return;
  loading = true;
  import('./favorite-symbols').then(
    (module) => {
      symbols = module.FAVORITE_SYMBOLS;
      loading = false;
      for (const listener of [...listeners]) listener();
    },
    () => {
      // The next favorite that is shown tries again.
      loading = false;
    },
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSymbols(): Symbols | null {
  return symbols;
}

const NO_SYMBOLS: Symbols = Object.freeze({});

/** The symbols by slug (empty until their chunk is there); `needed` loads them. */
export function useFavoriteSymbols(needed: boolean): Symbols {
  const loaded = useSyncExternalStore(subscribe, getSymbols, getSymbols);
  useEffect(() => {
    if (needed) loadFavoriteSymbols();
  }, [needed]);
  return loaded ?? NO_SYMBOLS;
}

/** The slug as a key of `symbols`: one it does not have (or only inherits) is the plain folder. */
export function symbolKey(known: Symbols, slug: string): string {
  return Object.hasOwn(known, slug) ? slug : DEFAULT_FAVORITE_SYMBOL;
}
