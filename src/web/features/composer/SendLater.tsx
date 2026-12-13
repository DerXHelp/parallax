import { ClockIcon } from 'lucide-react';
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { LIMITS, parseSessionKey } from '@shared/common';
import type { ErrorPayload } from '@shared/errors';
import type { RateLimitInfo } from '@shared/model';
import { useI18n } from '@web/i18n';
import { knownLimitReset, windowTimeZone } from '@web/lib/schedules';
import { getClockNow, useNow } from '@web/state/clock';
import { useHostState, useSummarySelector } from '@web/state/hooks';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import { Spinner } from '@web/ui/spinner';
import {
  dateFieldBounds,
  dateFieldValue,
  fieldsToMs,
  inOneHour,
  scheduleErrorKey,
  sendAtProblem,
  timeFieldValue,
  tomorrowAt,
  type LaterWhen,
} from './lib/send-later';

/** Why the field's content cannot be scheduled (the composer knows it): the popover says so. */
export type SendLaterBlock = 'empty' | 'command' | 'uploads' | 'tooLong' | 'offline';

export interface SendLaterContentProps {
  sessionKey: string;
  headingId: string;
  /** Preselected quick choice: the rate-limit banner opens with "After the limit reset". */
  preset: 'afterReset' | null;
  block: SendLaterBlock | null;
  /** Messages already waiting in this session (`detail.laterPrompts`). */
  scheduledCount: number;
  /** `session.schedulePrompt` is on its way. */
  busy: boolean;
  error: ErrorPayload | null;
  onSchedule: (when: LaterWhen) => void;
  onCancel: () => void;
  /** Moves the focus into the message field (opened from the banner with an empty field). */
  focusField: () => void;
}

type Choice = 'hour' | 'tomorrow' | 'afterReset' | 'custom';

/** A day: a later reset names its date ("≈ Fri 09:00"), else only the time. */
const DAY_MS = 86_400_000;
const CLOCK_MS = 30_000;
const TOMORROW_HOUR = 9;

const NO_LIMIT: RateLimitInfo | null = null;

/**
 * WP-161 (§2 C, ADR-319): the content of the popover "Send later" at the send button (the composer holds
 * the popover and sends `session.schedulePrompt`). Quick choices "In 1 h", "Tomorrow 9:00" and – while a
 * limit of the session or its profile is known (`knownLimitReset`) – "After the limit reset (≈ 17:42)"
 * (`when: {kind: 'afterReset'}`, the computer checks again when it is due); date and time fields in the
 * window's time. At least `LIMITS.laterPromptMinLeadMs`, at most `LIMITS.laterPromptMaxDaysAhead` ahead.
 * What blocks (empty field, a command, uploads, the per-session maximum, a refusal) is said here;
 * refusals as `role="alert"`. Its own chunk (`React.lazy` in the composer).
 */
export function SendLaterContent({
  sessionKey,
  headingId,
  preset,
  block,
  scheduledCount,
  busy,
  error,
  onSchedule,
  onCancel,
  focusField,
}: SendLaterContentProps) {
  const { t, tError, format } = useI18n();
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const now = useNow(CLOCK_MS);
  const hostId = parseSessionKey(sessionKey)?.hostId;
  const hostState = useHostState(hostId);
  const profileId = useSummarySelector<string | null>(sessionKey, (s) => s.profileId, null);
  const sessionUntil = useSummarySelector<string | null>(sessionKey, (s) => s.status.rateLimitedUntil, null);
  const profileLimit = profileId === null ? NO_LIMIT : (hostState?.accountLimits[profileId] ?? NO_LIMIT);
  const reset = knownLimitReset(sessionUntil, profileLimit, now);

  const [choice, setChoice] = useState<Choice>(() =>
    preset === 'afterReset' && reset !== null ? 'afterReset' : 'hour',
  );
  const [fields, setFields] = useState(() => {
    const start = choice === 'afterReset' && reset !== null ? Date.parse(reset) : inOneHour(getClockNow());
    return { date: dateFieldValue(start), time: timeFieldValue(start) };
  });

  // The first control that acts gets the focus – or the message field, when there is nothing to send
  // yet and the banner opened this (the user writes the message next).
  const focusFirst = useEffectEvent(() => {
    if (preset === 'afterReset' && block === 'empty') {
      focusField();
      return;
    }
    rootRef.current?.querySelector<HTMLElement>('[aria-pressed="true"], input')?.focus();
  });
  // Only when it opens.
  useLayoutEffect(() => {
    focusFirst();
  }, []);

  const pick = (next: Exclude<Choice, 'custom'>) => {
    let at: number;
    if (next === 'hour') at = inOneHour(getClockNow());
    else if (next === 'tomorrow') at = tomorrowAt(getClockNow(), TOMORROW_HOUR);
    else if (reset !== null) at = Date.parse(reset);
    else return;
    setChoice(next);
    setFields({ date: dateFieldValue(at), time: timeFieldValue(at) });
  };

  const afterReset = choice === 'afterReset' && reset !== null;
  const sendAt = fieldsToMs(fields.date, fields.time);
  let fieldProblem: string | null = null;
  if (!afterReset) {
    if (sendAt === null) fieldProblem = t('composer.later.problems.invalid');
    else {
      const problem = sendAtProblem(sendAt, now);
      if (problem === 'soon') {
        fieldProblem = t('composer.later.problems.soon', { seconds: LIMITS.laterPromptMinLeadMs / 1000 });
      } else if (problem === 'far') {
        fieldProblem = t('composer.later.problems.far', { days: LIMITS.laterPromptMaxDaysAhead });
      }
    }
  }
  const full = scheduledCount >= LIMITS.laterPromptsMax;
  let blockText: string | null = null;
  if (full) blockText = t('composer.later.problems.max', { max: LIMITS.laterPromptsMax });
  else if (block === 'tooLong') blockText = t('composer.later.problems.tooLong', { max: LIMITS.promptChars });
  else if (block !== null) blockText = t(`composer.later.problems.${block}`);

  const submit = () => {
    if (busy || full || block !== null) return;
    if (afterReset) {
      onSchedule({ kind: 'afterReset' });
      return;
    }
    // The clock of this moment (the rendered one may be up to 30 s old).
    if (sendAt === null || sendAtProblem(sendAt, Date.now()) !== null) return;
    onSchedule({ kind: 'at', sendAt: new Date(sendAt).toISOString() });
  };

  const errorKey = error === null ? null : scheduleErrorKey(error);
  let errorText: string | null = null;
  if (error !== null) {
    errorText =
      errorKey === null
        ? tError(error)
        : errorKey === 'max'
          ? t('composer.later.problems.max', { max: LIMITS.laterPromptsMax })
          : t(`composer.later.errors.${errorKey}`);
  }
  const when = (iso: string) => (Date.parse(iso) - now < DAY_MS ? format.time(iso) : format.dateTime(iso));
  const bounds = dateFieldBounds(now);
  const tomorrowTime = format.time(new Date(2000, 0, 1, TOMORROW_HOUR, 0).getTime());
  const disabled = busy || full || block !== null || (!afterReset && fieldProblem !== null);
  const dateId = `${id}-date`;
  const timeId = `${id}-time`;
  const hintId = `${id}-hint`;

  const quick = (key: Exclude<Choice, 'custom'>, label: string) => (
    <Button
      key={key}
      size="sm"
      variant={choice === key ? 'secondary' : 'outline'}
      aria-pressed={choice === key}
      data-action={`later-${key}`}
      onClick={() => {
        pick(key);
      }}
    >
      {label}
    </Button>
  );

  return (
    <div
      ref={rootRef}
      data-slot="send-later"
      className="grid gap-2"
      onKeyDown={(event) => {
        // Enter in a field schedules (like a form); never a held key.
        if (event.key !== 'Enter' || event.repeat || !(event.target instanceof HTMLInputElement)) return;
        event.preventDefault();
        submit();
      }}
    >
      <h3 id={headingId} className="flex items-center gap-1.5 text-xs font-medium">
        <ClockIcon aria-hidden className="text-muted-foreground size-3.5" />
        {t('composer.later.title')}
      </h3>
      <div role="group" aria-label={t('composer.later.shortcuts')} className="flex flex-wrap gap-1">
        {quick('hour', t('composer.later.inOneHour'))}
        {quick('tomorrow', t('composer.later.tomorrow', { time: tomorrowTime }))}
        {reset === null ? null : quick('afterReset', t('composer.later.afterReset', { time: when(reset) }))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-1">
          <Label htmlFor={dateId}>{t('composer.later.date')}</Label>
          <Input
            id={dateId}
            type="date"
            value={fields.date}
            min={bounds.min}
            max={bounds.max}
            aria-describedby={hintId}
            aria-invalid={!afterReset && fieldProblem !== null}
            onChange={(event) => {
              setChoice('custom');
              setFields((current) => ({ ...current, date: event.target.value }));
            }}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={timeId}>{t('composer.later.time')}</Label>
          <Input
            id={timeId}
            type="time"
            value={fields.time}
            aria-describedby={hintId}
            aria-invalid={!afterReset && fieldProblem !== null}
            onChange={(event) => {
              setChoice('custom');
              setFields((current) => ({ ...current, time: event.target.value }));
            }}
          />
        </div>
      </div>
      <p id={hintId} data-slot="send-later-hint" className="text-muted-foreground text-2xs">
        {afterReset
          ? t('composer.later.afterResetHint')
          : t('composer.later.zone', { zone: windowTimeZone() })}
      </p>
      {fieldProblem === null || afterReset ? null : (
        <p data-slot="send-later-problem" className="text-destructive text-2xs">
          {fieldProblem}
        </p>
      )}
      {blockText === null ? null : (
        <p data-slot="send-later-block" className="text-warning text-2xs">
          {blockText}
        </p>
      )}
      {errorText === null ? null : (
        <Alert tone="error" data-slot="send-later-error">
          {errorText}
        </Alert>
      )}
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" data-action="later-cancel" onClick={onCancel}>
          {t('composer.later.cancel')}
        </Button>
        <Button size="sm" data-action="later-schedule" disabled={disabled} onClick={submit}>
          {busy ? <Spinner className="size-3" /> : <ClockIcon aria-hidden />}
          {t('composer.later.schedule')}
        </Button>
      </div>
    </div>
  );
}
