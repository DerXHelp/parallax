import type { SessionSummary } from '@shared/model';
import { openDecisionCount, type DisplayStatus, type DisplayStatusKind } from '@shared/status';
import type { OrderedSession } from './session-order';

/**
 * WP-159 §3.7 (ADR-313): the walk-through – one round through everything that waits for the user.
 * Pure part: which sessions belong to the round and in which order, the signature that decides when a
 * set-aside session comes back, and the round's history (Back, "2 of 5").
 *
 * - **Candidates:** every non-archived session of every computer, regardless of the sidebar filter and
 *   collapsed groups. First the waiting ones (`needsAttention`: decision, "questions in text", resume)
 *   by how long they wait – `decisions.oldestAt` for a decision, `lastTurn.endedAt` for "questions in
 *   text", else `lastActivityAt` –, then the unread ones that do not run (`unread && !needsAttention &&
 *   sortBucket !== 2`) by `lastTurn.endedAt`, oldest first. A tie keeps the sidebar's order.
 * - **Signature:** `kind|open decisions|oldestAt|openTextQuestions|lastTurn.endedAt|unread` – a set-aside
 *   session stays aside until it changes (a new decision, new questions, a new turn).
 * - **History:** the sessions the round showed, in order; `index` is the round's current one. Back
 *   moves the index; a new arrival after Back drops the entries ahead unless it is the next one.
 */

/** How the round arrives at a session: the decision bar, the card "Questions in text" or "since last visit". */
export type WalkthroughReason = 'decision' | 'resume' | 'text-questions' | 'unread';

/** The shape the round needs of a session (the sidebar's `SummaryEntry`). */
export interface WalkableSession {
  sessionKey: string;
  summary: SessionSummary;
}

export interface WalkthroughCandidate<T extends WalkableSession = WalkableSession> {
  entry: T;
  sessionKey: string;
  /** Waiting for the user, or unread (after every waiting one). */
  group: 'waiting' | 'unread';
  reason: WalkthroughReason;
  /** "Waiting since" (epoch ms) – the order inside the group, oldest first. */
  since: number;
  signature: string;
}

export interface WalkthroughOptions {
  /** "Include unread" of the bar's menu (default on). */
  includeUnread: boolean;
}

const DECISION_KINDS: ReadonlySet<DisplayStatusKind> = new Set<DisplayStatusKind>([
  'needs-permission',
  'needs-answer',
  'needs-review',
]);

/** Why a session belongs to the round (null = it does not). */
export function walkthroughReason(
  status: Pick<DisplayStatus, 'kind' | 'needsAttention' | 'unread' | 'sortBucket'>,
  options: WalkthroughOptions,
): WalkthroughReason | null {
  if (status.needsAttention) {
    if (DECISION_KINDS.has(status.kind)) return 'decision';
    if (status.kind === 'needs-text-reply') return 'text-questions';
    return 'resume';
  }
  if (options.includeUnread && status.unread && status.sortBucket !== 2) return 'unread';
  return null;
}

function epochOf(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null;
  const value = Date.parse(iso);
  return Number.isNaN(value) ? null : value;
}

/** "Waiting since" of a session for its reason (falls back to its last activity). */
export function walkthroughSince(
  summary: Pick<SessionSummary, 'status' | 'lastActivityAt'>,
  reason: WalkthroughReason,
): number {
  const fallback = epochOf(summary.lastActivityAt) ?? 0;
  switch (reason) {
    case 'decision':
      return epochOf(summary.status.decisions.oldestAt) ?? fallback;
    case 'text-questions':
    case 'unread':
      return epochOf(summary.status.lastTurn?.endedAt) ?? fallback;
    case 'resume':
      return fallback;
  }
}

/** `kind|open decisions|oldestAt|openTextQuestions|lastTurn.endedAt|unread` of a session. */
export function walkthroughSignature(
  summary: Pick<SessionSummary, 'status'>,
  kind: DisplayStatusKind,
): string {
  const facts = summary.status;
  return [
    kind,
    String(openDecisionCount(facts)),
    facts.decisions.oldestAt ?? '',
    String(facts.openTextQuestions),
    facts.lastTurn?.endedAt ?? '',
    facts.unread ? '1' : '0',
  ].join('|');
}

/**
 * The round's sessions in order (see the module comment). `order` is the sidebar's full order (every
 * session, collapsed groups and filtered ones included) – it only breaks ties.
 */
export function walkthroughCandidates<T extends WalkableSession>(
  order: readonly OrderedSession<T>[],
  options: WalkthroughOptions,
): WalkthroughCandidate<T>[] {
  const ranked: { candidate: WalkthroughCandidate<T>; position: number }[] = [];
  order.forEach(({ entry, status }, position) => {
    if (entry.summary.archived) return;
    const reason = walkthroughReason(status, options);
    if (reason === null) return;
    ranked.push({
      position,
      candidate: {
        entry,
        sessionKey: entry.sessionKey,
        group: reason === 'unread' ? 'unread' : 'waiting',
        reason,
        since: walkthroughSince(entry.summary, reason),
        signature: walkthroughSignature(entry.summary, status.kind),
      },
    });
  });
  ranked.sort((a, b) => {
    if (a.candidate.group !== b.candidate.group) return a.candidate.group === 'waiting' ? -1 : 1;
    return a.candidate.since - b.candidate.since || a.position - b.position;
  });
  return ranked.map((item) => item.candidate);
}

// ---- the round ----

export interface WalkthroughRound {
  /** The sessions the round showed, in order (Back, "2 of 5"); a session may occur again. */
  history: readonly string[];
  /** Position of the round's current session in `history`; -1 before the first. */
  index: number;
  /** Set-aside sessions with their signature at that time: they come back once it changes. */
  deferred: Readonly<Record<string, string>>;
}

export const EMPTY_ROUND: WalkthroughRound = Object.freeze({ history: [], index: -1, deferred: {} });

/** The round's current session (null before the first). */
export function currentOf(round: WalkthroughRound): string | null {
  return round.history[round.index] ?? null;
}

/** Still to do: candidates that are not set aside with their current signature. */
export function remainingCandidates<C extends WalkthroughCandidate>(
  candidates: readonly C[],
  round: WalkthroughRound,
): C[] {
  return candidates.filter((candidate) => round.deferred[candidate.sessionKey] !== candidate.signature);
}

/** The next session of the round: the first remaining candidate other than `skip`; null = done. */
export function nextCandidate<C extends WalkthroughCandidate>(
  candidates: readonly C[],
  round: WalkthroughRound,
  skip: string | null = null,
): C | null {
  return remainingCandidates(candidates, round).find((candidate) => candidate.sessionKey !== skip) ?? null;
}

/** Sets a session aside until its signature changes. */
export function deferSession(
  round: WalkthroughRound,
  sessionKey: string,
  signature: string,
): WalkthroughRound {
  if (round.deferred[sessionKey] === signature) return round;
  return { ...round, deferred: { ...round.deferred, [sessionKey]: signature } };
}

/**
 * The round arrives at `sessionKey`: already current → unchanged; the next entry of the history
 * (after Back) → one step ahead; else it replaces whatever lay ahead.
 */
export function arriveAt(round: WalkthroughRound, sessionKey: string): WalkthroughRound {
  if (currentOf(round) === sessionKey) return round;
  if (round.history[round.index + 1] === sessionKey) return { ...round, index: round.index + 1 };
  const history = [...round.history.slice(0, round.index + 1), sessionKey];
  return { ...round, history, index: history.length - 1 };
}

/** One step back in the history (null at its start). */
export function stepBack(round: WalkthroughRound): WalkthroughRound | null {
  if (round.index <= 0) return null;
  return { ...round, index: round.index - 1 };
}

export interface WalkthroughProgress {
  /** The current session's place ("2" of "2 of 5"); 0 before the first. */
  position: number;
  /** Shown sessions plus the ones still to come ("5"). */
  total: number;
}

/**
 * "2 of 5": the current place in the history, and the history plus the remaining candidates that are
 * not in it at or ahead of the current place (those count already).
 */
export function walkthroughProgress(
  candidates: readonly WalkthroughCandidate[],
  round: WalkthroughRound,
): WalkthroughProgress {
  const counted = new Set(round.history.slice(Math.max(0, round.index)));
  const upcoming = remainingCandidates(candidates, round).filter(
    (candidate) => !counted.has(candidate.sessionKey),
  ).length;
  return { position: round.index + 1, total: round.history.length + upcoming };
}
