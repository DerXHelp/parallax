import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import { hostBlobPath } from '@shared/http';
import { PROFILE_COLORS } from '@shared/model';
import { SAMPLE_REMOTE_HOST_ID, sampleBlobId, sampleHostState, sampleRemoteHost } from '@shared/samples';
import { clientStore, resetClientStore, updateHost } from '@web/state/store';
import { FAVORITE_TEXT, FAVORITE_TINT } from './favorite-colors';
import { FAVORITE_SOLID } from './favorite-swatches';
import { FAVORITE_SYMBOL_SLUGS, FAVORITE_SYMBOLS, isFavoriteSymbol } from './favorite-symbols';
import { FavoriteIcon, type FavoriteLook } from './FavoriteIcon';

const look = (p: Partial<FavoriteLook> = {}): FavoriteLook => ({
  symbol: 'rocket',
  text: '',
  color: 'green',
  image: null,
  ...p,
});

function icon(favorite: FavoriteLook, hostId: HostId = LOCAL_HOST_ID, imageSrc?: string): HTMLElement {
  const { container } = render(<FavoriteIcon favorite={favorite} hostId={hostId} imageSrc={imageSrc} />);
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

describe('FavoriteIcon with a picture (WP-128)', () => {
  afterEach(() => {
    resetClientStore();
  });

  it('a picture wins over letters and symbol – a blob on the computer of the folder', () => {
    const local = icon(look({ text: 'VA', image: sampleBlobId(3) }));
    const image = local.querySelector('img');
    expect(image?.getAttribute('src')).toBe(hostBlobPath(LOCAL_HOST_ID, sampleBlobId(3)));
    expect(image?.getAttribute('alt')).toBe('');
    expect(local.dataset.image).toBe(sampleBlobId(3));
    expect(local.dataset.letters).toBeUndefined();
    expect(local.textContent).toBe('');
    const remote = icon(look({ image: sampleBlobId(3) }), SAMPLE_REMOTE_HOST_ID);
    expect(remote.querySelector('img')?.getAttribute('src')).toBe(
      hostBlobPath(SAMPLE_REMOTE_HOST_ID, sampleBlobId(3)),
    );
  });

  it('a picture that does not load shows the letters, else the symbol', () => {
    const withLetters = icon(look({ text: 'VA', image: sampleBlobId(4) }));
    const image = withLetters.querySelector('img');
    if (image === null) throw new Error('picture missing');
    fireEvent.error(image);
    expect(withLetters.querySelector('img')).toBeNull();
    expect(withLetters.textContent).toBe('VA');
    const withSymbol = icon(look({ image: sampleBlobId(5) }));
    const second = withSymbol.querySelector('img');
    if (second === null) throw new Error('picture missing');
    fireEvent.error(second);
    expect(withSymbol.dataset.symbol).toBe('rocket');
    expect(withSymbol.querySelector('svg')).not.toBeNull();
  });

  it('a picture of a computer that was away gets another try once it is back', () => {
    act(() => {
      updateHost(clientStore, LOCAL_HOST_ID, (host) => ({
        hostState: {
          ...(host.hostState ?? sampleHostState()),
          remoteHosts: [sampleRemoteHost({ status: 'unreachable' })],
        },
      }));
    });
    const element = icon(look({ image: sampleBlobId(6) }), SAMPLE_REMOTE_HOST_ID);
    const image = element.querySelector('img');
    if (image === null) throw new Error('picture missing');
    fireEvent.error(image);
    expect(element.querySelector('img')).toBeNull();
    act(() => {
      updateHost(clientStore, SAMPLE_REMOTE_HOST_ID, () => ({ phase: 'open' }));
    });
    expect(element.querySelector('img')?.getAttribute('src')).toBe(
      hostBlobPath(SAMPLE_REMOTE_HOST_ID, sampleBlobId(6)),
    );
  });

  it('the preview of a picture not uploaded yet', () => {
    const element = icon(look(), LOCAL_HOST_ID, 'blob:preview');
    expect(element.querySelector('img')?.getAttribute('src')).toBe('blob:preview');
    expect(element.dataset.image).toBe('preview');
  });
});
