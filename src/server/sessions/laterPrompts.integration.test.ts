/**
 * WP-161 (§2 C, §3.2) – "Send later" through the real engine (FakeBackend, memory stores, virtual clock):
 * on time (a dormant session wakes, a working one queues it), after the reset of a limit (moved while it
 * holds), the worktree setup first, a restart within and beyond the hour, the emergency stop, archive and
 * remove, a missing attachment, never sent twice, the commands and their refusals, the remote lists.
 */
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, type ClientId, type EntryId, type LaterPromptId } from '@shared/common';
import { makeError } from '@shared/errors';
import type { LaterPrompt } from '@shared/model';
import { isRemoteAllowedCommand } from '@shared/protocol';
import { SAMPLE_TIME, sampleId, sampleProjectSettings, sampleTime } from '@shared/samples';
import { createTestRepo } from '../git/testRepo';
import type { ClientPresence } from '../sync/ports';
import type { EngineTerminal } from './entryState';
import { createManualTimers, type ManualTimers } from './lib/timers';
import { LATER_PROMPT_RETRY_MS } from './laterPrompts';
import { createEngineHarness, type EngineHarness, type EngineHarnessOptions } from './testing/harness';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const harnesses: EngineHarness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.close();
    expect(h.errors).toEqual([]);
  }
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WINDOW: ClientId = sampleId('cl', 1);

function windowClient(): ClientPresence {
  return {
    clientId: WINDOW,
    presence: { focused: false, visible: false, viewingEntryId: null, typing: false },
    lastFocusAt: null,
    connectedAt: new Date(SAMPLE_TIME),
  };
}

async function setup(options: EngineHarnessOptions = {}): Promise<EngineHarness> {
  const h = await createEngineHarness({ presence: [windowClient()], ...options });
  harnesses.push(h);
  return h;
}

async function restart(h: EngineHarness, next: Partial<EngineHarnessOptions> = {}): Promise<EngineHarness> {
  harnesses.splice(harnesses.indexOf(h), 1);
  expect(h.errors).toEqual([]);
  const again = await h.restart(next);
  harnesses.push(again);
  return again;
}

/** The virtual clock forward in steps of at most a minute, settling after each (timers re-arm). */
async function advance(h: EngineHarness, ms: number): Promise<void> {
  let left = ms;
  while (left > 0) {
    const piece = Math.min(MINUTE, left);
    h.timers.advance(piece);
    left -= piece;
    await h.settle();
  }
}

async function idle(h: EngineHarness, entryId: EntryId): Promise<void> {
  await h.waitFor(() => h.facts(entryId).runState === 'idle');
  await h.settle();
}

/** Texts of the prompts the backend got for the entry (all its processes). */
function sent(h: EngineHarness, entryId: EntryId): string[] {
  return h
    .sessions(entryId)
    .flatMap((s) => s.sent)
    .map((p) => p.content.map((c) => (c.type === 'text' ? c.text : `<${c.type}>`)).join('|'));
}

function stored(h: EngineHarness, entryId: EntryId): LaterPrompt[] {
  return h.stores.laterPrompts.file(entryId)?.prompts ?? [];
}

async function schedule(
  h: EngineHarness,
  entryId: EntryId,
  text: string,
  sendAt: string,
  extra: { attachments?: { blobId: string }[]; pastes?: string[] } = {},
): Promise<LaterPromptId> {
  const result = await h.cmd({
    name: 'session.schedulePrompt',
    entryId,
    prompt: { text, ...extra },
    when: { kind: 'at', sendAt },
  });
  expect(result.sendAt).toBe(sendAt);
  return result.laterId;
}

function laterNotices(h: EngineHarness, entryId: EntryId): unknown[] {
  return h.publisher.notifications
    .filter((n) => n.notification.entryId === entryId && n.notification.laterPrompt !== null)
    .map((n) => [n.notification.kind, n.notification.laterPrompt, n.notification.body]);
}

describe('send later: on time (§2 C)', () => {
  it('a dormant session wakes at the time and gets it as an own prompt; list, cache and detail follow', async () => {
    const h = await setup();
    const entryId = await h.create(null);
    expect(h.sessions(entryId)).toHaveLength(0);
    const flushes = h.stores.laterPrompts.flushes;
    const laterId = await schedule(h, entryId, 'Run the tests again', sampleTime(600));
    // Written at once (not only after the debounce).
    expect(h.stores.laterPrompts.flushes).toBeGreaterThan(flushes);
    expect(stored(h, entryId)).toEqual([
      {
        id: laterId,
        text: 'Run the tests again',
        attachments: [],
        pastes: [],
        sendAt: sampleTime(600),
        afterReset: false,
        createdAt: sampleTime(),
        held: null,
        error: null,
      },
    ]);
    expect(h.summary(entryId)).toMatchObject({ laterPromptAt: sampleTime(600), laterPromptsHeld: 0 });
    expect(h.stores.registry.get(entryId)?.laterPromptAt).toBe(sampleTime(600));
    expect((await h.manager.loadView(entryId))?.detail.laterPrompts).toMatchObject([
      { id: laterId, preview: 'Run the tests again', sendAt: sampleTime(600), held: null },
    ]);
    // Never a timer longer than a minute (the wall clock is checked again).
    expect(h.timers.pending().every((t) => t.ms <= MINUTE)).toBe(true);

    await advance(h, 9 * MINUTE);
    expect(h.sessions(entryId)).toHaveLength(0);
    await advance(h, MINUTE);
    await idle(h, entryId);
    expect(sent(h, entryId)).toEqual(['Run the tests again']);
    expect(h.session(entryId).sent[0]).toMatchObject({ priority: 'next' });
    expect(stored(h, entryId)).toEqual([]);
    expect(h.summary(entryId)).toMatchObject({ laterPromptAt: null, laterPromptsHeld: 0 });
    expect((await h.manager.loadView(entryId))?.detail.laterPrompts).toEqual([]);
    const users = (await h.manager.loadView(entryId))?.items.filter((i) => i.kind === 'user_message') ?? [];
    expect(users.map((u) => u.text.text)).toEqual(['Run the tests again']);
  });

  it('a working session queues it (the CLI sends it after the turn)', async () => {
    const h = await setup();
    const entryId = await h.create('fake:long-bash');
    await h.waitFor(() => h.facts(entryId).runState === 'working');
    await schedule(h, entryId, 'Reply with exactly: OK', sampleTime(60));
    await advance(h, MINUTE);
    expect(sent(h, entryId)).toEqual(['fake:long-bash', 'Reply with exactly: OK']);
    expect(h.session(entryId).sent[1]).toMatchObject({ priority: 'next' });
    expect(stored(h, entryId)).toEqual([]);
  });

  it('an open decision is never answered by it: queued behind the decision', async () => {
    const h = await setup();
    const entryId = await h.create('fake:bash', { permissionMode: 'default' });
    await h.waitFor(() => h.facts(entryId).decisions.permission === 1);
    await schedule(h, entryId, 'Reply with exactly: OK', sampleTime(60));
    await advance(h, MINUTE);
    expect(sent(h, entryId)).toEqual(['fake:bash', 'Reply with exactly: OK']);
    expect(h.facts(entryId).decisions.permission).toBe(1);
    // The harness closes with the decision still open and the message queued (its tree ends).
  });

  it('several: in the order of their times, the earliest is the badge', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    await schedule(h, entryId, 'second', sampleTime(300));
    await schedule(h, entryId, 'first', sampleTime(120));
    expect(stored(h, entryId).map((p) => p.text)).toEqual(['first', 'second']);
    expect(h.summary(entryId).laterPromptAt).toBe(sampleTime(120));
    await advance(h, 2 * MINUTE);
    await idle(h, entryId);
    expect(h.summary(entryId).laterPromptAt).toBe(sampleTime(300));
    await advance(h, 3 * MINUTE);
    await idle(h, entryId);
    expect(sent(h, entryId).slice(1)).toEqual(['first', 'second']);
  });

  it('after the reset: its end plus 2 minutes; a limit that holds again moves it', async () => {
    const h = await setup();
    const entryId = await h.create('fake:ratelimit');
    await h.waitFor(() => h.facts(entryId).rateLimitedUntil !== null && h.facts(entryId).runState === 'idle');
    await h.settle();
    const result = await h.cmd({
      name: 'session.schedulePrompt',
      entryId,
      prompt: { text: 'Go on' },
      when: { kind: 'afterReset' },
    });
    expect(result.sendAt).toBe(sampleTime(180));
    expect(stored(h, entryId)[0]).toMatchObject({ afterReset: true, sendAt: sampleTime(180) });

    // A new limit at 2:30 (until 3:30): at 3:00 it still holds – moved to 5:30.
    await advance(h, 2 * MINUTE + 30_000);
    await h.cmd({ name: 'session.sendPrompt', entryId, prompt: { text: 'fake:ratelimit' } });
    await h.waitFor(() => h.facts(entryId).rateLimitedUntil === sampleTime(210));
    await advance(h, 30_000);
    expect(stored(h, entryId)).toMatchObject([{ text: 'Go on', sendAt: sampleTime(330) }]);
    expect(sent(h, entryId)).not.toContain('Go on');
    await advance(h, 3 * MINUTE);
    await idle(h, entryId);
    expect(sent(h, entryId).at(-1)).toBe('Go on');
  });
});

describe('send later: the commands', () => {
  it('refusals: too early, too far, no known limit, more than the maximum, unknown id', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    const at = (sendAt: string) =>
      h.cmdError({
        name: 'session.schedulePrompt',
        entryId,
        prompt: { text: 'x' },
        when: { kind: 'at', sendAt },
      });
    expect(await at(sampleTime(5))).toEqual(
      makeError('VALIDATION_FAILED', { field: 'when', reason: 'past' }),
    );
    expect(await at(sampleTime(-60))).toEqual(
      makeError('VALIDATION_FAILED', { field: 'when', reason: 'past' }),
    );
    expect(await at(sampleTime(366 * 86_400))).toEqual(
      makeError('VALIDATION_FAILED', { field: 'when', reason: 'too_far' }),
    );
    expect(
      await h.cmdError({
        name: 'session.schedulePrompt',
        entryId,
        prompt: { text: 'x' },
        when: { kind: 'afterReset' },
      }),
    ).toEqual(makeError('VALIDATION_FAILED', { field: 'when', reason: 'no_limit' }));
    for (let i = 1; i <= LIMITS.laterPromptsMax; i += 1)
      await schedule(h, entryId, `m${i}`, sampleTime(600 + i));
    expect(await at(sampleTime(900))).toEqual(
      makeError('VALIDATION_FAILED', { field: 'laterPrompts', reason: 'max' }),
    );
    expect(
      await h.cmdError({
        name: 'session.laterPrompt',
        entryId,
        laterId: sampleId('lp', 99),
        action: 'discard',
      }),
    ).toEqual(makeError('VALIDATION_FAILED', { field: 'laterId', reason: 'unknown' }));
    expect(stored(h, entryId)).toHaveLength(LIMITS.laterPromptsMax);
  });

  it('take gives it back (text, attachments, pastes), discard drops it, send now sends it at once', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    const blob = h.stores.blobs.put('log line', 'application/octet-stream', 'build.log');
    const taken = await schedule(h, entryId, 'Look at PASTED', sampleTime(600), {
      attachments: [{ blobId: blob.blobId }],
      pastes: ['PASTED'],
    });
    const dropped = await schedule(h, entryId, 'drop me', sampleTime(700));
    const now = await schedule(h, entryId, 'Reply with exactly: OK', sampleTime(800));

    expect(await h.cmd({ name: 'session.laterPrompt', entryId, laterId: taken, action: 'take' })).toEqual({
      prompt: { text: 'Look at PASTED', attachments: [blob], pastes: ['PASTED'] },
    });
    expect(
      await h.cmd({ name: 'session.laterPrompt', entryId, laterId: dropped, action: 'discard' }),
    ).toEqual({
      prompt: null,
    });
    expect(await h.cmd({ name: 'session.laterPrompt', entryId, laterId: now, action: 'sendNow' })).toEqual({
      prompt: null,
    });
    await idle(h, entryId);
    expect(sent(h, entryId).slice(1)).toEqual(['Reply with exactly: OK']);
    expect(stored(h, entryId)).toEqual([]);
    expect(h.stores.laterPrompts.file(entryId)).toBeNull();
    expect(
      await h.cmdError({ name: 'session.laterPrompt', entryId, laterId: now, action: 'sendNow' }),
    ).toEqual(makeError('VALIDATION_FAILED', { field: 'laterId', reason: 'unknown' }));
    await advance(h, 15 * MINUTE);
    expect(sent(h, entryId).slice(1)).toEqual(['Reply with exactly: OK']);
  });

  it('scheduling clears the draft it was sent from; the archive and external gates', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    await h.cmd({ name: 'session.setDraft', entryId, draft: { text: 'Later please' }, baseRev: null });
    expect(h.summary(entryId).hasDraft).toBe(true);
    await schedule(h, entryId, 'Later please', sampleTime(600));
    expect(h.summary(entryId).hasDraft).toBe(false);

    await h.cmd({ name: 'session.setArchived', entryId, archived: true });
    expect(
      await h.cmdError({
        name: 'session.schedulePrompt',
        entryId,
        prompt: { text: 'x' },
        when: { kind: 'at', sendAt: sampleTime(900) },
      }),
    ).toMatchObject({ code: 'SESSION_ARCHIVED' });
  });

  it('the remote lists: a paired computer handles messages, scheduling one needs the higher level', () => {
    expect(isRemoteAllowedCommand('session.laterPrompt', 'control')).toBe(true);
    expect(isRemoteAllowedCommand('session.schedulePrompt', 'control')).toBe(false);
    expect(isRemoteAllowedCommand('session.schedulePrompt', 'manage')).toBe(true);
  });
});

describe('send later: restart, stop, archive, failures', () => {
  it('a restart within the hour sends it late (the session wakes); one sent never comes back', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    await schedule(h, entryId, 'After the restart', sampleTime(600));
    await schedule(h, entryId, 'Before the restart', sampleTime(120));
    await advance(h, 2 * MINUTE);
    await idle(h, entryId);
    expect(sent(h, entryId).slice(1)).toEqual(['Before the restart']);
    // The server was off from 0:02 to 0:40 (the message was due at 0:10).
    const again = await restart(h, {
      clockStart: new Date(Date.parse(SAMPLE_TIME) + 38 * MINUTE).toISOString(),
    });
    expect(again.stores.laterPrompts.loads).toContain(entryId);
    await again.settle();
    await idle(again, entryId);
    expect(sent(again, entryId)).toEqual(['After the restart']);
    expect(stored(again, entryId)).toEqual([]);
    expect(laterNotices(again, entryId)).toEqual([]);

    const third = await restart(again);
    await advance(third, 5 * MINUTE);
    expect(third.sessions(entryId)).toHaveLength(0);
  });

  it('beyond the hour: held (late) with a notice, never sent unasked; "Send now" sends it', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    const laterId = await schedule(h, entryId, 'Too late now', sampleTime(600));
    const again = await restart(h, {
      clockStart: new Date(Date.parse(SAMPLE_TIME) + 2 * HOUR).toISOString(),
    });
    await again.settle();
    expect(stored(again, entryId)).toMatchObject([{ id: laterId, held: 'late', error: null }]);
    expect(again.summary(entryId)).toMatchObject({ laterPromptAt: null, laterPromptsHeld: 1 });
    expect(laterNotices(again, entryId)).toEqual([['error', 'late', 'Too late now']]);
    await advance(again, 10 * MINUTE);
    expect(again.sessions(entryId)).toHaveLength(0);

    await again.cmd({ name: 'session.laterPrompt', entryId, laterId, action: 'sendNow' });
    await idle(again, entryId);
    expect(sent(again, entryId)).toEqual(['Too late now']);
    expect(again.summary(entryId).laterPromptsHeld).toBe(0);
  });

  it('beyond the hour without a window: the notice waits for one (the first minute after the start)', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    await schedule(h, entryId, 'Too late now', sampleTime(600));
    const again = await restart(h, {
      clockStart: new Date(Date.parse(SAMPLE_TIME) + 2 * HOUR).toISOString(),
      presence: [],
    });
    await again.settle();
    expect(stored(again, entryId)).toMatchObject([{ held: 'late' }]);
    await advance(again, 10_000);
    expect(laterNotices(again, entryId)).toEqual([]);
    // A window connects: the next look (every 2 s) delivers it there.
    again.publisher.setPresence([windowClient()]);
    await advance(again, 2_000);
    expect(laterNotices(again, entryId)).toEqual([['error', 'late', 'Too late now']]);
  });

  it('the computer slept past the hour: held (late) when the next timer piece sees the wall clock', async () => {
    // The wall clock runs ahead of the timers by `slept` (a sleeping computer fires no timer).
    const base = createManualTimers();
    let slept = 0;
    const timers: ManualTimers = { ...base, elapsed: () => base.elapsed() + slept };
    const h = await setup({ timers });
    const entryId = await h.create();
    await idle(h, entryId);
    await schedule(h, entryId, 'Slept through', sampleTime(600));
    slept = 2 * HOUR;
    await advance(h, MINUTE);
    expect(stored(h, entryId)).toMatchObject([{ held: 'late' }]);
    expect(laterNotices(h, entryId)).toEqual([['error', 'late', 'Slept through']]);
    await advance(h, 15 * MINUTE);
    expect(sent(h, entryId)).toEqual(['Reply with exactly: OK']);
  });

  it('the emergency stop holds them (stop); they wait for "Send now" or "Discard"', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    const laterId = await schedule(h, entryId, 'Not after the stop', sampleTime(600));
    await h.manager.stopWork();
    await h.settle();
    expect(stored(h, entryId)).toMatchObject([{ id: laterId, held: 'stop', error: null }]);
    expect(h.summary(entryId)).toMatchObject({ laterPromptAt: null, laterPromptsHeld: 1 });
    await advance(h, 15 * MINUTE);
    expect(sent(h, entryId)).toEqual(['Reply with exactly: OK']);
    await h.cmd({ name: 'session.laterPrompt', entryId, laterId, action: 'sendNow' });
    await idle(h, entryId);
    expect(sent(h, entryId).at(-1)).toBe('Not after the stop');
  });

  it('archiving discards them; removing deletes the file', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    await schedule(h, entryId, 'Never', sampleTime(600));
    await h.cmd({ name: 'session.setArchived', entryId, archived: true });
    expect(h.stores.laterPrompts.file(entryId)).toBeNull();
    expect(h.summary(entryId)).toMatchObject({ laterPromptAt: null, laterPromptsHeld: 0 });
    await advance(h, 15 * MINUTE);
    expect(sent(h, entryId)).toEqual(['Reply with exactly: OK']);

    const other = await h.create();
    await idle(h, other);
    await schedule(h, other, 'Gone with it', sampleTime(1800));
    await h.cmd({ name: 'session.remove', entryId: other });
    expect(h.stores.laterPrompts.removed).toContain(other);
    expect(h.stores.laterPrompts.file(other)).toBeNull();
  });

  it('a missing attachment: held (failed) with the error, a line in the transcript and a notice', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    const blob = h.stores.blobs.put('log line', 'application/octet-stream', 'build.log');
    const laterId = await schedule(h, entryId, 'With the log', sampleTime(600), {
      attachments: [{ blobId: blob.blobId }],
    });
    const get = h.stores.blobs.get.bind(h.stores.blobs);
    vi.spyOn(h.stores.blobs, 'get').mockImplementation((blobId) =>
      blobId === blob.blobId ? Promise.resolve(null) : get(blobId),
    );
    await advance(h, 10 * MINUTE);
    expect(stored(h, entryId)).toMatchObject([
      { id: laterId, held: 'failed', error: { code: 'BLOB_NOT_FOUND', params: { blobId: blob.blobId } } },
    ]);
    expect(h.summary(entryId).laterPromptsHeld).toBe(1);
    expect(sent(h, entryId)).toEqual(['Reply with exactly: OK']);
    const lines = (await h.manager.loadView(entryId))?.items.filter((i) => i.kind === 'system') ?? [];
    expect(lines.at(-1)).toMatchObject({
      event: 'error',
      error: { code: 'PROMPT_NOT_DELIVERED', params: { preview: 'With the log', reason: 'BLOB_NOT_FOUND' } },
    });
    expect(laterNotices(h, entryId)).toEqual([['error', 'failed', 'With the log']]);
    // "Send now" answers with the same error and keeps it.
    expect(
      await h.cmdError({ name: 'session.laterPrompt', entryId, laterId, action: 'sendNow' }),
    ).toMatchObject({
      code: 'BLOB_NOT_FOUND',
    });
    expect(stored(h, entryId)).toMatchObject([{ id: laterId, held: 'failed' }]);
  });

  it('never twice: "Send now" while the timer fires sends it once', async () => {
    const h = await setup();
    const entryId = await h.create();
    await idle(h, entryId);
    const laterId = await schedule(h, entryId, 'Exactly once', sampleTime(60));
    // The timer fires (its send waits for the session's lock) and "Send now" arrives at the same time.
    h.timers.advance(MINUTE);
    const now = await h.cmd({ name: 'session.laterPrompt', entryId, laterId, action: 'sendNow' }).then(
      () => null,
      (error: unknown) => error,
    );
    await idle(h, entryId);
    expect(sent(h, entryId).filter((text) => text === 'Exactly once')).toHaveLength(1);
    expect(stored(h, entryId)).toEqual([]);
    // Either it sent it, or the timer came first and it is gone.
    if (now !== null) expect(now).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
  });
});

describe('send later: the worktree setup first', () => {
  /** An engine terminal whose scripts end when the test says so. */
  function scriptTerminal() {
    const runs: { finish(code: number | null): void }[] = [];
    let next = 1;
    const terminal: EngineTerminal = {
      openClaude: () => Promise.resolve({ kind: 'failed', error: makeError('NOT_IMPLEMENTED') }),
      claudeState: () => 'ended',
      remoteEpoch: () => 0,
      runScript: () => {
        let finish: (code: number | null) => void = () => undefined;
        const exit = new Promise<number | null>((resolve) => {
          finish = resolve;
        });
        runs.push({
          finish: (code) => {
            finish(code);
          },
        });
        const terminalId = `tm_${(next++).toString(16).padStart(32, '0')}`;
        return Promise.resolve({ kind: 'started', terminalId, exit });
      },
      closeEntry: () => undefined,
    };
    return { terminal, runs };
  }

  it('a due message waits while the setup runs, then goes after the held start prompt', async () => {
    const repo = await createTestRepo();
    const { terminal, runs } = scriptTerminal();
    const h = await setup({ terminal });
    await h.cmd({
      name: 'settings.update',
      patch: { projects: { [repo.root]: sampleProjectSettings({ setup: 'pnpm install', ports: false }) } },
    });
    const { entryId } = await h.cmd({
      name: 'session.create',
      cwd: repo.root,
      prompt: { text: 'After setup' },
      worktree: { mode: 'new', branch: 'later' },
    });
    await h.waitFor(() => runs.length === 1, 20_000);
    expect(h.stores.registry.get(entryId)?.cwd).toBe(path.join(repo.root, '.claude', 'worktrees', 'later'));
    await schedule(h, entryId, 'Then this', sampleTime(60));
    await advance(h, 3 * MINUTE);
    expect(h.sessions(entryId)).toHaveLength(0);
    expect(stored(h, entryId)).toMatchObject([{ text: 'Then this', held: null }]);
    // "Send now" during the setup: busy.
    const [waiting] = stored(h, entryId);
    expect(
      await h.cmdError({
        name: 'session.laterPrompt',
        entryId,
        laterId: waiting?.id ?? sampleId('lp'),
        action: 'sendNow',
      }),
    ).toMatchObject({ code: 'SESSION_BUSY' });

    runs[0]?.finish(0);
    await h.waitFor(() => h.sessions(entryId).length === 1, 20_000);
    await idle(h, entryId);
    await advance(h, LATER_PROMPT_RETRY_MS);
    await idle(h, entryId);
    expect(sent(h, entryId)).toEqual(['After setup', 'Then this']);
    expect(stored(h, entryId)).toEqual([]);
  });
});

describe('send later: an unreadable file is not an empty list (WP-167)', () => {
  async function unreadable(): Promise<{ h: EngineHarness; entryId: EntryId; readable: () => void }> {
    const first = await setup();
    const entryId = await first.create(null);
    await schedule(first, entryId, 'Keep me', sampleTime(600));
    const load = vi.spyOn(first.stores.laterPrompts, 'load').mockRejectedValue(new Error('EACCES'));
    const h = await restart(first);
    return {
      h,
      entryId,
      readable: () => {
        load.mockRestore();
      },
    };
  }

  it('the cache stays, commands fail, nothing is written; readable again it goes out on time', async () => {
    const { h, entryId, readable } = await unreadable();
    expect(h.summary(entryId).laterPromptAt).toBe(sampleTime(600));
    expect(
      await h.cmdError({
        name: 'session.schedulePrompt',
        entryId,
        prompt: { text: 'Another' },
        when: { kind: 'at', sendAt: sampleTime(900) },
      }),
    ).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(stored(h, entryId).map((p) => p.text)).toEqual(['Keep me']);
    readable();
    await advance(h, 2 * MINUTE);
    expect((await h.manager.loadView(entryId))?.detail.laterPrompts).toMatchObject([{ preview: 'Keep me' }]);
    await schedule(h, entryId, 'Another', sampleTime(900));
    expect(stored(h, entryId).map((p) => p.text)).toEqual(['Keep me', 'Another']);
    await advance(h, 10 * MINUTE);
    expect(sent(h, entryId)).toContain('Keep me');
  });

  it('an emergency stop meanwhile holds it as soon as it is known', async () => {
    const { h, entryId, readable } = await unreadable();
    await h.manager.stopWork();
    readable();
    await advance(h, 12 * MINUTE);
    expect(sent(h, entryId)).toEqual([]);
    expect(stored(h, entryId)).toMatchObject([{ text: 'Keep me', held: 'stop' }]);
  });

  it('the emergency stop outlasts a server restart while the file is unreadable', async () => {
    const { h, entryId, readable } = await unreadable();
    await h.manager.stopWork();
    readable();
    const again = await restart(h);
    await advance(again, 12 * MINUTE);
    expect(sent(again, entryId)).toEqual([]);
    expect(stored(again, entryId)).toMatchObject([{ text: 'Keep me', held: 'stop' }]);
    expect(again.summary(entryId)).toMatchObject({ laterPromptAt: null, laterPromptsHeld: 1 });
  });
});
