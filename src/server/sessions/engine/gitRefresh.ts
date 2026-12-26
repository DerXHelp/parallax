/** ADR-113: the git branch of the entries a visible window shows (split from manager.ts in WP-167). */
import type { ClientId, EntryId } from '@shared/common';
import type { ClientPresence } from '../../sync/ports';
import type { EntryState } from '../entryState';
import type { TimerHandle } from '../lib/timers';
import { isViewedByVisibleClient } from '../notifier';
import type { EngineContext } from './context';

export interface GitRefresh {
  /** Refreshes what a client just focused and starts or ends the regular refresh. */
  readonly presenceChanged: (all: readonly ClientPresence[]) => void;
  readonly cancel: () => void;
}

export function createGitRefresh(ctx: EngineContext): GitRefresh {
  const { options, presence, run, states, timers } = ctx;
  let gitTimer: TimerHandle | null = null;
  /** Last focus/view per client (git refresh on a focus change). */
  const lastFocus = new Map<ClientId, { focused: boolean; viewing: EntryId | null }>();

  /** Entries a visible window shows (focus not required) – the git refresh targets (ADR-113). */
  const viewedStates = (clients: readonly ClientPresence[]): EntryState[] =>
    [...states.values()].filter((s) => isViewedByVisibleClient(clients, s.id));

  const cancelGitRefresh = (): void => {
    gitTimer?.cancel();
    gitTimer = null;
  };

  /** ADR-113: every `gitRefreshMs` while a visible window shows an entry (dormant ones too). */
  const scheduleGitRefresh = (clients: readonly ClientPresence[] = presence()): void => {
    if (options.gitRefreshMs <= 0 || run.shuttingDown || gitTimer !== null) return;
    if (viewedStates(clients).length === 0) return;
    gitTimer = timers.setTimeout(() => {
      gitTimer = null;
      if (run.shuttingDown) return;
      for (const s of viewedStates(presence())) void s.refreshGitBranch();
      scheduleGitRefresh();
    }, options.gitRefreshMs);
  };

  return {
    presenceChanged(all) {
      // ADR-113: a client that gained focus or switched sessions sees a fresh branch.
      const focusedOn = new Set<EntryId>();
      for (const c of all) {
        const viewing = c.presence.viewingEntryId;
        const before = lastFocus.get(c.clientId);
        const focused = c.presence.focused && c.presence.visible;
        if (focused && viewing !== null && (before?.focused !== true || before.viewing !== viewing)) {
          focusedOn.add(viewing);
        }
      }
      lastFocus.clear();
      for (const c of all) {
        lastFocus.set(c.clientId, {
          focused: c.presence.focused && c.presence.visible,
          viewing: c.presence.viewingEntryId,
        });
      }
      if (!run.shuttingDown) {
        for (const entryId of focusedOn) void states.get(entryId)?.refreshGitBranch();
      }
      if (viewedStates(all).length === 0) cancelGitRefresh();
      else scheduleGitRefresh(all);
    },
    cancel: cancelGitRefresh,
  };
}
