import { LIMITS, isValidGitRefName, type HostId, type PermissionMode, type ProfileId } from '@shared/common';
import type { ModelOption } from '@shared/model';
import type { PathRules } from '@shared/paths';
import {
  fallbackRecurrence,
  minutesOf,
  scheduleInputSchema,
  timeOfDaySchema,
  timesFarEnoughApart,
  validateOnce,
  type Schedule,
  type ScheduleId,
  type ScheduleInput,
  type ScheduleOnce,
  type ScheduleRecurrence,
  type Weekday,
} from '@shared/schedules';
import { WORK_DAYS } from './describe';
import { parseOnce } from './once';

/**
 * The form of a plan (WP-160 §4.2, §4.3; WP-161 §A, §B, §D) as plain data: the draft the fields edit,
 * its problems and the `schedule.save` input it becomes. Every rhythm kind keeps its fields, so
 * switching the kind loses nothing. The fields of stage 2 (one-off, threshold, maximum run time) go
 * out only to a computer with `features.schedulesV2` – an older one keeps what it stored. Pure – no
 * React, no store.
 */

export type RecurrenceKind = ScheduleRecurrence['kind'];
/** The rhythm of the form: recurring (`weekly`, `interval`) or one-off (`once`, stage 2). */
export type RhythmKind = RecurrenceKind | 'once';

/** The mode field: untouched (the form preselects, §4.2) or an explicit choice (null = profile default). */
export type ModeChoice = { explicit: false } | { explicit: true; mode: PermissionMode | null };

export interface ScheduleDraft {
  /** null = a new plan. */
  id: ScheduleId | null;
  hostId: HostId;
  name: string;
  cwd: string;
  /** null = the computer's default profile. */
  profileId: ProfileId | null;
  prompt: string;
  /** null = the profile's default model. */
  model: string | null;
  mode: ModeChoice;
  worktree: boolean;
  /** '' = the current branch. */
  baseRef: string;
  kind: RhythmKind;
  days: Weekday[];
  /** `weekly`: 1–4 times (`HH:MM`, '' while typed empty). */
  times: string[];
  /** `interval`. */
  everyHours: number;
  from: string;
  until: string;
  /** `once`: `YYYY-MM-DD` and `HH:MM` in the computer's zone ('' while typed empty). */
  onceDate: string;
  onceTime: string;
  /**
   * WP-167: the stored time of a one-off plan that is not done yet. Kept unchanged it may lie in the
   * past (its start waits for the end of a limit) – name and prompt can still be changed.
   */
  savedOnce: ScheduleOnce | null;
  /** Stage 2: stop an unattended run after this many minutes; null = never. */
  maxRuntimeMinutes: number | null;
  /** Stage 2: start only while the 5-hour window is below this percentage; null = always. */
  startBelowPercent: number | null;
}

export interface DraftPrefill {
  cwd?: string;
  profileId?: ProfileId;
  worktree?: boolean;
}

/** The threshold a switched-on "only start below …" begins with (WP-161 §B). */
export const DEFAULT_START_BELOW_PERCENT = 80;
/** The choices of the threshold: 50 … 95 in steps of 5 (`scheduleStartBelowSchema`). */
export const START_BELOW_CHOICES: readonly number[] = Array.from(
  { length: 10 },
  (_, index) => 50 + index * 5,
);

/**
 * A new plan: weekdays at 09:00, mode preselected, prefilled from "New session" or a favorite.
 * `once`: a one-off plan at this time (stage 2 only – "Start later or regularly…").
 */
export function newDraft(
  hostId: HostId,
  prefill: DraftPrefill = {},
  once: ScheduleOnce | null = null,
): ScheduleDraft {
  return {
    id: null,
    hostId,
    name: '',
    cwd: prefill.cwd ?? '',
    profileId: prefill.profileId ?? null,
    prompt: '',
    model: null,
    mode: { explicit: false },
    worktree: prefill.worktree ?? false,
    baseRef: '',
    kind: once === null ? 'weekly' : 'once',
    days: [...WORK_DAYS],
    times: ['09:00'],
    everyHours: 2,
    from: '08:00',
    until: '18:00',
    onceDate: once?.date ?? '',
    onceTime: once?.time ?? '',
    savedOnce: null,
    maxRuntimeMinutes: null,
    startBelowPercent: null,
  };
}

/** The draft of a stored plan (its mode counts as chosen). */
export function draftOf(hostId: HostId, schedule: Schedule): ScheduleDraft {
  const base = newDraft(hostId);
  const { recurrence } = schedule;
  return {
    ...base,
    id: schedule.id,
    name: schedule.name,
    cwd: schedule.cwd,
    profileId: schedule.profileId,
    prompt: schedule.prompt,
    model: schedule.model,
    mode: { explicit: true, mode: schedule.permissionMode },
    worktree: schedule.worktree !== null,
    baseRef: schedule.worktree?.baseRef ?? '',
    kind: schedule.once === null ? recurrence.kind : 'once',
    days: [...recurrence.days],
    ...(recurrence.kind === 'weekly'
      ? { times: [...recurrence.times] }
      : { everyHours: recurrence.everyHours, from: recurrence.from, until: recurrence.until }),
    onceDate: schedule.once?.date ?? '',
    onceTime: schedule.once?.time ?? '',
    savedOnce: schedule.completedAt === null ? schedule.once : null,
    maxRuntimeMinutes: schedule.maxRuntimeMinutes,
    startBelowPercent: schedule.startBelowPercent,
  };
}

/** "Schedule again" of a done one-off plan: the same plan at a new time, everything else kept. */
export function rescheduleDraft(draft: ScheduleDraft, once: ScheduleOnce): ScheduleDraft {
  return { ...draft, kind: 'once', onceDate: once.date, onceTime: once.time };
}

/** Toggles one weekday (kept sorted, as the contract wants). */
export function toggleDay(days: readonly Weekday[], day: Weekday): Weekday[] {
  const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
  return next.sort((a, b) => a - b);
}

/** The recurring rhythm of the draft; null while it is not valid (preview, saving) or one-off. */
export function recurrenceOf(draft: ScheduleDraft): ScheduleRecurrence | null {
  if (draft.kind === 'once') return null;
  const days = [...new Set(draft.days)].sort((a, b) => a - b);
  if (days.length === 0) return null;
  if (draft.kind === 'weekly') {
    if (!weeklyTimesValid(draft.times)) return null;
    return { kind: 'weekly', days, times: [...draft.times].sort((a, b) => minutesOf(a) - minutesOf(b)) };
  }
  if (!intervalWindowValid(draft.from, draft.until)) return null;
  return { kind: 'interval', everyHours: draft.everyHours, from: draft.from, until: draft.until, days };
}

/** 1–4 valid times, pairwise at least 60 minutes apart (also across midnight). */
export function weeklyTimesValid(times: readonly string[]): boolean {
  if (times.length === 0 || times.length > LIMITS.scheduleTimesMax) return false;
  if (!times.every((time) => timeOfDaySchema.safeParse(time).success)) return false;
  return timesFarEnoughApart(times);
}

/** Both times valid and `from` before `until` on the same day. */
export function intervalWindowValid(from: string, until: string): boolean {
  if (!timeOfDaySchema.safeParse(from).success || !timeOfDaySchema.safeParse(until).success) return false;
  return minutesOf(from) < minutesOf(until);
}

/** The one-off time of the draft; null while date or time is not valid. */
export function onceOf(draft: Pick<ScheduleDraft, 'onceDate' | 'onceTime'>): ScheduleOnce | null {
  return parseOnce(draft.onceDate, draft.onceTime);
}

export type OnceIssue = 'invalid' | 'past' | 'too_far';

/** The one-off time is still the stored one of a plan that is not done (`savedOnce`). */
export function onceUnchanged(
  draft: Pick<ScheduleDraft, 'onceDate' | 'onceTime'> & Partial<Pick<ScheduleDraft, 'savedOnce'>>,
): boolean {
  const saved = draft.savedOnce ?? null;
  return saved !== null && saved.date === draft.onceDate && saved.time === draft.onceTime;
}

/**
 * What is wrong with the one-off time at `now` in the computer's `zone` (the server checks again); an
 * unchanged time of a waiting plan is always fine.
 */
export function onceIssue(
  draft: Pick<ScheduleDraft, 'onceDate' | 'onceTime'> & Partial<Pick<ScheduleDraft, 'savedOnce'>>,
  now: number,
  zone: string,
): OnceIssue | null {
  const once = onceOf(draft);
  if (once === null) return 'invalid';
  if (onceUnchanged(draft)) return null;
  return validateOnce(once, new Date(now), zone);
}

export type DraftIssue =
  'name' | 'cwd' | 'prompt' | 'profile' | 'days' | 'times' | 'window' | 'base' | 'once';

/** Where the draft goes: the computer's stage-2 support, the clock and its zone (one-off time). */
export interface DraftTarget {
  schedulesV2: boolean;
  now: number;
  zone: string;
}

/**
 * What keeps the draft from being saved. `profileUsable`: a profile is chosen and has no blocking
 * findings. A rejected folder (UNC, device …) counts as `cwd` too – the form shows the server's text.
 * A one-off plan needs a computer with `schedulesV2` and a time from a minute to 365 days ahead.
 */
export function draftIssues(
  draft: ScheduleDraft,
  rules: PathRules,
  profileUsable: boolean,
  target: DraftTarget,
): ReadonlySet<DraftIssue> {
  const issues = new Set<DraftIssue>();
  const name = draft.name.trim();
  if (name === '' || name.length > LIMITS.scheduleNameChars) issues.add('name');
  const cwd = draft.cwd.trim();
  if (cwd === '' || rules.issue(cwd) !== null) issues.add('cwd');
  if (draft.prompt.trim() === '' || draft.prompt.length > LIMITS.schedulePromptChars) issues.add('prompt');
  if (!profileUsable) issues.add('profile');
  if (draft.kind === 'once') {
    if (!target.schedulesV2 || onceIssue(draft, target.now, target.zone) !== null) issues.add('once');
  } else if (draft.days.length === 0) issues.add('days');
  if (draft.kind === 'weekly' && !weeklyTimesValid(draft.times)) issues.add('times');
  if (draft.kind === 'interval' && !intervalWindowValid(draft.from, draft.until)) issues.add('window');
  if (draft.worktree && draft.baseRef.trim() !== '' && !isValidGitRefName(draft.baseRef.trim())) {
    issues.add('base');
  }
  return issues;
}

/**
 * Whether the model can use Auto: the stored catalog of the profile says so for the chosen model
 * (null = the profile's default model, else the CLI default `default`). null = unknown (no catalog,
 * or the model is not in it).
 */
export function autoSupport(
  models: readonly ModelOption[] | null,
  model: string | null,
  profileDefaultModel: string | null,
): boolean | null {
  if (models === null) return null;
  const value = model ?? profileDefaultModel ?? 'default';
  return models.find((option) => option.value === value)?.supportsAutoMode ?? null;
}

/**
 * The mode the plan gets: the explicit choice when the form offers it (not `auto` for a model that
 * cannot, not bypass without the profile's permission – then the profile default), else the
 * preselection: Auto, or the profile default when the catalog says the model cannot (§4.2).
 */
export function effectiveMode(
  choice: ModeChoice,
  offered: readonly PermissionMode[],
  auto: boolean | null,
): PermissionMode | null {
  if (!choice.explicit) return auto === false ? null : 'auto';
  const { mode } = choice;
  if (mode === null) return null;
  if (!offered.includes(mode)) return null;
  if (mode === 'auto' && auto === false) return null;
  return mode;
}

/**
 * The `schedule.save` input of a valid draft; null when the contract refuses it. `schedulesV2`: the
 * computer knows stage 2 – then `once`, `maxRuntimeMinutes` and `startBelowPercent` go along (a one-off
 * plan with its fallback rhythm for older webs); without it they are left out (the server keeps what it
 * stored) and a one-off plan cannot be saved. `paused`: what the plan is now – the form never changes it
 * (WP-167: the server ignores it for an existing plan, an older one would take it).
 */
export function scheduleInputOf(
  draft: ScheduleDraft,
  profileId: ProfileId,
  mode: PermissionMode | null,
  schedulesV2: boolean,
  paused = false,
): ScheduleInput | null {
  let once: ScheduleOnce | null = null;
  let recurrence: ScheduleRecurrence | null;
  if (draft.kind === 'once') {
    if (!schedulesV2) return null;
    once = onceOf(draft);
    recurrence = once === null ? null : fallbackRecurrence(once);
  } else {
    recurrence = recurrenceOf(draft);
  }
  if (recurrence === null) return null;
  const base = draft.baseRef.trim();
  const parsed = scheduleInputSchema.safeParse({
    ...(draft.id === null ? {} : { id: draft.id }),
    name: draft.name.trim(),
    cwd: draft.cwd.trim(),
    profileId,
    prompt: draft.prompt,
    model: draft.model,
    permissionMode: mode,
    worktree: draft.worktree ? (base === '' ? {} : { baseRef: base }) : null,
    recurrence,
    paused,
    ...(schedulesV2
      ? { once, maxRuntimeMinutes: draft.maxRuntimeMinutes, startBelowPercent: draft.startBelowPercent }
      : {}),
  });
  return parsed.success ? parsed.data : null;
}
