import { describe, expect, it } from 'vitest';
import { LOCAL_HOST_ID, makeSessionKey } from '@shared/common';
import type { SessionSummary } from '@shared/model';
import { sampleId, sampleStatusFacts, sampleSummary, sampleTime } from '@shared/samples';
import type { StatusFacts } from '@shared/status';
import { flatSidebarOrder } from './session-order';
import {
  arriveAt,
  currentOf,
  deferSession,
  EMPTY_ROUND,
  nextCandidate,
  remainingCandidates,
  stepBack,
  walkthroughCandidates,
  walkthroughProgress,
  walkthroughReason,
  walkthroughSignature,
  walkthroughSince,
  type WalkthroughRound,
} from './walkthrough';

interface Entry {
  sessionKey: string;
  hostId: string;
  summary: SessionSummary;
}

function entry(n: number, status: Partial<StatusFacts>, patch: Partial<SessionSummary> = {}): Entry {
  const entryId = sampleId('en', n);
  return {
    sessionKey: makeSessionKey(LOCAL_HOST_ID, entryId),
    hostId: LOCAL_HOST_ID,
    summary: sampleSummary({
      entryId,
      title: `Session ${String(n)}`,
      lastActivityAt: sampleTime(100 - n),
      status: sampleStatusFacts(status),
      ...patch,
    }),
  };
}

const decisions = (oldestAt: string | null, permission = 1) => ({
  ...sampleStatusFacts().decisions,
  permission,
  oldestKind: 'permission' as const,
  oldestAt,
});
const turn = (seconds: number) => ({
  outcome: 'success' as const,
  endedAt: sampleTime(seconds),
  durationMs: 1000,
});

function keys(list: readonly { sessionKey: string }[]): string[] {
  return list.map((item) => item.sessionKey);
}

const NOW = new Date(sampleTime(200));

describe('walkthroughCandidates (WP-159 §3.7)', () => {
  const permissionOld = entry(1, { decisions: decisions(sampleTime(10)) });
  const textQuestions = entry(2, { openTextQuestions: 2, lastTurn: turn(5) });
  const permissionNew = entry(3, { decisions: decisions(sampleTime(30)) });
  const unreadOld = entry(4, { unread: true, lastTurn: turn(1) });
  const unreadNew = entry(5, { unread: true, lastTurn: turn(50) });
  const working = entry(6, { runState: 'working', unread: true, lastTurn: turn(0) });
  const idle = entry(7, {});
  const archived = entry(8, { decisions: decisions(sampleTime(0)) }, { archived: true });
  const resume = entry(9, {
    runState: 'interrupted',
    decisions: { ...decisions(null, 0), expired: 1, oldestKind: null },
  });
  const all = [
    unreadNew,
    working,
    permissionNew,
    idle,
    unreadOld,
    textQuestions,
    archived,
    permissionOld,
    resume,
  ];
  const order = flatSidebarOrder(all, NOW);

  it('waiting first by how long they wait, then unread that do not run, oldest first', () => {
    const list = walkthroughCandidates(order, { includeUnread: true });
    expect(keys(list)).toEqual([
      // resume: since = last activity (sampleTime(91)) – after the decisions and questions above
      textQuestions.sessionKey,
      permissionOld.sessionKey,
      permissionNew.sessionKey,
      resume.sessionKey,
      unreadOld.sessionKey,
      unreadNew.sessionKey,
    ]);
    expect(list.map((item) => item.reason)).toEqual([
      'text-questions',
      'decision',
      'decision',
      'resume',
      'unread',
      'unread',
    ]);
    expect(list.map((item) => item.group)).toEqual([
      'waiting',
      'waiting',
      'waiting',
      'waiting',
      'unread',
      'unread',
    ]);
  });

  it('"Include unread" off: only the waiting ones; running, idle and archived never', () => {
    const list = walkthroughCandidates(order, { includeUnread: false });
    expect(keys(list)).toEqual([
      textQuestions.sessionKey,
      permissionOld.sessionKey,
      permissionNew.sessionKey,
      resume.sessionKey,
    ]);
    const withUnread = keys(walkthroughCandidates(order, { includeUnread: true }));
    expect(withUnread).not.toContain(working.sessionKey);
    expect(withUnread).not.toContain(idle.sessionKey);
    expect(withUnread).not.toContain(archived.sessionKey);
  });

  it('a tie keeps the sidebar order (also without "since")', () => {
    const a = entry(11, { decisions: decisions(null) }, { lastActivityAt: sampleTime(40), pinned: true });
    const b = entry(12, { decisions: decisions(null) }, { lastActivityAt: sampleTime(40) });
    const tied = flatSidebarOrder([b, a], NOW);
    expect(keys(tied.map((item) => item.entry))).toEqual([a.sessionKey, b.sessionKey]);
    expect(keys(walkthroughCandidates(tied, { includeUnread: true }))).toEqual([a.sessionKey, b.sessionKey]);
  });

  it('reason and "since" per kind', () => {
    expect(
      walkthroughReason(
        { kind: 'needs-review', needsAttention: true, unread: false, sortBucket: 0 },
        { includeUnread: true },
      ),
    ).toBe('decision');
    expect(
      walkthroughReason(
        { kind: 'needs-text-reply', needsAttention: true, unread: true, sortBucket: 0 },
        { includeUnread: true },
      ),
    ).toBe('text-questions');
    expect(
      walkthroughReason(
        { kind: 'needs-resume', needsAttention: true, unread: false, sortBucket: 0 },
        { includeUnread: true },
      ),
    ).toBe('resume');
    expect(
      walkthroughReason(
        { kind: 'error', needsAttention: false, unread: true, sortBucket: 1 },
        { includeUnread: true },
      ),
    ).toBe('unread');
    expect(
      walkthroughReason(
        { kind: 'background', needsAttention: false, unread: true, sortBucket: 2 },
        { includeUnread: true },
      ),
    ).toBeNull();
    expect(walkthroughSince(permissionOld.summary, 'decision')).toBe(Date.parse(sampleTime(10)));
    expect(walkthroughSince(textQuestions.summary, 'text-questions')).toBe(Date.parse(sampleTime(5)));
    expect(walkthroughSince(idle.summary, 'unread')).toBe(Date.parse(idle.summary.lastActivityAt));
  });

  it('signature: kind|open decisions|oldestAt|openTextQuestions|lastTurn.endedAt|unread', () => {
    expect(walkthroughSignature(permissionOld.summary, 'needs-permission')).toBe(
      `needs-permission|1|${sampleTime(10)}|0||0`,
    );
    expect(walkthroughSignature(textQuestions.summary, 'needs-text-reply')).toBe(
      `needs-text-reply|0||2|${sampleTime(5)}|0`,
    );
    expect(walkthroughSignature(unreadOld.summary, 'done')).toBe(`done|0||0|${sampleTime(1)}|1`);
  });
});

describe('the round', () => {
  const a = entry(1, { decisions: decisions(sampleTime(1)) });
  const b = entry(2, { decisions: decisions(sampleTime(2)) });
  const c = entry(3, { decisions: decisions(sampleTime(3)) });
  const candidates = walkthroughCandidates(flatSidebarOrder([a, b, c], NOW), { includeUnread: true });
  const signatureOf = (key: string) => candidates.find((item) => item.sessionKey === key)?.signature ?? '';

  it('set aside until the signature changes; skip leaves the shown one out', () => {
    let round: WalkthroughRound = deferSession(EMPTY_ROUND, a.sessionKey, signatureOf(a.sessionKey));
    expect(keys(remainingCandidates(candidates, round))).toEqual([b.sessionKey, c.sessionKey]);
    expect(nextCandidate(candidates, round, b.sessionKey)?.sessionKey).toBe(c.sessionKey);
    round = deferSession(round, a.sessionKey, 'something else');
    expect(keys(remainingCandidates(candidates, round))).toEqual([a.sessionKey, b.sessionKey, c.sessionKey]);
    expect(deferSession(round, a.sessionKey, 'something else')).toBe(round);
  });

  it('history: arrive, back, ahead again; a new arrival after Back replaces what lay ahead', () => {
    let round = arriveAt(EMPTY_ROUND, a.sessionKey);
    round = arriveAt(round, b.sessionKey);
    expect(arriveAt(round, b.sessionKey)).toBe(round);
    expect(currentOf(round)).toBe(b.sessionKey);
    const back = stepBack(round);
    expect(back === null ? null : currentOf(back)).toBe(a.sessionKey);
    expect(back === null ? null : stepBack(back)).toBeNull();
    if (back === null) return;
    expect(arriveAt(back, b.sessionKey)).toEqual(round);
    expect(arriveAt(back, c.sessionKey).history).toEqual([a.sessionKey, c.sessionKey]);
  });

  it('progress "n of m": shown ones plus the remaining ones not counted yet', () => {
    expect(walkthroughProgress(candidates, EMPTY_ROUND)).toEqual({ position: 0, total: 3 });
    let round = arriveAt(EMPTY_ROUND, a.sessionKey);
    expect(walkthroughProgress(candidates, round)).toEqual({ position: 1, total: 3 });
    round = arriveAt(deferSession(round, a.sessionKey, signatureOf(a.sessionKey)), b.sessionKey);
    expect(walkthroughProgress(candidates, round)).toEqual({ position: 2, total: 3 });
    // Back without setting b aside: b counts once (it lies ahead in the history).
    const back = stepBack(round);
    expect(back === null ? null : walkthroughProgress(candidates, back)).toEqual({ position: 1, total: 3 });
    // a changes (new decision): it comes back and counts again.
    const changed = deferSession(round, a.sessionKey, 'old');
    expect(walkthroughProgress(candidates, changed)).toEqual({ position: 2, total: 4 });
  });
});
