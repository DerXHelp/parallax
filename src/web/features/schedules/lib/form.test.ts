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
  recurrenceOf,
  scheduleInputOf,
  toggleDay,
  type ScheduleDraft,
} from './form';

/** WP-160 §4.2/§4.3: the form as data – prefill, rhythm rules, mode preselection, the save input. */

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
    expect([...draftIssues(valid(), WIN32_PATHS, true)]).toEqual([]);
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
    );
    expect([...issues].sort()).toEqual(['base', 'cwd', 'days', 'name', 'profile', 'prompt', 'times']);
    expect([
      ...draftIssues(valid({ kind: 'interval', from: '18:00', until: '08:00' }), WIN32_PATHS, true),
    ]).toEqual(['window']);
  });

  it('a folder the computer’s rules reject (UNC on Windows, relative on Linux) counts as a folder problem', () => {
    expect(draftIssues(valid({ cwd: '\\\\server\\share' }), WIN32_PATHS, true).has('cwd')).toBe(true);
    expect(draftIssues(valid({ cwd: 'work/sample' }), POSIX_PATHS, true).has('cwd')).toBe(true);
    expect(draftIssues(valid({ cwd: '/home/user/work' }), POSIX_PATHS, true).size).toBe(0);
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
    expect(scheduleInputOf(valid({ worktree: true }), STANDARD_PROFILE_ID, null)?.worktree).toEqual({});
    const stored = sampleSchedule();
    expect(scheduleInputOf(draftOf(LOCAL_HOST_ID, stored), STANDARD_PROFILE_ID, 'auto')?.id).toBe(stored.id);
  });

  it('null for what the contract refuses', () => {
    expect(scheduleInputOf(valid({ times: ['09:00', '09:10'] }), STANDARD_PROFILE_ID, 'auto')).toBeNull();
    expect(scheduleInputOf(valid({ name: 'x'.repeat(81) }), STANDARD_PROFILE_ID, 'auto')).toBeNull();
  });
});
