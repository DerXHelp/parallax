import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import type { SettingsPatch } from '@shared/model';
import { sampleBlobId, sampleBlobRef, sampleFolderIcon } from '@shared/samples';
import { setLanguage } from '@web/i18n';
import type { DecodedImage } from '@web/lib/image-codec';
import { setAttachmentUploader, UploadError, type UploadRequest } from '@web/lib/upload';
import { startScenario, type RunningScenario } from '@web/playground/PlaygroundScenario';
import { resetClientStore } from '@web/state/store';
import { setFolderImageDecoder } from './favorite-image';
import { FavoriteDialog } from './FavoriteDialog';
import { AUTH, commandsOf, FAVORITES, giveFavorites, iconOf, type FavoritesOptions } from './testing';

/** WP-128 (ADR-269): the look of a folder without a favorite, and pictures of their own. */

vi.setConfig({ testTimeout: 60_000 });

const TOOLS = sampleFolderIcon({ path: 'D:\\work\\tools', name: 'Tools', symbol: 'wrench', color: 'teal' });
const PICTURE = sampleBlobId(0x70);
const LOOKS: FavoritesOptions = { features: { folderIcons: true }, folderIcons: [TOOLS] };

let running: RunningScenario | null = null;
const onClose = vi.fn();
const uploads: UploadRequest[] = [];

/** A decoder for every file but one named `broken.png` (happy-dom has no canvas). */
const decoder = (file: Blob): Promise<DecodedImage> => {
  if (file instanceof File && file.name === 'broken.png') return Promise.reject(new Error('no image'));
  return Promise.resolve({
    width: 16,
    height: 16,
    close: () => undefined,
    encode: (_size, step) => Promise.resolve(new Blob([new Uint8Array(200)], { type: step.type })),
  });
};

beforeEach(() => {
  setFolderImageDecoder(decoder);
  setAttachmentUploader((upload) => {
    uploads.push(upload);
    return Promise.resolve(sampleBlobRef({ blobId: PICTURE }));
  });
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:picture');
  vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
});

afterEach(() => {
  running?.stop();
  running = null;
  resetClientStore();
  onClose.mockReset();
  uploads.length = 0;
  setFolderImageDecoder(null);
  setAttachmentUploader(null);
  vi.restoreAllMocks();
  act(() => {
    setLanguage('en');
  });
});

async function open(
  path: string | null,
  bar?: boolean,
  options: FavoritesOptions = LOOKS,
): Promise<RunningScenario> {
  const scenario = startScenario('navigation');
  running = scenario;
  giveFavorites(scenario.host, options);
  await waitFor(() => {
    expect(scenario.connection.status()).toBe('open');
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  render(<FavoriteDialog hostId={LOCAL_HOST_ID} path={path} bar={bar} onClose={onClose} />);
  await screen.findByRole('dialog');
  return scenario;
}

const barSwitch = () => screen.getByRole('switch', { name: 'In the favorites bar' });
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });
const preview = () => document.querySelector<HTMLElement>('[data-slot="favorite-preview"]');
const imageInput = () => {
  const input = document.querySelector<HTMLInputElement>('[data-slot="favorite-image-input"]');
  if (input === null) throw new Error('file input missing');
  return input;
};
const png = (name = 'logo.png') => new File([new Uint8Array(64)], name, { type: 'image/png' });

/** The patch of the last save. */
function sent(scenario: RunningScenario): SettingsPatch | undefined {
  return commandsOf(scenario.host, 'settings.update').at(-1)?.patch;
}

async function saved(scenario: RunningScenario): Promise<SettingsPatch> {
  await userEvent.setup().click(saveButton());
  await waitFor(() => {
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  const patch = sent(scenario);
  if (patch === undefined) throw new Error('nothing sent');
  return patch;
}

describe('"Folder icon…" – a look without a favorite', () => {
  it('a new one: switch off, no profile, saved in the looks only', async () => {
    const scenario = await open('D:\\work\\docs', false);
    expect(screen.getByRole('dialog', { name: 'Folder icon' })).toBeTruthy();
    expect(barSwitch().getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('combobox', { name: 'Profile' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Book' }));
    const patch = await saved(scenario);
    expect(patch).toEqual({
      folderIcons: [
        TOOLS,
        expect.objectContaining({ path: 'D:\\work\\docs', symbol: 'book-open', image: null }),
      ],
    });
    expect(patch.folderIcons?.[1]).not.toHaveProperty('profileId');
  });

  it('a stored look opens as such; with the switch it becomes a favorite at the end of the bar', async () => {
    const scenario = await open('d:\\WORK\\tools');
    expect(screen.getByRole('dialog', { name: 'Edit folder icon' })).toBeTruthy();
    expect(iconOf(preview())).toBe('wrench/teal');
    await userEvent.setup().click(barSwitch());
    expect(screen.getByRole('dialog', { name: 'Remember as favorite' })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Profile' })).toBeTruthy();
    expect(await saved(scenario)).toEqual({
      favorites: [...FAVORITES, { ...TOOLS, profileId: null }],
      folderIcons: [],
    });
  });

  it('"Remember as favorite…" of a folder with a look starts with the switch on', async () => {
    await open(TOOLS.path, true);
    expect(barSwitch().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Remember as favorite' })).toBeTruthy();
  });

  it('a favorite without the switch leaves the bar and keeps its look', async () => {
    const scenario = await open(AUTH.path);
    await userEvent.setup().click(barSwitch());
    const { profileId: _profileId, ...look } = AUTH;
    expect(await saved(scenario)).toEqual({ favorites: FAVORITES.slice(1), folderIcons: [TOOLS, look] });
  });

  it('"Remove icon" takes the look away', async () => {
    const scenario = await open(TOOLS.path);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove icon' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(sent(scenario)).toEqual({ folderIcons: [] });
  });

  it('a server without looks: no switch, no picture – the folder becomes a favorite', async () => {
    const scenario = await open('D:\\work\\docs', false, {});
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Picture' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Remember as favorite' })).toBeTruthy();
    const patch = await saved(scenario);
    expect(patch.folderIcons).toBeUndefined();
    expect(patch.favorites?.at(-1)?.path).toBe('D:\\work\\docs');
  });

  it('speaks German', async () => {
    act(() => {
      setLanguage('de');
    });
    await open('D:\\work\\docs', false);
    expect(await screen.findByRole('dialog', { name: 'Ordner-Icon' })).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'In der Favoritenleiste' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Bild' })).toBeTruthy();
  });
});

describe('a picture of its own', () => {
  it('chosen, shown in the preview, uploaded to the computer at "Save"; no colors meanwhile', async () => {
    const scenario = await open('D:\\work\\docs', false);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Picture' }));
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByRole('group', { name: 'Color' })).toBeNull();
    fireEvent.change(imageInput(), { target: { files: [png()] } });
    await waitFor(() => {
      expect(iconOf(preview())).toBe('image:preview');
    });
    expect(screen.getByRole('button', { name: 'Other picture…' })).toBeTruthy();
    expect(uploads).toEqual([]);
    const patch = await saved(scenario);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ hostId: LOCAL_HOST_ID, type: 'image/png', width: 256, height: 256 });
    expect(patch.folderIcons?.at(-1)).toMatchObject({ path: 'D:\\work\\docs', image: PICTURE, text: '' });
  });

  it('a stored picture opens as such; back to a symbol drops it', async () => {
    const scenario = await open(TOOLS.path, undefined, {
      ...LOOKS,
      folderIcons: [{ ...TOOLS, image: PICTURE }],
    });
    expect(iconOf(preview())).toBe(`image:${PICTURE}`);
    expect(screen.getByRole('radio', { name: 'Picture' }).getAttribute('aria-checked')).toBe('true');
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Symbol' }));
    expect(await saved(scenario)).toEqual({ folderIcons: [TOOLS] });
    expect(uploads).toEqual([]);
  });

  it('a file that is no picture says so and cannot be saved', async () => {
    await open('D:\\work\\docs', false);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Picture' }));
    fireEvent.change(imageInput(), { target: { files: [png('broken.png')] } });
    expect(await screen.findByText('This file is no picture the browser can show.')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it('pasted or dropped anywhere in the dialog – but a paste of text into a field stays text', async () => {
    await open(AUTH.path);
    const dialog = screen.getByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: 'Name' });
    fireEvent.paste(name, { clipboardData: { types: ['text/plain', 'Files'], files: [png()], items: [] } });
    expect(iconOf(preview())).toBe('key-round/amber');
    fireEvent.paste(dialog, { clipboardData: { types: ['Files'], files: [png()], items: [] } });
    await waitFor(() => {
      expect(iconOf(preview())).toBe('image:preview');
    });
    expect(screen.getByRole('radio', { name: 'Picture' }).getAttribute('aria-checked')).toBe('true');
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', {
      value: { types: ['Files'], files: [png('broken.png')], items: [] },
    });
    fireEvent(dialog, drop);
    // Taken by the dialog, not by a drop zone behind it.
    expect(drop.defaultPrevented).toBe(true);
    expect(await screen.findByText('This file is no picture the browser can show.')).toBeTruthy();
  });

  it('a refused upload shows in the dialog and saves nothing', async () => {
    setAttachmentUploader(() => Promise.reject(new UploadError(makeError('PAYLOAD_TOO_LARGE'))));
    const scenario = await open('D:\\work\\docs', false);
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Picture' }));
    fireEvent.change(imageInput(), { target: { files: [png()] } });
    await waitFor(() => {
      expect(iconOf(preview())).toBe('image:preview');
    });
    await userEvent.setup().click(saveButton());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(commandsOf(scenario.host, 'settings.update')).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });
});
