import { makeSessionKey, type HostId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { ProjectSettingsMap } from '@shared/model';
import type { PathRules } from '@shared/paths';
import { quickStart } from '@web/lib/quick-start';
import { errorPayloadOf } from '@web/state/connection';
import type { HostFavorite } from '@web/state/favorites';
import { selectSummaryEntries } from '@web/state/hooks';
import { selectHostPaths } from '@web/state/host-platform';
import {
  selectHostAvailability,
  selectHostFeature,
  selectRemoteHost,
  sendHostCommand,
} from '@web/state/hosts';
import { showErrorNotice, showTextNotice } from '@web/state/notices';
import { getSelectedSession, setSelectedSession } from '@web/state/selection';
import { clientStore } from '@web/state/store';
import { setArchiveView } from '../navigation/sidebar-view';
import { profileErrors } from '../new-session/profile-status';
import { anyWorktreeDefault, projectSettingsFor } from '../new-session/worktree-lib';
import { openNewSession } from '../NewSessionDialog';
import { focusSession } from '../composer-focus';
import { chosenProfile } from '../NewSessionForm';

/** Favorites whose session is being created (a double click must not create two). */
const starting = new Set<string>();

/** The session a start showed last, counted: two favorites clicked in a row both get shown. */
let shown: { count: number; sessionKey: string | null } = { count: 0, sessionKey: null };

/** The favorite's own profile as long as its computer still has it; undefined = the default one. */
function ownProfile({ hostId, favorite }: HostFavorite) {
  const profiles = clientStore.getState().hosts[hostId]?.hostState?.profiles ?? [];
  return profiles.find((profile) => profile.id === favorite.profileId)?.id;
}

/** "New session with options…": the dialog with the favorite's computer, folder and profile. */
export function startFavoriteWithOptions(item: HostFavorite): void {
  const profileId = ownProfile(item);
  openNewSession({
    cwd: item.favorite.path,
    hostId: item.hostId,
    ...(profileId === undefined ? {} : { profileId }),
  });
}

/**
 * New sessions in the folder start in a worktree of their own – like "New session" decides: git names
 * the repository (a linked worktree may lie anywhere, a repository inside another one), its project
 * setting counts. Only asked when some project has the setting; any refusal = no repository.
 */
async function startsInWorktree(
  hostId: HostId,
  cwd: string,
  projects: ProjectSettingsMap,
  rules: PathRules,
): Promise<boolean> {
  if (!anyWorktreeDefault(projects)) return false;
  try {
    const { repoRoot } = await sendHostCommand(hostId, { name: 'worktree.list', cwd });
    return repoRoot !== null && projectSettingsFor(projects, repoRoot, rules)?.worktreeDefault === true;
  } catch {
    return false;
  }
}

async function start(
  item: HostFavorite,
  onChoose: ((sessionKey: string) => void) | undefined,
  from: string | null,
): Promise<void> {
  const { hostId, favorite, name } = item;
  const { count } = shown;
  // Not modal: whoever went on to another session meanwhile keeps it and the focus there.
  const movedOn = () => {
    const selected = getSelectedSession();
    return selected !== from && !(shown.count > count && shown.sessionKey === selected);
  };
  const show = (sessionKey: string) => {
    if (movedOn()) {
      showTextNotice('favorites.notices.ready', { name }, { id: 'favorite-ready', sessionKey });
      return;
    }
    shown = { count: shown.count + 1, sessionKey };
    setArchiveView(false);
    setSelectedSession(sessionKey);
    if (onChoose === undefined) focusSession(sessionKey);
    else onChoose(sessionKey);
  };
  // Defence in depth like "New session": a path the rules of its computer reject is never sent.
  const rules = selectHostPaths(clientStore.getState(), hostId);
  const issue = rules.issue(favorite.path);
  if (issue !== null) {
    showErrorNotice(makeError('PATH_REJECTED', { reason: issue }));
    return;
  }
  const before = clientStore.getState();
  const ownWorktree = selectHostFeature(before, hostId, 'git')
    ? await startsInWorktree(
        hostId,
        favorite.path,
        before.hosts[hostId]?.hostState?.settings.projects ?? {},
        rules,
      )
    : false;
  const state = clientStore.getState();
  const hostState = state.hosts[hostId]?.hostState ?? null;
  const profile = chosenProfile(
    hostState?.profiles ?? [],
    favorite.profileId,
    hostState?.defaultProfileId ?? null,
  );
  const newSessions = hostState?.settings.remoteControl.newSessions;
  const decision = quickStart({
    favorite,
    rules,
    profile:
      profile === null
        ? null
        : { id: profile.id, usable: profileErrors(profile).length === 0, defaults: profile.defaults },
    remoteControl:
      newSessions === 'on' || (newSessions === 'follow_claude' && hostState?.remoteControlDefault === true),
    ownWorktree,
    sessions: selectSummaryEntries(state).filter((entry) => entry.hostId === hostId),
  });
  switch (decision.kind) {
    case 'dialog': {
      const open = () => {
        startFavoriteWithOptions(item);
      };
      if (!movedOn()) open();
      else {
        showTextNotice(
          'favorites.notices.choose',
          { name },
          { id: 'favorite-ready', action: { label: 'favorites.menu.startWith', run: open } },
        );
      }
      return;
    }
    case 'reuse':
      show(decision.sessionKey);
      return;
    case 'create': {
      const { entryId } = await sendHostCommand(hostId, {
        name: 'session.create',
        cwd: favorite.path,
        profileId: decision.profileId,
      });
      show(makeSessionKey(hostId, entryId));
    }
  }
}

/**
 * Starts a session in a favorite folder (WP-119): the click on its tile, Alt+Shift+n, the quick switcher
 * and the "+" of its group. What happens decides `quickStart` (lib/quick-start.ts): an unused session of
 * the folder is shown again, else one is created – or "New session" opens pre-filled when there is
 * something to decide. A refusal becomes a notice. `onChoose`: the sidebar lies over the window (it
 * closes and moves the focus); else the message field takes the focus here. `from`: the session selected
 * at the click – with another one selected by then, a notice offers the new session instead.
 */
export async function startFavorite(
  item: HostFavorite,
  onChoose?: (sessionKey: string) => void,
  from: string | null = getSelectedSession(),
): Promise<void> {
  const { hostId, key } = item;
  if (starting.has(key)) return;
  const state = clientStore.getState();
  if (selectHostAvailability(state, hostId) !== 'available') {
    showTextNotice(
      'favorites.notices.unavailable',
      { name: item.name, host: selectRemoteHost(state, hostId)?.name ?? hostId },
      { tone: 'warning', id: 'favorite-unavailable' },
    );
    return;
  }
  starting.add(key);
  try {
    await start(item, onChoose, from);
  } catch (error) {
    showErrorNotice(errorPayloadOf(error));
  } finally {
    starting.delete(key);
  }
}

/** Tests: forget every running start. */
export function resetQuickStart(): void {
  starting.clear();
  shown = { count: 0, sessionKey: null };
}
