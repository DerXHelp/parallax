import { EthernetPortIcon, FolderGitIcon, FolderIcon } from 'lucide-react';
import { memo } from 'react';
import { LOCAL_HOST_ID, parseSessionKey } from '@shared/common';
import type { PermissionMode } from '@shared/common';
import type { ContextGauge, WorktreeRef } from '@shared/model';
import { useFormat, useT } from '@web/i18n';
import { sessionLine } from '@web/lib/activity';
import { sessionProjectPath } from '@web/lib/session-order';
import { sessionTitle } from '@web/lib/session-title';
import { cliVersionStatus, knownVersion } from '@web/lib/version';
import { worktreePorts, WORKTREE_PORT_ENV } from '@web/lib/worktree-ports';
import { useFavorite } from '@web/state/favorites';
import { useDisplayStatus, useHostState, useSummary } from '@web/state/hooks';
import { useHostLabels } from '@web/state/hosts';
import { Badge } from '@web/ui/badge';
import { Gauge } from '@web/ui/gauge';
import { StatusIcon } from '@web/ui/status-icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@web/ui/tooltip';
import { ContextCompactIcon, useContextTexts } from './context-display';
import { FavoriteIcon } from './favorites/FavoriteIcon';
import { HeaderPanelButtons, HeaderPanelMenuItems, useCompactHeader } from './header-panels';
import { HeaderTasks } from './header-tasks/HeaderTasks';
import { HostBadge } from './hosts/HostBadge';
import { ConsoleButton, useConsoleAccess } from './navigation/ConsoleButton';
import { RenameField } from './navigation/RenameField';
import { PathTail } from './navigation/PathTail';
import { showsRemoteInHeader } from './navigation/remote-control';
import { RemoteControlMenu } from './navigation/RemoteControlMenu';
import { startRename, useRenameHeader, useRenaming } from './navigation/rename';
import { SessionLineText, useSessionLineText } from './navigation/session-line';
import { SessionMenu } from './navigation/SessionMenu';

/**
 * Context fill as a compact, read-only meter (WP-63 §1.4): the bar runs up to the autocompact, the
 * color says "really full" (share of the model window), a symbol says "autocompact soon"; the
 * details and the source in the tooltip.
 */
function HeaderContext({ context }: { context: ContextGauge }) {
  const t = useT();
  const format = useFormat();
  const texts = useContextTexts(context);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-slot="header-context"
          data-compact-soon={texts.compactSoon === null ? undefined : 'true'}
          className="inline-flex items-center gap-1"
        >
          <Gauge
            value={texts.display.fill}
            level={texts.display.level}
            valueText={texts.short}
            valueLabel={texts.compactSoon === null ? texts.detail : `${texts.detail} · ${texts.compactSoon}`}
            label={t('shell.session.context')}
            barClassName="w-10"
            // WP-147: the value keeps the width of "100 %" – a new digit moves nothing.
            reserveText={format.percent(100)}
          />
          {texts.compactSoon === null ? null : <ContextCompactIcon />}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <span className="grid gap-0.5 tabular-nums">
          <span>{texts.detail}</span>
          {texts.compactSoon === null ? null : <span>{texts.compactSoon}</span>}
          <span className="text-muted-foreground">{texts.source}</span>
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Claude Code version of THIS session (Plan C.7: per session, the CLI updates itself; R3-01) – since
 * WP-147 only while it is older than the version the Agent SDK expects: a red badge that never
 * shrinks. A fitting version is in the session info (it is the same in almost every session).
 */
function HeaderCliVersion({ version, required }: { version: string; required: string | null }) {
  const t = useT();
  if (cliVersionStatus(version, required) !== 'too_old') return null;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <dt className="sr-only">{t('shell.session.cliVersionLabel')}</dt>
      <dd data-slot="header-cli-version" data-version-status="too_old">
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge variant="destructive" className="tabular-nums">
              {t('shell.session.cliVersionShort', { version })}
            </Badge>
          </TooltipTrigger>
          <TooltipContent>
            <span className="grid gap-0.5">
              <span className="font-medium">{t('shell.session.cliVersion', { version })}</span>
              <span className="text-muted-foreground">{t('shell.session.cliVersionHint')}</span>
              {required === null ? null : (
                <span className="text-destructive">{t('shell.session.cliTooOld', { required })}</span>
              )}
            </span>
          </TooltipContent>
        </Tooltip>
        {required === null ? null : (
          <span className="sr-only">{t('shell.session.cliTooOld', { required })}</span>
        )}
      </dd>
    </div>
  );
}

/**
 * WP-151: the port block of a live worktree (ADR-251) – five-digit ports, so the fact keeps its width; the
 * tooltip names `PARALLAX_WORKTREE_PORT`. Nothing without a block or once the worktree is removed.
 */
function HeaderPorts({ worktree }: { worktree: WorktreeRef | null }) {
  const t = useT();
  const ports = worktreePorts(worktree);
  if (ports === null) return null;
  const from = String(ports.from);
  const to = String(ports.to);
  return (
    <div className="hidden shrink-0 items-center gap-1 @xl/bar:flex">
      <dt className="sr-only">{t('shell.session.ports.label')}</dt>
      <dd data-slot="header-ports" className="flex">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex items-center gap-1 font-mono text-2xs tabular-nums">
              <EthernetPortIcon aria-hidden className="size-3 shrink-0" />
              {t('shell.session.ports.range', { from, to })}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <span className="grid gap-0.5">
              <span className="font-medium">{t('shell.session.ports.title', { from, to })}</span>
              <span className="text-muted-foreground font-mono">
                {t('shell.session.ports.variable', { variable: WORKTREE_PORT_ENV, port: from })}
              </span>
            </span>
          </TooltipContent>
        </Tooltip>
      </dd>
    </div>
  );
}

/** WP-147: a path fact – as wide as its text when there is room, 0 in the list's minimum width. */
const PATH_FACT_CLASS = 'grid min-w-0 grid-cols-[minmax(0,max-content)] items-center';

/**
 * WP-147: the permission mode is a fact of the header only while it differs from the session's normal
 * one (the profile's default, else "Manual") – and always for "Bypass permissions". The composer shows
 * and switches it in any case (ADR-042).
 */
export function showsPermissionMode(
  mode: PermissionMode | null,
  profileDefault: PermissionMode | null,
): boolean {
  if (mode === null) return false;
  return mode === 'bypassPermissions' || mode !== (profileDefault ?? 'default');
}

/**
 * WP-167: the room the session line claims before the paths get theirs – its text (symbol included), at most
 * 18 rem. A short line ("Thinking…") takes no more than it needs.
 */
export function lineBasis(text: string): string {
  return `min(18rem, ${String(text.length + 3)}ch)`;
}

/**
 * Header line of a session pane (ADR-042: status only – mode, model and context are operated in
 * the composer): status (icon + text), title, badges (queue count = the only queue display next
 * to the transcript, ADR-041; compacting, retrying, expired decisions) and the facts at a glance
 * (folder, actual permission mode – C.3 –, Claude Code version – C.7 –, context fill). Reads its own
 * summary (memo: the pane above does not re-render on summary changes, R1W-04).
 * Phase 2 (WP-35): the title is edited inline (double click, F2, `/rename`); the "…" session menu
 * sits next to the status line. Phase 3 (WP-58): the side panel buttons "Plan", "Files", "Tasks"
 * sit before the "…" – in a narrow bar they move into that menu (`data-compact`). WP-64: the
 * Remote Control icon with its own menu while the bridge is live or wanted. WP-65: the session line
 * (live sentence / turn summary) after the badges – not in a compact bar or a narrow window.
 *
 * WP-147 (ADR-301): the running and failed tasks as chips after the badges (`header-tasks/`) – they
 * claim their natural width, the session line up to 18 rem (WP-167), then what is left. Priority when space runs out (flex-shrink
 * 10^8 / 10^5 / 1): the paths shrink, then the chips go into "+N" and into a counter pill, the title shrinks
 * last (status text, session line and context hide by the width of the bar – container queries). Model and effort left the header (the
 * composer shows and switches them), the mode shows only when it differs from the normal one, the CLI
 * version only when it is too old; no fact changes its width when a number gains a digit.
 * WP-151: the port block of a worktree session as a fact after the folders (`HeaderPorts`).
 */
export const SessionHeader = memo(function SessionHeader({ sessionKey }: { sessionKey: string }) {
  const t = useT();
  const summary = useSummary(sessionKey);
  const status = useDisplayStatus(sessionKey);
  const hostId = parseSessionKey(sessionKey)?.hostId ?? LOCAL_HOST_ID;
  const hostState = useHostState(hostId);
  const favorite = useFavorite(hostId, summary === null ? null : sessionProjectPath(summary));
  // WP-80: a session of another computer names it (badge with its color and short name).
  const host = useHostLabels().get(hostId);
  useRenameHeader(sessionKey);
  const editing = useRenaming(sessionKey, 'header');
  const [compact, barRef] = useCompactHeader();
  // WP-153: the console button where the session's computer has a terminal or opens shell windows (WP-104).
  const consoleAccess = useConsoleAccess(sessionKey);
  // WP-65 §1.1: the sidebar's session line, after the badges while the bar is wide enough.
  const line = summary === null || status === null ? null : sessionLine(summary, status.kind);
  const lineText = useSessionLineText(line);
  // "Has a question: …", "Waiting for approval: …" and "3 questions in text: …" already say the status.
  const lineSaysStatus =
    !compact &&
    (line?.kind === 'decision' ||
      line?.kind === 'text-questions' ||
      (line?.kind === 'tool' && line.verb === 'awaiting'));
  if (summary === null) return null;
  const profileMode =
    hostState?.profiles.find((p) => p.id === summary.profileId)?.defaults.permissionMode ?? null;
  const cliVersion = knownVersion(summary.cliVersion);
  return (
    <div
      ref={barRef}
      data-slot="session-bar"
      data-compact={compact ? 'true' : undefined}
      // WP-147: what shows depends on the bar's own width (container queries), not on the window's.
      className="@container/bar flex h-9 shrink-0 items-center border-b"
    >
      <header
        data-slot="session-header"
        data-status={status?.kind}
        className="flex h-full min-w-0 flex-1 items-center gap-3 pr-2 pl-3"
      >
        {status === null ? null : <StatusIcon kind={status.kind} withTooltip className="shrink-0" />}
        {editing ? (
          <RenameField sessionKey={sessionKey} summary={summary} className="w-72 min-w-24 shrink" />
        ) : (
          // WP-147: the title gives way last (flex-shrink 1 against 10^5 for the task chips and 10^8 for the
          // paths – each shrinks only once the one before reached its minimum).
          <h1
            className="min-w-24 shrink truncate text-ui font-semibold"
            onDoubleClick={() => {
              startRename(sessionKey, 'header');
            }}
          >
            {sessionTitle(summary)}
          </h1>
        )}
        {status === null || lineSaysStatus ? null : (
          // The status icon already carries the text for screen readers (V1-12).
          <span
            aria-hidden
            data-slot="header-status"
            className="text-muted-foreground hidden shrink-0 text-xs @3xl/bar:inline"
          >
            {t(`status.${status.kind}`)}
          </span>
        )}
        {status?.badges.compacting === true ? (
          <Badge variant="info">{t('shell.badges.compacting')}</Badge>
        ) : null}
        {status?.badges.retrying === true ? (
          <Badge variant="warning">{t('shell.badges.retrying')}</Badge>
        ) : null}
        {status !== null && status.badges.queued > 0 ? (
          <Badge variant="outline" data-slot="header-queued">
            {t('shell.badges.queued', { count: status.badges.queued })}
          </Badge>
        ) : null}
        {status !== null && status.badges.expiredDecisions > 0 && status.kind !== 'needs-resume' ? (
          <Badge variant="warning">
            {t('shell.badges.expiredDecisions', { count: status.badges.expiredDecisions })}
          </Badge>
        ) : null}
        {/* WP-147: the running and failed tasks take the free width; WP-167: the session line goes before the
            paths. */}
        <HeaderTasks
          sessionKey={sessionKey}
          childrenBasis={compact || lineText === null ? undefined : lineBasis(lineText)}
        >
          {compact || line === null ? null : (
            // The whole text in the native tooltip.
            <span
              data-slot="header-line"
              title={lineText ?? undefined}
              className="hidden min-w-0 flex-1 text-xs @3xl/bar:flex"
            >
              <SessionLineText line={line} />
            </span>
          )}
        </HeaderTasks>
        {/*
          Only the paths shrink (with an ellipsis) – first of all (flex-shrink 10^8, see the title); every other
          fact keeps its width. WP-147: a path is a grid column `minmax(0, max-content)` – full width when there
          is room, nothing in the list's minimum width – so the list (no `min-w-0`) never gets narrower than its
          fixed facts and never runs over the buttons next to the header.
        */}
        <dl
          data-slot="header-facts"
          className="text-muted-foreground flex shrink-[100000000] items-center gap-3 text-xs whitespace-nowrap"
        >
          {host === undefined ? null : (
            <div className="flex shrink-0 items-center" data-slot="header-host">
              <dt className="sr-only">{t('hosts.session.label')}</dt>
              <dd className="flex">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex">
                      <HostBadge name={host.name} color={host.color} availability={host.availability} />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {host.availability === 'available'
                      ? t('hosts.session.host', { name: host.name })
                      : t('hosts.unavailable.row', {
                          name: host.name,
                          status: t(`hosts.status.${host.availability}`),
                        })}
                  </TooltipContent>
                </Tooltip>
              </dd>
            </div>
          )}
          <div data-slot="header-fact-path" className={PATH_FACT_CLASS}>
            <dt className="sr-only">{t('shell.session.cwd')}</dt>
            <dd className="flex min-w-0 overflow-hidden">
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* Shrinks with the pane (V1-04): the path never runs under the mode badge. */}
                  <span className="flex max-w-full min-w-0 items-center gap-1 font-mono text-2xs">
                    {favorite === null ? (
                      <FolderIcon aria-hidden className="size-3 shrink-0" />
                    ) : (
                      <>
                        {/* WP-119: the folder's favorite – the path stays. */}
                        <FavoriteIcon favorite={favorite.favorite} hostId={favorite.hostId} />
                        <span className="sr-only">
                          {t(favorite.pinned ? 'favorites.badge' : 'favorites.badgeIcon', {
                            name: favorite.name,
                          })}
                        </span>
                      </>
                    )}
                    {/* WP41-02: the project folder stays whole, the folder before it shrinks. */}
                    <PathTail path={summary.cwd} data-slot="header-path" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {favorite === null ? null : <span className="block font-medium">{favorite.name}</span>}
                  <span className="font-mono break-all">{summary.cwd}</span>
                </TooltipContent>
              </Tooltip>
            </dd>
          </div>
          {summary.workDir === null ? null : (
            <div data-slot="header-fact-path" className={PATH_FACT_CLASS}>
              <dt className="sr-only">{t('shell.session.workDir')}</dt>
              <dd className="flex min-w-0 overflow-hidden">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      data-slot="header-workdir"
                      className="flex max-w-full min-w-0 items-center gap-1 font-mono text-2xs"
                    >
                      <FolderGitIcon aria-hidden className="size-3 shrink-0" />
                      <PathTail path={summary.workDir} />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    <span className="block font-medium">{t('shell.session.workDirHint')}</span>
                    <span className="font-mono break-all">{summary.workDir}</span>
                  </TooltipContent>
                </Tooltip>
              </dd>
            </div>
          )}
          <HeaderPorts worktree={summary.worktree} />
          {/* WP-147: model and effort are the composer's (ADR-042); the mode only when it differs. */}
          {summary.permissionMode === null ||
          !showsPermissionMode(summary.permissionMode, profileMode) ? null : (
            <div className="flex shrink-0 items-center gap-1">
              <dt className="sr-only">{t('shell.session.permissionMode')}</dt>
              <dd data-slot="header-mode">
                <Badge variant={summary.permissionMode === 'bypassPermissions' ? 'destructive' : 'outline'}>
                  {t(`shell.permissionMode.${summary.permissionMode}`)}
                </Badge>
              </dd>
            </div>
          )}
          {cliVersion === null ? null : (
            <HeaderCliVersion
              version={cliVersion}
              required={knownVersion(hostState?.sdkClaudeCodeVersion ?? null)}
            />
          )}
          {summary.context === null ? null : (
            <div className="hidden shrink-0 items-center gap-1 @md/bar:flex">
              <dt className="sr-only">{t('shell.session.context')}</dt>
              <dd>
                <HeaderContext context={summary.context} />
              </dd>
            </div>
          )}
        </dl>
      </header>
      <div className="flex shrink-0 items-center gap-1 pr-2">
        {showsRemoteInHeader(summary.remoteControl) ? (
          <RemoteControlMenu sessionKey={sessionKey} summary={summary} />
        ) : null}
        {compact || (!consoleAccess.terminal && !consoleAccess.windows) ? null : (
          <ConsoleButton sessionKey={sessionKey} summary={summary} />
        )}
        {compact ? null : <HeaderPanelButtons sessionKey={sessionKey} />}
        <SessionMenu
          sessionKey={sessionKey}
          summary={summary}
          leading={compact ? <HeaderPanelMenuItems sessionKey={sessionKey} /> : undefined}
        />
      </div>
    </div>
  );
});
