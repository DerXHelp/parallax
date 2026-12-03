import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@shared/common';
import type { SessionInitInfo, ToolCallItem } from '@shared/model';
import { POSIX_PATHS, WIN32_PATHS } from '@shared/paths';
import type { SessionOp } from '@shared/protocol';
import { SAMPLE_IDS, sampleTime } from '@shared/samples';
import { WorkDirTracker } from './workDir';

const CWD = 'D:\\work\\sample';
const WORKTREE = 'D:\\work\\sample\\.claude\\worktrees\\fix-login';

function call(toolName: string, o: Partial<ToolCallItem> & { structured?: JsonValue } = {}): ToolCallItem {
  const { structured = null, ...rest } = o;
  return {
    id: `item-${toolName}`,
    order: 1,
    at: sampleTime(),
    parentToolUseId: null,
    kind: 'tool_call',
    messageId: 'msg_1',
    blockIndex: 0,
    model: null,
    toolUseId: `toolu_${toolName}`,
    toolName,
    input: {},
    inputTruncated: null,
    inputPartial: null,
    status: 'done',
    result: { isError: false, content: [], structured, structuredTruncated: null, at: sampleTime() },
    elapsedSeconds: null,
    task: null,
    decision: null,
    permissionCheck: false,
    ...rest,
  };
}

const upsert = (item: ToolCallItem): SessionOp => ({ op: 'item.upsert', item });
const enter = (path: string, o: Partial<ToolCallItem> = {}) =>
  upsert(call('EnterWorktree', { structured: { worktreePath: path, message: 'ok' }, ...o }));
const exit = (o: Partial<ToolCallItem> = {}) => upsert(call('ExitWorktree', o));

function init(cwd: string): SessionOp {
  const info: SessionInitInfo = {
    sessionId: SAMPLE_IDS.sessionId,
    cwd,
    model: 'claude-haiku-5-5',
    permissionMode: 'default',
    apiKeySource: 'none',
    cliVersion: '2.1.300',
    tools: ['EnterWorktree', 'ExitWorktree'],
    slashCommands: [],
    terminalSlashCommands: [],
    mcpServers: [],
    skills: [],
    agents: [],
    plugins: [],
    capabilities: [],
    outputStyle: null,
    fastModeState: null,
    effort: null,
  };
  return { op: 'detail.patch', patch: { init: info } };
}

describe('WorkDirTracker (WP-130, ADR-275)', () => {
  it('EnterWorktree moves the working directory, ExitWorktree brings it back', () => {
    const tracker = new WorkDirTracker(WIN32_PATHS);
    expect(tracker.observe([enter(WORKTREE)], { cwd: CWD, workDir: null })).toEqual({
      workDir: WORKTREE,
      exiting: false,
    });
    expect(tracker.observe([exit()], { cwd: CWD, workDir: WORKTREE })).toEqual({
      workDir: null,
      exiting: false,
    });
  });

  it('each call once: a later upsert of the old EnterWorktree does not move it again', () => {
    const tracker = new WorkDirTracker(WIN32_PATHS);
    tracker.observe([enter(WORKTREE)], { cwd: CWD, workDir: null });
    tracker.observe([exit()], { cwd: CWD, workDir: WORKTREE });
    expect(tracker.observe([enter(WORKTREE)], { cwd: CWD, workDir: null })).toEqual({ exiting: false });
  });

  it('ignores failed or unfinished calls, subagents, results without a path and unsafe paths', () => {
    const tracker = new WorkDirTracker(WIN32_PATHS);
    const entry = { cwd: CWD, workDir: null };
    const result = call('EnterWorktree').result;
    if (result === null) throw new Error('result missing');
    expect(tracker.observe([enter(WORKTREE, { result: { ...result, isError: true } })], entry)).toEqual({
      exiting: false,
    });
    expect(tracker.observe([enter(WORKTREE, { status: 'running', result: null })], entry)).toEqual({
      exiting: false,
    });
    expect(tracker.observe([enter(WORKTREE, { parentToolUseId: 'toolu_agent' })], entry)).toEqual({
      exiting: false,
    });
    expect(tracker.observe([upsert(call('EnterWorktree', { toolUseId: 'toolu_x' }))], entry)).toEqual({
      exiting: false,
    });
    for (const unsafe of ['relative\\wt', '\\\\server\\share\\wt']) {
      expect(tracker.observe([enter(unsafe, { toolUseId: `toolu_${unsafe}` })], entry)).toEqual({
        exiting: false,
      });
    }
  });

  it('a worktree path equal to cwd is no working directory of its own', () => {
    const tracker = new WorkDirTracker(WIN32_PATHS);
    expect(tracker.observe([enter('d:\\WORK\\sample\\')], { cwd: CWD, workDir: WORKTREE })).toEqual({
      workDir: null,
      exiting: false,
    });
  });

  it('init back in cwd ends it (refused resume); another init folder changes nothing (Bash cd)', () => {
    const tracker = new WorkDirTracker(WIN32_PATHS);
    expect(tracker.observe([init(WORKTREE)], { cwd: CWD, workDir: WORKTREE })).toEqual({ exiting: false });
    expect(tracker.observe([init(`${CWD}\\src`)], { cwd: CWD, workDir: WORKTREE })).toEqual({
      exiting: false,
    });
    expect(tracker.observe([init(`${CWD}\\src`)], { cwd: CWD, workDir: null })).toEqual({ exiting: false });
    expect(tracker.observe([init('D:\\Work\\Sample')], { cwd: CWD, workDir: WORKTREE })).toEqual({
      workDir: null,
      exiting: false,
    });
  });

  it('an ExitWorktree under way asks to let go of the folder (only inside a worktree)', () => {
    const tracker = new WorkDirTracker(WIN32_PATHS);
    const pending = exit({ status: 'awaiting_decision', result: null });
    expect(tracker.observe([pending], { cwd: CWD, workDir: WORKTREE })).toEqual({ exiting: true });
    expect(tracker.observe([pending], { cwd: CWD, workDir: null })).toEqual({ exiting: false });
  });

  it('the call stays under way across batches until its result or the end of the turn', () => {
    const entry = { cwd: CWD, workDir: WORKTREE };
    const tracker = new WorkDirTracker(WIN32_PATHS);
    expect(tracker.observe([exit({ status: 'running', result: null })], entry)).toEqual({ exiting: true });
    // A later batch without the call (text, other tools) keeps the folder released.
    expect(tracker.observe([init(WORKTREE)], entry)).toEqual({ exiting: true });
    expect(tracker.observe([exit()], entry)).toEqual({ workDir: null, exiting: false });

    const interrupted = new WorkDirTracker(WIN32_PATHS);
    interrupted.observe([exit({ status: 'running', result: null })], entry);
    interrupted.endTurn();
    expect(interrupted.observe([], entry)).toEqual({ exiting: false });
  });

  it('POSIX: exact comparison', () => {
    const tracker = new WorkDirTracker(POSIX_PATHS);
    const entry = { cwd: '/home/user/work/sample', workDir: '/home/user/work/sample/.claude/worktrees/a' };
    expect(tracker.observe([init('/home/user/work/Sample')], entry)).toEqual({ exiting: false });
    expect(tracker.observe([init('/home/user/work/sample/')], entry)).toEqual({
      workDir: null,
      exiting: false,
    });
  });
});
