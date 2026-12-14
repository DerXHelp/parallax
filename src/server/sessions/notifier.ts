/**
 * Notification channel (WP-13 §3.5.15, A.9, architecture §5 "Präsenz"; Phase 2 ADR-109), pure and
 * table-tested: at most one channel per event.
 *
 * Channel: a focused + visible window shows the entry → nothing; another focused + visible window →
 * `in_app` there (`settings.notifications.focusedElsewhere 'in_app'`, default) or `system` to that
 * window (`'system'`); otherwise `system` to the last focused client – on a tie (also: never focused)
 * ADR-129 prefers clients that can show Web Notifications, then visible ones, then the most recently
 * connected (`notificationTarget`). "done" needs a turn of at least
 * `doneMinSeconds` when the target window is focused, any length otherwise. WP22-03/-15 (Plan A.9)
 * with native toasts available (`nativeAvailable`): a `system` target that cannot show Web
 * Notifications (presence `systemNotifications: false`) → a native Windows toast plus the in-app
 * hint in that window; no client at all → a native toast only. Without native toasts: as before
 * (nothing without a client). Which event: `notificationFor` (@shared/status).
 *
 * Settings filter (ADR-109): "Nicht stören" (`doNotDisturb`) or `events[kind].toast === false` → no
 * OS notification (neither `system` nor native): the chosen client gets the `in_app` hint instead,
 * without a client nothing. Sounds are the client's business (it applies `sound` + DND itself).
 *
 * WP41-04: `routeNotification` also says WHY (ChannelReason, TieBreak, settings filter) and `presenceSummary`
 * condenses the presence for the engine's one debug line per notification (no titles, no texts).
 *
 * WP-81 (ADR-211, WP-75 §4.6): the watcher of the controlling computer (`kind: 'relay'`) is never
 * part of the window logic (no `in_app`, not in the tie-break, never "viewing"). Where the channel
 * would show a native toast, `relayTarget` decides whether the user was last at the controlling
 * computer – the most recently focused window (also a closed one, `FocusHistory`) came through
 * remote access, or no window of this computer was focused since the watcher connected. Then the
 * watcher gets `notify{delivery:'system'}` instead of the local toast (the window keeps its in-app
 * hint); its server shows the toast with its own filters. While the watcher is the target, the
 * native channel counts as available even if this computer cannot toast (the toast is shown there).
 *
 * WP-112 (WP-110 §3.7): a session of a muted project (`notifications.mutedProjects`, `isProjectMuted`)
 * gets no notification at all – no toast, no Web Notification, no watcher toast and no in-app
 * `notify` (the window rings on every `notify`); status, counters and the unread mark stay.
 *
 * WP-164 (ADR-325): a session of a project hidden while presenting (`presentation.hiddenProjects` of
 * this host, `isProjectHiddenWhilePresenting`) is treated like a muted one (`isProjectSilenced`).
 */
import { LOCAL_HOST_ID, type ClientId, type EntryId } from '@shared/common';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  type Entry,
  type NotificationSettings,
  type PresentationSettings,
  type Settings,
} from '@shared/model';
import type { PathRules } from '@shared/paths';
import type { Notification } from '@shared/protocol';
import {
  DONE_NOTIFY_MIN_TURN_MS,
  deriveDisplayStatus,
  notificationFor,
  openDecisionCount,
  type NotificationKind,
  type StatusFacts,
} from '@shared/status';
import { HOST_PATH_RULES } from '../lib/paths';
import type { ClientPresence } from '../sync/ports';

export interface NotificationChannel {
  /** The window that gets the `notify` message; null = none (native toast only). */
  clientId: ClientId | null;
  delivery: Notification['delivery'];
  /** The server also shows a native Windows toast. */
  native: boolean;
  /** minDoneTurnMs for notificationFor. */
  minDoneTurnMs: number;
}

/** The parts of `settings.notifications` the channel choice needs. */
export interface ChannelRules {
  focusedElsewhere: NotificationSettings['focusedElsewhere'];
  /** "done" threshold for a focused target window (ms). */
  focusedDoneMinMs: number;
}

export const DEFAULT_CHANNEL_RULES: Readonly<ChannelRules> = Object.freeze({
  focusedElsewhere: 'in_app',
  focusedDoneMinMs: DONE_NOTIFY_MIN_TURN_MS,
});

/**
 * Why the channel went where it went (WP41-04, debug log):
 * - `viewing_focused` – a focused + visible window shows the entry → nothing;
 * - `focused_elsewhere` – another focused + visible window (the most recently focused of them);
 * - `last_focused` – no focused + visible window: the most recently focused client;
 * - `focus_tie` – same: several clients share the latest focus time → tie-break (TieBreak, ADR-129);
 * - `never_focused` – same: no client was ever focused → tie-break (TieBreak) if more than one;
 * - `no_client_native` – no client at all → native toast only;
 * - `no_client` – no client and no native toasts → nothing.
 */
export type ChannelReason =
  | 'viewing_focused'
  | 'focused_elsewhere'
  | 'last_focused'
  | 'focus_tie'
  | 'never_focused'
  | 'no_client_native'
  | 'no_client';

/**
 * Which stage of the target tie-break decided between clients with the same latest focus (also:
 * none ever focused) – ADR-129: (b) `notifications` – clients that can show Web Notifications
 * (`systemNotifications !== false`) first, (c) `visible` – visible ones first, (d) `connected` – the
 * most recently connected. null = no tie (one client had the latest focus).
 */
export type TieBreak = 'notifications' | 'visible' | 'connected';

/** chooseChannel plus its reason; `minDoneTurnMs` also when nothing is delivered (for the log). */
export interface ChannelChoice {
  channel: NotificationChannel | null;
  reason: ChannelReason;
  /** Only for `focus_tie`/`never_focused` with more than one candidate; otherwise null. */
  tieBreak: TieBreak | null;
  minDoneTurnMs: number;
}

function time(date: Date | null): number {
  return date === null ? Number.NEGATIVE_INFINITY : date.getTime();
}

/** WP-81: the watcher of the controlling computer (only over remote access, ADR-207). */
export function isRelay(client: ClientPresence): boolean {
  return client.kind === 'relay';
}

/** WP-81: the windows only – the watcher is never part of the window logic. */
export function windowClients(clients: readonly ClientPresence[]): readonly ClientPresence[] {
  return clients.some(isRelay) ? clients.filter((c) => !isRelay(c)) : clients;
}

/**
 * WP-81 (ADR-211): who had the focus last in this server run – also windows that are closed by now
 * (`presence()` only lists open connections). `relay` = the current watcher and when it first
 * connected in this server run (a reconnect with the same client id keeps the time).
 */
export interface FocusHistory {
  /** Latest focus of a window of this computer; null = none so far. */
  readonly local: Date | null;
  /** Latest focus of a window over remote access; null = none so far. */
  readonly remote: Date | null;
  readonly relay: { readonly clientId: ClientId; readonly since: Date } | null;
}

export const EMPTY_FOCUS_HISTORY: FocusHistory = Object.freeze({ local: null, remote: null, relay: null });

function later(a: Date | null, b: Date | null): Date | null {
  if (a === null) return b;
  if (b === null) return a;
  return b.getTime() > a.getTime() ? b : a;
}

/** The history after seeing `clients` (pure; unchanged history → the same object). */
export function observeFocus(history: FocusHistory, clients: readonly ClientPresence[]): FocusHistory {
  let { local, remote, relay } = history;
  for (const client of clients) {
    if (isRelay(client)) {
      if (relay?.clientId !== client.clientId)
        relay = { clientId: client.clientId, since: client.connectedAt };
    } else if (client.origin === 'remote') {
      remote = later(remote, client.lastFocusAt);
    } else {
      local = later(local, client.lastFocusAt);
    }
  }
  return local === history.local && remote === history.remote && relay === history.relay
    ? history
    : { local, remote, relay };
}

/**
 * Why the watcher gets the native toast (WP-81): `remote_focus` – the most recently focused window
 * came through remote access; `no_local_focus` – no window of this computer was focused since the
 * watcher connected (also: none ever).
 */
export type RelayReason = 'remote_focus' | 'no_local_focus';

export interface RelayTarget {
  clientId: ClientId;
  reason: RelayReason;
}

/** The watcher that gets the native toast instead of this computer, or null (no watcher, user here). */
export function relayTarget(clients: readonly ClientPresence[], history: FocusHistory): RelayTarget | null {
  const relay = clients.find(isRelay);
  if (relay === undefined) return null;
  const { local, remote } = history;
  if (remote !== null && (local === null || remote.getTime() > local.getTime())) {
    return { clientId: relay.clientId, reason: 'remote_focus' };
  }
  const since = history.relay?.clientId === relay.clientId ? history.relay.since : relay.connectedAt;
  if (local === null || local.getTime() < since.getTime()) {
    return { clientId: relay.clientId, reason: 'no_local_focus' };
  }
  return null;
}

/** The most recently connected of `clients` (the first one on equal times). */
function lastConnected(clients: readonly ClientPresence[]): ClientPresence | null {
  let best: ClientPresence | null = null;
  for (const client of clients) {
    if (best === null || client.connectedAt.getTime() > best.connectedAt.getTime()) best = client;
  }
  return best;
}

/**
 * Among focused + visible windows: the most recently focused (ties: most recently connected) –
 * unchanged by ADR-129.
 */
function lastFocusedWindow(windows: readonly ClientPresence[]): ClientPresence | null {
  const latest = Math.max(...windows.map((c) => time(c.lastFocusAt)));
  return lastConnected(windows.filter((c) => time(c.lastFocusAt) === latest));
}

interface TargetPick {
  client: ClientPresence;
  /** Several clients shared the latest focus time (also: none ever focused). */
  tie: boolean;
  tieBreak: TieBreak | null;
}

/** Keeps the preferred clients when the rule separates the group (some, not all, match). */
function prefer(
  group: readonly ClientPresence[],
  rule: (c: ClientPresence) => boolean,
): readonly ClientPresence[] {
  const preferred = group.filter(rule);
  return preferred.length > 0 && preferred.length < group.length ? preferred : group;
}

/**
 * The target without a focused + visible window (ADR-129): (a) the most recently focused client;
 * on a tie – also "never focused" – (b) Web Notifications possible before not, (c) visible before
 * hidden, (d) most recently connected. `tieBreak` names the stage that left one client.
 */
function notificationTarget(clients: readonly ClientPresence[]): TargetPick | null {
  if (clients.length === 0) return null;
  const latest = Math.max(...clients.map((c) => time(c.lastFocusAt)));
  let group: readonly ClientPresence[] = clients.filter((c) => time(c.lastFocusAt) === latest);
  const [only] = group;
  if (group.length === 1 && only !== undefined) return { client: only, tie: false, tieBreak: null };
  const stages: [TieBreak, (c: ClientPresence) => boolean][] = [
    ['notifications', (c) => c.presence.systemNotifications !== false],
    ['visible', (c) => c.presence.visible],
  ];
  for (const [stage, rule] of stages) {
    group = prefer(group, rule);
    const [single] = group;
    if (group.length === 1 && single !== undefined) return { client: single, tie: true, tieBreak: stage };
  }
  const connected = lastConnected(group);
  return connected === null ? null : { client: connected, tie: true, tieBreak: 'connected' };
}

/** `system` to `target` – or native + in_app when it cannot show Web Notifications (WP22-03/-15). */
function systemChannel(
  target: ClientPresence,
  nativeAvailable: boolean,
  minDoneTurnMs: number,
): NotificationChannel {
  if (nativeAvailable && target.presence.systemNotifications === false) {
    return { clientId: target.clientId, delivery: 'in_app', native: true, minDoneTurnMs };
  }
  return { clientId: target.clientId, delivery: 'system', native: false, minDoneTurnMs };
}

/**
 * The channel and why (see ChannelReason); a watcher in `clients` is ignored (WP-81). WP-160: `entryId`
 * null = a notice of the host without a session (`notify.schedule`) – no window "views" it, so the
 * check `viewing_focused` is skipped.
 */
export function chooseChannelWithReason(
  all: readonly ClientPresence[],
  entryId: EntryId | null,
  nativeAvailable = false,
  rules: ChannelRules = DEFAULT_CHANNEL_RULES,
): ChannelChoice {
  const clients = windowClients(all);
  const active = clients.filter((c) => c.presence.focused && c.presence.visible);
  if (entryId !== null && active.some((c) => c.presence.viewingEntryId === entryId)) {
    return {
      channel: null,
      reason: 'viewing_focused',
      tieBreak: null,
      minDoneTurnMs: rules.focusedDoneMinMs,
    };
  }
  const window = lastFocusedWindow(active);
  if (window !== null) {
    const minDoneTurnMs = rules.focusedDoneMinMs;
    const channel: NotificationChannel =
      rules.focusedElsewhere === 'system'
        ? systemChannel(window, nativeAvailable, minDoneTurnMs)
        : { clientId: window.clientId, delivery: 'in_app', native: false, minDoneTurnMs };
    return { channel, reason: 'focused_elsewhere', tieBreak: null, minDoneTurnMs };
  }
  const target = notificationTarget(clients);
  if (target === null) {
    return nativeAvailable
      ? {
          channel: { clientId: null, delivery: 'system', native: true, minDoneTurnMs: 0 },
          reason: 'no_client_native',
          tieBreak: null,
          minDoneTurnMs: 0,
        }
      : { channel: null, reason: 'no_client', tieBreak: null, minDoneTurnMs: 0 };
  }
  const reason: ChannelReason =
    target.client.lastFocusAt === null ? 'never_focused' : target.tie ? 'focus_tie' : 'last_focused';
  return {
    channel: systemChannel(target.client, nativeAvailable, 0),
    reason,
    tieBreak: target.tieBreak,
    minDoneTurnMs: 0,
  };
}

export function chooseChannel(
  clients: readonly ClientPresence[],
  entryId: EntryId,
  nativeAvailable = false,
  rules: ChannelRules = DEFAULT_CHANNEL_RULES,
): NotificationChannel | null {
  return chooseChannelWithReason(clients, entryId, nativeAvailable, rules).channel;
}

/** A window shows this entry visibly (presence) → no unread (ReduceStatusContext); never the watcher. */
export function isViewedByVisibleClient(clients: readonly ClientPresence[], entryId: EntryId): boolean {
  return clients.some((c) => !isRelay(c) && c.presence.visible && c.presence.viewingEntryId === entryId);
}

/** A focused + visible window shows this entry (ADR-105: such a session never falls asleep). */
export function isWatchedByFocusedClient(clients: readonly ClientPresence[], entryId: EntryId): boolean {
  return clients.some(
    (c) => !isRelay(c) && c.presence.focused && c.presence.visible && c.presence.viewingEntryId === entryId,
  );
}

export interface PlannedNotification {
  /** null = no window (native toast or watcher only). */
  clientId: ClientId | null;
  kind: NotificationKind;
  delivery: Notification['delivery'];
  native: boolean;
  /**
   * WP-81: the watcher of the controlling computer gets `notify{delivery:'system'}` instead of the
   * native toast (`native` is false then). Absent = no watcher involved.
   */
  relayClientId?: ClientId;
}

/**
 * The settings filter that turned an OS notification into the in-app hint (or into nothing);
 * `muted` (WP-112) = the session's project is muted (WP-164: or hidden while presenting) – nothing is
 * delivered.
 */
export type NotificationFilter = 'do_not_disturb' | 'toast_off' | 'muted';

/** WP-112: the project of an entry – its sidebar group, `worktree?.repoRoot ?? cwd`. */
export function projectOf(entry: Pick<Entry, 'cwd' | 'worktree'>): string {
  return entry.worktree?.repoRoot ?? entry.cwd;
}

/**
 * WP-112: the entry's project is in `notifications.mutedProjects` – compared with the path rules of
 * this host (Windows case-insensitive, POSIX exact; trailing separators do not count).
 */
export function isProjectMuted(
  entry: Pick<Entry, 'cwd' | 'worktree'>,
  mutedProjects: readonly string[],
  rules: PathRules = HOST_PATH_RULES,
): boolean {
  if (mutedProjects.length === 0) return false;
  const project = projectOf(entry);
  return mutedProjects.some((muted) => rules.equal(muted, project));
}

/**
 * WP-164 (ADR-325): presentation mode is on and hides the entry's project – one of this server's own
 * sessions (`hostId` LOCAL_HOST_ID), compared with the path rules of this host like `isProjectMuted`.
 */
export function isProjectHiddenWhilePresenting(
  entry: Pick<Entry, 'cwd' | 'worktree'>,
  presentation: PresentationSettings,
  rules: PathRules = HOST_PATH_RULES,
): boolean {
  if (!presentation.active || presentation.hiddenProjects.length === 0) return false;
  const project = projectOf(entry);
  return presentation.hiddenProjects.some(
    (hidden) => hidden.hostId === LOCAL_HOST_ID && rules.equal(hidden.path, project),
  );
}

/**
 * WP-164: the entry's project gets no notification at all – muted (WP-112) or hidden while presenting
 * (both take the path of `muted`: no toast, no sound, no watcher; status, counters and unread stay).
 */
export function isProjectSilenced(
  entry: Pick<Entry, 'cwd' | 'worktree'>,
  settings: Pick<Settings, 'notifications' | 'presentation'>,
  rules: PathRules = HOST_PATH_RULES,
): boolean {
  return (
    isProjectMuted(entry, settings.notifications.mutedProjects, rules) ||
    isProjectHiddenWhilePresenting(entry, settings.presentation, rules)
  );
}

/** One notification event: what is delivered (null = nothing) and why (WP41-04). */
export interface NotificationRoute {
  kind: NotificationKind;
  planned: PlannedNotification | null;
  reason: ChannelReason;
  tieBreak: TieBreak | null;
  filter: NotificationFilter | null;
  /** WP-81: why the watcher got the native toast; absent = it did not. */
  relay?: RelayReason;
}

/**
 * The route of the notification a status transition triggers, or null when it triggers none.
 * `notifications` = `settings.notifications` (ADR-109; default: the defaults of the settings schema).
 * `planned` is null when nothing is delivered (the focused window shows the entry, no client, or
 * the settings filter left nothing). `history` (WP-81): the focus history for the watcher; null =
 * the watcher is never chosen (older callers, tests). `turnStartedAt` (WP-159): when the entry last
 * went to `working` (the manager remembers it per entry) – the "questions in text" notification keeps
 * the minimum duration of "done" only for the turn that just ended.
 */
export function routeNotification(
  prev: StatusFacts,
  next: StatusFacts,
  now: Date,
  clients: readonly ClientPresence[],
  entryId: EntryId,
  nativeAvailable = false,
  notifications: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
  history: FocusHistory | null = null,
  muted = false,
  turnStartedAt: string | null = null,
): NotificationRoute | null {
  const relay = history === null ? null : relayTarget(clients, history);
  const choice = chooseChannelWithReason(clients, entryId, nativeAvailable || relay !== null, {
    focusedElsewhere: notifications.focusedElsewhere,
    focusedDoneMinMs: notifications.doneMinSeconds * 1000,
  });
  const kind = notificationFor(prev, next, now, { minDoneTurnMs: choice.minDoneTurnMs, turnStartedAt });
  return kind === null ? null : routeOfKind(kind, choice, relay, notifications, muted);
}

/**
 * WP-130 (ADR-274): the route of a message Claude addresses to the user (`PushNotification`, a file
 * sent unasked) – kind `message`, the same channel choice, filters and watcher as a status
 * transition (`routeNotification`); never null.
 */
export function routeMessageNotification(
  clients: readonly ClientPresence[],
  entryId: EntryId,
  nativeAvailable = false,
  notifications: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
  history: FocusHistory | null = null,
  muted = false,
): NotificationRoute {
  const relay = history === null ? null : relayTarget(clients, history);
  const choice = chooseChannelWithReason(clients, entryId, nativeAvailable || relay !== null, {
    focusedElsewhere: notifications.focusedElsewhere,
    focusedDoneMinMs: notifications.doneMinSeconds * 1000,
  });
  return routeOfKind('message', choice, relay, notifications, muted);
}

/**
 * WP-161 (§2 C): the route of a notice about a message scheduled for later of one session (it could not be
 * sent, or it was missed) – kind `error` (its toast switch, sound and "Do not disturb"), the channel
 * choice, filters and watcher of a session's notification; never null.
 */
export function routeLaterPromptNotice(
  clients: readonly ClientPresence[],
  entryId: EntryId,
  nativeAvailable = false,
  notifications: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
  history: FocusHistory | null = null,
  muted = false,
): NotificationRoute {
  const relay = history === null ? null : relayTarget(clients, history);
  const choice = chooseChannelWithReason(clients, entryId, nativeAvailable || relay !== null, {
    focusedElsewhere: notifications.focusedElsewhere,
    focusedDoneMinMs: notifications.doneMinSeconds * 1000,
  });
  return routeOfKind('error', choice, relay, notifications, muted);
}

/**
 * WP-160 (ADR-316): the route of a notice of the host about plans (`notify.schedule`) – no session behind
 * it (`entryId` null in the channel choice), the toast switch and "Do not disturb" of the event `error`,
 * the same watcher rule as a session's notification. Muted projects are filtered by the caller (the
 * scheduler knows the plans' folders); `planned.kind` is `error`.
 */
export function routeHostNotice(
  clients: readonly ClientPresence[],
  nativeAvailable = false,
  notifications: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
  history: FocusHistory | null = null,
): NotificationRoute {
  const relay = history === null ? null : relayTarget(clients, history);
  const choice = chooseChannelWithReason(clients, null, nativeAvailable || relay !== null, {
    focusedElsewhere: notifications.focusedElsewhere,
    focusedDoneMinMs: notifications.doneMinSeconds * 1000,
  });
  return routeOfKind('error', choice, relay, notifications, false);
}

/** Settings filter, watcher and channel for one notification of `kind` (both routes above). */
function routeOfKind(
  kind: NotificationKind,
  { channel, reason, tieBreak }: ChannelChoice,
  relay: RelayTarget | null,
  notifications: NotificationSettings,
  muted: boolean,
): NotificationRoute {
  // WP-112: a muted project gets nothing (neither toast nor sound nor the watcher's toast).
  if (muted) return { kind, planned: null, reason, tieBreak, filter: 'muted' };
  if (channel === null) return { kind, planned: null, reason, tieBreak, filter: null };
  const filter: NotificationFilter | null = notifications.doNotDisturb
    ? 'do_not_disturb'
    : notifications.events[kind].toast
      ? null
      : 'toast_off';
  if (filter !== null) {
    // No OS notification: the in-app hint in the chosen window only (none without a window).
    const planned: PlannedNotification | null =
      channel.clientId === null
        ? null
        : { clientId: channel.clientId, kind, delivery: 'in_app', native: false };
    return { kind, planned, reason, tieBreak, filter };
  }
  if (channel.native && relay !== null) {
    // WP-81: the toast appears where the user is – on the controlling computer.
    return {
      kind,
      planned: {
        clientId: channel.clientId,
        kind,
        delivery: channel.delivery,
        native: false,
        relayClientId: relay.clientId,
      },
      reason,
      tieBreak,
      filter: null,
      relay: relay.reason,
    };
  }
  return {
    kind,
    planned: { clientId: channel.clientId, kind, delivery: channel.delivery, native: channel.native },
    reason,
    tieBreak,
    filter: null,
  };
}

/** The notification a status transition triggers (channel + kind), or null (routeNotification). */
export function planNotification(
  prev: StatusFacts,
  next: StatusFacts,
  now: Date,
  clients: readonly ClientPresence[],
  entryId: EntryId,
  nativeAvailable = false,
  notifications: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
  history: FocusHistory | null = null,
  muted = false,
): PlannedNotification | null {
  return (
    routeNotification(prev, next, now, clients, entryId, nativeAvailable, notifications, history, muted)
      ?.planned ?? null
  );
}

/**
 * The delivered channel in one word: in-app hint, Web Notification, native toast (+ hint), the
 * watcher's toast on the controlling computer (+ hint, WP-81), nothing.
 */
export type RouteChannel =
  'in_app' | 'system' | 'native' | 'native_in_app' | 'relay' | 'relay_in_app' | 'none';

export function routeChannel(planned: PlannedNotification | null): RouteChannel {
  if (planned === null) return 'none';
  if (planned.relayClientId !== undefined) return planned.clientId === null ? 'relay' : 'relay_in_app';
  if (planned.native) return planned.clientId === null ? 'native' : 'native_in_app';
  return planned.delivery;
}

/** Presence of one client in the notification log line (no titles, no texts). */
export interface ClientPresenceSummary {
  clientId: ClientId;
  focused: boolean;
  visible: boolean;
  /** WP22-03; null = the client does not report it (treated as able). */
  systemNotifications: boolean | null;
  /** Shows the notified entry. */
  viewing: boolean;
  /** lastFocusAt is set (the hub remembers it per window across reconnects, ADR-129). */
  everFocused: boolean;
  /** Rank by connectedAt, 1 = most recently connected (the tie-break of the channel choice). */
  connectedRank: number;
  /** WP-81: a window of the controlling computer (through remote access). */
  remote: boolean;
}

/**
 * The presence condensed for the debug log line of a notification (WP41-04): the windows, and
 * whether a watcher is connected (WP-81; it is never one of the windows).
 */
export function presenceSummary(
  all: readonly ClientPresence[],
  entryId: EntryId,
): { count: number; clients: ClientPresenceSummary[]; relay: boolean } {
  const clients = windowClients(all);
  const byConnect = [...clients].sort((a, b) => b.connectedAt.getTime() - a.connectedAt.getTime());
  return {
    count: clients.length,
    clients: clients.map((c) => ({
      clientId: c.clientId,
      focused: c.presence.focused,
      visible: c.presence.visible,
      systemNotifications: c.presence.systemNotifications ?? null,
      viewing: c.presence.viewingEntryId === entryId,
      everFocused: c.lastFocusAt !== null,
      connectedRank: byConnect.indexOf(c) + 1,
      remote: c.origin === 'remote',
    })),
    relay: clients.length !== all.length,
  };
}

/** The last open decision is gone → clear the entry's notification (answered elsewhere). */
export function decisionsCleared(prev: StatusFacts, next: StatusFacts): boolean {
  return openDecisionCount(prev) > 0 && openDecisionCount(next) === 0;
}

/**
 * WP-159: the route reports "questions in text" – kind `question` raised by Parallax' detection (the
 * entry now shows `needs-text-reply`), not by Claude's question tool.
 */
export function isTextQuestionRoute(route: NotificationRoute, next: StatusFacts, now: Date): boolean {
  return route.kind === 'question' && deriveDisplayStatus(next, now).kind === 'needs-text-reply';
}

/**
 * WP-159: the last open "question in text" is gone (answered, dismissed, a new window) and no
 * decision is open → clear the entry's notification.
 */
export function textQuestionsCleared(prev: StatusFacts, next: StatusFacts): boolean {
  return prev.openTextQuestions > 0 && next.openTextQuestions === 0 && openDecisionCount(next) === 0;
}
