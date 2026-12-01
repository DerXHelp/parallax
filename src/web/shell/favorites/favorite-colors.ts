import type { ProfileColor } from '@shared/model';

/**
 * Classes of a favorite's color (WP-119, tokens `--favorite-*` in index.css). Static strings: Tailwind
 * scans literals only. The tint is the one the tokens' contrast is measured on.
 */
export const FAVORITE_TEXT: Readonly<Record<ProfileColor, string>> = {
  slate: 'text-favorite-slate',
  blue: 'text-favorite-blue',
  green: 'text-favorite-green',
  amber: 'text-favorite-amber',
  red: 'text-favorite-red',
  violet: 'text-favorite-violet',
  pink: 'text-favorite-pink',
  teal: 'text-favorite-teal',
};

export const FAVORITE_TINT: Readonly<Record<ProfileColor, string>> = {
  slate: 'bg-favorite-slate/14',
  blue: 'bg-favorite-blue/14',
  green: 'bg-favorite-green/14',
  amber: 'bg-favorite-amber/14',
  red: 'bg-favorite-red/14',
  violet: 'bg-favorite-violet/14',
  pink: 'bg-favorite-pink/14',
  teal: 'bg-favorite-teal/14',
};
