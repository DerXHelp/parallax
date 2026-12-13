import { ClockIcon, FolderOpenIcon, FolderSearchIcon, PlusIcon, StarIcon } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { LOCAL_HOST_ID, makeSessionKey, type HostId, type ProfileId } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { ProfileSummary, ProjectSettingsMap } from '@shared/model';
import type { Command } from '@shared/protocol';
import { useI18n } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { shortPath } from '@web/lib/path-display';
import { STORAGE_KEYS, readStorage, writeStorage } from '@web/lib/storage';
import { errorPayloadOf } from '@web/state/connection';
import { useCanEditFavorites, useFavorites, type HostFavorite } from '@web/state/favorites';
import { useHostPaths } from '@web/state/host-platform';
import { useConnectionStatus, useHostState, useSelectedSession, useSummaries } from '@web/state/hooks';
import { sendHostCommand, useHostLabels, type HostLabels } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import { Spinner } from '@web/ui/spinner';
import { editFavorite } from './favorites/favorite-requests';
import { FavoriteIcon } from './favorites/FavoriteIcon';
import { HostSelect } from './hosts/HostSelect';
import { FolderBrowser } from './new-session/FolderBrowser';
import { LoginButton, needsSignIn } from './login/LoginButton';
import { openSchedules, useCanCreateSchedule } from './navigation/schedules';
import { ProfileIssueText, profileErrors } from './new-session/profile-status';
import { ProfileSelect } from './new-session/ProfileSelect';
import { filterRecentProjects, recentProjects } from './new-session/recent-projects';
import { useWorktreeChoice } from './new-session/use-worktree-choice';
import { WorktreeFields } from './new-session/WorktreeFields';
import { gitErrorDetail } from './new-session/worktree-lib';
import { closeNewSession } from './NewSessionDialog';

/** Frames to wait for the new session's pane before giving up on focusing its message field. */
const FOCUS_FRAMES = 20;

const NO_PROJECTS: ProjectSettingsMap = Object.freeze({});

/**
 * Moves the focus into the message field of a session pane once it is rendered (after "Create
 * session" – a user action, so no focus stealing). The pane is `[data-session-key]`
 * (SessionPane); the composer slot's text area wins (WP-99: the terminal tab of the side panel has
 * text areas of its own – xterm's helper), else the first text area that is not a terminal's.
 */
export function focusSessionInput(sessionKey: string, frames = FOCUS_FRAMES): void {
  const attempt = (left: number) => {
    const pane = document.querySelector(`[data-session-key="${sessionKey}"]`);
    const input =
      pane?.querySelector<HTMLTextAreaElement>('[data-slot="composer"] textarea:not([disabled])') ??
      pane?.querySelector<HTMLTextAreaElement>('textarea:not([disabled]):not(.xterm-helper-textarea)');
    if (input !== null && input !== undefined) {
      input.focus();
      return;
    }
    if (left > 0) {
      requestAnimationFrame(() => {
        attempt(left - 1);
      });
    }
  };
  requestAnimationFrame(() => {
    attempt(frames);
  });
}

/**
 * A recent project's path in one line (V3-01): the parent part gives way first (ellipsis), the
 * folder name stays visible as long as it fits; the full path is in the button's `title`.
 */
function ProjectPath({ path }: { path: string }) {
  const short = shortPath(path, 3);
  const cut = Math.max(short.lastIndexOf('\\'), short.lastIndexOf('/'));
  const head = short.slice(0, cut + 1);
  const name = short.slice(cut + 1);
  return (
    <>
      {/* Two flex parts would read as two words: the name for assistive tech is the plain text. */}
      <span aria-hidden className="flex min-w-0 font-mono text-2xs">
        <span className="min-w-0 truncate">{head}</span>
        <span className="max-w-full shrink-0 truncate">{name}</span>
      </span>
      <span className="sr-only">{short}</span>
    </>
  );
}

/**
 * The profile shown as chosen: the explicit choice (or the pre-filled one) if it still exists,
 * else the host's default profile (Plan "Claude-Profile": the default is always pre-selected).
 */
export function chosenProfile(
  profiles: readonly ProfileSummary[],
  choice: ProfileId | null,
  defaultProfileId: ProfileId | null,
): ProfileSummary | null {
  return (
    profiles.find((profile) => profile.id === choice) ??
    profiles.find((profile) => profile.id === defaultProfileId) ??
    profiles[0] ??
    null
  );
}

/**
 * WP-80: the computer "New session" starts on – the pre-filled one, else the last used one, as long
 * as it is still part of the window; else this computer.
 */
export function initialHost(hosts: HostLabels, prefill: HostId | undefined): HostId {
  const known = (hostId: string | null | undefined): hostId is HostId =>
    hostId === LOCAL_HOST_ID || (typeof hostId === 'string' && hosts.get(hostId) !== undefined);
  if (known(prefill)) return prefill;
  const last = readStorage('local', STORAGE_KEYS.newSessionHost);
  return known(last) ? last : LOCAL_HOST_ID;
}

/**
 * "New session" (Plan "Neue Session", WP-36): project folder (typed, from the recent projects or
 * the folder browser) and profile (default pre-selected; profiles with error findings cannot be
 * picked) → `session.create {cwd, profileId}` with an explicit profile. Without a first prompt the
 * server creates a sleeping entry; the first message in the composer starts it. The new session
 * is selected and its message field focused. Unsafe paths (UNC, device, ADS …) are rejected
 * before sending (`@shared/paths`, with the rules of the chosen computer – WP-104: `/home/…` on a
 * Linux computer); server errors (CWD_NOT_FOUND …) are shown translated.
 * WP-80 (WP-75 §4.4): with other computers the computer comes first (last used pre-selected);
 * folder browser, profiles, default profile and recent folders come from it; switching the computer
 * clears a folder that came from the other one; the session key carries the chosen computer.
 * WP-114 (ADR-250): for a folder inside a git repository (`worktree.list`, only with
 * `HostState.features.git`) the optional switch "In its own worktree" (default: the project's
 * `worktreeDefault`) – a new branch or an existing worktree goes along as `session.create.worktree`;
 * git refusals (BRANCH_EXISTS, WORKTREE_EXISTS, GIT_FAILED …) show in the form with git's detail.
 * WP-119: the favorites of the chosen computer above the recent folders (a click fills folder and
 * profile); a star on a recent folder remembers it as a favorite.
 * WP-160 (§4.2): "Run regularly…" (only where the chosen computer has plans and lets this window create
 * one) closes the dialog and opens the form of a new plan with computer, folder, profile and whether
 * the session would start in a new worktree.
 */
export function NewSessionForm({
  initialCwd = '',
  initialProfileId,
  initialHostId,
  onCreated,
}: {
  initialCwd?: string;
  /** WP-80: pre-chosen computer ("New session here" of another computer); default: the last used one. */
  initialHostId?: HostId;
  /** Pre-selected profile ("New session in this project…"); default: the host's default profile. */
  initialProfileId?: ProfileId;
  /** After the session was created and selected (e.g. close the dialog). */
  onCreated?: (sessionKey: string) => void;
}) {
  const { t, tError } = useI18n();
  const inputId = useId();
  const hintId = useId();
  const profileId = useId();
  const profileLabelId = useId();
  const profileHintId = useId();
  const hostLabelId = useId();
  const hostHintId = useId();
  const hosts = useHostLabels();
  const [hostId, setHostId] = useState<HostId>(() => initialHost(hosts, initialHostId));
  const [cwd, setCwdValue] = useState(initialCwd);
  /** Computer the folder in the field belongs to (a switch clears a folder of the other one). */
  const [cwdHost, setCwdHost] = useState<HostId>(hostId);
  const [choice, setChoice] = useState<ProfileId | null>(initialProfileId ?? null);
  /** WP-119: the favorite that filled the form – its profile counts while its folder is in the field. */
  const [chosenFavorite, setChosenFavorite] = useState<HostFavorite | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const [pending, setPending] = useState(false);
  const [, select] = useSelectedSession();
  const entries = useSummaries();
  const hostState = useHostState(hostId);
  const rules = useHostPaths(hostId);
  const host = hosts.get(hostId);
  const hostUsable = host === undefined || host.availability === 'available';
  const online = useConnectionStatus(hostId) === 'open' && hostUsable;
  const setCwd = (value: string) => {
    setCwdValue(value);
    setCwdHost(hostId);
  };
  const chooseHost = (next: HostId) => {
    if (next === hostId) return;
    setHostId(next);
    // Profiles belong to a computer: its default applies again.
    setChoice(null);
    setChosenFavorite(null);
    setError(null);
    if (cwd.trim() !== '' && cwdHost !== next) setCwdValue('');
    setCwdHost(next);
  };
  const recent = useMemo(
    () =>
      recentProjects(
        entries.filter((entry) => entry.hostId === hostId),
        undefined,
        rules,
      ),
    [entries, hostId, rules],
  );
  const shownRecent = useMemo(() => filterRecentProjects(recent, cwd, rules), [recent, cwd, rules]);
  // WP-119: the favorites of the chosen computer (a click fills folder and profile) and their icons.
  const favorites = useFavorites();
  const ownFavorites = favorites.list.filter((item) => item.hostId === hostId);
  const canEditFavorites = useCanEditFavorites(hostId);
  const profiles = hostState?.profiles ?? [];
  const cwdKey = rules.key(cwd.trim());
  const ofFavorite = chosenFavorite !== null && rules.key(chosenFavorite.favorite.path) === cwdKey;
  const profile = chosenProfile(
    profiles,
    ofFavorite ? chosenFavorite.favorite.profileId : choice,
    hostState?.defaultProfileId ?? null,
  );
  const blocking = profile === null ? [] : profileErrors(profile);
  const typed = cwd.trim();
  const worktree = useWorktreeChoice({
    hostId,
    cwd: typed,
    enabled: hostState?.features.git === true && online && typed !== '' && rules.issue(typed) === null,
    projects: hostState?.settings.projects ?? NO_PROJECTS,
    rules,
  });
  const worktreeBlocks = worktree.waiting || worktree.request === null;
  const errorDetail = error === null ? null : gitErrorDetail(error);
  const canSchedule = useCanCreateSchedule(hostId);
  // WP-161 (§2 A): a computer with one-off plans – "Start later or regularly…" opens the form with
  // "Once" an hour ahead; an older one keeps "Run regularly…".
  const scheduleOnce = canSchedule && hostState?.features.schedulesV2 === true;

  const scheduleThis = () => {
    const draft = {
      ...(typed === '' ? {} : { cwd: typed }),
      ...(profile === null ? {} : { profileId: profile.id }),
      // A plan knows only "every run in a new worktree" – an existing worktree is no such choice.
      worktree: worktree.on && worktree.mode === 'new',
      ...(scheduleOnce ? { once: true } : {}),
    };
    // The dialog closes first and gives the focus back to where it was opened from; the plans' dialog
    // opens after that, so it returns the focus there, too (an inline form has nothing to close).
    flushSync(closeNewSession);
    setTimeout(() => {
      openSchedules({ hostId, draft });
    }, 0);
  };

  const submit = async () => {
    const value = cwd.trim();
    const request = worktree.request;
    if (value === '' || pending || profile === null || blocking.length > 0 || worktree.waiting) return;
    if (request === null) return;
    const issue = rules.issue(value);
    if (issue !== null) {
      setError(makeError('PATH_REJECTED', { reason: issue }));
      return;
    }
    setPending(true);
    setError(null);
    try {
      const command: Extract<Command, { name: 'session.create' }> = {
        name: 'session.create',
        cwd: value,
        profileId: profile.id,
        ...(request === undefined ? {} : { worktree: request }),
      };
      const result = await sendHostCommand(hostId, command);
      const sessionKey = makeSessionKey(hostId, result.entryId);
      writeStorage('local', STORAGE_KEYS.newSessionHost, hostId === LOCAL_HOST_ID ? null : hostId);
      select(sessionKey);
      setCwd('');
      onCreated?.(sessionKey);
      focusSessionInput(sessionKey);
    } catch (caught) {
      setError(errorPayloadOf(caught));
    } finally {
      setPending(false);
    }
  };

  const defaults = profile?.defaults ?? { model: null, permissionMode: null, effort: null };
  const defaultParts: string[] = [];
  if (defaults.model !== null)
    defaultParts.push(t('newSession.profile.defaultModel', { model: defaults.model }));
  if (defaults.permissionMode !== null) {
    defaultParts.push(
      t('newSession.profile.defaultMode', { mode: t(`shell.permissionMode.${defaults.permissionMode}`) }),
    );
  }
  if (defaults.effort !== null) {
    defaultParts.push(
      t('newSession.profile.defaultEffort', { effort: t(`newSession.efforts.${defaults.effort}`) }),
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      data-slot="new-session-form"
      // One column that never grows with long paths (V3-01): they end with an ellipsis instead.
      className="grid w-full max-w-md grid-cols-[minmax(0,1fr)] gap-4"
      aria-label={t('newSession.title')}
    >
      {hosts.list.length === 0 ? null : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5" data-slot="new-session-host">
          <Label id={hostLabelId}>{t('hosts.newSession.host')}</Label>
          <HostSelect
            hosts={hosts.list}
            value={hostId}
            labelId={hostLabelId}
            describedBy={hostHintId}
            onValueChange={chooseHost}
          />
          <p id={hostHintId} className="text-muted-foreground text-2xs">
            {host === undefined || hostUsable
              ? t('hosts.newSession.hostHint')
              : t('hosts.newSession.unavailable', {
                  name: host.name,
                  status: t(`hosts.status.${host.availability}`),
                })}
          </p>
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <Label htmlFor={inputId}>{t('newSession.cwd.label')}</Label>
        <div className="flex gap-2">
          <Input
            id={inputId}
            name="cwd"
            value={cwd}
            spellCheck={false}
            autoComplete="off"
            placeholder={t(
              rules.flavor === 'win32' ? 'newSession.cwd.placeholder' : 'newSession.cwd.placeholderPosix',
            )}
            aria-invalid={error === null ? undefined : true}
            aria-describedby={hintId}
            className="font-mono text-xs"
            onChange={(event) => {
              setCwd(event.target.value);
              setError(null);
            }}
          />
          <FolderBrowser
            key={hostId}
            hostId={hostId}
            initialPath={cwd}
            onSelect={(path) => {
              setCwd(path);
              setError(null);
            }}
          >
            <Button variant="outline" data-action="browse-folder">
              <FolderSearchIcon aria-hidden />
              {t('newSession.cwd.browse')}
            </Button>
          </FolderBrowser>
        </div>
        <p id={hintId} className="text-muted-foreground text-2xs">
          {t('newSession.cwd.hint')}
        </p>
      </div>

      {ownFavorites.length === 0 ? null : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1" data-slot="new-session-favorites">
          <span className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">
            {t('favorites.newSession')}
          </span>
          <ul className="flex flex-wrap gap-1" aria-label={t('favorites.newSession')}>
            {ownFavorites.map((item) => (
              <li key={item.key} className="max-w-full min-w-0">
                <button
                  type="button"
                  title={item.favorite.path}
                  data-favorite-choice={item.key}
                  aria-pressed={rules.key(item.favorite.path) === cwdKey}
                  onClick={() => {
                    setCwd(item.favorite.path);
                    setChosenFavorite(item);
                    setError(null);
                  }}
                  className="hover:bg-accent focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border px-2 text-xs outline-none focus-visible:ring-2"
                >
                  <FavoriteIcon favorite={item.favorite} hostId={item.hostId} />
                  <span className="truncate">{item.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {shownRecent.length === 0 ? null : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-1" data-slot="recent-projects">
          <span className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">
            {t('newSession.recent.label')}
          </span>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-px" aria-label={t('newSession.recent.label')}>
            {shownRecent.map((path) => {
              const current = rules.key(path) === cwdKey;
              const favorite = favorites.find(hostId, path);
              return (
                <li key={path} className="group/recent flex min-w-0 items-center gap-1">
                  <button
                    type="button"
                    title={path}
                    data-recent-project={path}
                    aria-pressed={current}
                    onClick={() => {
                      setCwd(path);
                      setError(null);
                    }}
                    className={cn(
                      'hover:bg-accent focus-visible:ring-ring flex h-7 min-w-0 flex-1 items-center gap-2 rounded-sm px-2 text-left text-xs outline-none focus-visible:ring-2',
                      current && 'bg-accent text-accent-foreground',
                    )}
                  >
                    {favorite === null ? (
                      <FolderOpenIcon aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
                    ) : (
                      <FavoriteIcon favorite={favorite.favorite} hostId={favorite.hostId} />
                    )}
                    <ProjectPath path={path} />
                  </button>
                  {canEditFavorites && favorite?.pinned !== true ? (
                    // Quiet until the row is hovered or focused; always there for the keyboard.
                    <IconButton
                      label={t('favorites.actions.addPath', { path: shortPath(path, 1) })}
                      data-action="favorite-add"
                      className="text-muted-foreground opacity-0 group-focus-within/recent:opacity-100 group-hover/recent:opacity-100"
                      onClick={() => {
                        editFavorite(hostId, path);
                      }}
                    >
                      <StarIcon aria-hidden />
                    </IconButton>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <WorktreeFields
        choice={worktree}
        rules={rules}
        disabled={pending}
        invalidBranch={error?.code === 'BRANCH_EXISTS' || error?.code === 'WORKTREE_EXISTS'}
        onEdit={() => {
          setError(null);
        }}
      />
      {worktree.waiting ? (
        <p data-slot="worktree-checking" className="text-muted-foreground flex items-center gap-1.5 text-2xs">
          <Spinner className="size-3" />
          {t('newSession.worktree.checking')}
        </p>
      ) : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
        <Label id={profileLabelId} htmlFor={profileId}>
          {t('newSession.profile.label')}
        </Label>
        <ProfileSelect
          id={profileId}
          labelId={profileLabelId}
          describedBy={defaultParts.length > 0 || blocking.length > 0 ? profileHintId : undefined}
          profiles={profiles}
          value={profile?.id ?? null}
          onValueChange={(next) => {
            setChoice(next);
            setChosenFavorite(null);
          }}
          flavor={rules.flavor}
        />
        <div id={profileHintId} className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {defaultParts.length === 0 ? null : (
            <p className="text-muted-foreground text-2xs">
              {t('newSession.profile.defaults', { list: defaultParts.join(' · ') })}
            </p>
          )}
          {profile !== null && needsSignIn(profile.claude) ? (
            host === undefined ? (
              <LoginButton profileId={profile.id} className="justify-self-start" />
            ) : (
              // WP-80: signing in runs on the other computer's desktop – never from here (ADR-208).
              <p data-slot="sign-in-there" className="text-warning text-2xs">
                {t('hosts.newSession.signInThere', { name: host.name })}
              </p>
            )
          ) : null}
          {blocking.length === 0 ? null : (
            <Alert tone="error" title={t('newSession.profile.unusable')} data-slot="profile-unusable">
              <span className="grid gap-1">
                {blocking.map((finding, index) => (
                  <ProfileIssueText
                    key={`${finding.issue.code}-${String(index)}`}
                    finding={finding}
                    flavor={rules.flavor}
                  />
                ))}
              </span>
            </Alert>
          )}
        </div>
      </div>

      {error === null ? null : (
        <Alert tone="error">
          {tError(error)}
          {errorDetail === null ? null : (
            <span data-slot="error-detail" className="mt-0.5 block font-mono text-2xs break-all">
              {errorDetail}
            </span>
          )}
        </Alert>
      )}

      <div className={cn('flex items-center gap-2', canSchedule ? 'justify-between' : 'justify-end')}>
        {canSchedule ? (
          <Button
            variant="link"
            size="sm"
            data-action="schedule-session"
            className="h-7 min-w-0 px-0"
            onClick={scheduleThis}
          >
            <ClockIcon aria-hidden />
            {scheduleOnce ? t('newSession.scheduleLater') : t('newSession.schedule')}
          </Button>
        ) : null}
        <Button
          type="submit"
          disabled={
            pending ||
            !online ||
            cwd.trim() === '' ||
            profile === null ||
            blocking.length > 0 ||
            worktreeBlocks
          }
        >
          {pending ? <Spinner label={t('newSession.creating')} /> : <PlusIcon aria-hidden />}
          {pending ? t('newSession.creating') : t('newSession.submit')}
        </Button>
      </div>
    </form>
  );
}
