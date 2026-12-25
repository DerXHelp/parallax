import { describe, expect, it } from 'vitest';
import { makeError, type ErrorCode } from '@shared/errors';
import type { TranscriptItem } from '@shared/model';
import {
  sampleBlobRef,
  sampleId,
  sampleItems,
  sampleRateLimitInfo,
  sampleSystemItems,
  sampleTime,
} from '@shared/samples';
import {
  MIN_GROUP_SIZE,
  buildRows,
  classifyItem,
  groupKey,
  isBlockingHook,
  isCheckingPermission,
  isHookShown,
  itemCodesById,
  resolveHookCode,
  summarizeGroup,
  type ItemCode,
  type TranscriptRowModel,
} from './grouping';

const user = (id: string) => sampleItems.userMessage({ id });
const text = (id: string) => sampleItems.assistantText({ id });
const thinking = (id: string, streaming = false) => sampleItems.thinking({ id, streaming });
const bash = (id: string, p: Partial<Extract<TranscriptItem, { kind: 'tool_call' }>> = {}) =>
  sampleItems.toolCall({ id, toolUseId: `tu-${id}`, ...p });
const shot = (id: string) =>
  sampleItems.toolCall({
    id,
    toolUseId: `tu-${id}`,
    toolName: 'Read',
    input: { file_path: `C:\\shots\\${id}.png` },
    result: {
      isError: false,
      content: [{ type: 'image', image: sampleBlobRef({ blobId: `b${id}` }) }],
      structured: null,
      structuredTruncated: null,
      at: sampleTime(10),
    },
  });

function rowsOf(items: readonly TranscriptItem[], mode: 'compact' | 'all', open: readonly string[] = []) {
  const ids = items.map((item) => item.id);
  const codes = items.map(classifyItem);
  return buildRows(ids, codes, mode, (key) => open.includes(key));
}

/** Short form of the rows: `item:x`, `>item:x` (nested), `item:x-` (pictures hidden), `group:a,b[+img]`. */
function shape(rows: readonly TranscriptRowModel[]): string[] {
  return rows.map((row) => {
    switch (row.kind) {
      case 'item':
        return `${row.nested ? '>' : ''}item:${row.id}${row.hideImages ? '-' : ''}`;
      case 'group':
        return `group:${row.ids.join(',')}${row.imageIds.length > 0 ? `[${row.imageIds.join(',')}]` : ''}${row.open ? ' open' : ''}`;
      case 'gallery':
        return `gallery:${row.ids.join(',')}`;
    }
  });
}

describe('classifyItem (WP-63 §1.5 roles)', () => {
  it('messages, texts, footer, decisions, cards, errors and boundaries are visible', () => {
    const visible: TranscriptItem[] = [
      user('u'),
      text('t'),
      sampleItems.turnResult(),
      bash('d', {
        decision: { decisionId: sampleId('dc', 1), kind: 'permission', planVersion: null, outcome: null },
      }),
      bash('q', { toolName: 'AskUserQuestion' }),
      bash('p', { toolName: 'ExitPlanMode' }),
      bash('a', { toolName: 'Agent' }),
      sampleSystemItems.error(),
      sampleSystemItems.compact_boundary(),
      sampleSystemItems.api_retry(),
      sampleSystemItems.model_fallback(),
      sampleSystemItems.permission_denied(),
      sampleSystemItems.interrupted(),
      sampleSystemItems.conversation_reset(),
      sampleSystemItems.informational({ level: 'warning' }),
      sampleSystemItems.rate_limit({ info: sampleRateLimitInfo({ status: 'rejected' }) }),
    ];
    expect(visible.map(classifyItem)).toEqual(visible.map(() => 'v'));
  });

  it('thinking, plain tool calls and quiet system items are steps; pictures are marked', () => {
    const steps: TranscriptItem[] = [
      thinking('k'),
      bash('b'),
      sampleSystemItems.memory_recall(),
      sampleSystemItems.informational({ level: 'info' }),
    ];
    expect(steps.map(classifyItem)).toEqual(steps.map(() => 's'));
    expect(classifyItem(shot('s'))).toBe('i');
  });

  it('§1.2: rate_limit allowed / allowed_warning is hidden (older logs)', () => {
    for (const status of ['allowed', 'allowed_warning'] as const) {
      expect(classifyItem(sampleSystemItems.rate_limit({ info: sampleRateLimitInfo({ status }) }))).toBe('h');
    }
  });
});

describe('buildRows – compact', () => {
  it('a run of steps between two visible entries becomes one group row (collapsed)', () => {
    const rows = rowsOf(
      [
        user('u'),
        thinking('k1'),
        bash('b1'),
        thinking('k2'),
        bash('b2'),
        text('t'),
        sampleItems.turnResult({ id: 'r' }),
      ],
      'compact',
    );
    expect(shape(rows)).toEqual(['item:u', 'group:k1,b1,k2,b2', 'item:t', 'item:r']);
    expect(rows[1]).toMatchObject({ key: groupKey('k1') });
  });

  it('an open group is followed by its steps as nested rows', () => {
    const rows = rowsOf([user('u'), thinking('k1'), bash('b1'), text('t')], 'compact', [groupKey('k1')]);
    expect(shape(rows)).toEqual(['item:u', 'group:k1,b1 open', '>item:k1', '>item:b1', 'item:t']);
  });

  it(`a single step stays a plain row (groups from ${String(MIN_GROUP_SIZE)} steps)`, () => {
    expect(shape(rowsOf([user('u'), bash('b1'), text('t'), shot('s1'), text('t2')], 'compact'))).toEqual([
      'item:u',
      'item:b1',
      'item:t',
      'item:s1',
      'item:t2',
    ]);
  });

  it('pictures of a group: listed for its gallery, hidden in the nested rows', () => {
    const items = [user('u'), shot('s1'), thinking('k'), shot('s2'), bash('b')];
    expect(shape(rowsOf(items, 'compact'))).toEqual(['item:u', 'group:s1,k,s2,b[s1,s2]']);
    expect(shape(rowsOf(items, 'compact', [groupKey('s1')]))).toEqual([
      'item:u',
      'group:s1,k,s2,b[s1,s2] open',
      '>item:s1-',
      '>item:k-',
      '>item:s2-',
      '>item:b-',
    ]);
  });

  it('hidden rate-limit warnings neither show nor split a group', () => {
    const warning = sampleSystemItems.rate_limit({
      id: 'w',
      info: sampleRateLimitInfo({ status: 'allowed_warning' }),
    });
    expect(shape(rowsOf([bash('b1'), warning, bash('b2')], 'compact'))).toEqual(['group:b1,b2']);
  });

  it('the group key stays while the group grows; a visible entry starts a new group', () => {
    const grow = (items: TranscriptItem[]) => rowsOf(items, 'compact').filter((row) => row.kind === 'group');
    expect(grow([bash('b1'), bash('b2')])[0]?.key).toBe(groupKey('b1'));
    expect(grow([bash('b1'), bash('b2'), bash('b3')])[0]?.key).toBe(groupKey('b1'));
    expect(grow([bash('b1'), bash('b2'), text('t'), bash('b3'), bash('b4')]).map((row) => row.key)).toEqual([
      groupKey('b1'),
      groupKey('b3'),
    ]);
  });

  it('missing codes count as visible (never drops an item)', () => {
    expect(shape(buildRows(['a', 'b'], ['s'] satisfies ItemCode[], 'compact', () => false))).toEqual([
      'item:a',
      'item:b',
    ]);
  });

  it('is linear: 20 000 items in one pass', () => {
    const items: TranscriptItem[] = [];
    for (let i = 0; i < 10_000; i++) items.push(thinking(`k${String(i)}`), bash(`b${String(i)}`));
    const started = performance.now();
    const rows = rowsOf(items, 'compact');
    expect(rows).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('buildRows – all steps', () => {
  it('every item is a row; adjacent picture results share one gallery row after them', () => {
    const items = [user('u'), shot('s1'), shot('s2'), shot('s3'), thinking('k'), shot('s4'), text('t')];
    expect(shape(rowsOf(items, 'all'))).toEqual([
      'item:u',
      'item:s1-',
      'item:s2-',
      'item:s3-',
      'gallery:s1,s2,s3',
      'item:k',
      'item:s4',
      'item:t',
    ]);
  });

  it('hidden rate-limit warnings are left out here too', () => {
    const warning = sampleSystemItems.rate_limit({
      id: 'w',
      info: sampleRateLimitInfo({ status: 'allowed' }),
    });
    expect(shape(rowsOf([user('u'), warning, text('t')], 'all'))).toEqual(['item:u', 'item:t']);
  });
});

describe('WP-69: hook runs per hookDisplay', () => {
  const ok = (id: string, hookEvent = 'PreToolUse') =>
    sampleSystemItems.hook({ id, hookName: `${hookEvent}:Read`, hookEvent, outcome: 'success', exitCode: 0 });
  const blocked = (id: string) =>
    sampleSystemItems.hook({
      id,
      hookName: 'PreToolUse:Write',
      hookEvent: 'PreToolUse',
      outcome: 'error',
      exitCode: 2,
    });
  const startFailed = (id: string) =>
    sampleSystemItems.hook({
      id,
      hookName: 'SessionStart:startup',
      hookEvent: 'SessionStart',
      outcome: 'error',
      exitCode: 1,
    });
  const running = (id: string) => sampleSystemItems.hook({ id, outcome: null, exitCode: null });

  it('hook codes: k succeeded or running, f failed, F failed at the session start', () => {
    expect([ok('a'), running('r'), blocked('b'), startFailed('s')].map(classifyItem)).toEqual([
      'k',
      'k',
      'f',
      'F',
    ]);
    expect(resolveHookCode('k', 'all')).toBe('s');
    expect([resolveHookCode('k', 'failed'), resolveHookCode('k', 'off')]).toEqual(['h', 'h']);
    expect([
      resolveHookCode('f', 'all'),
      resolveHookCode('f', 'failed'),
      resolveHookCode('f', 'off'),
    ]).toEqual(['v', 'v', 'h']);
    expect([resolveHookCode('F', 'off'), resolveHookCode('v', 'off'), resolveHookCode('s', 'all')]).toEqual([
      'v',
      'v',
      's',
    ]);
    expect(isHookShown(blocked('b'), 'off')).toBe(false);
    expect(isHookShown(startFailed('s'), 'off')).toBe(true);
    expect(isBlockingHook(blocked('b'))).toBe(true);
    expect(isBlockingHook(startFailed('s'))).toBe(false);
  });

  it('compact: successful runs join the step group with all, vanish otherwise; a blocking one ends the group', () => {
    const items = [
      user('u'),
      ok('h1'),
      bash('b1'),
      blocked('h2'),
      bash('b2'),
      ok('h3', 'PostToolUse'),
      text('t'),
    ];
    const rows = (hooks: 'all' | 'failed' | 'off') =>
      shape(
        buildRows(
          items.map((i) => i.id),
          items.map(classifyItem),
          'compact',
          () => false,
          hooks,
        ),
      );
    expect(rows('all')).toEqual(['item:u', 'group:h1,b1', 'item:h2', 'group:b2,h3', 'item:t']);
    expect(rows('failed')).toEqual(['item:u', 'item:b1', 'item:h2', 'item:b2', 'item:t']);
    expect(rows('off')).toEqual(['item:u', 'group:b1,b2', 'item:t']);
    // A start failure stays even with "off".
    const start = [startFailed('s'), user('u')];
    expect(
      shape(
        buildRows(
          start.map((i) => i.id),
          start.map(classifyItem),
          'all',
          () => false,
          'off',
        ),
      ),
    ).toEqual(['item:s', 'item:u']);
  });

  it('all steps: a successful run is its own line with all, hidden with failed (the default)', () => {
    const items = [user('u'), ok('h1'), bash('b1')];
    const codes = items.map(classifyItem);
    const ids = items.map((i) => i.id);
    expect(shape(buildRows(ids, codes, 'all', () => false, 'all'))).toEqual(['item:u', 'item:h1', 'item:b1']);
    expect(shape(buildRows(ids, codes, 'all', () => false))).toEqual(['item:u', 'item:b1']);
  });

  it('summarizeGroup counts hook runs as steps of their own', () => {
    expect(summarizeGroup([ok('h1'), bash('b1'), ok('h2')])).toMatchObject({
      tools: 1,
      hooks: 2,
      notices: 0,
    });
  });
});

describe('summarizeGroup', () => {
  it('counts tools (most frequent first), thoughts, notices and errors; times from first to last result', () => {
    const summary = summarizeGroup([
      thinking('k1'),
      bash('b1'),
      bash('b2', { status: 'error' }),
      sampleItems.toolCall({ id: 'r1', toolName: 'Read' }),
      bash('b3', {
        result: {
          isError: true,
          content: [],
          structured: null,
          structuredTruncated: null,
          at: sampleTime(100),
        },
      }),
      sampleSystemItems.hook(),
      null,
    ]);
    expect(summary).toMatchObject({
      tools: 4,
      thoughts: 1,
      hooks: 1,
      notices: 0,
      errors: 2,
      running: null,
      toolCounts: [
        { name: 'Bash', count: 3 },
        { name: 'Read', count: 1 },
      ],
    });
    expect(summary.startAt).toBe(Date.parse(sampleTime(2)));
    expect(summary.endAt).toBe(Date.parse(sampleTime(100)));
  });

  it('the last active member is the running step', () => {
    const running = bash('b2', { status: 'running', result: null });
    expect(summarizeGroup([bash('b1'), running]).running).toBe(running);
    const streaming = thinking('k', true);
    expect(summarizeGroup([bash('b1'), streaming]).running).toBe(streaming);
    expect(summarizeGroup([bash('b1', { status: 'background' })]).running).toBeNull();
  });
});

describe('WP-95: newer CLI messages', () => {
  it('missing attachments and held messages of other sessions (every state) are visible', () => {
    expect(classifyItem(sampleSystemItems.attachments_missing())).toBe('v');
    for (const state of ['held', 'released', 'dropped', 'parked']) {
      expect(classifyItem(sampleSystemItems.peer_message_hold({ state }))).toBe('v');
    }
    const items = [bash('b1'), sampleSystemItems.peer_message_hold({ id: 'p' }), bash('b2'), bash('b3')];
    expect(shape(rowsOf(items, 'compact'))).toEqual(['item:b1', 'item:p', 'group:b2,b3']);
  });

  it('a call under the permission check stays a step; the check counts only while the call works', () => {
    const checking = bash('c', { status: 'running', permissionCheck: true, result: null });
    expect(classifyItem(checking)).toBe('s');
    expect(summarizeGroup([bash('b1'), checking]).running).toBe(checking);
    for (const status of ['streaming_input', 'pending', 'running'] as const) {
      expect(isCheckingPermission(bash('c', { status, permissionCheck: true }))).toBe(true);
      expect(isCheckingPermission(bash('c', { status, permissionCheck: false }))).toBe(false);
    }
    const finished = ['done', 'error', 'denied', 'awaiting_decision', 'background', 'interrupted'] as const;
    for (const status of finished) {
      expect(isCheckingPermission(bash('c', { status, permissionCheck: true }))).toBe(false);
    }
    expect(isCheckingPermission(thinking('k', true))).toBe(false);
  });
});

describe('itemCodesById – the /rename echo (WP-95)', () => {
  const echo = (id: string, title = 'New title') =>
    sampleItems.userMessage({
      id,
      text: { text: title === '' ? '/rename' : `/rename ${title}`, truncated: null },
      slashCommand: '/rename',
    });
  const liveReply = (id: string, args = 'New title') =>
    sampleItems.assistantText({
      id,
      model: '<synthetic>',
      text: 'Session renamed to: New title',
      localCommand: { command: 'rename', args },
    });
  const historyReply = (id: string) =>
    sampleSystemItems.local_command_output({
      id,
      text: { text: 'Session renamed to: New title', truncated: null },
    });
  const codesOf = (items: readonly TranscriptItem[]) => {
    const byId = itemCodesById(items);
    return items.map((item) => byId.get(item.id));
  };

  it('live: the local command answer is hidden – also without the echo before it (its args hold the title)', () => {
    const footer = sampleItems.turnResult({ id: 'r', synthetic: true });
    const items = [echo('u'), liveReply('a'), footer];
    const codes = codesOf(items);
    expect(codes).toEqual(['v', 'h', 'v']);
    const rows = buildRows(
      items.map((i) => i.id),
      codes.map((code) => code ?? 'v'),
      'compact',
      () => false,
    );
    expect(shape(rows)).toEqual(['item:u', 'item:r']);
    expect(codesOf([user('x'), liveReply('a')])).toEqual(['v', 'h']);
  });

  it('live: a /rename without a title keeps its answer (the generated title is news)', () => {
    expect(codesOf([echo('u', ''), liveReply('a', '')])).toEqual(['v', 'v']);
    // Another local command stays as well.
    const other = sampleItems.assistantText({ id: 'c', localCommand: { command: 'cost', args: '' } });
    expect(codesOf([echo('u'), other])).toEqual(['v', 'v']);
  });

  it('history: the command output right after the echo is hidden, anywhere else it stays', () => {
    expect(codesOf([echo('u'), historyReply('o')])).toEqual(['v', 'h']);
    expect(codesOf([user('x'), historyReply('o')])).toEqual(['v', 'v']);
    expect(codesOf([echo('u'), text('t'), historyReply('o')])).toEqual(['v', 'v', 'v']);
    expect(codesOf([echo('u', ''), historyReply('o')])).toEqual(['v', 'v']);
  });

  it('subagent items in between do not count as the item before', () => {
    const nested = bash('n', { parentToolUseId: 'tu-agent' });
    expect(codesOf([echo('u'), nested, historyReply('o')])).toEqual(['v', 's', 'h']);
  });
});

describe('itemCodesById – errors that repeat the reason (WP-167)', () => {
  const error = (id: string, code: ErrorCode, params: Record<string, string | number> = {}) =>
    sampleSystemItems.error({ id, error: makeError(code, params) });
  const limit = (id: string) => {
    const item = sampleSystemItems.rate_limit({ id });
    return { ...item, info: { ...item.info, status: 'rejected' as const } };
  };
  const hidden = (items: readonly TranscriptItem[]) => {
    const codes = itemCodesById(items);
    return items.filter((item) => codes.get(item.id) === 'h').map((item) => item.id);
  };

  it('"The turn failed" goes when the usage limit or another error says why – before or after it', () => {
    expect(hidden([user('u'), limit('l'), error('e', 'TURN_FAILED')])).toEqual(['e']);
    expect(hidden([user('u'), error('e', 'TURN_FAILED'), error('c', 'CLAUDE_PROCESS_CRASHED')])).toEqual([
      'e',
    ]);
    expect(hidden([user('u'), limit('l'), error('a', 'API_ERROR', { status: 429 })])).toEqual(['a']);
    expect(hidden([user('u'), limit('l'), error('a', 'API_ERROR', { status: 500 })])).toEqual([]);
  });

  it('it stays without a reason, also when only an earlier message had one', () => {
    expect(hidden([user('u'), error('e', 'TURN_FAILED')])).toEqual([]);
    expect(hidden([user('u'), limit('l'), user('u2'), error('e', 'TURN_FAILED')])).toEqual([]);
  });
});
