import { PlusIcon, XIcon } from 'lucide-react';
import { useId } from 'react';
import { LIMITS } from '@shared/common';
import type { Weekday } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { Button } from '@web/ui/button';
import { IconButton } from '@web/ui/icon-button';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import { RadioGroup, RadioGroupItem } from '@web/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@web/ui/select';
import { Toggle } from '@web/ui/toggle';
import { useScheduleT } from '../i18n-lazy';
import { ALL_DAYS, WORK_DAYS, weekdayName } from '../lib/describe';
import { toggleDay, type DraftIssue, type OnceIssue, type RhythmKind, type ScheduleDraft } from '../lib/form';
import type { OncePick } from '../lib/once';
import { OnceFields } from './OnceFields';

const RECURRING: readonly RhythmKind[] = ['weekly', 'interval'];
/** WP-161: with `features.schedulesV2` the one-off kind too. */
const WITH_ONCE: readonly RhythmKind[] = ['weekly', 'interval', 'once'];
const HOURS = Array.from({ length: 12 }, (_, index) => index + 1);
/** A new time: one hour after the last one (wraps at midnight). */
const NEXT_TIME_OFFSET_MINUTES = 60;

function isKind(value: string, kinds: readonly RhythmKind[]): value is RhythmKind {
  return kinds.some((kind) => kind === value);
}

/** What the one-off kind needs (WP-161): its problem, the quick picks, the clock and the zone. */
export interface OnceContext {
  issue: OnceIssue | null;
  picks: readonly OncePick[];
  now: number;
  zone: string;
}

function laterTime(time: string | undefined): string {
  const match = /^(\d{2}):(\d{2})$/.exec(time ?? '');
  const minutes =
    match === null ? 9 * 60 : Number(match[1]) * 60 + Number(match[2]) + NEXT_TIME_OFFSET_MINUTES;
  const wrapped = minutes % (24 * 60);
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

/**
 * The rhythm of a plan (WP-160 §4.3): days and times (Mon–Sun as toggle buttons with `aria-pressed`,
 * quick picks "Daily"/"Weekdays", 1–4 times at least 60 minutes apart, also across midnight) or an
 * interval (every 1–12 hours from–until on the same day – the form says it cannot span midnight).
 * WP-161: "One-off" (date and time, `OnceFields`) only for a computer with `features.schedulesV2`
 * (`once` given). Problems of the rhythm show at once, they come from the user's own edit.
 */
export function RecurrenceFields({
  draft,
  issues,
  once,
  disabled,
  onChange,
}: {
  draft: ScheduleDraft;
  issues: ReadonlySet<DraftIssue>;
  /** null = the computer has no stage 2: recurring kinds only. */
  once: OnceContext | null;
  disabled: boolean;
  onChange: (patch: Partial<ScheduleDraft>) => void;
}) {
  const kinds = once === null ? RECURRING : WITH_ONCE;
  const t = useScheduleT();
  const { language } = useI18n();
  const ids = {
    kind: useId(),
    days: useId(),
    daysIssue: useId(),
    times: useId(),
    timesIssue: useId(),
    every: useId(),
    from: useId(),
    until: useId(),
    windowHint: useId(),
  };
  const daysIssue = issues.has('days');
  const timesIssue = issues.has('times');
  const windowIssue = issues.has('window');
  return (
    <fieldset data-slot="schedule-rhythm" className="grid min-w-0 gap-3">
      <legend className="mb-1 text-xs font-medium">{t('form.rhythm')}</legend>
      <RadioGroup
        aria-label={t('form.rhythm')}
        value={draft.kind}
        disabled={disabled}
        onValueChange={(value) => {
          if (!isKind(value, kinds)) return;
          // "One-off" without a time yet starts in an hour (the first quick pick), not with an error.
          const first =
            value === 'once' && draft.onceDate === '' && draft.onceTime === '' ? once?.picks[0] : undefined;
          onChange(
            first === undefined
              ? { kind: value }
              : { kind: value, onceDate: first.once.date, onceTime: first.once.time },
          );
        }}
        className="flex flex-wrap gap-x-4 gap-y-1"
      >
        {kinds.map((kind) => (
          <div key={kind} className="flex items-center gap-1.5">
            <RadioGroupItem id={`${ids.kind}-${kind}`} value={kind} />
            <Label htmlFor={`${ids.kind}-${kind}`} className="font-normal">
              {t(`form.kinds.${kind}`)}
            </Label>
          </div>
        ))}
      </RadioGroup>

      {draft.kind === 'once' ? (
        once === null ? null : (
          <OnceFields
            draft={draft}
            issue={once.issue}
            picks={once.picks}
            now={once.now}
            zone={once.zone}
            disabled={disabled}
            onChange={onChange}
          />
        )
      ) : (
        <div className="grid gap-1.5">
          <span id={ids.days} className="text-xs font-medium">
            {t('form.days')}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <div
              role="group"
              aria-labelledby={ids.days}
              aria-describedby={daysIssue ? ids.daysIssue : undefined}
              className="flex flex-wrap gap-1"
            >
              {ALL_DAYS.map((day: Weekday) => (
                <Toggle
                  key={day}
                  variant="outline"
                  size="sm"
                  data-day={day}
                  disabled={disabled}
                  pressed={draft.days.includes(day)}
                  aria-label={weekdayName(day, language, 'long')}
                  onPressedChange={() => {
                    onChange({ days: toggleDay(draft.days, day) });
                  }}
                  className="min-w-9"
                >
                  {weekdayName(day, language)}
                </Toggle>
              ))}
            </div>
            <Button
              size="sm"
              variant="ghost"
              data-action="schedule-days-daily"
              disabled={disabled}
              onClick={() => {
                onChange({ days: [...ALL_DAYS] });
              }}
            >
              {t('form.daily')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              data-action="schedule-days-weekdays"
              disabled={disabled}
              onClick={() => {
                onChange({ days: [...WORK_DAYS] });
              }}
            >
              {t('form.weekdays')}
            </Button>
          </div>
          {daysIssue ? (
            <p id={ids.daysIssue} role="alert" className="text-destructive text-2xs">
              {t('form.issues.days')}
            </p>
          ) : null}
        </div>
      )}

      {draft.kind === 'once' ? null : draft.kind === 'weekly' ? (
        <div className="grid gap-1.5">
          <span id={ids.times} className="text-xs font-medium">
            {t('form.times')}
          </span>
          <ul aria-labelledby={ids.times} className="flex flex-wrap items-center gap-2">
            {draft.times.map((time, index) => (
              // Times are edited in place: the position is the identity.
              <li key={index} className="flex items-center gap-0.5">
                <Input
                  type="time"
                  step={60}
                  value={time}
                  disabled={disabled}
                  aria-label={t('form.time', { n: index + 1 })}
                  aria-invalid={timesIssue ? true : undefined}
                  aria-describedby={timesIssue ? ids.timesIssue : undefined}
                  className="w-28 font-mono text-xs"
                  onChange={(event) => {
                    const times = [...draft.times];
                    times[index] = event.target.value;
                    onChange({ times });
                  }}
                />
                {draft.times.length > 1 ? (
                  <IconButton
                    label={t('form.removeTime', { time: time === '' ? String(index + 1) : time })}
                    disabled={disabled}
                    data-action="schedule-remove-time"
                    onClick={() => {
                      onChange({ times: draft.times.filter((_, i) => i !== index) });
                    }}
                  >
                    <XIcon aria-hidden />
                  </IconButton>
                ) : null}
              </li>
            ))}
            {draft.times.length < LIMITS.scheduleTimesMax ? (
              <li>
                <Button
                  size="sm"
                  variant="ghost"
                  data-action="schedule-add-time"
                  disabled={disabled}
                  onClick={() => {
                    onChange({ times: [...draft.times, laterTime(draft.times.at(-1))] });
                  }}
                >
                  <PlusIcon aria-hidden />
                  {t('form.addTime')}
                </Button>
              </li>
            ) : null}
          </ul>
          {timesIssue ? (
            <p id={ids.timesIssue} role="alert" className="text-destructive text-2xs">
              {t('form.issues.times')}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1">
              <Label htmlFor={ids.every}>{t('form.every')}</Label>
              <Select
                value={String(draft.everyHours)}
                disabled={disabled}
                onValueChange={(value) => {
                  const hours = Number(value);
                  if (Number.isInteger(hours) && hours >= 1 && hours <= 12) onChange({ everyHours: hours });
                }}
              >
                <SelectTrigger id={ids.every} data-action="schedule-every" className="w-32 justify-between">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HOURS.map((hours) => (
                    <SelectItem key={hours} value={String(hours)}>
                      {t('form.hours', { count: hours })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor={ids.from}>{t('form.from')}</Label>
              <Input
                id={ids.from}
                type="time"
                step={60}
                value={draft.from}
                disabled={disabled}
                aria-invalid={windowIssue ? true : undefined}
                aria-describedby={ids.windowHint}
                className="w-28 font-mono text-xs"
                onChange={(event) => {
                  onChange({ from: event.target.value });
                }}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={ids.until}>{t('form.until')}</Label>
              <Input
                id={ids.until}
                type="time"
                step={60}
                value={draft.until}
                disabled={disabled}
                aria-invalid={windowIssue ? true : undefined}
                aria-describedby={ids.windowHint}
                className="w-28 font-mono text-xs"
                onChange={(event) => {
                  onChange({ until: event.target.value });
                }}
              />
            </div>
          </div>
          {windowIssue ? (
            <p id={ids.windowHint} role="alert" className="text-destructive text-2xs">
              {t('form.issues.window')}
            </p>
          ) : (
            <p id={ids.windowHint} className="text-muted-foreground text-2xs">
              {t('form.sameDay')}
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
