import { PlusIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LOCAL_HOST_ID, makeSessionKey, type HostId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { ScheduleId, ScheduleOnce, ScheduleSummary } from '@shared/schedules';
import { useI18n, useT } from '@web/i18n';
import { focusedElement, focusElement, useReturnFocus } from '@web/lib/return-focus';
import { setArchiveView } from '@web/shell/navigation/sidebar-view';
import { focusSessionInput } from '@web/shell/NewSessionForm';
import type { SchedulesSlotProps } from '@web/shell/slots';
import { errorPayloadOf } from '@web/state/connection';
import { useSelectedSession } from '@web/state/hooks';
import { sendHostCommand } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@web/ui/dialog';
import { DiscardConfirm } from '@web/ui/discard-confirm';
import { Spinner } from '@web/ui/spinner';
import { HostSchedules, PauseAllButton, planKey } from './components/HostSchedules';
import { RunCleanup } from './components/RunCleanup';
import { formHost, ScheduleForm, type SavedSchedule } from './components/ScheduleForm';
import { useScheduleT } from './i18n-lazy';
import { zoneOrWindow } from './lib/describe';
import { draftOf, newDraft, rescheduleDraft, type ScheduleDraft } from './lib/form';
import { onceAt } from './lib/once';
import { useScheduleHosts, type ScheduleHost } from './lib/use-schedule-hosts';

type View =
  | { kind: 'list' }
  | { kind: 'form'; draft: ScheduleDraft }
  /** `reschedule`: "Schedule again" of a done one-off plan – the form with a new time (WP-161 §A). */
  | { kind: 'edit'; hostId: HostId; scheduleId: ScheduleId; reschedule: boolean }
  /** "Clean up…" of the worktrees of a plan's runs (WP-161 §G). */
  | { kind: 'cleanup'; hostId: HostId; scheduleId: ScheduleId };

type Request = SchedulesSlotProps['request'];

/** A one-off time an hour from now in the computer's zone ("In 1 h", the start of a one-off plan). */
const ONCE_LEAD_MS = 3_600_000;

function onceInAnHour(host: ScheduleHost | undefined): ScheduleOnce {
  return onceAt(Date.now() + ONCE_LEAD_MS, zoneOrWindow(host?.hostState.timeZone ?? null));
}

/**
 * The view a request opens: the form of a new plan (`draft`, only where plans may be created), else the
 * list. WP-161: `draft.once` – a one-off plan in an hour, on a computer with `features.schedulesV2`
 * (else the usual new plan).
 */
function viewOf(request: Request, manageable: readonly ScheduleHost[]): View {
  if (request.draft === undefined || manageable.length === 0) return { kind: 'list' };
  const hostId = formHost(manageable, request.hostId);
  const host = manageable.find((candidate) => candidate.hostId === hostId);
  const { once: wantsOnce, ...prefill } = request.draft;
  const once =
    wantsOnce === true && host?.hostState.features.schedulesV2 === true ? onceInAnHour(host) : null;
  return { kind: 'form', draft: newDraft(hostId, prefill, once) };
}

/** A `draft` request that waits for the computers (none known yet), else null. */
function pendingOf(request: Request, hosts: readonly ScheduleHost[]): Request | null {
  return request.draft !== undefined && hosts.length === 0 ? request : null;
}

/** The plan a request points at (`scheduleId` with its computer): its history opens. */
function focusOf(request: Request): string | null {
  return request.scheduleId === undefined
    ? null
    : planKey(request.hostId ?? LOCAL_HOST_ID, request.scheduleId);
}

/**
 * Loads a stored plan (`schedule.get`, with its prompt) and shows the form for it; a refusal shows in
 * place with the way back. `reschedule` (WP-161): the same plan one-off at a new time, an hour ahead.
 */
function EditSchedule({
  hostId,
  scheduleId,
  reschedule,
  hosts,
  onCancel,
  onSaved,
  onDirtyChange,
}: {
  hostId: HostId;
  scheduleId: ScheduleId;
  reschedule: boolean;
  hosts: readonly ScheduleHost[];
  onCancel: () => void;
  onSaved: (saved: SavedSchedule) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useScheduleT();
  const { tError } = useI18n();
  const [loaded, setLoaded] = useState<{ draft: ScheduleDraft } | { error: ErrorPayload } | null>(null);
  // The computer as the view opened (a later change of its state does not move the new time).
  const [host] = useState(() => hosts.find((candidate) => candidate.hostId === hostId));
  useEffect(() => {
    let active = true;
    sendHostCommand(hostId, { name: 'schedule.get', scheduleId }).then(
      (result) => {
        if (!active) return;
        const draft = draftOf(hostId, result.schedule);
        setLoaded({ draft: reschedule ? rescheduleDraft(draft, onceInAnHour(host)) : draft });
      },
      (caught: unknown) => {
        if (active) setLoaded({ error: errorPayloadOf(caught) });
      },
    );
    return () => {
      active = false;
    };
  }, [hostId, scheduleId, reschedule, host]);
  if (loaded === null) {
    return (
      <p className="text-muted-foreground flex items-center gap-1.5 px-6 py-4 text-xs">
        <Spinner className="size-3" />
        {t('form.loading')}
      </p>
    );
  }
  if ('error' in loaded) {
    return (
      <div className="grid gap-3 px-6 py-4">
        <Alert tone="error" title={t('form.loadFailed')}>
          {tError(loaded.error)}
        </Alert>
        <Button variant="outline" className="justify-self-start" onClick={onCancel}>
          {t('form.cancel')}
        </Button>
      </div>
    );
  }
  return (
    <ScheduleForm
      initial={loaded.draft}
      hosts={hosts.filter((host) => host.manage)}
      onCancel={onCancel}
      onSaved={onSaved}
      onDirtyChange={onDirtyChange}
    />
  );
}

/**
 * The dialog "Schedules" (WP-160 §4.2, §4.9; slot `Schedules`, rendered by `SchedulesHost` only while
 * open – App.tsx loads this module lazily). The list per computer with history, switches, "Run
 * now", Edit/Delete and "Pause all"/"Resume all", or the form of one plan. A further request while
 * open (`seq` + 1) switches the view: `draft` opens a new plan's form, `scheduleId` that plan's
 * history. A link to a run's session selects it and closes the dialog. Closing with unsaved changes
 * in the form asks first. Errors show inside the dialog.
 */
export default function SchedulesDialog({ request, seq, onClose }: SchedulesSlotProps) {
  const t = useScheduleT();
  const tShell = useT();
  const { tError } = useI18n();
  const hosts = useScheduleHosts();
  const manageable = hosts.filter((host) => host.manage);
  const [view, setView] = useState<View>(() => viewOf(request, manageable));
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => {
    const focus = focusOf(request);
    return new Set(focus === null ? [] : [focus]);
  });
  /** A plan to scroll to once its row is there (a request's `scheduleId`, a saved plan); `token` per ask. */
  const [focusPlan, setFocusPlan] = useState<{ key: string; token: number } | null>(() => {
    const focus = focusOf(request);
    return focus === null ? null : { key: focus, token: 1 };
  });
  const scrolledToken = useRef(0);
  const [notice, setNotice] = useState<SavedSchedule | null>(null);
  const [dirty, setDirty] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  /** WP-161: the cleanup of run worktrees is running – the dialog stays open. */
  const [locked, setLocked] = useState(false);
  const [, select] = useSelectedSession();
  const contentRef = useRef<HTMLDivElement>(null);
  // Opened by a request (menu, sidebar line …): the focus goes back to where it was – unless a run's
  // session was opened, then its message field takes it (like a search hit).
  const returnFocus = useReturnFocus(true);
  /** Where the user typed when the question on unsaved changes came up. */
  const askedFrom = useRef<HTMLElement | null>(null);
  const openedSession = useRef<string | null>(null);

  // A new plan's form asked for before any computer is known (still connecting): opens once one is.
  const [pendingDraft, setPendingDraft] = useState<Request | null>(() => pendingOf(request, hosts));
  if (pendingDraft !== null && hosts.length > 0) {
    setPendingDraft(null);
    setView(viewOf(pendingDraft, manageable));
  }

  // A further request while open switches the view (no remount).
  const [handled, setHandled] = useState(seq);
  if (seq !== handled) {
    setHandled(seq);
    setView(viewOf(request, manageable));
    setPendingDraft(pendingOf(request, hosts));
    setAskDiscard(false);
    setDirty(false);
    const focus = focusOf(request);
    if (focus !== null) {
      setExpanded((current) => new Set([...current, focus]));
      setFocusPlan((current) => ({ key: focus, token: (current?.token ?? 0) + 1 }));
    }
  }

  // After every render: scroll to the plan once its row is there (once per ask).
  useEffect(() => {
    if (focusPlan === null || scrolledToken.current === focusPlan.token) return;
    const [hostId, scheduleId] = focusPlan.key.split('|');
    const row = contentRef.current?.querySelector<HTMLElement>(
      `[data-slot="schedule-host"][data-host-id="${hostId ?? ''}"] [data-schedule-id="${scheduleId ?? ''}"]`,
    );
    if (row === null || row === undefined) return;
    scrolledToken.current = focusPlan.token;
    // happy-dom has no scrollIntoView.
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  });

  const showList = () => {
    setView({ kind: 'list' });
    setDirty(false);
    setAskDiscard(false);
  };

  // The plan of the cleanup view, live (gone – deleted meanwhile – shows the list).
  let cleanupPlan: { schedule: ScheduleSummary; zone: string | null } | null = null;
  if (view.kind === 'cleanup') {
    const host = hosts.find((candidate) => candidate.hostId === view.hostId);
    const schedule = host?.hostState.schedules.find((plan) => plan.id === view.scheduleId);
    if (host !== undefined && schedule !== undefined) {
      cleanupPlan = { schedule, zone: host.hostState.timeZone };
    }
  }
  const closeLocked = locked && cleanupPlan !== null;

  const requestClose = () => {
    if (closeLocked) return;
    if (view.kind !== 'list' && dirty) {
      askedFrom.current = focusedElement();
      setAskDiscard(true);
      return;
    }
    onClose();
  };

  /** Back to the field the user left; else (× or a click outside) to the form's first field. */
  const keepEditing = () => {
    const form = contentRef.current?.querySelector('[data-slot="schedule-form"]') ?? null;
    const from = askedFrom.current;
    askedFrom.current = null;
    if (from === null || form?.contains(from) !== true || !focusElement(from)) {
      focusElement(form?.querySelector<HTMLElement>('input') ?? null);
    }
    setAskDiscard(false);
  };

  const openSession = useCallback(
    (sessionKey: string, archived: boolean) => {
      setArchiveView(archived);
      select(sessionKey);
      openedSession.current = sessionKey;
      onClose();
    },
    [select, onClose],
  );

  const onSaved = (saved: SavedSchedule) => {
    const key = planKey(saved.hostId, saved.scheduleId);
    setNotice(saved.run === null ? null : saved);
    if (saved.run !== null) setExpanded((current) => new Set([...current, key]));
    setFocusPlan((current) => ({ key, token: (current?.token ?? 0) + 1 }));
    showList();
  };

  const onExpandedChange = (key: string, open: boolean) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const single = hosts.length === 1 ? (hosts[0] ?? null) : null;
  const noticeRun = notice?.run ?? null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <DialogContent
        ref={contentRef}
        data-slot="schedules-dialog"
        className="flex h-[min(85vh,42rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
        showCloseButton={!closeLocked}
        onPointerDownOutside={(event) => {
          if (closeLocked) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (closeLocked) {
            event.preventDefault();
            return;
          }
          // Esc while asking = "Keep editing".
          if (!askDiscard) return;
          event.preventDefault();
          keepEditing();
        }}
        onCloseAutoFocus={(event) => {
          const opened = openedSession.current;
          openedSession.current = null;
          if (opened !== null) {
            event.preventDefault();
            focusSessionInput(opened);
            return;
          }
          returnFocus(event);
        }}
      >
        <DialogHeader className="border-b px-5 py-3.5">
          <DialogTitle className="text-base">{tShell('schedules.title')}</DialogTitle>
          <DialogDescription>{t('dialog.description')}</DialogDescription>
        </DialogHeader>

        {askDiscard ? (
          <div className="border-b px-5 py-2.5">
            <DiscardConfirm
              slot="schedules-discard-confirm"
              title={t('dialog.discardTitle')}
              keepLabel={t('dialog.keepEditing')}
              discardLabel={t('dialog.discard')}
              keepAction="schedules-keep-editing"
              discardAction="schedules-discard"
              onKeep={keepEditing}
              onDiscard={onClose}
            >
              {t('dialog.discardText')}
            </DiscardConfirm>
          </div>
        ) : null}

        {view.kind === 'form' ? (
          <ScheduleForm
            key={`form-${String(handled)}`}
            initial={view.draft}
            hosts={manageable}
            onCancel={showList}
            onSaved={onSaved}
            onDirtyChange={setDirty}
          />
        ) : view.kind === 'edit' ? (
          <EditSchedule
            key={`edit-${String(handled)}-${view.hostId}-${view.scheduleId}-${String(view.reschedule)}`}
            hostId={view.hostId}
            scheduleId={view.scheduleId}
            reschedule={view.reschedule}
            hosts={hosts}
            onCancel={showList}
            onSaved={onSaved}
            onDirtyChange={setDirty}
          />
        ) : view.kind === 'cleanup' && cleanupPlan !== null ? (
          <RunCleanup
            key={`cleanup-${String(handled)}-${view.hostId}-${view.scheduleId}`}
            hostId={view.hostId}
            schedule={cleanupPlan.schedule}
            zone={cleanupPlan.zone}
            onBack={showList}
            onBusyChange={setLocked}
            onOpenSession={openSession}
          />
        ) : (
          <div data-slot="schedules-list" className="flex min-h-0 flex-1 flex-col">
            {hosts.length === 0 ? null : (
              <div className="flex flex-wrap items-start gap-2 border-b px-5 py-2.5">
                {manageable.length > 0 ? (
                  <Button
                    size="sm"
                    data-action="schedules-new"
                    onClick={() => {
                      setNotice(null);
                      setView({ kind: 'form', draft: newDraft(formHost(manageable, request.hostId)) });
                    }}
                  >
                    <PlusIcon aria-hidden />
                    {t('dialog.newSchedule')}
                  </Button>
                ) : null}
                <span className="flex-1" />
                {single === null ? null : <PauseAllButton host={single} />}
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
              {notice === null || noticeRun === null ? null : 'entryId' in noticeRun ? (
                <Alert
                  tone="success"
                  data-slot="schedules-test-started"
                  title={t('dialog.testStarted', { name: notice.name })}
                  actions={
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        data-action="schedules-open-test"
                        onClick={() => {
                          openSession(makeSessionKey(notice.hostId, noticeRun.entryId), false);
                        }}
                      >
                        {t('dialog.openSession')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setNotice(null);
                        }}
                      >
                        {t('dialog.dismiss')}
                      </Button>
                    </>
                  }
                />
              ) : (
                <Alert
                  tone="error"
                  data-slot="schedules-test-failed"
                  title={t('dialog.savedRunFailed', { name: notice.name })}
                >
                  {tError(noticeRun.error)}
                </Alert>
              )}
              {hosts.length === 0 ? (
                <p data-slot="schedules-unavailable" className="text-muted-foreground text-xs">
                  {t('dialog.unavailable')}
                </p>
              ) : (
                hosts.map((host) => (
                  <HostSchedules
                    key={host.hostId}
                    host={host}
                    withHeading={hosts.length > 1}
                    expanded={expanded}
                    onExpandedChange={onExpandedChange}
                    onEdit={(hostId, scheduleId) => {
                      setNotice(null);
                      setView({ kind: 'edit', hostId, scheduleId, reschedule: false });
                    }}
                    onReschedule={(hostId, scheduleId) => {
                      setNotice(null);
                      setView({ kind: 'edit', hostId, scheduleId, reschedule: true });
                    }}
                    onCleanup={(hostId, scheduleId) => {
                      setNotice(null);
                      setView({ kind: 'cleanup', hostId, scheduleId });
                    }}
                    onOpenSession={openSession}
                  />
                ))
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
