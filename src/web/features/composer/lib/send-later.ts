import { LIMITS } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { LaterPromptView } from '@shared/model';
import { activePastes, collapsePastes, nextPasteId, SLASH_GUARD, type DraftPaste } from './pastes';

/**
 * WP-161 (ADR-319, docs/wp/WP-161.md §2 C): pure rules of "Send later" – the date and time fields of the
 * popover in the window's time (`Date` without a zone = the window's), the quick choices, the bounds of a
 * due time (`LIMITS.laterPromptMinLeadMs` … `LIMITS.laterPromptMaxDaysAhead`), the wording of the
 * computer's refusals and "Edit" of a scheduled message (its text and pastes back into the field).
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** `{kind: 'at', sendAt}` or after the known limit (`session.schedulePrompt.when`). */
export type LaterWhen = { kind: 'at'; sendAt: string } | { kind: 'afterReset' };

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** "YYYY-MM-DD" of `ms` in the window's time (the value of a native date field). */
export function dateFieldValue(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "HH:MM" of `ms` in the window's time (the value of a native time field). */
export function timeFieldValue(ms: number): string {
  const date = new Date(ms);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const DATE_FIELD = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_FIELD = /^(\d{2}):(\d{2})$/;

/**
 * The moment of a date field and a time field in the window's time; null while one of them is empty or
 * no real date ("2026-02-30"). A wall time in the gap of a clock change moves forward like `Date` does.
 */
export function fieldsToMs(date: string, time: string): number | null {
  const day = DATE_FIELD.exec(date);
  const clock = TIME_FIELD.exec(time);
  if (day === null || clock === null) return null;
  const [year, month, dayOfMonth] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const [hours, minutes] = [Number(clock[1]), Number(clock[2])];
  if (hours > 23 || minutes > 59) return null;
  const result = new Date(year, month - 1, dayOfMonth, hours, minutes);
  if (result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== dayOfMonth) {
    return null;
  }
  return result.getTime();
}

/** "In 1 h": an hour from now, on the next full minute (the fields have no seconds). */
export function inOneHour(now: number): number {
  return Math.ceil((now + HOUR) / MINUTE) * MINUTE;
}

/** "Tomorrow 9:00" in the window's time. */
export function tomorrowAt(now: number, hour = 9): number {
  const today = new Date(now);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, hour, 0).getTime();
}

/** Why a due time cannot be chosen: in the past or too soon, or too far ahead. */
export type SendAtProblem = 'soon' | 'far';

export function sendAtProblem(ms: number, now: number): SendAtProblem | null {
  if (ms - now < LIMITS.laterPromptMinLeadMs) return 'soon';
  if (ms - now > LIMITS.laterPromptMaxDaysAhead * DAY) return 'far';
  return null;
}

/** `min`/`max` of the date field: today up to the last allowed day. */
export function dateFieldBounds(now: number): { min: string; max: string } {
  return { min: dateFieldValue(now), max: dateFieldValue(now + LIMITS.laterPromptMaxDaysAhead * DAY) };
}

/**
 * The refusals of `session.schedulePrompt` the popover words itself (`VALIDATION_FAILED` with
 * `field`/`reason`, WP-161 §3.1); null = the error's own text (`tError`).
 */
export function scheduleErrorKey(error: ErrorPayload): 'when' | 'noLimit' | 'max' | null {
  if (error.code !== 'VALIDATION_FAILED') return null;
  const { field, reason } = error.params;
  if (field === 'laterPrompts') return 'max';
  if (field !== 'when') return null;
  return reason === 'no_limit' ? 'noLimit' : 'when';
}

/**
 * "Edit" with something in the field: would the message's attachments or paste chips together with the
 * field's exceed `LIMITS.attachmentsMax` / `LIMITS.pastesMax`? Then nothing is taken (the computer would
 * hand them over and the extra ones were lost) – null = it fits.
 */
export function takeRefusal(
  field: { attachments: number; pastes: number },
  prompt: Pick<LaterPromptView, 'attachmentCount' | 'pasteCount'>,
): 'attachments' | 'pastes' | null {
  if (field.attachments + prompt.attachmentCount > LIMITS.attachmentsMax) return 'attachments';
  if (field.pastes + prompt.pasteCount > LIMITS.pastesMax) return 'pastes';
  return null;
}

/**
 * The field after "Edit" of a scheduled message (`session.laterPrompt take`): its paste texts become chips
 * again (`collapsePastes`, numbered after the field's own chips) and a leading `SLASH_GUARD` goes (it was
 * added when sending). An empty field takes the message as it is; a draft keeps its text and the message
 * follows as a new paragraph – like "Take back" of a waiting message (WP-66).
 */
export function mergeTakenPrompt(
  current: string,
  kept: readonly DraftPaste[],
  taken: { text: string; pastes: readonly string[] },
  makeToken: (id: number, paste: string) => string,
): { text: string; pastes: DraftPaste[] } {
  const raw = taken.text.startsWith(SLASH_GUARD) ? taken.text.slice(SLASH_GUARD.length) : taken.text;
  const empty = current.trim() === '';
  const own = empty ? [] : activePastes(current, kept);
  const offset = nextPasteId(own) - 1;
  const collapsed = collapsePastes(raw, taken.pastes, (id, paste) => makeToken(id + offset, paste));
  const pastes = [...own, ...collapsed.pastes.map((paste) => ({ ...paste, id: paste.id + offset }))];
  if (empty) return { text: collapsed.text, pastes };
  if (collapsed.text.trim() === '') return { text: current, pastes };
  return { text: `${current.trimEnd()}\n\n${collapsed.text}`, pastes };
}
