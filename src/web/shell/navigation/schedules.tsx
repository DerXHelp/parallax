import { ClockAlertIcon, ClockIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import type { HostId, ScheduleId } from '@shared/common';
import type { ScheduledRunSummary, ScheduleSummary } from '@shared/schedules';
import { useI18n, type TranslationParams } from '@web/i18n';
import { cn } from '@web/lib/cn';
import { dueParts, summarizeSchedules, type DueParts, type SchedulesOverview } from '@web/lib/schedules';
import { useNow } from '@web/state/clock';
import { useHostStates } from '@web/state/hooks';
import { canSendTo, selectHostFeature } from '@web/state/hosts';
import { selectVisibleByFolder } from '@web/state/presentation';
import { clientStore, type ClientState } from '@web/state/store';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { requestShell, type ShellRequestOf } from '../requests';
import { DEFAULT_FEATURE_SLOTS, useFeatureSlots } from '../slots';

/**
 * WP-160 (§4.8, §4.9, ADR-315): scheduled sessions in the shell – only for computers with
 * `HostState.features.schedules` and only while features/schedules fills the slot `Schedules` (else
 * nobody takes the request `schedules`). The line at the top of the sidebar ("Scheduled (3) · next 09:00
 * · 1 missed"), the clock button of the rail (dot on problems), the badge of a run ("Scheduled · 09:00",
 * tooltip with plan and due time) and who may create a plan (entries in "New session", the favorites and
 * the settings menu). Times in the window's zone (`@web/lib/schedules`).
 * WP-161: done one-off plans are not counted (the line stays while one of them has a problem); the badge of
 * a message scheduled for later ("Message · 09:00", `summary.laterPromptAt`) and of held ones (a problem,
 * `summary.laterPromptsHeld`).
 */

/** The dialog "Schedules" (list; `hostId` + `draft`: the form of a new plan). False: nobody took it. */
export function openSchedules(request: Omit<ShellRequestOf<'schedules'>, 'kind'> = {}): boolean {
  return requestShell({ kind: 'schedules', ...request });
}

/** features/schedules filled the slot (the request has a taker). */
function useSchedulesSlot(): boolean {
  const { Schedules } = useFeatureSlots();
  return Schedules !== DEFAULT_FEATURE_SLOTS.Schedules;
}

function hostsWithSchedules(state: ClientState): HostId[] {
  return Object.keys(state.hosts).filter((hostId) => selectHostFeature(state, hostId, 'schedules'));
}

/** Some computer of the window has plans at all (a current server) – "Schedules…" of the settings menu. */
export function useSchedulesAvailable(): boolean {
  const slot = useSchedulesSlot();
  const any = useStore(clientStore, (state) => hostsWithSchedules(state).length > 0);
  return slot && any;
}

/**
 * A plan may be created on this computer from here: it has plans, and another computer lets this window
 * manage it (`schedule.save` is a manage command, WP-76 §B.13) – the entries "Run regularly…".
 */
export function useCanCreateSchedule(hostId: HostId): boolean {
  const slot = useSchedulesSlot();
  const allowed = useStore(
    clientStore,
    (state) => selectHostFeature(state, hostId, 'schedules') && canSendTo(hostId, 'schedule.save', state),
  );
  return slot && allowed;
}

/** The plan lists of the computers with plans (stable references: `useShallow` compares them). */
function selectScheduleLists(state: ClientState): (readonly ScheduleSummary[])[] {
  const lists: (readonly ScheduleSummary[])[] = [];
  for (const hostId of hostsWithSchedules(state)) {
    // WP-164: plans in projects hidden while presenting do not count.
    const list = selectVisibleByFolder(state, hostId, state.hosts[hostId]?.hostState?.schedules ?? []);
    if (list.length > 0) lists.push(list);
  }
  return lists;
}

/**
 * Count, next start and problems over every computer; null while nothing is to be shown (WP-161: only
 * done one-off plans without a problem).
 */
function useSchedulesOverview(): SchedulesOverview | null {
  const slot = useSchedulesSlot();
  const lists = useStore(clientStore, useShallow(selectScheduleLists));
  const overview = useMemo(() => summarizeSchedules(lists), [lists]);
  return slot && (overview.count > 0 || overview.problems > 0) ? overview : null;
}

type Translate = ReturnType<typeof useI18n>['t'];

/** "09:00", "Mon 09:00" or "12/15 09:00" (`navigation.schedules.at.*`). */
function whenText(t: Translate, parts: DueParts): string {
  const params: TranslationParams = { weekday: parts.weekday, date: parts.date, time: parts.time };
  return t(`navigation.schedules.at.${parts.when}`, params);
}

/** Once a minute: enough for "today" and the hour of a due time. */
const CLOCK_MS = 60_000;

/** Quiet "·" between the parts of the line (decorative). */
function Dot() {
  return (
    <span aria-hidden className="shrink-0 opacity-60">
      ·
    </span>
  );
}

/**
 * The line at the top of the sidebar (only with plans): "Scheduled (3) · next 09:00", with problems since
 * the user last looked "· 1 missed" (or "· 2 problems") in the warning color. A click opens the dialog.
 * WP-161: only done one-off plans left, one of them with a problem: "Schedules · 1 missed".
 */
export function SchedulesLine() {
  const { t, language } = useI18n();
  const overview = useSchedulesOverview();
  const now = useNow(CLOCK_MS);
  if (overview === null) return null;
  const next = overview.nextAt === null ? null : whenText(t, dueParts(overview.nextAt, now, language));
  return (
    <div data-slot="schedules-line" className="mx-1.5 mb-1 flex shrink-0">
      <Button
        variant="ghost"
        size="sm"
        data-action="open-schedules"
        data-problems={overview.problems > 0 || undefined}
        className="text-muted-foreground h-6 w-full min-w-0 justify-start gap-1 px-1.5 text-2xs"
        onClick={() => {
          openSchedules();
        }}
      >
        <ClockIcon aria-hidden className="size-3" />
        <span className="shrink-0">
          {overview.count > 0
            ? t('navigation.schedules.line', { count: overview.count })
            : t('navigation.schedules.lineDone')}
        </span>
        {next === null ? null : (
          <>
            <Dot />
            <span data-slot="schedules-next" className="min-w-0 truncate">
              {t('navigation.schedules.next', { when: next })}
            </span>
          </>
        )}
        {overview.problemKind === null ? null : (
          <>
            <Dot />
            <span data-slot="schedules-problems" className="text-warning shrink-0 font-medium">
              {t(`navigation.schedules.problems.${overview.problemKind}`, { count: overview.problems })}
            </span>
          </>
        )}
      </Button>
    </div>
  );
}

/** The clock button of the collapsed sidebar (only with plans); a dot and the count in words on problems. */
export function SchedulesRailButton() {
  const { t } = useI18n();
  const overview = useSchedulesOverview();
  if (overview === null) return null;
  const problems = overview.problems > 0;
  return (
    <IconButton
      label={
        problems
          ? t('navigation.schedules.railProblems', { count: overview.problems })
          : t('navigation.schedules.rail')
      }
      tooltipSide="right"
      size="icon"
      data-action="rail-schedules"
      data-problems={problems || undefined}
      className="relative"
      onClick={() => {
        openSchedules();
      }}
    >
      <ClockIcon aria-hidden />
      {problems ? (
        <span
          aria-hidden
          data-slot="rail-schedules-dot"
          className="bg-warning pointer-events-none absolute top-1 right-1 size-1.5 rounded-full"
        />
      ) : null}
    </IconButton>
  );
}

/** Names of the plans per computer: the badge of a run names its plan (a deleted plan: none). */
export interface ScheduleNames {
  get(hostId: HostId, scheduleId: ScheduleId): string | null;
}

export function useScheduleNames(): ScheduleNames {
  const hostStates = useHostStates();
  return useMemo(() => {
    const names = new Map<string, string>();
    for (const [hostId, state] of Object.entries(hostStates)) {
      for (const plan of state.schedules) names.set(`${hostId}|${plan.id}`, plan.name);
    }
    return { get: (hostId, scheduleId) => names.get(`${hostId}|${scheduleId}`) ?? null };
  }, [hostStates]);
}

/** The texts of a run's badge: "Scheduled · 09:00" and the tooltip line with plan and due time. */
export interface ScheduledRunTexts {
  badge: string;
  detail: string;
}

export function useScheduledRunTexts(
  run: ScheduledRunSummary | null,
  name: string | null,
  now: number,
): ScheduledRunTexts | null {
  const { t, language } = useI18n();
  if (run === null) return null;
  const parts = dueParts(run.dueAt, now, language);
  const at = { weekday: parts.weekday, date: parts.date, time: parts.time };
  return {
    badge: t('navigation.schedules.badge', { when: whenText(t, parts) }),
    detail:
      name === null
        ? t('navigation.schedules.detailDeleted', at)
        : t('navigation.schedules.detail', { ...at, name }),
  };
}

/**
 * The badge of a run in its sidebar row (the row's tooltip carries the detail). It gives way first, so the
 * context value stays inside the row (WP-167).
 */
export function ScheduleBadge({ text, className }: { text: string; className?: string }) {
  return (
    <span data-slot="row-scheduled" className={cn('flex min-w-4 shrink-[4] items-center gap-0.5', className)}>
      <ClockIcon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  );
}

/**
 * WP-161: the badge of messages scheduled for later in a sidebar row – "Message · 09:00" (`laterPromptAt`,
 * the earliest waiting one) or, as a problem, "Message held" (`laterPromptsHeld`: stopped by the emergency
 * stop, too late, failed – they wait for the user); the row's tooltip names both.
 */
export interface LaterPromptTexts {
  /** The badge: held ones first (a problem), else the next due time. */
  badge: string;
  held: boolean;
  /** Tooltip lines (`held`: the line of the held ones, in the warning color). */
  details: { text: string; held: boolean }[];
}

export function useLaterPromptTexts(at: string | null, held: number, now: number): LaterPromptTexts | null {
  const { t, language } = useI18n();
  if (at === null && held <= 0) return null;
  const details: LaterPromptTexts['details'] = [];
  let badge: string | null = null;
  if (held > 0) {
    badge = t('navigation.schedules.messageHeld', { count: held });
    details.push({ text: t('navigation.schedules.messageHeldDetail', { count: held }), held: true });
  }
  if (at !== null) {
    const parts = dueParts(at, now, language);
    badge ??= t('navigation.schedules.message', { when: whenText(t, parts) });
    const due = { weekday: parts.weekday, date: parts.date, time: parts.time };
    details.unshift({ text: t('navigation.schedules.messageDetail', due), held: false });
  }
  return { badge: badge ?? '', held: held > 0, details };
}

/** The badge of messages scheduled for later (warning color while some are held). */
export function LaterPromptBadge({ texts }: { texts: LaterPromptTexts }) {
  const Icon = texts.held ? ClockAlertIcon : ClockIcon;
  return (
    <span
      data-slot="row-later-prompt"
      data-held={texts.held || undefined}
      className={cn('flex min-w-4 shrink-[4] items-center gap-0.5', texts.held && 'text-warning font-medium')}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{texts.badge}</span>
    </span>
  );
}
