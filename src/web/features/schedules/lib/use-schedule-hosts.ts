import { useMemo } from 'react';
import { LOCAL_HOST_ID, type HostId } from '@shared/common';
import type { HostState } from '@shared/model';
import { useHostStates } from '@web/state/hooks';
import { useHostLabels, useManagedHosts, type HostLabel } from '@web/state/hosts';

/**
 * The computers of the dialog (WP-160 §4.11): this one and every other one whose window connection is
 * open – each only with `HostState.features.schedules` (an older Parallax shows no plans). `manage`:
 * plans may be created, changed, paused and deleted there (this computer, or another one at the
 * level "Manage"); else view, "Run now", history and "seen" only.
 */
export interface ScheduleHost {
  hostId: HostId;
  /** null = this computer. */
  label: HostLabel | null;
  hostState: HostState;
  manage: boolean;
}

export function useScheduleHosts(): readonly ScheduleHost[] {
  const states = useHostStates();
  const labels = useHostLabels();
  const managed = useManagedHosts();
  return useMemo(() => {
    const result: ScheduleHost[] = [];
    const local = states[LOCAL_HOST_ID];
    if (local?.features.schedules === true) {
      result.push({ hostId: LOCAL_HOST_ID, label: null, hostState: local, manage: true });
    }
    for (const label of labels.list) {
      const state = states[label.hostId];
      if (label.availability !== 'available' || state?.features.schedules !== true) continue;
      result.push({
        hostId: label.hostId,
        label,
        hostState: state,
        manage: managed.some((host) => host.hostId === label.hostId),
      });
    }
    return result;
  }, [states, labels, managed]);
}
