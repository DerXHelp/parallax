import { describe, expect, it } from 'vitest';
import { LIMITS, type JsonValue } from '@shared/common';
import type { ToolCallItem } from '@shared/model';
import { notifySchema, type SessionOp } from '@shared/protocol';
import { SAMPLE_IDS, sampleTime } from '@shared/samples';
import { ClaudeMessageTracker, claudeMessageOf, messageBody } from './claudeMessages';

function call(o: Partial<ToolCallItem> = {}): ToolCallItem {
  return {
    id: 'item-push',
    order: 1,
    at: sampleTime(),
    parentToolUseId: null,
    kind: 'tool_call',
    messageId: 'msg_1',
    blockIndex: 0,
    model: null,
    toolUseId: 'toolu_push',
    toolName: 'PushNotification',
    input: { message: 'Build is green', status: 'proactive' },
    inputTruncated: null,
    inputPartial: null,
    status: 'done',
    result: { isError: false, content: [], structured: null, structuredTruncated: null, at: sampleTime() },
    elapsedSeconds: null,
    task: null,
    decision: null,
    permissionCheck: false,
    ...o,
  };
}

const upsert = (item: ToolCallItem): SessionOp => ({ op: 'item.upsert', item });

describe('claudeMessageOf (WP-130, ADR-274)', () => {
  it('PushNotification: its text, one line', () => {
    expect(claudeMessageOf(call())).toEqual({ toolUseId: 'toolu_push', body: 'Build is green' });
    expect(claudeMessageOf(call({ input: { message: '  two\n lines ' } }))?.body).toBe('two lines');
    expect(claudeMessageOf(call({ input: {} }))).toEqual({ toolUseId: 'toolu_push', body: null });
  });

  it("SendUserFile only when proactive: the caption's first line, else the file names", () => {
    const send = (input: JsonValue) =>
      claudeMessageOf(call({ toolName: 'SendUserFile', toolUseId: 'toolu_send', input }));
    expect(send({ files: ['out/a.png'], caption: 'The chart\nsecond line', status: 'proactive' })?.body).toBe(
      'The chart',
    );
    expect(send({ files: ['C:\\work\\out\\report.html', '/tmp/b.md', 3], status: 'proactive' })?.body).toBe(
      'report.html, b.md',
    );
    expect(send({ files: ['out/a.png'], status: 'normal' })).toBeNull();
    expect(send({ files: ['out/a.png'] })).toBeNull();
  });

  it('nothing for other tools, unfinished or failed calls, subagents', () => {
    expect(claudeMessageOf(call({ toolName: 'Bash' }))).toBeNull();
    expect(claudeMessageOf(call({ status: 'running', result: null }))).toBeNull();
    const failed = call().result;
    if (failed === null) throw new Error('result missing');
    expect(claudeMessageOf(call({ status: 'done', result: { ...failed, isError: true } }))).toBeNull();
    expect(claudeMessageOf(call({ parentToolUseId: 'toolu_agent' }))).toBeNull();
  });

  it('messageBody caps at LIMITS.notificationBodyChars with "…"', () => {
    const body = messageBody('x'.repeat(LIMITS.notificationBodyChars + 10));
    expect(body).toHaveLength(LIMITS.notificationBodyChars);
    expect(body?.endsWith('…')).toBe(true);
    expect(messageBody('   ')).toBeNull();
    // Counted in UTF-16 units like the protocol schema; a surrogate pair is never split.
    const emoji = messageBody('🎉'.repeat(LIMITS.notificationBodyChars));
    expect(emoji?.length).toBeLessThanOrEqual(LIMITS.notificationBodyChars);
    expect(emoji).toBe(`${'🎉'.repeat(Math.floor((LIMITS.notificationBodyChars - 1) / 2))}…`);
    const notify = {
      type: 'notify',
      notification: {
        id: 'n1',
        kind: 'message',
        entryId: SAMPLE_IDS.entry,
        title: 'T',
        delivery: 'system',
        at: sampleTime(),
        body: emoji,
      },
    };
    expect(notifySchema.safeParse(notify).success).toBe(true);
  });
});

describe('ClaudeMessageTracker', () => {
  it('each tool call once – a later upsert of the same call is no new message', () => {
    const tracker = new ClaudeMessageTracker();
    expect(tracker.take([upsert(call({ status: 'running', result: null }))])).toEqual([]);
    expect(tracker.take([upsert(call())])).toHaveLength(1);
    expect(tracker.take([upsert(call())])).toEqual([]);
  });

  it('forgets the oldest call beyond its limit', () => {
    const tracker = new ClaudeMessageTracker(2);
    for (const id of ['a', 'b', 'c']) tracker.take([upsert(call({ toolUseId: id }))]);
    expect(tracker.take([upsert(call({ toolUseId: 'a' }))])).toHaveLength(1);
    expect(tracker.take([upsert(call({ toolUseId: 'c' }))])).toEqual([]);
  });
});
