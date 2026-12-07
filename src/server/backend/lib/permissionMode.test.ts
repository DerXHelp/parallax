import { describe, expect, it } from 'vitest';
import { appliedPermissionModeOf } from './permissionMode';

describe('setPermissionMode answer (WP-156)', () => {
  it('names a known mode in effect, else null', () => {
    expect(appliedPermissionModeOf({ mode: 'acceptEdits' })).toBe('acceptEdits');
    expect(appliedPermissionModeOf({ mode: 'default', extra: 1 })).toBe('default');
    expect(appliedPermissionModeOf(undefined)).toBeNull();
    expect(appliedPermissionModeOf({})).toBeNull();
    expect(appliedPermissionModeOf({ mode: 3 })).toBeNull();
    expect(appliedPermissionModeOf({ mode: 'someFutureMode' })).toBeNull();
  });
});
