import {
  AppWindowIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  ClipboardCopyIcon,
  ExternalLinkIcon,
  FolderOpenIcon,
  LinkIcon,
  FolderPlusIcon,
  MailDotIcon,
  MailOpenIcon,
  MessageCircleQuestionIcon,
  MessageSquareTextIcon,
  HistoryIcon,
  ImageIcon,
  InfoIcon,
  ListXIcon,
  LogInIcon,
  MoonIcon,
  PanelRightOpenIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SmartphoneIcon,
  SparklesIcon,
  SquareChevronRightIcon,
  SquareTerminalIcon,
  StarIcon,
  TerminalIcon,
  type LucideIcon,
} from 'lucide-react';
import { LOCAL_HOST_ID, parseSessionKey } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import type { CommandName } from '@shared/protocol';
import type { TranslationKey } from '@web/i18n';
import { sessionProjectPath } from '@web/lib/session-order';
import { openClaudeSessionUrl, openSessionWindow } from '@web/lib/windows';
import { errorPayloadOf } from '@web/state/connection';
import { selectCanEditFavorites, selectCanEditFolderIcons, selectFavorites } from '@web/state/favorites';
import { getSessionCapabilities, getSessionPaths } from '@web/state/host-platform';
import { selectSessionFeature, selectTerminalAvailable, sessionAllows } from '@web/state/hosts';
import { showErrorNotice } from '@web/state/notices';
import { clientStore } from '@web/state/store';
import { editFavorite, editFolderIcon } from '../favorites/favorite-requests';
import { requestShell } from '../requests';
import { runAfterMenu } from './after-menu';
import { isHandoffPending, openExternalConsole } from './handoff';
import { openQuickAsk } from './quick-ask';
import { copyRemoteLink, remoteLinkOf } from './remote-control';
import { startRenameAfterMenu, type RenamePlace } from './rename';
import { archiveSession, requestRemove } from './session-archive';
import {
  copyConsoleCommand,
  hasProcess,
  hostOfSession,
  isLocalSession,
  newSessionIn,
  openFolderInExplorer,
  runSessionCommand,
} from './session-commands';
import {
  defaultShell,
  OPEN_SHELL_KEYS,
  openShellIn,
  SHELL_LABELS,
  sessionShellChoices,
} from './session-shells';
import {
  continueInTerminal,
  OPEN_TERMINAL_KEYS,
  openTerminalPanel,
  showSessionTerminal,
} from './session-terminal';

// One address for the other areas and the tests; inside this folder the parts are imported directly (WP-167).
export { runAfterMenu, sessionMenuCloseAutoFocus } from './after-menu';
export { hasProcess, isLocalSession, newSessionIn, openFolderInExplorer } from './session-commands';
export { resetHostShells, useSessionShells } from './session-shells';
export {
  clearTerminalOpenRequest,
  clearTerminalTarget,
  openTerminalPanel,
  requestTerminalOpen,
  requestTerminalTarget,
  resetTerminalOpenRequests,
  resetTerminalTargets,
  showSessionTerminal,
  useTerminalOpenRequest,
  useTerminalTarget,
} from './session-terminal';
export type { TerminalOpenMode } from './session-terminal';

/**
 * The actions of one session (WP-35 §3, §8): one definition for the sidebar context menu, the "…"
 * menu of a row and the header menu. The server decides (architecture §5.2, WP-30 §4.12); the UI
 * only disables what cannot work and shows refusals as notices (`showErrorNotice`).
 */
export type SessionActionId =
  | 'rename'
  | 'pin'
  | 'openWindow'
  | 'openFolder'
  | 'newSessionHere'
  | 'sleep'
  | 'openExternal'
  | 'copyConsoleCommand'
  | 'archive'
  | 'conversations'
  | 'sessionInfo'
  /** WP-63 §1.3: remove from Parallax only (confirmation dialog; files stay). */
  | 'remove'
  /** WP-64: Remote Control on/off, open the claude.ai link, copy it. */
  | 'remoteControl'
  | 'openRemote'
  | 'copyRemoteLink'
  /** WP-65 §1.3: a new AI title from the conversation (also over an own title – asked for). */
  | 'regenerateTitle'
  /** WP-66: "Quick question…" – a side question in a popover at the row. */
  | 'quickAsk'
  /** WP-70: sign in the profile (only while Remote Control failed for the sign-in). */
  | 'signIn'
  /** WP-70: the output style of the project (small dialog). */
  | 'outputStyle'
  /** WP-97: cmd, PowerShell or Git Bash as a window in the session's folder (submenu). */
  | 'openShell'
  | 'openTerminal'
  /**
   * WP-105 (102e): "Continue in terminal" – `claude --resume` in the embedded terminal of the session's
   * computer; while it runs there (`summary.external.terminalId`) "Show terminal with claude".
   */
  | 'openInTerminal'
  /** WP-115 (F6): "Mark as unread" / "Mark as read" (`session.setUnread`, host `features.overview`). */
  | 'unread'
  /** WP-119: remember the session's folder as a favorite, or edit its favorite (dialog). */
  | 'favorite'
  /** WP-128: "Folder icon…" – a look of the session's folder without a tile in the bar (not for a favorite). */
  | 'folderIcon';

export type SessionActionSlot = SessionActionId | 'separator';

export interface SessionAction {
  id: SessionActionId;
  label: TranslationKey;
  icon: LucideIcon;
  /** Shortcut hint shown in the menu (registry syntax, e.g. `F2`). */
  shortcut?: string;
  disabled: boolean;
  run: () => void;
  /** WP-97: a submenu instead of one item (the action's own `run` opens the default choice). */
  children?: readonly SessionSubAction[];
}

/** One item of a submenu (WP-97: the shells of "Open shell in folder"). */
export interface SessionSubAction {
  id: string;
  label: TranslationKey;
  /** A quiet note after the label (e.g. "Default"). */
  badge?: TranslationKey;
  shortcut?: string;
  disabled: boolean;
  run: () => void;
}

/**
 * The one menu of a session (WP-167): the row's context menu, its "…" and the header's "…" show the same
 * entries in the same order, so a way learned in one place works in the others. First the question that
 * needs no switch, then what the session is called and tells about itself, its folder, its process, Remote
 * Control, and at the end what takes it out of the list.
 */
export const SESSION_ACTIONS: readonly SessionActionSlot[] = [
  'quickAsk',
  'separator',
  'rename',
  'regenerateTitle',
  'pin',
  'unread',
  'conversations',
  'sessionInfo',
  'outputStyle',
  'separator',
  'openWindow',
  'openFolder',
  'openTerminal',
  'openShell',
  'newSessionHere',
  'favorite',
  'folderIcon',
  'separator',
  'sleep',
  'openExternal',
  'openInTerminal',
  'copyConsoleCommand',
  'separator',
  'signIn',
  'remoteControl',
  'openRemote',
  'copyRemoteLink',
  'separator',
  'archive',
  'remove',
];

/**
 * WP-80 (WP-75 §4.4, ADR-208): the command behind an action that only the session's own computer
 * runs – visible programs on its desktop (Explorer, console), the console command (it holds the
 * profile's environment) and signing in. For a session of another computer these actions are left
 * out (`sessionAllows`), never just disabled.
 */
const ACTION_COMMANDS: Partial<Record<SessionActionId, CommandName>> = {
  openFolder: 'file.open',
  openShell: 'session.openShell',
  openExternal: 'session.openExternal',
  openInTerminal: 'session.openInTerminal',
  copyConsoleCommand: 'session.consoleCommand',
  signIn: 'profile.login',
};

function build(
  id: SessionActionId,
  sessionKey: string,
  summary: SessionSummary,
  place: RenamePlace,
): SessionAction | null {
  const command = ACTION_COMMANDS[id];
  if (command !== undefined && !sessionAllows(sessionKey, command)) return null;
  // WP-104: what the session's computer has on its desktop (all true on Windows).
  const capabilities = getSessionCapabilities(sessionKey);
  const entryId = summary.entryId;
  const external = summary.external !== null;
  const started = summary.sessionId !== null;
  switch (id) {
    case 'quickAsk':
      return {
        id,
        label: 'navigation.actions.quickAsk',
        icon: MessageCircleQuestionIcon,
        // The server refuses both (SESSION_ARCHIVED / SESSION_EXTERNAL); a dormant session starts.
        disabled: summary.archived || external,
        // After the menu closed: the popover then takes the focus and gives it back to the row.
        run: () => {
          runAfterMenu(sessionKey, () => {
            openQuickAsk(sessionKey, place);
          });
        },
      };
    case 'rename':
      return {
        id,
        label: 'navigation.actions.rename',
        icon: PencilIcon,
        shortcut: 'F2',
        disabled: false,
        // Menus only: the field opens once the menu has closed (rename.ts).
        run: () => {
          startRenameAfterMenu(sessionKey, place);
        },
      };
    case 'regenerateTitle':
      return {
        id,
        label: 'navigation.actions.regenerateTitle',
        icon: SparklesIcon,
        // Needs a conversation; the server refuses archived and external sessions as well.
        disabled: !started || external || summary.archived,
        run: () => {
          runSessionCommand(sessionKey, { name: 'session.regenerateTitle', entryId });
        },
      };
    case 'pin':
      return {
        id,
        label: summary.pinned ? 'navigation.actions.unpin' : 'navigation.actions.pin',
        icon: summary.pinned ? PinOffIcon : PinIcon,
        disabled: false,
        run: () => {
          runSessionCommand(sessionKey, { name: 'session.setPinned', entryId, pinned: !summary.pinned });
        },
      };
    case 'openWindow':
      return {
        id,
        label: 'navigation.actions.openWindow',
        icon: AppWindowIcon,
        // `#session=<entryId>` addresses the local host (state/selection.ts).
        disabled: !isLocalSession(sessionKey),
        run: () => {
          openSessionWindow(entryId);
        },
      };
    case 'openFolder':
      // Explorer opens on the session's computer: only this computer's sessions (ADR-144, ACTION_COMMANDS).
      // WP-104: left out without a file manager there; on Linux its name is not "Explorer".
      if (!capabilities.fileManager) return null;
      return {
        id,
        label:
          getSessionPaths(sessionKey).flavor === 'win32'
            ? 'navigation.actions.openFolder'
            : 'navigation.actions.openFolderFileManager',
        icon: FolderOpenIcon,
        disabled: false,
        run: () => {
          openFolderInExplorer(sessionKey, summary);
        },
      };
    case 'openShell': {
      // A window on the session's computer: only this computer's sessions (ACTION_COMMANDS).
      // WP-104: left out without shell windows there (`capabilities.shellWindow`).
      if (!capabilities.shellWindow) return null;
      const preferred = defaultShell(sessionKey);
      return {
        id,
        label: 'navigation.actions.openShell',
        icon: TerminalIcon,
        disabled: false,
        run: () => {
          openShellIn(sessionKey, summary, preferred);
        },
        // WP-104: the shells of the session's computer (its platform).
        children: sessionShellChoices(sessionKey).map((shell): SessionSubAction => {
          const item: SessionSubAction = {
            id: shell,
            label: SHELL_LABELS[shell],
            disabled: false,
            run: () => {
              openShellIn(sessionKey, summary, shell);
            },
          };
          return shell === preferred
            ? { ...item, badge: 'navigation.shells.default', shortcut: OPEN_SHELL_KEYS }
            : item;
        }),
      };
    }
    case 'openTerminal':
      // WP-99: a pseudo console on this computer – left out for other computers and without ConPTY.
      if (!selectTerminalAvailable(clientStore.getState(), sessionKey)) return null;
      return {
        id,
        label: 'navigation.actions.openTerminal',
        icon: PanelRightOpenIcon,
        shortcut: OPEN_TERMINAL_KEYS,
        disabled: false,
        // After the menu closed: the terminal takes the focus.
        run: () => {
          runAfterMenu(sessionKey, () => {
            openTerminalPanel(sessionKey);
          });
        },
      };
    case 'newSessionHere':
      return {
        id,
        label: 'navigation.actions.newSessionHere',
        icon: FolderPlusIcon,
        disabled: false,
        run: () => {
          newSessionIn(sessionProjectPath(summary), parseSessionKey(sessionKey)?.hostId ?? LOCAL_HOST_ID);
        },
      };
    case 'sleep':
      if (!hasProcess(summary)) return null;
      return {
        id,
        label: 'navigation.actions.sleep',
        icon: MoonIcon,
        // Never ends a running turn by accident: only an idle process.
        disabled: summary.status.runState !== 'idle',
        run: () => {
          runSessionCommand(sessionKey, { name: 'session.close', entryId });
        },
      };
    case 'openExternal':
      // WP-104: left out when the session's computer cannot open a console window (`externalConsole`).
      if (!capabilities.externalConsole) return null;
      return {
        id,
        label: 'navigation.actions.openExternal',
        icon: SquareTerminalIcon,
        disabled: !started || external || summary.archived || isHandoffPending(sessionKey),
        run: () => {
          // WP41-07: tracked – the composer sends nothing until the server answered.
          openExternalConsole(sessionKey, entryId).catch((error: unknown) => {
            showErrorNotice(errorPayloadOf(error), { sessionKey });
          });
        },
      };
    case 'openInTerminal': {
      // A pseudo console on the session's computer (`terminalAvailable`); left out otherwise.
      if (!selectTerminalAvailable(clientStore.getState(), sessionKey)) return null;
      const terminalId = summary.external?.terminalId ?? null;
      if (terminalId !== null) {
        return {
          id,
          label: 'navigation.console.showTerminal',
          icon: PanelRightOpenIcon,
          disabled: false,
          // After the menu closed: the terminal takes the focus.
          run: () => {
            runAfterMenu(sessionKey, () => {
              showSessionTerminal(sessionKey, terminalId);
            });
          },
        };
      }
      return {
        id,
        label: 'navigation.console.continueInTerminal',
        icon: SquareChevronRightIcon,
        disabled: !started || external || summary.archived || isHandoffPending(sessionKey),
        run: () => {
          continueInTerminal(sessionKey, entryId).catch((error: unknown) => {
            showErrorNotice(errorPayloadOf(error), { sessionKey });
          });
        },
      };
    }
    case 'copyConsoleCommand':
      return {
        id,
        label: 'navigation.actions.copyConsoleCommand',
        icon: ClipboardCopyIcon,
        disabled: !started,
        run: () => {
          copyConsoleCommand(sessionKey, summary);
        },
      };
    case 'archive':
      return {
        id,
        label: summary.archived ? 'navigation.actions.restore' : 'navigation.actions.archive',
        icon: summary.archived ? ArchiveRestoreIcon : ArchiveIcon,
        disabled: external,
        run: () => {
          archiveSession(sessionKey, summary);
        },
      };
    case 'conversations':
      return {
        id,
        label: 'navigation.actions.conversations',
        icon: HistoryIcon,
        disabled: false,
        run: () => {
          requestShell({ kind: 'conversations', sessionKey });
        },
      };
    case 'sessionInfo':
      return {
        id,
        label: 'navigation.actions.sessionInfo',
        icon: InfoIcon,
        disabled: false,
        run: () => {
          requestShell({ kind: 'sessionInfo', sessionKey });
        },
      };
    case 'outputStyle':
      return {
        id,
        label: 'navigation.actions.outputStyle',
        icon: MessageSquareTextIcon,
        // The server refuses both (SESSION_ARCHIVED / SESSION_EXTERNAL); a dormant session starts.
        disabled: summary.archived || external,
        run: () => {
          requestShell({ kind: 'outputStyle', sessionKey });
        },
      };
    case 'signIn': {
      if (summary.remoteControl.error?.code !== 'REMOTE_CONTROL_AUTH') return null;
      const hostId = parseSessionKey(sessionKey)?.hostId;
      return {
        id,
        label: 'navigation.actions.signIn',
        icon: LogInIcon,
        disabled: false,
        run: () => {
          requestShell({ kind: 'login', profileId: summary.profileId, hostId });
        },
      };
    }
    case 'remove':
      return {
        id,
        label: 'navigation.actions.remove',
        icon: ListXIcon,
        disabled: false,
        run: () => {
          requestRemove(sessionKey, summary);
        },
      };
    case 'unread': {
      // WP-115: only a computer that knows `session.setUnread`; archived and external sessions too.
      if (!selectSessionFeature(clientStore.getState(), sessionKey, 'overview')) return null;
      if (!sessionAllows(sessionKey, 'session.setUnread')) return null;
      const unread = summary.status.unread;
      return {
        id,
        label: unread ? 'navigation.actions.markRead' : 'navigation.actions.markUnread',
        icon: unread ? MailOpenIcon : MailDotIcon,
        disabled: false,
        run: () => {
          runSessionCommand(sessionKey, { name: 'session.setUnread', entryId, unread: !unread });
        },
      };
    }
    case 'favorite': {
      // WP-119: the project of the session (the repository of a worktree), on its computer.
      const state = clientStore.getState();
      const hostId = hostOfSession(sessionKey);
      if (!selectCanEditFavorites(state, hostId)) return null;
      const path = sessionProjectPath(summary);
      const look = selectFavorites(state).find(hostId, path);
      // WP-128: a folder with only a look becomes a favorite with that look.
      const favorite = look?.pinned === true ? look : null;
      return {
        id,
        label: favorite === null ? 'favorites.actions.add' : 'favorites.actions.edit',
        icon: StarIcon,
        disabled: false,
        // After the menu closed: the dialog gives the focus back to the row or the header.
        run: () => {
          runAfterMenu(sessionKey, () => {
            editFavorite(hostId, look?.favorite.path ?? path);
          });
        },
      };
    }
    case 'folderIcon': {
      // WP-128: only a folder that is no favorite (a favorite changes its look in its own dialog).
      const state = clientStore.getState();
      const hostId = hostOfSession(sessionKey);
      if (!selectCanEditFolderIcons(state, hostId)) return null;
      const path = sessionProjectPath(summary);
      const look = selectFavorites(state).find(hostId, path);
      if (look?.pinned === true) return null;
      return {
        id,
        label: look === null ? 'favorites.actions.icon' : 'favorites.actions.editIcon',
        icon: ImageIcon,
        disabled: false,
        run: () => {
          runAfterMenu(sessionKey, () => {
            editFolderIcon(hostId, look?.favorite.path ?? path);
          });
        },
      };
    }
    case 'remoteControl': {
      // WP-64: the wish – a running session switches at once, a dormant one at its next start.
      const on = summary.remoteControl.wanted;
      return {
        id,
        label: on ? 'navigation.actions.remoteOff' : 'navigation.actions.remoteOn',
        icon: SmartphoneIcon,
        // The server refuses both (SESSION_ARCHIVED / SESSION_EXTERNAL).
        disabled: summary.archived || external,
        run: () => {
          runSessionCommand(sessionKey, { name: 'session.setRemoteControl', entryId, enabled: !on });
        },
      };
    }
    case 'openRemote': {
      const url = remoteLinkOf(summary.remoteControl);
      if (url === null) return null;
      return {
        id,
        label: 'navigation.actions.openRemote',
        icon: ExternalLinkIcon,
        disabled: false,
        run: () => {
          openClaudeSessionUrl(url);
        },
      };
    }
    case 'copyRemoteLink': {
      const url = remoteLinkOf(summary.remoteControl);
      if (url === null) return null;
      return {
        id,
        label: 'navigation.actions.copyRemoteLink',
        icon: LinkIcon,
        disabled: false,
        run: () => {
          copyRemoteLink(url);
        },
      };
    }
  }
}

/** The actions of `slots` for this session; `null` = separator (never leading, trailing or doubled). */
export function sessionActions(
  slots: readonly SessionActionSlot[],
  sessionKey: string,
  summary: SessionSummary,
  place: RenamePlace,
): (SessionAction | null)[] {
  const result: (SessionAction | null)[] = [];
  for (const slot of slots) {
    if (slot === 'separator') {
      if (result.length > 0 && result.at(-1) !== null) result.push(null);
      continue;
    }
    const action = build(slot, sessionKey, summary, place);
    if (action !== null) result.push(action);
  }
  if (result.at(-1) === null) result.pop();
  return result;
}
