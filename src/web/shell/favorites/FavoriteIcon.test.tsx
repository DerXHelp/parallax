import { render, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PROFILE_COLORS } from '@shared/model';
import { FAVORITE_TEXT, FAVORITE_TINT } from './favorite-colors';
import { FAVORITE_SOLID } from './favorite-swatches';
import { FAVORITE_SYMBOL_SLUGS, FAVORITE_SYMBOLS, isFavoriteSymbol } from './favorite-symbols';
import { FavoriteIcon, type FavoriteLook } from './FavoriteIcon';

const look = (p: Partial<FavoriteLook> = {}): FavoriteLook => ({
  symbol: 'rocket',
  text: '',
  color: 'green',
  ...p,
});

function icon(favorite: FavoriteLook): HTMLElement {
  const { container } = render(<FavoriteIcon favorite={favorite} />);
  const element = container.querySelector<HTMLElement>('[data-slot="favorite-icon"]');
  if (element === null) throw new Error('icon missing');
  return element;
}

describe('FavoriteIcon (WP-119)', () => {
  it('is decorative: the folder first, its symbol once the chunk is there', async () => {
    const element = icon(look());
    expect(element.getAttribute('aria-hidden')).toBe('true');
    expect(element.querySelector('svg')).not.toBeNull();
    await waitFor(() => {
      expect(element.querySelector('svg.lucide-rocket')).not.toBeNull();
    });
  });

  it('shows letters instead of the symbol', () => {
    const element = icon(look({ text: 'VA' }));
    expect(element.textContent).toBe('VA');
    expect(element.querySelector('svg')).toBeNull();
  });

  it.each(['from-the-future', 'constructor', 'to-string', '__proto__'])(
    'an unknown symbol (%s) is the folder',
    async (symbol) => {
      // The symbols are loaded (a known one shows).
      const known = icon(look());
      await waitFor(() => {
        expect(known.querySelector('svg.lucide-rocket')).not.toBeNull();
      });
      expect(icon(look({ symbol })).querySelector('svg.lucide-folder')).not.toBeNull();
    },
  );

  it('letters that are none show the symbol', () => {
    expect(icon(look({ text: '!?' })).querySelector('svg')).not.toBeNull();
  });

  it('every color has its classes', () => {
    for (const color of PROFILE_COLORS) {
      expect(FAVORITE_TEXT[color]).toContain(`favorite-${color}`);
      expect(FAVORITE_TINT[color]).toContain(`favorite-${color}`);
      expect(FAVORITE_SOLID[color]).toContain(`favorite-${color}`);
    }
  });

  it('every symbol fits the stored slug and is told apart', () => {
    expect(FAVORITE_SYMBOL_SLUGS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(FAVORITE_SYMBOL_SLUGS).size).toBe(FAVORITE_SYMBOL_SLUGS.length);
    expect(new Set(Object.values(FAVORITE_SYMBOLS)).size).toBe(FAVORITE_SYMBOL_SLUGS.length);
    for (const slug of FAVORITE_SYMBOL_SLUGS) expect(slug).toMatch(/^[a-z0-9-]+$/);
    expect(isFavoriteSymbol('rocket')).toBe(true);
    expect(isFavoriteSymbol('constructor')).toBe(false);
  });
});
