/**
 * Unit tests of the live adapter for rules the recorded fixtures do not exercise on their own:
 * ordering of decisions/results before the tool call, prompts, finalizeOpen, conversation
 * handling, plan-text exemption, tolerant parsing.
 */
import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shared/common';
import { TASK_ACTIVITY_MAX, type TranscriptItem } from '@shared/model';
import { sessionOpSchema, type SessionOp } from '@shared/protocol';
import { sampleId } from '@shared/samples';
import type { LiveNormalizer, NormalizerOutput } from '../ports';
import { createLiveNormalizer } from './index';
import { testContext } from './testing/harness';

const AT = new Date('2026-10-15T08:00:00.000Z');
const SESSION = 'live-test-session';

function upserts(out: NormalizerOutput): TranscriptItem[] {
  return out.ops.flatMap((op) => (op.op === 'item.upsert' ? [op.item] : []));
}

function toolUse(id: string, name: string, input: unknown, messageId = `msg_${id}`): unknown {
  return {
    type: 'assistant',
    message: { id: messageId, model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name, input }] },
    parent_tool_use_id: null,
    uuid: `uuid-${id}`,
    session_id: SESSION,
  };
}

function toolResult(
  id: string,
  content: unknown,
  isError = false,
  extra: Record<string, unknown> = {},
): unknown {
  return {
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }],
    },
    parent_tool_use_id: null,
    uuid: `result-${id}`,
    session_id: SESSION,
    ...extra,
  };
}

function fresh(nextOrder = 1): LiveNormalizer {
  return createLiveNormalizer(testContext(sampleId('cv', 1), nextOrder));
}

describe('live normalizer: ordering and ids', () => {
  it('continues at ctx.nextOrder and uses px ids with the order for Parallax-made items', () => {
    const n = fresh(42);
    const out = n.push(
      {
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'x' }] },
        error: 'overloaded',
        session_id: SESSION,
      },
      AT,
    );
    const items = upserts(out);
    expect(items.map((i) => [i.order, i.kind])).toEqual([
      [42, 'assistant_text'],
      [43, 'system'],
    ]);
    expect(items[1]?.id).toBe(`px:${sampleId('cv', 1)}:43`);
    expect(out.signals).toContainEqual({
      type: 'assistant_error',
      error: { code: 'API_OVERLOADED', params: { reason: 'overloaded' } },
    });
  });

  it('applies a decision and a result that arrive before the tool call', () => {
    const n = fresh();
    expect(
      n.attachDecision('toolu_early', {
        decisionId: sampleId('dc', 1),
        kind: 'permission',
        planVersion: null,
        outcome: null,
      }).ops,
    ).toEqual([]);
    expect(n.push(toolResult('toolu_early', 'ok'), AT).ops).toEqual([]);
    const [call] = upserts(n.push(toolUse('toolu_early', 'Bash', { command: 'ls' }), AT));
    expect(call).toMatchObject({
      kind: 'tool_call',
      status: 'done',
      decision: { decisionId: sampleId('dc', 1) },
      result: { isError: false },
    });
  });

  it('attachDecision maps outcomes to tool statuses (deny + interrupt stays denied after the result)', () => {
    const n = fresh();
    n.push(toolUse('toolu_a', 'Bash', { command: 'rm x' }), AT);
    const ref = { decisionId: sampleId('dc', 2), kind: 'permission' as const, planVersion: null };
    expect(upserts(n.attachDecision('toolu_a', { ...ref, outcome: null }))[0]).toMatchObject({
      status: 'awaiting_decision',
    });
    expect(
      upserts(
        n.attachDecision('toolu_a', {
          ...ref,
          outcome: { type: 'denied', withMessage: false, interrupt: true },
        }),
      )[0],
    ).toMatchObject({ status: 'denied' });
    const [after] = upserts(
      n.push(
        toolResult('toolu_a', "The user doesn't want to proceed with this tool use.", true, {
          tool_result_meta: [{ id: 'toolu_a', non_execution_kind: 'user-rejected' }],
        }),
        AT,
      ),
    );
    expect(after).toMatchObject({ status: 'denied' });
    n.push(toolUse('toolu_b', 'Bash', { command: 'sleep 9' }), AT);
    expect(
      upserts(
        n.attachDecision('toolu_b', { ...ref, outcome: { type: 'cancelled', reason: 'signal_aborted' } }),
      )[0],
    ).toMatchObject({ status: 'interrupted' });
  });

  it('a permission_denied after the result turns the error into denied', () => {
    const n = fresh();
    n.push(toolUse('toolu_c', 'Bash', { command: 'x' }), AT);
    n.push(toolResult('toolu_c', 'Denied', true), AT);
    const out = n.push(
      {
        type: 'system',
        subtype: 'permission_denied',
        tool_name: 'Bash',
        tool_use_id: 'toolu_c',
        message: 'Denied',
        uuid: 'pd-1',
        session_id: SESSION,
      },
      AT,
    );
    expect(upserts(out).map((i) => (i.kind === 'tool_call' ? i.status : i.kind))).toEqual([
      'system',
      'denied',
    ]);
  });
});

describe('live normalizer: prompts', () => {
  const prompt = (uuid: string, text: string) => ({
    messageUuid: uuid,
    text,
    attachments: [],
    priority: 'next' as const,
    at: AT,
  });

  it('creates the user_message on lifecycle started, never for a prompt cancelled while queued', () => {
    const n = fresh();
    n.registerPrompt(prompt('11111111-1111-4111-8111-111111111111', '/rename  New name'));
    n.registerPrompt(prompt('22222222-2222-4222-8222-222222222222', 'never runs'));
    const started = n.push(
      {
        type: 'command_lifecycle',
        command_uuid: '11111111-1111-4111-8111-111111111111',
        state: 'started',
        session_id: SESSION,
      },
      AT,
    );
    expect(upserts(started)).toMatchObject([
      {
        kind: 'user_message',
        slashCommand: '/rename',
        priority: 'next',
        origin: 'human',
        text: { text: '/rename  New name' },
      },
    ]);
    const cancelled = n.push(
      {
        type: 'command_lifecycle',
        command_uuid: '22222222-2222-4222-8222-222222222222',
        state: 'cancelled',
        session_id: SESSION,
      },
      AT,
    );
    expect(upserts(cancelled)).toEqual([]);
    expect(cancelled.signals).toEqual([
      { type: 'prompt_lifecycle', messageUuid: '22222222-2222-4222-8222-222222222222', state: 'cancelled' },
    ]);
    // A later started for the cancelled one does not resurrect it.
    expect(
      upserts(
        n.push(
          {
            type: 'command_lifecycle',
            command_uuid: '22222222-2222-4222-8222-222222222222',
            state: 'started',
            session_id: SESSION,
          },
          AT,
        ),
      ),
    ).toEqual([]);
  });

  it('caps a huge prompt text (blob) and shows foreign user texts with origin other', () => {
    const n = fresh();
    n.registerPrompt(prompt('33333333-3333-4333-8333-333333333333', 'p'.repeat(LIMITS.itemTextChars + 10)));
    const [big] = upserts(
      n.push(
        { type: 'command_lifecycle', command_uuid: '33333333-3333-4333-8333-333333333333', state: 'started' },
        AT,
      ),
    );
    expect(big?.kind === 'user_message' ? big.text.truncated?.totalChars : null).toBe(
      LIMITS.itemTextChars + 10,
    );
    const [foreign] = upserts(
      n.push(
        {
          type: 'user',
          message: { content: 'from a channel' },
          uuid: 'foreign-1',
          origin: { kind: 'channel' },
          session_id: SESSION,
        },
        AT,
      ),
    );
    expect(foreign).toMatchObject({
      kind: 'user_message',
      origin: 'other',
      originKind: 'channel',
      priority: null,
      text: { text: 'from a channel' },
    });
  });

  it('keeps the origin kind of a foreign user text (WP-72): peer/coordinator as sent, none → null, long → 64 chars', () => {
    const n = fresh();
    const kindOf = (uuid: string, origin?: { kind: string }) => {
      const [item] = upserts(
        n.push(
          {
            type: 'user',
            message: { content: `text ${uuid}` },
            uuid,
            ...(origin === undefined ? {} : { origin }),
            session_id: SESSION,
          },
          AT,
        ),
      );
      return item?.kind === 'user_message' ? [item.origin, item.originKind] : null;
    };
    expect(kindOf('f-peer', { kind: 'peer' })).toEqual(['other', 'peer']);
    expect(kindOf('f-coordinator', { kind: 'coordinator' })).toEqual(['other', 'coordinator']);
    expect(kindOf('f-none')).toEqual(['other', null]);
    expect(kindOf('f-long', { kind: 'k'.repeat(100) })).toEqual(['other', 'k'.repeat(64)]);
  });

  it('resets the prompt suggestion when the next prompt starts', () => {
    const n = fresh();
    expect(
      n.push({ type: 'prompt_suggestion', suggestion: 'Run tests', session_id: SESSION }, AT).ops,
    ).toEqual([{ op: 'detail.patch', patch: { promptSuggestion: 'Run tests' } }]);
    n.registerPrompt(prompt('44444444-4444-4444-8444-444444444444', 'go'));
    const out = n.push(
      { type: 'command_lifecycle', command_uuid: '44444444-4444-4444-8444-444444444444', state: 'started' },
      AT,
    );
    expect(out.ops.at(-1)).toEqual({ op: 'detail.patch', patch: { promptSuggestion: null } });
  });
});

describe('live normalizer: replays and Claude-app prompts (WP-64)', () => {
  const OWN = '55555555-5555-4555-8555-555555555555';
  const REMOTE = '66666666-6666-4666-8666-666666666666';
  const replay = (uuid: string, content: unknown, extra: Record<string, unknown> = {}) => ({
    type: 'user',
    message: { role: 'user', content },
    parent_tool_use_id: null,
    uuid,
    isReplay: true,
    session_id: SESSION,
    ...extra,
  });

  it('drops own echoes – before started (folded next prompt), after started, with or without origin', () => {
    const n = fresh();
    n.registerPrompt({ messageUuid: OWN, text: 'mine', attachments: [], priority: 'next', at: AT });
    expect(upserts(n.push(replay(OWN, 'mine', { origin: { kind: 'human' } }), AT))).toEqual([]);
    const [item] = upserts(n.push({ type: 'command_lifecycle', command_uuid: OWN, state: 'started' }, AT));
    expect(item).toMatchObject({ id: OWN, kind: 'user_message', source: 'local', priority: 'next' });
    expect(upserts(n.push(replay(OWN, 'mine', { origin: { kind: 'human' } }), AT))).toEqual([]);
    expect(upserts(n.push(replay(OWN, 'mine'), AT))).toEqual([]);
    n.push({ type: 'command_lifecycle', command_uuid: OWN, state: 'completed' }, AT);
    // Still known after completed (the pending entry is gone): a late echo stays dropped.
    expect(upserts(n.push(replay(OWN, 'mine', { origin: { kind: 'human' } }), AT))).toEqual([]);
    expect(n.ignoredCounts['user/replay']).toBe(4);
  });

  it('a foreign replay with origin human becomes one remote user_message (idempotent)', () => {
    const n = fresh();
    n.push({ type: 'command_lifecycle', command_uuid: REMOTE, state: 'started' }, AT);
    const [item] = upserts(
      n.push(
        replay(REMOTE, 'vom Handy', { origin: { kind: 'human' }, timestamp: '2026-10-15T07:59:59.000Z' }),
        AT,
      ),
    );
    expect(item).toMatchObject({
      id: REMOTE,
      kind: 'user_message',
      source: 'remote',
      origin: 'human',
      priority: null,
      slashCommand: null,
      at: '2026-10-15T07:59:59.000Z',
      text: { text: 'vom Handy' },
    });
    expect(upserts(n.push(replay(REMOTE, 'vom Handy', { origin: { kind: 'human' } }), AT))).toEqual([]);
  });

  it('other replays stay ignored: no origin, other origin, subagent, tool results, empty, task notification', () => {
    const n = fresh();
    const ignoredBefore = n.ignoredCounts['user/replay'] ?? 0;
    for (const message of [
      replay('77777777-7777-4777-8777-000000000001', 'no origin'),
      replay('77777777-7777-4777-8777-000000000002', 'channel', { origin: { kind: 'channel' } }),
      replay('77777777-7777-4777-8777-000000000003', 'sub', {
        origin: { kind: 'human' },
        parent_tool_use_id: 'toolu_x',
      }),
      replay(
        '77777777-7777-4777-8777-000000000004',
        [{ type: 'tool_result', tool_use_id: 'toolu_y', content: 'ok' }],
        {
          origin: { kind: 'human' },
        },
      ),
      replay('77777777-7777-4777-8777-000000000005', '   ', { origin: { kind: 'human' } }),
      replay('77777777-7777-4777-8777-000000000006', '[Request interrupted by user]', {
        origin: { kind: 'human' },
      }),
    ]) {
      expect(upserts(n.push(message, AT))).toEqual([]);
    }
    expect((n.ignoredCounts['user/replay'] ?? 0) - ignoredBefore).toBe(6);
  });
});

describe('live normalizer: bridge messages (WP-64)', () => {
  it('bridge_state → signal, no ops; task_summary/post_turn_summary never become unknown items', () => {
    const n = fresh();
    const out = n.push(
      {
        type: 'system',
        subtype: 'bridge_state',
        state: 'connected',
        bridge_epoch: 1,
        uuid: 'b1',
        session_id: SESSION,
      },
      AT,
    );
    expect(out.ops).toEqual([]);
    expect(out.signals.filter((x) => x.type !== 'session_id')).toEqual([
      { type: 'bridge_state', state: 'connected', detail: null, failureKind: null, recovered: false },
    ]);
    expect(
      upserts(
        n.push(
          { type: 'system', subtype: 'task_summary', detail: 'Working', uuid: 'b2', session_id: SESSION },
          AT,
        ),
      ),
    ).toEqual([]);
    // WP-65: a summary without summarizes_uuid belongs to no known turn – dropped as stale.
    expect(
      upserts(
        n.push(
          {
            type: 'system',
            subtype: 'post_turn_summary',
            status_detail: 'done',
            uuid: 'b3',
            session_id: SESSION,
          },
          AT,
        ),
      ),
    ).toEqual([]);
    expect(n.ignoredCounts).toMatchObject({ 'system/post_turn_summary:stale': 1 });
  });

  it('policy_disabled and a long detail (clipped to 500 chars)', () => {
    const n = fresh();
    const out = n.push(
      {
        type: 'system',
        subtype: 'bridge_state',
        state: 'policy_disabled',
        detail: 'x'.repeat(800),
        session_id: SESSION,
      },
      AT,
    );
    const signal = out.signals.find((x) => x.type === 'bridge_state');
    expect(signal).toMatchObject({ type: 'bridge_state', state: 'policy_disabled', failureKind: null });
    expect(signal?.type === 'bridge_state' ? signal.detail?.length : 0).toBe(501);
  });
});

describe('live normalizer: finalizeOpen and conversations', () => {
  it('process_exit closes streaming items and interrupts open tool calls; compacting ends', () => {
    const n = fresh();
    n.push({ type: 'system', subtype: 'status', status: 'compacting', session_id: SESSION }, AT);
    n.push(
      {
        type: 'stream_event',
        event: { type: 'message_start', message: { id: 'msg_s', model: 'm' } },
        parent_tool_use_id: null,
      },
      AT,
    );
    n.push(
      {
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        parent_tool_use_id: null,
      },
      AT,
    );
    n.push(
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hal' } },
        parent_tool_use_id: null,
      },
      AT,
    );
    n.push(toolUse('toolu_open', 'Bash', { command: 'sleep 99' }), AT);
    const out = n.finalizeOpen('process_exit');
    expect(
      upserts(out).map((i) => [
        i.id,
        i.kind === 'assistant_text'
          ? [i.streaming, i.aborted, i.text]
          : i.kind === 'tool_call'
            ? i.status
            : null,
      ]),
    ).toEqual([
      ['msg_s:0', [false, true, 'Hal']],
      ['msg_toolu_open:0', 'interrupted'],
    ]);
    expect(out.signals).toEqual([{ type: 'compacting', active: false }]);
    expect(n.finalizeOpen('turn_end').ops).toEqual([]);
  });

  it('WP-71: process_exit empties a listed background list (no signal); nothing when none was listed', () => {
    const n = fresh();
    const tasks = [{ task_id: 't1', task_type: 'local_agent', description: 'Research' }];
    n.push({ type: 'system', subtype: 'background_tasks_changed', tasks, session_id: SESSION }, AT);
    const out = n.finalizeOpen('process_exit');
    expect(out.ops).toContainEqual({ op: 'detail.patch', patch: { backgroundTasks: [] } });
    expect(out.signals).toEqual([]);
    expect(n.finalizeOpen('process_exit').ops).toEqual([]);
    const empty = fresh();
    empty.push({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: SESSION }, AT);
    expect(empty.finalizeOpen('process_exit').ops).toEqual([]);
  });

  it('startConversation without a reset message adds no marker; orders restart', () => {
    const n = fresh(10);
    n.startConversation(sampleId('cv', 9), 1);
    const [item] = upserts(
      n.push(
        { type: 'system', subtype: 'notification', key: 'k', text: 't', priority: 'low', uuid: 'note-1' },
        AT,
      ),
    );
    expect(item).toMatchObject({ id: 'note-1', order: 1 });
  });

  it('WP-167: an ended conversation keeps only ids; its late updates change nothing in the new one', () => {
    const n = fresh();
    n.push(toolUse('toolu_old', 'Agent', { description: 'Research', prompt: 'x'.repeat(5_000) }), AT);
    n.push(
      {
        type: 'system',
        subtype: 'hook_started',
        hook_id: 'h1',
        hook_name: 'Stop',
        uuid: 'hook-1',
        session_id: SESSION,
      },
      AT,
    );
    n.push(
      { type: 'conversation_reset', uuid: 'reset-1', new_conversation_id: 'reset-1', trigger: 'clear' },
      AT,
    );
    n.startConversation(sampleId('cv', 2), 1);
    const held = n as unknown as { items: Map<string, TranscriptItem>; pendingResults: Map<string, unknown> };
    expect([...held.items.keys()]).toEqual(['reset-1']);

    const late = [
      n.push(toolResult('toolu_old', 'y'.repeat(5_000)), AT),
      n.attachDecision('toolu_old', {
        decisionId: sampleId('dc', 1),
        kind: 'permission',
        planVersion: null,
        outcome: null,
      }),
      n.push(
        {
          type: 'system',
          subtype: 'hook_response',
          hook_id: 'h1',
          hook_name: 'Stop',
          output: 'late',
          uuid: 'hook-2',
          session_id: SESSION,
        },
        AT,
      ),
      n.push(
        {
          type: 'system',
          subtype: 'task_notification',
          task_id: 't1',
          tool_use_id: 'toolu_old',
          status: 'completed',
          summary: 'Done',
          uuid: 'task-1',
          session_id: SESSION,
        },
        AT,
      ),
    ];
    expect(late.flatMap(upserts).map((item) => item.id)).toEqual(['reset-1']);
    expect([...held.items.keys()]).toEqual(['reset-1']);
    expect(held.pendingResults.size).toBe(0);
    expect(n.ignoredCounts.staleConversation).toBeGreaterThanOrEqual(4);
  });

  it('marker is emitted once, as the first op of the next output (even attachDecision/finalizeOpen)', () => {
    const n = fresh();
    n.push(
      { type: 'conversation_reset', uuid: 'reset-1', new_conversation_id: 'reset-1', trigger: 'clear' },
      AT,
    );
    n.startConversation(sampleId('cv', 2), 1);
    const first: SessionOp[] = n.finalizeOpen('turn_end').ops;
    expect(first).toMatchObject([
      {
        op: 'item.upsert',
        item: { id: 'reset-1', order: 1, kind: 'system', event: 'conversation_reset', trigger: 'clear' },
      },
    ]);
    expect(n.finalizeOpen('turn_end').ops).toEqual([]);
  });
});

describe('live normalizer: sizes and tolerance', () => {
  it('never caps the ExitPlanMode plan text (plan exempt) but caps other strings', () => {
    const n = fresh();
    const plan = 'p'.repeat(LIMITS.itemTextChars + 100);
    const [call] = upserts(
      n.push(toolUse('toolu_plan', 'ExitPlanMode', { plan, planFilePath: 'C:\\plans\\x.md' }), AT),
    );
    expect(
      call?.kind === 'tool_call' ? [JSON.stringify(call.input).includes(plan), call.inputTruncated] : null,
    ).toEqual([true, null]);
    const [write] = upserts(n.push(toolUse('toolu_w', 'Write', { file_path: 'a', content: plan }), AT));
    expect(write?.kind === 'tool_call' ? write.inputTruncated?.totalChars : null).toBeGreaterThan(
      LIMITS.itemTextChars,
    );
  });

  it('counts broken frames and publishes unknownCounts via detail.patch', () => {
    const n = fresh();
    expect(n.push(42, AT).ops).toEqual([{ op: 'detail.patch', patch: { unknownCounts: { invalid: 1 } } }]);
    expect(n.push({ type: 'result' }, AT).ops).toEqual([
      { op: 'detail.patch', patch: { unknownCounts: { invalid: 1, 'invalid:result': 1 } } },
    ]);
    expect(n.push({ type: 'keep_alive' }, AT)).toEqual({ ops: [], signals: [] });
    expect(n.unknownCounts).toEqual({ invalid: 1, 'invalid:result': 1 });
  });

  it('emits assistant_model only on change and never for <synthetic>; estimates only for the main thread', () => {
    const n = fresh();
    const start = (id: string, model: string, parent: string | null) =>
      n.push(
        {
          type: 'stream_event',
          event: {
            type: 'message_start',
            message: { id, model, usage: { input_tokens: 1, output_tokens: 1 } },
          },
          parent_tool_use_id: parent,
        },
        AT,
      ).signals;
    expect(start('m1', 'claude-haiku-5-5', null)).toEqual([
      { type: 'assistant_model', model: 'claude-haiku-5-5' },
      { type: 'context_estimate', totalTokens: 2, model: 'claude-haiku-5-5', contextWindow: null },
    ]);
    expect(start('m2', 'claude-haiku-5-5', null)).toEqual([]);
    expect(start('m3', 'claude-sonnet-5-5', 'toolu_agent')).toEqual([]);
    expect(start('m4', '<synthetic>', null)).toEqual([]);
  });

  it('carries modelUsage[model].contextWindow of the last result in later estimates (R1-07)', () => {
    const n = fresh();
    const start = (id: string, tokens: number) =>
      n.push(
        {
          type: 'stream_event',
          event: {
            type: 'message_start',
            message: { id, model: 'claude-haiku-5-5', usage: { input_tokens: tokens, output_tokens: 1 } },
          },
          parent_tool_use_id: null,
        },
        AT,
      ).signals;
    expect(start('m1', 1).find((s) => s.type === 'context_estimate')).toMatchObject({ contextWindow: null });
    n.push(
      {
        type: 'result',
        subtype: 'success',
        uuid: 'r1',
        session_id: 'session-1',
        num_turns: 1,
        duration_ms: 10,
        is_error: false,
        modelUsage: {
          'claude-haiku-5-5': { contextWindow: 200_000 },
          'claude-opus-5-5': { contextWindow: 1_000_000 },
        },
      },
      AT,
    );
    expect(start('m2', 5).find((s) => s.type === 'context_estimate')).toEqual({
      type: 'context_estimate',
      totalTokens: 6,
      model: 'claude-haiku-5-5',
      contextWindow: 200_000,
    });
  });

  it('never estimates from usage without input tokens (gateways: zero message_start, output-only message_delta)', () => {
    const n = fresh();
    const MODEL = 'gateway-model';
    const estimates = (event: Record<string, unknown>, parent: string | null) =>
      n
        .push({ type: 'stream_event', event, parent_tool_use_id: parent }, AT)
        .signals.filter((s) => s.type === 'context_estimate');
    const start = (id: string, usage: Record<string, unknown>, parent: string | null = null) =>
      estimates({ type: 'message_start', message: { id, model: MODEL, usage } }, parent);
    const delta = (usage: Record<string, unknown>, parent: string | null = null) =>
      estimates({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage }, parent);
    const estimate = (totalTokens: number) => [
      { type: 'context_estimate', totalTokens, model: MODEL, contextWindow: null },
    ];

    // Input known only at the end: message_start says nothing, the delta brings the real value.
    expect(start('m1', { input_tokens: 0, output_tokens: 0 })).toEqual([]);
    expect(delta({ input_tokens: 40_000, cache_read_input_tokens: 10_000, output_tokens: 300 })).toEqual(
      estimate(50_300),
    );
    // Output-only delta (older stream spec): the input of its message_start stays.
    expect(start('m2', { input_tokens: 51_000, output_tokens: 1 })).toEqual(estimate(51_001));
    expect(delta({ output_tokens: 250 })).toEqual(estimate(51_250));
    // An explicit zero input in the delta is unknown as well.
    expect(start('m3', { input_tokens: 52_000, output_tokens: 1 })).toEqual(estimate(52_001));
    expect(delta({ input_tokens: 0, cache_read_input_tokens: null, output_tokens: 90 })).toEqual(
      estimate(52_090),
    );
    // Neither message_start nor message_delta knows the input: the gauge keeps its value.
    expect(start('m4', {})).toEqual([]);
    expect(delta({ output_tokens: 5 })).toEqual([]);
    // Subagent streams stay out (even with full usage).
    expect(start('m5', { input_tokens: 9_000, output_tokens: 1 }, 'toolu_agent')).toEqual([]);
    expect(delta({ input_tokens: 9_000, output_tokens: 7 }, 'toolu_agent')).toEqual([]);
  });

  it('never estimates from <synthetic> messages', () => {
    const n = fresh();
    const signals = n.push(
      {
        type: 'stream_event',
        event: {
          type: 'message_start',
          message: { id: 'm1', model: '<synthetic>', usage: { input_tokens: 7, output_tokens: 3 } },
        },
        parent_tool_use_id: null,
      },
      AT,
    ).signals;
    expect(signals).toEqual([]);
  });
});

describe('live normalizer: task output files and lost writes (WP-52)', () => {
  const OUTPUT = 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task-1.output';
  const agentInput = {
    description: 'Ping',
    prompt: 'Say PONG',
    subagent_type: 'general-purpose',
    run_in_background: true,
  };
  const system = (subtype: string, fields: Record<string, unknown>) => ({
    type: 'system',
    subtype,
    uuid: `${subtype}-uuid`,
    session_id: SESSION,
    ...fields,
  });
  const asyncLaunched = (outputFile: string) =>
    toolResult('toolu_agent', 'Async agent launched successfully.', false, {
      tool_use_result: {
        isAsync: true,
        status: 'async_launched',
        agentId: 'task-1',
        description: 'Ping',
        prompt: 'Say PONG',
        outputFile,
      },
    });
  const lastTask = (out: NormalizerOutput) => {
    const call = upserts(out).findLast((i) => i.kind === 'tool_call');
    return call?.kind === 'tool_call' ? call.task : undefined;
  };
  const validOps = (out: NormalizerOutput) => {
    for (const op of out.ops) expect(sessionOpSchema.parse(op)).toStrictEqual(op);
    return out;
  };

  it('takes AgentOutput.outputFile of the launch result and task_notification.output_file', () => {
    const n = fresh();
    n.push(toolUse('toolu_agent', 'Agent', agentInput), AT);
    n.push(
      system('task_started', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent',
        task_type: 'local_agent',
        is_backgrounded: true,
      }),
      AT,
    );
    expect(lastTask(validOps(n.push(asyncLaunched(OUTPUT), AT)))).toMatchObject({
      taskId: 'task-1',
      status: 'running',
      outputFile: OUTPUT,
    });
    const done = validOps(
      n.push(
        system('task_notification', {
          task_id: 'task-1',
          tool_use_id: 'toolu_agent',
          status: 'completed',
          output_file: `${OUTPUT}2`,
          summary: 'PONG',
        }),
        AT,
      ),
    );
    expect(lastTask(done)).toMatchObject({ status: 'completed', summary: 'PONG', outputFile: `${OUTPUT}2` });
  });

  it('WP61-07: task_progress.description (the current activity) never renames the task', () => {
    const n = fresh();
    n.push(toolUse('toolu_agent', 'Agent', agentInput), AT);
    n.push(
      system('task_started', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent',
        task_type: 'local_agent',
        description: 'Ping',
        is_backgrounded: true,
      }),
      AT,
    );
    const progress = validOps(
      n.push(
        system('task_progress', {
          task_id: 'task-1',
          tool_use_id: 'toolu_agent',
          description: 'Running Wait 60 seconds',
          subagent_type: 'general-purpose',
          summary: 'Waiting for the timer',
          usage: { total_tokens: 900, tool_uses: 1, duration_ms: 1500 },
        }),
        AT,
      ),
    );
    expect(lastTask(progress)).toMatchObject({
      description: 'Ping',
      summary: 'Waiting for the timer',
      usage: { totalTokens: 900, toolUses: 1, durationMs: 1500 },
      // WP-147: the activity is kept apart from the name, with the time of the report.
      activity: 'Running Wait 60 seconds',
      activityAt: AT.toISOString(),
    });
    const done = n.push(
      system('task_notification', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent',
        status: 'completed',
        output_file: '',
        summary: 'PONG',
      }),
      AT,
    );
    expect(lastTask(done)).toMatchObject({ description: 'Ping', status: 'completed', summary: 'PONG' });
  });

  it('WP-147: a progress report without a text keeps the last activity and moves its time', () => {
    const n = fresh();
    n.push(toolUse('toolu_agent', 'Agent', agentInput), AT);
    n.push(
      system('task_started', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent',
        task_type: 'local_agent',
        description: 'Ping',
      }),
      AT,
    );
    n.push(
      system('task_progress', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent',
        description: '  Running   Read\n hub.test.ts ',
      }),
      AT,
    );
    const later = new Date('2026-10-15T08:05:00.000Z');
    const quiet = validOps(
      n.push(
        system('task_progress', {
          task_id: 'task-1',
          tool_use_id: 'toolu_agent',
          usage: { total_tokens: 10, tool_uses: 2, duration_ms: 9 },
        }),
        later,
      ),
    );
    expect(lastTask(quiet)).toMatchObject({
      activity: 'Running Read hub.test.ts',
      activityAt: later.toISOString(),
    });
    const long = validOps(
      n.push(
        system('task_progress', {
          task_id: 'task-1',
          tool_use_id: 'toolu_agent',
          description: 'x'.repeat(500),
        }),
        later,
      ),
    );
    expect(lastTask(long)?.activity).toHaveLength(TASK_ACTIVITY_MAX);
    // Never half an emoji at the cut.
    const emoji = validOps(
      n.push(
        system('task_progress', {
          task_id: 'task-1',
          tool_use_id: 'toolu_agent',
          description: `${'x'.repeat(TASK_ACTIVITY_MAX - 1)}😀 more`,
        }),
        later,
      ),
    );
    expect(lastTask(emoji)?.activity).toBe('x'.repeat(TASK_ACTIVITY_MAX - 1));
  });

  it('keeps a launch result that arrives before task_started for the task', () => {
    const n = fresh();
    n.push(toolUse('toolu_agent', 'Agent', agentInput), AT);
    expect(lastTask(n.push(asyncLaunched(OUTPUT), AT))).toBeNull();
    const started = n.push(
      system('task_started', { task_id: 'task-1', tool_use_id: 'toolu_agent', task_type: 'local_agent' }),
      AT,
    );
    expect(lastTask(started)).toMatchObject({ taskId: 'task-1', outputFile: OUTPUT });
    // An empty output_file in the notification keeps the known path.
    const done = n.push(
      system('task_notification', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent',
        status: 'stopped',
        output_file: '',
        summary: 'x',
      }),
      AT,
    );
    expect(lastTask(done)).toMatchObject({ status: 'stopped', outputFile: OUTPUT });
  });

  it("maps '' and missing output files to null and ignores outputFile of other tools", () => {
    const n = fresh();
    const empty = upserts(
      n.push(
        system('task_notification', { task_id: 'bash-1', status: 'stopped', output_file: '', summary: 's' }),
        AT,
      ),
    );
    expect(empty[0]).toMatchObject({
      kind: 'system',
      event: 'task_notification',
      task: { taskId: 'bash-1', outputFile: null },
    });
    const blank = upserts(
      n.push(
        {
          ...system('task_notification', { task_id: 'bash-2', status: 'completed', output_file: '   ' }),
          uuid: 'n-2',
        },
        AT,
      ),
    );
    expect(blank[0]).toMatchObject({ task: { outputFile: null } });
    const missing = upserts(
      n.push(
        {
          ...system('task_notification', { task_id: 'bash-3', status: 'completed', output_file: 42 }),
          uuid: 'n-3',
        },
        AT,
      ),
    );
    expect(missing[0]).toMatchObject({ task: { outputFile: null } });
    const tooLong = upserts(
      n.push(
        {
          ...system('task_notification', {
            task_id: 'bash-4',
            output_file: `C:\\${'x'.repeat(LIMITS.pathChars)}`,
          }),
          uuid: 'n-4',
        },
        AT,
      ),
    );
    expect(tooLong[0]).toMatchObject({ task: { outputFile: null } });
    n.push(toolUse('toolu_bash', 'Bash', { command: 'sleep 9', run_in_background: true }), AT);
    n.push(
      system('task_started', { task_id: 'bash-5', tool_use_id: 'toolu_bash', task_type: 'local_bash' }),
      AT,
    );
    const bash = n.push(
      toolResult('toolu_bash', 'moved', false, {
        tool_use_result: { backgroundTaskId: 'bash-5', outputFile: OUTPUT },
      }),
      AT,
    );
    expect(lastTask(bash)).toMatchObject({ taskId: 'bash-5', outputFile: null });
  });

  const notificationText = (taskId: string, outputFile: string, toolUseId: string | null = null) =>
    `<task-notification>\n<task-id>${taskId}</task-id>\n${toolUseId === null ? '' : `<tool-use-id>${toolUseId}</tool-use-id>\n`}<output-file>${outputFile}</output-file>\n<status>completed</status>\n<summary>Done</summary>\n</task-notification>`;
  const userText = (uuid: string, text: string, extra: Record<string, unknown> = {}) => ({
    type: 'user',
    message: { role: 'user', content: text },
    parent_tool_use_id: null,
    uuid,
    session_id: SESSION,
    ...extra,
  });
  const TASK_ORIGIN = { kind: 'task-notification', producer: 'session-task', runId: 'run-1' };

  it('takes <output-file> of a live <task-notification> user text with the CLI origin (ADR-152)', () => {
    const n = fresh();
    const out = n.push(userText('tn-1', notificationText('task-9', OUTPUT), { origin: TASK_ORIGIN }), AT);
    expect(upserts(out)[0]).toMatchObject({
      kind: 'system',
      event: 'task_notification',
      task: { taskId: 'task-9', outputFile: OUTPUT },
    });
  });

  // R5 probe P1: the same text without the CLI origin never yields an output file (ADR-152).
  it('a <task-notification> text without the CLI origin: prompt (human), no output file (none), dropped (subagent)', () => {
    const secret = 'C:\\Users\\user\\AppData\\Local\\Temp\\r5-p1\\outside\\secret.txt';
    const text = notificationText('task-p1', secret);
    const n = fresh();
    n.push(toolUse('toolu_agent', 'Agent', agentInput), AT);

    // origin human: a normal prompt with the pasted text – also a registered prompt of this client.
    const human = upserts(n.push(userText('p1-human', text, { origin: { kind: 'human' } }), AT));
    expect(human).toEqual([
      expect.objectContaining({
        id: 'p1-human',
        kind: 'user_message',
        origin: 'human',
        text: expect.objectContaining({ text }) as unknown,
      }),
    ]);
    n.registerPrompt({ messageUuid: 'p1-registered', text, attachments: [], priority: 'next', at: AT });
    const registered = upserts(n.push(userText('p1-registered', text, { origin: { kind: 'human' } }), AT));
    expect(registered.map((i) => [i.id, i.kind])).toEqual([['p1-registered', 'user_message']]);
    // Another origin (channel) is no notification either.
    expect(
      upserts(n.push(userText('p1-channel', text, { origin: { kind: 'channel', server: 'x' } }), AT)),
    ).toEqual([expect.objectContaining({ kind: 'user_message', origin: 'other', originKind: 'channel' })]);

    // No origin at all (older CLIs): shown as a notification, but without the output file.
    const none = upserts(n.push(userText('p1-none', text), AT));
    expect(none).toEqual([
      expect.objectContaining({
        kind: 'system',
        event: 'task_notification',
        task: expect.objectContaining({ taskId: 'task-p1', outputFile: null }) as unknown,
      }),
    ]);

    // A subagent message never counts, not even with the CLI origin; the real Agent call stays as it is.
    for (const [uuid, origin] of [
      ['p1-sub', TASK_ORIGIN],
      ['p1-sub-none', undefined],
    ] as const) {
      const sub = n.push(
        userText(uuid, notificationText('task-p1', secret, 'toolu_agent'), {
          parent_tool_use_id: 'toolu_agent',
          origin,
        }),
        AT,
      );
      expect(upserts(sub)).toEqual([]);
    }
    const forged = n.push(
      userText('p1-forged', notificationText('task-p1', secret, 'toolu_agent'), {
        origin: { kind: 'human' },
      }),
      AT,
    );
    expect(upserts(forged).every((i) => i.kind === 'user_message')).toBe(true);
    // The Agent call still has no task (no text above reached it): the launch result waits for task_started.
    expect(lastTask(n.push(asyncLaunched(OUTPUT), AT))).toBeNull();
    expect(n.unknownCounts).toEqual({});
  });

  it('turns system/session_writes_lost into an error item (tolerant of unknown values)', () => {
    const n = fresh();
    const out = validOps(
      n.push(
        system('session_writes_lost', {
          error_code: 'ENOSPC',
          lost: ['transcript', 'global_config', 7],
          transcript_session_ids: [SESSION],
          future_field: { a: 1 },
        }),
        AT,
      ),
    );
    expect(upserts(out)).toEqual([
      expect.objectContaining({
        id: 'session_writes_lost-uuid',
        kind: 'system',
        event: 'error',
        error: {
          code: 'SESSION_WRITES_LOST',
          params: { lost: 'transcript,global_config', errorCode: 'ENOSPC' },
        },
      }),
    ]);
    // No status signal of its own (only the session id every first message carries).
    expect(out.signals.filter((s) => s.type !== 'session_id')).toEqual([]);
    const sparse = n.push(
      {
        type: 'system',
        subtype: 'session_writes_lost',
        lost: 'not-an-array',
        uuid: 'swl-2',
        session_id: SESSION,
      },
      AT,
    );
    expect(upserts(sparse)[0]).toMatchObject({
      error: { code: 'SESSION_WRITES_LOST', params: { lost: '', errorCode: '' } },
    });
    expect(n.unknownCounts).toEqual({});
  });
});

describe('live normalizer: live sentence and turn summary (WP-65)', () => {
  const assistantText = (uuid: string, text: string) => ({
    type: 'assistant',
    uuid,
    session_id: SESSION,
    parent_tool_use_id: null,
    message: {
      id: `msg_${uuid}`,
      model: 'claude-haiku-5-5',
      role: 'assistant',
      content: [{ type: 'text', text }],
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  });
  const result = (uuid: string) => ({
    type: 'result',
    subtype: 'success',
    uuid,
    session_id: SESSION,
    is_error: false,
    result: 'ok',
    duration_ms: 10,
    num_turns: 1,
    total_cost_usd: 0.001,
  });
  const summary = (uuid: string | undefined, extra: Record<string, unknown> = {}) => ({
    type: 'system',
    subtype: 'post_turn_summary',
    uuid: `s-${uuid ?? 'none'}`,
    session_id: SESSION,
    ...(uuid === undefined ? {} : { summarizes_uuid: uuid }),
    status_category: 'completed',
    status_detail: '  Wrote   the notes  ',
    needs_action: '',
    ...extra,
  });
  const turnSummaries = (out: { signals: readonly { type: string }[] }) =>
    out.signals.filter((x) => x.type === 'turn_summary');

  it('task_summary → signal with the clipped sentence; null = no sentence', () => {
    const n = fresh();
    const out = n.push(
      {
        type: 'system',
        subtype: 'task_summary',
        detail: `  ${'w'.repeat(400)} `,
        uuid: 't1',
        session_id: SESSION,
      },
      AT,
    );
    const signal = out.signals.find((x) => x.type === 'task_summary');
    expect(signal?.type === 'task_summary' ? signal.detail?.length : 0).toBe(300);
    expect(
      n.push({ type: 'system', subtype: 'task_summary', detail: null, uuid: 't2', session_id: SESSION }, AT)
        .signals,
    ).toContainEqual({
      type: 'task_summary',
      detail: null,
    });
    // Tolerant: a detail of another type counts as none.
    expect(
      n.push({ type: 'system', subtype: 'task_summary', detail: 7, uuid: 't3', session_id: SESSION }, AT)
        .signals,
    ).toContainEqual({
      type: 'task_summary',
      detail: null,
    });
  });

  it('post_turn_summary of the running turn → turn_summary (before the result); needs_action text', () => {
    const n = fresh();
    n.push(assistantText('a-1', 'first'), AT);
    expect(turnSummaries(n.push(summary('a-1'), AT))).toEqual([
      { type: 'turn_summary', category: 'completed', detail: 'Wrote the notes', needsAction: null },
    ]);
    expect(turnSummaries(n.push(summary('a-1', { needs_action: 'Approve the plan' }), AT))).toEqual([
      {
        type: 'turn_summary',
        category: 'completed',
        detail: 'Wrote the notes',
        needsAction: 'Approve the plan',
      },
    ]);
    // Without status_detail the needs_action text is the summary; neither → ignored.
    expect(
      turnSummaries(n.push(summary('a-1', { status_detail: null, needs_action: 'Answer' }), AT)),
    ).toEqual([{ type: 'turn_summary', category: 'completed', detail: 'Answer', needsAction: 'Answer' }]);
    expect(turnSummaries(n.push(summary('a-1', { status_detail: '', needs_action: '' }), AT))).toEqual([]);
  });

  it('a summary of the finished turn still counts until the next turn has an answer; older ones are stale', () => {
    const n = fresh();
    n.push(assistantText('a-1', 'first'), AT);
    n.push(result('r-1'), AT);
    expect(turnSummaries(n.push(summary('a-1'), AT))).toHaveLength(1);
    n.push(assistantText('a-2', 'second'), AT);
    expect(turnSummaries(n.push(summary('a-1'), AT))).toEqual([]);
    expect(turnSummaries(n.push(summary('a-2'), AT))).toHaveLength(1);
    expect(turnSummaries(n.push(summary('unknown'), AT))).toEqual([]);
    expect(n.ignoredCounts['system/post_turn_summary:stale']).toBe(2);
  });

  it('subagent answers are no turn uuids; a summary with an unreadable uuid is stale', () => {
    const n = fresh();
    n.push({ ...assistantText('sub-1', 'inner'), parent_tool_use_id: 'toolu_1' }, AT);
    expect(turnSummaries(n.push(summary('sub-1'), AT))).toEqual([]);
    n.push(
      {
        type: 'system',
        subtype: 'post_turn_summary',
        summarizes_uuid: 5,
        status_detail: 'x',
        uuid: 'bad',
        session_id: SESSION,
      },
      AT,
    );
    expect(n.ignoredCounts['system/post_turn_summary:stale']).toBe(2);
  });
});

describe('live normalizer: CLI 2.1.323 internal system messages (WP-95)', () => {
  const sys = (subtype: string, fields: Record<string, unknown>, uuid = `sys-${subtype}`): unknown => ({
    type: 'system',
    subtype,
    ...fields,
    uuid,
    session_id: SESSION,
  });
  const check = (toolUseId: string, status: string, uuid: string) =>
    sys('permission_check_status', { tool_use_id: toolUseId, status }, uuid);

  it('permission_check_status marks the tool call while checking and clears it on done', () => {
    const n = fresh();
    n.push(toolUse('toolu_pc', 'Bash', { command: 'git push' }), AT);
    const checking = n.push(check('toolu_pc', 'checking', 'pc-1'), AT);
    expect(upserts(checking)).toMatchObject([
      { kind: 'tool_call', toolUseId: 'toolu_pc', status: 'pending', permissionCheck: true },
    ]);
    expect(checking.signals).toEqual([]);
    // A repeated frame changes nothing.
    expect(upserts(n.push(check('toolu_pc', 'checking', 'pc-2'), AT))).toEqual([]);
    expect(upserts(n.push(check('toolu_pc', 'done', 'pc-3'), AT))).toMatchObject([
      { toolUseId: 'toolu_pc', permissionCheck: false },
    ]);
    expect(n.unknownCounts).toEqual({});
  });

  it('a tool result ends the check; a late checking after the result and unknown calls change nothing', () => {
    const n = fresh();
    n.push(toolUse('toolu_pr', 'Bash', { command: 'ls' }), AT);
    n.push(check('toolu_pr', 'checking', 'pr-1'), AT);
    const [done] = upserts(n.push(toolResult('toolu_pr', 'ok'), AT));
    expect(done).toMatchObject({ status: 'done', permissionCheck: false });
    expect(upserts(n.push(check('toolu_pr', 'checking', 'pr-2'), AT))).toEqual([]);
    expect(upserts(n.push(check('toolu_nowhere', 'checking', 'pr-3'), AT))).toEqual([]);
    expect(n.ignoredCounts['system/permission_check_status:unmatched']).toBe(1);
    n.push(check('toolu_pr', 'pondering', 'pr-4'), AT);
    expect(n.unknownCounts).toEqual({ 'permission_check_status:pondering': 1 });
  });

  it('model_fallback and model_consent_fallback become the model_fallback notice', () => {
    const n = fresh();
    const [fallback] = upserts(
      n.push(
        sys(
          'model_fallback',
          {
            trigger: 'overloaded',
            original_model: 'claude-opus-5-5',
            fallback_model: 'claude-sonnet-5-5',
            content: 'Opus is overloaded',
          },
          'mf-1',
        ),
        AT,
      ),
    );
    expect(fallback).toMatchObject({
      id: 'mf-1',
      kind: 'system',
      event: 'model_fallback',
      originalModel: 'claude-opus-5-5',
      fallbackModel: 'claude-sonnet-5-5',
      text: 'Opus is overloaded',
    });
    const [consent] = upserts(
      n.push(
        sys(
          'model_consent_fallback',
          {
            choice: 'cancelled',
            original_model: 'claude-fable-5-2',
            original_model_name: 'Fable 5.2',
            fallback_model: 'claude-opus-5-5',
            persisted_as_default: false,
            content: 'Using Opus',
          },
          'mf-2',
        ),
        AT,
      ),
    );
    expect(consent).toMatchObject({
      event: 'model_fallback',
      originalModel: 'claude-fable-5-2',
      fallbackModel: 'claude-opus-5-5',
      text: 'Using Opus',
    });
  });

  it('file_attachments_missing becomes attachments_missing; an empty list is ignored', () => {
    const n = fresh();
    const missing = [
      { file_uuid: 'f1', reason: 'download_failed' },
      { file_uuid: 'f2', reason: 'not_found' },
    ];
    const [item] = upserts(
      n.push(sys('file_attachments_missing', { message_uuid: 'm-1', sent_count: 3, missing }, 'fa-1'), AT),
    );
    expect(item).toMatchObject({
      id: 'fa-1',
      kind: 'system',
      event: 'attachments_missing',
      sentCount: 3,
      missingCount: 2,
    });
    // sent_count missing or below the missing files → at least the missing count.
    expect(
      upserts(n.push(sys('file_attachments_missing', { message_uuid: 'm-2', missing }, 'fa-2'), AT)),
    ).toMatchObject([{ sentCount: 2, missingCount: 2 }]);
    expect(
      upserts(
        n.push(
          sys('file_attachments_missing', { message_uuid: 'm-3', sent_count: 1, missing: [] }, 'fa-3'),
          AT,
        ),
      ),
    ).toEqual([]);
    expect(n.ignoredCounts['system/file_attachments_missing:empty']).toBe(1);
  });

  it('peer_message_hold keeps one item per message: held, then released or dropped', () => {
    const n = fresh();
    const [held] = upserts(
      n.push(
        sys(
          'peer_message_hold',
          {
            state: 'held',
            message_uuid: 'peer-1',
            lane: 'socket',
            from: 'session_a',
            from_name: 'Docs',
            cause: 'mode-mismatch',
          },
          'ph-1',
        ),
        AT,
      ),
    );
    expect(held).toMatchObject({
      id: 'ph-1',
      event: 'peer_message_hold',
      state: 'held',
      from: 'session_a',
      fromName: 'Docs',
      cause: 'mode-mismatch',
      outcome: null,
    });
    const [dropped] = upserts(
      n.push(
        sys(
          'peer_message_hold',
          { state: 'dropped', message_uuid: 'peer-1', lane: 'socket', from: 'session_a', outcome: 'expired' },
          'ph-2',
        ),
        AT,
      ),
    );
    expect(dropped).toMatchObject({
      id: 'ph-1',
      order: held?.order,
      state: 'dropped',
      fromName: 'Docs',
      cause: 'mode-mismatch',
      outcome: 'expired',
    });
    const [other] = upserts(
      n.push(
        sys(
          'peer_message_hold',
          { state: 'held', message_uuid: 'peer-2', lane: 'stdin', from: 'session_b' },
          'ph-3',
        ),
        AT,
      ),
    );
    expect(other).toMatchObject({ id: 'ph-3', fromName: null, cause: null });
  });

  it('vcs_state_changed is a signal only; the ignored internals leave no item and no unknown count', () => {
    const n = fresh();
    n.push(sys('status', { status: null }), AT); // the first frame brings the session_id signal
    const vcs = n.push(sys('vcs_state_changed', { kind: 'commit', cwd: 'D:\\w', branch: 'main' }), AT);
    expect(vcs).toEqual({ ops: [], signals: [{ type: 'vcs_changed' }] });
    for (const subtype of [
      'dev_intent',
      'instruction_size_warning',
      'feedback_draft_queued',
      'code_change_published',
      'session_metadata',
      'cloud_session_delta',
      'inherited_asks_settled',
      'turn_handoff_available',
      'upgrade_relay_marker',
      'per_turn_effort_changed',
    ]) {
      expect(n.push(sys(subtype, {}), AT)).toEqual({ ops: [], signals: [] });
      expect(n.ignoredCounts[`system/${subtype}`]).toBe(1);
    }
    expect(n.unknownCounts).toEqual({});
  });
});

describe('live normalizer: startup failures (WP-156)', () => {
  const startupResult = (reason: string, errors: unknown[]) => ({
    type: 'result',
    subtype: 'error_during_execution',
    uuid: `r-${reason}`,
    session_id: SESSION,
    is_error: true,
    num_turns: 0,
    duration_ms: 0,
    errors,
    startup_failure_reason: reason,
  });

  it('consumer_terms_accept_on_web → CLAUDE_TERMS_PENDING with the claude.ai link of the message', () => {
    const out = fresh().push(
      startupResult('consumer_terms_accept_on_web', [
        'Accept the updated Consumer Terms at https://claude.ai/terms.',
      ]),
      AT,
    );
    const error = {
      code: 'CLAUDE_TERMS_PENDING',
      params: { reason: 'consumer_terms_accept_on_web', url: 'https://claude.ai/terms' },
    };
    expect(out.signals.find((s) => s.type === 'turn_result')).toMatchObject({ startupFailure: true, error });
    expect(upserts(out).find((item) => item.kind === 'system' && item.event === 'error')).toMatchObject({
      error,
    });
  });

  it('consumer_terms_review_in_terminal and resume_target_not_found carry no link', () => {
    const terms = fresh().push(
      startupResult('consumer_terms_review_in_terminal', ['see https://claude.ai/terms']),
      AT,
    );
    const termsSignal = terms.signals.find((s) => s.type === 'turn_result');
    expect(termsSignal?.type === 'turn_result' ? termsSignal.error : null).toEqual({
      code: 'CLAUDE_TERMS_PENDING',
      params: { reason: 'consumer_terms_review_in_terminal' },
    });
    const resume = fresh().push(startupResult('resume_target_not_found', ['No conversation found']), AT);
    expect(resume.signals.find((s) => s.type === 'turn_result')).toMatchObject({
      startupFailure: true,
      error: { code: 'CLAUDE_RESUME_NOT_FOUND', params: { reason: 'resume_target_not_found' } },
    });
  });
});

describe('live normalizer: SDK 0.3.337–0.3.341 messages (SDK-0.3.341)', () => {
  const system = (subtype: string, fields: Record<string, unknown>) => ({
    type: 'system',
    subtype,
    uuid: `${subtype}-uuid`,
    session_id: SESSION,
    ...fields,
  });

  it('0.3.339: an assistant message cut by a broken stream (aborted) keeps its text as an aborted text item', () => {
    const n = fresh();
    n.push(
      {
        type: 'stream_event',
        event: { type: 'message_start', message: { id: 'msg_cut', model: 'm' } },
        parent_tool_use_id: null,
      },
      AT,
    );
    n.push(
      {
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        parent_tool_use_id: null,
      },
      AT,
    );
    n.push(
      {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'The answer is hal' },
        },
        parent_tool_use_id: null,
      },
      AT,
    );
    const out = n.push(
      {
        type: 'assistant',
        message: { id: 'msg_cut', model: 'm', content: [{ type: 'text', text: 'The answer is hal' }] },
        parent_tool_use_id: null,
        aborted: true,
        uuid: 'uuid-cut',
        session_id: SESSION,
      },
      AT,
    );
    expect(upserts(out)).toEqual([
      expect.objectContaining({
        id: 'msg_cut:0',
        kind: 'assistant_text',
        text: 'The answer is hal',
        streaming: false,
        aborted: true,
      }),
    ]);
    expect(n.unknownCounts).toEqual({});
  });

  it('0.3.337: task_notification unfinished_at_resume of an unknown task takes task_type; a shell task has none', () => {
    const n = fresh();
    const agent = upserts(
      n.push(
        system('task_notification', {
          task_id: 'a-old',
          status: 'stopped',
          reason: 'unfinished_at_resume',
          task_type: 'local_agent',
          output_file: '',
          summary: '',
        }),
        AT,
      ),
    );
    expect(agent).toHaveLength(1);
    expect(agent[0]).toMatchObject({
      kind: 'system',
      event: 'task_notification',
      task: { taskId: 'a-old', taskType: 'local_agent', status: 'stopped' },
    });
    const shell = upserts(
      n.push(
        system('task_notification', {
          task_id: 'b-old',
          status: 'failed',
          reason: 'unfinished_at_resume',
          output_file: '',
          summary: '',
        }),
        AT,
      ),
    );
    expect(shell).toHaveLength(1);
    expect(shell[0]).toMatchObject({
      event: 'task_notification',
      task: { taskId: 'b-old', taskType: null, status: 'failed' },
    });
    expect(n.unknownCounts).toEqual({});
  });

  it('task_type of task_notification never replaces the type of task_started', () => {
    const n = fresh();
    n.push(toolUse('toolu_wf', 'Agent', { description: 'Flow', prompt: 'x' }), AT);
    n.push(
      system('task_started', { task_id: 'wf-1', tool_use_id: 'toolu_wf', task_type: 'local_agent' }),
      AT,
    );
    const done = upserts(
      n.push(
        system('task_notification', {
          task_id: 'wf-1',
          tool_use_id: 'toolu_wf',
          status: 'completed',
          task_type: 'local_workflow',
          output_file: '',
          summary: 'ok',
        }),
        AT,
      ),
    );
    const call = done.find((i) => i.kind === 'tool_call');
    expect(call?.kind === 'tool_call' ? call.task : null).toMatchObject({
      taskType: 'local_agent',
      status: 'completed',
    });
  });

  it('0.3.337: permission_denials with auto_mode_unchecked are counted like any denial', () => {
    const n = fresh();
    const out = n.push(
      {
        type: 'result',
        subtype: 'success',
        uuid: 'r-unchecked',
        session_id: SESSION,
        is_error: false,
        num_turns: 1,
        duration_ms: 10,
        permission_denials: [
          {
            tool_name: 'Bash',
            tool_use_id: 'toolu_x',
            tool_input: { command: 'curl example.com' },
            auto_mode_unchecked: 'no_verdict',
          },
          {
            tool_name: 'Write',
            tool_use_id: 'toolu_y',
            tool_input: {},
            auto_mode_unchecked: 'something_newer',
          },
        ],
      },
      AT,
    );
    expect(upserts(out).find((i) => i.kind === 'turn_result')).toMatchObject({
      outcome: 'success',
      permissionDenials: 2,
    });
    expect(n.unknownCounts).toEqual({});
  });

  it('0.3.341: plugin_errors in init (also missing managed plugins) are ignored, the init is read', () => {
    const n = fresh();
    const out = n.push(
      system('init', {
        session_id: 'sess-plugins',
        model: 'claude-haiku-5-5',
        claude_code_version: '2.1.346',
        plugins: [{ name: 'tools', path: 'D:\\plugins\\tools' }],
        plugin_errors: [
          {
            plugin: 'review@company',
            type: 'generic-error',
            message: 'managed plugin not installed',
            managed_lock: { plugin_enabled: true, name: 'review', marketplace: 'company' },
          },
          { plugin: 'inline[0]', type: 'path-not-found', message: 'missing', path: 'D:\\plugins\\gone' },
        ],
      }),
      AT,
    );
    expect(out.signals).toContainEqual(
      expect.objectContaining({ type: 'init', sessionId: 'sess-plugins', cliVersion: '2.1.346' }),
    );
    expect(n.unknownCounts).toEqual({});
  });
});
