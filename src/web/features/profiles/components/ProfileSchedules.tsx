import { CalendarClockIcon } from 'lucide-react';
import { useMemo } from 'react';
import type { ProfileId } from '@shared/common';
import type { ScheduleSummary } from '@shared/schedules';
import { useI18n } from '@web/i18n';
import { formatList } from '@web/i18n/format';
import { requestShell } from '@web/shell/requests';
import { useHostState } from '@web/state/hooks';
import { Alert } from '@web/ui/alert';
import { Button } from '@web/ui/button';
import { useProfileHostId } from '../state/profile-host';

const NO_SCHEDULES: readonly ScheduleSummary[] = [];

/**
 * WP-161 §E: the plans that start their runs with this profile – from `HostState.schedules` of the
 * computer the profile belongs to (`ProfileHostContext`). Empty for a new profile or a computer
 * without plans.
 */
export function useProfileSchedules(profileId: ProfileId | null): readonly ScheduleSummary[] {
  const hostState = useHostState(useProfileHostId());
  return useMemo(() => {
    if (profileId === null || hostState === null) return NO_SCHEDULES;
    return hostState.schedules.filter((schedule) => schedule.profileId === profileId);
  }, [hostState, profileId]);
}

/** "Used by 2 schedules: Dependencies, Report" (names in the plans' order). */
export function useSchedulesText(schedules: readonly ScheduleSummary[]): string {
  const { t, language } = useI18n();
  const names = formatList(
    schedules.map((schedule) => schedule.name),
    { type: 'unit', style: 'short' },
    language,
  );
  return t('profiles.editor.usedBySchedules', { count: schedules.length, names });
}

/**
 * The note in the editor of a profile that plans use, with "Open schedules" (shell request
 * `schedules` for the profile's computer – with one plan its history opens). Deleting stays allowed;
 * the question before it says that the plans' runs fail then.
 */
export function ProfileSchedulesNotice({ schedules }: { schedules: readonly ScheduleSummary[] }) {
  const { t } = useI18n();
  const hostId = useProfileHostId();
  const text = useSchedulesText(schedules);
  const only = schedules.length === 1 ? schedules[0] : undefined;
  if (schedules.length === 0) return null;
  return (
    <Alert
      tone="info"
      data-slot="profile-schedules"
      actions={
        <Button
          size="sm"
          variant="outline"
          data-action="profile-open-schedules"
          onClick={() => {
            requestShell({
              kind: 'schedules',
              hostId,
              ...(only === undefined ? {} : { scheduleId: only.id }),
            });
          }}
        >
          <CalendarClockIcon aria-hidden />
          {t('profiles.editor.openSchedules')}
        </Button>
      }
    >
      {text}
    </Alert>
  );
}
