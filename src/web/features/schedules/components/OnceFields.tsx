import { useId } from 'react';
import { onceDueAt } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { Button } from '@web/ui/button';
import { Input } from '@web/ui/input';
import { Label } from '@web/ui/label';
import { useScheduleT, type ScheduleKey } from '../i18n-lazy';
import { formatWhen } from '../lib/describe';
import type { OnceIssue, ScheduleDraft } from '../lib/form';
import { onceDateRange, type OncePick } from '../lib/once';

const ISSUE_TEXT: Readonly<Record<OnceIssue, ScheduleKey>> = {
  invalid: 'form.issues.onceInvalid',
  past: 'form.issues.oncePast',
  too_far: 'form.issues.onceTooFar',
};

/**
 * The time of a one-off plan (WP-161 §A): the native date field and the time, both in the computer's
 * zone, and the quick picks ("In 1 h", "Today …", "Tomorrow 09:00", with a reached limit of the
 * profile "After the limit reset (≈ 17:42)"). A time the computer would refuse shows at once (it
 * comes from the user's own edit or from the clock moving on).
 */
export function OnceFields({
  draft,
  issue,
  picks,
  now,
  zone,
  disabled,
  onChange,
}: {
  draft: ScheduleDraft;
  issue: OnceIssue | null;
  picks: readonly OncePick[];
  now: number;
  /** The computer's zone (the window's while unknown). */
  zone: string;
  disabled: boolean;
  onChange: (patch: Partial<ScheduleDraft>) => void;
}) {
  const t = useScheduleT();
  const { language } = useI18n();
  const ids = { date: useId(), time: useId(), picks: useId(), issue: useId() };
  const range = onceDateRange(now, zone);
  const pickLabel = (pick: OncePick): string => {
    switch (pick.kind) {
      case 'inOneHour':
        return t('form.once.inOneHour');
      case 'today':
        return t('form.once.today', { time: pick.once.time });
      case 'tomorrow':
        return t('form.once.tomorrow', { time: pick.once.time });
      case 'afterReset':
        return t('form.once.afterReset', {
          time: formatWhen(onceDueAt(pick.once, zone), now, zone, t, language),
        });
    }
  };
  return (
    <div data-slot="schedule-once" className="grid gap-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor={ids.date}>{t('form.once.date')}</Label>
          <Input
            id={ids.date}
            type="date"
            value={draft.onceDate}
            min={range.min}
            max={range.max}
            disabled={disabled}
            aria-invalid={issue === null ? undefined : true}
            aria-describedby={issue === null ? undefined : ids.issue}
            className="w-40 font-mono text-xs"
            onChange={(event) => {
              onChange({ onceDate: event.target.value });
            }}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={ids.time}>{t('form.once.time')}</Label>
          <Input
            id={ids.time}
            type="time"
            step={60}
            value={draft.onceTime}
            disabled={disabled}
            aria-invalid={issue === null ? undefined : true}
            aria-describedby={issue === null ? undefined : ids.issue}
            className="w-28 font-mono text-xs"
            onChange={(event) => {
              onChange({ onceTime: event.target.value });
            }}
          />
        </div>
      </div>
      {picks.length === 0 ? null : (
        <div className="flex flex-wrap items-center gap-1.5">
          <span id={ids.picks} className="text-muted-foreground text-2xs">
            {t('form.once.picks')}
          </span>
          <div
            role="group"
            aria-labelledby={ids.picks}
            data-slot="schedule-once-picks"
            className="flex flex-wrap gap-1"
          >
            {picks.map((pick) => (
              <Button
                key={pick.kind}
                size="sm"
                variant="outline"
                data-pick={pick.kind}
                disabled={disabled}
                onClick={() => {
                  onChange({ onceDate: pick.once.date, onceTime: pick.once.time });
                }}
              >
                {pickLabel(pick)}
              </Button>
            ))}
          </div>
        </div>
      )}
      {issue === null ? null : (
        <p id={ids.issue} role="alert" className="text-destructive text-2xs">
          {t(ISSUE_TEXT[issue])}
        </p>
      )}
    </div>
  );
}
