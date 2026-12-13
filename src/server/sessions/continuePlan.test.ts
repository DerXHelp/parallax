import { describe, expect, it } from 'vitest';
import { SAMPLE_IDS, sampleStatusFacts, sampleTime } from '@shared/samples';
import type { ScheduledRun } from '@shared/schedules';
import { INITIAL_STATUS_FACTS } from '@shared/status';
import {
  AUTO_CONTINUE_MAX,
  AUTO_CONTINUE_MAX_WAIT_MS,
  autoContinueAllowed,
  autoContinueRefusal,
} from './continuePlan';

const NOW = new Date(sampleTime());
const RUN: ScheduledRun = {
  scheduleId: SAMPLE_IDS.schedule,
  runId: SAMPLE_IDS.scheduleRun,
  dueAt: sampleTime(-600),
  autoContinues: 0,
  autoContinueEnded: false,
  attended: false,
  workStartedAt: null,
  deadlineAt: null,
  stopped: null,
};

describe('autoContinueRefusal (WP-160 §4.7)', () => {
  it('plans for a scheduled run that just ran into a limit with a reset at most 24 h away', () => {
    expect(autoContinueRefusal(RUN, null, sampleTime(60), NOW)).toBeNull();
    expect(autoContinueRefusal(RUN, sampleTime(60), sampleTime(120), NOW)).toBeNull();
    expect(
      autoContinueRefusal({ ...RUN, autoContinues: AUTO_CONTINUE_MAX - 1 }, null, sampleTime(60), NOW),
    ).toBeNull();
    expect(autoContinueRefusal(RUN, null, sampleTime(AUTO_CONTINUE_MAX_WAIT_MS / 1000), NOW)).toBeNull();
  });

  it('never for a normal session, without a new limit, after an own prompt, after three, too far or past', () => {
    expect(autoContinueRefusal(null, null, sampleTime(60), NOW)).toBe('not_scheduled');
    expect(autoContinueRefusal(RUN, null, null, NOW)).toBe('no_new_limit');
    expect(autoContinueRefusal(RUN, sampleTime(60), sampleTime(60), NOW)).toBe('no_new_limit');
    expect(autoContinueRefusal({ ...RUN, autoContinueEnded: true }, null, sampleTime(60), NOW)).toBe('ended');
    expect(autoContinueRefusal({ ...RUN, autoContinues: AUTO_CONTINUE_MAX }, null, sampleTime(60), NOW)).toBe(
      'max',
    );
    expect(autoContinueRefusal(RUN, null, sampleTime(AUTO_CONTINUE_MAX_WAIT_MS / 1000 + 1), NOW)).toBe(
      'too_far',
    );
    expect(autoContinueRefusal(RUN, null, sampleTime(), NOW)).toBe('too_far');
    expect(autoContinueRefusal(RUN, null, sampleTime(-60), NOW)).toBe('too_far');
  });
});

describe('autoContinueAllowed (when the continue is due)', () => {
  const limited = sampleStatusFacts({ rateLimitedUntil: sampleTime(-1) });

  it('still in the limit, idle or asleep, nothing queued, no open decision', () => {
    expect(autoContinueAllowed(limited, 0)).toBe(true);
    expect(autoContinueAllowed({ ...limited, runState: 'sleeping' }, 0)).toBe(true);
  });

  it('not when the CLI continued itself (limit cleared), it works, prompts wait or a decision is open', () => {
    expect(autoContinueAllowed({ ...limited, rateLimitedUntil: null }, 0)).toBe(false);
    expect(autoContinueAllowed({ ...limited, runState: 'working' }, 0)).toBe(false);
    expect(autoContinueAllowed({ ...limited, runState: 'error' }, 0)).toBe(false);
    expect(autoContinueAllowed({ ...limited, queuedPrompts: 1 }, 0)).toBe(false);
    expect(autoContinueAllowed(limited, 1)).toBe(false);
    expect(
      autoContinueAllowed(
        { ...limited, decisions: { ...INITIAL_STATUS_FACTS.decisions, question: 1, oldestKind: 'question' } },
        0,
      ),
    ).toBe(false);
  });
});
