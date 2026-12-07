/**
 * The answer of `setPermissionMode()` (SDK 0.3.335, WP-156): `{ mode }` names the mode the CLI now has in
 * effect – it may differ from the requested one (managed settings, a mode the account may not use). Used by
 * the SDK backend and the fake backend alike.
 */
import { z } from 'zod';
import { permissionModeSchema, type PermissionMode } from '@shared/common';

const answerSchema = z.object({ mode: z.string() });

/**
 * The mode in effect from the answer; null when the CLI names none (before 2.1.335: no payload) or one
 * Parallax does not know (a newer CLI) – the caller then keeps the requested mode.
 */
export function appliedPermissionModeOf(raw: unknown): PermissionMode | null {
  const answer = answerSchema.safeParse(raw);
  if (!answer.success) return null;
  const mode = permissionModeSchema.safeParse(answer.data.mode);
  return mode.success ? mode.data : null;
}
