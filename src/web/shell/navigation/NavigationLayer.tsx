import { lazy, Suspense, useState, type ReactNode } from 'react';
import { LOCAL_HOST_ID } from '@shared/common';
import { getSelectedSession } from '@web/state/selection';
import { selectSummary } from '@web/state/hooks';
import { getSessionCapabilities } from '@web/state/host-platform';
import { selectTerminalAvailable, sessionAllows } from '@web/state/hosts';
import { selectEditableHosts } from '@web/state/favorites';
import { clientStore } from '@web/state/store';
import { focusSession } from '../composer-focus';
import { NEW_SESSION_KEYS, openNewSession } from '../NewSessionDialog';
import { useShellRequestHandler, type ShellRequestOf } from '../requests';
import { useShortcut } from '../shortcuts';
import { SlotBoundary } from '../SlotBoundary';
import { useQuickAsk } from './quick-ask';
import { QuickSwitcher } from './QuickSwitcher';
import { closeRemoveDialog, useRemoveDialog } from './remove-session';
import { renamePlaceFor, startRename } from './rename';
import { OPEN_SHELL_KEYS, openShellIn } from './session-shells';
import {
  NEW_TERMINAL_KEYS,
  OPEN_TERMINAL_KEYS,
  openNewTerminal,
  openTerminalPanel,
} from './session-terminal';

/*
 * The dialogs behind a menu entry open rarely: lazy chunks, not part of the start chunk (WP-63,
 * start-chunk budget `scripts/bundle-budget.ts`). The quick switcher stays eager (Ctrl+K, typed at
 * once).
 */
const ConversationsDialog = lazy(() =>
  import('./ConversationsDialog').then((module) => ({ default: module.ConversationsDialog })),
);
const SessionInfoDialog = lazy(() =>
  import('./SessionInfoDialog').then((module) => ({ default: module.SessionInfoDialog })),
);
const RemoveSessionDialog = lazy(() =>
  import('./RemoveSessionDialog').then((module) => ({ default: module.RemoveSessionDialog })),
);
const ArchiveCleanupDialog = lazy(() =>
  import('./ArchiveCleanupDialog').then((module) => ({ default: module.ArchiveCleanupDialog })),
);
/** WP-66: the popover of "Quick question…" (a side question from the sidebar). */
const QuickAskPopover = lazy(() =>
  import('./QuickAskPopover').then((module) => ({ default: module.QuickAskPopover })),
);

/** WP-70: the sign-in dialog of a profile and the output style of a session's project. */
const LoginDialog = lazy(() =>
  import('../login/LoginDialog').then((module) => ({ default: module.LoginDialog })),
);
const OutputStyleDialog = lazy(() =>
  import('../output-style/OutputStyleDialog').then((module) => ({ default: module.OutputStyleDialog })),
);

/** WP-119: the dialog of a favorite folder. */
const FavoriteDialog = lazy(() =>
  import('../favorites/FavoriteDialog').then((module) => ({ default: module.FavoriteDialog })),
);

/**
 * A lazy dialog: like the settings page it appears whole once its chunk is there (no fallback; the
 * opener keeps the focus until then, so the dialog still returns it on close). A failed chunk shows
 * the card of the SlotBoundary on top of the window instead of unmounting the app; a new request
 * (`resetKey`) tries again.
 */
function LazyDialog({ resetKey, children }: { resetKey: unknown; children: ReactNode }) {
  return (
    <SlotBoundary resetKey={resetKey} className="fixed inset-x-0 top-16 z-50">
      <Suspense fallback={null}>{children}</Suspense>
    </SlotBoundary>
  );
}

function sessionExists(sessionKey: string): boolean {
  return selectSummary(clientStore.getState(), sessionKey) !== null;
}

/**
 * Window-wide navigation parts (mounted by the AppShell while the shell stands): the handlers of
 * the shell request channel `renameTitle`, `conversations`, `sessionInfo`, `quickSwitcher`
 * (WP-30 §4.14 C – e.g. `/rename`, `/resume`, `/status` of WP-37), the shortcuts Ctrl+K and F2
 * (ADR-118) and the dialogs they open. WP-63: "Remove from Parallax…" and "Clean up archive…"
 * (`remove-session.ts`); WP-66: the popover of "Quick question…" (`quick-ask.ts`); WP-70: `login`
 * (sign in a profile, one dialog at a time – a new request mounts it anew and starts again) and
 * `outputStyle`; every dialog except the quick switcher is a lazy chunk. WP-119: `favorite.edit` (the
 * dialog of a favorite folder; WP-128: also of a folder's look). WP-97: Alt+K opens the
 * default shell in the folder of the selected session (only this computer's sessions).
 */
export function NavigationLayer() {
  const [switcher, setSwitcher] = useState(false);
  const [conversations, setConversations] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const removeDialog = useRemoveDialog();
  const quickAsk = useQuickAsk();
  const [login, setLogin] = useState<{ request: ShellRequestOf<'login'>; n: number } | null>(null);
  const [outputStyle, setOutputStyle] = useState<string | null>(null);
  const [favorite, setFavorite] = useState<{ request: ShellRequestOf<'favorite.edit'>; n: number } | null>(
    null,
  );

  useShellRequestHandler('quickSwitcher', () => {
    setSwitcher(true);
    return true;
  });
  useShellRequestHandler('conversations', (request) => {
    if (!sessionExists(request.sessionKey)) return false;
    setConversations(request.sessionKey);
    return true;
  });
  useShellRequestHandler('sessionInfo', (request) => {
    if (!sessionExists(request.sessionKey)) return false;
    setInfo(request.sessionKey);
    return true;
  });
  useShellRequestHandler('login', (request) => {
    setLogin((current) => ({ request, n: (current?.n ?? 0) + 1 }));
    return true;
  });
  useShellRequestHandler('outputStyle', (request) => {
    if (!sessionExists(request.sessionKey)) return false;
    setOutputStyle(request.sessionKey);
    return true;
  });
  useShellRequestHandler('favorite.edit', (request) => {
    const editable = selectEditableHosts(clientStore.getState());
    const hostId = request.hostId ?? editable[0];
    if (hostId === undefined || !editable.includes(hostId)) return false;
    setFavorite((current) => ({ request: { ...request, hostId }, n: (current?.n ?? 0) + 1 }));
    return true;
  });
  useShellRequestHandler('renameTitle', (request) => {
    if (!sessionExists(request.sessionKey)) return false;
    startRename(request.sessionKey);
    return true;
  });

  // WP-167: "New session" and "To the message field" by key, from anywhere.
  useShortcut({
    id: 'navigation.newSession',
    keys: NEW_SESSION_KEYS,
    description: 'navigation.shortcuts.newSession',
    allowInInputs: true,
    run: () => {
      openNewSession();
      return true;
    },
  });
  useShortcut({
    id: 'navigation.messageField',
    keys: 'Alt+I',
    description: 'navigation.shortcuts.messageField',
    allowInInputs: true,
    run: () => {
      const key = getSelectedSession();
      if (key === null || !sessionExists(key)) return false;
      focusSession(key, { input: true });
      return true;
    },
  });
  useShortcut({
    id: 'navigation.quickSwitcher',
    keys: 'Mod+K',
    description: 'navigation.shortcuts.quickSwitcher',
    allowInInputs: true,
    run: () => {
      setSwitcher(true);
      return true;
    },
  });
  useShortcut({
    id: 'navigation.rename',
    keys: 'F2',
    description: 'navigation.shortcuts.rename',
    run: (event) => {
      // On a focused sidebar row: that row; otherwise the selected session (header first).
      const row = event.target instanceof Element ? event.target.closest('[data-session-row]') : null;
      const key = row?.getAttribute('data-session-row') ?? getSelectedSession();
      if (key === null || !sessionExists(key)) return false;
      startRename(key, row === null ? renamePlaceFor(key) : 'sidebar');
      return true;
    },
  });
  useShortcut({
    id: 'navigation.openShell',
    keys: OPEN_SHELL_KEYS,
    description: 'navigation.shortcuts.openShell',
    allowInInputs: true,
    run: (event) => {
      // WP-97: like F2 – a focused sidebar row, otherwise the selected session; only this computer's.
      const row = event.target instanceof Element ? event.target.closest('[data-session-row]') : null;
      const key = row?.getAttribute('data-session-row') ?? getSelectedSession();
      const summary = selectSummary(clientStore.getState(), key);
      if (key === null || summary === null || !sessionAllows(key, 'session.openShell')) return false;
      // WP-104: no shell windows on that computer (a Linux server).
      if (!getSessionCapabilities(key).shellWindow) return false;
      openShellIn(key, summary);
      return true;
    },
  });
  useShortcut({
    id: 'navigation.openTerminal',
    keys: OPEN_TERMINAL_KEYS,
    description: 'navigation.shortcuts.openTerminal',
    allowInInputs: true,
    run: (event) => {
      // WP-99: in the terminal → back to the message field; otherwise the terminal tab of the focused
      // row's or the selected session (only this computer's, only with a pseudo console).
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest('[data-session-row]') ?? null;
      const key = row?.getAttribute('data-session-row') ?? getSelectedSession();
      if (key === null || !selectTerminalAvailable(clientStore.getState(), key)) return false;
      if (target !== null && target.closest('[data-slot="terminal-panel"]') !== null) {
        focusSession(key, { input: true });
        return true;
      }
      openTerminalPanel(key);
      return true;
    },
  });
  useShortcut({
    id: 'navigation.newTerminal',
    keys: NEW_TERMINAL_KEYS,
    description: 'navigation.shortcuts.newTerminal',
    allowInInputs: true,
    run: (event) => {
      // WP-153: one more terminal with the default shell – for the focused row's or the selected session.
      const row = event.target instanceof Element ? event.target.closest('[data-session-row]') : null;
      const key = row?.getAttribute('data-session-row') ?? getSelectedSession();
      if (key === null || !selectTerminalAvailable(clientStore.getState(), key)) return false;
      openNewTerminal(key);
      return true;
    },
  });

  return (
    <>
      <QuickSwitcher open={switcher} onOpenChange={setSwitcher} />
      {conversations === null ? null : (
        <LazyDialog resetKey={conversations}>
          <ConversationsDialog
            sessionKey={conversations}
            onClose={() => {
              setConversations(null);
            }}
          />
        </LazyDialog>
      )}
      {info === null ? null : (
        <LazyDialog resetKey={info}>
          <SessionInfoDialog
            sessionKey={info}
            onClose={() => {
              setInfo(null);
            }}
          />
        </LazyDialog>
      )}
      {removeDialog === null ? null : (
        <LazyDialog resetKey={removeDialog}>
          {removeDialog.kind === 'session' ? (
            <RemoveSessionDialog
              key={removeDialog.sessionKey}
              sessionKey={removeDialog.sessionKey}
              onClose={closeRemoveDialog}
            />
          ) : (
            <ArchiveCleanupDialog onClose={closeRemoveDialog} />
          )}
        </LazyDialog>
      )}
      {login === null ? null : (
        <LazyDialog resetKey={login.n}>
          <LoginDialog
            key={login.n}
            hostId={login.request.hostId ?? LOCAL_HOST_ID}
            profileId={login.request.profileId}
            modal={login.request.modal === true}
            onClose={() => {
              setLogin(null);
            }}
          />
        </LazyDialog>
      )}
      {outputStyle === null ? null : (
        <LazyDialog resetKey={outputStyle}>
          <OutputStyleDialog
            sessionKey={outputStyle}
            onClose={() => {
              setOutputStyle(null);
            }}
          />
        </LazyDialog>
      )}
      {favorite === null ? null : (
        <LazyDialog resetKey={favorite.n}>
          <FavoriteDialog
            key={favorite.n}
            hostId={favorite.request.hostId ?? LOCAL_HOST_ID}
            path={favorite.request.path ?? null}
            bar={favorite.request.bar}
            onClose={() => {
              setFavorite(null);
            }}
          />
        </LazyDialog>
      )}
      {quickAsk === null || !sessionExists(quickAsk.sessionKey) ? null : (
        <LazyDialog resetKey={quickAsk.request}>
          <QuickAskPopover key={quickAsk.request} sessionKey={quickAsk.sessionKey} place={quickAsk.place} />
        </LazyDialog>
      )}
    </>
  );
}
