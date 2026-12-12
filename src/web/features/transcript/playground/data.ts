import { LOCAL_HOST_ID, makeSessionKey, type EntryId } from '@shared/common';
import { makeError } from '@shared/errors';
import type {
  Decision,
  QueuedPrompt,
  SessionSummary,
  ToolCallItem,
  TranscriptItem,
  UserMessageItem,
} from '@shared/model';
import type { SessionSnapshot } from '@shared/protocol';
import {
  sampleBlobId,
  sampleBlobRef,
  sampleDecisions,
  sampleDetail,
  sampleId,
  sampleItems,
  sampleQueuedPrompt,
  sampleSessionSnapshot,
  sampleStatusFacts,
  sampleSummary,
  sampleSystemItems,
  sampleTime,
  sampleUuid,
} from '@shared/samples';

/**
 * Playground data of the transcript demos (dev only, `playground.tsx`): sessions built from
 * `@shared/samples` with fixed ids, served by the FakeHost. Every demo session has its own entry.
 */

export const DEMO_ENTRIES = {
  overview: sampleId('en', 201),
  streaming: sampleId('en', 202),
  large: sampleId('en', 203),
  system: sampleId('en', 204),
  plan: sampleId('en', 205),
  subagent: sampleId('en', 206),
  long: sampleId('en', 207),
  security: sampleId('en', 208),
  queue: sampleId('en', 209),
  media: sampleId('en', 210),
  files: sampleId('en', 211),
  compact: sampleId('en', 212),
} as const;

export type DemoEntry = keyof typeof DEMO_ENTRIES;

export function demoSessionKey(entry: DemoEntry): string {
  return makeSessionKey(LOCAL_HOST_ID, DEMO_ENTRIES[entry]);
}

export interface DemoSession {
  summary: SessionSummary;
  snapshot: SessionSnapshot;
}

const ESC = '\u001b';

/** Order counter per session (orders strictly increase, A.3). */
function counter(start = 1) {
  let next = start;
  return () => next++;
}

function snapshotOf(
  entryId: EntryId,
  items: TranscriptItem[],
  options: { decisions?: Decision[]; queue?: QueuedPrompt[] } = {},
): SessionSnapshot {
  return sampleSessionSnapshot({
    entryId,
    seq: 0,
    items,
    hasEarlier: false,
    decisions: options.decisions ?? [],
    detail: sampleDetail({ entryId, queue: options.queue ?? [] }),
  });
}

function summaryOf(entryId: EntryId, title: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return sampleSummary({ entryId, title, ...patch });
}

function user(
  id: string,
  order: number,
  text: string,
  patch: Partial<UserMessageItem> = {},
): UserMessageItem {
  return sampleItems.userMessage({
    id,
    order,
    at: sampleTime(order),
    text: { text, truncated: null },
    ...patch,
  });
}

function tool(
  messageId: string,
  blockIndex: number,
  order: number,
  patch: Partial<ToolCallItem> & Pick<ToolCallItem, 'toolName' | 'input'>,
): ToolCallItem {
  return sampleItems.toolCall({
    id: `${messageId}:${String(blockIndex)}`,
    messageId,
    blockIndex,
    order,
    at: sampleTime(order),
    toolUseId: `toolu_${messageId}_${String(blockIndex)}`,
    ...patch,
  });
}

function textResult(
  text: string,
  patch: Partial<NonNullable<ToolCallItem['result']>> = {},
): ToolCallItem['result'] {
  return {
    isError: false,
    content: [{ type: 'text', text: { text, truncated: null } }],
    structured: null,
    structuredTruncated: null,
    at: sampleTime(0),
    ...patch,
  };
}

const OVERVIEW_MARKDOWN = [
  'I refactored the **sync module** and ran the tests. Summary:',
  '',
  '1. `applySeqOps` now skips ops it has already applied.',
  '2. Gaps trigger exactly one re-subscribe.',
  '',
  '| File | Change |',
  '|---|---|',
  '| `src/shared/sync.ts` | gap detection |',
  '| `src/web/state/connection.ts` | one `subscribe` per gap |',
  '',
  '```ts',
  'export function applySeqOps(state: SessionViewState, ops: readonly SeqOp[]) {',
  '  const fresh = ops.filter((o) => o.seq > state.seq);',
  '  return { state, gap: false }; // simplified',
  '}',
  '```',
  '',
  '> All 1451 tests pass. See [the sync docs](https://example.com/docs/sync) for details.',
  '',
  '- [x] gap detection',
  '- [ ] replay metrics',
].join('\n');

const VITEST_OUTPUT = [
  `${ESC}[1m${ESC}[46m RUN ${ESC}[49m${ESC}[22m ${ESC}[36mv5.0.4${ESC}[39m`,
  '',
  ` ${ESC}[32m✓${ESC}[39m src/shared/sync.test.ts ${ESC}[2m(42 tests)${ESC}[22m ${ESC}[33m18ms${ESC}[39m`,
  ` ${ESC}[32m✓${ESC}[39m src/web/state/connection.test.ts ${ESC}[2m(61 tests)${ESC}[22m ${ESC}[33m240ms${ESC}[39m`,
  ` ${ESC}[31m×${ESC}[39m src/web/state/hooks.test.tsx ${ESC}[2m(1 failed)${ESC}[22m`,
  '',
  `${ESC}[1m Test Files ${ESC}[22m ${ESC}[1m${ESC}[32m2 passed${ESC}[39m${ESC}[22m${ESC}[90m | ${ESC}[39m${ESC}[1m${ESC}[31m1 failed${ESC}[39m${ESC}[22m`,
  `${ESC}]8;;https://example.com${ESC}\\hyperlink text${ESC}]8;;${ESC}\\ ${ESC}[2Kdone`,
].join('\n');

function overviewSession(): DemoSession {
  const entryId = DEMO_ENTRIES.overview;
  const order = counter();
  const items: TranscriptItem[] = [
    user('px:ov:prompt', order(), 'Refactor the sync module and run the tests. Keep it short.'),
    sampleItems.thinking({
      id: 'msg_ov1:0',
      messageId: 'msg_ov1',
      order: order(),
      text: {
        text: 'The user wants a refactoring. First read the module, then edit, then run the tests.',
        truncated: null,
      },
    }),
    tool('msg_ov1', 1, order(), {
      toolName: 'Read',
      input: { file_path: 'D:\\work\\parallax\\src\\shared\\sync.ts', offset: 170, limit: 4 },
      result: textResult(
        '170\texport function applySeqOps(\n171\t  state: SessionViewState,\n172\t  ops: readonly SeqOp[],\n173\t): { state: SessionViewState; gap: boolean } {',
        {
          structured: {
            type: 'text',
            file: {
              filePath: 'D:\\work\\parallax\\src\\shared\\sync.ts',
              numLines: 4,
              startLine: 170,
              totalLines: 211,
            },
          },
        },
      ),
    }),
    tool('msg_ov2', 0, order(), {
      toolName: 'Edit',
      input: {
        file_path: 'D:\\work\\parallax\\src\\shared\\sync.ts',
        old_string: '  const fresh = ops;\n  return apply(fresh);',
        new_string:
          '  const fresh = ops.filter((o) => o.seq > state.seq);\n  if (fresh.length === 0) return { state, gap: false };\n  return apply(fresh);',
        replace_all: false,
      },
      result: textResult('The file D:\\work\\parallax\\src\\shared\\sync.ts has been updated successfully.', {
        structured: {
          filePath: 'D:\\work\\parallax\\src\\shared\\sync.ts',
          structuredPatch: [
            {
              oldStart: 182,
              oldLines: 4,
              newStart: 182,
              newLines: 5,
              lines: [
                '   ops: readonly SeqOp[],',
                ' ): { state: SessionViewState; gap: boolean } {',
                '-  const fresh = ops;',
                '+  const fresh = ops.filter((o) => o.seq > state.seq);',
                '+  if (fresh.length === 0) return { state, gap: false };',
                '   return apply(fresh);',
              ],
            },
          ],
          userModified: false,
          replaceAll: false,
        },
      }),
      decision: {
        decisionId: sampleId('dc', 201),
        kind: 'permission',
        planVersion: null,
        outcome: { type: 'allowed', remember: 'session', acceptEdits: true },
      },
    }),
    tool('msg_ov2', 1, order(), {
      toolName: 'Edit',
      input: {
        file_path: 'D:\\work\\parallax\\docs\\architecture.md',
        old_string: 'Replay overlap is skipped.',
        new_string: 'Replay overlap is skipped; a gap re-subscribes once.',
      },
      // History form: no structured result (A.3) – the diff falls back to jsdiff.
      result: textResult('The file has been updated successfully.'),
    }),
    tool('msg_ov3', 0, order(), {
      toolName: 'Write',
      input: {
        file_path: 'D:\\work\\parallax\\src\\shared\\gap.ts',
        content:
          '/** Gap detection for seq ops. */\nexport function hasGap(seqs: readonly number[], from: number): boolean {\n  return seqs.some((seq, i) => seq !== from + 1 + i);\n}\n',
      },
      result: textResult('File created successfully at: D:\\work\\parallax\\src\\shared\\gap.ts', {
        structured: {
          type: 'create',
          filePath: 'D:\\work\\parallax\\src\\shared\\gap.ts',
          structuredPatch: [],
        },
      }),
    }),
    tool('msg_ov4', 0, order(), {
      toolName: 'Bash',
      input: { command: 'pnpm exec vitest run src/shared src/web/state', description: 'Run the sync tests' },
      result: textResult(VITEST_OUTPUT, {
        structured: { interrupted: false, isImage: false, noOutputExpected: false },
      }),
      elapsedSeconds: 4,
    }),
    tool('msg_ov4', 1, order(), {
      toolName: 'PowerShell',
      input: { command: 'Get-ChildItem -Name src\\shared', description: 'List shared contracts' },
      result: textResult('common.ts\r\nerrors.ts\r\nmodel.ts\r\nprotocol.ts\r\nsync.ts', {
        structured: { interrupted: false, isImage: false },
      }),
      decision: {
        decisionId: sampleId('dc', 202),
        kind: 'permission',
        planVersion: null,
        outcome: { type: 'denied', withMessage: true, interrupt: false },
      },
      status: 'denied',
    }),
    tool('msg_ov5', 0, order(), {
      toolName: 'Grep',
      input: { pattern: 'applySeqOps', path: 'D:\\work\\parallax\\src', output_mode: 'files_with_matches' },
      result: textResult(
        'Found 3 files\nD:\\work\\parallax\\src\\shared\\sync.ts\nD:\\work\\parallax\\src\\web\\state\\connection.ts\nD:\\work\\parallax\\src\\server\\sync\\hub.ts',
        {
          structured: {
            mode: 'files_with_matches',
            numFiles: 3,
            filenames: [
              'D:\\work\\parallax\\src\\shared\\sync.ts',
              'D:\\work\\parallax\\src\\web\\state\\connection.ts',
              'D:\\work\\parallax\\src\\server\\sync\\hub.ts',
            ],
          },
        },
      ),
    }),
    tool('msg_ov5', 1, order(), {
      toolName: 'Grep',
      input: { pattern: 'gap', path: 'D:\\work\\parallax\\src\\shared', output_mode: 'content' },
      // History form: CLI text only.
      result: textResult(
        'D:\\work\\parallax\\src\\shared\\sync.ts:177:  { state: SessionViewState; gap: boolean } {\nD:\\work\\parallax\\src\\shared\\sync.ts:185:  if (!contiguous) return { state, gap: true };\nD:\\work\\parallax\\src\\shared\\sync.test.ts:40:  it("reports a gap", () => {',
      ),
    }),
    tool('msg_ov5', 2, order(), {
      toolName: 'Glob',
      input: { pattern: '**/*.test.ts', path: 'D:\\work\\parallax\\src\\shared' },
      result: textResult(
        'D:\\work\\parallax\\src\\shared\\sync.test.ts\nD:\\work\\parallax\\src\\shared\\model.test.ts',
        {
          structured: {
            filenames: [
              'D:\\work\\parallax\\src\\shared\\sync.test.ts',
              'D:\\work\\parallax\\src\\shared\\model.test.ts',
            ],
            numFiles: 2,
            truncated: false,
          },
        },
      ),
    }),
    tool('msg_ov6', 0, order(), {
      toolName: 'mcp__docs__search',
      input: { query: 'ring buffer replay', limit: 3 },
      result: textResult('3 documents found.', {
        structured: {
          results: [
            { title: 'Sync protocol', score: 0.92 },
            { title: 'Ring buffer', score: 0.81 },
          ],
        },
      }),
    }),
    tool('msg_ov6', 1, order(), {
      toolName: 'TodoWrite',
      input: {
        todos: [
          { content: 'Read the sync module', status: 'completed', activeForm: 'Reading the sync module' },
          { content: 'Fix the gap detection', status: 'completed', activeForm: 'Fixing the gap detection' },
          { content: 'Add replay metrics', status: 'in_progress', activeForm: 'Adding replay metrics' },
          { content: 'Update the docs', status: 'pending', activeForm: 'Updating the docs' },
        ],
      },
      result: textResult('Todos have been modified successfully.'),
    }),
    tool('msg_ov7', 0, order(), {
      toolName: 'AskUserQuestion',
      input: {
        questions: [
          {
            question: 'Should the replay metrics be exported?',
            header: 'Metrics',
            multiSelect: false,
            options: [{ label: 'Yes' }, { label: 'No' }],
          },
        ],
      },
      result: textResult('The user answered: "Should the replay metrics be exported?"="Yes"', {
        structured: {
          answers: { 'Should the replay metrics be exported?': 'Yes' },
          annotations: { 'Should the replay metrics be exported?': { notes: 'Only in dev builds.' } },
        },
      }),
      decision: {
        decisionId: sampleId('dc', 203),
        kind: 'question',
        planVersion: null,
        outcome: { type: 'answered' },
      },
    }),
    sampleItems.assistantText({
      id: 'msg_ov8:0',
      messageId: 'msg_ov8',
      blockIndex: 0,
      order: order(),
      model: 'claude-sonnet-5-5',
      text: OVERVIEW_MARKDOWN,
    }),
    sampleItems.turnResult({
      id: sampleUuid(2010),
      order: order(),
      durationMs: 48_200,
      durationApiMs: 41_000,
      numTurns: 9,
      usage: { input: 1200, output: 3400, cacheRead: 182_000, cacheCreation: 5600 },
      costUsdTotal: 0.1834,
      costUsdTurn: 0.1834,
      permissionDenials: 1,
      userMessageUuids: ['px:ov:prompt'],
    }),
  ];
  return {
    // An API-key profile: the turn footer shows costs (B "Kosten nur bei API-Key-Profilen").
    summary: summaryOf(entryId, 'Transcript overview', { apiKeySource: 'ANTHROPIC_API_KEY' }),
    snapshot: snapshotOf(entryId, items),
  };
}

function largeSession(): DemoSession {
  const entryId = DEMO_ENTRIES.large;
  const lines = Array.from(
    { length: 1800 },
    (_, i) => `line ${String(i + 1).padStart(5, '0')}  ${'·'.repeat(i % 40)}`,
  );
  const shown = lines.join('\n');
  return {
    summary: summaryOf(entryId, 'Large output'),
    snapshot: snapshotOf(entryId, [
      user('px:large:prompt', 1, 'Print the build log.'),
      tool('msg_large', 0, 2, {
        toolName: 'Bash',
        input: { command: 'type build.log', description: 'Print the build log' },
        result: {
          isError: false,
          content: [
            {
              type: 'text',
              text: { text: shown, truncated: { totalChars: 250_000, blobId: sampleBlobId(31) } },
            },
          ],
          structured: { interrupted: false, isImage: false },
          structuredTruncated: null,
          at: sampleTime(3),
        },
      }),
      tool('msg_large', 1, 3, {
        toolName: 'Write',
        input: { file_path: 'D:\\work\\big\\data.csv', content: `id,value\n${'1,2\n'.repeat(200)}` },
        inputTruncated: { totalChars: 120_000, blobId: sampleBlobId(32) },
        result: textResult('File created successfully at: D:\\work\\big\\data.csv', {
          structured: { type: 'create', structuredPatch: [] },
        }),
      }),
    ]),
  };
}

/** Full texts of the large-output demo (the playground has no blob server). */
export function demoBlobText(blobId: string): string | null {
  if (blobId === sampleBlobId(31)) {
    return Array.from(
      { length: 9000 },
      (_, i) => `line ${String(i + 1).padStart(5, '0')}  ${'·'.repeat(i % 40)}`,
    ).join('\n');
  }
  if (blobId === sampleBlobId(32)) {
    return JSON.stringify({
      file_path: 'D:\\work\\big\\data.csv',
      content: `id,value\n${'1,2\n'.repeat(3000)}`,
    });
  }
  return null;
}

function systemSession(): DemoSession {
  const entryId = DEMO_ENTRIES.system;
  const items: TranscriptItem[] = [
    sampleSystemItems.conversation_reset({ order: 1 }),
    user('px:sys:prompt', 2, 'Continue with the migration.'),
    sampleSystemItems.memory_recall({
      order: 3,
      memories: [
        {
          path: 'CLAUDE.md',
          scope: 'project',
          content: { text: '# Rules\n- German docs\n- English code', truncated: null },
        },
        { path: '~/.claude/CLAUDE.md', scope: 'user', content: null },
      ],
    }),
    sampleSystemItems.hook({ order: 4, output: { text: 'lint ok', truncated: null } }),
    sampleSystemItems.api_retry({ order: 5 }),
    sampleSystemItems.api_retry({ id: sampleUuid(1101), order: 6, attempt: 2, active: false }),
    sampleSystemItems.rate_limit({ order: 7 }),
    sampleSystemItems.rate_limit({
      id: sampleUuid(1102),
      order: 8,
      info: { ...sampleSystemItems.rate_limit().info, status: 'rejected', utilization: 1 },
    }),
    sampleSystemItems.notification({ order: 9, text: 'Claude is waiting for your input' }),
    sampleSystemItems.informational({ order: 10 }),
    sampleSystemItems.informational({
      id: sampleUuid(1103),
      order: 11,
      level: 'warning',
      text: { text: 'Stop hook blocked the turn: tests failing.', truncated: null },
      preventContinuation: true,
    }),
    sampleSystemItems.permission_denied({ order: 12 }),
    sampleSystemItems.local_command_output({
      order: 13,
      text: { text: `${ESC}[32mCompacted${ESC}[39m (ctrl+o to see full summary)`, truncated: null },
    }),
    sampleSystemItems.model_fallback({ order: 14 }),
    sampleSystemItems.interrupted({ order: 15 }),
    sampleSystemItems.task_notification({ order: 16 }),
    sampleSystemItems.error({ order: 17 }),
    sampleSystemItems.error({ id: sampleUuid(1104), order: 18, error: makeError('API_OVERLOADED') }),
    sampleSystemItems.unknown({ order: 19 }),
    sampleSystemItems.compact_boundary({ order: 20 }),
    sampleSystemItems.compact_boundary({
      id: sampleUuid(1105),
      order: 21,
      trigger: 'manual',
      preTokens: null,
      postTokens: null,
    }),
    sampleItems.turnResult({
      id: sampleUuid(2040),
      order: 22,
      outcome: 'interrupted',
      subtype: 'error_during_execution',
    }),
    sampleItems.turnResult({ id: sampleUuid(2041), order: 23, synthetic: true }),
    sampleItems.turnResult({
      id: sampleUuid(2042),
      order: 24,
      outcome: 'error',
      subtype: 'error_max_turns',
      errors: ['Reached the maximum number of turns'],
    }),
    // WP-95: newer CLI messages – missing attachments, held messages of other sessions, the
    // `/rename` echo (its answer is hidden) and a tool call held by the automatic permission check.
    sampleSystemItems.attachments_missing({ order: 25 }),
    sampleSystemItems.peer_message_hold({ order: 26 }),
    sampleSystemItems.peer_message_hold({
      id: sampleUuid(1106),
      order: 27,
      state: 'dropped',
      fromName: null,
      cause: null,
      outcome: 'expired',
    }),
    user('px:sys:rename', 28, '/rename Migration notes', { slashCommand: '/rename' }),
    sampleItems.assistantText({
      id: 'px:sys:rename-reply',
      order: 29,
      at: sampleTime(29),
      model: '<synthetic>',
      text: 'Session renamed to: Migration notes',
      localCommand: { command: 'rename', args: 'Migration notes' },
    }),
    sampleItems.toolCall({
      id: 'px:sys:check',
      order: 30,
      at: sampleTime(30),
      toolUseId: 'toolu_sys_check',
      input: { command: 'pnpm build', description: 'Build the app' },
      status: 'running',
      permissionCheck: true,
      result: null,
    }),
  ];
  return { summary: summaryOf(entryId, 'System items'), snapshot: snapshotOf(entryId, items) };
}

const PLAN_V1 =
  '## Plan\n\n1. Add `hasGap()` to `src/shared/sync.ts`.\n2. Use it in the web client.\n3. Run `pnpm check`.';
const PLAN_V2 = `${PLAN_V1}\n4. Document the change in \`docs/architecture.md\`.`;

function planSession(): DemoSession {
  const entryId = DEMO_ENTRIES.plan;
  const decisionOpen = sampleDecisions.plan({
    id: sampleId('dc', 251),
    entryId,
    toolUseId: 'toolu_msg_plan4_0',
    plan: PLAN_V2,
    version: 3,
  });
  const decisionExpired = sampleDecisions.plan({
    id: sampleId('dc', 252),
    entryId,
    toolUseId: 'toolu_msg_plan5_0',
    plan: PLAN_V2,
    version: 4,
    state: 'expired',
  });
  const planFilePath = 'C:\\Users\\user\\.claude\\plans\\gap-detection.md';
  const items: TranscriptItem[] = [
    user('px:plan:prompt', 1, 'Plan the gap detection first.', { priority: 'next' }),
    tool('msg_plan1', 0, 2, {
      toolName: 'ExitPlanMode',
      model: 'claude-sonnet-5-5',
      input: { plan: PLAN_V1, planFilePath },
      status: 'denied',
      result: textResult('Feedback from the user: also document the change.', { isError: true }),
      decision: {
        decisionId: sampleId('dc', 253),
        kind: 'plan',
        planVersion: 1,
        outcome: { type: 'plan_revised' },
      },
    }),
    tool('msg_plan2', 0, 3, {
      toolName: 'ExitPlanMode',
      model: 'claude-sonnet-5-5',
      input: { plan: PLAN_V2, planFilePath },
      status: 'done',
      result: textResult('User has approved your plan.', {
        structured: {
          plan: `${PLAN_V2}\n5. (edited) Keep the old API for one release.`,
          planWasEdited: true,
        },
      }),
      decision: {
        decisionId: sampleId('dc', 254),
        kind: 'plan',
        planVersion: 2,
        // Approved with edits and a fresh context (WP-56): both shown on the card.
        outcome: { type: 'plan_approved', mode: 'acceptEdits', edited: true, freshContext: true },
      },
    }),
    tool('msg_plan3', 0, 4, {
      toolName: 'ExitPlanMode',
      input: { plan: PLAN_V1, planFilePath },
      status: 'done',
      // History form: no decision ref (decisions are live only, A.3).
      result: textResult('User has approved your plan.'),
    }),
    tool('msg_plan4', 0, 5, {
      toolName: 'ExitPlanMode',
      model: 'claude-sonnet-5-5',
      input: { plan: PLAN_V2, planFilePath },
      status: 'awaiting_decision',
      result: null,
      decision: { decisionId: decisionOpen.id, kind: 'plan', planVersion: 3, outcome: null },
    }),
    tool('msg_plan5', 0, 6, {
      toolName: 'ExitPlanMode',
      model: 'claude-sonnet-5-5',
      input: { plan: PLAN_V2, planFilePath },
      status: 'awaiting_decision',
      result: null,
      decision: { decisionId: decisionExpired.id, kind: 'plan', planVersion: 4, outcome: null },
    }),
    tool('msg_perm', 0, 7, {
      toolName: 'Bash',
      input: { command: 'mkdir build', description: 'Create build folder' },
      status: 'awaiting_decision',
      result: null,
      decision: { decisionId: sampleId('dc', 255), kind: 'permission', planVersion: null, outcome: null },
    }),
  ];
  const permission = sampleDecisions.permission({
    id: sampleId('dc', 255),
    entryId,
    toolUseId: 'toolu_msg_perm_0',
  });
  return {
    summary: summaryOf(entryId, 'Plan cards', {
      status: sampleStatusFacts({
        runState: 'idle',
        decisions: {
          permission: 1,
          question: 0,
          plan: 1,
          elicitation: 0,
          oldestKind: 'plan',
          oldestAt: null,
          expired: 1,
        },
      }),
    }),
    snapshot: snapshotOf(entryId, items, { decisions: [decisionOpen, decisionExpired, permission] }),
  };
}

function subagentSession(now: number): DemoSession {
  const entryId = DEMO_ENTRIES.subagent;
  const agentDone = 'toolu_agent_done';
  const agentRunning = 'toolu_agent_running';
  const items: TranscriptItem[] = [
    user('px:sub:prompt', 1, 'Find all usages of applySeqOps with a subagent.'),
    tool('msg_sub1', 0, 2, {
      toolName: 'Agent',
      toolUseId: agentDone,
      input: {
        description: 'Find usages',
        subagent_type: 'Explore',
        prompt: 'Find all usages of applySeqOps in src/.',
      },
      status: 'done',
      result: textResult('Async agent launched successfully.', {
        structured: { isAsync: true, status: 'async_launched', resolvedModel: 'claude-haiku-5-5' },
      }),
      task: {
        taskId: 'task_find',
        taskType: 'local_agent',
        status: 'completed',
        description: 'Find usages',
        subagentType: 'Explore',
        isBackgrounded: true,
        summary: 'applySeqOps is used in 3 files: sync.ts, connection.ts and hub.ts.',
        usage: { totalTokens: 22_609, toolUses: 2, durationMs: 9_400 },
        startedAt: sampleTime(2),
        endedAt: sampleTime(12),
        outputFile: null,
        activity: null,
        activityAt: null,
      },
    }),
    sampleItems.thinking({
      id: 'msg_child1:0',
      messageId: 'msg_child1',
      order: 3,
      parentToolUseId: agentDone,
      text: { text: 'Search with Grep, then confirm with Read.', truncated: null },
    }),
    tool('msg_child1', 1, 4, {
      toolName: 'Grep',
      parentToolUseId: agentDone,
      input: { pattern: 'applySeqOps', path: 'src' },
      result: textResult(
        'Found 3 files\nsrc/shared/sync.ts\nsrc/web/state/connection.ts\nsrc/server/sync/hub.ts',
      ),
    }),
    sampleItems.assistantText({
      id: 'msg_child2:0',
      messageId: 'msg_child2',
      blockIndex: 0,
      order: 5,
      parentToolUseId: agentDone,
      text: 'Found **3** usages.',
    }),
    tool('msg_sub2', 0, 6, {
      toolName: 'Agent',
      toolUseId: agentRunning,
      input: {
        description: 'Review the tests',
        subagent_type: 'general-purpose',
        prompt: 'Review the sync tests.',
      },
      status: 'background',
      result: textResult('Async agent launched successfully.', {
        structured: { isAsync: true, status: 'async_launched' },
      }),
      task: {
        taskId: 'task_review',
        taskType: 'local_agent',
        status: 'running',
        description: 'Review the tests',
        subagentType: 'general-purpose',
        isBackgrounded: true,
        summary: null,
        usage: null,
        startedAt: new Date(now - 42_000).toISOString(),
        endedAt: null,
        outputFile: null,
        activity: null,
        activityAt: null,
      },
    }),
    tool('msg_child3', 0, 7, {
      toolName: 'Read',
      parentToolUseId: agentRunning,
      status: 'running',
      input: { file_path: 'src/shared/sync.test.ts' },
      result: null,
    }),
    // fix/ablehnung-im-agenten: auto mode denies a call of the background agent – nested in its card,
    // the card head shows "1 blocked".
    tool('msg_child4', 0, 8, {
      toolName: 'Bash',
      toolUseId: 'toolu_demo_denied',
      parentToolUseId: agentRunning,
      status: 'denied',
      input: { command: 'curl -A "Mozilla/5.0" https://shop.example/', description: 'Fetch the shop page' },
      result: textResult('Permission for this action was denied by the Claude Code auto mode classifier.', {
        isError: true,
      }),
    }),
    sampleSystemItems.permission_denied({
      id: 'px:demo:denied',
      order: 9,
      at: new Date(now - 20_000).toISOString(),
      parentToolUseId: agentRunning,
      toolUseId: 'toolu_demo_denied',
      reason: 'Unauthorized Access',
      message:
        'Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Unauthorized Access]. If you have other tasks that don’t depend on this action, continue working on those.',
    }),
  ];
  return { summary: summaryOf(entryId, 'Subagents'), snapshot: snapshotOf(entryId, items) };
}

/** 1200 items: the snapshot is trimmed to LIMITS.snapshotItems, scrolling up loads earlier ones. */
function longSession(): DemoSession {
  const entryId = DEMO_ENTRIES.long;
  const items: TranscriptItem[] = [];
  const order = counter();
  for (let round = 1; items.length < 1200; round++) {
    const messageId = `msg_long${String(round)}`;
    items.push(
      user(
        `px:long:${String(round)}`,
        order(),
        `Question ${String(round)}: what is ${String(round)} squared?`,
      ),
    );
    if (round % 5 === 0) {
      items.push(
        tool(messageId, 0, order(), {
          toolName: 'Bash',
          input: {
            command: `echo $((${String(round)} * ${String(round)}))`,
            description: 'Compute the square',
          },
          result: textResult(String(round * round)),
        }),
      );
    }
    items.push(
      sampleItems.assistantText({
        id: `${messageId}:1`,
        messageId,
        blockIndex: 1,
        order: order(),
        text: `${String(round)}² = **${String(round * round)}**${round % 3 === 0 ? '\n\n```ts\nconst square = (n: number) => n * n;\n```' : ''}`,
      }),
    );
  }
  return { summary: summaryOf(entryId, 'Long transcript'), snapshot: snapshotOf(entryId, items) };
}

export const SECURITY_MARKDOWN = [
  'Raw HTML is dropped: <script>alert("xss")</script> <img src=x onerror="alert(1)"> <b>not bold</b>',
  '',
  '<div onclick="alert(1)">HTML block</div>',
  '',
  '- [javascript link](javascript:alert(1)) stays text',
  '- [data link](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==) stays text',
  '- [vbscript link](vbscript:msgbox(1)) stays text',
  '- [relative link](../secrets.txt) stays text',
  '- [web link](https://example.com/docs) opens in the browser',
  '- autolink https://example.com and mail foo@example.com',
  '- image ![tracking pixel](https://example.com/pixel.png) becomes a link',
  '',
  '```html',
  '<script>alert("inside a code block is just text")</script>',
  '```',
].join('\n');

function securitySession(): DemoSession {
  const entryId = DEMO_ENTRIES.security;
  return {
    summary: summaryOf(entryId, 'Markdown security'),
    snapshot: snapshotOf(entryId, [
      user('px:sec:prompt', 1, '<img src=x onerror=alert(1)> user text is plain text, never HTML'),
      sampleItems.assistantText({
        id: 'msg_sec:0',
        messageId: 'msg_sec',
        blockIndex: 0,
        order: 2,
        text: SECURITY_MARKDOWN,
      }),
      tool('msg_sec', 1, 3, {
        toolName: 'Bash',
        input: { command: 'printf "\\e]0;evil title\\a\\e[31mred\\e[0m"' },
        result: textResult(
          `${ESC}]0;evil title\u0007${ESC}[31mred${ESC}[0m <script>alert(1)</script> ${ESC}[999;999H${ESC}[?25l`,
        ),
      }),
    ]),
  };
}

function queueSession(): DemoSession {
  const entryId = DEMO_ENTRIES.queue;
  const taken = sampleUuid(2090);
  return {
    summary: summaryOf(entryId, 'Queued prompts', { status: sampleStatusFacts({ runState: 'working' }) }),
    snapshot: snapshotOf(
      entryId,
      [
        user('px:queue:prompt', 1, 'Run the full test suite.'),
        tool('msg_queue', 0, 2, {
          toolName: 'Bash',
          input: { command: 'pnpm test', description: 'Run all tests' },
          status: 'running',
          result: null,
          elapsedSeconds: 37,
        }),
        // Item exists but the queue still lists it (race between ops): grey until the queue drops it.
        user(taken, 3, 'And then lint, please.'),
      ],
      {
        queue: [
          sampleQueuedPrompt({
            messageUuid: taken,
            text: { text: 'And then lint, please.', truncated: null },
          }),
          sampleQueuedPrompt({
            messageUuid: sampleUuid(2091),
            text: { text: 'Finally commit.', truncated: null },
          }),
          sampleQueuedPrompt({
            messageUuid: sampleUuid(2092),
            text: { text: 'Stop after the commit.', truncated: null },
            state: 'sending',
          }),
        ],
      },
    ),
  };
}

/** Blob ids of the media demo; the playground has no blob server (`demoImageSource`). */
export const DEMO_IMAGE_BLOBS = {
  screenshot: sampleBlobId(41),
  second: sampleBlobId(42),
  page: sampleBlobId(43),
} as const;

/** WP-63: the screenshots of the compact demo (a burst of Read results). */
const DEMO_SHOT_BLOBS = [44, 45, 46, 47, 48, 49].map((n) => sampleBlobId(n));

const DEMO_IMAGES: Readonly<Record<string, { width: number; height: number; label: string; hue: number }>> = {
  [DEMO_IMAGE_BLOBS.screenshot]: { width: 1568, height: 882, label: 'Screenshot 1568 × 882', hue: 215 },
  [DEMO_IMAGE_BLOBS.second]: { width: 600, height: 900, label: 'Portrait 600 × 900', hue: 150 },
  [DEMO_IMAGE_BLOBS.page]: { width: 2400, height: 1500, label: 'Browser screenshot 2400 × 1500', hue: 280 },
  ...Object.fromEntries(
    DEMO_SHOT_BLOBS.map((blobId, i) => [
      blobId,
      { width: 1280, height: 800, label: `E2E step ${String(i + 1)}`, hue: 20 + i * 45 },
    ]),
  ),
};

/** A generated SVG as `data:` URL for the demo blobs (CSP `img-src data:`), else null. */
export function demoImageSource(blobId: string): string | null {
  const image = DEMO_IMAGES[blobId];
  if (image === undefined) return null;
  const { width, height, label, hue } = image;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}">`,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${String(hue)} 65% 55%)"/><stop offset="1" stop-color="hsl(${String(hue + 50)} 60% 30%)"/></linearGradient></defs>`,
    '<rect width="100%" height="100%" fill="url(#g)"/>',
    `<rect x="4%" y="6%" width="92%" height="10%" rx="12" fill="rgba(255,255,255,0.25)"/>`,
    `<text x="50%" y="55%" font-family="sans-serif" font-size="${String(Math.round(height / 12))}" fill="white" text-anchor="middle">${label}</text>`,
    '</svg>',
  ].join('');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const MEDIA_ANSWER = [
  'The header wraps because the CLI version badge has no `whitespace-nowrap`.',
  '',
  'Your settings live in C:\\Users\\user\\.claude\\settings.json, the plan in',
  'C:\\Users\\user\\.claude\\plans\\header-fix.md and the build output in D:\\work\\parallax\\dist\\_assets\\.',
  'Escapes outside paths still work: \\*not bold\\* and snake\\_case.',
].join('\n');

/** Images (attachments + tool result → lightbox), console handoff rows, Windows paths (V2-12). */
function mediaSession(): DemoSession {
  const entryId = DEMO_ENTRIES.media;
  const screenshot = sampleBlobRef({
    blobId: DEMO_IMAGE_BLOBS.screenshot,
    name: 'Screenshot 2026-10-16 141502.png',
    width: 1568,
    height: 882,
  });
  const second = sampleBlobRef({
    blobId: DEMO_IMAGE_BLOBS.second,
    name: 'mobile.png',
    width: 600,
    height: 900,
  });
  const page = sampleBlobRef({ blobId: DEMO_IMAGE_BLOBS.page, name: null, width: 2400, height: 1500 });
  const items: TranscriptItem[] = [
    user('px:media:prompt', 1, 'Why does the header wrap? Two screenshots attached.', {
      attachments: [screenshot, second],
    }),
    tool('msg_media', 0, 2, {
      toolName: 'mcp__chrome-devtools__take_screenshot',
      input: { fullPage: false, format: 'png' },
      result: {
        isError: false,
        content: [
          { type: 'text', text: { text: 'Took a screenshot of the current page.', truncated: null } },
          { type: 'image', image: page },
        ],
        structured: null,
        structuredTruncated: null,
        at: sampleTime(2),
      },
    }),
    sampleItems.assistantText({
      id: 'msg_media2:0',
      messageId: 'msg_media2',
      blockIndex: 0,
      order: 3,
      text: MEDIA_ANSWER,
    }),
    sampleSystemItems.handoff({
      id: sampleUuid(2100),
      order: 4,
      at: sampleTime(4),
      phase: 'external',
      importedItems: 0,
    }),
    sampleSystemItems.handoff({
      id: sampleUuid(2101),
      order: 5,
      at: sampleTime(600),
      phase: 'returned',
      importedItems: 3,
    }),
    sampleSystemItems.handoff({
      id: sampleUuid(2102),
      order: 6,
      at: sampleTime(900),
      phase: 'external',
      importedItems: 0,
    }),
    sampleSystemItems.handoff({
      id: sampleUuid(2103),
      order: 7,
      at: sampleTime(1200),
      phase: 'returned',
      importedItems: 0,
    }),
    // V4-07: a pasted log – long user messages start collapsed.
    user(
      'px:media:log',
      8,
      [
        ...Array.from({ length: 40 }, (_, i) => `[build] step ${String(i + 1)} of 40 ----------`),
        '',
        'what is broken?',
      ].join('\n'),
    ),
  ];
  return { summary: summaryOf(entryId, 'Images and handoff'), snapshot: snapshotOf(entryId, items) };
}

/**
 * WP-63 §1.5: a long work session as the user reported it – runs of thinking + Bash between
 * sentences to the user (one run with a failing command), a burst of screenshots (gallery), a
 * hidden limit warning (§1.2) and a group that is still running at the end.
 */
function compactSession(): DemoSession {
  const entryId = DEMO_ENTRIES.compact;
  const order = counter();
  const items: TranscriptItem[] = [];
  let message = 0;
  const think = (text: string) => {
    const messageId = `msg_compact_${String(++message)}`;
    const at = order();
    items.push(
      sampleItems.thinking({
        id: `${messageId}:0`,
        messageId,
        blockIndex: 0,
        order: at,
        at: sampleTime(at * 7),
        text: { text, truncated: null },
      }),
    );
  };
  const bash = (command: string, outcome: 'ok' | 'fail' | 'running' = 'ok') => {
    const messageId = `msg_compact_${String(++message)}`;
    const at = order();
    items.push(
      tool(messageId, 0, at, {
        toolName: 'Bash',
        input: { command, description: command },
        at: sampleTime(at * 7),
        status: outcome === 'running' ? 'running' : outcome === 'fail' ? 'error' : 'done',
        result:
          outcome === 'running'
            ? null
            : textResult(outcome === 'fail' ? 'Error: 1 test failed (login.spec.ts:42)' : `ok: ${command}`, {
                isError: outcome === 'fail',
                at: sampleTime(at * 7 + 5),
              }),
      }),
    );
  };
  const say = (text: string) => {
    const messageId = `msg_compact_${String(++message)}`;
    const at = order();
    items.push(
      sampleItems.assistantText({
        id: `${messageId}:0`,
        messageId,
        blockIndex: 0,
        order: at,
        at: sampleTime(at * 7),
        text,
      }),
    );
  };

  items.push(user('px:compact:prompt', order(), 'Fix the flaky login E2E test and show me the screenshots.'));
  const commands = [
    'pnpm install --frozen-lockfile',
    'pnpm exec playwright test e2e/login.spec.ts',
    'git log --oneline -5 -- e2e/login.spec.ts',
    'pnpm exec playwright test e2e/login.spec.ts --repeat-each=5',
    'pnpm exec eslint e2e/login.spec.ts',
  ];
  for (const [i, command] of commands.entries()) {
    think(`Step ${String(i + 1)}: ${command}.`);
    bash(command, i === 3 ? 'fail' : 'ok');
  }
  // Older logs still hold limit warnings: hidden, they do not split the run (§1.2).
  items.push(
    sampleSystemItems.rate_limit({
      id: sampleUuid(2120),
      order: order(),
      info: { ...sampleSystemItems.rate_limit().info, status: 'allowed_warning' },
    }),
  );
  think('The test waits for a fixed 500 ms – replace that with an expectation.');
  bash('pnpm exec playwright test e2e/login.spec.ts --repeat-each=20');
  say('The flake came from a fixed timeout; it now waits for the redirect. Here are the screenshots:');
  for (const [i, blobId] of DEMO_SHOT_BLOBS.entries()) {
    const messageId = `msg_compact_${String(++message)}`;
    const at = order();
    items.push(
      tool(messageId, 0, at, {
        toolName: 'Read',
        input: { file_path: `D:\\work\\app\\test-results\\login-step-${String(i + 1)}.png` },
        at: sampleTime(at * 7),
        result: {
          isError: false,
          content: [
            {
              type: 'image',
              image: sampleBlobRef({
                blobId,
                name: `login-step-${String(i + 1)}.png`,
                width: 1280,
                height: 800,
              }),
            },
          ],
          structured: null,
          structuredTruncated: null,
          at: sampleTime(at * 7 + 2),
        },
      }),
    );
  }
  say('All six steps look right. I will run the whole suite once more.');
  // WP-72: messages not typed by the user – collapsed lines with their origin and a preview.
  items.push(
    user(
      'px:compact:peer',
      order(),
      [
        'Another Claude session sent a message while you were working:',
        '<agent-message from="a3f1c2d4e5b6a7c8">',
        'The login fixture now seeds a second user – run the suite against both.',
        '</agent-message>',
      ].join('\n'),
      { origin: 'other', originKind: 'peer', priority: null },
    ),
  );
  say('Noted – the suite runs against both users.');
  items.push(
    user(
      'px:compact:notification',
      order(),
      [
        '[SYSTEM NOTIFICATION - NOT USER INPUT]',
        'This is an automated background-task event, NOT a message from the user.',
        'The background type check finished without errors.',
      ].join('\n'),
      { origin: 'other', originKind: 'task-notification', priority: null },
    ),
  );
  think('Full run, then the build.');
  bash('pnpm exec playwright test');
  bash('pnpm build', 'running');
  return {
    summary: summaryOf(entryId, 'Compact transcript', { status: sampleStatusFacts({ runState: 'working' }) }),
    snapshot: snapshotOf(entryId, items),
  };
}

function streamingSession(): DemoSession {
  const entryId = DEMO_ENTRIES.streaming;
  return {
    summary: summaryOf(entryId, 'Streaming', { status: sampleStatusFacts({ runState: 'working' }) }),
    snapshot: snapshotOf(entryId, []),
  };
}

/**
 * WP-55: every kind of file reference (cwd D:\work\sample, the FakeHost file table): text and
 * inline code (verified), Markdown links, the negative cases (UNC, device, web URL, code block),
 * tool cards with their file, agent cards running (Stop, output file) and stopped.
 */
export const FILE_REFS_MARKDOWN = [
  'Changed src/main.ts:26 and docs/guide.md#L3 – the overview is D:\\work\\sample\\README.md.',
  'Git Bash: /d/work/sample/logs/build.log · file URL: file:///D:/work/sample/docs/spec.pdf',
  'Missing (stays text after the check): D:\\work\\sample\\missing.md · outside the roots (refused): D:\\private\\secret.txt',
  '',
  'Spaces (V4-01): D:\\private\\Mein Ordner\\notes.md (refused as a whole), `D:\\work\\sample\\Mein Ordner\\My File.txt` (one code span), the folder D:\\work\\sample\\Projekt mit Leerzeichen (no prefix piece), D:\\work\\sample\\README.md and c.md (two words).',
  '',
  'Never a link: \\\\server\\share\\notes.md, \\\\?\\C:\\secret.txt, file://server/share/x.md, https://example.com/src/main.ts, foo@example.com, and/or 1.5/2.0.',
  '',
  'Links: [the guide](docs/guide.md), [main at line 26](src/main.ts#L26), [UNC link](file://server/share/x.md); inline code `src/main.ts:26` and `pnpm exec vitest run src/main.ts`.',
  '',
  '```ts',
  "import { main } from 'src/main.ts'; // code blocks stay code",
  '```',
].join('\n');

function filesSession(now: number): DemoSession {
  const entryId = DEMO_ENTRIES.files;
  const order = counter();
  const outputFile = 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_01.output';
  const items: TranscriptItem[] = [
    user('px:files:prompt', order(), 'Show me every kind of file reference.'),
    sampleItems.assistantText({
      id: 'msg_files1:0',
      messageId: 'msg_files1',
      blockIndex: 0,
      order: order(),
      text: FILE_REFS_MARKDOWN,
    }),
    tool('msg_files2', 0, order(), {
      toolName: 'Read',
      input: { file_path: 'D:\\work\\sample\\README.md', offset: 3, limit: 10 },
      result: textResult('     3\tA sample project.\n     4\t'),
    }),
    tool('msg_files2', 1, order(), {
      toolName: 'Edit',
      input: { file_path: 'src\\main.ts', old_string: 'run()', new_string: 'run(options)' },
      result: textResult('The file src\\main.ts has been updated successfully.', {
        structured: {
          structuredPatch: [
            {
              oldStart: 24,
              oldLines: 3,
              newStart: 24,
              newLines: 3,
              lines: [' export function main() {', ' // entry', '-  run()', '+  run(options)'],
            },
          ],
        },
      }),
    }),
    tool('msg_files2', 2, order(), {
      toolName: 'Write',
      input: { file_path: 'D:\\work\\sample\\docs\\new.md', content: '# New\n' },
      result: textResult('File created successfully.'),
    }),
    tool('msg_files2', 3, order(), {
      toolName: 'NotebookEdit',
      input: {
        notebook_path: 'D:\\work\\sample\\docs\\analysis.ipynb',
        new_source: 'print(1)',
        edit_mode: 'replace',
      },
      result: textResult('Updated cell 2.'),
    }),
    tool('msg_files2', 4, order(), {
      toolName: 'Glob',
      input: { pattern: '**/*.md' },
      result: textResult('D:\\work\\sample\\README.md\nD:\\work\\sample\\docs\\guide.md', {
        structured: {
          mode: 'files_with_matches',
          filenames: ['D:\\work\\sample\\README.md', 'D:\\work\\sample\\docs\\guide.md'],
          numFiles: 2,
        },
      }),
    }),
    tool('msg_files2', 5, order(), {
      toolName: 'Grep',
      input: { pattern: 'main', output_mode: 'content' },
      result: textResult(
        'src/main.ts:24:export function main() {\nsrc/main.ts:26:  run(options)\ndocs/guide.md:3:Call main().',
      ),
    }),
    tool('msg_files3', 0, order(), {
      toolName: 'Agent',
      toolUseId: 'toolu_files_agent_running',
      input: {
        description: 'Scan the docs',
        subagent_type: 'Explore',
        prompt: 'Scan docs/ for broken links.',
      },
      status: 'background',
      result: textResult('Async agent launched successfully.', {
        structured: { isAsync: true, status: 'async_launched' },
      }),
      task: {
        taskId: 'task_files_scan',
        taskType: 'local_agent',
        status: 'running',
        description: 'Scan the docs',
        subagentType: 'Explore',
        isBackgrounded: true,
        summary: 'Checked 4 of 9 files, one broken link in docs/guide.md',
        usage: { totalTokens: 8_400, toolUses: 5, durationMs: 21_000 },
        startedAt: new Date(now - 21_000).toISOString(),
        endedAt: null,
        outputFile,
        activity: null,
        activityAt: null,
      },
    }),
    tool('msg_files3', 1, order(), {
      toolName: 'Agent',
      toolUseId: 'toolu_files_agent_stopped',
      input: {
        description: 'Rewrite the guide',
        subagent_type: 'general-purpose',
        prompt: 'Rewrite docs/guide.md.',
      },
      status: 'interrupted',
      result: null,
      task: {
        taskId: 'task_files_rewrite',
        taskType: 'local_agent',
        status: 'stopped',
        description: 'Rewrite the guide',
        subagentType: 'general-purpose',
        isBackgrounded: true,
        summary: 'Stopped after the first section',
        usage: { totalTokens: 3_100, toolUses: 2, durationMs: 9_000 },
        startedAt: sampleTime(2),
        endedAt: sampleTime(11),
        outputFile,
        activity: null,
        activityAt: null,
      },
    }),
    sampleSystemItems.task_notification({ id: sampleUuid(2201), order: order(), at: sampleTime(40) }),
    tool('msg_files4', 0, order(), {
      toolName: 'ExitPlanMode',
      input: {
        plan: '# Plan\n\n1. Fix the link in docs/guide.md',
        planFilePath: 'C:\\Users\\user\\.claude\\plans\\sample.md',
      },
      status: 'done',
      result: textResult('User approved the plan.'),
    }),
    // WP-129: what Claude hands to the user – files, a published page, a notification.
    tool('msg_files5', 0, order(), {
      toolName: 'SendUserFile',
      input: {
        files: [
          'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\scratchpad\\report.html',
          'D:\\work\\sample\\assets\\diagram.png',
        ],
        caption: 'The report as a page, with the diagram of the build.',
        status: 'normal',
        display: 'render',
      },
      result: textResult(
        [
          '2 files delivered to user.',
          '  C:\\Users\\user\\AppData\\Local\\Temp\\claude\\scratchpad\\report.html \u2192 file_uuid: 00000000-0000-4000-8000-000000000001',
          '  D:\\work\\sample\\assets\\diagram.png \u2192 file_uuid: 00000000-0000-4000-8000-000000000002',
        ].join('\n'),
      ),
    }),
    tool('msg_files5', 1, order(), {
      toolName: 'Artifact',
      input: {
        file_path: 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\scratchpad\\report.html',
        title: 'Build report',
        icon: 'chart',
      },
      result: textResult(
        'Published C:\\Users\\user\\AppData\\Local\\Temp\\claude\\scratchpad\\report.html to https://claude.ai/artifact/sample-report',
      ),
    }),
    tool('msg_files5', 2, order(), {
      toolName: 'PushNotification',
      input: { message: 'The build report is ready.', status: 'proactive' },
      result: textResult('Notification sent.'),
    }),
    // WP-131: the findings of a code review.
    tool('msg_files5', 3, order(), {
      toolName: 'ReportFindings',
      input: {
        level: 'high',
        findings: [
          {
            file: 'src/queue.ts',
            line: 42,
            summary: 'The queue drops a prompt when two windows send at the same time.',
            short_summary: 'Concurrent sends drop a prompt',
            failure_scenario: 'Two windows send within 5 ms → the second prompt is lost.',
            category: 'correctness',
            severity: 'important',
            verdict: 'CONFIRMED',
          },
          {
            file: 'docs/guide.md',
            line: 3,
            summary: 'The guide names an old command.',
            failure_scenario: 'A reader copies the command and gets "unknown command".',
            category: 'docs',
            severity: 'nit',
            verdict: 'PLAUSIBLE',
          },
        ],
      },
      result: textResult('2 findings reported.'),
    }),
  ];
  return { summary: summaryOf(entryId, 'File references'), snapshot: snapshotOf(entryId, items) };
}

/** All demo sessions (built once per scenario start). */
export function demoSessions(now: number): DemoSession[] {
  return [
    overviewSession(),
    streamingSession(),
    largeSession(),
    systemSession(),
    planSession(),
    subagentSession(now),
    longSession(),
    securitySession(),
    queueSession(),
    mediaSession(),
    filesSession(now),
    compactSession(),
  ];
}
