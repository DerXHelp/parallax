import { describe, expect, it } from 'vitest';
import {
  OFFERED_PERMISSION_MODES,
  SCHEDULE_PERMISSION_MODES,
  offeredModes,
  scheduleModes,
} from './permission-modes';

describe('modes of a schedule (WP-160, ADR-315)', () => {
  it('auto first, dontAsk included, bypass appended only when the profile allows it', () => {
    expect(scheduleModes({ allowsBypass: false })).toEqual([
      'auto',
      'default',
      'acceptEdits',
      'plan',
      'dontAsk',
    ]);
    expect(scheduleModes({ allowsBypass: true })).toEqual([
      'auto',
      'default',
      'acceptEdits',
      'plan',
      'dontAsk',
      'bypassPermissions',
    ]);
    expect(SCHEDULE_PERMISSION_MODES).not.toContain('bypassPermissions');
  });

  it('a fresh array per call (callers may change it)', () => {
    const first = scheduleModes({ allowsBypass: false });
    first.push('bypassPermissions');
    expect(scheduleModes({ allowsBypass: false })).not.toContain('bypassPermissions');
  });

  it('the picker of the composer never offers dontAsk', () => {
    expect(offeredModes({ allowsBypass: false })).not.toContain('dontAsk');
    expect(offeredModes({ allowsBypass: true })).not.toContain('dontAsk');
    expect(offeredModes({ allowsBypass: true })).toEqual([...OFFERED_PERMISSION_MODES, 'bypassPermissions']);
  });
});
