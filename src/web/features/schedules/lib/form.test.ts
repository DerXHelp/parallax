import { describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, STANDARD_PROFILE_ID } from '@shared/common';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import { sampleIntervalSchedule, sampleModelOption, sampleSchedule } from '@shared/samples';
import {
  autoSupport,
  draftIssues,
  draftOf,
  effectiveMode,
  newDraft,
  onceIssue,
  onceOf,
  recurrenceOf,
  rescheduleDraft,
  scheduleInputOf,
  toggleDay,
  type DraftTarget,
  type ScheduleDraft,
} from './form';

/**
 * WP-160 §4.2/§4.3: the form as data – prefill, rhythm rules, mode preselection, the save input.
 * WP-161: one-off plans, threshold and maximum run time – sent only to a computer with `schedulesV2`.
 */

const ZONE = 'Europe/Berlin';
/** Mon 2026-12-14 09:00 in Berlin. */
const NOW = Date.UTC(2026, 11, 14, 8, 0);
const OFF: DraftTarget = { schedulesV2: false, now: NOW, zone: ZONE };
const V2: DraftTarget = { schedulesV2: true, now: NOW, zone: ZONE };

const valid = (patch: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
  ...newDraft(LOCAL_HOST_ID, { cwd: 'D:\\work\\sample' }),
  name: 'Check',
  prompt: 'Check the dependencies.',
  ...patch,
});

describe('draft', () => {
  it('a new plan: weekdays 09:00, mode not chosen, prefill from "New session" or a favorite', () => {
    const draft = newDraft(LOCAL_HOST_ID, { cwd: 'D:\\x', profileId: STANDARD_PROFILE_ID, worktree: true });
    expect(draft).toMatchObject({
      id: null,
      cwd: 'D:\\x',
      profileId: STANDARD_PROFILE_ID,
      worktree: true,
      kind: 'weekly',
      days: [1, 2, 3, 4, 5],
      times: ['09:00'],
      mode: { explicit: false },
    });
  });

  it('a stored plan: its fields, its mode as chosen; an interval keeps the weekly defaults for a switch', () => {
    const weekly = draftOf(
      LOCAL_HOST_ID,
      sampleSchedule({ permissionMode: null, worktree: { baseRef: 'main' } }),
    );
    expect(weekly).toMatchObject({ mode: { explicit: true, mode: null }, worktree: true, baseRef: 'main' });
    const interval = draftOf(LOCAL_HOST_ID, sampleIntervalSchedule());
    expect(interval).toMatchObject({
      kind: 'interval',
      everyHours: 2,
      from: '08:00',
      until: '18:00',
      times: ['09:00'],
    });
    expect(interval.worktree).toBe(true);
    expect(interval.baseRef).toBe('');
  });

  it('days stay sorted and unique', () => {
    expect(toggleDay([1, 5], 3)).toEqual([1, 3, 5]);
    expect(toggleDay([1, 3, 5], 3)).toEqual([1, 5]);
  });
});

describe('rhythm rules', () => {
  it('weekly: 1–4 valid times at least 60 minutes apart, also across midnight', () => {
    expect(recurrenceOf(valid({ times: ['13:00', '09:00'] }))).toEqual({
      kind: 'weekly',
      days: [1, 2, 3, 4, 5],
      times: ['09:00', '13:00'],
    });
    expect(recurrenceOf(valid({ times: ['09:00', '09:59'] }))).toBeNull();
    expect(recurrenceOf(valid({ times: ['23:30', '00:10'] }))).toBeNull();
    expect(recurrenceOf(valid({ times: ['23:00', '00:00'] }))).not.toBeNull();
    expect(recurrenceOf(valid({ times: ['09:00', '09:00'] }))).toBeNull();
    expect(recurrenceOf(valid({ times: [''] }))).toBeNull();
    expect(recurrenceOf(valid({ times: [] }))).toBeNull();
    expect(recurrenceOf(valid({ days: [] }))).toBeNull();
  });

  it('interval: from before until on the same day', () => {
    const base = { kind: 'interval' as const, everyHours: 3 };
    expect(recurrenceOf(valid({ ...base, from: '08:00', until: '18:00' }))).toEqual({
      kind: 'interval',
      everyHours: 3,
      from: '08:00',
      until: '18:00',
      days: [1, 2, 3, 4, 5],
    });
    expect(recurrenceOf(valid({ ...base, from: '22:00', until: '02:00' }))).toBeNull();
    expect(recurrenceOf(valid({ ...base, from: '08:00', until: '08:00' }))).toBeNull();
  });
});

describe('draftIssues', () => {
  it('a valid draft has none; each field reports its own', () => {
    expect([...draftIssues(valid(), WIN32_PATHS, true, OFF)]).toEqual([]);
    const issues = draftIssues(
      valid({
        name: '  ',
        cwd: '',
        prompt: ' ',
        days: [],
        times: ['09:00', '09:30'],
        worktree: true,
        baseRef: 'a..b',
      }),
      WIN32_PATHS,
      false,
      OFF,
    );
    expect([...issues].sort()).toEqual(['base', 'cwd', 'days', 'name', 'profile', 'prompt', 'times']);
    expect([
      ...draftIssues(valid({ kind: 'interval', from: '18:00', until: '08:00' }), WIN32_PATHS, true, OFF),
    ]).toEqual(['window']);
  });

  it('a folder the computer’s rules reject (UNC on Windows, relative on Linux) counts as a folder problem', () => {
    expect(draftIssues(valid({ cwd: '\\\\server\\share' }), WIN32_PATHS, true, OFF).has('cwd')).toBe(true);
    expect(draftIssues(valid({ cwd: 'work/sample' }), POSIX_PATHS, true, OFF).has('cwd')).toBe(true);
    expect(draftIssues(valid({ cwd: '/home/user/work' }), POSIX_PATHS, true, OFF).size).toBe(0);
  });
});

describe('mode (§4.2)', () => {
  const models = [
    sampleModelOption({ value: 'default', supportsAutoMode: true }),
    sampleModelOption({ value: 'haiku', supportsAutoMode: false }),
    sampleModelOption({ value: 'opus', supportsAutoMode: true }),
  ];
  const offered = ['auto', 'default', 'acceptEdits', 'plan', 'dontAsk'] as const;

  it('auto support from the catalog: chosen model, else the profile default, else the CLI default', () => {
    expect(autoSupport(null, 'opus', null)).toBeNull();
    expect(autoSupport(models, 'haiku', null)).toBe(false);
    expect(autoSupport(models, null, 'haiku')).toBe(false);
    expect(autoSupport(models, null, null)).toBe(true);
    expect(autoSupport(models, 'unknown-model', null)).toBeNull();
  });

  it('preselected Auto, the profile default when the model cannot; explicit choices kept when offered', () => {
    expect(effectiveMode({ explicit: false }, offered, true)).toBe('auto');
    expect(effectiveMode({ explicit: false }, offered, null)).toBe('auto');
    expect(effectiveMode({ explicit: false }, offered, false)).toBeNull();
    expect(effectiveMode({ explicit: true, mode: 'dontAsk' }, offered, false)).toBe('dontAsk');
    expect(effectiveMode({ explicit: true, mode: 'auto' }, offered, false)).toBeNull();
    expect(effectiveMode({ explicit: true, mode: null }, offered, true)).toBeNull();
    // Bypass only when the profile allows it (then it is offered).
    expect(effectiveMode({ explicit: true, mode: 'bypassPermissions' }, offered, true)).toBeNull();
    expect(
      effectiveMode({ explicit: true, mode: 'bypassPermissions' }, [...offered, 'bypassPermissions'], true),
    ).toBe('bypassPermissions');
  });
});

describe('scheduleInputOf', () => {
  it('the save input of a valid draft (trimmed, worktree with or without base, id when editing)', () => {
    const input = scheduleInputOf(
      valid({ name: '  Check  ', worktree: true, baseRef: ' develop ', model: 'opus' }),
      STANDARD_PROFILE_ID,
      'auto',
      false,
    );
    expect(input).toEqual({
      name: 'Check',
      cwd: 'D:\\work\\sample',
      profileId: STANDARD_PROFILE_ID,
      prompt: 'Check the dependencies.',
      model: 'opus',
      permissionMode: 'auto',
      worktree: { baseRef: 'develop' },
      recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['09:00'] },
      paused: false,
    });
    expect(scheduleInputOf(valid({ worktree: true }), STANDARD_PROFILE_ID, null, false)?.worktree).toEqual(
      {},
    );
    const stored = sampleSchedule();
    expect(scheduleInputOf(draftOf(LOCAL_HOST_ID, stored), STANDARD_PROFILE_ID, 'auto', false)?.id).toBe(
      stored.id,
    );
  });

  it('null for what the contract refuses', () => {
    expect(
      scheduleInputOf(valid({ times: ['09:00', '09:10'] }), STANDARD_PROFILE_ID, 'auto', false),
    ).toBeNull();
    expect(scheduleInputOf(valid({ name: 'x'.repeat(81) }), STANDARD_PROFILE_ID, 'auto', false)).toBeNull();
  });
});

describe('one-off plans and the limits of a run (WP-161)', () => {
  const once = { date: '2026-12-15', time: '09:00' };

  it('a new one-off plan; a stored one with its time, threshold and maximum run time; "Schedule again"', () => {
    expect(newDraft(LOCAL_HOST_ID, {}, once)).toMatchObject({
      kind: 'once',
      onceDate: '2026-12-15',
      onceTime: '09:00',
      maxRuntimeMinutes: null,
      startBelowPercent: null,
    });
    expect(newDraft(LOCAL_HOST_ID)).toMatchObject({ kind: 'weekly', onceDate: '', onceTime: '' });
    const stored = draftOf(
      LOCAL_HOST_ID,
      sampleSchedule({
        once,
        recurrence: { kind: 'weekly', days: [2], times: ['09:00'] },
        maxRuntimeMinutes: 60,
        startBelowPercent: 80,
        completedAt: new Date(NOW).toISOString(),
      }),
    );
    expect(stored).toMatchObject({ kind: 'once', onceDate: '2026-12-15', onceTime: '09:00' });
    expect(stored).toMatchObject({ maxRuntimeMinutes: 60, startBelowPercent: 80 });
    expect(recurrenceOf(stored)).toBeNull();
    expect(rescheduleDraft(stored, { date: '2026-12-20', time: '07:30' })).toMatchObject({
      ...stored,
      onceDate: '2026-12-20',
      onceTime: '07:30',
    });
  });

  it('the one-off time: valid date and time, at least a minute and at most 365 days ahead', () => {
    expect(onceOf({ onceDate: '2026-12-15', onceTime: '09:00' })).toEqual(once);
    expect(onceOf({ onceDate: '2026-02-30', onceTime: '09:00' })).toBeNull();
    expect(onceOf({ onceDate: '2026-12-15', onceTime: '' })).toBeNull();
    expect(onceIssue({ onceDate: '2026-12-15', onceTime: '09:00' }, NOW, ZONE)).toBeNull();
    expect(onceIssue({ onceDate: '2026-12-14', onceTime: '09:00' }, NOW, ZONE)).toBe('past');
    expect(onceIssue({ onceDate: '2027-12-20', onceTime: '09:00' }, NOW, ZONE)).toBe('too_far');
    expect(onceIssue({ onceDate: '', onceTime: '09:00' }, NOW, ZONE)).toBe('invalid');
    const draft = valid({ kind: 'once', onceDate: '2026-12-15', onceTime: '09:00', days: [] });
    // Days do not matter for a one-off plan; without stage 2 it cannot be saved at all.
    expect([...draftIssues(draft, WIN32_PATHS, true, V2)]).toEqual([]);
    expect([...draftIssues(draft, WIN32_PATHS, true, OFF)]).toEqual(['once']);
    expect([
      ...draftIssues({ ...draft, onceDate: '2026-12-14', onceTime: '08:00' }, WIN32_PATHS, true, V2),
    ]).toEqual(['once']);
  });

  it('a waiting one-off plan keeps its time, also once it is over; a new or done one must be ahead (WP-167)', () => {
    const over = { date: '2026-12-14', time: '08:00' };
    const plan = {
      once: over,
      recurrence: { kind: 'weekly' as const, days: [1 as const], times: ['08:00'] },
    };
    const waiting = draftOf(LOCAL_HOST_ID, sampleSchedule({ ...plan, completedAt: null }));
    expect([...draftIssues({ ...waiting, name: 'Renamed' }, WIN32_PATHS, true, V2)]).toEqual([]);
    expect(onceIssue({ ...waiting, onceTime: '08:30' }, NOW, ZONE)).toBe('past');
    const done = draftOf(
      LOCAL_HOST_ID,
      sampleSchedule({ ...plan, completedAt: new Date(NOW).toISOString() }),
    );
    expect(onceIssue(done, NOW, ZONE)).toBe('past');
  });

  it('stage 2 sends once, threshold and maximum run time; a one-off plan with its fallback rhythm', () => {
    const weekly = scheduleInputOf(
      valid({ maxRuntimeMinutes: 60, startBelowPercent: 85 }),
      STANDARD_PROFILE_ID,
      'auto',
      true,
    );
    expect(weekly).toMatchObject({ once: null, maxRuntimeMinutes: 60, startBelowPercent: 85 });
    const oneOff = scheduleInputOf(
      valid({ kind: 'once', onceDate: '2026-12-15', onceTime: '09:00' }),
      STANDARD_PROFILE_ID,
      'auto',
      true,
    );
    expect(oneOff).toMatchObject({
      once,
      recurrence: { kind: 'weekly', days: [2], times: ['09:00'] },
      maxRuntimeMinutes: null,
      startBelowPercent: null,
    });
  });

  it('without stage 2 the new fields stay out (the computer keeps its values); a one-off plan is refused', () => {
    const input = scheduleInputOf(
      valid({ maxRuntimeMinutes: 60, startBelowPercent: 85 }),
      STANDARD_PROFILE_ID,
      'auto',
      false,
    );
    expect(input).not.toBeNull();
    expect(input !== null && 'once' in input).toBe(false);
    expect(input !== null && 'maxRuntimeMinutes' in input).toBe(false);
    expect(input !== null && 'startBelowPercent' in input).toBe(false);
    expect(
      scheduleInputOf(
        valid({ kind: 'once', onceDate: '2026-12-15', onceTime: '09:00' }),
        STANDARD_PROFILE_ID,
        'auto',
        false,
      ),
    ).toBeNull();
  });
});
