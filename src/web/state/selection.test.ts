import { afterEach, describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID } from '@shared/common';
import { SAMPLE_IDS } from '@shared/samples';
import { schedulesTargetFromHash, takeSchedulesFromHash } from './selection';

describe('WP-161: #schedules= (the click on a plan notice)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('reads this or another computer, optionally one plan', () => {
    expect(schedulesTargetFromHash('#schedules=local')).toEqual({ hostId: LOCAL_HOST_ID, scheduleId: null });
    expect(schedulesTargetFromHash(`#session=local:${SAMPLE_IDS.entry}&schedules=computer-b:${SAMPLE_IDS.schedule}`)).toEqual({
      hostId: 'computer-b',
      scheduleId: SAMPLE_IDS.schedule,
    });
    expect(schedulesTargetFromHash('#schedules=local:sc_1')).toBeNull();
    expect(schedulesTargetFromHash('#schedules=')).toBeNull();
    expect(schedulesTargetFromHash('')).toBeNull();
  });

  it('takes the parameter out of the URL once and keeps the others', () => {
    window.history.replaceState(null, '', `/#session=local:${SAMPLE_IDS.entry}&schedules=local:${SAMPLE_IDS.schedule}`);
    expect(takeSchedulesFromHash()).toEqual({ hostId: LOCAL_HOST_ID, scheduleId: SAMPLE_IDS.schedule });
    expect(window.location.hash).toBe(`#session=local:${SAMPLE_IDS.entry}`);
    expect(takeSchedulesFromHash()).toBeNull();
  });
});
