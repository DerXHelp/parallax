import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import { makeError } from '@shared/errors';
import { SLASH_GUARD } from './pastes';
import {
  dateFieldBounds,
  dateFieldValue,
  fieldsToMs,
  inOneHour,
  mergeTakenPrompt,
  scheduleErrorKey,
  sendAtProblem,
  takeRefusal,
  timeFieldValue,
  tomorrowAt,
} from './send-later';

/** WP-161 §2 C: "Send later" – fields in the window's time (built in local time here), bounds, "Edit". */

/** Monday 14.12.2026, 10:17:30 (local time). */
const NOW = new Date(2026, 11, 14, 10, 17, 30).getTime();
const DAY = 86_400_000;

const token = (id: number, paste: string) => `[#${String(id)} · ${String(paste.split('\n').length)} lines]`;

describe('fields in the window’s time', () => {
  it('date and time of a moment, and back', () => {
    expect(dateFieldValue(NOW)).toBe('2026-12-14');
    expect(timeFieldValue(NOW)).toBe('10:17');
    expect(fieldsToMs('2026-12-15', '09:05')).toBe(new Date(2026, 11, 15, 9, 5).getTime());
  });

  it('empty or impossible values are no moment', () => {
    expect(fieldsToMs('', '09:00')).toBeNull();
    expect(fieldsToMs('2026-12-15', '')).toBeNull();
    expect(fieldsToMs('2026-02-30', '09:00')).toBeNull();
    expect(fieldsToMs('2026-12-15', '24:00')).toBeNull();
  });

  it('quick choices: in 1 h on the next full minute, tomorrow 9:00', () => {
    expect(inOneHour(NOW)).toBe(new Date(2026, 11, 14, 11, 18).getTime());
    expect(inOneHour(new Date(2026, 11, 14, 10, 17).getTime())).toBe(
      new Date(2026, 11, 14, 11, 17).getTime(),
    );
    expect(tomorrowAt(NOW)).toBe(new Date(2026, 11, 15, 9, 0).getTime());
    // The last day of the month.
    expect(tomorrowAt(new Date(2026, 11, 31, 23, 0).getTime())).toBe(new Date(2027, 0, 1, 9, 0).getTime());
  });

  it('bounds: at least 10 s, at most 365 days ahead', () => {
    expect(sendAtProblem(NOW + LIMITS.laterPromptMinLeadMs, NOW)).toBeNull();
    expect(sendAtProblem(NOW + LIMITS.laterPromptMinLeadMs - 1, NOW)).toBe('soon');
    expect(sendAtProblem(NOW - DAY, NOW)).toBe('soon');
    expect(sendAtProblem(NOW + 365 * DAY, NOW)).toBeNull();
    expect(sendAtProblem(NOW + 365 * DAY + 1, NOW)).toBe('far');
    expect(dateFieldBounds(NOW)).toEqual({ min: '2026-12-14', max: '2027-12-14' });
  });
});

describe('scheduleErrorKey', () => {
  it('words the refusals of the computer the popover knows', () => {
    expect(scheduleErrorKey(makeError('VALIDATION_FAILED', { field: 'when' }))).toBe('when');
    expect(scheduleErrorKey(makeError('VALIDATION_FAILED', { field: 'when', reason: 'no_limit' }))).toBe(
      'noLimit',
    );
    expect(scheduleErrorKey(makeError('VALIDATION_FAILED', { field: 'laterPrompts', reason: 'max' }))).toBe(
      'max',
    );
    expect(scheduleErrorKey(makeError('VALIDATION_FAILED', { field: 'prompt' }))).toBeNull();
    expect(scheduleErrorKey(makeError('SESSION_ARCHIVED'))).toBeNull();
  });
});

describe('"Edit" of a scheduled message', () => {
  const log = Array.from({ length: 40 }, (_, i) => `line ${String(i)}`).join('\n');

  it('an empty field takes text and pastes as they were (chips again, no guard)', () => {
    const merged = mergeTakenPrompt(
      '',
      [],
      { text: `${SLASH_GUARD}${log}\nwhat fails?`, pastes: [log] },
      token,
    );
    expect(merged).toEqual({
      text: '[#1 · 40 lines]\nwhat fails?',
      pastes: [{ id: 1, token: '[#1 · 40 lines]', text: log }],
    });
  });

  it('a draft stays; the message follows as a new paragraph, its chips numbered after the field’s', () => {
    const own = { id: 1, token: '[#1 · 3 lines]', text: 'a\nb\nc' };
    const merged = mergeTakenPrompt(
      'my draft [#1 · 3 lines]  ',
      [own],
      { text: `see ${log}`, pastes: [log] },
      token,
    );
    expect(merged.text).toBe('my draft [#1 · 3 lines]\n\nsee [#2 · 40 lines]');
    expect(merged.pastes).toEqual([own, { id: 2, token: '[#2 · 40 lines]', text: log }]);
  });

  it('only attachments: the draft stays as it is', () => {
    expect(mergeTakenPrompt('keep', [], { text: '', pastes: [] }, token)).toEqual({
      text: 'keep',
      pastes: [],
    });
  });

  it('refused when attachments or chips together would exceed their limits', () => {
    expect(takeRefusal({ attachments: 0, pastes: 0 }, { attachmentCount: 2, pasteCount: 1 })).toBeNull();
    expect(
      takeRefusal(
        { attachments: LIMITS.attachmentsMax - 1, pastes: 0 },
        { attachmentCount: 2, pasteCount: 0 },
      ),
    ).toBe('attachments');
    expect(
      takeRefusal({ attachments: 0, pastes: LIMITS.pastesMax }, { attachmentCount: 0, pasteCount: 1 }),
    ).toBe('pastes');
  });
});
