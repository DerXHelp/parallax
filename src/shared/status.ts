/**
 * Status model (A.4, A.5, C.5, F.10, F.11): the server keeps *facts* (`StatusFacts`), server
 * (notifications) and UI derive the display with the same pure functions.
 * Design and decision tables: docs/wp/WP-02.md §6.
 */
import { z } from 'zod';
import { DECISION_KINDS, decisionKindSchema, isoDateTimeSchema, type DecisionKind } from './common';
import { errorCodeSchema } from './errors';

/**
 * A.4 runState. "waiting(permission|question|plan)" is NOT stored but derived from open
 * decisions: decisions may be open while running (background subagent) or after a `result`.
 */
export const RUN_STATES = [
  'starting',
  'working',
  'idle',
  'sleeping',
  'error',
  'interrupted',
  'external',
] as const;
export const runStateSchema = z.enum(RUN_STATES);
export type RunState = z.infer<typeof runStateSchema>;

export const TURN_OUTCOMES = ['success', 'error', 'interrupted'] as const;
export const turnOutcomeSchema = z.enum(TURN_OUTCOMES);
export type TurnOutcome = z.infer<typeof turnOutcomeSchema>;

/** Last finished turn (also re-exported from model.ts). */
export const turnInfoSchema = z.object({
  outcome: turnOutcomeSchema,
  endedAt: isoDateTimeSchema,
  durationMs: z.number().nonnegative(),
});
export type TurnInfo = z.infer<typeof turnInfoSchema>;

export const decisionCountsSchema = z.object({
  permission: z.number().int().nonnegative(),
  question: z.number().int().nonnegative(),
  plan: z.number().int().nonnegative(),
  /** WP-110 (ADR-256): open input requests of MCP servers; absent (older producers) = 0. */
  elicitation: z.number().int().nonnegative().default(0),
  /** Kind of the oldest open decision (A.6: the bar shows the oldest one). */
  oldestKind: decisionKindSchema.nullable(),
  /** WP-159 (ADR-313): when the oldest open decision appeared – "waiting since" of the walk-through; null = none. */
  oldestAt: isoDateTimeSchema.nullable().default(null),
  /** A.10: read-only cards after a server restart. */
  expired: z.number().int().nonnegative(),
});
export type DecisionCounts = z.infer<typeof decisionCountsSchema>;

export const statusFactsSchema = z.object({
  runState: runStateSchema,
  /** Open (not expired) decisions per kind and the kind of the oldest one. */
  decisions: decisionCountsSchema,
  unread: z.boolean(),
  /** Non-ambient background tasks (background_tasks_changed). */
  backgroundTasks: z.number().int().nonnegative(),
  queuedPrompts: z.number().int().nonnegative(),
  /** Only for rate limit status 'rejected'. */
  rateLimitedUntil: isoDateTimeSchema.nullable(),
  /** system/status 'compacting'. */
  compacting: z.boolean(),
  /** Active api_retry series. */
  retrying: z.boolean(),
  /**
   * Scheduled wakeup (A.5). Phase 2: the scheduled "continue" after a rate limit (Entry.continueAt,
   * status event `wakeup`, ADR-112); ScheduleWakeup/`/loop` detection follows later.
   */
  wakeupAt: isoDateTimeSchema.nullable(),
  lastTurn: turnInfoSchema.nullable(),
  /** Set exactly when runState is 'error'. */
  errorCode: errorCodeSchema.nullable(),
  /**
   * WP-159 (ADR-311): open "questions in text" – questions Parallax found in Claude's text since the
   * user's last own message (not Claude's question tool). Absent (older producers) = 0.
   */
  openTextQuestions: z.number().int().nonnegative().default(0),
});
export type StatusFacts = z.infer<typeof statusFactsSchema>;

export const INITIAL_STATUS_FACTS: StatusFacts = Object.freeze({
  runState: 'sleeping',
  decisions: Object.freeze({
    permission: 0,
    question: 0,
    plan: 0,
    elicitation: 0,
    oldestKind: null,
    oldestAt: null,
    expired: 0,
  }),
  unread: false,
  backgroundTasks: 0,
  queuedPrompts: 0,
  rateLimitedUntil: null,
  compacting: false,
  retrying: false,
  wakeupAt: null,
  lastTurn: null,
  errorCode: null,
  openTextQuestions: 0,
});

// ---- Display (§6.2) ----

/**
 * The kind is also the icon and i18n key of the status (`status.<kind>`, WP-14). `needs-resume`
 * (ADR-016): interrupted by a server restart with expired decision cards – waits for the user
 * ("Fortsetzen & Plan freigeben"), but has no live decision; own icon, distinct from `needs-*`.
 * `needs-text-reply` (WP-159, ADR-311): the turn ended with "questions in text" Parallax found in
 * Claude's answer – Claude does not wait (unlike `needs-answer`, Claude's own question tool); own icon
 * and color.
 */
export const DISPLAY_STATUS_KINDS = [
  'needs-permission',
  'needs-answer',
  'needs-review',
  'needs-resume',
  'needs-text-reply',
  'error',
  'interrupted',
  'rate-limited',
  'starting',
  'working',
  'background',
  'done',
  'idle',
  'sleeping',
  'external',
] as const;
export type DisplayStatusKind = (typeof DISPLAY_STATUS_KINDS)[number];

export type SortBucket = 0 | 1 | 2 | 3 | 4;

export interface DisplayStatusBadges {
  background: boolean;
  compacting: boolean;
  retrying: boolean;
  queued: number;
  expiredDecisions: number;
}

export interface DisplayStatus {
  kind: DisplayStatusKind;
  /** Counts for "Wartet auf dich (n)", Ctrl+K order, window title. Only for needs-* (incl. needs-resume, needs-text-reply). */
  needsAttention: boolean;
  unread: boolean;
  /** Secondary badges (icon + text, never color only – B Barrierearmut). */
  badges: DisplayStatusBadges;
  /** Only while in the future. */
  rateLimitedUntil: string | null;
  /** Sidebar sort bucket: 0 attention (needs-*), 1 error/interrupted/rate-limited, 2 working/starting/background, 3 done, 4 rest. */
  sortBucket: SortBucket;
}

const ATTENTION_KINDS: ReadonlySet<DisplayStatusKind> = new Set<DisplayStatusKind>([
  'needs-permission',
  'needs-answer',
  'needs-review',
  'needs-resume',
  'needs-text-reply',
]);

/**
 * WP-110 (ADR-256): an elicitation waits for the user like a question – it shows as `needs-answer`
 * ("Has a question") and notifies as `question`; the card itself says what the MCP server asks.
 */
const NEEDS_KIND: Readonly<Record<DecisionKind, DisplayStatusKind>> = {
  permission: 'needs-permission',
  question: 'needs-answer',
  plan: 'needs-review',
  elicitation: 'needs-answer',
};

/** Open (not expired) decisions. */
export function openDecisionCount(facts: StatusFacts): number {
  const d = facts.decisions;
  return d.permission + d.question + d.plan + d.elicitation;
}

function isFuture(iso: string | null, now: Date): boolean {
  return iso !== null && Date.parse(iso) > now.getTime();
}

/** oldestKind, or (inconsistent facts) the first kind with an open decision. */
function attentionKind(facts: StatusFacts): DecisionKind {
  const d = facts.decisions;
  if (d.oldestKind !== null) return d.oldestKind;
  if (d.permission > 0) return 'permission';
  if (d.question > 0) return 'question';
  if (d.elicitation > 0) return 'elicitation';
  return 'plan';
}

function classify(facts: StatusFacts, now: Date): { kind: DisplayStatusKind; sortBucket: SortBucket } {
  const { runState } = facts;
  // Row 1
  if (runState === 'external') return { kind: 'external', sortBucket: 4 };
  // Row 2: decisions only exist while a process runs; the runState guard covers inconsistencies.
  if (
    openDecisionCount(facts) > 0 &&
    runState !== 'sleeping' &&
    runState !== 'interrupted' &&
    runState !== 'error'
  ) {
    return { kind: NEEDS_KIND[attentionKind(facts)], sortBucket: 0 };
  }
  // Row 3 (ADR-016): expired cards after a restart wait for "Fortsetzen" – counts as attention.
  if (runState === 'interrupted' && facts.decisions.expired > 0)
    return { kind: 'needs-resume', sortBucket: 0 };
  // Rows 4–6
  if (runState === 'error') return { kind: 'error', sortBucket: 1 };
  if (runState === 'interrupted') return { kind: 'interrupted', sortBucket: 1 };
  // WP-159 (ADR-311): questions in text wait for the user once the process is idle or asleep; a queued
  // prompt answers them anyway (then `background`).
  if (
    facts.openTextQuestions > 0 &&
    facts.queuedPrompts === 0 &&
    (runState === 'idle' || runState === 'sleeping')
  ) {
    return { kind: 'needs-text-reply', sortBucket: 0 };
  }
  if (isFuture(facts.rateLimitedUntil, now) && (runState === 'idle' || runState === 'sleeping')) {
    return { kind: 'rate-limited', sortBucket: 1 };
  }
  // Rows 7–12
  if (runState === 'starting') return { kind: 'starting', sortBucket: 2 };
  if (runState === 'working') return { kind: 'working', sortBucket: 2 };
  if (runState === 'idle') {
    if (facts.backgroundTasks > 0 || facts.queuedPrompts > 0 || isFuture(facts.wakeupAt, now)) {
      return { kind: 'background', sortBucket: 2 };
    }
    if (facts.unread) return { kind: 'done', sortBucket: 3 };
    return { kind: 'idle', sortBucket: 4 };
  }
  // runState === 'sleeping'
  return { kind: 'sleeping', sortBucket: facts.unread ? 3 : 4 };
}

/**
 * The one display-status derivation for server and UI (A.4). First matching row of the table in
 * docs/architecture.md §7 wins (WP-02 §6.2 plus row 3 `needs-resume`, ADR-016).
 */
export function deriveDisplayStatus(facts: StatusFacts, now: Date): DisplayStatus {
  const { kind, sortBucket } = classify(facts, now);
  return {
    kind,
    needsAttention: ATTENTION_KINDS.has(kind),
    unread: facts.unread,
    badges: {
      background: facts.backgroundTasks > 0,
      compacting: facts.compacting,
      retrying: facts.retrying,
      queued: facts.queuedPrompts,
      expiredDecisions: facts.decisions.expired,
    },
    rateLimitedUntil: isFuture(facts.rateLimitedUntil, now) ? facts.rateLimitedUntil : null,
    sortBucket,
  };
}

// ---- Further pure functions (§6.3) ----

/**
 * A.5 + Plan "Ressourcen": may an idle session be put to sleep now? Never with running work,
 * open or expired decisions, background tasks, queued prompts, a pending wakeup, compacting,
 * retrying or a handoff (runState 'external').
 */
export function canSleep(facts: StatusFacts, now: Date): boolean {
  return (
    facts.runState === 'idle' &&
    openDecisionCount(facts) === 0 &&
    facts.decisions.expired === 0 &&
    facts.backgroundTasks === 0 &&
    facts.queuedPrompts === 0 &&
    !isFuture(facts.wakeupAt, now) &&
    !facts.compacting &&
    !facts.retrying
  );
}

/**
 * WP-130 (ADR-274): `message` – Claude turns to the user itself (the tool `PushNotification`, a file
 * sent unasked with `SendUserFile`); no status transition, the server raises it from the live item.
 */
export const NOTIFICATION_KINDS = [
  'permission',
  'question',
  'plan',
  'done',
  'error',
  'rate_limit',
  'message',
] as const;
export const notificationKindSchema = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof notificationKindSchema>;

/**
 * B: "Fertig"-Toasts only for turns longer than this – the default of
 * `settings.notifications.doneMinSeconds` (Phase 2, ADR-109).
 */
export const DONE_NOTIFY_MIN_TURN_MS = 20_000;

const NEEDS_NOTIFICATION: Partial<Record<DisplayStatusKind, NotificationKind>> = {
  'needs-permission': 'permission',
  'needs-answer': 'question',
  'needs-review': 'plan',
};

const DECISION_NOTIFICATION: Readonly<Record<DecisionKind, NotificationKind>> = {
  permission: 'permission',
  question: 'question',
  plan: 'plan',
  elicitation: 'question',
};

/** R0-13: the kind whose open count rose (first in DECISION_KINDS order), or null. */
function increasedKind(prev: StatusFacts, next: StatusFacts): DecisionKind | null {
  for (const kind of DECISION_KINDS) {
    if (next.decisions[kind] > prev.decisions[kind]) return kind;
  }
  return null;
}

export interface NotificationContext {
  minDoneTurnMs: number;
  /**
   * WP-159: when the entry last went to `working` (the notifier remembers it); decides whether
   * `lastTurn` belongs to the turn that just ended. Absent/null = unknown.
   */
  turnStartedAt?: string | null;
}

/**
 * WP-159 (ADR-311): "questions in text" notify like a question, but only when a turn ends into them
 * (from working/background, never after resume, a side question or undo) and with the same minimum
 * turn length as "done" – unless `lastTurn` is not the turn that just ended (then without the gate).
 * Whether new questions were added since the last notification decides the server (needs numbers).
 */
function textReplyNotification(
  p: DisplayStatusKind,
  next: StatusFacts,
  ctx: NotificationContext,
): NotificationKind | null {
  if (p !== 'working' && p !== 'background') return null;
  const turn = next.lastTurn;
  const started = ctx.turnStartedAt ?? null;
  const current = turn !== null && (started === null || Date.parse(turn.endedAt) >= Date.parse(started));
  if (current && turn.durationMs < ctx.minDoneTurnMs) return null;
  return 'question';
}

/**
 * Which notification (if any) a status transition triggers (A.9: the server decides the channel,
 * this decides the event). Pure; the server additionally applies presence rules and calls it with
 * `minDoneTurnMs: 0` for unfocused clients (B "Fertig-Toasts … oder ohne Fokus").
 * A new decision is reported with ITS kind, not the kind of the oldest one (R0-13).
 * `needs-resume` only arises when the server starts, so it never notifies (ADR-016).
 */
export function notificationFor(
  prev: StatusFacts,
  next: StatusFacts,
  now: Date,
  ctx: NotificationContext,
): NotificationKind | null {
  const p = deriveDisplayStatus(prev, now).kind;
  const n = deriveDisplayStatus(next, now).kind;
  if (n === 'needs-text-reply') return textReplyNotification(p, next, ctx);
  const needs = NEEDS_NOTIFICATION[n];
  if (needs !== undefined) {
    if (openDecisionCount(next) > openDecisionCount(prev)) {
      const added = increasedKind(prev, next);
      return added === null ? needs : DECISION_NOTIFICATION[added];
    }
    return p !== n ? needs : null;
  }
  switch (n) {
    case 'done':
      return (p === 'working' || p === 'background' || p === 'starting') &&
        next.lastTurn !== null &&
        next.lastTurn.durationMs >= ctx.minDoneTurnMs
        ? 'done'
        : null;
    case 'error':
      return p === 'error' ? null : 'error';
    case 'rate-limited':
      return p === 'rate-limited' ? null : 'rate_limit';
    default:
      return null;
  }
}
