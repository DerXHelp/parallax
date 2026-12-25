import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, STANDARD_PROFILE_ID } from '@shared/common';
import { makeError } from '@shared/errors';
import {
  parseCommandResult,
  parseServerMessage,
  type Command,
  type CommandName,
  type CommandResult,
  type ServerMessage,
} from '@shared/protocol';
import type { HostState } from '@shared/model';
import type { ScheduleInput } from '@shared/schedules';
import {
  SAMPLE_IDS,
  SAMPLE_TIME,
  sampleDecisions,
  sampleDetail,
  sampleFileInfo,
  sampleHostState,
  sampleId,
  sampleClientHello,
  sampleItems,
  sampleModelOption,
  samplePlanReview,
  sampleProfileSummary,
  sampleSchedule,
  sampleScheduleRun,
  sampleSessionSnapshot,
  sampleSummary,
  sampleSystemItems,
  sampleTime,
} from '@shared/samples';
import { SHOWCASE_FILES } from '@web/playground/showcase/files';
import {
  FAKE_FILE_PATHS,
  FAKE_FILE_ROOT,
  FAKE_LOG_LINES,
  FAKE_PLAN_TEXTS,
  FakeHost,
  fakeFileTable,
  fakeReviewQuote,
} from './fake-host';
import { createMemoryTransport } from './transport';

const ENTRY = SAMPLE_IDS.entry;

function connect(transport: ReturnType<typeof createMemoryTransport>) {
  const received: ServerMessage[] = [];
  transport.connect(
    (text) => {
      const parsed = parseServerMessage(text);
      if (parsed.ok === true) received.push(parsed.message);
    },
    () => undefined,
  );
  return received;
}

function command(transport: ReturnType<typeof createMemoryTransport>, cmd: Command, cmdId: string): void {
  transport.send(JSON.stringify({ type: 'cmd', cmdId, cmd }));
}

function ackOf(received: readonly ServerMessage[], cmdId: string) {
  return received.find((message) => message.type === 'ack' && message.cmdId === cmdId);
}

afterEach(() => {
  vi.useRealTimers();
});

describe('FakeHost defaults for WP-15/16 demos (R1W-22)', () => {
  it('decision.respond resolves the decision and writes the outcome into the gating tool_call', () => {
    const transport = createMemoryTransport();
    const decision = sampleDecisions.plan();
    const toolCall = sampleItems.toolCall({
      toolUseId: decision.toolUseId,
      toolName: 'ExitPlanMode',
      status: 'awaiting_decision',
      result: null,
      decision: { decisionId: decision.id, kind: 'plan', planVersion: 1, outcome: null },
    });
    const host = new FakeHost({
      transport,
      sessions: [sampleSessionSnapshot({ items: [toolCall], decisions: [decision] })],
    });
    connect(transport);
    command(
      transport,
      {
        name: 'decision.respond',
        entryId: ENTRY,
        decisionId: decision.id,
        response: { kind: 'plan', response: { behavior: 'approve', mode: 'default', editedPlan: null } },
      },
      SAMPLE_IDS.cmdId,
    );
    const view = host.view(ENTRY);
    expect(view?.decisions).toEqual([]);
    expect(view?.items[0]).toMatchObject({
      kind: 'tool_call',
      status: 'done',
      decision: {
        decisionId: decision.id,
        outcome: { type: 'plan_approved', mode: 'default', edited: false },
      },
    });
    host.dispose();
  });

  it('session.interrupt aborts a running stream (aborted, not streaming)', () => {
    vi.useFakeTimers();
    const transport = createMemoryTransport();
    const host = new FakeHost({ transport, sessions: [sampleSessionSnapshot({ items: [] })] });
    connect(transport);
    const item = sampleItems.assistantText({ id: 'live:0', order: 1, text: '', streaming: true });
    host.streamAssistantText(ENTRY, { item, text: 'abcdefghijkl', chunkSize: 3, intervalMs: 10 });
    vi.advanceTimersByTime(25);
    command(transport, { name: 'session.interrupt', entryId: ENTRY }, SAMPLE_IDS.cmdId);
    expect(host.view(ENTRY)?.items[0]).toMatchObject({ text: 'abcdef', streaming: false, aborted: true });
    vi.advanceTimersByTime(100);
    expect(host.view(ENTRY)?.items[0]).toMatchObject({ text: 'abcdef' });
    host.dispose();
  });

  it('transcript.loadEarlier serves the items before the oldest loaded one', () => {
    const transport = createMemoryTransport();
    const count = LIMITS.snapshotItems + 3;
    const items = Array.from({ length: count }, (_, i) =>
      sampleItems.userMessage({ id: `u${String(i + 1)}`, order: i + 1 }),
    );
    const host = new FakeHost({ transport, sessions: [sampleSessionSnapshot({ items })] });
    const received = connect(transport);
    transport.send(JSON.stringify({ type: 'subscribe', entryId: ENTRY }));
    const snapshot = received.find((message) => message.type === 'session.snapshot');
    expect(snapshot).toMatchObject({ hasEarlier: true });
    command(
      transport,
      {
        name: 'transcript.loadEarlier',
        entryId: ENTRY,
        conversationId: SAMPLE_IDS.conversation,
        beforeOrder: 4,
        limit: 2,
      },
      SAMPLE_IDS.cmdId,
    );
    expect(ackOf(received, SAMPLE_IDS.cmdId)).toMatchObject({
      ok: true,
      result: { items: [{ id: 'u2' }, { id: 'u3' }], hasEarlier: true },
    });
    host.dispose();
  });
});

describe('FakeHost Phase 3 commands (WP-54)', () => {
  function setup(options: Partial<ConstructorParameters<typeof FakeHost>[0]> = {}) {
    const transport = createMemoryTransport();
    const host = new FakeHost({ transport, sessions: [sampleSessionSnapshot()], ...options });
    const received = connect(transport);
    let next = 0;
    const run = (cmd: Command) => {
      const cmdId = `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
      command(transport, cmd, cmdId);
      return ackOf(received, cmdId);
    };
    return { host, received, transport, run };
  }

  it('file.stat answers from the table; missing below the root, refused outside, rejected for UNC', () => {
    const { host, run } = setup();
    expect(run({ name: 'file.stat', entryId: ENTRY, path: FAKE_FILE_PATHS.readme })).toMatchObject({
      ok: true,
      result: { file: { path: FAKE_FILE_PATHS.readme, kind: 'markdown', previewable: true, access: 'cwd' } },
    });
    // Case-insensitive lookup, the answer keeps the requested spelling.
    const lower = FAKE_FILE_PATHS.main.toLowerCase();
    expect(run({ name: 'file.stat', entryId: ENTRY, path: lower })).toMatchObject({
      ok: true,
      result: { file: { path: lower, kind: 'text' } },
    });
    expect(run({ name: 'file.stat', entryId: ENTRY, path: FAKE_FILE_PATHS.missing })).toMatchObject({
      ok: false,
      error: { code: 'FILE_NOT_FOUND' },
    });
    expect(run({ name: 'file.stat', entryId: ENTRY, path: FAKE_FILE_PATHS.outside })).toMatchObject({
      ok: false,
      error: { code: 'PATH_NOT_ALLOWED' },
    });
    expect(run({ name: 'file.stat', entryId: ENTRY, path: '\\\\server\\share\\a.md' })).toMatchObject({
      ok: false,
      error: { code: 'PATH_REJECTED' },
    });
    expect(
      run({ name: 'file.stat', entryId: sampleId('en', 77), path: FAKE_FILE_PATHS.readme }),
    ).toMatchObject({
      ok: false,
      error: { code: 'ENTRY_NOT_FOUND' },
    });
    host.dispose();
  });

  it('file.statMany answers every path in order, never failing the command', () => {
    const { host, run } = setup();
    const paths = [
      FAKE_FILE_PATHS.log,
      FAKE_FILE_PATHS.outside,
      FAKE_FILE_PATHS.missing,
      FAKE_FILE_PATHS.plan,
    ];
    expect(run({ name: 'file.statMany', entryId: ENTRY, paths })).toMatchObject({
      ok: true,
      result: {
        results: [
          { path: FAKE_FILE_PATHS.log, ok: true, file: { truncated: true } },
          { path: FAKE_FILE_PATHS.outside, ok: false, error: { code: 'PATH_NOT_ALLOWED' } },
          { path: FAKE_FILE_PATHS.missing, ok: false, error: { code: 'FILE_NOT_FOUND' } },
          { path: FAKE_FILE_PATHS.plan, ok: true, file: { access: 'session' } },
        ],
      },
    });
    host.dispose();
  });

  it('file.open records the call, checks kind and default-program extension, fails on the switch', () => {
    const { host, run } = setup();
    expect(
      run({
        name: 'file.open',
        entryId: ENTRY,
        path: FAKE_FILE_PATHS.main,
        target: 'editor',
        line: 12,
        col: 3,
      }),
    ).toMatchObject({ ok: true });
    expect(host.fileOpens).toEqual([
      { name: 'file.open', entryId: ENTRY, path: FAKE_FILE_PATHS.main, target: 'editor', line: 12, col: 3 },
    ]);
    expect(
      run({
        name: 'file.open',
        entryId: ENTRY,
        path: FAKE_FILE_PATHS.main,
        target: 'default',
        line: null,
        col: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'FILE_TYPE_BLOCKED' } });
    expect(
      run({
        name: 'file.open',
        entryId: ENTRY,
        path: FAKE_FILE_PATHS.folder,
        target: 'editor',
        line: null,
        col: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      run({
        name: 'file.open',
        entryId: ENTRY,
        path: FAKE_FILE_PATHS.folder,
        target: 'explorer',
        line: null,
        col: null,
      }),
    ).toMatchObject({ ok: true });
    host.fileOpenError = makeError('EDITOR_NOT_FOUND');
    expect(
      run({
        name: 'file.open',
        entryId: ENTRY,
        path: FAKE_FILE_PATHS.pdf,
        target: 'default',
        line: null,
        col: null,
      }),
    ).toMatchObject({ ok: false, error: { code: 'EDITOR_NOT_FOUND' } });
    expect(host.fileOpens.map((cmd) => cmd.target)).toEqual(['editor', 'explorer', 'default']);
    host.dispose();
  });

  it('files.session lists the index newest first; files.project lists the root relative with "/"', () => {
    const { host, run } = setup({ summaries: [sampleSummary()] });
    const session = run({ name: 'files.session', entryId: ENTRY });
    expect(session).toMatchObject({ ok: true, result: { truncated: false } });
    const files =
      session?.type === 'ack' && session.ok
        ? (parseCommandResult('files.session', session.result)?.files ?? [])
        : [];
    expect(files[0]?.path).toBe(FAKE_FILE_PATHS.main);
    const times = files.map((file) => Date.parse(file.lastAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(run({ name: 'files.project', entryId: ENTRY })).toMatchObject({
      ok: true,
      result: {
        root: FAKE_FILE_ROOT,
        source: 'git',
        files: [
          'README.md',
          'assets/diagram.png',
          'bin/tool.dat',
          'docs/guide.md',
          'docs/spec.pdf',
          'logs/build.log',
          'package.json',
          'src/main.ts',
        ],
      },
    });
    host.dispose();
  });

  it('editor.detect reports the presets and a custom executable', () => {
    const { host, run } = setup();
    expect(run({ name: 'editor.detect' })).toMatchObject({
      ok: true,
      result: { notepadpp: 'C:\\Program Files\\Notepad++\\notepad++.exe', vscode: null, custom: null },
    });
    host.hostState = {
      ...host.hostState,
      settings: {
        ...host.hostState.settings,
        editor: { preset: 'custom', executable: 'D:\\tools\\edit.exe', args: ['{file}'] },
      },
    };
    expect(run({ name: 'editor.detect' })).toMatchObject({
      ok: true,
      result: { custom: { executable: 'D:\\tools\\edit.exe', exists: true } },
    });
    host.dispose();
  });

  it('plan.list returns two versions, plan.read their texts, PLAN_NOT_FOUND otherwise', () => {
    const { host, run } = setup();
    expect(run({ name: 'plan.list', entryId: ENTRY })).toMatchObject({
      ok: true,
      result: {
        versions: [
          { version: 1, outcome: { type: 'plan_revised' } },
          { version: 2, outcome: null },
        ],
      },
    });
    expect(run({ name: 'plan.read', entryId: ENTRY, version: 1 })).toMatchObject({
      ok: true,
      result: { version: 1, text: FAKE_PLAN_TEXTS[0] },
    });
    expect(run({ name: 'plan.read', entryId: ENTRY, version: 2 })).toMatchObject({
      ok: true,
      result: { version: 2, text: FAKE_PLAN_TEXTS[1] },
    });
    expect(run({ name: 'plan.read', entryId: ENTRY, version: 3 })).toMatchObject({
      ok: false,
      error: { code: 'PLAN_NOT_FOUND' },
    });
    host.dispose();
  });

  it('WP-151: git.branches lists the session branch as current and one in another worktree', () => {
    const { host, run } = setup({
      summaries: [sampleSummary({ cwd: 'D:\\work\\sample', gitBranch: 'feature/login' })],
    });
    const ack = run({ name: 'git.branches', entryId: ENTRY });
    expect(ack).toMatchObject({ ok: true, result: { truncated: false } });
    // Valid by the contract.
    expect(
      parseCommandResult('git.branches', ack?.type === 'ack' && ack.ok ? ack.result : null),
    ).not.toBeNull();
    expect(ack).toMatchObject({
      result: {
        branches: [
          { name: 'feature/login', current: true, worktreePath: null },
          { name: 'main', current: false, worktreePath: null },
          { name: 'feature/search', current: false, worktreePath: null },
          {
            name: 'fix/typo',
            current: false,
            worktreePath: 'D:\\work\\sample\\.claude\\worktrees\\fix-typo',
          },
        ],
      },
    });
    expect(run({ name: 'git.branches', entryId: sampleId('en', 9) })).toMatchObject({
      ok: false,
      error: { code: 'ENTRY_NOT_FOUND' },
    });
    host.dispose();
  });

  it('session.stopTask reports the task as stopped and drops it from the background tasks', () => {
    const task = { ...sampleSystemItems.task_notification().task, status: 'running', endedAt: null };
    const agent = sampleItems.toolCall({ toolName: 'Agent', toolUseId: 'toolu_agent', task });
    const { host, run } = setup({
      sessions: [
        sampleSessionSnapshot({
          items: [agent],
          detail: sampleDetail({
            backgroundTasks: [
              {
                taskId: task.taskId,
                taskType: 'local_bash',
                description: 'Background command',
                subagentType: null,
                parentTaskId: null,
                ambient: false,
              },
            ],
          }),
        }),
      ],
      now: () => sampleTime(60),
    });
    expect(run({ name: 'session.stopTask', entryId: ENTRY, taskId: task.taskId })).toMatchObject({
      ok: true,
    });
    const view = host.view(ENTRY);
    expect(view?.items[0]).toMatchObject({
      task: { taskId: task.taskId, status: 'stopped', endedAt: sampleTime(60) },
    });
    expect(view?.items.at(-1)).toMatchObject({
      kind: 'system',
      event: 'task_notification',
      task: { taskId: task.taskId, status: 'stopped' },
    });
    expect(view?.detail.backgroundTasks).toEqual([]);
    expect(run({ name: 'session.stopTask', entryId: ENTRY, taskId: task.taskId })).toMatchObject({
      ok: false,
      error: { code: 'TASK_NOT_FOUND' },
    });
    host.dispose();
  });

  it('emitFileToolCall pushes a finished tool call, touches the file and updates the index', () => {
    const { host, run } = setup({ now: () => sampleTime(90) });
    const before = host.file(FAKE_FILE_PATHS.guide)?.info.mtimeMs ?? 0;
    const item = host.emitFileToolCall(ENTRY, { toolName: 'Write', path: FAKE_FILE_PATHS.guide });
    expect(host.view(ENTRY)?.items.at(-1)).toMatchObject({
      kind: 'tool_call',
      toolUseId: item.toolUseId,
      toolName: 'Write',
      status: 'done',
      input: { file_path: FAKE_FILE_PATHS.guide },
      result: { isError: false },
    });
    expect(host.file(FAKE_FILE_PATHS.guide)?.info.mtimeMs).toBe(before + 1000);
    expect(host.sessionFilesOf(ENTRY)[0]).toMatchObject({
      path: FAKE_FILE_PATHS.guide,
      ops: ['written'],
      count: 2,
      lastAt: sampleTime(90),
      lastToolUseId: item.toolUseId,
    });
    expect(run({ name: 'files.session', entryId: ENTRY })).toMatchObject({ ok: true });
    // A Read does not change the file; a NotebookEdit uses notebook_path.
    host.emitFileToolCall(ENTRY, { toolName: 'Read', path: FAKE_FILE_PATHS.readme });
    expect(host.file(FAKE_FILE_PATHS.readme)?.info.mtimeMs).toBe(sampleFileInfo().mtimeMs);
    host.emitFileToolCall(ENTRY, {
      toolName: 'NotebookEdit',
      path: 'D:\\work\\sample\\nb.ipynb',
      status: 'running',
    });
    expect(host.view(ENTRY)?.items.at(-1)).toMatchObject({
      input: { notebook_path: 'D:\\work\\sample\\nb.ipynb' },
      status: 'running',
      result: null,
    });
    host.dispose();
  });

  it('touchFile changes mtime and text; fileText serves the table texts', () => {
    const { host } = setup();
    expect(host.fileText(FAKE_FILE_PATHS.readme)).toContain('# Sample project');
    expect(host.fileText(FAKE_FILE_PATHS.log)?.split('\n')).toHaveLength(FAKE_LOG_LINES);
    expect(host.fileText(FAKE_FILE_PATHS.image)).toBeNull();
    const info = host.touchFile(FAKE_FILE_PATHS.main, { text: 'ä' });
    expect(info).toMatchObject({ bytes: 2, mtimeMs: sampleFileInfo().mtimeMs + 1000 });
    expect(host.fileText(FAKE_FILE_PATHS.main)).toBe('ä');
    expect(host.touchFile(FAKE_FILE_PATHS.missing)).toBeNull();
    host.dispose();
  });

  it('the table carries the README showcase files with their texts and times (WP-68)', () => {
    const { host } = setup();
    const table = fakeFileTable();
    for (const file of SHOWCASE_FILES) {
      expect(host.fileText(file.path), file.path).toBe(file.text);
      const info = table.find((candidate) => candidate.info.path === file.path)?.info;
      expect(info, file.path).toMatchObject({ kind: file.kind, mtimeMs: file.mtimeMs, previewable: true });
    }
    // The sample files stay ahead of the showcase files.
    expect(table.slice(0, -SHOWCASE_FILES.length).map((file) => file.info.path)).toContain(
      FAKE_FILE_PATHS.readme,
    );
    host.dispose();
  });
});

describe('FakeHost session.remove (WP-63 §1.3)', () => {
  it('like the hub: summary.remove for all, session.unavailable for the subscriber, then ENTRY_NOT_FOUND', () => {
    const transport = createMemoryTransport();
    const host = new FakeHost({
      transport,
      summaries: [sampleSummary()],
      sessions: [sampleSessionSnapshot()],
    });
    const received = connect(transport);
    transport.send(JSON.stringify(sampleClientHello()));
    transport.send(JSON.stringify({ type: 'subscribe', entryId: ENTRY }));
    command(transport, { name: 'session.remove', entryId: ENTRY }, SAMPLE_IDS.cmdId);
    expect(ackOf(received, SAMPLE_IDS.cmdId)).toMatchObject({ ok: true, result: {} });
    expect(parseCommandResult('session.remove', {})).toEqual({});
    expect(received).toContainEqual({ type: 'summary.remove', entryId: ENTRY });
    expect(received).toContainEqual({
      type: 'session.unavailable',
      entryId: ENTRY,
      error: makeError('ENTRY_NOT_FOUND'),
    });
    expect(host.view(ENTRY)).toBeNull();

    const again = '00000000-0000-4000-8000-000000000099';
    command(transport, { name: 'session.remove', entryId: ENTRY }, again);
    expect(ackOf(received, again)).toMatchObject({ ok: false, error: { code: 'ENTRY_NOT_FOUND' } });
    host.dispose();
  });
});

describe('FakeHost on a Linux computer (WP-104)', () => {
  it('checks and compares files with POSIX rules and reports Linux shells', () => {
    const transport = createMemoryTransport();
    const host = new FakeHost({
      transport,
      hostState: sampleHostState({ platform: 'linux' }),
      summaries: [sampleSummary({ cwd: '/home/alice/work' })],
    });
    host.setFile({ info: sampleFileInfo({ path: '/home/alice/work/A.md' }), text: () => 'a' });
    expect(host.statFile(ENTRY, '/home/alice/work/A.md').ok).toBe(true);
    expect(host.statFile(ENTRY, '/home/alice/work/a.md')).toMatchObject({
      ok: false,
      error: { code: 'FILE_NOT_FOUND' },
    });
    expect(host.statFile(ENTRY, '/etc/passwd')).toMatchObject({
      ok: false,
      error: { code: 'PATH_NOT_ALLOWED' },
    });
    expect(host.statFile(ENTRY, 'D:\\work\\a.md')).toMatchObject({
      ok: false,
      error: { code: 'PATH_REJECTED' },
    });
    const received = connect(transport);
    transport.send(JSON.stringify(sampleClientHello()));
    command(transport, { name: 'shell.detect' }, SAMPLE_IDS.cmdId);
    expect(ackOf(received, SAMPLE_IDS.cmdId)).toMatchObject({
      ok: true,
      result: { gitDir: null, shells: ['login', 'bash', 'zsh'] },
    });
  });
});

describe('FakeHost plan review (WP-141)', () => {
  const plan = sampleDecisions.plan({ plan: '# Plan\n\nIntro text.\n\n1. Create `hello.txt`\n2. Commit it' });

  function start(): { host: FakeHost; received: ServerMessage[]; run: (cmd: Command) => unknown } {
    vi.useFakeTimers();
    const transport = createMemoryTransport();
    const host = new FakeHost({ transport, sessions: [sampleSessionSnapshot({ decisions: [plan] })] });
    host.planReviewDelayMs = 100;
    const received = connect(transport);
    const run = (cmd: Command) => {
      const cmdId = crypto.randomUUID();
      command(transport, cmd, cmdId);
      return ackOf(received, cmdId);
    };
    return { host, received, run };
  }

  function reviewOf(host: FakeHost) {
    const decision = host.view(ENTRY)?.decisions.find((candidate) => candidate.id === plan.id);
    return decision?.kind === 'plan' ? decision.review : undefined;
  }

  const review = { name: 'decision.reviewPlan', entryId: ENTRY, decisionId: plan.id } as const;

  it('runs a review: running at once, then two findings from the plan in the asked language', () => {
    const { host, run } = start();
    expect(run({ ...review, model: 'opus', language: 'de' })).toMatchObject({ ok: true });
    expect(reviewOf(host)).toMatchObject({ state: 'running', model: 'opus', findings: [], finishedAt: null });
    expect(run({ ...review, model: null, language: 'de' })).toMatchObject({
      ok: false,
      error: { code: 'PLAN_REVIEW_BUSY' },
    });
    vi.advanceTimersByTime(100);
    const done = reviewOf(host);
    expect(done).toMatchObject({ state: 'done', model: 'opus', costUsd: 0.04 });
    expect(done?.verdict).toContain('tragfähig');
    expect(done?.findings).toEqual([
      expect.objectContaining({ id: 'rf1', severity: 'medium', quote: 'Create `hello.txt`', state: 'open' }),
      expect.objectContaining({ id: 'rf2', severity: 'low', quote: '', state: 'open' }),
    ]);
    expect(fakeReviewQuote('# T\n\n```\n- code\n```\n\nFirst paragraph.')).toBe('First paragraph.');
    host.dispose();
  });

  it('resolves findings, refuses unknown ones and other runs; a new run replaces the old one', () => {
    const { host, run } = start();
    run({ ...review, model: null, language: 'en' });
    vi.advanceTimersByTime(100);
    const first = reviewOf(host);
    expect(first?.model).toBe(sampleDetail().init?.model);
    const resolve = {
      name: 'decision.resolvePlanFinding',
      entryId: ENTRY,
      decisionId: plan.id,
      reviewId: first?.id ?? '',
    } as const;
    expect(run({ ...resolve, findingId: 'rf2', state: 'dismissed' })).toMatchObject({ ok: true });
    expect(reviewOf(host)?.findings.map((finding) => finding.state)).toEqual(['open', 'dismissed']);
    expect(run({ ...resolve, findingId: 'rf9', state: 'adopted' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', params: { reason: 'unknown_finding' } },
    });
    expect(run({ ...resolve, reviewId: 'rv_other', findingId: 'rf1', state: 'adopted' })).toMatchObject({
      ok: false,
      error: { code: 'DECISION_OPTION_UNAVAILABLE', params: { path: 'review' } },
    });
    run({ ...review, model: 'haiku', language: 'en' });
    expect(reviewOf(host)).toMatchObject({ state: 'running', model: 'haiku' });
    expect(reviewOf(host)?.id).not.toBe(first?.id);
    host.dispose();
  });

  it('cancels a running review; a late end never overwrites it, nor an answered decision', () => {
    const { host, run } = start();
    const cancel = { name: 'decision.cancelPlanReview', entryId: ENTRY, decisionId: plan.id } as const;
    expect(run(cancel)).toMatchObject({ ok: true });
    run({ ...review, model: null, language: 'en' });
    run(cancel);
    expect(reviewOf(host)).toMatchObject({ state: 'cancelled' });
    vi.advanceTimersByTime(200);
    expect(reviewOf(host)).toMatchObject({ state: 'cancelled', findings: [] });
    run({ ...review, model: null, language: 'en' });
    run({
      name: 'decision.respond',
      entryId: ENTRY,
      decisionId: plan.id,
      response: { kind: 'plan', response: { behavior: 'approve', mode: 'default', editedPlan: null } },
    });
    vi.advanceTimersByTime(200);
    expect(host.view(ENTRY)?.decisions).toEqual([]);
    expect(run({ ...review, model: null, language: 'en' })).toMatchObject({
      ok: false,
      error: { code: 'DECISION_ALREADY_RESOLVED' },
    });
    // Like the server: cancelling is a no-op when nothing runs – also for an answered decision.
    expect(run(cancel)).toMatchObject({ ok: true });
    host.dispose();
  });

  it('cancelling without a running review is a no-op: expired, another kind, unknown', () => {
    const transport = createMemoryTransport();
    const permission = sampleDecisions.permission();
    const expired = sampleDecisions.plan({
      id: sampleId('dc', 0x141),
      state: 'expired',
      review: { ...samplePlanReview(), state: 'done' },
    });
    const host = new FakeHost({
      transport,
      sessions: [sampleSessionSnapshot({ decisions: [permission, expired] })],
    });
    const received = connect(transport);
    for (const decisionId of [expired.id, permission.id, sampleId('dc', 0x999)]) {
      const cmdId = crypto.randomUUID();
      command(transport, { name: 'decision.cancelPlanReview', entryId: ENTRY, decisionId }, cmdId);
      expect(ackOf(received, cmdId)).toMatchObject({ ok: true });
    }
    const after = host.view(ENTRY)?.decisions.find((decision) => decision.id === expired.id);
    expect(after?.kind === 'plan' ? after.review?.state : null).toBe('done');
    host.dispose();
  });

  it('levers: no findings, a failure, a run that hangs until cancelled; only plan decisions', () => {
    const { host, run } = start();
    host.planReviewResult = 'empty';
    run({ ...review, model: null, language: 'en' });
    vi.advanceTimersByTime(100);
    expect(reviewOf(host)).toMatchObject({ state: 'done', findings: [] });
    expect(reviewOf(host)?.verdict).toContain('ready');
    host.planReviewResult = 'fail';
    run({ ...review, model: null, language: 'en' });
    vi.advanceTimersByTime(100);
    expect(reviewOf(host)).toMatchObject({
      state: 'failed',
      error: { code: 'PLAN_REVIEW_FAILED', params: { reason: 'budget' } },
    });
    host.planReviewResult = 'hang';
    run({ ...review, model: null, language: 'en' });
    vi.advanceTimersByTime(60_000);
    expect(reviewOf(host)).toMatchObject({ state: 'running' });
    host.dispose();

    const transport = createMemoryTransport();
    const permission = sampleDecisions.permission();
    const other = new FakeHost({ transport, sessions: [sampleSessionSnapshot({ decisions: [permission] })] });
    const received = connect(transport);
    const cmdId = crypto.randomUUID();
    command(transport, { ...review, decisionId: permission.id, model: null, language: 'en' }, cmdId);
    expect(ackOf(received, cmdId)).toMatchObject({
      ok: false,
      error: { code: 'DECISION_OPTION_UNAVAILABLE', params: { path: 'review' } },
    });
    other.dispose();
  });
});

describe('FakeHost scheduled sessions (WP-160)', () => {
  const BYPASS_PROFILE = sampleId('pf', 2);

  function setup(hostState: Partial<HostState> = {}) {
    const transport = createMemoryTransport();
    const host = new FakeHost({
      transport,
      now: () => SAMPLE_TIME,
      hostState: sampleHostState({
        profiles: [
          sampleProfileSummary(),
          sampleProfileSummary({
            id: BYPASS_PROFILE,
            name: 'Bypass',
            builtin: false,
            isDefault: false,
            allowsBypass: true,
          }),
        ],
        ...hostState,
      }),
    });
    const received = connect(transport);
    transport.send(JSON.stringify(sampleClientHello()));
    let next = 0;
    const run = (cmd: Command) => {
      const cmdId = `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
      command(transport, cmd, cmdId);
      return ackOf(received, cmdId);
    };
    const schedules = () =>
      received.flatMap((message) => (message.type === 'host.state' ? [message.host.schedules] : [])).at(-1);
    return { host, received, run, schedules };
  }

  /** The parsed result of an ok ack (throws otherwise). */
  function resultOf<N extends CommandName>(name: N, ack: ServerMessage | undefined): CommandResult<N> {
    const result = parseCommandResult(name, ack?.type === 'ack' && ack.ok ? ack.result : null);
    if (result === null) throw new Error(`no valid ${name} result`);
    return result;
  }

  function input(p: Partial<ScheduleInput> = {}): ScheduleInput {
    return {
      name: 'Check dependencies',
      cwd: 'D:\\work\\sample',
      profileId: STANDARD_PROFILE_ID,
      prompt: 'Check the dependencies.',
      model: null,
      permissionMode: 'auto',
      worktree: null,
      recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['09:00'] },
      paused: false,
      ...p,
    };
  }

  it('schedule.save creates a plan, publishes HostState.schedules and computes nextDueAt in the host zone', () => {
    const { host, run, schedules } = setup();
    const created = run({ name: 'schedule.save', schedule: input() });
    // SAMPLE_TIME is a Thursday 08:00 UTC; no zone known → UTC.
    expect(created).toMatchObject({ ok: true, result: { nextDueAt: '2026-10-15T09:00:00.000Z' } });
    const { scheduleId } = resultOf('schedule.save', created);
    expect(schedules()).toMatchObject([
      {
        id: scheduleId,
        name: 'Check dependencies',
        promptPreview: 'Check the dependencies.',
        permissionMode: 'auto',
        paused: false,
        pausedBy: null,
        createdAt: SAMPLE_TIME,
        nextDueAt: '2026-10-15T09:00:00.000Z',
        lastRun: null,
        problems: 0,
      },
    ]);
    expect(run({ name: 'schedule.get', scheduleId })).toMatchObject({
      ok: true,
      result: { schedule: { id: scheduleId, prompt: 'Check the dependencies.' }, runs: [] },
    });
    // Editing keeps the id and never pauses (WP-167: only `schedule.setPaused` does); paused = no due time.
    expect(
      run({ name: 'schedule.save', schedule: input({ id: scheduleId, name: 'Renamed', paused: true }) }),
    ).toMatchObject({
      ok: true,
      result: { scheduleId, nextDueAt: '2026-10-15T09:00:00.000Z' },
    });
    run({ name: 'schedule.setPaused', scheduleId, paused: true });
    expect(schedules()).toMatchObject([
      { id: scheduleId, name: 'Renamed', pausedBy: 'user', nextDueAt: null },
    ]);
    expect(host.scheduleCalls.map((cmd) => cmd.name)).toEqual([
      'schedule.save',
      'schedule.get',
      'schedule.save',
      'schedule.setPaused',
    ]);
    host.dispose();

    // Europe/Berlin: 10:00 local already past 09:00 → Friday 09:00 CEST.
    const berlin = setup({ timeZone: 'Europe/Berlin' });
    expect(berlin.run({ name: 'schedule.save', schedule: input() })).toMatchObject({
      ok: true,
      result: { nextDueAt: '2026-10-16T07:00:00.000Z' },
    });
    berlin.host.dispose();
  });

  it('schedule.save checks the profile, the mode, the id and the number of plans', () => {
    const { host, run } = setup();
    const unknownProfile = sampleId('pf', 9);
    expect(run({ name: 'schedule.save', schedule: input({ profileId: unknownProfile }) })).toMatchObject({
      ok: false,
      error: { code: 'PROFILE_NOT_FOUND', params: { profileId: unknownProfile } },
    });
    expect(
      run({ name: 'schedule.save', schedule: input({ permissionMode: 'bypassPermissions' }) }),
    ).toMatchObject({
      ok: false,
      error: { code: 'MODE_NOT_ALLOWED' },
    });
    expect(
      run({
        name: 'schedule.save',
        schedule: input({ profileId: BYPASS_PROFILE, permissionMode: 'bypassPermissions' }),
      }),
    ).toMatchObject({ ok: true });
    const unknown = sampleId('sc', 99);
    expect(run({ name: 'schedule.save', schedule: input({ id: unknown }) })).toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_NOT_FOUND', params: { scheduleId: unknown } },
    });

    host.setSchedules(
      Array.from({ length: LIMITS.schedulesMax }, (_, i) => ({
        schedule: sampleSchedule({ id: sampleId('sc', i + 1) }),
      })),
    );
    expect(run({ name: 'schedule.save', schedule: input() })).toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_LIMIT_REACHED', params: { max: LIMITS.schedulesMax } },
    });
    // Editing an existing plan at the limit is fine.
    expect(run({ name: 'schedule.save', schedule: input({ id: sampleId('sc', 1) }) })).toMatchObject({
      ok: true,
    });
    expect(host.hostState.schedules).toHaveLength(LIMITS.schedulesMax);
    host.dispose();
  });

  it('unknown ids: SCHEDULE_NOT_FOUND for get, delete, setPaused, runNow and markSeen', () => {
    const { host, run } = setup();
    const scheduleId = sampleId('sc', 42);
    for (const cmd of [
      { name: 'schedule.get', scheduleId },
      { name: 'schedule.delete', scheduleId },
      { name: 'schedule.setPaused', scheduleId, paused: true },
      { name: 'schedule.runNow', scheduleId },
      { name: 'schedule.markSeen', scheduleId },
    ] satisfies Command[]) {
      expect(run(cmd)).toMatchObject({
        ok: false,
        error: { code: 'SCHEDULE_NOT_FOUND', params: { scheduleId } },
      });
    }
    host.dispose();
  });

  it('pausing drops the due time (pausedBy user), resuming computes it from now; pause all; delete', () => {
    const { host, run, schedules } = setup();
    const first = sampleSchedule();
    const second = sampleSchedule({ id: sampleId('sc', 2), name: 'Second' });
    host.setSchedules([{ schedule: first }, { schedule: second }]);
    expect(run({ name: 'schedule.setPaused', scheduleId: first.id, paused: true })).toMatchObject({
      ok: true,
      result: { nextDueAt: null },
    });
    expect(schedules()?.find((s) => s.id === first.id)).toMatchObject({
      paused: true,
      pausedBy: 'user',
      nextDueAt: null,
      updatedAt: SAMPLE_TIME,
    });
    expect(run({ name: 'schedule.setPaused', scheduleId: first.id, paused: false })).toMatchObject({
      ok: true,
      result: { nextDueAt: '2026-10-15T09:00:00.000Z' },
    });
    expect(schedules()?.find((s) => s.id === first.id)).toMatchObject({ paused: false, pausedBy: null });

    expect(run({ name: 'schedule.setAllPaused', paused: true })).toMatchObject({ ok: true, result: {} });
    expect(schedules()?.map((s) => [s.paused, s.pausedBy, s.nextDueAt])).toEqual([
      [true, 'user', null],
      [true, 'user', null],
    ]);
    run({ name: 'schedule.setAllPaused', paused: false });
    expect(schedules()?.map((s) => [s.paused, s.pausedBy, s.nextDueAt])).toEqual([
      [false, null, '2026-10-15T09:00:00.000Z'],
      [false, null, '2026-10-15T09:00:00.000Z'],
    ]);

    expect(run({ name: 'schedule.delete', scheduleId: first.id })).toMatchObject({ ok: true, result: {} });
    expect(schedules()?.map((s) => s.id)).toEqual([second.id]);
    expect(run({ name: 'schedule.delete', scheduleId: first.id })).toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_NOT_FOUND' },
    });
    host.dispose();
  });

  it('runNow starts a session marked as a run of the plan and records a manual run', () => {
    const { host, run, schedules, received } = setup();
    const plan = sampleSchedule();
    host.setSchedules([{ schedule: plan }]);
    const result = resultOf('schedule.runNow', run({ name: 'schedule.runNow', scheduleId: plan.id }));
    const summary = received
      .flatMap((message) => (message.type === 'summary.upsert' ? [message.summary] : []))
      .filter((s) => s.entryId === result.entryId)
      .at(-1);
    expect(summary).toMatchObject({
      title: plan.name,
      cwd: plan.cwd,
      scheduledRun: { scheduleId: plan.id, dueAt: SAMPLE_TIME },
    });
    expect(schedules()?.[0]?.lastRun).toMatchObject({
      outcome: 'manual',
      entryId: result.entryId,
      dueAt: SAMPLE_TIME,
      at: SAMPLE_TIME,
    });
    expect(run({ name: 'schedule.get', scheduleId: plan.id })).toMatchObject({
      ok: true,
      result: { runs: [{ outcome: 'manual', entryId: result.entryId }] },
    });
    // The prompt of the plan starts the session.
    expect(host.view(result.entryId)?.items).toMatchObject([
      { kind: 'user_message', text: { text: plan.prompt } },
    ]);
    host.dispose();
  });

  it('markSeen counts the problems so far as seen', () => {
    const { host, run, schedules } = setup();
    const plan = sampleSchedule();
    host.setSchedules([
      {
        schedule: plan,
        runs: [
          sampleScheduleRun({ id: sampleId('sr', 1), outcome: 'missed', at: sampleTime(-7200) }),
          sampleScheduleRun({
            id: sampleId('sr', 2),
            outcome: 'skipped',
            reason: 'limit',
            at: sampleTime(-3600),
          }),
        ],
      },
    ]);
    expect(schedules()?.[0]?.problems).toBe(2);
    expect(run({ name: 'schedule.markSeen', scheduleId: plan.id })).toMatchObject({ ok: true, result: {} });
    expect(schedules()?.[0]).toMatchObject({ problems: 0, problemsSeenAt: SAMPLE_TIME });
    host.dispose();
  });

  it('profile.models answers the stored catalog, null when none was fetched', () => {
    const { host, run } = setup();
    expect(run({ name: 'profile.models', profileId: STANDARD_PROFILE_ID })).toMatchObject({
      ok: true,
      result: { models: null },
    });
    host.profileModels.set(STANDARD_PROFILE_ID, [sampleModelOption()]);
    expect(run({ name: 'profile.models', profileId: STANDARD_PROFILE_ID })).toMatchObject({
      ok: true,
      result: { models: [sampleModelOption()] },
    });
    expect(host.scheduleCalls).toEqual([
      { name: 'profile.models', profileId: STANDARD_PROFILE_ID },
      { name: 'profile.models', profileId: STANDARD_PROFILE_ID },
    ]);
    host.dispose();
  });
});
