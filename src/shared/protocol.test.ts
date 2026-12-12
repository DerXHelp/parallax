import { describe, expect, it } from 'vitest';
import { LIMITS } from './common';
import { SUBAGENT_TRANSCRIPT_LIMITS } from './model';
import {
  HOST_COMMAND_NAMES,
  LOGIN_CODE_CHARS,
  PROTOCOL_VERSION,
  REMOTE_ALLOWED_COMMANDS,
  REMOTE_DENIED_COMMANDS,
  REMOTE_MANAGE_COMMANDS,
  SERVER_MESSAGE_TYPES,
  WS_CLOSE,
  clientMessageSchema,
  commandResultSchemas,
  commandSchema,
  isHostCommand,
  isRemoteAllowedCommand,
  parseClientMessage,
  parseCommandResult,
  parseServerMessage,
  serverMessageSchema,
  type ClientMessage,
  type Command,
  type ServerMessage,
} from './protocol';
import {
  SAMPLE_IDS,
  sampleClaudeInstallStatus,
  sampleClientHello,
  sampleContextBreakdown,
  sampleDecisions,
  sampleFileInfo,
  sampleFileStatResult,
  sampleFsListing,
  sampleHello,
  sampleHostState,
  sampleId,
  sampleItems,
  sampleModelOption,
  sampleOutcomes,
  samplePlanAnnotation,
  samplePlanVersionInfo,
  samplePresence,
  sampleProfile,
  sampleProfileInput,
  sampleProfileIssue,
  sampleResponses,
  sampleSchedule,
  sampleSessionFile,
  sampleSessionSnapshot,
  sampleSummary,
  sampleTime,
} from './samples';
import { scheduleInputSchema } from './schedules';

const entryId = SAMPLE_IDS.entry;

/** One valid command per name. */
const commands: Command[] = [
  { name: 'session.create', cwd: 'D:\\work\\x', prompt: { text: 'Hello', attachments: [], pastes: [] } },
  {
    name: 'session.sendPrompt',
    entryId,
    prompt: { text: 'Next', attachments: [], pastes: ['Next'] },
    priority: 'now',
  },
  {
    name: 'session.schedulePrompt',
    entryId,
    prompt: { text: 'Later', attachments: [], pastes: [] },
    when: { kind: 'at', sendAt: sampleTime(3600) },
  },
  { name: 'session.laterPrompt', entryId, laterId: sampleId('lp'), action: 'take' },
  { name: 'session.interrupt', entryId },
  { name: 'session.setModel', entryId, model: null },
  { name: 'session.setPermissionMode', entryId, mode: 'acceptEdits' },
  { name: 'session.setEffort', entryId, effort: 'high' },
  { name: 'session.setFastMode', entryId, enabled: true },
  { name: 'session.rename', entryId, title: 'My title' },
  { name: 'session.close', entryId },
  { name: 'session.resume', entryId },
  { name: 'session.setPinned', entryId, pinned: true },
  { name: 'session.setArchived', entryId, archived: false },
  {
    name: 'decision.respond',
    entryId,
    decisionId: SAMPLE_IDS.decision,
    response: sampleResponses.planApprove,
  },
  {
    name: 'transcript.loadEarlier',
    entryId,
    conversationId: SAMPLE_IDS.conversation,
    beforeOrder: 10,
    limit: 50,
  },
  { name: 'session.getContext', entryId, detail: 'full' },
  { name: 'session.refreshModels', entryId },
  { name: 'settings.update', patch: { theme: 'light' } },
  { name: 'server.shutdown' },
  // Phase 2 (WP-30 §4.6)
  { name: 'session.switchConversation', entryId, conversationId: SAMPLE_IDS.conversation },
  { name: 'session.openExternal', entryId },
  { name: 'session.openInTerminal', entryId },
  { name: 'session.reclaim', entryId },
  { name: 'session.consoleCommand', entryId },
  { name: 'session.continueAfterLimit', entryId, enabled: true },
  { name: 'profile.get', profileId: 'standard' },
  { name: 'profile.save', profile: sampleProfileInput() },
  { name: 'profile.delete', profileId: sampleId('pf', 2) },
  { name: 'profile.setDefault', profileId: sampleId('pf', 2) },
  { name: 'profile.test', profileId: 'standard' },
  { name: 'profile.validate', profile: sampleProfileInput({ id: sampleId('pf', 2) }) },
  { name: 'fs.listDirectory', path: null, showHidden: false },
  { name: 'fs.listDirectory', path: 'D:\\work', showHidden: true },
  { name: 'fs.createDirectory', parent: 'D:\\work', folderName: 'foobar' },
  // WP-97
  { name: 'session.openShell', entryId, shell: 'gitbash' },
  { name: 'shell.detect' },
  // Phase 3 (WP-50 §4.6)
  { name: 'session.stopTask', entryId, taskId: 'task_01' },
  { name: 'plan.list', entryId },
  { name: 'plan.read', entryId, version: 2 },
  // WP-93
  {
    name: 'decision.annotatePlan',
    entryId,
    decisionId: sampleId('dc', 3),
    annotations: [
      samplePlanAnnotation(),
      samplePlanAnnotation({ id: 'pa_2', kind: 'strike', comment: '' }),
      // WP-140 §4
      samplePlanAnnotation({ id: 'pa_3', kind: 'replace', comment: '', replacement: 'greeting.txt' }),
    ],
  },
  // WP-141
  { name: 'decision.reviewPlan', entryId, decisionId: sampleId('dc', 3), model: 'sonnet', language: 'de' },
  { name: 'decision.reviewPlan', entryId, decisionId: sampleId('dc', 3), model: null, language: 'en' },
  { name: 'decision.cancelPlanReview', entryId, decisionId: sampleId('dc', 3) },
  {
    name: 'decision.resolvePlanFinding',
    entryId,
    decisionId: sampleId('dc', 3),
    reviewId: 'rv_sample_1',
    findingId: 'rf1',
    state: 'adopted',
  },
  { name: 'file.stat', entryId, path: 'D:\\work\\sample\\src\\main.ts' },
  { name: 'file.statMany', entryId, paths: ['D:\\work\\sample\\a.md', 'D:\\work\\sample\\b.md'] },
  { name: 'file.open', entryId, path: 'D:\\work\\sample\\a.md', target: 'editor', line: 12, col: 3 },
  { name: 'file.open', entryId, path: 'D:\\work\\sample', target: 'explorer', line: null, col: null },
  { name: 'files.session', entryId },
  { name: 'files.project', entryId },
  { name: 'editor.detect' },
  // WP-63
  { name: 'session.remove', entryId },
  // WP-64
  { name: 'session.setRemoteControl', entryId, enabled: true },
  { name: 'session.setRemoteControl', entryId, enabled: false },
  // WP-65
  { name: 'session.backgroundTasks', entryId, toolUseId: 'toolu_01' },
  { name: 'session.backgroundTasks', entryId, toolUseId: null },
  { name: 'session.regenerateTitle', entryId },
  { name: 'link.open', url: 'https://claude.ai/code/session_01' },
  // WP-66
  { name: 'session.askSideQuestion', entryId, question: 'Why?', threadId: null },
  { name: 'session.askSideQuestion', entryId, question: 'And then?', threadId: 'px:cv:3' },
  { name: 'session.cancelSideQuestion', entryId, itemId: 'px:cv:3' },
  { name: 'session.deleteSideQuestion', entryId, threadId: 'px:cv:3' },
  { name: 'session.withdrawQueued', entryId, messageUuid: SAMPLE_IDS.messageUuid },
  // WP-67
  { name: 'session.info', entryId, section: 'status' },
  { name: 'session.info', entryId, section: 'export' },
  { name: 'session.mcpAction', entryId, server: 'docs', action: 'reconnect' },
  { name: 'session.mcpAction', entryId, server: 'docs', action: 'disable' },
  { name: 'session.reload', entryId, what: 'skills' },
  { name: 'session.reload', entryId, what: 'plugins' },
  // WP-69
  {
    name: 'session.subagentTranscript',
    entryId,
    agentId: 'a655391549dc96788',
    conversationId: null,
    offset: null,
    limit: 100,
  },
  {
    name: 'session.subagentTranscript',
    entryId,
    agentId: 'task_toolu_fake-1',
    conversationId: SAMPLE_IDS.conversation,
    offset: 40,
    limit: 200,
  },
  // WP-70
  { name: 'profile.login', profileId: 'standard' },
  { name: 'profile.loginCode', profileId: sampleId('pf', 2), code: 'abc123#fake-state' },
  { name: 'profile.loginCancel', profileId: 'standard' },
  { name: 'session.setOutputStyle', entryId, style: 'Explanatory' },
  // WP-87
  { name: 'update.check' },
  { name: 'update.prepare', version: '1.0.1' },
  { name: 'update.apply', version: '1.0.1', acceptDataLoss: false },
  { name: 'update.rollback', version: '1.0.0-rc.4', acceptDataLoss: true },
  { name: 'update.dismiss', what: 'justUpdated' },
  // WP-76
  { name: 'session.setDraft', entryId, draft: { text: 'half', pastes: [] }, baseRev: 3 },
  { name: 'session.setDraft', entryId, draft: null, baseRev: null },
  { name: 'multiHost.configure', role: 'share', port: 4713, bindAddress: '0.0.0.0' },
  { name: 'multiHost.configure', role: 'off' },
  { name: 'remoteAccess.pair' },
  { name: 'remoteAccess.pair', level: 'manage' },
  { name: 'remoteAccess.setPeerLevel', level: 'control' },
  { name: 'remoteAccess.cancelPairing' },
  { name: 'remoteAccess.unpair' },
  { name: 'remoteAccess.renewKey' },
  { name: 'remoteAccess.check' },
  { name: 'remoteAccess.events', onlyRejected: true },
  { name: 'remoteAccess.eventsSeen' },
  // WP-120
  { name: 'remoteAccess.pair', level: 'control', replace: true },
  { name: 'remoteAccess.unpair', stopWork: true },
  { name: 'remoteAccess.renewKey', stopWork: true },
  { name: 'remoteAccess.events', onlyRejected: false, onlySecurity: true },
  { name: 'remoteAccess.dismissNotice', noticeId: 'nt_0001' },
  { name: 'hosts.dismissNotice', hostId: 'computer-b' },
  { name: 'hosts.dropPending', hostId: 'computer-b' },
  { name: 'hosts.add', address: '192.0.2.20', port: 4713, code: 'ABCD-EFGH', displayName: 'Computer B' },
  { name: 'hosts.update', hostId: 'computer-b', displayName: 'Computer B2', color: 'rose' },
  { name: 'hosts.move', hostId: 'computer-b', index: 0 },
  { name: 'hosts.remove', hostId: 'computer-b' },
  { name: 'hosts.reconnect', hostId: 'computer-b' },
  // WP-110
  {
    name: 'session.create',
    cwd: 'D:\\work\\sample',
    worktree: { mode: 'new', branch: 'feature/login', baseRef: 'main' },
  },
  {
    name: 'session.create',
    cwd: 'D:\\work\\sample',
    worktree: { mode: 'existing', path: 'D:\\work\\sample\\.claude\\worktrees\\feature-login' },
  },
  { name: 'session.setUnread', entryId, unread: true },
  { name: 'git.status', entryId },
  { name: 'git.diff', entryId, scope: 'session', onlySessionFiles: true },
  { name: 'git.fileDiff', entryId, scope: 'uncommitted', path: 'src/login.ts' },
  { name: 'git.commit', entryId, message: 'Add the login form' },
  { name: 'git.commit', entryId, message: 'Only the form', paths: ['src/login.ts'] },
  { name: 'git.branchCreate', entryId, branch: 'feature/login-2', switch: true },
  { name: 'git.branchSwitch', entryId, branch: 'main' },
  { name: 'git.push', entryId },
  { name: 'worktree.list', cwd: 'D:\\work\\sample' },
  { name: 'worktree.inspect', entryId },
  { name: 'worktree.remove', entryId, deleteBranch: true, force: false, skipTeardown: false },
  {
    name: 'review.add',
    entryId,
    path: 'src/login.ts',
    side: 'new',
    line: 12,
    endLine: 13,
    quote: 'submit();',
    text: 'Why here?',
  },
  { name: 'review.update', entryId, commentId: SAMPLE_IDS.reviewComment, state: 'stale' },
  { name: 'review.remove', entryId, commentIds: [SAMPLE_IDS.reviewComment] },
  { name: 'review.markSent', entryId, commentIds: [SAMPLE_IDS.reviewComment] },
  { name: 'textQuestions.update', entryId, textQuestionId: 'tq:it_1:1', answer: 'Yes.' },
  {
    name: 'textQuestions.dismissMany',
    entryId,
    textQuestionIds: ['tq:it_1:1', 'tq:it_1:2'],
    dismissed: true,
  },
  {
    name: 'textQuestions.addPassage',
    entryId,
    itemId: 'it_1',
    quote: { quote: 'Tell me whether', prefix: '', suffix: '' },
    answer: 'Both.',
  },
  { name: 'search.query', text: 'login', includeArchived: true, includeToolOutput: false, projects: [] },
  { name: 'git.branches', entryId },
  // WP-160: scheduled sessions.
  { name: 'schedule.save', schedule: scheduleInputSchema.parse(sampleSchedule()) },
  { name: 'schedule.get', scheduleId: SAMPLE_IDS.schedule },
  { name: 'schedule.delete', scheduleId: SAMPLE_IDS.schedule },
  { name: 'schedule.setPaused', scheduleId: SAMPLE_IDS.schedule, paused: true },
  { name: 'schedule.setAllPaused', paused: false },
  { name: 'schedule.runNow', scheduleId: SAMPLE_IDS.schedule },
  { name: 'schedule.markSeen', scheduleId: SAMPLE_IDS.schedule },
  { name: 'profile.models', profileId: SAMPLE_IDS.profile },
  {
    name: 'transcript.loadAround',
    entryId,
    conversationId: SAMPLE_IDS.conversation,
    itemId: 'u1',
    around: 20,
  },
];

const clientMessages: ClientMessage[] = [
  sampleClientHello(),
  { type: 'presence', presence: samplePresence({ focused: false }) },
  { type: 'subscribe', entryId, sinceSeq: 12 },
  { type: 'subscribe', entryId },
  { type: 'unsubscribe', entryId },
  ...commands.map((cmd, i): ClientMessage => ({
    type: 'cmd',
    cmdId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    cmd,
  })),
];

const serverMessages: ServerMessage[] = [
  sampleHello(),
  { type: 'host.state', host: sampleHostState() },
  { type: 'summaries.snapshot', summaries: [sampleSummary()] },
  { type: 'summary.upsert', summary: sampleSummary({ title: 'Renamed' }) },
  { type: 'summary.remove', entryId },
  sampleSessionSnapshot({ decisions: [sampleDecisions.permission()] }),
  {
    type: 'session.ops',
    entryId,
    ops: [
      {
        seq: 6,
        at: sampleTime(6),
        op: { op: 'item.upsert', item: sampleItems.assistantText({ streaming: true, text: '' }) },
      },
      {
        seq: 7,
        at: sampleTime(7),
        op: { op: 'item.delta', itemId: sampleItems.assistantText().id, field: 'text', append: 'O' },
      },
      { seq: 8, at: sampleTime(8), op: { op: 'item.remove', itemId: 'x' } },
      {
        seq: 9,
        at: sampleTime(9),
        op: {
          op: 'conversation.reset',
          conversationId: `cv_${'2'.repeat(32)}`,
          previousConversationId: SAMPLE_IDS.conversation,
          trigger: 'clear',
          hasEarlier: false,
        },
      },
      { seq: 10, at: sampleTime(10), op: { op: 'decision.upsert', decision: sampleDecisions.question() } },
      {
        seq: 11,
        at: sampleTime(11),
        op: {
          op: 'decision.resolved',
          decisionId: SAMPLE_IDS.decision,
          outcome: sampleOutcomes.answered,
          byClientId: SAMPLE_IDS.client,
          at: sampleTime(11),
        },
      },
      {
        seq: 12,
        at: sampleTime(12),
        op: { op: 'detail.patch', patch: { promptSuggestion: 'Run the tests' } },
      },
    ],
  },
  { type: 'session.ops', entryId, ops: [] },
  { type: 'session.unavailable', entryId, error: { code: 'ENTRY_NOT_FOUND', params: {} } },
  { type: 'ack', cmdId: SAMPLE_IDS.cmdId, ok: true, result: { messageUuid: SAMPLE_IDS.messageUuid } },
  {
    type: 'ack',
    cmdId: SAMPLE_IDS.cmdId,
    ok: false,
    error: { code: 'DECISION_ALREADY_RESOLVED', params: {} },
  },
  { type: 'error', error: { code: 'INVALID_MESSAGE', params: {} }, inReplyTo: null },
  {
    type: 'notify',
    notification: {
      id: 'n1',
      kind: 'plan',
      entryId,
      title: 'Sample session',
      body: null,
      textQuestionCount: null,
      laterPrompt: null,
      delivery: 'system',
      at: sampleTime(),
      windowNotified: false,
    },
  },
  { type: 'notify.clear', entryId },
  {
    type: 'notify.schedule',
    notification: {
      id: 'sn-1',
      kind: 'skipped',
      delivery: 'in_app',
      at: sampleTime(),
      scheduleIds: [SAMPLE_IDS.schedule],
      names: ['Check dependencies'],
      count: 1,
      reason: 'previous_waiting',
      since: sampleTime(-600),
      limitUntil: null,
      limitKind: null,
      thresholdPercent: null,
      stoppedMinutes: null,
      entryId: null,
      windowNotified: false,
    },
  },
];

describe('client messages', () => {
  it.each(clientMessages.map((m) => [m.type === 'cmd' ? `cmd ${m.cmd.name}` : m.type, m] as const))(
    '%s',
    (_name, message) => {
      const parsed = parseClientMessage(JSON.stringify(message));
      expect(parsed).toEqual({ ok: true, message });
    },
  );

  it('covers every command name', () => {
    const names = commandSchema.options.map((option) => option.shape.name.value);
    expect([...new Set(commands.map((c) => c.name))].sort()).toEqual([...names].sort());
  });

  it('covers every client message type', () => {
    const types = clientMessageSchema.options.map((option) => option.shape.type.value);
    expect([...new Set(clientMessages.map((m) => m.type))].sort()).toEqual([...types].sort());
  });

  it('presence: systemNotifications is optional and additive (WP22-03)', () => {
    const older = { type: 'presence', presence: samplePresence() };
    expect(parseClientMessage(JSON.stringify(older))).toEqual({ ok: true, message: older });
    const newer = { type: 'presence', presence: samplePresence({ systemNotifications: false }) };
    expect(parseClientMessage(JSON.stringify(newer))).toEqual({ ok: true, message: newer });
    const invalid = { type: 'presence', presence: { ...samplePresence(), systemNotifications: 'no' } };
    expect(parseClientMessage(JSON.stringify(invalid)).ok).toBe(false);
  });

  it('fills command defaults (priority next, attachments [], pastes [])', () => {
    const parsed = parseClientMessage(
      JSON.stringify({
        type: 'cmd',
        cmdId: SAMPLE_IDS.cmdId,
        cmd: { name: 'session.sendPrompt', entryId, prompt: { text: 'x' } },
      }),
    );
    expect(parsed).toMatchObject({
      ok: true,
      message: { cmd: { priority: 'next', prompt: { attachments: [], pastes: [] } } },
    });
  });

  it('file.open: line/col default to null; target and positive positions are checked', () => {
    const open = (cmd: Record<string, unknown>) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: { name: 'file.open', entryId, path: 'D:\\work\\a.md', ...cmd },
        }),
      );
    expect(open({ target: 'default' })).toMatchObject({
      ok: true,
      message: { cmd: { target: 'default', line: null, col: null } },
    });
    expect(open({ target: 'browser' }).ok).toBe(false);
    expect(open({ target: 'editor', line: 0 }).ok).toBe(false);
    expect(open({ target: 'editor', path: '' }).ok).toBe(false);
  });

  it('file.statMany: 1 … LIMITS.fileStatBatchMax paths', () => {
    const statMany = (count: number) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: {
            name: 'file.statMany',
            entryId,
            paths: Array.from({ length: count }, () => 'D:\\work\\a.md'),
          },
        }),
      ).ok;
    expect(statMany(0)).toBe(false);
    expect(statMany(1)).toBe(true);
    expect(statMany(LIMITS.fileStatBatchMax)).toBe(true);
    expect(statMany(LIMITS.fileStatBatchMax + 1)).toBe(false);
  });

  it('pastes per prompt are capped (LIMITS.pastesMax) and never empty', () => {
    const prompt = (pastes: string[]) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: { name: 'session.sendPrompt', entryId, prompt: { text: 'x', pastes } },
        }),
      ).ok;
    expect(prompt(Array.from({ length: LIMITS.pastesMax }, () => 'x'))).toBe(true);
    expect(prompt(Array.from({ length: LIMITS.pastesMax + 1 }, () => 'x'))).toBe(false);
    expect(prompt([''])).toBe(false);
  });

  it('settings.update does not inject defaults into the patch', () => {
    const parsed = parseClientMessage(
      JSON.stringify({
        type: 'cmd',
        cmdId: SAMPLE_IDS.cmdId,
        cmd: { name: 'settings.update', patch: { theme: 'light' } },
      }),
    );
    expect(parsed.ok && parsed.message.type === 'cmd' ? parsed.message.cmd : null).toEqual({
      name: 'settings.update',
      patch: { theme: 'light' },
    });
  });

  it('invalid JSON → INVALID_MESSAGE without cmdId', () => {
    const parsed = parseClientMessage('{nope');
    expect(parsed).toMatchObject({ ok: false, cmdId: null, error: { code: 'INVALID_MESSAGE' } });
  });

  it('unknown client message type → INVALID_MESSAGE (client → server is strict)', () => {
    expect(parseClientMessage(JSON.stringify({ type: 'whatever' }))).toMatchObject({
      ok: false,
      cmdId: null,
      error: { code: 'INVALID_MESSAGE' },
    });
  });

  it('invalid command with a valid cmdId → VALIDATION_FAILED + cmdId + path', () => {
    const parsed = parseClientMessage(
      JSON.stringify({
        type: 'cmd',
        cmdId: SAMPLE_IDS.cmdId,
        cmd: { name: 'session.interrupt', entryId: 'en_bad' },
      }),
    );
    expect(parsed).toMatchObject({
      ok: false,
      cmdId: SAMPLE_IDS.cmdId,
      error: { code: 'VALIDATION_FAILED', params: { path: 'cmd.entryId' } },
    });
  });

  it('unknown command name with a valid cmdId → VALIDATION_FAILED', () => {
    const parsed = parseClientMessage(
      JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd: { name: 'session.fly' } }),
    );
    expect(parsed).toMatchObject({
      ok: false,
      cmdId: SAMPLE_IDS.cmdId,
      error: { code: 'VALIDATION_FAILED' },
    });
  });

  it('invalid cmdId → INVALID_MESSAGE without cmdId', () => {
    const parsed = parseClientMessage(
      JSON.stringify({ type: 'cmd', cmdId: 'nope', cmd: { name: 'server.shutdown' } }),
    );
    expect(parsed).toMatchObject({ ok: false, cmdId: null, error: { code: 'INVALID_MESSAGE' } });
  });

  it.each([
    ['empty text', { text: '' }],
    ['whitespace only', { text: '  \n ' }],
  ])('rejects an empty prompt (%s)', (_name, prompt) => {
    const parsed = parseClientMessage(
      JSON.stringify({
        type: 'cmd',
        cmdId: SAMPLE_IDS.cmdId,
        cmd: { name: 'session.sendPrompt', entryId, prompt },
      }),
    );
    expect(parsed).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('accepts an attachment-only prompt', () => {
    const parsed = parseClientMessage(
      JSON.stringify({
        type: 'cmd',
        cmdId: SAMPLE_IDS.cmdId,
        cmd: {
          name: 'session.sendPrompt',
          entryId,
          prompt: { text: '', attachments: [{ blobId: SAMPLE_IDS.blob }] },
        },
      }),
    );
    expect(parsed.ok).toBe(true);
  });

  it('model names must not look like CLI flags (R0-09) and are length-capped (R0-08)', () => {
    const setModel = (model: string | null) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: { name: 'session.setModel', entryId, model },
        }),
      ).ok;
    expect(setModel('sonnet[1m]')).toBe(true);
    expect(setModel(null)).toBe(true);
    expect(setModel('--dangerously-skip-permissions')).toBe(false);
    expect(setModel('x'.repeat(LIMITS.modelChars + 1))).toBe(false);
    const create = (model: string) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: { name: 'session.create', cwd: 'D:\\x', model },
        }),
      ).ok;
    expect(create('haiku')).toBe(true);
    expect(create('-p')).toBe(false);
  });

  it('caps the build id of clientHello (R0-08)', () => {
    const hello = (buildId: string) => parseClientMessage(JSON.stringify(sampleClientHello({ buildId }))).ok;
    expect(hello('0.0.0+406a5d1e5f19.dirty-1a2b3c4d')).toBe(true);
    expect(hello('x'.repeat(LIMITS.buildIdChars + 1))).toBe(false);
  });

  it('rejects a blank rename title but accepts null (auto title)', () => {
    const rename = (title: string | null) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: { name: 'session.rename', entryId, title },
        }),
      ).ok;
    expect(rename('   ')).toBe(false);
    expect(rename(null)).toBe(true);
  });
});

describe('server messages', () => {
  it.each(serverMessages.map((m) => [m.type, m] as const))('%s', (_name, message) => {
    expect(parseServerMessage(JSON.stringify(message))).toEqual({ ok: true, message });
  });

  it('WP-140 §4: decision.upsert carries a "replace" annotation; one without `replacement` gets ""', () => {
    const upsert = (annotations: unknown[]) => ({
      type: 'session.ops',
      entryId,
      ops: [
        {
          seq: 3,
          at: sampleTime(3),
          op: { op: 'decision.upsert', decision: { ...sampleDecisions.plan(), annotations } },
        },
      ],
    });
    const replace = samplePlanAnnotation({ kind: 'replace', comment: '', replacement: 'greeting.txt' });
    expect(parseServerMessage(JSON.stringify(upsert([replace])))).toEqual({
      ok: true,
      message: upsert([replace]),
    });
    const { replacement: _dropped, ...older } = samplePlanAnnotation();
    expect(parseServerMessage(JSON.stringify(upsert([older])))).toEqual({
      ok: true,
      message: upsert([samplePlanAnnotation()]),
    });
  });

  it('SERVER_MESSAGE_TYPES lists exactly the union members', () => {
    const types = serverMessageSchema.options.flatMap((option) =>
      'shape' in option ? [option.shape.type.value] : option.options.map((o) => o.shape.type.value),
    );
    expect([...new Set(types)].sort()).toEqual([...SERVER_MESSAGE_TYPES].sort());
    expect([...new Set(serverMessages.map((m) => m.type))].sort()).toEqual([...SERVER_MESSAGE_TYPES].sort());
  });

  it('unknown type → ignored (forward compatible)', () => {
    expect(parseServerMessage(JSON.stringify({ type: 'brand.new', x: 1 }))).toEqual({
      ok: 'ignored',
      type: 'brand.new',
    });
  });

  it('invalid known message → INVALID_MESSAGE', () => {
    expect(parseServerMessage(JSON.stringify({ type: 'hello', protocolVersion: 'x' }))).toMatchObject({
      ok: false,
      error: { code: 'INVALID_MESSAGE' },
    });
    expect(parseServerMessage('nope')).toMatchObject({ ok: false });
    expect(parseServerMessage(JSON.stringify([1, 2]))).toMatchObject({ ok: false });
  });

  it('unknown extra fields are stripped (tolerant)', () => {
    const parsed = parseServerMessage(JSON.stringify({ ...sampleHello(), futureField: true }));
    expect(parsed).toEqual({ ok: true, message: sampleHello() });
  });

  it('hello carries the current protocol version in the samples', () => {
    expect(sampleHello().protocolVersion).toBe(PROTOCOL_VERSION);
  });
});

describe('command results', () => {
  it('commandResultSchemas has exactly one schema per command name', () => {
    const names = commandSchema.options.map((option) => option.shape.name.value);
    expect(Object.keys(commandResultSchemas).sort()).toEqual([...names].sort());
  });

  it('parseCommandResult validates per command', () => {
    expect(parseCommandResult('session.sendPrompt', { messageUuid: SAMPLE_IDS.messageUuid })).toEqual({
      messageUuid: SAMPLE_IDS.messageUuid,
    });
    expect(parseCommandResult('session.sendPrompt', { messageUuid: 'x' })).toBeNull();
    expect(parseCommandResult('decision.respond', { outcome: sampleOutcomes.plan_approved })).toEqual({
      outcome: sampleOutcomes.plan_approved,
    });
    expect(parseCommandResult('session.getContext', { context: sampleContextBreakdown() })).not.toBeNull();
    expect(parseCommandResult('session.refreshModels', { models: [sampleModelOption()] })).not.toBeNull();
    expect(
      parseCommandResult('transcript.loadEarlier', { items: [sampleItems.userMessage()], hasEarlier: true }),
    ).not.toBeNull();
    expect(parseCommandResult('session.close', {})).toEqual({});
    expect(parseCommandResult('server.shutdown', { sessionsStopped: -1 })).toBeNull();
  });

  it('Phase 2 results (WP-30 §4.6)', () => {
    expect(parseCommandResult('session.openExternal', { pid: 4242 })).toEqual({ pid: 4242 });
    expect(parseCommandResult('session.openExternal', { pid: null })).toEqual({ pid: null });
    // 102e: "Continue in terminal" answers the new terminal.
    const terminalId = `tm_${'a'.repeat(32)}`;
    expect(parseCommandResult('session.openInTerminal', { terminalId })).toEqual({ terminalId });
    expect(parseCommandResult('session.openInTerminal', { terminalId: 'tm_1' })).toBeNull();
    expect(isRemoteAllowedCommand('session.openInTerminal')).toBe(true);
    expect(parseCommandResult('session.reclaim', { importedItems: -1 })).toBeNull();
    expect(
      parseCommandResult('session.consoleCommand', {
        command: "& 'C:\\c\\claude.exe' --resume x",
        sessionId: 'x',
      }),
    ).not.toBeNull();
    expect(parseCommandResult('session.continueAfterLimit', { continueAt: sampleTime(60) })).not.toBeNull();
    expect(
      parseCommandResult('profile.get', {
        profile: sampleProfile(),
        issues: [sampleProfileIssue()],
        entryCount: 2,
      }),
    ).not.toBeNull();
    expect(parseCommandResult('profile.save', { profileId: sampleId('pf', 3) })).not.toBeNull();
    expect(parseCommandResult('profile.save', { profileId: 'pf_bad' })).toBeNull();
    expect(parseCommandResult('profile.test', { claude: sampleClaudeInstallStatus() })).not.toBeNull();
    expect(parseCommandResult('profile.validate', { issues: [] })).toEqual({ issues: [] });
    expect(parseCommandResult('fs.listDirectory', sampleFsListing())).toEqual(sampleFsListing());
    expect(parseCommandResult('session.openShell', { pid: 4242 })).toEqual({ pid: 4242 });
    expect(parseCommandResult('session.openShell', { pid: 0 })).toBeNull();
    // WP-102: an older server sends no `shells` – the Windows three.
    expect(parseCommandResult('shell.detect', { gitDir: null })).toEqual({
      gitDir: null,
      shells: ['cmd', 'powershell', 'gitbash'],
    });
    expect(parseCommandResult('shell.detect', { gitDir: null, shells: ['login', 'zsh'] })).toEqual({
      gitDir: null,
      shells: ['login', 'zsh'],
    });
    expect(parseCommandResult('fs.createDirectory', { path: 'D:\\work\\foobar' })).toEqual({
      path: 'D:\\work\\foobar',
    });
  });

  it('WP-65: link.open only takes http(s) links; the new commands answer {}', () => {
    const cmd = (url: string) => ({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd: { name: 'link.open', url } });
    expect(parseClientMessage(JSON.stringify(cmd('http://localhost:3000/a?b#c'))).ok).toBe(true);
    for (const bad of [
      'javascript:alert(1)',
      'file:///C:/x',
      'https://',
      'https://a b',
      'https://user@host/x',
      'ftp://x',
    ]) {
      expect(parseClientMessage(JSON.stringify(cmd(bad))).ok).toBe(false);
    }
    expect(parseCommandResult('link.open', {})).toEqual({});
    expect(parseCommandResult('session.backgroundTasks', {})).toEqual({});
    expect(parseCommandResult('session.regenerateTitle', {})).toEqual({});
  });

  it('WP-70: login commands are host commands; code and style are trimmed and bounded; results are {}', () => {
    expect(isHostCommand({ name: 'profile.login', profileId: 'standard' })).toBe(true);
    expect(isHostCommand({ name: 'profile.loginCode', profileId: 'standard', code: 'x' })).toBe(true);
    expect(isHostCommand({ name: 'profile.loginCancel', profileId: 'standard' })).toBe(true);
    expect(isHostCommand({ name: 'session.setOutputStyle', entryId, style: 'Concise' })).toBe(false);
    const send = (cmd: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd }));
    expect(send({ name: 'profile.loginCode', profileId: 'standard', code: '  abc#def  ' }).ok).toBe(true);
    expect(send({ name: 'profile.loginCode', profileId: 'standard', code: '   ' }).ok).toBe(false);
    expect(
      send({ name: 'profile.loginCode', profileId: 'standard', code: 'x'.repeat(LOGIN_CODE_CHARS + 1) }).ok,
    ).toBe(false);
    expect(send({ name: 'session.setOutputStyle', entryId, style: '' }).ok).toBe(false);
    expect(send({ name: 'session.setOutputStyle', entryId, style: 'x'.repeat(101) }).ok).toBe(false);
    for (const name of [
      'profile.login',
      'profile.loginCode',
      'profile.loginCancel',
      'session.setOutputStyle',
    ] as const) {
      expect(parseCommandResult(name, {})).toEqual({});
    }
  });

  it('WP-66: side question (trimmed, 1 … LIMITS.sideQuestionChars) and withdraw results', () => {
    const ask = (question: string) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: { name: 'session.askSideQuestion', entryId, question, threadId: null },
        }),
      );
    expect(ask('   ').ok).toBe(false);
    expect(ask('x'.repeat(LIMITS.sideQuestionChars + 1)).ok).toBe(false);
    const ok = ask('  why?  ');
    expect(ok.ok && ok.message.type === 'cmd' && ok.message.cmd.name === 'session.askSideQuestion').toBe(
      true,
    );
    if (ok.ok && ok.message.type === 'cmd' && ok.message.cmd.name === 'session.askSideQuestion') {
      expect(ok.message.cmd.question).toBe('why?');
    }
    expect(parseCommandResult('session.askSideQuestion', { itemId: 'px:cv:1' })).toEqual({
      itemId: 'px:cv:1',
    });
    expect(parseCommandResult('session.cancelSideQuestion', {})).toEqual({});
    expect(parseCommandResult('session.deleteSideQuestion', {})).toEqual({});
    expect(parseCommandResult('session.withdrawQueued', { withdrawn: true, text: 'x' })).toEqual({
      withdrawn: true,
      text: 'x',
    });
    expect(parseCommandResult('session.withdrawQueued', { withdrawn: true })).toBeNull();
  });

  it('WP-67: session info, MCP actions and reloads (sections, actions, results)', () => {
    const cmd = (body: Record<string, unknown>) =>
      parseClientMessage(JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd: { entryId, ...body } }))
        .ok;
    expect(cmd({ name: 'session.info', section: 'status' })).toBe(true);
    expect(cmd({ name: 'session.info', section: 'account' })).toBe(false);
    expect(cmd({ name: 'session.mcpAction', server: '', action: 'reconnect' })).toBe(false);
    expect(cmd({ name: 'session.mcpAction', server: 'docs', action: 'restart' })).toBe(false);
    expect(cmd({ name: 'session.reload', what: 'agents' })).toBe(false);
    expect(parseCommandResult('session.info', { available: false, data: null })).toEqual({
      available: false,
      data: null,
    });
    const status = {
      section: 'status',
      groups: [{ title: 'Session', rows: [{ label: null, value: 'x' }] }],
      extra: [],
    };
    expect(parseCommandResult('session.info', { available: true, data: status })).toEqual({
      available: true,
      data: status,
    });
    expect(parseCommandResult('session.info', { available: true, data: { section: 'status' } })).toBeNull();
    expect(
      parseCommandResult('session.info', {
        available: true,
        data: { section: 'export', text: 'hi', filename: '', totalChars: 2, truncated: false },
      }),
    ).toBeNull();
    expect(parseCommandResult('session.mcpAction', {})).toEqual({});
    expect(parseCommandResult('session.reload', {})).toEqual({});
  });

  it('WP-69: subagent transcript (agent id without path characters, defaults, page result)', () => {
    const parse = (body: Record<string, unknown>) =>
      parseClientMessage(JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd: { entryId, ...body } }));
    const ok = parse({ name: 'session.subagentTranscript', agentId: 'a655391549dc96788' });
    expect(ok).toMatchObject({
      ok: true,
      message: { cmd: { conversationId: null, offset: null, limit: SUBAGENT_TRANSCRIPT_LIMITS.pageItems } },
    });
    for (const agentId of [
      '',
      '..\\x',
      'a/b',
      'a b',
      'x'.repeat(SUBAGENT_TRANSCRIPT_LIMITS.agentIdChars + 1),
    ]) {
      expect(parse({ name: 'session.subagentTranscript', agentId }).ok).toBe(false);
    }
    const tooMany = SUBAGENT_TRANSCRIPT_LIMITS.maxPageItems + 1;
    expect(parse({ name: 'session.subagentTranscript', agentId: 'a1', limit: tooMany }).ok).toBe(false);
    expect(parse({ name: 'session.subagentTranscript', agentId: 'a1', offset: -1 }).ok).toBe(false);
    const page = { items: [sampleItems.assistantText()], offset: 3, total: 4, running: true };
    expect(parseCommandResult('session.subagentTranscript', page)).toEqual(page);
    expect(parseCommandResult('session.subagentTranscript', { items: [], offset: 0, total: 0 })).toBeNull();
  });

  it('Phase 3 results (WP-50 §4.6)', () => {
    expect(parseCommandResult('session.stopTask', {})).toEqual({});
    expect(parseCommandResult('plan.list', { versions: [samplePlanVersionInfo()] })).toEqual({
      versions: [samplePlanVersionInfo()],
    });
    expect(
      parseCommandResult('plan.list', {
        versions: [
          samplePlanVersionInfo({ resolvedAt: sampleTime(9), outcome: sampleOutcomes.plan_approved }),
        ],
      }),
    ).not.toBeNull();
    // WP-93: annotations are additive (an older server sends none).
    expect(parseCommandResult('plan.read', { version: 1, text: '# Plan' })).toEqual({
      version: 1,
      text: '# Plan',
      annotations: [],
    });
    expect(
      parseCommandResult('plan.read', { version: 1, text: '# Plan', annotations: [samplePlanAnnotation()] }),
    ).toEqual({ version: 1, text: '# Plan', annotations: [samplePlanAnnotation()] });
    expect(parseCommandResult('plan.read', { version: 0, text: '' })).toBeNull();
    expect(parseCommandResult('decision.annotatePlan', {})).toEqual({});
    expect(parseCommandResult('file.stat', { file: sampleFileInfo() })).toEqual({ file: sampleFileInfo() });
    expect(parseCommandResult('file.stat', { file: { ...sampleFileInfo(), kind: 'archive' } })).toBeNull();
    const results = [sampleFileStatResult(), sampleFileStatResult(false)];
    expect(parseCommandResult('file.statMany', { results })).toEqual({ results });
    expect(parseCommandResult('file.open', {})).toEqual({});
    expect(
      parseCommandResult('files.session', { files: [sampleSessionFile()], truncated: false }),
    ).not.toBeNull();
    expect(
      parseCommandResult('files.project', {
        root: 'D:\\work\\sample',
        files: ['src/main.ts', 'README.md'],
        truncated: false,
        source: 'git',
      }),
    ).not.toBeNull();
    expect(
      parseCommandResult('files.project', { root: 'x', files: [], truncated: false, source: 'svn' }),
    ).toBeNull();
    expect(
      parseCommandResult('editor.detect', {
        notepadpp: 'C:\\Program Files\\Notepad++\\notepad++.exe',
        vscode: null,
        custom: { executable: 'D:\\tools\\edit.exe', exists: false },
      }),
    ).not.toBeNull();
  });

  it('host commands: the commands without entryId besides create/settings/shutdown, plus the file service (ADR-140)', () => {
    const withoutEntry = commandSchema.options
      .filter((option) => !('entryId' in option.shape))
      .map((option) => option.shape.name.value)
      .filter((name) => !['session.create', 'settings.update', 'server.shutdown'].includes(name));
    const fileCommands = ['file.stat', 'file.statMany', 'file.open', 'files.session', 'files.project'];
    // WP-97: carries an entryId but needs no lifecycle (a shell in the folder).
    fileCommands.push('session.openShell');
    // WP-110: git service, worktrees, review and loading around a search hit (archived entries too).
    fileCommands.push(
      'git.status',
      'git.diff',
      'git.fileDiff',
      'git.commit',
      'git.branchCreate',
      'git.branchSwitch',
      'git.branches',
      'git.push',
      'worktree.inspect',
      'worktree.remove',
      'review.add',
      'review.update',
      'review.remove',
      'review.markSent',
      'transcript.loadAround',
    );
    expect([...withoutEntry, ...fileCommands].sort()).toEqual([...HOST_COMMAND_NAMES].sort());
    expect(isHostCommand({ name: 'fs.listDirectory', path: null, showHidden: false })).toBe(true);
    expect(isHostCommand({ name: 'fs.createDirectory', parent: 'D:\\work', folderName: 'x' })).toBe(true);
    expect(isHostCommand({ name: 'files.session', entryId })).toBe(true);
    expect(isHostCommand({ name: 'editor.detect' })).toBe(true);
    expect(isHostCommand({ name: 'session.openShell', entryId, shell: 'cmd' })).toBe(true);
    expect(isHostCommand({ name: 'session.reclaim', entryId })).toBe(false);
    expect(isHostCommand({ name: 'plan.list', entryId })).toBe(false);
  });

  it('attachments per prompt are capped (LIMITS.attachmentsMax)', () => {
    const prompt = (count: number) =>
      parseClientMessage(
        JSON.stringify({
          type: 'cmd',
          cmdId: SAMPLE_IDS.cmdId,
          cmd: {
            name: 'session.sendPrompt',
            entryId,
            prompt: {
              text: '',
              attachments: Array.from({ length: count }, () => ({ blobId: SAMPLE_IDS.blob })),
            },
          },
        }),
      ).ok;
    expect(prompt(LIMITS.attachmentsMax)).toBe(true);
    expect(prompt(LIMITS.attachmentsMax + 1)).toBe(false);
  });

  it('WP-76/WP-102: every command is classified for remote access exactly once', () => {
    const all = commandSchema.options.map((option) => option.shape.name.value).sort();
    const allowed: readonly string[] = REMOTE_ALLOWED_COMMANDS;
    const manage: readonly string[] = REMOTE_MANAGE_COMMANDS;
    const denied: readonly string[] = REMOTE_DENIED_COMMANDS;
    expect([...allowed, ...manage, ...denied].sort()).toEqual(all);
    expect(new Set([...allowed, ...manage, ...denied]).size).toBe(all.length);
    expect(isRemoteAllowedCommand('session.sendPrompt')).toBe(true);
    expect(isRemoteAllowedCommand('profile.get')).toBe(false);
    expect(isRemoteAllowedCommand('hosts.add')).toBe(false);
  });

  it('WP-102: the level manage adds REMOTE_MANAGE_COMMANDS, never the denied ones (WP-76 §B.13)', () => {
    for (const name of REMOTE_ALLOWED_COMMANDS) {
      expect(isRemoteAllowedCommand(name, 'control')).toBe(true);
      expect(isRemoteAllowedCommand(name, 'manage')).toBe(true);
    }
    for (const name of REMOTE_MANAGE_COMMANDS) {
      expect(isRemoteAllowedCommand(name)).toBe(false);
      expect(isRemoteAllowedCommand(name, 'control')).toBe(false);
      expect(isRemoteAllowedCommand(name, 'manage')).toBe(true);
    }
    for (const name of REMOTE_DENIED_COMMANDS) {
      expect(isRemoteAllowedCommand(name, 'manage')).toBe(false);
    }
    // The pairing code never goes to a remote window; the terminal's shell list does (E3).
    expect(isRemoteAllowedCommand('remoteAccess.pair', 'manage')).toBe(false);
    expect(isRemoteAllowedCommand('session.openShell', 'manage')).toBe(false);
    expect(isRemoteAllowedCommand('shell.detect')).toBe(true);
  });

  it('WP-102: setPeerLevel, pair level and the access of hello', () => {
    const send = (cmd: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd }));
    expect(send({ name: 'remoteAccess.setPeerLevel', level: 'manage' }).ok).toBe(true);
    expect(send({ name: 'remoteAccess.setPeerLevel', level: 'admin' }).ok).toBe(false);
    expect(send({ name: 'remoteAccess.setPeerLevel' }).ok).toBe(false);
    expect(send({ name: 'remoteAccess.pair', level: 'root' }).ok).toBe(false);
    expect(isHostCommand({ name: 'remoteAccess.setPeerLevel', level: 'control' })).toBe(true);
    const { access: _omitted, ...older } = sampleHello();
    expect(parseServerMessage(JSON.stringify(older))).toEqual({
      ok: true,
      message: { ...older, access: 'local' },
    });
    expect(parseServerMessage(JSON.stringify(sampleHello({ access: 'manage' }))).ok).toBe(true);
  });

  it('PROTOCOL_VERSION is 9 (WP-120)', () => {
    expect(PROTOCOL_VERSION).toBe(9);
  });

  it('WP-76: multi-host commands are host commands; drafts are session commands; client kinds', () => {
    const send = (cmd: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd }));
    expect(isHostCommand({ name: 'remoteAccess.pair' })).toBe(true);
    expect(isHostCommand({ name: 'hosts.reconnect', hostId: 'computer-b' })).toBe(true);
    expect(isHostCommand({ name: 'multiHost.configure' })).toBe(true);
    expect(isHostCommand({ name: 'session.setDraft', entryId, draft: null, baseRev: null })).toBe(false);
    const add = send({ name: 'hosts.add', address: 'computer-b', code: 'x', displayName: 'B' });
    expect(add.ok && add.message.type === 'cmd' && add.message.cmd).toMatchObject({ port: 4713 });
    expect(send({ name: 'hosts.add', address: 'http://x', code: 'x', displayName: 'B' }).ok).toBe(false);
    expect(send({ name: 'hosts.add', address: 'a b', code: 'x', displayName: 'B' }).ok).toBe(false);
    expect(send({ name: 'multiHost.configure', role: 'both' }).ok).toBe(false);
    expect(send({ name: 'multiHost.configure', port: 80 }).ok).toBe(false);
    expect(send({ name: 'multiHost.configure', bindAddress: '::1' }).ok).toBe(false);
    const draft = send({ name: 'session.setDraft', entryId, draft: { text: 'x' } });
    expect(draft.ok && draft.message.type === 'cmd' && draft.message.cmd).toEqual({
      name: 'session.setDraft',
      entryId,
      draft: { text: 'x', pastes: [] },
      baseRev: null,
    });
    expect(
      send({ name: 'session.setDraft', entryId, draft: { text: 'x'.repeat(LIMITS.draftChars + 1) } }).ok,
    ).toBe(false);
    const hello = parseClientMessage(JSON.stringify({ ...sampleClientHello(), kind: undefined }));
    expect(hello.ok && hello.message.type === 'clientHello' && hello.message.kind).toBe('window');
    expect(parseClientMessage(JSON.stringify(sampleClientHello({ kind: 'relay' }))).ok).toBe(true);
    expect(parseCommandResult('session.setDraft', { rev: null })).toEqual({ rev: null });
    expect(parseCommandResult('hosts.add', { hostId: 'computer-b' })).toEqual({ hostId: 'computer-b' });
    expect(parseCommandResult('hosts.remove', { peerNotified: false })).toEqual({ peerNotified: false });
    expect(parseCommandResult('hosts.remove', {})).toBeNull();
    const again = send({
      name: 'hosts.add',
      address: '192.0.2.20',
      code: 'x',
      displayName: 'B',
      replaceHostId: 'computer-b',
    });
    expect(again.ok && again.message.type === 'cmd' && again.message.cmd).toMatchObject({
      replaceHostId: 'computer-b',
    });
    expect(
      send({ name: 'hosts.add', address: '192.0.2.20', code: 'x', displayName: 'B', replaceHostId: 'local' })
        .ok,
    ).toBe(false);
    expect(WS_CLOSE.HOST_UNREACHABLE).toBe(4502);
    expect(WS_CLOSE.HOST_INCOMPATIBLE).toBe(4410);
    expect(WS_CLOSE.HOST_REVOKED).toBe(4403);
    expect(new Set(Object.values(WS_CLOSE)).size).toBe(Object.values(WS_CLOSE).length);
  });

  it('WP-87: update commands are host commands with release versions; restart close code', () => {
    const send = (cmd: unknown) =>
      parseClientMessage(JSON.stringify({ type: 'cmd', cmdId: SAMPLE_IDS.cmdId, cmd }));
    expect(isHostCommand({ name: 'update.check' })).toBe(true);
    expect(isHostCommand({ name: 'update.apply', version: '1.0.1', acceptDataLoss: false })).toBe(true);
    expect(send({ name: 'update.prepare', version: '1.0.0-rc.4' }).ok).toBe(true);
    expect(send({ name: 'update.prepare', version: '1.0' }).ok).toBe(false);
    expect(send({ name: 'update.prepare', version: '1.0.0-beta.1' }).ok).toBe(false);
    const apply = send({ name: 'update.apply', version: '1.0.1' });
    expect(apply.ok && apply.message.type === 'cmd' && apply.message.cmd).toEqual({
      name: 'update.apply',
      version: '1.0.1',
      acceptDataLoss: false,
    });
    expect(send({ name: 'update.dismiss', what: 'other' }).ok).toBe(false);
    expect(parseCommandResult('update.check', { available: null })).toEqual({ available: null });
    expect(parseCommandResult('update.check', { available: '1.0.1' })).toEqual({ available: '1.0.1' });
    expect(WS_CLOSE.SERVER_RESTARTING).toBe(4504);
  });
});

describe('WP-161: commands of stage 2', () => {
  const entryId = SAMPLE_IDS.entry;
  const prompt = { text: 'Later, please.' };

  it('takes git.branches with exactly one of entryId and cwd', () => {
    expect(commandSchema.safeParse({ name: 'git.branches', entryId }).success).toBe(true);
    expect(commandSchema.safeParse({ name: 'git.branches', cwd: 'D:/work/sample' }).success).toBe(true);
    expect(commandSchema.safeParse({ name: 'git.branches' }).success).toBe(false);
    expect(commandSchema.safeParse({ name: 'git.branches', entryId, cwd: 'D:/work' }).success).toBe(false);
  });

  it('schedules a prompt for a time or after the limit', () => {
    const at = { kind: 'at', sendAt: sampleTime(60) };
    expect(commandSchema.safeParse({ name: 'session.schedulePrompt', entryId, prompt, when: at }).success).toBe(true);
    const afterReset = { kind: 'afterReset' };
    expect(commandSchema.safeParse({ name: 'session.schedulePrompt', entryId, prompt, when: afterReset }).success).toBe(
      true,
    );
    const empty = { text: ' ' };
    expect(
      commandSchema.safeParse({ name: 'session.schedulePrompt', entryId, prompt: empty, when: afterReset }).success,
    ).toBe(false);
    const soon = { kind: 'soon' };
    expect(commandSchema.safeParse({ name: 'session.schedulePrompt', entryId, prompt, when: soon }).success).toBe(false);
  });

  it('classifies the new commands for remote access', () => {
    expect(isRemoteAllowedCommand('session.laterPrompt', 'control')).toBe(true);
    expect(isRemoteAllowedCommand('session.schedulePrompt', 'control')).toBe(false);
    expect(isRemoteAllowedCommand('session.schedulePrompt', 'manage')).toBe(true);
  });

  it('answers take with the prompt, other actions with null', () => {
    expect(parseCommandResult('session.laterPrompt', { prompt: null })).toEqual({ prompt: null });
    const taken = { prompt: { text: 'x', attachments: [], pastes: [] } };
    expect(parseCommandResult('session.laterPrompt', taken)?.prompt?.text).toBe('x');
  });

  it('parses the notice of a stopped run and fills the other new fields', () => {
    const parsed = parseServerMessage(
      JSON.stringify({
        type: 'notify.schedule',
        notification: {
          id: 'sn-2',
          kind: 'stopped',
          delivery: 'system',
          at: sampleTime(),
          scheduleIds: [SAMPLE_IDS.schedule],
          names: ['Check dependencies'],
          count: 1,
          stoppedMinutes: 60,
          entryId,
        },
      }),
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok === true && parsed.message.type === 'notify.schedule') {
      expect(parsed.message.notification).toMatchObject({ kind: 'stopped', stoppedMinutes: 60, limitKind: null });
    }
  });
});
