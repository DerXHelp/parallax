import { act, render, screen, within } from '@testing-library/react';
import {
  NO_HOST_FEATURES,
  type Favorite,
  type FolderIcon,
  type HostFeatures,
  type HostState,
} from '@shared/model';
import type { Command, CommandOf } from '@shared/protocol';
import { sampleFavorite } from '@shared/samples';
import { NAVIGATION_WORK_PROFILE } from '@web/playground/navigation-scenario';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import type { FakeHost } from '@web/state/fake-host';
import { AppShell } from '../AppShell';

/** Shared by the tests of the favorites (WP-119): the scenario `navigation` with three favorites. */

export const AUTH = sampleFavorite({
  path: 'D:\\work\\auth-service',
  name: 'Auth',
  symbol: 'key-round',
  color: 'amber',
  profileId: NAVIGATION_WORK_PROFILE,
});
/** Another spelling of the folder of the sessions (Windows compares without case). */
export const LANDING = sampleFavorite({
  path: 'd:\\Work\\web\\landing',
  name: '',
  symbol: 'folder',
  text: 'LP',
  color: 'blue',
});
/** No session has this folder. */
export const SHOP = sampleFavorite({ path: 'D:\\work\\shop', name: 'Shop', color: 'green' });

export const FAVORITES: Favorite[] = [AUTH, LANDING, SHOP];

export interface FavoritesOptions {
  favorites?: Favorite[];
  /** WP-128: looks of folders that are no favorites. */
  folderIcons?: FolderIcon[];
  features?: Partial<HostFeatures>;
  patch?: (state: HostState) => Partial<HostState>;
}

/** Gives a fake computer favorites (and the features of a current server). */
export function giveFavorites(host: FakeHost, options: FavoritesOptions = {}): void {
  const { favorites = FAVORITES, folderIcons = [], features, patch } = options;
  const state: HostState = {
    ...host.hostState,
    features: { ...NO_HOST_FEATURES, favorites: true, ...features },
    settings: { ...host.hostState.settings, favorites, folderIcons },
  };
  act(() => {
    host.setHostState({ ...state, ...patch?.(state) });
  });
}

/** The whole shell over the scenario `navigation` with favorites. */
export async function startShell(options: FavoritesOptions = {}): Promise<RunningScenario> {
  const scenario = startScenario('navigation');
  giveFavorites(scenario.host, options);
  render(<AppShell />);
  await within(await screen.findByRole('navigation', { name: 'Sessions' })).findByText('Landing page copy');
  // The bar is a lazy chunk.
  if (scenario.host.hostState.settings.favorites.length > 0)
    await screen.findByRole('toolbar', { name: 'Favorites' });
  return scenario;
}

export function nav(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Sessions' });
}

/** The bar in use: a collapsed sidebar stays mounted (inert) beside the rail. */
export function bar(): HTMLElement | null {
  const bars = document.querySelectorAll<HTMLElement>('[data-slot="favorites-bar"]');
  return [...bars].find((element) => element.closest('[inert]') === null) ?? null;
}

/** The tiles of the bar, in order. */
export function tiles(): HTMLElement[] {
  return [...(bar()?.querySelectorAll<HTMLElement>('[data-favorite]') ?? [])];
}

export function tile(index: number): HTMLElement {
  const element = tiles()[index];
  if (element === undefined) throw new Error(`tile ${String(index)} missing`);
  return element;
}

export function commandsOf<N extends Command['name']>(
  from: { commands: readonly Command[] },
  name: N,
): CommandOf<N>[] {
  return from.commands.filter((cmd): cmd is CommandOf<N> => cmd.name === name);
}

/** What an icon shows: letters, else its symbol – and its color (WP-128: `image:<blob id>` for a picture). */
export function iconOf(element: ParentNode | null | undefined): string | null {
  const icon = element?.querySelector<HTMLElement>('[data-slot="favorite-icon"]');
  if (icon === null || icon === undefined) return null;
  const { letters, symbol, color, image } = icon.dataset;
  if (image !== undefined) return `image:${image}`;
  return `${letters ?? symbol ?? '?'}/${color ?? '?'}`;
}
