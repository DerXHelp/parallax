import { useId } from 'react';
import { SCHEDULE_MAX_RUNTIME_MINUTES } from '@shared/schedules';
import { Checkbox } from '@web/ui/checkbox';
import { Label } from '@web/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@web/ui/select';
import { useScheduleT } from '../i18n-lazy';
import { DEFAULT_START_BELOW_PERCENT, START_BELOW_CHOICES, type ScheduleDraft } from '../lib/form';
import { durationText } from '../lib/run-text';

/** Select value of "No limit" (never a number). */
const NO_LIMIT = 'none';
/** Stands for the select inside the translated sentence (split around it, word order per language). */
const SELECT_MARK = '';

function isRuntime(value: number): boolean {
  return (SCHEDULE_MAX_RUNTIME_MINUTES as readonly number[]).includes(value);
}

/**
 * The limits of a run (WP-161 §B, §D; only for a computer with `features.schedulesV2`): "Only start
 * while the 5-hour window is below [80 %]" (off by default, 50–95 % in steps of 5) and "Run at most
 * [No limit, 15 min … 8 h]". The threshold's select stands inside the sentence, wherever the language
 * puts it.
 */
export function RunLimitsFields({
  draft,
  disabled,
  onChange,
}: {
  draft: ScheduleDraft;
  disabled: boolean;
  onChange: (patch: Partial<ScheduleDraft>) => void;
}) {
  const t = useScheduleT();
  const ids = { box: useId(), hint: useId(), runtime: useId(), runtimeHint: useId() };
  const on = draft.startBelowPercent !== null;
  const percent = draft.startBelowPercent ?? DEFAULT_START_BELOW_PERCENT;
  const [before = '', after = ''] = t('form.threshold', { percent: SELECT_MARK }).split(SELECT_MARK);
  return (
    <fieldset data-slot="schedule-limits" className="grid min-w-0 gap-3">
      <legend className="mb-1 text-xs font-medium">{t('form.limits')}</legend>
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Checkbox
            id={ids.box}
            checked={on}
            disabled={disabled}
            aria-label={t('form.threshold', { percent: t('form.percent', { percent }) })}
            aria-describedby={ids.hint}
            data-action="schedule-threshold-on"
            onCheckedChange={(checked) => {
              onChange({ startBelowPercent: checked === true ? DEFAULT_START_BELOW_PERCENT : null });
            }}
          />
          {before.trim() === '' ? null : (
            <Label htmlFor={ids.box} className="font-normal">
              {before.trim()}
            </Label>
          )}
          <Select
            value={String(percent)}
            disabled={disabled || !on}
            onValueChange={(value) => {
              const next = Number(value);
              if (START_BELOW_CHOICES.includes(next)) onChange({ startBelowPercent: next });
            }}
          >
            <SelectTrigger
              aria-label={t('form.thresholdValue')}
              data-action="schedule-threshold"
              className="h-7 w-24 justify-between text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {START_BELOW_CHOICES.map((choice) => (
                <SelectItem key={choice} value={String(choice)}>
                  {t('form.percent', { percent: choice })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {after.trim() === '' ? null : <span className="text-xs">{after.trim()}</span>}
        </div>
        <p id={ids.hint} className="text-muted-foreground pl-6 text-2xs">
          {draft.kind === 'once' ? t('form.thresholdHintOnce') : t('form.thresholdHint')}
        </p>
      </div>
      <div className="grid gap-1">
        <Label htmlFor={ids.runtime}>{t('form.maxRuntime')}</Label>
        <Select
          value={draft.maxRuntimeMinutes === null ? NO_LIMIT : String(draft.maxRuntimeMinutes)}
          disabled={disabled}
          onValueChange={(value) => {
            if (value === NO_LIMIT) {
              onChange({ maxRuntimeMinutes: null });
              return;
            }
            const minutes = Number(value);
            if (isRuntime(minutes)) onChange({ maxRuntimeMinutes: minutes });
          }}
        >
          <SelectTrigger
            id={ids.runtime}
            data-action="schedule-max-runtime"
            aria-describedby={ids.runtimeHint}
            className="w-36 justify-between"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_LIMIT}>{t('form.maxRuntimeNone')}</SelectItem>
            {SCHEDULE_MAX_RUNTIME_MINUTES.map((minutes) => (
              <SelectItem key={minutes} value={String(minutes)}>
                {durationText(minutes, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p id={ids.runtimeHint} className="text-muted-foreground text-2xs">
          {t('form.maxRuntimeHint')}
        </p>
      </div>
    </fieldset>
  );
}
