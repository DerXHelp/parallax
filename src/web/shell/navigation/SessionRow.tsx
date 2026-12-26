import {
  ArchiveRestoreIcon,
  EllipsisIcon,
  GitBranchIcon,
  GitForkIcon,
  PencilLineIcon,
  PinIcon,
} from 'lucide-react';
import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type FocusEvent,
} from 'react';
import type { EffortLevel } from '@shared/common';
import {
  liveWorktree,
  type ContextGauge,
  type HostColor,
  type ProfileColor,
  type RunningTasks,
  type SessionSummary,
} from '@shared/model';
import type { DisplayStatusKind } from '@shared/status';
import { runningTaskTotal } from '@shared/tasks';
import { useFormat, useT } from '@web/i18n';
import { sessionLine } from '@web/lib/activity';
import { cn } from '@web/lib/cn';
import type { ContextLevel } from '@web/lib/context-display';
import { effectiveEffort } from '@web/lib/effort';
import { shortModelName } from '@web/lib/model-name';
import { sessionProjectPath } from '@web/lib/session-order';
import { sessionTitle } from '@web/lib/session-title';
import { cliVersionStatus, knownVersion } from '@web/lib/version';
import type { HostFavorite } from '@web/state/favorites';
import type { SummaryEntry } from '@web/state/hooks';
import type { HostAvailability } from '@web/state/hosts';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@web/ui/context-menu';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@web/ui/dropdown-menu';
import { IconButton } from '@web/ui/icon-button';
import { StatusIcon } from '@web/ui/status-icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@web/ui/tooltip';
import { ContextCompactIcon, useContextTexts } from '../context-display';
import { FavoriteIcon } from '../favorites/FavoriteIcon';
import { HostBadge } from '../hosts/HostBadge';
import { RunningCounts, useRunningWords } from '../running-tasks';
import { PathTail } from './PathTail';
import { PROFILE_BG } from './profile-colors';
import { RemoteControlIcon, showsRemoteInRow, useRemoteControlTexts } from './remote-control';
import { startRename, useRenaming } from './rename';
import { RenameField } from './RenameField';
import { LaterPromptBadge, ScheduleBadge, useLaterPromptTexts, useScheduledRunTexts } from './schedules';
import { SessionLineText, useSessionLineText } from './session-line';
import { sessionMenuCloseAutoFocus } from './after-menu';
import { SESSION_ACTIONS, sessionActions } from './session-actions';
import { runSessionCommand } from './session-commands';
import { SessionActionItems } from './SessionActionItems';

const LINE_FILL: Readonly<Record<ContextLevel, string>> = {
  normal: 'bg-foreground/30',
  warning: 'bg-warning',
  danger: 'bg-destructive',
};

const VALUE_TEXT: Readonly<Record<ContextLevel, string>> = {
  normal: 'text-muted-foreground',
  warning: 'text-warning font-medium',
  danger: 'text-destructive font-medium',
};

/**
 * Context fill of a row (WP-63 §1.4, WP-126 §2, `@web/lib/context-display`; WP-127: layout): the
 * visible percent sits at the right end of the last line – the same spot in every row, so the values
 * read as a column – and the fill is a hairline along the bottom of the row. Both run up to the
 * autocompact; the color weighs the model window (yellow from 50 % of it or shortly before the
 * autocompact, red from 90 % of it), a symbol in front of the value says "autocompact soon".
 * Inside the row button a `role="meter"` would be flattened into the button name – so a hidden line
 * plus the visible value, labelled "Context" for screen readers; the details are in the row's
 * tooltip.
 */
function RowContext({ context }: { context: ContextGauge }) {
  const t = useT();
  const texts = useContextTexts(context);
  const { level, fill } = texts.display;
  return (
    <span
      data-slot="row-context"
      data-level={level}
      data-compact-soon={texts.compactSoon === null ? undefined : 'true'}
      className="ml-auto flex shrink-0 items-center gap-1 pl-1.5"
    >
      <span className="sr-only">{t('navigation.row.context')}</span>
      {texts.compactSoon === null ? null : (
        <>
          <ContextCompactIcon className={level === 'normal' ? undefined : VALUE_TEXT[level]} />
          <span className="sr-only">{t('navigation.row.compactSoon')}</span>
        </>
      )}
      {/* Fixed width, right-aligned: "9 %" and "100 %" end at the same spot. */}
      <span className={cn('min-w-8 text-right tabular-nums', VALUE_TEXT[level])}>{texts.short}</span>
      {/* The hairline: along the bottom of the row button (its positioned box), from below the
          title to the right padding. */}
      <span
        aria-hidden
        data-slot="row-context-line"
        className="bg-muted absolute right-2 bottom-0 left-8 h-0.5 overflow-hidden rounded-full"
      >
        <span
          className={cn('absolute inset-y-0 left-0 rounded-full', LINE_FILL[level])}
          style={{ width: `${String(fill)}%` }}
        />
      </span>
    </span>
  );
}

/** Quiet "·" between the parts of the last line (decorative). */
function Dot() {
  return (
    <span aria-hidden className="shrink-0 opacity-60">
      ·
    </span>
  );
}

/** Context line of the row's tooltip (WP-63 §1.4). */
function RowContextDetail({ context }: { context: ContextGauge }) {
  const t = useT();
  const texts = useContextTexts(context);
  return (
    <span data-slot="row-context-detail" className="text-muted-foreground tabular-nums">
      {t('navigation.row.context')}: {texts.detail}
      {texts.compactSoon === null ? null : <span className="block">{texts.compactSoon}</span>}
    </span>
  );
}

/** WP-64: Remote Control in line 1 (quiet when connected, muted while connecting, warning on failure). */
function RowRemote({ remote }: { remote: SessionSummary['remoteControl'] }) {
  const { status } = useRemoteControlTexts(remote);
  return (
    <span data-slot="row-remote" data-remote-state={remote.state} className="flex shrink-0 items-center">
      <RemoteControlIcon remote={remote} />
      <span className="sr-only">{status}</span>
    </span>
  );
}

/** WP-64: Remote Control line of the row's tooltip (status and the readable error). */
function RowRemoteDetail({ remote }: { remote: SessionSummary['remoteControl'] }) {
  const { status, error } = useRemoteControlTexts(remote);
  return (
    <span data-slot="row-remote-detail" className="text-muted-foreground">
      {status}
      {error === null ? null : <span className="text-warning block">{error}</span>}
    </span>
  );
}

/**
 * WP-71: "Running now" of the row's tooltip – its own chunk (start bundle, §1.5), loaded once a row
 * shows running tasks, so the tooltip has it at hand. A failed load leaves the section out.
 */
let detailChunk: Promise<{ default: ComponentType<{ tasks: RunningTasks; more: number }> }> | null = null;
function loadRowTasksDetail() {
  detailChunk ??= import('./RowTasksDetail').then(
    (module) => ({ default: module.RowTasksDetail }),
    () => ({ default: () => null }),
  );
  return detailChunk;
}
const RowTasksDetail = lazy(loadRowTasksDetail);

/** Counters above this show as "9+" – the row stays narrow. */
const ROW_COUNTER_MAX = 9;

/**
 * Branch of the row's last line. WP-115 (ADR-250): a worktree session marks its branch with the
 * worktree symbol (the group header names the main repository) – the live branch when known, else
 * the worktree's own. WP-117 (CR5): a removed worktree is a plain row of its repository's group.
 */
function rowBranch(summary: SessionSummary): string | null {
  return summary.gitBranch ?? liveWorktree(summary.worktree)?.branch ?? null;
}

function RowBranch({ summary }: { summary: SessionSummary }) {
  const t = useT();
  const live = liveWorktree(summary.worktree);
  const branch = rowBranch(summary);
  if (branch === null) return null;
  const worktree = live !== null;
  const Icon = worktree ? GitForkIcon : GitBranchIcon;
  return (
    <span
      data-slot="row-branch"
      data-worktree={worktree || undefined}
      className="flex min-w-10 shrink-[100000] items-center gap-0.5"
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="sr-only">
        {t(worktree ? 'navigation.row.worktreeBranch' : 'navigation.row.branch')}
      </span>
      <span className="truncate">{branch}</span>
    </span>
  );
}

/**
 * WP-71: what runs, next to the title – agent symbol + number, terminal symbol + number, the rest;
 * not clickable (the row is the button), named in words for screen readers.
 */
function RowTasks({ tasks }: { tasks: RunningTasks }) {
  const t = useT();
  const words = useRunningWords(tasks);
  useEffect(() => {
    void loadRowTasksDetail();
  }, []);
  return (
    <span data-slot="row-tasks" className="text-status-working flex shrink-0 items-center text-2xs">
      <RunningCounts counts={tasks} max={ROW_COUNTER_MAX} />
      <span className="sr-only">{t('navigation.running.label', { list: words })}</span>
    </span>
  );
}

/**
 * Only primitives and stable references (R1W-05): `entry` keeps its identity while its summary is
 * unchanged (hooks.ts), so a `summary.upsert` re-renders just that row.
 */
export interface SessionRowProps {
  entry: SummaryEntry;
  statusKind: DisplayStatusKind;
  unread: boolean;
  now: number;
  selected: boolean;
  /** Roving tabindex (V1-11): exactly one row of the list is a tab stop. */
  tabStop: boolean;
  profileColor: ProfileColor | null;
  profileName: string | null;
  /** WP-63 §1.1: effort default of the profile (shown when the session has no own value). */
  profileEffort?: EffortLevel | null;
  /** Minimum CLI of the SDK (`host.state.sdkClaudeCodeVersion`) for the version rule C.7. */
  requiredCli: string | null;
  /** Line 2 starts with the path (false in the grouped view: the group header names the folder). */
  showPath: boolean;
  onSelect: (sessionKey: string) => void;
  /**
   * WP-80: name and color of the session's computer – set for another computer's session while
   * other computers are part of the window (badge in line 1); null otherwise.
   */
  hostName?: string | null;
  hostColor?: HostColor | null;
  /** WP-80: whether the session's computer can be used now; otherwise the row is grey. */
  hostAvailability?: HostAvailability;
  /** WP-80: the badge in line 1 (false while the sidebar groups by computer: the group names it). */
  showHostBadge?: boolean;
  /**
   * WP-119: the favorite the session's folder is – its icon in the last line, below the status icon
   * (null in the grouped view: the group header shows it).
   */
  favorite?: HostFavorite | null;
  /**
   * WP-160: the name of the plan a run belongs to (`summary.scheduledRun`) – null for a deleted plan or
   * a computer whose plans are not known (the badge then names only the due time).
   */
  scheduleName?: string | null;
}

/**
 * Sidebar entry (Plan "Sidebar"): line 1 status icon (+ text for screen readers), title,
 * pin, relative time, unread dot (its place kept in every row, WP-127); WP-65: then the quiet session
 * line (live sentence / turn summary, `@web/lib/activity`) when there is one; last line: the last two
 * path segments (the last one never cut first, WP41-02) · ⎇ branch · short model name, the context
 * value at the right end and its fill as a hairline along the bottom (WP-127). Profile color stripe
 * on the left, details in the tooltip. WP-71: a working, starting or background session turns its
 * status icon slowly (WP-126 §3; motion-safe) and shows what runs (agents, shells, the rest) next to
 * the title and in the tooltip – from `summary.runningTasks`, so a text delta never re-renders a row. Right click (or
 * Shift+F10) opens the context menu; the "…" button (on hover/focus) the same actions. Double
 * click on the title or F2 edits it inline.
 */
export const SessionRow = memo(function SessionRow({
  entry,
  statusKind,
  unread,
  now,
  selected,
  tabStop,
  profileColor,
  profileName,
  profileEffort = null,
  requiredCli,
  showPath,
  onSelect,
  hostName = null,
  hostColor = null,
  hostAvailability = 'available',
  showHostBadge = true,
  favorite = null,
  scheduleName = null,
}: SessionRowProps) {
  const t = useT();
  const format = useFormat();
  const { summary, sessionKey } = entry;
  const editing = useRenaming(sessionKey, 'sidebar');
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tooltip, setTooltip] = useState(false);
  const onMenuCloseAutoFocus = useMemo(() => sessionMenuCloseAutoFocus(sessionKey, 'sidebar'), [sessionKey]);

  const relative = format.relative(summary.lastActivityAt, now, 'narrow');
  const title = sessionTitle(summary);
  const cliVersion = knownVersion(summary.cliVersion);
  const model = shortModelName(summary.model ?? summary.modelSetting);
  const effort = effectiveEffort({ effort: summary.effort, profileEffort });
  const branch = rowBranch(summary);
  const showActions = !editing && (hovered || focusWithin || menuOpen || contextOpen);
  // WP-65 §1.1: live sentence while working, turn summary afterwards (null = nothing to say).
  const line = useMemo(() => sessionLine(summary, statusKind), [summary, statusKind]);
  const lineText = useSessionLineText(line);
  // WP-160 (§4.8): a run of a plan – "Scheduled · 09:00" in the last line, plan and due time in the tooltip.
  const scheduled = useScheduledRunTexts(summary.scheduledRun, scheduleName, now);
  // WP-161: messages scheduled for later – "Message · 09:00", held ones as a problem.
  const later = useLaterPromptTexts(summary.laterPromptAt, summary.laterPromptsHeld, now);
  // WP-167: next to a badge with a time and the path there is no room for branch and model (tooltip, header).
  const crowded = showPath && (scheduled !== null || later !== null);
  const showModel = model !== null && !crowded;
  const showBranch = branch !== null && !crowded;
  const detailsAfterBadges = showPath || showBranch || showModel;
  const actions =
    contextOpen || menuOpen ? sessionActions(SESSION_ACTIONS, sessionKey, summary, 'sidebar') : [];
  const unavailable = hostAvailability !== 'available';
  const hostStatus =
    unavailable && hostName !== null
      ? t('hosts.unavailable.row', { name: hostName, status: t(`hosts.status.${hostAvailability}`) })
      : null;

  const onBlur = (event: FocusEvent<HTMLLIElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFocusWithin(false);
  };

  return (
    <ContextMenu onOpenChange={setContextOpen}>
      <ContextMenuTrigger asChild disabled={editing}>
        <li
          className="relative min-w-0"
          data-row={sessionKey}
          onPointerEnter={() => {
            setHovered(true);
          }}
          onPointerLeave={() => {
            setHovered(false);
          }}
          onFocus={() => {
            setFocusWithin(true);
          }}
          onBlur={onBlur}
        >
          {editing ? (
            <div className="py-1 pr-2 pl-1.5">
              <RenameField sessionKey={sessionKey} summary={summary} />
            </div>
          ) : null}
          {/* Closed while a menu of the row is open (the menus cover the same spot). */}
          <Tooltip
            open={tooltip && !menuOpen && !contextOpen}
            onOpenChange={setTooltip}
            disableHoverableContent
          >
            <TooltipTrigger asChild>
              <button
                type="button"
                hidden={editing}
                data-session-row={sessionKey}
                data-host-unavailable={unavailable ? hostAvailability : undefined}
                aria-current={selected ? 'true' : undefined}
                tabIndex={tabStop ? 0 : -1}
                onClick={() => {
                  onSelect(sessionKey);
                }}
                className={cn(
                  'hover:bg-sidebar-accent/70 focus-visible:ring-ring relative grid w-full gap-0.5 rounded-sm pt-1 pr-2 pb-1.5 pl-2.5 text-left outline-none focus-visible:ring-2',
                  selected && 'bg-sidebar-accent text-sidebar-accent-foreground',
                  // WP-80: a session whose computer cannot be used now is grey (it takes no commands).
                  unavailable && 'text-muted-foreground',
                )}
              >
                {profileColor === null ? null : (
                  <span
                    aria-hidden
                    className={cn('absolute inset-y-1 left-0.5 w-0.5 rounded-full', PROFILE_BG[profileColor])}
                  />
                )}
                <span className="flex h-5 min-w-0 items-center gap-2">
                  <StatusIcon kind={statusKind} calm className="shrink-0" />
                  <span
                    data-slot="row-title"
                    className={cn('min-w-0 flex-1 truncate', unread && 'font-semibold')}
                    onDoubleClick={(event) => {
                      event.preventDefault();
                      startRename(sessionKey, 'sidebar');
                    }}
                  >
                    {title}
                  </span>
                  {summary.runningTasks === null ? null : <RowTasks tasks={summary.runningTasks} />}
                  {/* WP-77/80: an unsent draft waits in the input field of this session. */}
                  {summary.hasDraft ? (
                    <span data-slot="row-draft" className="text-muted-foreground shrink-0">
                      <PencilLineIcon aria-hidden className="size-3" />
                      <span className="sr-only">{t('navigation.row.draft')}</span>
                    </span>
                  ) : null}
                  {!showHostBadge || hostName === null || hostColor === null ? null : (
                    <HostBadge name={hostName} color={hostColor} availability={hostAvailability} />
                  )}
                  {hostStatus === null ? null : <span className="sr-only">{hostStatus}</span>}
                  {showsRemoteInRow(summary.remoteControl) ? (
                    <RowRemote remote={summary.remoteControl} />
                  ) : null}
                  {summary.pinned ? (
                    <span data-slot="row-pinned" className="text-muted-foreground shrink-0">
                      <PinIcon aria-hidden className="size-3" />
                      <span className="sr-only">{t('shell.sidebar.pinned')}</span>
                    </span>
                  ) : null}
                  {/* While the "…" button shows, it covers time and unread dot (opacity keeps them
                      in the accessible name of the row). */}
                  <span
                    className={cn(
                      'text-muted-foreground shrink-0 text-2xs tabular-nums',
                      showActions && 'opacity-0',
                    )}
                  >
                    {relative}
                  </span>
                  {/* WP-127: the dot's place is kept in every row, so the times end at the same spot. */}
                  <span
                    data-slot={unread ? 'row-unread' : undefined}
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      unread && 'bg-brand',
                      showActions && 'opacity-0',
                    )}
                  >
                    {unread ? <span className="sr-only">{t('shell.sidebar.unread')}</span> : null}
                  </span>
                </span>
                {line === null ? null : (
                  <span className="flex h-4 min-w-0 items-center pl-5.5 text-2xs">
                    <SessionLineText line={line} />
                  </span>
                )}
                <span
                  data-slot="row-details"
                  className={cn(
                    'text-muted-foreground flex h-4 min-w-0 items-center gap-1.5 text-2xs',
                    favorite === null && 'pl-5.5',
                  )}
                >
                  {favorite === null ? null : (
                    <>
                      {/* Below the status icon, as wide as the indent of the other rows. */}
                      <FavoriteIcon
                        favorite={favorite.favorite}
                        hostId={favorite.hostId}
                        className="mr-0.5"
                      />
                      <span className="sr-only">
                        {t(favorite.pinned ? 'favorites.badge' : 'favorites.badgeIcon', {
                          name: favorite.name,
                        })}
                      </span>
                    </>
                  )}
                  {scheduled === null ? null : <ScheduleBadge text={scheduled.badge} />}
                  {scheduled !== null && (later !== null || detailsAfterBadges) ? <Dot /> : null}
                  {later === null ? null : <LaterPromptBadge texts={later} />}
                  {later !== null && detailsAfterBadges ? <Dot /> : null}
                  {/* Grouped: the group header names the folder. Path and branch shrink before the badges (a fraction
                      of a pixel already cuts a badge, hence the weights), the model stays;
                      in the path the folder before the project folder gives way first (WP41-02).
                      WP-127: the effort is in the tooltip and the session header only – in the row it
                      showed for some sessions and not for others. */}
                  {showPath ? (
                    <PathTail
                      path={sessionProjectPath(summary)}
                      data-slot="row-path"
                      className="min-w-10 shrink-[100000000]"
                    />
                  ) : null}
                  {showPath && showBranch ? <Dot /> : null}
                  {showBranch ? <RowBranch summary={summary} /> : null}
                  {showModel && (showBranch || showPath) ? <Dot /> : null}
                  {!showModel ? null : (
                    <span data-slot="row-model" className="max-w-20 shrink-0 truncate">
                      <span className="sr-only">{t('navigation.row.model')}</span>
                      {model}
                    </span>
                  )}
                  {summary.context === null || summary.archived ? null : (
                    <RowContext context={summary.context} />
                  )}
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" align="start" className="max-w-96">
              <div className="grid gap-0.5">
                <span className="font-medium">{title}</span>
                <span>{t(`status.${statusKind}`)}</span>
                {hostStatus === null ? null : (
                  <span data-slot="row-host-status" className="text-warning">
                    {hostStatus}
                  </span>
                )}
                {lineText === null ? null : <span className="break-words">{lineText}</span>}
                {scheduled === null ? null : (
                  <span data-slot="row-scheduled-detail" className="text-muted-foreground">
                    {scheduled.detail}
                  </span>
                )}
                {later === null
                  ? null
                  : later.details.map((detail) => (
                      <span
                        key={detail.text}
                        data-slot="row-later-prompt-detail"
                        className={detail.held ? 'text-warning' : 'text-muted-foreground'}
                      >
                        {detail.text}
                      </span>
                    ))}
                {summary.runningTasks === null ? null : (
                  <Suspense fallback={null}>
                    <RowTasksDetail
                      tasks={summary.runningTasks}
                      more={runningTaskTotal(summary.runningTasks) - summary.runningTasks.items.length}
                    />
                  </Suspense>
                )}
                {favorite === null ? null : (
                  <span data-slot="row-favorite" className="text-muted-foreground">
                    {t(favorite.pinned ? 'favorites.badge' : 'favorites.badgeIcon', { name: favorite.name })}
                  </span>
                )}
                <span className="text-muted-foreground font-mono break-all">{summary.cwd}</span>
                {liveWorktree(summary.worktree) === null ? null : (
                  <span data-slot="row-worktree-detail" className="text-muted-foreground break-all">
                    {t('navigation.row.worktreeOf', { repo: summary.worktree?.repoRoot ?? '' })}
                  </span>
                )}
                {summary.gitBranch === null ? null : (
                  <span className="text-muted-foreground">
                    {t('navigation.row.branch')}: {summary.gitBranch}
                  </span>
                )}
                {profileName === null ? null : (
                  <span className="text-muted-foreground">
                    {t('shell.session.profile')}: {profileName}
                  </span>
                )}
                {model === null ? null : (
                  <span className="text-muted-foreground">
                    {t('navigation.row.model')}: {model}
                    {effort === null ? null : (
                      <>
                        <span aria-hidden className="mx-1">
                          ·
                        </span>
                        {t(`shell.effortLevels.${effort}`)}
                      </>
                    )}
                  </span>
                )}
                {summary.context === null || summary.archived ? null : (
                  <RowContextDetail context={summary.context} />
                )}
                {showsRemoteInRow(summary.remoteControl) ? (
                  <RowRemoteDetail remote={summary.remoteControl} />
                ) : null}
                {cliVersion === null ? null : (
                  <span data-slot="row-cli-version" className="text-muted-foreground">
                    {t('shell.session.cliVersion', { version: cliVersion })}
                    {cliVersionStatus(cliVersion, requiredCli) === 'too_old' && requiredCli !== null ? (
                      <span className="text-destructive block">
                        {t('shell.session.cliTooOld', { required: requiredCli })}
                      </span>
                    ) : null}
                  </span>
                )}
                {summary.sessionId === null ? null : (
                  <span className="text-muted-foreground font-mono">
                    {t('shell.session.sessionId')}: {summary.sessionId}
                  </span>
                )}
              </div>
            </TooltipContent>
          </Tooltip>
          {summary.archived && !editing ? (
            // No tab stop (R4W-13: the list stays one tab stop); the keyboard restores through the
            // row's "…" menu or context menu.
            <IconButton
              label={t('navigation.actions.restore')}
              size="icon-xs"
              tabIndex={-1}
              data-action="restore"
              className="bg-sidebar-accent absolute right-1 bottom-1"
              onClick={() => {
                runSessionCommand(sessionKey, {
                  name: 'session.setArchived',
                  entryId: summary.entryId,
                  archived: false,
                });
              }}
            >
              <ArchiveRestoreIcon aria-hidden />
            </IconButton>
          ) : null}
          {showActions ? (
            <DropdownMenu onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <IconButton
                  label={t('navigation.row.actions', { title })}
                  size="icon-xs"
                  showTooltip={false}
                  data-slot="row-actions"
                  className="bg-sidebar-accent absolute top-1 right-1"
                >
                  <EllipsisIcon aria-hidden />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="right" onCloseAutoFocus={onMenuCloseAutoFocus}>
                <SessionActionItems actions={actions} kind="dropdown" />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </li>
      </ContextMenuTrigger>
      <ContextMenuContent
        aria-label={t('navigation.row.actions', { title })}
        onCloseAutoFocus={onMenuCloseAutoFocus}
        data-session-menu={sessionKey}
      >
        <SessionActionItems actions={actions} kind="context" />
      </ContextMenuContent>
    </ContextMenu>
  );
});
