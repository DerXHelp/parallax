import { ArrowLeftIcon, FlaskConicalIcon, FolderSearchIcon, MoonIcon, SaveIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { LIMITS, LOCAL_HOST_ID, type EntryId, type HostId, type ProfileId } from '@shared/common';
import { makeError, type ErrorCode, type ErrorPayload } from '@shared/errors';
import type { ProfileSummary } from '@shared/model';
import { onceDueAt, type ScheduleId } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { scheduleModes } from '@web/lib/permission-modes';
import { HostSelect } from '@web/shell/hosts/HostSelect';
import { FolderBrowser } from '@web/shell/new-session/FolderBrowser';
import { ProfileIssueText, profileErrors } from '@web/shell/new-session/profile-status';
import { ProfileSelect } from '@web/shell/new-session/ProfileSelect';
import { gitErrorDetail } from '@web/shell/new-session/worktree-lib';
import { useNow } from '@web/state/clock';
import { errorPayloadOf } from '@web/state/connection';
import { useHostPaths } from '@web/state/host-platform';
import { useConnectionStatus } from '@web/state/hooks';
import { sendHostCommand, useHostLabels } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import { Spinner } from '@web/ui/spinner';
import { Textarea } from '@web/ui/textarea';
import { useScheduleT } from '../i18n-lazy';
import { zoneOrWindow } from '../lib/describe';
import {
  autoSupport,
  draftIssues,
  effectiveMode,
  onceIssue,
  onceOf,
  onceUnchanged,
  recurrenceOf,
  scheduleInputOf,
  type ScheduleDraft,
} from '../lib/form';
import { oncePicks, profileLimitInfo, reachedLimitUntil } from '../lib/once';
import { useProfileModels } from '../lib/use-form-data';
import type { ScheduleHost } from '../lib/use-schedule-hosts';
import { ModelModeFields } from './ModelModeFields';
import { NextRuns } from './NextRuns';
import { RecurrenceFields, type OnceContext } from './RecurrenceFields';
import { RunLimitsFields } from './RunLimitsFields';
import { RunWorktreeFields } from './RunWorktreeFields';

/** Refusals of the computer that are about the folder (the field is marked). */
const CWD_ERRORS: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'CWD_NOT_FOUND',
  'CWD_NOT_DIRECTORY',
  'CWD_UNAVAILABLE',
  'PATH_REJECTED',
  'NOT_A_GIT_REPO',
]);

/** The clock of the preview: due times move on each half minute. */
const PREVIEW_TICK_MS = 30_000;

/** What the dialog learns after saving: the plan, and the test run of "Save and test now". */
export interface SavedSchedule {
  hostId: HostId;
  scheduleId: ScheduleId;
  name: string;
  run: { entryId: EntryId } | { error: ErrorPayload } | null;
}

/** The chosen profile if it still exists, else the computer's default (like "New session"). */
function chosenProfile(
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
 * The form of a plan (WP-160 §4.2, §4.3): name, computer (only with several that may get plans),
 * folder (folder browser), profile, prompt, model and mode, a worktree per run, the rhythm with the
 * preview of the next due times, the hint on sleep and missed runs; "Save" (`schedule.save`) and
 * "Save and test now" (then `schedule.runNow`). Field problems show once saving was tried (the
 * rhythm's at once); refusals of the computer show in the form (`Alert role="alert"`).
 *
 * WP-161: for a computer with `features.schedulesV2` the rhythm "One-off" (date and time in its zone,
 * quick picks, the limit reset of the chosen profile's account) and the limits of a run (threshold of
 * the 5-hour window, maximum run time). Without the flag none of this shows and nothing of it is sent.
 *
 * WP-167: the plan stays with its computer. When that one drops out (connection, level "Manage"), the
 * form keeps what is typed, says so and cannot be saved until it is back or another one is picked.
 */
export function ScheduleForm({
  initial,
  hosts,
  onCancel,
  onSaved,
  onDirtyChange,
}: {
  initial: ScheduleDraft;
  /** Computers that may get plans from this window (`manage`). */
  hosts: readonly ScheduleHost[];
  onCancel: () => void;
  onSaved: (saved: SavedSchedule) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useScheduleT();
  const { tError } = useI18n();
  const formRef = useRef<HTMLFormElement>(null);
  const ids = {
    title: useId(),
    name: useId(),
    nameIssue: useId(),
    host: useId(),
    cwd: useId(),
    cwdIssue: useId(),
    profile: useId(),
    profileLabel: useId(),
    profileIssue: useId(),
    prompt: useId(),
    promptHint: useId(),
  };
  const [draft, setDraft] = useState(initial);
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState<'save' | 'test' | null>(null);
  const [error, setError] = useState<ErrorPayload | null>(null);
  const now = useNow(PREVIEW_TICK_MS);

  const live = hosts.find((candidate) => candidate.hostId === draft.hostId) ?? null;
  // The computer as last seen: the form keeps showing its profiles while it is gone.
  const [known, setKnown] = useState(live);
  if (live !== null && live !== known) setKnown(live);
  const host = live ?? (known?.hostId === draft.hostId ? known : null);
  const hostGone = live === null;
  const hostId = draft.hostId;
  const labels = useHostLabels();
  const hostState = host?.hostState ?? null;
  const rules = useHostPaths(hostId);
  const online = useConnectionStatus(hostId) === 'open';
  const profiles = hostState?.profiles ?? [];
  const profile = chosenProfile(profiles, draft.profileId, hostState?.defaultProfileId ?? null);
  const blocking = profile === null ? [] : profileErrors(profile);
  const catalog = useProfileModels(hostId, profile?.id ?? null);
  const models = catalog.status === 'done' ? catalog.models : null;
  const auto = autoSupport(models, draft.model, profile?.defaults.model ?? null);
  const modes = scheduleModes({ allowsBypass: profile?.allowsBypass ?? false });
  const mode = effectiveMode(draft.mode, modes, auto);
  // WP-161: stage 2 only on a computer that knows it; times in its zone (the window's while unknown).
  const v2 = hostState?.features.schedulesV2 === true;
  const hostZone = hostState?.timeZone ?? null;
  const zone = zoneOrWindow(hostZone);
  const issues = draftIssues(draft, rules, profile !== null && blocking.length === 0, {
    schedulesV2: v2,
    now,
    zone,
  });
  const limitReset =
    v2 && profile !== null ? reachedLimitUntil(profileLimitInfo(hostState, profile.id), now) : null;
  const once: OnceContext | null = v2
    ? {
        issue: draft.kind === 'once' ? onceIssue(draft, now, zone) : null,
        picks: oncePicks(now, zone, limitReset),
        now,
        zone,
      }
    : null;
  const show = (issue: Parameters<typeof issues.has>[0]) => attempted && issues.has(issue);
  const cwd = draft.cwd.trim();
  const cwdIssue = cwd === '' ? null : rules.issue(cwd);
  const dirty = draft !== initial;
  // Its time is over, its start waits for the end of a limit: no next time to preview.
  const savedOnce = onceUnchanged(draft) ? onceOf(draft) : null;
  const onceWaits = savedOnce !== null && onceDueAt(savedOnce, zone).getTime() <= now;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const change = (patch: Partial<ScheduleDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  };

  const chooseHost = (next: HostId) => {
    if (next === draft.hostId) return;
    // Folder, profile, model and branch belong to the other computer; a computer without stage 2
    // cannot take a one-off plan.
    const nextV2 =
      hosts.find((candidate) => candidate.hostId === next)?.hostState.features.schedulesV2 === true;
    change({
      hostId: next,
      cwd: '',
      profileId: null,
      model: null,
      baseRef: '',
      kind: draft.kind === 'once' && !nextV2 ? 'weekly' : draft.kind,
    });
  };

  const submit = async (test: boolean) => {
    if (pending !== null || hostGone) return;
    setAttempted(true);
    // Paused or resumed in the list meanwhile: the plan stays as it is now.
    const paused = hostState?.schedules.find((plan) => plan.id === draft.id)?.paused ?? false;
    const input =
      profile === null || issues.size > 0 ? null : scheduleInputOf(draft, profile.id, mode, v2, paused);
    if (input === null) {
      // After the render that shows the problems: the first field with one takes the focus.
      requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      });
      return;
    }
    setPending(test ? 'test' : 'save');
    setError(null);
    try {
      const saved = await sendHostCommand(hostId, { name: 'schedule.save', schedule: input });
      let run: SavedSchedule['run'] = null;
      if (test) {
        try {
          const started = await sendHostCommand(hostId, {
            name: 'schedule.runNow',
            scheduleId: saved.scheduleId,
          });
          run = { entryId: started.entryId };
        } catch (caught) {
          run = { error: errorPayloadOf(caught) };
        }
      }
      setPending(null);
      onSaved({ hostId, scheduleId: saved.scheduleId, name: input.name, run });
    } catch (caught) {
      setPending(null);
      setError(errorPayloadOf(caught));
    }
  };

  const busy = pending !== null;
  const goneLabel = hostGone ? (labels.get(hostId) ?? host?.label ?? null) : null;
  const otherHosts = [
    ...hosts.flatMap((candidate) => (candidate.label === null ? [] : [candidate.label])),
    ...(goneLabel === null ? [] : [goneLabel]),
  ];
  // A stored plan lives on its computer; only a new one can go to another.
  const canPickHost = draft.id === null && hosts.length > 0;
  const showHosts = hosts.length > 1 || (hostGone && canPickHost);
  const errorDetail = error === null ? null : gitErrorDetail(error);
  const cwdRefused = error !== null && CWD_ERRORS.has(error.code);

  return (
    <form
      ref={formRef}
      data-slot="schedule-form"
      aria-labelledby={ids.title}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void submit(false);
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
        <div className="flex items-center gap-1.5">
          <IconButton label={t('form.back')} data-action="schedule-form-back" onClick={onCancel}>
            <ArrowLeftIcon aria-hidden />
          </IconButton>
          <h3 id={ids.title} className="text-sm font-semibold">
            {draft.id === null ? t('form.newTitle') : t('form.editTitle', { name: initial.name })}
          </h3>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <Label htmlFor={ids.name}>{t('form.name')}</Label>
          <Input
            id={ids.name}
            name="name"
            value={draft.name}
            maxLength={LIMITS.scheduleNameChars}
            autoComplete="off"
            placeholder={t('form.namePlaceholder')}
            disabled={busy}
            aria-invalid={show('name') ? true : undefined}
            aria-describedby={show('name') ? ids.nameIssue : undefined}
            onChange={(event) => {
              change({ name: event.target.value });
            }}
          />
          {show('name') ? (
            <p id={ids.nameIssue} className="text-destructive text-2xs">
              {t('form.issues.name')}
            </p>
          ) : null}
        </div>

        {showHosts ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5" data-slot="schedule-host-choice">
            <Label id={ids.host}>{t('form.host')}</Label>
            <HostSelect hosts={otherHosts} value={hostId} labelId={ids.host} onValueChange={chooseHost} />
          </div>
        ) : null}
        {hostGone ? (
          <Alert
            tone="warning"
            role="alert"
            data-slot="schedule-host-gone"
            title={t('form.hostGone', { name: goneLabel?.name ?? t('dialog.thisComputer') })}
          >
            {canPickHost ? t('form.hostGonePick') : t('form.hostGoneWait')}
          </Alert>
        ) : null}

        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <Label htmlFor={ids.cwd}>{t('form.cwd')}</Label>
          <div className="flex gap-2">
            <Input
              id={ids.cwd}
              name="cwd"
              value={draft.cwd}
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
              className="font-mono text-xs"
              aria-invalid={show('cwd') || cwdRefused ? true : undefined}
              aria-describedby={show('cwd') ? ids.cwdIssue : undefined}
              onChange={(event) => {
                change({ cwd: event.target.value });
              }}
            />
            <FolderBrowser
              key={hostId}
              hostId={hostId}
              initialPath={draft.cwd}
              onSelect={(path) => {
                change({ cwd: path });
              }}
            >
              <Button variant="outline" data-action="schedule-browse" disabled={busy}>
                <FolderSearchIcon aria-hidden />
                {t('form.browse')}
              </Button>
            </FolderBrowser>
          </div>
          {show('cwd') ? (
            <p id={ids.cwdIssue} className="text-destructive text-2xs">
              {cwdIssue === null
                ? t('form.issues.cwd')
                : tError(makeError('PATH_REJECTED', { reason: cwdIssue }))}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <Label id={ids.profileLabel} htmlFor={ids.profile}>
            {t('form.profile')}
          </Label>
          <ProfileSelect
            id={ids.profile}
            labelId={ids.profileLabel}
            describedBy={blocking.length > 0 || show('profile') ? ids.profileIssue : undefined}
            profiles={profiles}
            value={profile?.id ?? null}
            disabled={busy}
            flavor={rules.flavor}
            onValueChange={(next) => {
              // The model belongs to the profile's catalog; the mode stays as chosen.
              change({ profileId: next, model: null });
            }}
          />
          {blocking.length > 0 ? (
            <Alert id={ids.profileIssue} tone="error" title={t('form.issues.profile')}>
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
          ) : show('profile') ? (
            <p id={ids.profileIssue} className="text-destructive text-2xs">
              {t('form.issues.profile')}
            </p>
          ) : null}
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
          <Label htmlFor={ids.prompt}>{t('form.prompt')}</Label>
          <Textarea
            id={ids.prompt}
            name="prompt"
            value={draft.prompt}
            maxLength={LIMITS.schedulePromptChars}
            disabled={busy}
            aria-invalid={show('prompt') ? true : undefined}
            aria-describedby={ids.promptHint}
            className="max-h-60 min-h-20"
            onChange={(event) => {
              change({ prompt: event.target.value });
            }}
          />
          <p id={ids.promptHint} className="text-2xs flex justify-between gap-3">
            <span className={show('prompt') ? 'text-destructive' : 'text-muted-foreground'}>
              {show('prompt') ? t('form.issues.prompt') : t('form.promptHint')}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {t('form.promptCount', { count: draft.prompt.length, max: LIMITS.schedulePromptChars })}
            </span>
          </p>
        </div>

        <ModelModeFields
          profile={profile}
          catalog={catalog}
          model={draft.model}
          modeChoice={draft.mode}
          mode={mode}
          modes={modes}
          auto={auto}
          disabled={busy}
          onModelChange={(model) => {
            change({ model });
          }}
          onModeChange={(chosen) => {
            change({ mode: { explicit: true, mode: chosen } });
          }}
        />

        <RunWorktreeFields
          hostId={hostId}
          cwd={cwd}
          enabled={hostState?.features.git === true && online && cwd !== '' && cwdIssue === null}
          rules={rules}
          on={draft.worktree}
          baseRef={draft.baseRef}
          kind={draft.kind}
          invalidBase={issues.has('base')}
          byCwd={v2}
          disabled={busy}
          onChange={change}
        />

        <RecurrenceFields draft={draft} issues={issues} once={once} disabled={busy} onChange={change} />

        {draft.kind === 'once' && (once?.issue !== null || onceWaits) ? null : (
          <NextRuns
            recurrence={recurrenceOf(draft)}
            once={draft.kind === 'once' ? onceOf(draft) : null}
            zone={hostZone}
            now={now}
          />
        )}

        {v2 ? <RunLimitsFields draft={draft} disabled={busy} onChange={change} /> : null}

        <p
          data-slot="schedule-sleep-hint"
          className="text-muted-foreground flex items-start gap-1.5 text-2xs"
        >
          <MoonIcon aria-hidden className="mt-px size-3 shrink-0" />
          {t('form.sleepHint')}
        </p>

        {error === null ? null : (
          <Alert tone="error" data-slot="schedule-form-error">
            {tError(error)}
            {errorDetail === null ? null : (
              <span className="mt-0.5 block font-mono text-2xs break-all">{errorDetail}</span>
            )}
          </Alert>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
        <Button variant="ghost" data-action="schedule-form-cancel" disabled={busy} onClick={onCancel}>
          {t('form.cancel')}
        </Button>
        <Button
          variant="outline"
          data-action="schedule-save-test"
          disabled={busy || !online || hostGone}
          onClick={() => {
            void submit(true);
          }}
        >
          {pending === 'test' ? <Spinner label={t('form.saving')} /> : <FlaskConicalIcon aria-hidden />}
          {t('form.saveAndTest')}
        </Button>
        <Button type="submit" data-action="schedule-save" disabled={busy || !online || hostGone}>
          {pending === 'save' ? <Spinner label={t('form.saving')} /> : <SaveIcon aria-hidden />}
          {t('form.save')}
        </Button>
      </div>
    </form>
  );
}

/** The computer a new plan starts on: the requested one if it may get plans, else the first one. */
export function formHost(hosts: readonly ScheduleHost[], requested: HostId | undefined): HostId {
  if (requested !== undefined && hosts.some((host) => host.hostId === requested)) return requested;
  return hosts[0]?.hostId ?? LOCAL_HOST_ID;
}
