import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSessionKey } from '@shared/common';
import { makeError } from '@shared/errors';
import { PROTOCOL_VERSION, type ScheduleNotification, type SeqOp, type SessionOp } from '@shared/protocol';
import {
  SAMPLE_IDS,
  SAMPLE_REMOTE_HOST_ID,
  sampleHello,
  sampleHostState,
  sampleId,
  sampleItems,
  sampleSessionSnapshot,
  sampleSettings,
  sampleSummary,
  sampleTime,
  sampleUuid,
} from '@shared/samples';
import { applySeqOps, viewStateFromSnapshot } from '@shared/sync';
import { backoffDelay } from '@web/lib/backoff';
import type { AuthCheckResult } from './auth';
import {
  ClientCommandError,
  RESTART_BACKOFF,
  RESTART_RECONNECT_WINDOW_MS,
  createHostConnection,
  type HostConnectionOptions,
} from './connection';
import { createClientStore, updateHost } from './store';
import { createMemoryTransport } from './transport';

const ENTRY = SAMPLE_IDS.entry;
const KEY = makeSessionKey('local', ENTRY);

function setup(options: Partial<HostConnectionOptions> = {}) {
  const store = createClientStore();
  const transport = createMemoryTransport();
  const reload = vi.fn();
  let reloadAt: number | null = null;
  const frames: (() => void)[] = [];
  const connection = createHostConnection({
    hostId: 'local',
    store,
    createTransport: () => transport,
    reload,
    reloadGuard: {
      read: () => reloadAt,
      write: (at) => {
        reloadAt = at;
      },
    },
    clientId: SAMPLE_IDS.client,
    buildId: 'dev',
    random: () => 0.5,
    scheduleFrame: (callback) => {
      frames.push(callback);
    },
    ...options,
  });
  const flushFrames = () => {
    for (let frame = frames.shift(); frame !== undefined; frame = frames.shift()) frame();
  };
  const host = () => store.getState().hosts.local;
  const session = () => store.getState().sessions[KEY];
  return { store, transport, connection, reload, flushFrames, host, session, frames };
}

function seqOps(from: number, ops: readonly SessionOp[]): SeqOp[] {
  return ops.map((op, index) => ({ seq: from + index, at: sampleTime(from + index), op }));
}

const streamingText = sampleItems.assistantText({ id: 'msg_live:0', order: 6, text: 'Hel', streaming: true });

describe('handshake', () => {
  it('answers hello with clientHello (build id, client id, presence) and becomes open', () => {
    const { transport, connection, host } = setup();
    connection.start();
    expect(transport.connected).toBe(true);
    expect(connection.status()).toBe('connecting');
    transport.serverSend(sampleHello());
    const [hello] = transport.sentOfType('clientHello');
    expect(hello).toMatchObject({
      protocolVersion: PROTOCOL_VERSION,
      buildId: 'dev',
      clientId: SAMPLE_IDS.client,
    });
    expect(hello?.presence).toMatchObject({
      focused: true,
      visible: true,
      viewingEntryId: null,
      typing: false,
    });
    expect(connection.status()).toBe('open');
    expect(host()?.phase).toBe('open');
    expect(host()?.serverInstanceId).toBe(SAMPLE_IDS.serverInstanceId);
  });

  it('ignores everything before hello and counts unknown or invalid messages', () => {
    const { transport, connection, host } = setup();
    connection.start();
    transport.serverSend({ type: 'host.state', host: sampleHostState() });
    expect(host()?.hostState).toBeNull();
    transport.serverSend(sampleHello());
    transport.serverSendRaw(JSON.stringify({ type: 'brand.new', x: 1 }));
    transport.serverSendRaw('{not json');
    expect(host()?.counters).toMatchObject({ ignoredMessages: 2, invalidMessages: 1 });
  });

  it('applies host.state and summaries (snapshot, upsert, remove)', () => {
    const { transport, connection, host } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    transport.serverSend({ type: 'host.state', host: sampleHostState() });
    transport.serverSend({ type: 'summaries.snapshot', summaries: [sampleSummary()] });
    expect(host()?.summaries[ENTRY]?.title).toBe('Sample session');
    expect(host()?.summariesLoaded).toBe(true);
    transport.serverSend({ type: 'summary.upsert', summary: sampleSummary({ title: 'Renamed' }) });
    expect(host()?.summaries[ENTRY]?.title).toBe('Renamed');
    transport.serverSend({ type: 'summary.remove', entryId: ENTRY });
    expect(host()?.summaries[ENTRY]).toBeUndefined();
    expect(host()?.hostState?.backend).toBe('fake');
  });
});

describe('subscriptions', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('are ref-counted and unsubscribe after the delay', () => {
    const { transport, connection } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    const releaseA = connection.subscribe(ENTRY);
    const releaseB = connection.subscribe(ENTRY);
    expect(transport.sentOfType('subscribe')).toEqual([{ type: 'subscribe', entryId: ENTRY }]);
    releaseA();
    releaseA();
    vi.advanceTimersByTime(5000);
    expect(transport.sentOfType('unsubscribe')).toHaveLength(0);
    releaseB();
    vi.advanceTimersByTime(1000);
    // Re-subscribing within the delay keeps the server subscription.
    const releaseC = connection.subscribe(ENTRY);
    vi.advanceTimersByTime(5000);
    expect(transport.sentOfType('unsubscribe')).toHaveLength(0);
    expect(transport.sentOfType('subscribe')).toHaveLength(1);
    releaseC();
    vi.advanceTimersByTime(1500);
    expect(transport.sentOfType('unsubscribe')).toEqual([{ type: 'unsubscribe', entryId: ENTRY }]);
  });

  it('subscribes when the connection opens and re-subscribes with sinceSeq on a cached view', () => {
    const { transport, connection, session } = setup();
    const release = connection.subscribe(ENTRY);
    connection.start();
    transport.serverSend(sampleHello());
    expect(transport.sentOfType('subscribe')).toEqual([{ type: 'subscribe', entryId: ENTRY }]);
    expect(session()?.loading).toBe(true);
    transport.serverSend(sampleSessionSnapshot());
    expect(session()?.loading).toBe(false);
    release();
    vi.advanceTimersByTime(1500);
    // The view stays cached; a new subscription asks for a replay.
    expect(session()?.view?.seq).toBe(5);
    connection.subscribe(ENTRY);
    expect(transport.sentOfType('subscribe').at(-1)).toEqual({
      type: 'subscribe',
      entryId: ENTRY,
      sinceSeq: 5,
    });
  });

  it('evicts views of unsubscribed sessions beyond the cache limit', () => {
    const { transport, connection, store } = setup({ maxCachedViews: 1 });
    connection.start();
    transport.serverSend(sampleHello());
    const other = 'en_00000000000000000000000000000002';
    const releaseA = connection.subscribe(ENTRY);
    const releaseB = connection.subscribe(other);
    transport.serverSend(sampleSessionSnapshot());
    transport.serverSend(sampleSessionSnapshot({ entryId: other }));
    releaseA();
    vi.advanceTimersByTime(1500);
    releaseB();
    vi.advanceTimersByTime(1500);
    expect(store.getState().sessions[KEY]).toBeUndefined();
    expect(store.getState().sessions[makeSessionKey('local', other)]?.view).not.toBeNull();
  });
});

describe('session ops', () => {
  it('apply the shared reducer once per frame (deltas included)', () => {
    const { transport, connection, session, flushFrames, frames } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    connection.subscribe(ENTRY);
    const snapshot = sampleSessionSnapshot();
    transport.serverSend(snapshot);
    expect(session()?.view?.seq).toBe(5);
    expect(session()?.loading).toBe(false);

    const batch1 = seqOps(6, [{ op: 'item.upsert', item: streamingText }]);
    const batch2 = seqOps(7, [
      { op: 'item.delta', itemId: 'msg_live:0', field: 'text', append: 'lo' },
      { op: 'item.delta', itemId: 'msg_live:0', field: 'text', append: ' world' },
    ]);
    transport.serverSend({ type: 'session.ops', entryId: ENTRY, ops: batch1 });
    transport.serverSend({ type: 'session.ops', entryId: ENTRY, ops: batch2 });
    // Not applied before the frame, and only one frame is scheduled.
    expect(session()?.view?.seq).toBe(5);
    expect(frames).toHaveLength(1);
    flushFrames();

    const expected = applySeqOps(applySeqOps(viewStateFromSnapshot(snapshot), batch1).state, batch2).state;
    expect(session()?.view).toEqual(expected);
    const item = session()?.view?.items.find((candidate) => candidate.id === 'msg_live:0');
    expect(item?.kind === 'assistant_text' ? item.text : null).toBe('Hello world');
  });

  it('re-subscribes with sinceSeq on a gap, once, and continues with the replay', () => {
    const { transport, connection, session, flushFrames } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    connection.subscribe(ENTRY);
    transport.serverSend(sampleSessionSnapshot());
    transport.clearSent();

    transport.serverSend({
      type: 'session.ops',
      entryId: ENTRY,
      ops: seqOps(9, [{ op: 'item.upsert', item: streamingText }]),
    });
    flushFrames();
    transport.serverSend({
      type: 'session.ops',
      entryId: ENTRY,
      ops: seqOps(10, [{ op: 'item.remove', itemId: 'x' }]),
    });
    flushFrames();
    expect(transport.sentOfType('subscribe')).toEqual([{ type: 'subscribe', entryId: ENTRY, sinceSeq: 5 }]);
    expect(session()?.view?.seq).toBe(5);

    transport.serverSend({
      type: 'session.ops',
      entryId: ENTRY,
      ops: seqOps(6, [
        { op: 'item.upsert', item: streamingText },
        { op: 'item.delta', itemId: 'msg_live:0', field: 'text', append: '!' },
      ]),
    });
    flushFrames();
    expect(session()?.view?.seq).toBe(7);
    // Caught up: a later gap triggers a new re-subscribe.
    transport.serverSend({
      type: 'session.ops',
      entryId: ENTRY,
      ops: seqOps(12, [{ op: 'item.remove', itemId: 'x' }]),
    });
    flushFrames();
    expect(transport.sentOfType('subscribe').at(-1)).toEqual({
      type: 'subscribe',
      entryId: ENTRY,
      sinceSeq: 7,
    });
  });

  it('drops ops that arrive before the first snapshot and a snapshot supersedes queued ops', () => {
    const { transport, connection, session, flushFrames } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    connection.subscribe(ENTRY);
    transport.serverSend({
      type: 'session.ops',
      entryId: ENTRY,
      ops: seqOps(1, [{ op: 'item.remove', itemId: 'x' }]),
    });
    flushFrames();
    expect(session()?.view).toBeNull();
    transport.serverSend({
      type: 'session.ops',
      entryId: ENTRY,
      ops: seqOps(3, [{ op: 'item.remove', itemId: 'x' }]),
    });
    transport.serverSend(sampleSessionSnapshot());
    flushFrames();
    expect(session()?.view?.seq).toBe(5);
  });

  it('stores session.unavailable', () => {
    const { transport, connection, session } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    connection.subscribe(ENTRY);
    transport.serverSend({
      type: 'session.unavailable',
      entryId: ENTRY,
      error: makeError('ENTRY_NOT_FOUND'),
    });
    expect(session()).toMatchObject({ view: null, loading: false, unavailable: { code: 'ENTRY_NOT_FOUND' } });
  });
});

describe('commands', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolve with the parsed ack result (cmdId round trip)', async () => {
    const { transport, connection } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    const promise = connection.send({ name: 'session.interrupt', entryId: ENTRY });
    const [cmd] = transport.sentOfType('cmd');
    expect(cmd?.cmd).toEqual({ name: 'session.interrupt', entryId: ENTRY });
    transport.serverSend({
      type: 'ack',
      cmdId: cmd?.cmdId ?? '',
      ok: true,
      result: { stillQueued: [], extra: 1 },
    });
    await expect(promise).resolves.toEqual({ stillQueued: [] });
  });

  it('reject with ClientCommandError (server error, invalid result, timeout, local validation)', async () => {
    const { transport, connection } = setup({ commandTimeoutMs: 1000 });
    connection.start();
    transport.serverSend(sampleHello());

    const failing = connection.send({ name: 'session.close', entryId: ENTRY });
    const failingId = transport.sentOfType('cmd')[0]?.cmdId ?? '';
    transport.serverSend({
      type: 'ack',
      cmdId: failingId,
      ok: false,
      error: makeError('SESSION_NOT_RUNNING'),
    });
    await expect(failing).rejects.toMatchObject({ name: 'ClientCommandError', code: 'SESSION_NOT_RUNNING' });

    const invalid = connection.send({
      name: 'session.sendPrompt',
      entryId: ENTRY,
      prompt: { text: 'hi', attachments: [], pastes: [] },
      priority: 'next',
    });
    const invalidId = transport.sentOfType('cmd')[1]?.cmdId ?? '';
    transport.serverSend({ type: 'ack', cmdId: invalidId, ok: true, result: { messageUuid: 'nope' } });
    await expect(invalid).rejects.toMatchObject({ code: 'INVALID_MESSAGE' });

    const slow = connection.send({ name: 'session.resume', entryId: ENTRY });
    const assertion = expect(slow).rejects.toMatchObject({ code: 'COMMAND_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    const sentBefore = transport.sent.length;
    await expect(
      connection.send({ name: 'session.rename', entryId: 'not-an-id', title: 'x' }),
    ).rejects.toBeInstanceOf(ClientCommandError);
    expect(transport.sent.length).toBe(sentBefore);
  });

  it('are resent with the same cmdId after a reconnect to the same instance', async () => {
    const { transport, connection } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    connection.subscribe(ENTRY);
    transport.serverSend(sampleSessionSnapshot());
    const promise = connection.send({ name: 'session.interrupt', entryId: ENTRY });
    const cmdId = transport.sentOfType('cmd')[0]?.cmdId;
    transport.serverClose(1006);
    expect(connection.status()).toBe('reconnecting');
    transport.clearSent();
    await vi.advanceTimersByTimeAsync(500);
    expect(transport.connectCount).toBe(2);
    transport.serverSend(sampleHello());
    expect(transport.sentOfType('subscribe')).toEqual([{ type: 'subscribe', entryId: ENTRY, sinceSeq: 5 }]);
    expect(transport.sentOfType('cmd').map((message) => message.cmdId)).toEqual([cmdId]);
    transport.serverSend({ type: 'ack', cmdId: cmdId ?? '', ok: true, result: { stillQueued: [] } });
    await expect(promise).resolves.toEqual({ stillQueued: [] });
  });

  it('fail when the connection is closed', async () => {
    const { connection } = setup();
    await expect(connection.send({ name: 'server.shutdown' })).rejects.toMatchObject({
      code: 'CONNECTION_LOST',
    });
  });
});

describe('resync and reload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a new serverInstanceId drops views, summaries and open commands and subscribes without sinceSeq', async () => {
    const { transport, connection, host, session } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    connection.subscribe(ENTRY);
    transport.serverSend({ type: 'summaries.snapshot', summaries: [sampleSummary()] });
    transport.serverSend(sampleSessionSnapshot());
    const pending = connection.send({ name: 'session.interrupt', entryId: ENTRY });
    const assertion = expect(pending).rejects.toMatchObject({ code: 'CONNECTION_LOST' });
    transport.serverClose(1006);
    transport.clearSent();
    await vi.advanceTimersByTimeAsync(500);
    transport.serverSend(sampleHello({ serverInstanceId: sampleUuid(999) }));
    await assertion;
    expect(host()?.summaries).toEqual({});
    expect(session()?.view ?? null).toBeNull();
    expect(transport.sentOfType('subscribe')).toEqual([{ type: 'subscribe', entryId: ENTRY }]);
    expect(transport.sentOfType('cmd')).toHaveLength(0);
  });

  it('a new buildId reloads at most once per 30 s, then shows the mismatch', async () => {
    const { transport, connection, reload, host } = setup();
    connection.start();
    transport.serverSend(sampleHello({ buildId: '0.0.1+abc' }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(transport.connected).toBe(false);
    expect(host()?.phase).toBe('version-mismatch');

    // Same window again within 30 s (e.g. the reload did not help): no second reload.
    connection.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    transport.serverSend(sampleHello({ buildId: '0.0.1+abc' }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(host()?.error?.code).toBe('PROTOCOL_VERSION_MISMATCH');

    vi.advanceTimersByTime(30_000);
    connection.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    transport.serverSend(sampleHello({ protocolVersion: 99 }));
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('reconnects with exponential backoff (capped) and resets it after a handshake', async () => {
    const { transport, connection, host } = setup();
    connection.start();
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      transport.serverClose(1006);
      const next = host()?.nextAttemptAt ?? 0;
      delays.push(next - Date.now());
      await vi.advanceTimersByTimeAsync(next - Date.now());
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 15_000, 15_000]);
    transport.serverSend(sampleHello());
    transport.serverClose(1006);
    expect((host()?.nextAttemptAt ?? 0) - Date.now()).toBe(500);
  });

  it('close 4401 ends in "unauthenticated" and 4503 in "server-stopped" without reconnecting', async () => {
    const first = setup();
    first.connection.start();
    first.transport.serverSend(sampleHello());
    first.transport.serverClose(4401);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first.host()?.phase).toBe('unauthenticated');
    expect(first.transport.connectCount).toBe(1);

    const second = setup();
    second.connection.start();
    second.transport.serverSend(sampleHello());
    second.transport.serverClose(4503);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(second.host()?.phase).toBe('server-stopped');
    expect(second.connection.status()).toBe('closed');
    expect(second.transport.connectCount).toBe(1);
  });
});

describe('auth check before the WS', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens no WS while not signed in', async () => {
    const { transport, connection, host } = setup({
      checkAuth: () => Promise.resolve<AuthCheckResult>({ kind: 'unauthenticated', codeRejected: true }),
    });
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.connectCount).toBe(0);
    expect(host()).toMatchObject({ phase: 'unauthenticated', authCodeRejected: true });
  });

  it('retries an unreachable server with backoff, then connects', async () => {
    let result: AuthCheckResult = { kind: 'unreachable' };
    const checkAuth = vi.fn(() => Promise.resolve(result));
    const { transport, connection, host } = setup({ checkAuth });
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(host()?.phase).toBe('reconnecting');
    expect(transport.connectCount).toBe(0);
    result = { kind: 'authenticated', serverInstanceId: SAMPLE_IDS.serverInstanceId };
    await vi.advanceTimersByTimeAsync(500);
    expect(checkAuth).toHaveBeenCalledTimes(2);
    expect(transport.connectCount).toBe(1);
  });

  it('a new instance id in the auth status triggers the full resync before the WS', async () => {
    let instance = SAMPLE_IDS.serverInstanceId;
    const { transport, connection, host } = setup({
      checkAuth: () =>
        Promise.resolve<AuthCheckResult>({ kind: 'authenticated', serverInstanceId: instance }),
    });
    connection.start();
    await vi.advanceTimersByTimeAsync(0);
    transport.serverSend(sampleHello());
    transport.serverSend({ type: 'summaries.snapshot', summaries: [sampleSummary()] });
    instance = sampleUuid(4242);
    transport.serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    expect(host()?.summaries).toEqual({});
    expect(transport.connectCount).toBe(2);
  });
});

describe('presence and notifications', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends presence after changes, debounced to one message', () => {
    const { transport, connection, store } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    store.setState({ presence: { focused: false, visible: true, typing: false } });
    store.setState({ presence: { focused: false, visible: false, typing: false }, selectedSession: KEY });
    vi.advanceTimersByTime(249);
    expect(transport.sentOfType('presence')).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(transport.sentOfType('presence')).toEqual([
      {
        type: 'presence',
        presence: { focused: false, visible: false, typing: false, viewingEntryId: ENTRY },
      },
    ]);
    // No change → nothing new.
    store.setState({ presence: { focused: false, visible: false, typing: false } });
    vi.advanceTimersByTime(300);
    expect(transport.sentOfType('presence')).toHaveLength(1);
  });

  it('keeps notify messages (with session key) until notify.clear', () => {
    const { transport, connection, store } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    transport.serverSend({
      type: 'notify',
      notification: {
        id: 'n1',
        kind: 'plan',
        entryId: ENTRY,
        title: 'Sample',
        body: null,
        textQuestionCount: null,
        laterPrompt: null,
        delivery: 'in_app',
        at: sampleTime(),
        windowNotified: false,
      },
    });
    expect(store.getState().notifications).toMatchObject([{ id: 'n1', sessionKey: KEY, hostId: 'local' }]);
    transport.serverSend({ type: 'notify.clear', entryId: ENTRY });
    expect(store.getState().notifications).toEqual([]);
  });
});

describe('robustness (R1 fixes)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('drops a socket that never says hello and retries (R1W-11)', async () => {
    const { transport, connection, host } = setup({ helloTimeoutMs: 10_000 });
    connection.start();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(host()?.phase).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1);
    expect(host()).toMatchObject({ phase: 'reconnecting', error: { code: 'CONNECTION_LOST' } });
    expect(transport.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(transport.connectCount).toBe(2);
    transport.serverSend(sampleHello());
    await vi.advanceTimersByTimeAsync(20_000);
    expect(host()?.phase).toBe('open');
  });

  it('flags upgradeRejected after repeated closes before hello with a valid sign-in (V1-15)', async () => {
    const { transport, connection, host } = setup({
      checkAuth: () =>
        Promise.resolve<AuthCheckResult>({
          kind: 'authenticated',
          serverInstanceId: SAMPLE_IDS.serverInstanceId,
        }),
    });
    connection.start();
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(0);
      expect(host()?.upgradeRejected).toBe(false);
      transport.serverClose(1006);
      await vi.advanceTimersByTimeAsync((host()?.nextAttemptAt ?? 0) - Date.now());
    }
    expect(host()?.upgradeRejected).toBe(true);
    transport.serverSend(sampleHello());
    expect(host()).toMatchObject({ phase: 'open', upgradeRejected: false });
  });

  it('never reloads automatically when the reload guard cannot persist (R1W-12)', () => {
    const { transport, connection, reload, host } = setup({
      reloadGuard: { read: () => null, write: () => undefined, available: () => false },
    });
    connection.start();
    transport.serverSend(sampleHello({ buildId: '0.0.1+abc' }));
    expect(reload).not.toHaveBeenCalled();
    expect(host()?.phase).toBe('version-mismatch');
  });

  it('ignores a late snapshot after the release (R1W-18)', async () => {
    const { transport, connection, session } = setup({ unsubscribeDelayMs: 0 });
    connection.start();
    transport.serverSend(sampleHello());
    const release = connection.subscribe(ENTRY);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.sentOfType('unsubscribe')).toHaveLength(1);
    transport.serverSend(sampleSessionSnapshot());
    expect(session()?.view ?? null).toBeNull();
  });

  it('creates no empty record for a pending release after a full resync (R1W-18)', async () => {
    const { transport, connection, session } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    const release = connection.subscribe(ENTRY);
    transport.serverSend(sampleSessionSnapshot());
    release(); // the delayed unsubscribe is still pending
    transport.serverClose(1006);
    await vi.advanceTimersByTimeAsync(500);
    transport.serverSend(sampleHello({ serverInstanceId: sampleUuid(77) }));
    expect(session()).toBeUndefined();
  });
});

describe('shutdownServer from an outdated window (V2-04)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Connection in `version-mismatch`: the server is another build (reload already used). */
  function outdated() {
    const ctx = setup();
    ctx.connection.start();
    ctx.transport.serverSend(sampleHello({ buildId: 'older-build' }));
    expect(ctx.host()?.phase).toBe('version-mismatch');
    ctx.transport.clearSent();
    return ctx;
  }

  it('does a handshake on a short-lived socket, sends only server.shutdown, then "server stopped"', async () => {
    const { transport, connection, host } = outdated();
    const done = connection.shutdownServer();
    expect(transport.connected).toBe(true);
    transport.serverSend(sampleHello({ buildId: 'older-build' }));
    expect(transport.sent.map((message) => message.type)).toEqual(['clientHello', 'cmd']);
    const [cmd] = transport.sentOfType('cmd');
    expect(cmd?.cmd).toEqual({ name: 'server.shutdown' });
    // No subscriptions, no presence: the window stays outdated until the server is gone.
    transport.serverSend({ type: 'ack', cmdId: cmd?.cmdId ?? '', ok: true, result: { sessionsStopped: 2 } });
    await expect(done).resolves.toBeUndefined();
    expect(host()?.phase).toBe('server-stopped');
    expect(transport.connected).toBe(false);
  });

  it('close 4503 before the ack counts as stopped', async () => {
    const { transport, connection, host } = outdated();
    const done = connection.shutdownServer();
    transport.serverSend(sampleHello({ buildId: 'older-build' }));
    transport.serverClose(4503);
    await expect(done).resolves.toBeUndefined();
    expect(host()?.phase).toBe('server-stopped');
  });

  it('never hangs: no answer → COMMAND_TIMEOUT, refused → its error, other protocol → mismatch', async () => {
    const silent = outdated();
    const timedOut = silent.connection.shutdownServer(5_000).catch((error: unknown) => error);
    silent.transport.serverSend(sampleHello({ buildId: 'older-build' }));
    await vi.advanceTimersByTimeAsync(5_000);
    const timeoutError = await timedOut;
    expect(timeoutError).toBeInstanceOf(ClientCommandError);
    expect((timeoutError as ClientCommandError).code).toBe('COMMAND_TIMEOUT');
    expect(silent.host()?.phase).toBe('version-mismatch');
    expect(silent.transport.connected).toBe(false);

    const refused = outdated();
    const rejected = refused.connection.shutdownServer().catch((error: unknown) => error);
    refused.transport.serverSend(sampleHello({ buildId: 'older-build' }));
    const [cmd] = refused.transport.sentOfType('cmd');
    refused.transport.serverSend({
      type: 'ack',
      cmdId: cmd?.cmdId ?? '',
      ok: false,
      error: makeError('SERVER_SHUTTING_DOWN'),
    });
    expect(((await rejected) as ClientCommandError).code).toBe('SERVER_SHUTTING_DOWN');

    const other = outdated();
    const mismatch = other.connection.shutdownServer().catch((error: unknown) => error);
    other.transport.serverSend(sampleHello({ protocolVersion: 99 }));
    expect(((await mismatch) as ClientCommandError).code).toBe('PROTOCOL_VERSION_MISMATCH');
    expect(other.transport.sent).toEqual([]);

    const dropped = outdated();
    const lost = dropped.connection.shutdownServer().catch((error: unknown) => error);
    dropped.transport.serverClose(1006);
    expect(((await lost) as ClientCommandError).code).toBe('CONNECTION_LOST');
  });

  it('while open it is a plain command; otherwise (e.g. reconnecting) it is refused', async () => {
    const { transport, connection, host } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    const done = connection.shutdownServer();
    const [cmd] = transport.sentOfType('cmd');
    expect(cmd?.cmd).toEqual({ name: 'server.shutdown' });
    transport.serverSend({ type: 'ack', cmdId: cmd?.cmdId ?? '', ok: true, result: { sessionsStopped: 0 } });
    await expect(done).resolves.toBeUndefined();
    transport.serverClose(1006);
    expect(host()?.phase).toBe('reconnecting');
    const refused = await connection.shutdownServer().catch((error: unknown) => error);
    expect((refused as ClientCommandError).code).toBe('CONNECTION_LOST');
  });
});

describe('restart for an update (close 4504, WP-88b)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const NEXT_INSTANCE = sampleUuid(4504);

  /** An open connection with an auth check; `auth.result` steers the next checks. */
  async function openWindow(options: Partial<HostConnectionOptions> = {}) {
    const auth: { result: AuthCheckResult } = {
      result: { kind: 'authenticated', serverInstanceId: SAMPLE_IDS.serverInstanceId },
    };
    const checkAuth = vi.fn(() => Promise.resolve(auth.result));
    const ctx = setup({ checkAuth, ...options });
    ctx.connection.start();
    await vi.advanceTimersByTimeAsync(0);
    ctx.transport.serverSend(sampleHello());
    expect(ctx.host()?.phase).toBe('open');
    return { ...ctx, auth, checkAuth };
  }

  it('ends open commands and retries every 1–3 s with the auth check first; failures stay "restarting"', async () => {
    const { transport, connection, host, auth, checkAuth } = await openWindow();
    const pending = connection.send({ name: 'session.interrupt', entryId: ENTRY });
    const assertion = expect(pending).rejects.toMatchObject({ code: 'CONNECTION_LOST' });
    transport.serverClose(4504);
    await assertion;
    expect(host()).toMatchObject({
      phase: 'restarting',
      status: 'reconnecting',
      restartDeadline: Date.now() + RESTART_RECONNECT_WINDOW_MS,
      nextAttemptAt: Date.now() + 2000,
    });
    expect(connection.status()).toBe('reconnecting');
    // New commands fail at once: the next server is another instance.
    await expect(connection.send({ name: 'server.shutdown' })).rejects.toMatchObject({
      code: 'CONNECTION_LOST',
    });

    // Server still gone: auth check only, no socket.
    auth.result = { kind: 'unreachable' };
    await vi.advanceTimersByTimeAsync(2000);
    expect(checkAuth).toHaveBeenCalledTimes(2);
    expect(transport.connectCount).toBe(1);
    expect(host()).toMatchObject({ phase: 'restarting', nextAttemptAt: Date.now() + 2000 });

    // The new server answers HTTP but the socket drops before hello: still restarting.
    auth.result = { kind: 'authenticated', serverInstanceId: NEXT_INSTANCE };
    await vi.advanceTimersByTimeAsync(2000);
    expect(transport.connectCount).toBe(2);
    expect(host()?.phase).toBe('restarting');
    transport.serverClose(1006);
    expect(host()?.phase).toBe('restarting');
    // No growth while restarting (the normal backoff would be 1 s, 2 s, 4 s …).
    await vi.advanceTimersByTimeAsync(2000);
    expect(transport.connectCount).toBe(3);

    // Same build: continue as usual (new instance → full resync), the restart is over.
    transport.serverSend(sampleHello({ serverInstanceId: NEXT_INSTANCE }));
    expect(host()).toMatchObject({ phase: 'open', status: 'open', restartDeadline: null, error: null });
    expect(checkAuth).toHaveBeenCalledTimes(4);
  });

  it('spreads the attempts over 1–3 s', () => {
    expect(backoffDelay(0, RESTART_BACKOFF, () => 0)).toBe(1000);
    expect(backoffDelay(0, RESTART_BACKOFF, () => 0.5)).toBe(2000);
    expect(backoffDelay(5, RESTART_BACKOFF, () => 0.999_999)).toBe(3000);
  });

  it('a hello with a new build reloads the window; another protocol does too', async () => {
    const first = await openWindow();
    first.transport.serverClose(4504);
    first.auth.result = { kind: 'authenticated', serverInstanceId: NEXT_INSTANCE };
    await vi.advanceTimersByTimeAsync(2000);
    first.transport.serverSend(sampleHello({ serverInstanceId: NEXT_INSTANCE, buildId: '1.0.1+next' }));
    expect(first.reload).toHaveBeenCalledTimes(1);
    expect(first.host()).toMatchObject({ phase: 'version-mismatch', restartDeadline: null });
    expect(first.transport.connected).toBe(false);

    const second = await openWindow();
    second.transport.serverClose(4504);
    await vi.advanceTimersByTimeAsync(2000);
    second.transport.serverSend(sampleHello({ serverInstanceId: NEXT_INSTANCE, protocolVersion: 99 }));
    expect(second.reload).toHaveBeenCalledTimes(1);
    expect(second.host()?.error?.code).toBe('PROTOCOL_VERSION_MISMATCH');
  });

  it('after 5 min: "server stopped" with UPDATE_RESTART_FAILED (timeout), no more attempts', async () => {
    const { transport, connection, host, auth, checkAuth } = await openWindow();
    transport.serverClose(4504);
    auth.result = { kind: 'unreachable' };
    await vi.advanceTimersByTimeAsync(RESTART_RECONNECT_WINDOW_MS - 1);
    expect(host()?.phase).toBe('restarting');
    await vi.advanceTimersByTimeAsync(1);
    expect(host()).toMatchObject({
      phase: 'server-stopped',
      status: 'closed',
      restartDeadline: null,
      nextAttemptAt: null,
      error: makeError('UPDATE_RESTART_FAILED', { reason: 'timeout' }),
    });
    const checks = checkAuth.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(checkAuth).toHaveBeenCalledTimes(checks);

    // "Reconnect" starts a normal attempt (no restart window any more).
    auth.result = { kind: 'authenticated', serverInstanceId: NEXT_INSTANCE };
    connection.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.connected).toBe(true);
    transport.serverSend(sampleHello({ serverInstanceId: NEXT_INSTANCE }));
    expect(host()).toMatchObject({ phase: 'open', error: null });
  });

  it('the deadline drops an attempt in flight (open socket without hello, pending auth check)', async () => {
    const hanging = await openWindow({ helloTimeoutMs: 10 * 60_000 });
    hanging.transport.serverClose(4504);
    await vi.advanceTimersByTimeAsync(2000);
    expect(hanging.transport.connected).toBe(true);
    await vi.advanceTimersByTimeAsync(RESTART_RECONNECT_WINDOW_MS);
    expect(hanging.transport.connected).toBe(false);
    expect(hanging.host()?.phase).toBe('server-stopped');

    let resolveCheck: (result: AuthCheckResult) => void = () => undefined;
    const slow = await openWindow();
    slow.checkAuth.mockImplementation(
      () =>
        new Promise<AuthCheckResult>((resolve) => {
          resolveCheck = resolve;
        }),
    );
    slow.transport.serverClose(4504);
    await vi.advanceTimersByTimeAsync(RESTART_RECONNECT_WINDOW_MS);
    expect(slow.host()?.phase).toBe('server-stopped');
    resolveCheck({ kind: 'authenticated', serverInstanceId: NEXT_INSTANCE });
    await vi.advanceTimersByTimeAsync(0);
    expect(slow.transport.connectCount).toBe(1);
    expect(slow.host()?.error?.code).toBe('UPDATE_RESTART_FAILED');
  });

  it('retryNow skips the wait but never doubles an attempt in flight', async () => {
    const { transport, connection, host, checkAuth } = await openWindow();
    transport.serverClose(4504);
    connection.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAuth).toHaveBeenCalledTimes(2);
    expect(transport.connectCount).toBe(2);
    // The socket waits for hello (phase still "restarting"): no second attempt.
    connection.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(checkAuth).toHaveBeenCalledTimes(2);
    expect(host()?.phase).toBe('restarting');
  });

  it('several windows restart independently (own timers, own reload guard)', async () => {
    const early = await openWindow({ random: () => 0 });
    const late = await openWindow({ random: () => 0.999_999 });
    early.transport.serverClose(4504);
    late.transport.serverClose(4504);
    early.auth.result = { kind: 'authenticated', serverInstanceId: NEXT_INSTANCE };
    late.auth.result = { kind: 'authenticated', serverInstanceId: NEXT_INSTANCE };

    await vi.advanceTimersByTimeAsync(1000);
    expect(early.transport.connectCount).toBe(2);
    expect(late.transport.connectCount).toBe(1);
    early.transport.serverSend(sampleHello({ serverInstanceId: NEXT_INSTANCE, buildId: '1.0.1+next' }));
    expect(early.reload).toHaveBeenCalledTimes(1);
    expect(late.host()?.phase).toBe('restarting');

    await vi.advanceTimersByTimeAsync(2000);
    expect(late.transport.connectCount).toBe(2);
    late.transport.serverSend(sampleHello({ serverInstanceId: NEXT_INSTANCE, buildId: '1.0.1+next' }));
    expect(late.reload).toHaveBeenCalledTimes(1);
    expect(early.reload).toHaveBeenCalledTimes(1);
  });

  it('close 4503 still ends in "server stopped" without a restart window', async () => {
    const { transport, host, checkAuth } = await openWindow();
    transport.serverClose(4503);
    expect(host()).toMatchObject({ phase: 'server-stopped', restartDeadline: null });
    expect(host()?.error?.code).toBe('SERVER_SHUTTING_DOWN');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(checkAuth).toHaveBeenCalledTimes(1);
  });
});

describe('notify.schedule (WP-160, ADR-316)', () => {
  function scheduleNotice(p: Partial<ScheduleNotification> = {}): ScheduleNotification {
    return {
      id: 'schedule-notice-1',
      kind: 'missed',
      delivery: 'system',
      at: sampleTime(),
      scheduleIds: [sampleId('sc', 1)],
      names: ['Nightly check'],
      count: 2,
      reason: null,
      since: null,
      limitUntil: null,
      limitKind: null,
      thresholdPercent: null,
      stoppedMinutes: null,
      entryId: null,
      windowNotified: false,
      ...p,
    };
  }

  it('keeps the notice with its host, a repeated id replaces it; notify.clear leaves it', () => {
    const { transport, connection, store } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    transport.serverSend({ type: 'notify.schedule', notification: scheduleNotice() });
    const failed = scheduleNotice({ id: 'n2', kind: 'failed', count: 1 });
    transport.serverSend({ type: 'notify.schedule', notification: failed });
    expect(store.getState().scheduleNotices).toEqual([
      { ...scheduleNotice(), hostId: 'local' },
      { ...failed, hostId: 'local' },
    ]);
    transport.serverSend({ type: 'notify.schedule', notification: scheduleNotice({ count: 5 }) });
    expect(store.getState().scheduleNotices.map((n) => [n.id, n.count])).toEqual([
      ['n2', 1],
      ['schedule-notice-1', 5],
    ]);
    // Not a session notification: notify.clear and the notification list stay apart.
    transport.serverSend({ type: 'notify.clear', entryId: ENTRY });
    expect(store.getState().scheduleNotices).toHaveLength(2);
    expect(store.getState().notifications).toEqual([]);
  });

  it('defaults of an older or shorter message are filled in; another computer names its host', () => {
    const { transport, connection, store } = setup({ hostId: SAMPLE_REMOTE_HOST_ID });
    connection.start();
    transport.serverSend(sampleHello());
    const {
      reason: _reason,
      since: _since,
      limitUntil: _limitUntil,
      windowNotified: _w,
      ...short
    } = scheduleNotice();
    transport.serverSendRaw(JSON.stringify({ type: 'notify.schedule', notification: short }));
    expect(store.getState().scheduleNotices).toEqual([
      { ...scheduleNotice(), hostId: SAMPLE_REMOTE_HOST_ID },
    ]);
  });

  it('an invalid notice is not kept', () => {
    const { transport, connection, store } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    transport.serverSendRaw(
      JSON.stringify({ type: 'notify.schedule', notification: { ...scheduleNotice(), scheduleIds: [] } }),
    );
    expect(store.getState().scheduleNotices).toEqual([]);
  });

  it('keeps the newest notices only', () => {
    const { transport, connection, store } = setup();
    connection.start();
    transport.serverSend(sampleHello());
    for (let i = 0; i < 25; i++) {
      transport.serverSend({
        type: 'notify.schedule',
        notification: scheduleNotice({ id: `n${String(i)}` }),
      });
    }
    const ids = store.getState().scheduleNotices.map((n) => n.id);
    expect(ids).toHaveLength(20);
    expect(ids[0]).toBe('n5');
    expect(ids.at(-1)).toBe('n24');
  });
});

describe('presence of a hidden session (WP-167)', () => {
  it('a session of a project hidden while presenting is not reported as shown', () => {
    vi.useFakeTimers();
    try {
      const { transport, connection, store } = setup();
      connection.start();
      transport.serverSend(sampleHello());
      const summary = sampleSummary();
      const settings = (active: boolean) =>
        sampleSettings({
          presentation: { active, hiddenProjects: [{ hostId: 'local', path: summary.cwd }] },
        });
      const show = (active: boolean) => {
        updateHost(store, 'local', () => ({
          hostState: sampleHostState({ settings: settings(active) }),
          summaries: { [summary.entryId]: summary },
        }));
      };
      show(false);
      store.setState({ selectedSession: KEY });
      vi.advanceTimersByTime(300);
      expect(transport.sentOfType('presence').at(-1)?.presence.viewingEntryId).toBe(ENTRY);
      show(true);
      vi.advanceTimersByTime(300);
      expect(transport.sentOfType('presence').at(-1)?.presence.viewingEntryId).toBeNull();
      show(false);
      vi.advanceTimersByTime(300);
      expect(transport.sentOfType('presence').at(-1)?.presence.viewingEntryId).toBe(ENTRY);
    } finally {
      vi.useRealTimers();
    }
  });
});
