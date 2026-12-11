import type { HostId } from '@shared/common';
import type { HostFavorite } from '@web/state/favorites';
import { showTextNotice } from '@web/state/notices';
import { getSelectedSession } from '@web/state/selection';
import { requestShell } from '../requests';
import { reloadWindow } from '../SlotBoundary';

/**
 * What the rest of the shell asks of the favorites (WP-119): the dialog of a folder and a session in a
 * favorite. The start itself is a lazy chunk (`quick-start.ts`, start-chunk budget).
 */

/**
 * The dialog for a folder: edits its favorite, or remembers the folder as a new one (WP-128: a folder
 * with only a look starts as a favorite there, with its look).
 */
export function editFavorite(hostId: HostId, path: string): void {
  requestShell({ kind: 'favorite.edit', hostId, path, bar: true });
}

/**
 * WP-160: "Run regularly…" – the form of a new plan with the favorite's computer, folder and profile
 * (the dialog "Schedules" of features/schedules).
 */
export function scheduleFavorite({ hostId, favorite }: HostFavorite): void {
  requestShell({
    kind: 'schedules',
    hostId,
    draft: { cwd: favorite.path, ...(favorite.profileId === null ? {} : { profileId: favorite.profileId }) },
  });
}

/** WP-128: the dialog for a folder as a look only ("Folder icon…"). */
export function editFolderIcon(hostId: HostId, path: string): void {
  requestShell({ kind: 'favorite.edit', hostId, path, bar: false });
}

const load = () => import('./quick-start');

function withQuickStart(run: (module: Awaited<ReturnType<typeof load>>) => unknown): void {
  load().then(run, () => {
    showTextNotice('navigation.slotError.chunk', undefined, {
      tone: 'error',
      id: 'favorite-chunk',
      action: { label: 'navigation.slotError.reloadWindow', run: reloadWindow },
    });
  });
}

/** A session in the favorite (`quick-start.ts`). `onChoose`: the sidebar lies over the window. */
export function startFavorite(item: HostFavorite, onChoose?: (sessionKey: string) => void): void {
  // The selection of now: the chunk and the server may take a moment.
  const from = getSelectedSession();
  withQuickStart((module) => module.startFavorite(item, onChoose, from));
}

/** "New session with options…": the dialog with the favorite's computer, folder and profile. */
export function startFavoriteWithOptions(item: HostFavorite): void {
  withQuickStart((module) => {
    module.startFavoriteWithOptions(item);
  });
}
