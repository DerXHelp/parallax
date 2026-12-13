import { ArrowLeftIcon, CircleCheckIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { makeSessionKey, type EntryId, type HostId } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import { liveWorktree, type SessionSummary, type WorktreeInspection } from '@shared/model';
import type { ScheduleSummary } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { dirtyWork, needsClose, teardownExit, type WorkLoss } from '@web/lib/worktree-cleanup';
import { useNow } from '@web/state/clock';
import { errorPayloadOf } from '@web/state/connection';
import { useSummaries, useSummary } from '@web/state/hooks';
import { sendHostCommand } from '@web/state/hosts';
import { Alert } from '@web/ui/alert';
import { Badge } from '@web/ui/badge';
import { Button } from '@web/ui/button';
import { Checkbox } from '@web/ui/checkbox';
import { IconButton } from '@web/ui/icon-button';
import { Label } from '@web/ui/label';
import { Spinner } from '@web/ui/spinner';
import { useScheduleT, type ScheduleT } from '../i18n-lazy';
import { isPreselected, isRunActive, runCleanupPlan, runWorktreesOf } from '../lib/run-cleanup';
import { whenText, type WhenContext } from '../lib/run-text';
import { RunSession } from './RunLine';

/** The clock of the "running" state of the runs. */
const ACTIVE_TICK_MS = 30_000;

type Check =
  | { status: 'loading' }
  | { status: 'ready'; value: WorktreeInspection }
  | { status: 'failed'; error: ErrorPayload };

type Step = 'close' | 'remove' | 'archive';
type Outcome = { status: 'done' } | { status: 'failed'; error: ErrorPayload };

const LOADING: Check = { status: 'loading' };

/** "merged, clean", "not merged, 2 files changed, 3 commits not pushed" (WP-161 §G). */
function factsText(inspection: WorktreeInspection, t: ScheduleT): string {
  const parts = [inspection.branchMerged ? t('cleanup.merged') : t('cleanup.notMerged')];
  if (inspection.dirtyFiles > 0) parts.push(t('cleanup.dirty', { count: inspection.dirtyFiles }));
  if (inspection.unpushedCommits > 0)
    parts.push(t('cleanup.unpushed', { count: inspection.unpushedCommits }));
  if (inspection.dirtyFiles === 0 && inspection.unpushedCommits === 0) parts.push(t('cleanup.clean'));
  return parts.join(', ');
}

function lossText(loss: WorkLoss, t: ScheduleT): string {
  return [
    loss.files > 0 ? t('cleanup.lossFiles', { count: loss.files }) : null,
    loss.commits > 0 ? t('cleanup.unpushed', { count: loss.commits }) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(', ');
}

function RunRow({
  hostId,
  entryId,
  check,
  selected,
  step,
  outcome,
  running,
  context,
  onSelect,
  onRetry,
  onOpenSession,
}: {
  hostId: HostId;
  entryId: EntryId;
  check: Check;
  selected: boolean;
  step: Step | null;
  outcome: Outcome | null;
  running: boolean;
  context: WhenContext;
  onSelect: (selected: boolean) => void;
  /** "Delete anyway" after a failed teardown. */
  onRetry: () => void;
  onOpenSession: (sessionKey: string, archived: boolean) => void;
}) {
  const t = useScheduleT();
  const { tError } = useI18n();
  const ids = { box: useId(), notes: useId() };
  const summary = useSummary(makeSessionKey(hostId, entryId));
  const active = summary !== null && isRunActive(summary, context.now);
  const done = outcome?.status === 'done';
  const inspection = check.status === 'ready' ? check.value : null;
  const plan = runCleanupPlan(inspection);
  const branch = summary?.worktree?.branch ?? null;
  const dueAt = summary?.scheduledRun?.dueAt ?? summary?.createdAt ?? null;
  const failed = outcome?.status === 'failed' ? outcome.error : null;
  const exit = failed === null ? undefined : teardownExit(failed);
  const dirty = failed === null ? null : dirtyWork(failed);

  const warnings: string[] = [];
  if (selected && !done) {
    if (active) warnings.push(t('cleanup.warnActive'));
    if (check.status === 'failed') warnings.push(t('cleanup.warnUnknown'));
    if (plan.force) warnings.push(t('cleanup.warnLoss', { list: lossText(plan.loss, t) }));
  }

  let failure: ReactNode = null;
  if (failed !== null && exit !== undefined) {
    failure = (
      <Alert
        tone="error"
        data-slot="run-cleanup-error"
        data-reason="teardown"
        title={
          exit === null ? t('cleanup.teardownStopped') : t('cleanup.teardownFailed', { code: String(exit) })
        }
        actions={
          <Button
            size="sm"
            variant="outline"
            data-action="run-cleanup-delete-anyway"
            disabled={running}
            onClick={onRetry}
          >
            {t('cleanup.deleteAnyway')}
          </Button>
        }
      />
    );
  } else if (failed !== null && dirty !== null) {
    failure = (
      <Alert tone="error" data-slot="run-cleanup-error" data-reason="dirty">
        {t('cleanup.dirtyError', { list: lossText(dirty, t) })}
      </Alert>
    );
  } else if (failed !== null) {
    failure = (
      <Alert tone="error" data-slot="run-cleanup-error">
        {tError(failed)}
      </Alert>
    );
  }

  return (
    <li
      data-slot="run-cleanup-row"
      data-entry-id={entryId}
      data-active={active ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      data-result={outcome?.status}
      className="grid gap-1.5 rounded-md border px-3 py-2"
    >
      <div className="flex items-start gap-2">
        <Checkbox
          id={ids.box}
          checked={selected && !done}
          disabled={running || done || summary === null}
          aria-describedby={ids.notes}
          onCheckedChange={(checked) => {
            onSelect(checked === true);
          }}
          className="mt-0.5"
        />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <Label htmlFor={ids.box} className="font-normal">
            {t('cleanup.run', { when: whenText(dueAt, context) })}
          </Label>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs">
            <RunSession hostId={hostId} entryId={entryId} onOpen={onOpenSession} />
            {branch === null ? null : (
              <span className="text-muted-foreground max-w-56 truncate font-mono" title={branch}>
                {branch}
              </span>
            )}
            {summary === null ? null : (
              <Badge variant={active ? 'warning' : 'outline'} data-slot="run-cleanup-active">
                {active ? t('cleanup.active') : t('cleanup.inactive')}
              </Badge>
            )}
          </div>
          <div id={ids.notes} className="grid gap-0.5 text-2xs">
            {check.status === 'loading' ? (
              <span
                className="text-muted-foreground flex items-center gap-1.5"
                data-slot="run-cleanup-checking"
              >
                <Spinner className="size-3" />
                {t('cleanup.checking')}
              </span>
            ) : check.status === 'failed' ? (
              <span className="text-destructive" data-slot="run-cleanup-check-failed">
                {t('cleanup.checkFailed', { error: tError(check.error) })}
              </span>
            ) : (
              <span data-slot="run-cleanup-facts" className="text-muted-foreground">
                {factsText(check.value, t)}
              </span>
            )}
            {inspection !== null && !inspection.branchMerged && !done ? (
              <span className="text-muted-foreground">{t('cleanup.keepsBranch')}</span>
            ) : null}
            {warnings.map((warning) => (
              <span key={warning} className="text-warning" data-slot="run-cleanup-warning">
                {warning}
              </span>
            ))}
          </div>
          {step === null ? null : (
            <span className="text-muted-foreground flex items-center gap-1.5 text-2xs" role="status">
              <Spinner className="size-3" />
              {t(`cleanup.steps.${step}`)}
            </span>
          )}
          {done ? (
            <span className="text-success flex items-center gap-1.5 text-2xs" data-slot="run-cleanup-done">
              <CircleCheckIcon aria-hidden className="size-3" />
              {t('cleanup.done')}
            </span>
          ) : null}
          {failure}
        </div>
      </div>
    </li>
  );
}

/**
 * "Clean up…" of a plan (WP-161 §G): the runs of the plan that still have their worktree, each with
 * its date, whether it still works, and what `worktree.inspect` found ("merged, clean", "2 files
 * changed", "3 commits not pushed") – checked one after the other. Preselected only merged, clean runs
 * that do not work any more (`@web/lib/worktree-cleanup`); running runs and unsaved work only when
 * picked on purpose, with a warning. "Clean up selected" does per run what the single cleanup does:
 * `session.close` while a process runs, `worktree.remove` (the branch only when merged, `force` only
 * for picked open work), then `session.setArchived`. Never automatic. Errors stay in their row; a
 * failed teardown offers "Delete anyway". While it runs the dialog cannot close (`onBusyChange`).
 */
export function RunCleanup({
  hostId,
  schedule,
  zone,
  onBack,
  onBusyChange,
  onOpenSession,
}: {
  hostId: HostId;
  schedule: ScheduleSummary;
  /** The computer's zone (null = the window's). */
  zone: string | null;
  onBack: () => void;
  onBusyChange: (busy: boolean) => void;
  onOpenSession: (sessionKey: string, archived: boolean) => void;
}) {
  const t = useScheduleT();
  const { language } = useI18n();
  const headingId = useId();
  const now = useNow(ACTIVE_TICK_MS);
  const context: WhenContext = { now, zone, t, language };
  const entries = useSummaries();
  // The runs when the view opened: a cleaned-up run keeps its row with its result.
  const [runs] = useState<readonly EntryId[]>(() =>
    runWorktreesOf(entries, hostId, schedule.id).map((entry) => entry.summary.entryId),
  );
  const [checks, setChecks] = useState<ReadonlyMap<EntryId, Check>>(new Map());
  const [choices, setChoices] = useState<ReadonlyMap<EntryId, boolean>>(new Map());
  const [outcomes, setOutcomes] = useState<ReadonlyMap<EntryId, Outcome>>(new Map());
  const [current, setCurrent] = useState<{ entryId: EntryId; step: Step } | null>(null);
  const [running, setRunning] = useState(false);
  const summaries = useMemo(() => {
    const map = new Map<EntryId, SessionSummary>();
    for (const entry of entries) if (entry.hostId === hostId) map.set(entry.summary.entryId, entry.summary);
    return map;
  }, [entries, hostId]);
  // The runs' sessions as last rendered – read by the steps of a cleanup between their awaits.
  const latest = useRef(summaries);
  useEffect(() => {
    latest.current = summaries;
  }, [summaries]);

  // One check after the other – git runs on the computer for each.
  useEffect(() => {
    const run = { active: true };
    void (async () => {
      for (const entryId of runs) {
        let check: Check;
        try {
          check = {
            status: 'ready',
            value: await sendHostCommand(hostId, { name: 'worktree.inspect', entryId }),
          };
        } catch (caught) {
          check = { status: 'failed', error: errorPayloadOf(caught) };
        }
        if (!run.active) return;
        setChecks((map) => new Map(map).set(entryId, check));
      }
    })();
    return () => {
      run.active = false;
    };
  }, [hostId, runs]);

  const isSelected = (entryId: EntryId): boolean => {
    if (outcomes.get(entryId)?.status === 'done') return false;
    const chosen = choices.get(entryId);
    if (chosen !== undefined) return chosen;
    const check = checks.get(entryId);
    if (check?.status !== 'ready') return false;
    const summary = summaries.get(entryId);
    return summary !== undefined && isPreselected(check.value, isRunActive(summary, now));
  };
  const picked = runs.filter(isSelected);

  const setOutcome = (entryId: EntryId, outcome: Outcome) => {
    setOutcomes((map) => new Map(map).set(entryId, outcome));
  };

  const cleanOne = async (entryId: EntryId, skipTeardown: boolean): Promise<void> => {
    const check = checks.get(entryId);
    const plan = runCleanupPlan(check?.status === 'ready' ? check.value : null);
    try {
      const summary = latest.current.get(entryId) ?? null;
      // A retry after a failed archive step: the worktree is gone already.
      if (liveWorktree(summary?.worktree) !== null) {
        if (needsClose(summary)) {
          setCurrent({ entryId, step: 'close' });
          await sendHostCommand(hostId, { name: 'session.close', entryId });
        }
        setCurrent({ entryId, step: 'remove' });
        await sendHostCommand(hostId, {
          name: 'worktree.remove',
          entryId,
          deleteBranch: plan.deleteBranch,
          force: plan.force,
          skipTeardown,
        });
      }
      if (summary?.archived !== true) {
        setCurrent({ entryId, step: 'archive' });
        await sendHostCommand(hostId, { name: 'session.setArchived', entryId, archived: true });
      }
      setOutcome(entryId, { status: 'done' });
    } catch (caught) {
      const error = errorPayloadOf(caught);
      const dirty = dirtyWork(error);
      if (dirty !== null) {
        // The worktree changed since the check: show what is open now and drop the choice – picking it
        // again (with the warning) deletes it anyway.
        const merged = check?.status === 'ready' && check.value.branchMerged;
        setChecks((map) =>
          new Map(map).set(entryId, {
            status: 'ready',
            value: { dirtyFiles: dirty.files, unpushedCommits: dirty.commits, branchMerged: merged },
          }),
        );
        setChoices((map) => new Map(map).set(entryId, false));
      }
      setOutcome(entryId, { status: 'failed', error });
    }
  };

  const start = async (targets: readonly EntryId[], skipTeardown: boolean) => {
    if (running || targets.length === 0) return;
    setRunning(true);
    onBusyChange(true);
    setOutcomes((map) => {
      const next = new Map(map);
      for (const entryId of targets) next.delete(entryId);
      return next;
    });
    for (const entryId of targets) await cleanOne(entryId, skipTeardown);
    setCurrent(null);
    setRunning(false);
    onBusyChange(false);
  };

  const losing = picked.some((entryId) => {
    const check = checks.get(entryId);
    const summary = summaries.get(entryId);
    return (
      (summary !== undefined && isRunActive(summary, now)) ||
      runCleanupPlan(check?.status === 'ready' ? check.value : null).force
    );
  });

  return (
    <section data-slot="run-cleanup" aria-labelledby={headingId} className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 py-4">
        <div className="flex items-center gap-1.5">
          <IconButton
            label={t('cleanup.back')}
            data-action="run-cleanup-back"
            disabled={running}
            onClick={onBack}
          >
            <ArrowLeftIcon aria-hidden />
          </IconButton>
          <h3 id={headingId} className="text-sm font-semibold">
            {t('cleanup.title', { name: schedule.name })}
          </h3>
        </div>
        <p className="text-muted-foreground text-xs">{t('cleanup.description')}</p>
        {runs.length === 0 ? (
          <p className="text-muted-foreground text-xs" data-slot="run-cleanup-none">
            {t('cleanup.none')}
          </p>
        ) : (
          <ul aria-label={t('cleanup.runs')} className="grid gap-2">
            {runs.map((entryId) => (
              <RunRow
                key={entryId}
                hostId={hostId}
                entryId={entryId}
                check={checks.get(entryId) ?? LOADING}
                selected={isSelected(entryId)}
                step={current?.entryId === entryId ? current.step : null}
                outcome={outcomes.get(entryId) ?? null}
                running={running}
                context={context}
                onSelect={(selected) => {
                  setChoices((map) => new Map(map).set(entryId, selected));
                }}
                onRetry={() => {
                  void start([entryId], true);
                }}
                onOpenSession={onOpenSession}
              />
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
        {running ? (
          <span className="text-muted-foreground mr-auto flex items-center gap-1.5 text-2xs">
            <Spinner className="size-3" />
            {t('cleanup.running')}
          </span>
        ) : null}
        <Button variant="ghost" data-action="run-cleanup-cancel" disabled={running} onClick={onBack}>
          {t('cleanup.back')}
        </Button>
        <Button
          variant={losing ? 'destructive' : 'default'}
          data-action="run-cleanup-confirm"
          disabled={running || picked.length === 0}
          onClick={() => {
            void start(picked, false);
          }}
        >
          <Trash2Icon aria-hidden />
          {t('cleanup.submit', { count: picked.length })}
        </Button>
      </div>
    </section>
  );
}
