import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, LOCAL_HOST_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import { PROFILE_COLORS, type Favorites } from '@shared/model';
import { sampleFavorite } from '@shared/samples';
import { setLanguage } from '@web/i18n';
import { NAVIGATION_WORK_PROFILE } from '@web/playground/navigation-scenario';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { resetClientStore } from '@web/state/store';
import { FavoriteDialog } from './FavoriteDialog';
import {
  AUTH,
  commandsOf,
  FAVORITES,
  giveFavorites,
  iconOf,
  LANDING,
  type FavoritesOptions,
} from './testing';

/** WP-119 (ADR-258): the dialog that remembers a folder as a favorite or changes one. */

vi.setConfig({ testTimeout: 60_000 });

let running: RunningScenario | null = null;
const onClose = vi.fn();

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
  onClose.mockReset();
  act(() => {
    setLanguage('en');
  });
});

async function open(path: string | null, options: FavoritesOptions = {}): Promise<RunningScenario> {
  const scenario = startScenario('navigation');
  running = scenario;
  giveFavorites(scenario.host, options);
  await waitFor(() => {
    expect(scenario.connection.status()).toBe('open');
  });
  // The frame in which the host state reaches the store.
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  render(<FavoriteDialog hostId={LOCAL_HOST_ID} path={path} onClose={onClose} />);
  await screen.findByRole('dialog');
  return scenario;
}

const field = (name: 'Folder' | 'Name') => screen.getByRole<HTMLInputElement>('textbox', { name });
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
const preview = () => document.querySelector<HTMLElement>('[data-slot="favorite-preview"]');

/** The list the last save sent. */
function sent(scenario: RunningScenario): Favorites | undefined {
  return commandsOf(scenario.host, 'settings.update').at(-1)?.patch.favorites;
}

describe('a new favorite', () => {
  it('knows the folder it was opened for: name focused, first unused color, saved at the end', async () => {
    const scenario = await open('D:\\work\\new-app');
    const user = userEvent.setup();
    expect(screen.getByRole('dialog', { name: 'Remember as favorite' })).toBeTruthy();
    expect(field('Folder').value).toBe('D:\\work\\new-app');
    await waitFor(() => {
      expect(document.activeElement).toBe(field('Name'));
    });
    expect(preview()?.textContent).toContain('new-app');
    const used = FAVORITES.map((favorite) => favorite.color);
    const color = PROFILE_COLORS.find((value) => value !== 'slate' && !used.includes(value));
    expect(iconOf(preview())).toBe(`folder/${String(color)}`);

    await user.type(field('Name'), '  New App ');
    await user.click(screen.getByRole('radio', { name: 'Rocket' }));
    await user.click(screen.getByRole('radio', { name: 'Pink' }));
    expect(iconOf(preview())).toBe('rocket/pink');
    expect(preview()?.textContent).toContain('New App');
    await user.click(saveButton());
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(sent(scenario)).toEqual([
      ...FAVORITES,
      {
        path: 'D:\\work\\new-app',
        name: 'New App',
        symbol: 'rocket',
        text: '',
        color: 'pink',
        profileId: null,
        image: null,
      },
    ]);
  });

  it('needs a folder; Enter saves', async () => {
    const scenario = await open(null);
    const user = userEvent.setup();
    expect(saveButton().disabled).toBe(true);
    await user.type(field('Folder'), ' D:\\work\\typed {Enter}');
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(sent(scenario)?.at(-1)).toMatchObject({ path: 'D:\\work\\typed', name: '' });
  });

  it('letters instead of a symbol: suggested from the name, at most two, only letters and digits', async () => {
    const scenario = await open('D:\\work\\vereins-app');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Letters' }));
    const letters = screen.getByRole<HTMLInputElement>('textbox', { name: 'Letters' });
    expect(letters.value).toBe('VA');
    await user.clear(letters);
    await user.type(letters, 'x!7z');
    expect(letters.value).toBe('x7');
    expect(preview()?.textContent).toContain('x7');
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)?.at(-1)).toMatchObject({ text: 'x7' });
    });
  });

  it('letters with a dead key or an IME: taken once they are composed', async () => {
    const scenario = await open('D:\\work\\vereins-app');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Letters' }));
    const letters = screen.getByRole<HTMLInputElement>('textbox', { name: 'Letters' });
    const compose = (value: string) => {
      fireEvent.input(letters, { target: { value }, isComposing: true });
    };
    await user.clear(letters);
    fireEvent.compositionStart(letters);
    compose('´');
    expect(letters.value).toBe('´');
    compose('é');
    fireEvent.compositionEnd(letters);
    expect(letters.value).toBe('é');
    fireEvent.compositionStart(letters);
    compose('ékyo');
    expect(letters.value).toBe('ékyo');
    // Never more than two letters, also when it is saved in the middle of it.
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)?.at(-1)).toMatchObject({ text: 'ék' });
    });
  });

  it('keeps the folder of a session exactly; only typed text is trimmed', async () => {
    const scenario = await open('/home/user/proj ', { patch: () => ({ platform: 'linux' }) });
    const user = userEvent.setup();
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)?.at(-1)?.path).toBe('/home/user/proj ');
    });
  });

  it('back to the symbol drops the letters', async () => {
    const scenario = await open('D:\\work\\vereins-app');
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Letters' }));
    await user.click(screen.getByRole('radio', { name: 'Symbol' }));
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)?.at(-1)).toMatchObject({ text: '', symbol: 'folder' });
    });
  });

  it('a path the computer rejects is refused in the dialog, not sent', async () => {
    const scenario = await open(null);
    const user = userEvent.setup();
    fireEvent.change(field('Folder'), { target: { value: '\\\\server\\share' } });
    await user.click(saveButton());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(field('Folder').getAttribute('aria-invalid')).toBe('true');
    expect(commandsOf(scenario.host, 'settings.update')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a known folder in another spelling is changed in its place', async () => {
    const scenario = await open('D:\\work\\other');
    const user = userEvent.setup();
    fireEvent.change(field('Folder'), { target: { value: 'd:/WORK/auth-service/' } });
    expect(screen.getByText('This folder is already a favorite – saving changes it.')).toBeTruthy();
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)?.map((favorite) => favorite.path)).toEqual([
        'd:/WORK/auth-service/',
        LANDING.path,
        FAVORITES[2]?.path,
      ]);
    });
  });

  it('the list is full: says so and does not save', async () => {
    const favorites = Array.from({ length: LIMITS.favoritesMax }, (_, i) =>
      sampleFavorite({ path: `D:\\work\\p${String(i)}` }),
    );
    await open('D:\\work\\one-more', { favorites });
    expect(
      screen.getByText(`At most ${String(LIMITS.favoritesMax)} favorites per computer. Remove one first.`),
    ).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it('a refusal shows in the dialog and keeps the input', async () => {
    const scenario = await open('D:\\work\\new-app');
    const user = userEvent.setup();
    scenario.host.failNext('settings.update', makeError('INTERNAL_ERROR'));
    await user.type(field('Name'), 'Kept');
    await user.click(saveButton());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(field('Name').value).toBe('Kept');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers the profiles only when there is a choice', async () => {
    const scenario = await open('D:\\work\\new-app', {
      patch: ({ profiles }) => ({ profiles: profiles.slice(0, 1) }),
    });
    expect(screen.queryByRole('combobox', { name: 'Profile' })).toBeNull();
    expect(scenario.host.hostState.profiles).toHaveLength(1);
  });
});

describe('a known favorite', () => {
  it('shows what is stored and saves it in its place', async () => {
    const scenario = await open('D:\\WORK\\auth-service');
    const user = userEvent.setup();
    const dialog = screen.getByRole('dialog', { name: 'Edit favorite' });
    expect(field('Folder').value).toBe(AUTH.path);
    expect(field('Name').value).toBe('Auth');
    expect(iconOf(preview())).toBe('key-round/amber');
    expect(within(dialog).getByRole('radio', { name: 'Key' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('combobox', { name: 'Profile' }).textContent).toContain('Work');
    await user.clear(field('Name'));
    await user.type(field('Name'), 'Login');
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)).toEqual([{ ...AUTH, name: 'Login' }, ...FAVORITES.slice(1)]);
    });
  });

  it('stored letters open the letters', async () => {
    await open(LANDING.path);
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Letters' }).value).toBe('LP');
    expect(iconOf(preview())).toBe('LP/blue');
  });

  it('keeps the own symbol and color while unchanged – also a symbol this version does not know', async () => {
    const later = sampleFavorite({ path: 'D:\\work\\later', symbol: 'from-the-future', color: 'teal' });
    const scenario = await open(later.path, { favorites: [later] });
    const user = userEvent.setup();
    await user.type(field('Name'), '!');
    await user.click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)).toEqual([{ ...later, name: `${later.name}!` }]);
    });
  });

  it('a deleted profile shows as the default profile and is saved as such', async () => {
    const orphan = { ...AUTH, profileId: 'pf_000000000000000000000000000000ff' };
    const scenario = await open(AUTH.path, { favorites: [orphan] });
    expect(screen.getByRole('combobox', { name: 'Profile' }).textContent).toContain('Default profile');
    await userEvent.setup().click(saveButton());
    await waitFor(() => {
      expect(sent(scenario)).toEqual([{ ...orphan, profileId: null }]);
    });
    expect(NAVIGATION_WORK_PROFILE).not.toBe(orphan.profileId);
  });

  it('"Remove favorite" takes it off the list', async () => {
    const scenario = await open(LANDING.path);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove favorite' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(sent(scenario)).toEqual([AUTH, FAVORITES[2]]);
  });

  it('Escape and Cancel change nothing', async () => {
    const scenario = await open(AUTH.path);
    const user = userEvent.setup();
    await user.type(field('Name'), 'x');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(commandsOf(scenario.host, 'settings.update')).toEqual([]);
  });

  it('speaks German', async () => {
    act(() => {
      setLanguage('de');
    });
    await open(AUTH.path);
    const dialog = await screen.findByRole('dialog', { name: 'Favorit bearbeiten' });
    expect(within(dialog).getByRole('radio', { name: 'Schlüssel' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Speichern' })).toBeTruthy();
  });
});
