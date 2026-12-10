import { LIMITS, isValidGitRefName, type HostId, type PermissionMode, type ProfileId } from '@shared/common';
import type { ModelOption } from '@shared/model';
import type { PathRules } from '@shared/paths';
import {
  minutesOf,
  scheduleInputSchema,
  timeOfDaySchema,
  timesFarEnoughApart,
  type Schedule,
  type ScheduleId,
  type ScheduleInput,
  type ScheduleRecurrence,
  type Weekday,
} from '@shared/schedules';
import { WORK_DAYS } from './describe';

/**
 * The form of a plan (WP-160 §4.2, §4.3) as plain data: the draft the fields edit, its problems and
 * the `schedule.save` input it becomes. Both rhythm kinds keep their fields, so switching the kind
 * loses nothing. Pure – no React, no store.
 */

export type RecurrenceKind = ScheduleRecurrence['kind'];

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
  kind: RecurrenceKind;
  days: Weekday[];
  /** `weekly`: 1–4 times (`HH:MM`, '' while typed empty). */
  times: string[];
  /** `interval`. */
  everyHours: number;
  from: string;
  until: string;
  paused: boolean;
}

export interface DraftPrefill {
  cwd?: string;
  profileId?: ProfileId;
  worktree?: boolean;
}

/** A new plan: weekdays at 09:00, mode preselected, prefilled from "New session" or a favorite. */
export function newDraft(hostId: HostId, prefill: DraftPrefill = {}): ScheduleDraft {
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
    kind: 'weekly',
    days: [...WORK_DAYS],
    times: ['09:00'],
    everyHours: 2,
    from: '08:00',
    until: '18:00',
    paused: false,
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
    kind: recurrence.kind,
    days: [...recurrence.days],
    ...(recurrence.kind === 'weekly'
      ? { times: [...recurrence.times] }
      : { everyHours: recurrence.everyHours, from: recurrence.from, until: recurrence.until }),
    paused: schedule.paused,
  };
}

/** Toggles one weekday (kept sorted, as the contract wants). */
export function toggleDay(days: readonly Weekday[], day: Weekday): Weekday[] {
  const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
  return next.sort((a, b) => a - b);
}

/** The rhythm of the draft; null while it is not valid (preview, saving). */
export function recurrenceOf(draft: ScheduleDraft): ScheduleRecurrence | null {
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

export type DraftIssue = 'name' | 'cwd' | 'prompt' | 'profile' | 'days' | 'times' | 'window' | 'base';

/**
 * What keeps the draft from being saved. `profileUsable`: a profile is chosen and has no blocking
 * findings. A rejected folder (UNC, device …) counts as `cwd` too – the form shows the server's text.
 */
export function draftIssues(
  draft: ScheduleDraft,
  rules: PathRules,
  profileUsable: boolean,
): ReadonlySet<DraftIssue> {
  const issues = new Set<DraftIssue>();
  const name = draft.name.trim();
  if (name === '' || name.length > LIMITS.scheduleNameChars) issues.add('name');
  const cwd = draft.cwd.trim();
  if (cwd === '' || rules.issue(cwd) !== null) issues.add('cwd');
  if (draft.prompt.trim() === '' || draft.prompt.length > LIMITS.schedulePromptChars) issues.add('prompt');
  if (!profileUsable) issues.add('profile');
  if (draft.days.length === 0) issues.add('days');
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

/** The `schedule.save` input of a valid draft; null when the contract refuses it. */
export function scheduleInputOf(
  draft: ScheduleDraft,
  profileId: ProfileId,
  mode: PermissionMode | null,
): ScheduleInput | null {
  const recurrence = recurrenceOf(draft);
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
    paused: draft.paused,
  });
  return parsed.success ? parsed.data : null;
}
