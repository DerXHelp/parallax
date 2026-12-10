import type { PermissionMode } from '@shared/common';

/**
 * Permission modes the UI offers (WP-160 Teil 1: moved here from features/composer/lib/modes.ts, which
 * re-exports them – the composer's picker and the schedule form of features/schedules share them).
 */

/** Offered modes in the picker's order (Plan "Kopfleiste"; `dontAsk` never, bypass appended when allowed). */
export const OFFERED_PERMISSION_MODES: readonly PermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];

export interface ModeAvailability {
  /** The session's profile allows bypass (`ProfileSummary.allowsBypass`). */
  allowsBypass: boolean;
  /** The model the session runs on supports auto mode. */
  autoSupported: boolean;
}

/** The modes of the picker that can be chosen now, in its order. */
export function offeredModes({ allowsBypass }: Pick<ModeAvailability, 'allowsBypass'>): PermissionMode[] {
  return allowsBypass ? [...OFFERED_PERMISSION_MODES, 'bypassPermissions'] : [...OFFERED_PERMISSION_MODES];
}

/** What Shift+Tab cycles through (WP-91): the picker's order without the modes not available now. */
export function cycleModes(availability: ModeAvailability): PermissionMode[] {
  return offeredModes(availability).filter((mode) => mode !== 'auto' || availability.autoSupported);
}

/**
 * The mode after `current` in `modes` (wraps around). Not reported yet (null) counts as `default`;
 * a mode outside the cycle (`dontAsk`, an unavailable `auto`) continues with the first one.
 */
export function nextPermissionMode(
  current: PermissionMode | null,
  modes: readonly PermissionMode[],
): PermissionMode | null {
  if (modes.length === 0) return null;
  const index = modes.indexOf(current ?? 'default');
  return modes[(index + 1) % modes.length] ?? null;
}

/**
 * WP-160: the modes of a schedule's form, `auto` first (preselected, ADR-315). `dontAsk` ("Never ask for
 * permission") is offered here only – a run without supervision may want it; bypass when allowed.
 */
export const SCHEDULE_PERMISSION_MODES: readonly PermissionMode[] = ['auto', 'default', 'acceptEdits', 'plan', 'dontAsk'];

/** The modes a schedule can use with this profile, in the form's order. */
export function scheduleModes({ allowsBypass }: Pick<ModeAvailability, 'allowsBypass'>): PermissionMode[] {
  return allowsBypass ? [...SCHEDULE_PERMISSION_MODES, 'bypassPermissions'] : [...SCHEDULE_PERMISSION_MODES];
}
