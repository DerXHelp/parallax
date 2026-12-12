import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  claudeSessionIdSchema,
  clientIdSchema,
  cmdIdSchema,
  conversationIdSchema,
  decisionIdSchema,
  entryIdSchema,
  messageUuidSchema,
  profileIdSchema,
} from './common';
import {
  blobRefSchema,
  claudeInstallStatusSchema,
  contextBreakdownSchema,
  contextGaugeSchema,
  conversationSchema,
  decisionOutcomeSchema,
  decisionRecordSchema,
  decisionResponseSchema,
  decisionSchema,
  draftSchema,
  editorSettingsSchema,
  entrySchema,
  externalHandoffSchema,
  fileInfoSchema,
  fileStatResultSchema,
  fsListingSchema,
  gitDiffFileSchema,
  gitFileChangeSchema,
  gitStatusSchema,
  gitWorktreeSchema,
  hostRecordSchema,
  hostStateSchema,
  keyFileSchema,
  modelOptionSchema,
  multiHostConfigSchema,
  notificationSettingsSchema,
  planFileRefSchema,
  planAnnotationSchema,
  planVersionInfoSchema,
  profileInputSchema,
  profileIssueSchema,
  profileSchema,
  profileSummarySchema,
  projectSettingsSchema,
  queuedPromptSchema,
  rateLimitInfoSchema,
  remoteAccessCheckSchema,
  remoteAccessStateSchema,
  remoteEventSchema,
  pendingRemovalSchema,
  remoteHostSchema,
  remoteInstanceSchema,
  remoteNoticeSchema,
  remotePeerRecordSchema,
  remotePeerSchema,
  reviewCommentSchema,
  searchHitSchema,
  sessionDetailSchema,
  sessionFileSchema,
  sessionSummarySchema,
  settingsSchema,
  todoListSchema,
  transcriptItemSchema,
  worktreeInspectionSchema,
  worktreeRefSchema,
} from './model';
import {
  authStatusResponseSchema,
  healthResponseSchema,
  launcherCodeResponseSchema,
  remoteHealthResponseSchema,
  remotePairRequestSchema,
  remotePairResponseSchema,
  serverLockFileSchema,
} from './http';
import { clientHelloSchema, helloSchema, presenceStateSchema, sessionSnapshotSchema } from './protocol';
import * as samples from './samples';
import { statusFactsSchema } from './status';

/** Strict check: the sample must parse unchanged (no stripped keys, no added defaults). */
function expectValid(schema: z.ZodType, value: unknown): void {
  const parsed = schema.safeParse(value);
  expect(parsed.error?.issues ?? []).toEqual([]);
  expect(parsed.data).toEqual(value);
}

describe('sample factories satisfy their schemas', () => {
  const cases: [string, z.ZodType, () => unknown][] = [
    ['claudeInstallStatus', claudeInstallStatusSchema, () => samples.sampleClaudeInstallStatus()],
    ['profile', profileSchema, () => samples.sampleProfile()],
    ['profileSummary', profileSummarySchema, () => samples.sampleProfileSummary()],
    ['settings', settingsSchema, () => samples.sampleSettings()],
    ['rateLimitInfo', rateLimitInfoSchema, () => samples.sampleRateLimitInfo()],
    ['hostState', hostStateSchema, () => samples.sampleHostState()],
    ['conversation', conversationSchema, () => samples.sampleConversation()],
    ['entry', entrySchema, () => samples.sampleEntry()],
    ['statusFacts', statusFactsSchema, () => samples.sampleStatusFacts()],
    ['contextGauge', contextGaugeSchema, () => samples.sampleContextGauge()],
    ['contextBreakdown', contextBreakdownSchema, () => samples.sampleContextBreakdown()],
    ['summary', sessionSummarySchema, () => samples.sampleSummary()],
    ['blobRef', blobRefSchema, () => samples.sampleBlobRef()],
    ['modelOption', modelOptionSchema, () => samples.sampleModelOption()],
    ['queuedPrompt', queuedPromptSchema, () => samples.sampleQueuedPrompt()],
    ['detail', sessionDetailSchema, () => samples.sampleDetail()],
    ['sessionSnapshot', sessionSnapshotSchema, () => samples.sampleSessionSnapshot()],
    ['presence', presenceStateSchema, () => samples.samplePresence()],
    ['hello', helloSchema, () => samples.sampleHello()],
    ['clientHello', clientHelloSchema, () => samples.sampleClientHello()],
    ['decisionRecord', decisionRecordSchema, () => samples.sampleDecisionRecord()],
    ['health', healthResponseSchema, () => samples.sampleHealthResponse()],
    ['authStatus', authStatusResponseSchema, () => samples.sampleAuthStatus()],
    ['launcherCode', launcherCodeResponseSchema, () => samples.sampleLauncherCode()],
    ['serverLockFile', serverLockFileSchema, () => samples.sampleServerLockFile()],
    // Phase 2 (WP-30 §4.10)
    ['profileInput', profileInputSchema, () => samples.sampleProfileInput()],
    ['profileIssue', profileIssueSchema, () => samples.sampleProfileIssue()],
    ['notificationSettings', notificationSettingsSchema, () => samples.sampleNotificationSettings()],
    ['externalHandoff', externalHandoffSchema, () => samples.sampleExternalHandoff()],
    ['fsListing', fsListingSchema, () => samples.sampleFsListing()],
    // Phase 3 (WP-50 §4.10)
    ['editorSettings', editorSettingsSchema, () => samples.sampleEditorSettings()],
    ['fileInfo', fileInfoSchema, () => samples.sampleFileInfo()],
    ['fileStatResult ok', fileStatResultSchema, () => samples.sampleFileStatResult()],
    ['fileStatResult error', fileStatResultSchema, () => samples.sampleFileStatResult(false)],
    ['sessionFile', sessionFileSchema, () => samples.sampleSessionFile()],
    ['planVersionInfo', planVersionInfoSchema, () => samples.samplePlanVersionInfo()],
    ['planAnnotation', planAnnotationSchema, () => samples.samplePlanAnnotation()],
    ['planFileRef', planFileRefSchema, () => samples.samplePlanFileRef()],
    ['todoList', todoListSchema, () => samples.sampleTodoList()],
    [
      'detail with Phase 3 fields',
      sessionDetailSchema,
      () =>
        samples.sampleDetail({
          todos: samples.sampleTodoList(),
          planFile: samples.samplePlanFileRef(),
          latestPlanVersion: 2,
        }),
    ],
    // WP-76 (several computers, drafts)
    ['multiHostConfig', multiHostConfigSchema, () => samples.sampleMultiHostConfig()],
    ['remoteHost', remoteHostSchema, () => samples.sampleRemoteHost()],
    ['hostRecord', hostRecordSchema, () => samples.sampleHostRecord()],
    ['pendingRemoval', pendingRemovalSchema, () => samples.samplePendingRemoval()],
    ['remoteInstance', remoteInstanceSchema, () => samples.sampleRemoteInstance()],
    ['remoteNotice', remoteNoticeSchema, () => samples.sampleRemoteNotice()],
    ['remoteAccessCheck', remoteAccessCheckSchema, () => samples.sampleRemoteAccessCheck()],
    ['remotePeer', remotePeerSchema, () => samples.sampleRemotePeer()],
    ['remotePeerRecord', remotePeerRecordSchema, () => samples.sampleRemotePeerRecord()],
    ['remoteAccessState', remoteAccessStateSchema, () => samples.sampleRemoteAccessState()],
    ['remoteEvent', remoteEventSchema, () => samples.sampleRemoteEvent()],
    ['keyFile', keyFileSchema, () => samples.sampleKeyFile()],
    ['draft', draftSchema, () => samples.sampleDraft()],
    ['remoteHealth', remoteHealthResponseSchema, () => samples.sampleRemoteHealth()],
    ['remotePairRequest', remotePairRequestSchema, () => samples.sampleRemotePairRequest()],
    ['remotePairResponse', remotePairResponseSchema, () => samples.sampleRemotePairResponse()],
    [
      'hostState with several computers',
      hostStateSchema,
      () =>
        samples.sampleHostState({
          multiHost: samples.sampleMultiHostConfig({ role: 'control' }),
          remoteHosts: [samples.sampleRemoteHost()],
        }),
    ],
    [
      'hostState of a sharing computer',
      hostStateSchema,
      () =>
        samples.sampleHostState({
          multiHost: samples.sampleMultiHostConfig({ role: 'share' }),
          remoteAccess: samples.sampleRemoteAccessState({ peer: samples.sampleRemotePeer() }),
        }),
    ],
    ['detail with draft', sessionDetailSchema, () => samples.sampleDetail({ draft: samples.sampleDraft() })],
    // WP-110 (Ausbau 1)
    ['projectSettings', projectSettingsSchema, () => samples.sampleProjectSettings()],
    [
      'settings with a project and a muted project',
      settingsSchema,
      () =>
        samples.sampleSettings({
          projects: { 'D:\\work\\sample': samples.sampleProjectSettings() },
          notifications: samples.sampleNotificationSettings({ mutedProjects: ['D:\\work\\other'] }),
        }),
    ],
    [
      'settings with favorites (WP-119)',
      settingsSchema,
      () => samples.sampleSettings({ favorites: [samples.sampleFavorite()] }),
    ],
    [
      'hostState with the features of Ausbau 1',
      hostStateSchema,
      () =>
        samples.sampleHostState({
          features: {
            git: true,
            search: true,
            overview: true,
            favorites: true,
            folderIcons: true,
            planReplace: true,
            planReview: true,
            textQuestions: true,
            schedules: true,
            schedulesV2: true,
          },
        }),
    ],
    ['worktreeRef', worktreeRefSchema, () => samples.sampleWorktreeRef()],
    ['worktree entry', entrySchema, () => samples.sampleWorktreeEntry()],
    [
      'summary of a worktree session during setup',
      sessionSummarySchema,
      () =>
        samples.sampleSummary({
          worktree: samples.sampleWorktreeRef(),
          baseSha: samples.sampleSha(1),
          worktreeSetup: { state: 'setup', exitCode: null, terminalId: null, interrupted: false },
        }),
    ],
    ['reviewComment', reviewCommentSchema, () => samples.sampleReviewComment()],
    [
      'detail with review comments',
      sessionDetailSchema,
      () =>
        samples.sampleDetail({
          review: [
            samples.sampleReviewComment(),
            samples.sampleReviewComment({
              id: samples.sampleId('rc', 2),
              state: 'sent',
              sentAt: samples.sampleTime(90),
            }),
          ],
        }),
    ],
    ['gitFileChange', gitFileChangeSchema, () => samples.sampleGitFileChange()],
    ['gitStatus', gitStatusSchema, () => samples.sampleGitStatus()],
    ['gitDiffFile', gitDiffFileSchema, () => samples.sampleGitDiffFile()],
    ['gitWorktree', gitWorktreeSchema, () => samples.sampleGitWorktree()],
    ['worktreeInspection', worktreeInspectionSchema, () => samples.sampleWorktreeInspection()],
    ['searchHit', searchHitSchema, () => samples.sampleSearchHit()],
    ...Object.entries(samples.sampleItems).map(([name, f]): [string, z.ZodType, () => unknown] => [
      `item ${name}`,
      transcriptItemSchema,
      () => f(),
    ]),
    ...Object.entries(samples.sampleSystemItems).map(([name, f]): [string, z.ZodType, () => unknown] => [
      `system ${name}`,
      transcriptItemSchema,
      () => f(),
    ]),
    ...Object.entries(samples.sampleDecisions).map(([name, f]): [string, z.ZodType, () => unknown] => [
      `decision ${name}`,
      decisionSchema,
      () => f(),
    ]),
    ...Object.entries(samples.sampleResponses).map(([name, r]): [string, z.ZodType, () => unknown] => [
      `response ${name}`,
      decisionResponseSchema,
      () => r,
    ]),
    ...Object.entries(samples.sampleOutcomes).map(([name, o]): [string, z.ZodType, () => unknown] => [
      `outcome ${name}`,
      decisionOutcomeSchema,
      () => o,
    ]),
  ];

  it.each(cases)('%s', (_name, schema, factory) => {
    expectValid(schema, factory());
  });
});

describe('fixed ids and times', () => {
  it('ids match their schemas', () => {
    expect(entryIdSchema.parse(samples.SAMPLE_IDS.entry)).toBe('en_00000000000000000000000000000001');
    expect(conversationIdSchema.safeParse(samples.SAMPLE_IDS.conversation).success).toBe(true);
    expect(decisionIdSchema.safeParse(samples.SAMPLE_IDS.decision).success).toBe(true);
    expect(clientIdSchema.safeParse(samples.SAMPLE_IDS.client).success).toBe(true);
    expect(profileIdSchema.safeParse(samples.SAMPLE_IDS.profile).success).toBe(true);
    expect(messageUuidSchema.safeParse(samples.SAMPLE_IDS.messageUuid).success).toBe(true);
    expect(cmdIdSchema.safeParse(samples.SAMPLE_IDS.cmdId).success).toBe(true);
    expect(claudeSessionIdSchema.safeParse(samples.SAMPLE_IDS.sessionId).success).toBe(true);
    expect(entryIdSchema.safeParse(samples.sampleId('en', 255)).success).toBe(true);
    expect(cmdIdSchema.safeParse(samples.sampleUuid(4095)).success).toBe(true);
  });

  it('factories are deterministic and apply overrides', () => {
    expect(samples.sampleEntry()).toEqual(samples.sampleEntry());
    expect(samples.sampleTime(60)).toBe('2026-10-15T08:01:00.000Z');
    expect(samples.sampleEntry({ title: 'X' }).title).toBe('X');
    expect(samples.sampleItems.userMessage({ order: 7 }).order).toBe(7);
    expect(samples.sampleSystemItems.error({ order: 9 })).toMatchObject({ order: 9, event: 'error' });
  });
});
