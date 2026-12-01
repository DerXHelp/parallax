import type { Favorite, ProfileDefaults, ProfileSummary, SessionSummary } from '@shared/model';
import type { PathRules } from '@shared/paths';

/** What a click on a favorite folder does (WP-119, ADR-258) – the decision, pure. */

/**
 * Nothing happened in this session yet: never started, no title, no message, no draft, no worktree –
 * starting another one in the same folder would only leave an empty entry behind.
 */
export function isUnusedSession(summary: SessionSummary): boolean {
  const { status } = summary;
  return (
    !summary.archived &&
    summary.sessionId === null &&
    summary.titleSource === 'none' &&
    !summary.hasDraft &&
    summary.external === null &&
    summary.worktree === null &&
    summary.lastError === null &&
    status.runState === 'sleeping' &&
    status.lastTurn === null &&
    status.queuedPrompts === 0
  );
}

export type QuickStart =
  /** An unused session is there already: show it. */
  | { kind: 'reuse'; sessionKey: string }
  /** `session.create` right away. */
  | { kind: 'create'; profileId: ProfileSummary['id'] }
  /** Something to decide: "New session", pre-filled. */
  | { kind: 'dialog'; reason: 'worktree' | 'profile' };

export interface QuickStartInput {
  favorite: Pick<Favorite, 'path'>;
  /** Path rules of the favorite's computer. */
  rules: PathRules;
  /** The profile the session gets (the favorite's, else the default); null = none known. */
  profile: { id: ProfileSummary['id']; usable: boolean; defaults: ProfileDefaults } | null;
  /** Remote Control of a session created now (`settings.remoteControl.newSessions`). */
  remoteControl: boolean;
  /** New sessions of this project start in a worktree of their own (`ProjectSettings.worktreeDefault`). */
  ownWorktree: boolean;
  /** The sessions of the computer. */
  sessions: readonly { sessionKey: string; summary: SessionSummary }[];
}

/**
 * The session is what a new one would be. Its mode, model, effort … may have been changed before the
 * first message: an old one left in `bypassPermissions` must not pass for a fresh session.
 */
function isLikeNew(summary: SessionSummary, defaults: ProfileDefaults, remoteControl: boolean): boolean {
  return (
    isUnusedSession(summary) &&
    summary.permissionMode === defaults.permissionMode &&
    summary.modelSetting === defaults.model &&
    summary.effort === defaults.effort &&
    summary.fastMode === null &&
    summary.remoteControl.wanted === remoteControl
  );
}

/**
 * What a click on a favorite does: a session at once – unless there is something to decide (the
 * project's sessions start in a worktree of their own: a stray click must not create a branch and run
 * the setup; the profile cannot run a session: the dialog says why), or an unused one exists already.
 */
export function quickStart(input: QuickStartInput): QuickStart {
  const { favorite, rules, profile, sessions } = input;
  if (profile?.usable !== true) return { kind: 'dialog', reason: 'profile' };
  if (input.ownWorktree) return { kind: 'dialog', reason: 'worktree' };
  const key = rules.key(favorite.path);
  let unused: { sessionKey: string; createdAt: number } | null = null;
  for (const { sessionKey, summary } of sessions) {
    if (summary.profileId !== profile.id || rules.key(summary.cwd) !== key) continue;
    if (!isLikeNew(summary, profile.defaults, input.remoteControl)) continue;
    const createdAt = Date.parse(summary.createdAt);
    if (unused === null || createdAt > unused.createdAt) unused = { sessionKey, createdAt };
  }
  return unused === null
    ? { kind: 'create', profileId: profile.id }
    : { kind: 'reuse', sessionKey: unused.sessionKey };
}
