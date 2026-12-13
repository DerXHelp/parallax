import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { LIMITS } from './common';
import {
  laterPromptsFileSchema,
  laterPromptViewOf,
  contextBreakdownSchema,
  contextGaugeSchema,
  currentConversation,
  currentSessionId,
  decisionOutcomeSchema,
  decisionRecordSchema,
  decisionRecordsFileSchema,
  decisionResponseSchema,
  decisionSchema,
  DEFAULT_NOTIFICATION_EVENTS,
  DEFAULT_PROGRAM_EXTENSIONS,
  defaultEditorSettings,
  EDITOR_BLOCKED_EXECUTABLES,
  EDITOR_BLOCKED_POSIX_EXECUTABLES,
  POSIX_SHELL_KINDS,
  SHELL_KINDS,
  WINDOWS_HOST_CAPABILITIES,
  WINDOWS_SHELL_KINDS,
  defaultShellFor,
  shellKindsFor,
  EDITOR_PRESET_ARGS,
  DEFAULT_CONSOLE_SETTINGS,
  consoleSettingsSchema,
  editorExecutableIssue,
  editorPresetsFor,
  remoteEventSchema,
  remotePeerRecordSchema,
  remotePeerSchema,
  conversationSchema,
  editorSettingsSchema,
  entrySchema,
  externalHandoffSchema,
  fileInfoSchema,
  fileStatResultSchema,
  fsListingSchema,
  hostStateSchema,
  IDLE_PROFILE_LOGIN,
  isClaudeSessionUrl,
  isDefaultProgramAllowed,
  isRemoteControlActive,
  modelOptionSchema,
  notificationSettingsSchema,
  planDecisionSchema,
  planFileRefSchema,
  planReviewFindingSchema,
  planReviewSchema,
  planVersionInfoSchema,
  profileInputSchema,
  profileIssueSchema,
  profileLoginSchema,
  profileSchema,
  profileSummarySchema,
  profilesFileSchema,
  previousSessionIds,
  REGISTRY_SCHEMA_VERSION,
  registryFileSchema,
  runningTasksSchema,
  SESSION_FILES_SCHEMA_VERSION,
  sessionDetailPatchSchema,
  sessionDetailSchema,
  sessionFileSchema,
  sessionFilesFileSchema,
  sessionSummarySchema,
  settingsFileSchema,
  settingsPatchSchema,
  settingsSchema,
  systemItemSchema,
  todoListSchema,
  transcriptItemSchema,
  type Entry,
  npmRegistryUrlSchema,
  updateSettingsSchema,
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_LEVELS,
} from './model';
import { POSIX_PATHS, WIN32_PATHS } from './paths';
import {
  SAMPLE_IDS,
  sampleContextBreakdown,
  sampleContextGauge,
  sampleConversation,
  sampleDecisionRecord,
  sampleDecisions,
  sampleDetail,
  sampleEntry,
  sampleExternalHandoff,
  sampleFileInfo,
  sampleFileStatResult,
  sampleFsListing,
  sampleHostState,
  sampleRemoteEvent,
  sampleRemotePeer,
  sampleRemotePeerRecord,
  sampleId,
  sampleItems,
  sampleModelOption,
  sampleNotificationSettings,
  sampleOutcomes,
  samplePlanAnnotation,
  samplePlanFinding,
  samplePlanReview,
  samplePlanFileRef,
  samplePlanVersionInfo,
  sampleProfile,
  sampleProfileInput,
  sampleProfileIssue,
  sampleProfileSummary,
  sampleResponses,
  sampleSessionFile,
  sampleSettings,
  sampleSummary,
  sampleSystemItems,
  sampleTime,
  sampleTodoList,
} from './samples';

/** parse(JSON round trip) must reproduce the object exactly (wire / file stability). */
function expectRoundTrip(schema: z.ZodType, value: unknown): void {
  expect(schema.parse(JSON.parse(JSON.stringify(value)))).toEqual(value);
}

describe('defaults for old files (B "fehlende Felder ergänzen")', () => {
  it('a minimal entry gets every default', () => {
    const minimal = {
      id: SAMPLE_IDS.entry,
      createdAt: sampleTime(),
      profileId: 'standard',
      cwd: 'D:\\work\\x',
      lastActivityAt: sampleTime(),
      conversations: [{ id: SAMPLE_IDS.conversation, startedAt: sampleTime() }],
    };
    const entry = entrySchema.parse(minimal);
    expect(entry).toEqual({
      ...minimal,
      title: '',
      titleSource: 'none',
      pinned: false,
      archived: false,
      conversations: [
        {
          id: SAMPLE_IDS.conversation,
          startedAt: sampleTime(),
          sessionId: null,
          endedAt: null,
          endReason: null,
          title: null,
          resetCorrelationId: null,
          costUsd: null,
          lastOrder: 0,
          bridgeSessionId: null,
          sessionUrl: null,
        },
      ],
      modelSetting: null,
      lastModel: null,
      claudeModel: null,
      permissionMode: null,
      effort: null,
      fastMode: null,
      cliVersion: null,
      apiKeySource: null,
      lastRunState: 'sleeping',
      contextPct: null,
      lastError: null,
      lastResultExcerpt: null,
      unread: false,
      context: null,
      gitBranch: null,
      external: null,
      continueAt: null,
      remoteControlWanted: false,
      turnSummary: null,
      lastSeenAt: null,
      worktree: null,
      baseSha: null,
      workDir: null,
      pendingStart: null,
      openTextQuestions: 0,
      textQuestionPreview: null,
      scheduledRun: null,
      laterPromptAt: null,
      laterPromptsHeld: 0,
    } satisfies Entry);
  });

  it('a decision record without the decision snapshot loads with decision null (R0-07)', () => {
    const { decision: _decision, ...old } = sampleDecisionRecord();
    expect(decisionRecordSchema.parse(old)).toEqual({ ...old, decision: null });
    expect(decisionRecordSchema.parse(sampleDecisionRecord())).toEqual(sampleDecisionRecord());
  });

  it('WP-93: records and plan decisions without annotations load with none', () => {
    const { annotations: _annotations, ...old } = sampleDecisionRecord();
    const { annotations: _none, ...plan } = sampleDecisions.plan();
    expect(decisionRecordSchema.parse({ ...old, decision: plan })).toEqual({
      ...old,
      decision: sampleDecisions.plan(),
      annotations: [],
    });
  });

  it('WP-93: annotations are capped (count, comment, quote, context)', () => {
    const plan = (annotations: unknown[]) =>
      planDecisionSchema.safeParse({ ...sampleDecisions.plan(), annotations });
    expect(plan([samplePlanAnnotation()]).success).toBe(true);
    const many = Array.from({ length: LIMITS.planAnnotations + 1 }, (_, i) =>
      samplePlanAnnotation({ id: `pa_${String(i)}` }),
    );
    expect(plan(many).success).toBe(false);
    expect(
      plan([samplePlanAnnotation({ comment: 'x'.repeat(LIMITS.planAnnotationChars + 1) })]).success,
    ).toBe(false);
    expect(
      plan([samplePlanAnnotation({ quote: 'x'.repeat(LIMITS.planAnnotationQuoteChars + 1) })]).success,
    ).toBe(false);
    expect(
      plan([samplePlanAnnotation({ prefix: 'x'.repeat(LIMITS.planAnnotationContextChars + 1) })]).success,
    ).toBe(false);
    expect(plan([{ ...samplePlanAnnotation(), kind: 'highlight' }]).success).toBe(false);
  });

  it('WP-140 §4: "replace" carries the replacement; older annotations get "" (round trip, limit)', () => {
    const replace = samplePlanAnnotation({
      kind: 'replace',
      comment: 'Matches the README.',
      replacement: 'greeting.txt',
    });
    const decision = { ...sampleDecisions.plan(), annotations: [replace] };
    // Round trip over the wire (decision.upsert) and in decisions.json.
    expect(planDecisionSchema.parse(JSON.parse(JSON.stringify(decision)))).toEqual(decision);
    const record = { ...sampleDecisionRecord(), decision, annotations: [replace] };
    expect(decisionRecordSchema.parse(JSON.parse(JSON.stringify(record)))).toEqual(record);
    // Written before WP-140 §4: no `replacement` field.
    const { replacement: _dropped, ...older } = samplePlanAnnotation();
    expect(planDecisionSchema.parse({ ...sampleDecisions.plan(), annotations: [older] }).annotations).toEqual(
      [samplePlanAnnotation()],
    );
    expect(
      planDecisionSchema.safeParse({
        ...sampleDecisions.plan(),
        annotations: [{ ...replace, replacement: 'x'.repeat(LIMITS.planAnnotationChars + 1) }],
      }).success,
    ).toBe(false);
    expect(
      planDecisionSchema.safeParse({
        ...sampleDecisions.plan(),
        annotations: [{ ...replace, replacement: 'x'.repeat(LIMITS.planAnnotationChars) }],
      }).success,
    ).toBe(true);
  });

  it('WP-140 review: a host names "replace" with features.planReplace; an older host has none', () => {
    const host = sampleHostState();
    expect(host.features.planReplace).toBe(false);
    const { planReplace: _p, ...older } = host.features;
    expect(hostStateSchema.parse({ ...host, features: older }).features.planReplace).toBe(false);
    const named = { ...host, features: { ...host.features, planReplace: true } };
    expect(hostStateSchema.parse(JSON.parse(JSON.stringify(named))).features.planReplace).toBe(true);
  });

  it('WP-141: a host names the plan review with features.planReview; an older host has none', () => {
    const host = sampleHostState();
    expect(host.features.planReview).toBe(false);
    const { planReview: _r, ...older } = host.features;
    expect(hostStateSchema.parse({ ...host, features: older }).features.planReview).toBe(false);
    const named = { ...host, features: { ...host.features, planReview: true } };
    expect(hostStateSchema.parse(JSON.parse(JSON.stringify(named))).features.planReview).toBe(true);
  });

  it('WP-141: a plan decision without review parses as null; a review keeps its findings', () => {
    const { review: _none, ...older } = sampleDecisions.plan();
    expect(planDecisionSchema.parse(older).review).toBeNull();
    const review = samplePlanReview({
      findings: [samplePlanFinding(), samplePlanFinding({ id: 'rf2', quote: '' })],
    });
    const parsed = planDecisionSchema.parse(JSON.parse(JSON.stringify(sampleDecisions.plan({ review }))));
    expect(parsed.review?.findings.map((finding) => finding.id)).toEqual(['rf1', 'rf2']);
    const { state: _state, ...noState } = samplePlanFinding();
    expect(planReviewFindingSchema.parse(noState).state).toBe('open');
    expect(planReviewFindingSchema.safeParse(samplePlanFinding({ comment: '' })).success).toBe(false);
    const tooMany = Array.from({ length: LIMITS.planReviewFindings + 1 }, (_, index) =>
      samplePlanFinding({ id: `rf${String(index)}` }),
    );
    expect(planReviewSchema.safeParse(samplePlanReview({ findings: tooMany })).success).toBe(false);
  });

  it('a minimal profile gets every default', () => {
    const profile = profileSchema.parse({
      id: 'standard',
      name: 'Standard',
      createdAt: sampleTime(),
      updatedAt: sampleTime(),
    });
    expect(profile).toMatchObject({
      color: 'slate',
      isDefault: false,
      builtin: false,
      executable: { kind: 'auto' },
      configDir: null,
      env: {},
      contextWindow: null,
      args: [],
      passRawArgs: false,
      defaults: { model: null, permissionMode: null, effort: null },
    });
  });

  it('empty settings get defaults; the patch schema does not inject them', () => {
    expect(settingsSchema.parse({})).toEqual(sampleSettings());
    expect(settingsSchema.parse({ language: 'de', theme: 'light' })).toEqual(
      sampleSettings({ language: 'de', theme: 'light' }),
    );
    expect(settingsPatchSchema.parse({ theme: 'light' })).toEqual({ theme: 'light' });
    expect(Object.keys(settingsPatchSchema.shape).sort()).toEqual(Object.keys(settingsSchema.shape).sort());
  });

  it('WP-92: zoom is a whole percentage from 50 to 200 (default 100)', () => {
    expect(settingsSchema.parse({}).zoom).toBe(100);
    expect(settingsPatchSchema.parse({ zoom: 125 })).toEqual({ zoom: 125 });
    expect(settingsPatchSchema.parse({ zoom: 85 })).toEqual({ zoom: 85 });
    for (const zoom of [49, 201, 110.5, '110']) {
      expect(settingsPatchSchema.safeParse({ zoom }).success).toBe(false);
    }
    expect(ZOOM_LEVELS[0]).toBe(MIN_ZOOM);
    expect(ZOOM_LEVELS.at(-1)).toBe(MAX_ZOOM);
    expect(ZOOM_LEVELS).toContain(DEFAULT_ZOOM);
  });

  it('the detail patch schema does not inject defaults and covers every detail field except entryId', () => {
    expect(sessionDetailPatchSchema.parse({ queue: [] })).toEqual({ queue: [] });
    // WP-110: `review` changes only through the ops review.upsert/review.remove.
    const detailKeys = Object.keys(sessionDetailSchema.shape).filter(
      (k) => k !== 'entryId' && k !== 'review',
    );
    expect(Object.keys(sessionDetailPatchSchema.shape).sort()).toEqual(detailKeys.sort());
  });

  it('a minimal transcript item fills its defaults', () => {
    const item = transcriptItemSchema.parse({
      id: 'u1',
      order: 1,
      at: sampleTime(),
      kind: 'user_message',
      text: { text: 'hi' },
    });
    expect(item).toEqual({
      id: 'u1',
      order: 1,
      at: sampleTime(),
      parentToolUseId: null,
      kind: 'user_message',
      text: { text: 'hi', truncated: null },
      attachments: [],
      origin: 'human',
      originKind: null,
      slashCommand: null,
      priority: null,
      source: 'local',
    });
  });
});

describe('round trips', () => {
  it('registry, profiles, settings, decisions files', () => {
    expectRoundTrip(registryFileSchema, { schemaVersion: REGISTRY_SCHEMA_VERSION, entries: [sampleEntry()] });
    expectRoundTrip(profilesFileSchema, { schemaVersion: 1, profiles: [sampleProfile()] });
    expectRoundTrip(settingsFileSchema, { schemaVersion: 1, settings: sampleSettings({ language: 'de' }) });
    expectRoundTrip(decisionRecordsFileSchema, {
      schemaVersion: 1,
      records: [
        {
          id: SAMPLE_IDS.decision,
          kind: 'plan',
          conversationId: SAMPLE_IDS.conversation,
          toolUseId: 'toolu_1',
          toolName: 'ExitPlanMode',
          requester: { kind: 'main' },
          createdAt: sampleTime(),
          resolvedAt: sampleTime(5),
          outcome: sampleOutcomes.plan_approved,
          planVersion: 1,
          planFilePath: 'C:\\plans\\a.md',
          decision: null,
          annotations: [samplePlanAnnotation()],
        },
        sampleDecisionRecord(),
        sampleDecisionRecord({
          id: sampleDecisions.permission().id,
          kind: 'permission',
          decision: sampleDecisions.permission(),
          planVersion: null,
          planFilePath: null,
        }),
      ],
    });
  });

  it('an entry keeps unread and the context gauge (R0-17)', () => {
    expectRoundTrip(entrySchema, sampleEntry({ unread: true, context: null }));
    expectRoundTrip(entrySchema, sampleEntry());
  });

  it('WP-63: a stored gauge without the autocompact fields loads with null; the fields round-trip', () => {
    const { autoCompactThreshold: _threshold, isAutoCompactEnabled: _enabled, ...old } = sampleContextGauge();
    expect(contextGaugeSchema.parse(old)).toEqual({
      ...old,
      autoCompactThreshold: null,
      isAutoCompactEnabled: null,
    });
    expectRoundTrip(
      contextGaugeSchema,
      sampleContextGauge({ autoCompactThreshold: 400_000, isAutoCompactEnabled: true }),
    );
    // A token count: whole and not negative.
    expect(contextGaugeSchema.safeParse({ ...old, autoCompactThreshold: -1 }).success).toBe(false);
    expect(contextGaugeSchema.safeParse({ ...old, autoCompactThreshold: 1.5 }).success).toBe(false);
    // The breakdown inherits both fields (no fields of its own any more).
    const breakdown = sampleContextBreakdown({ autoCompactThreshold: 967_000 });
    expectRoundTrip(contextBreakdownSchema, breakdown);
    expect(contextBreakdownSchema.parse({ ...breakdown, autoCompactThreshold: undefined })).toMatchObject({
      autoCompactThreshold: null,
    });
  });

  it('init info accepts an unknown (null) permission mode of a newer CLI (R0-05)', () => {
    const base = sampleDetail().init;
    expect(base).not.toBeNull();
    if (base !== null)
      expectRoundTrip(sessionDetailSchema, sampleDetail({ init: { ...base, permissionMode: null } }));
  });

  it('host state, summary, detail', () => {
    expectRoundTrip(hostStateSchema, sampleHostState());
    expectRoundTrip(sessionSummarySchema, sampleSummary());
    expectRoundTrip(sessionDetailSchema, sampleDetail());
  });

  it('host state: nativeNotifications is additive with default false (WP22-03)', () => {
    const { nativeNotifications: _omitted, ...older } = sampleHostState();
    expect(hostStateSchema.parse(older).nativeNotifications).toBe(false);
    expectRoundTrip(hostStateSchema, sampleHostState({ nativeNotifications: true }));
    expect(hostStateSchema.safeParse({ ...older, nativeNotifications: 'yes' }).success).toBe(false);
  });

  it.each(Object.entries(sampleItems))('item %s', (_name, factory) => {
    expectRoundTrip(transcriptItemSchema, factory());
  });

  it.each(Object.entries(sampleSystemItems))('system event %s', (event, factory) => {
    const item = factory();
    expect(item.event).toBe(event);
    expectRoundTrip(transcriptItemSchema, item);
  });

  it('sampleSystemItems covers every system event of the schema', () => {
    const events = systemItemSchema.options.map((option) => option.shape.event.value);
    expect(Object.keys(sampleSystemItems).sort()).toEqual([...events].sort());
  });

  it('a tool call with subagent parent, task, decision and image result', () => {
    expectRoundTrip(
      transcriptItemSchema,
      sampleItems.toolCall({
        parentToolUseId: 'toolu_parent',
        status: 'awaiting_decision',
        inputPartial: '{"comm',
        inputTruncated: { totalChars: 100_000, blobId: SAMPLE_IDS.blob },
        result: {
          isError: true,
          content: [
            { type: 'text', text: { text: 'x', truncated: { totalChars: 60_000, blobId: SAMPLE_IDS.blob } } },
            {
              type: 'image',
              image: {
                blobId: SAMPLE_IDS.blob,
                mediaType: 'image/png',
                bytes: 1,
                width: null,
                height: null,
                name: null,
              },
            },
          ],
          structured: null,
          structuredTruncated: null,
          at: sampleTime(),
        },
        task: {
          taskId: 't1',
          taskType: 'local_agent',
          status: 'running',
          description: 'Explore',
          subagentType: 'Explore',
          isBackgrounded: true,
          summary: null,
          outputFile: null,
          activity: null,
          activityAt: null,
          usage: { totalTokens: 10, toolUses: 1, durationMs: 100 },
          startedAt: sampleTime(),
          endedAt: null,
        },
        decision: {
          decisionId: SAMPLE_IDS.decision,
          kind: 'permission',
          planVersion: null,
          outcome: sampleOutcomes.allowed,
        },
      }),
    );
  });

  it.each(Object.entries(sampleDecisions))('decision %s', (_name, factory) => {
    expectRoundTrip(decisionSchema, factory());
  });

  it('a subagent requester and an expired decision', () => {
    expectRoundTrip(
      decisionSchema,
      sampleDecisions.plan({
        state: 'expired',
        requester: { kind: 'subagent', agentId: 'a1', description: 'Plan agent', parentToolUseId: 'toolu_p' },
      }),
    );
  });

  it.each(Object.entries(sampleResponses))('response %s', (_name, response) => {
    expectRoundTrip(decisionResponseSchema, response);
  });

  it.each(Object.entries(sampleOutcomes))('outcome %s', (type, outcome) => {
    expect(outcome.type).toBe(type);
    expectRoundTrip(decisionOutcomeSchema, outcome);
  });
});

describe('negative cases', () => {
  it('rejects wrong ids', () => {
    expect(entrySchema.safeParse(sampleEntry({ id: 'en_123' })).success).toBe(false);
    expect(entrySchema.safeParse(sampleEntry({ profileId: 'pf_xyz' })).success).toBe(false);
    expect(decisionSchema.safeParse(sampleDecisions.permission({ id: sampleId('cv') })).success).toBe(false);
  });

  it('rejects an entry without conversations', () => {
    expect(entrySchema.safeParse(sampleEntry({ conversations: [] })).success).toBe(false);
  });

  it('rejects a question decision without questions', () => {
    expect(decisionSchema.safeParse(sampleDecisions.question({ questions: [] })).success).toBe(false);
  });

  it('rejects a plan decision without approve modes', () => {
    expect(decisionSchema.safeParse(sampleDecisions.plan({ approveModes: [] })).success).toBe(false);
  });

  it('rejects a context window outside 100k–1M', () => {
    expect(profileSchema.safeParse(sampleProfile({ contextWindow: 99_999 })).success).toBe(false);
    expect(profileSchema.safeParse(sampleProfile({ contextWindow: 1_000_001 })).success).toBe(false);
    expect(profileSchema.safeParse(sampleProfile({ contextWindow: 200_000 })).success).toBe(true);
  });

  it('rejects unknown item kinds, system events and rule destinations', () => {
    expect(
      transcriptItemSchema.safeParse({ ...sampleItems.assistantText(), kind: 'brand_new' }).success,
    ).toBe(false);
    expect(
      transcriptItemSchema.safeParse({ ...sampleSystemItems.interrupted(), event: 'brand_new' }).success,
    ).toBe(false);
    expect(
      decisionResponseSchema.safeParse({
        kind: 'permission',
        response: { behavior: 'allow', remember: 'cliArg' },
      }).success,
    ).toBe(false);
  });

  it('rejects an empty plan revision', () => {
    expect(
      decisionResponseSchema.safeParse({ kind: 'plan', response: { behavior: 'revise', feedback: '' } })
        .success,
    ).toBe(false);
  });

  it('caps client input fields (R0-08)', () => {
    const plan = (editedPlan: string) =>
      decisionResponseSchema.safeParse({
        kind: 'plan',
        response: { behavior: 'approve', mode: 'default', editedPlan },
      }).success;
    expect(plan('x'.repeat(LIMITS.planChars))).toBe(true);
    expect(plan('x'.repeat(LIMITS.planChars + 1))).toBe(false);

    const answer = (a: Record<string, unknown>, count = 1) =>
      decisionResponseSchema.safeParse({
        kind: 'question',
        response: {
          behavior: 'answer',
          answers: Array.from({ length: count }, () => ({ question: 'Q?', selected: ['A'], ...a })),
        },
      }).success;
    expect(answer({})).toBe(true);
    expect(answer({}, LIMITS.answersMax)).toBe(true);
    expect(answer({}, LIMITS.answersMax + 1)).toBe(false);
    expect(answer({ question: 'q'.repeat(LIMITS.questionChars + 1) })).toBe(false);
    expect(answer({ selected: Array.from({ length: LIMITS.selectedMax + 1 }, () => 'A') })).toBe(false);
    expect(answer({ selected: ['a'.repeat(LIMITS.answerChars + 1)] })).toBe(false);
    expect(answer({ otherText: 'o'.repeat(LIMITS.answerChars + 1) })).toBe(false);
    expect(answer({ notes: 'n'.repeat(LIMITS.answerChars + 1) })).toBe(false);
  });

  it('rejects a host state without profiles', () => {
    expect(hostStateSchema.safeParse(sampleHostState({ profiles: [] })).success).toBe(false);
  });
});

describe('registry helpers', () => {
  const entry = sampleEntry({
    conversations: [
      sampleConversation({
        id: sampleId('cv', 1),
        sessionId: 's1',
        endedAt: sampleTime(10),
        endReason: 'clear',
      }),
      sampleConversation({
        id: sampleId('cv', 2),
        sessionId: null,
        endedAt: sampleTime(20),
        endReason: 'clear',
      }),
      sampleConversation({ id: sampleId('cv', 3), sessionId: 's3' }),
    ],
  });

  it('current conversation and session id come from the last conversation', () => {
    expect(currentConversation(entry).id).toBe(sampleId('cv', 3));
    expect(currentSessionId(entry)).toBe('s3');
    expect(
      currentSessionId(sampleEntry({ conversations: [sampleConversation({ sessionId: null })] })),
    ).toBeNull();
  });

  it('previous session ids skip conversations without a session id', () => {
    expect(previousSessionIds(entry)).toEqual(['s1']);
    expect(previousSessionIds(sampleEntry())).toEqual([]);
  });
});

describe('Phase 2 contracts (WP-30 §4.5)', () => {
  it('profile input: valid sample, limits, no unknown flags for env keys', () => {
    expectRoundTrip(profileInputSchema, sampleProfileInput());
    expectRoundTrip(
      profileInputSchema,
      sampleProfileInput({ id: 'standard', executable: { kind: 'path', path: 'C:\\c\\claude.exe' } }),
    );
    expect(profileInputSchema.safeParse(sampleProfileInput({ name: '   ' })).success).toBe(false);
    expect(profileInputSchema.safeParse(sampleProfileInput({ env: { 'A=B': 'x' } })).success).toBe(false);
    expect(profileInputSchema.safeParse(sampleProfileInput({ env: { ' A': 'x' } })).success).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: LIMITS.profileEnvMax + 1 }, (_, i) => [`V${String(i)}`, 'x']),
    );
    expect(profileInputSchema.safeParse(sampleProfileInput({ env: many })).success).toBe(false);
    expect(
      profileInputSchema.safeParse(
        sampleProfileInput({ args: Array.from({ length: LIMITS.profileArgsMax + 1 }, () => '-v') }),
      ).success,
    ).toBe(false);
    expect(
      profileInputSchema.safeParse(
        sampleProfileInput({ defaults: { model: '-x', permissionMode: null, effort: null } }),
      ).success,
    ).toBe(false);
  });

  it('profile summary: Phase-2 fields are additive with defaults', () => {
    const { defaults: _d, configDir: _c, issues: _i, entryCount: _e, ...older } = sampleProfileSummary();
    expect(profileSummarySchema.parse(older)).toEqual(sampleProfileSummary());
    expectRoundTrip(
      profileSummarySchema,
      sampleProfileSummary({ issues: [sampleProfileIssue()], entryCount: 3 }),
    );
    expectRoundTrip(profileIssueSchema, sampleProfileIssue({ level: 'warning' }));
    expect(profileIssueSchema.safeParse({ ...sampleProfileIssue(), level: 'fatal' }).success).toBe(false);
  });

  it('settings: partial notification objects fill their defaults; the patch needs whole objects', () => {
    expect(notificationSettingsSchema.parse({})).toEqual(sampleNotificationSettings());
    const parsed = notificationSettingsSchema.parse({
      events: { done: { toast: false, sound: false, soundId: 'ping' } },
    });
    expect(parsed.events.done).toEqual({ toast: false, sound: false, soundId: 'ping' });
    expect(parsed.events.permission).toEqual(DEFAULT_NOTIFICATION_EVENTS.permission);
    expect(settingsPatchSchema.safeParse({ notifications: { volume: 0.5 } }).success).toBe(false);
    expect(
      settingsPatchSchema.safeParse({ notifications: sampleNotificationSettings({ volume: 0.5 }) }).success,
    ).toBe(true);
    expect(settingsPatchSchema.safeParse({ port: 80 }).success).toBe(false);
    expect(settingsPatchSchema.safeParse({ port: null }).success).toBe(true);
    expect(settingsPatchSchema.safeParse({ idleSleep: { enabled: true, minutes: 4 } }).success).toBe(false);
    expect(
      settingsPatchSchema.safeParse({ notifications: sampleNotificationSettings({ volume: 1.5 }) }).success,
    ).toBe(false);
    // Phase 2 left the editor out (WP-30 F1); Phase 3 adds it (ADR-144).
    expect('editor' in settingsSchema.shape).toBe(true);
  });

  it('host state: port and systemIntegration are additive', () => {
    const { port: _p, systemIntegration: _s, ...older } = sampleHostState();
    expect(hostStateSchema.parse(older)).toMatchObject({ port: null, systemIntegration: false });
  });

  it('entry: gitBranch, external, continueAt default to null; end reason switched', () => {
    const { gitBranch: _g, external: _x, continueAt: _c, ...older } = sampleEntry();
    expect(entrySchema.parse(older)).toEqual(sampleEntry());
    expectRoundTrip(
      entrySchema,
      sampleEntry({ external: sampleExternalHandoff(), continueAt: sampleTime(600), gitBranch: 'main' }),
    );
    expectRoundTrip(
      entrySchema,
      sampleEntry({
        conversations: [
          sampleConversation({ id: sampleId('cv', 2), endedAt: sampleTime(5), endReason: 'switched' }),
          sampleConversation(),
        ],
      }),
    );
    expect(externalHandoffSchema.safeParse(sampleExternalHandoff({ pid: 0 })).success).toBe(false);
    expect(REGISTRY_SCHEMA_VERSION).toBe(2);
  });

  it('102e: a handoff names its terminal; older records and summaries have none', () => {
    const { terminalId: _t, ...older } = sampleExternalHandoff();
    expect(externalHandoffSchema.parse(older).terminalId).toBeNull();
    const terminalId = `tm_${'b'.repeat(32)}`;
    expectRoundTrip(externalHandoffSchema, sampleExternalHandoff({ terminalId }));
    expect(externalHandoffSchema.safeParse(sampleExternalHandoff({ terminalId: 'tm_x' })).success).toBe(
      false,
    );
    expect(
      sessionSummarySchema.parse({
        ...sampleSummary(),
        external: { since: sampleTime(), pid: null, running: true },
      }).external?.terminalId,
    ).toBeNull();
  });

  it('102e: HostState.homeDir defaults to null', () => {
    const { homeDir: _h, ...older } = sampleHostState();
    expect(hostStateSchema.parse(older).homeDir).toBeNull();
    expectRoundTrip(hostStateSchema, sampleHostState({ homeDir: '/home/demo' }));
  });

  it('summary.external and the handoff item default sensibly', () => {
    const { external: _x, ...older } = sampleSummary();
    expect(sessionSummarySchema.parse(older).external).toBeNull();
    expectRoundTrip(
      sessionSummarySchema,
      sampleSummary({ external: { since: sampleTime(), pid: 4242, running: false, terminalId: null } }),
    );
    const { importedItems: _n, ...handoff } = sampleSystemItems.handoff({ phase: 'external' });
    expect(transcriptItemSchema.parse(handoff)).toEqual(
      sampleSystemItems.handoff({ phase: 'external', importedItems: 0 }),
    );
  });

  it('folder listing', () => {
    expectRoundTrip(fsListingSchema, sampleFsListing());
    expectRoundTrip(
      fsListingSchema,
      sampleFsListing({
        path: null,
        parent: null,
        entries: [
          { name: 'C:', path: 'C:\\', kind: 'drive', hidden: false },
          { name: 'user', path: 'C:\\Users\\user', kind: 'home', hidden: false },
        ],
      }),
    );
    const withFile: unknown = {
      ...sampleFsListing(),
      entries: [{ name: 'x', path: 'x', kind: 'file', hidden: false }],
    };
    expect(fsListingSchema.safeParse(withFile).success).toBe(false);
  });
});

describe('Phase 3 contracts (WP-50 §4.5)', () => {
  const issuesOf = (value: unknown): string[] => {
    const parsed = editorSettingsSchema.safeParse(value);
    return parsed.success
      ? []
      : parsed.error.issues.map((issue) => `${issue.path.join('.')}:${issue.message}`);
  };

  it('editor: default is Notepad++ without override; old settings files get it', () => {
    expect(defaultEditorSettings()).toEqual({ preset: 'notepadpp', executable: null, args: [] });
    expect(defaultEditorSettings()).not.toBe(defaultEditorSettings());
    expect(settingsSchema.parse({}).editor).toEqual(defaultEditorSettings());
    expect(settingsPatchSchema.parse({}).editor).toBeUndefined();
    expect(EDITOR_PRESET_ARGS.notepadpp).toContain('{file}');
    expect(EDITOR_PRESET_ARGS.vscode.some((arg) => arg.includes('{file}'))).toBe(true);
  });

  it('102e: editor presets per platform with argument templates', () => {
    expect(editorPresetsFor('win32')).toEqual(['notepadpp', 'vscode', 'custom', 'system']);
    expect(editorPresetsFor('posix')).toEqual([
      'vscode',
      'vscodium',
      'zed',
      'sublime',
      'kate',
      'gnome_text_editor',
      'gedit',
      'custom',
      'system',
    ]);
    for (const [preset, args] of Object.entries(EDITOR_PRESET_ARGS)) {
      expect(
        args.some((arg) => arg.includes('{file}')),
        preset,
      ).toBe(true);
    }
    expect(issuesOf({ preset: 'kate', executable: null, args: [] })).toEqual([]);
    expect(issuesOf({ preset: 'zed', executable: '/usr/bin/zed', args: [] })).toEqual([]);
  });

  it('102e: console.terminalEmulator – absolute and safe by its own shape, no block list', () => {
    expect(
      consoleSettingsSchema.parse({ defaultShell: 'cmd', gitBashWindow: 'mintty', gitDir: null }),
    ).toEqual(DEFAULT_CONSOLE_SETTINGS);
    const valid = (terminalEmulator: string | null) =>
      consoleSettingsSchema.safeParse({ ...DEFAULT_CONSOLE_SETTINGS, terminalEmulator }).success;
    expect(valid(null)).toBe(true);
    expect(valid('/usr/bin/kitty')).toBe(true);
    // Terminal emulators are what is meant here (unlike the editor's block list).
    expect(valid('/usr/bin/xterm')).toBe(true);
    expect(valid('C:\\Program Files\\WezTerm\\wezterm-gui.exe')).toBe(true);
    expect(valid('kitty')).toBe(false);
    expect(valid('')).toBe(false);
    expect(valid('/usr/bin/../bin/kitty')).toBe(false);
  });

  it('editor: presets, overrides and a custom template', () => {
    expect(issuesOf({ preset: 'vscode', executable: null, args: [] })).toEqual([]);
    expect(issuesOf({ preset: 'system', executable: null, args: [] })).toEqual([]);
    expect(
      issuesOf({ preset: 'notepadpp', executable: 'D:\\Tools\\Notepad++\\notepad++.exe', args: [] }),
    ).toEqual([]);
    expect(
      issuesOf({ preset: 'custom', executable: 'C:\\Tools\\Edit.EXE', args: ['-l', '{line}', '{file}'] }),
    ).toEqual([]);
    expect(issuesOf({ preset: 'emacs', executable: null, args: [] })).not.toEqual([]);
  });

  it('editor: the executable must be a safe absolute .exe outside the blocklist', () => {
    const exe = (executable: string) => issuesOf({ preset: 'notepadpp', executable, args: [] });
    expect(exe('notepad++.exe')).toEqual(['executable:path']);
    expect(exe('\\\\server\\share\\edit.exe')).toEqual(['executable:path']);
    expect(exe('C:\\Tools\\edit.bat')).toEqual(['executable:not_exe']);
    expect(exe('C:\\Tools\\edit.exe.lnk')).toEqual(['executable:not_exe']);
    expect(exe('C:\\Windows\\System32\\cmd.exe')).toEqual(['executable:blocked']);
    expect(exe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\PowerShell.exe')).toEqual([
      'executable:blocked',
    ]);
    expect(exe('C:\\Windows\\explorer.exe')).toEqual(['executable:blocked']);
    expect(exe('D:\\x\\RunDll32.EXE')).toEqual(['executable:blocked']);
    // R5-03: GUI programs that execute the file they are given.
    expect(exe('C:\\Windows\\hh.exe')).toEqual(['executable:blocked']);
    expect(exe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell_ise.exe')).toEqual([
      'executable:blocked',
    ]);
    for (const name of EDITOR_BLOCKED_EXECUTABLES) {
      expect(editorExecutableIssue(`C:\\x\\${name.toUpperCase()}`)).toBe('blocked');
    }
    expect(editorExecutableIssue('C:\\Program Files\\Microsoft VS Code\\Code.exe')).toBeNull();
  });

  it('editor: custom needs an executable and a {file} argument; limits apply', () => {
    expect(issuesOf({ preset: 'custom', executable: null, args: ['{file}'] })).toEqual([
      'executable:required',
    ]);
    expect(issuesOf({ preset: 'custom', executable: 'C:\\e.exe', args: ['-n', '{line}'] })).toEqual([
      'args:file_placeholder',
    ]);
    expect(issuesOf({ preset: 'custom', executable: 'C:\\e.exe', args: [] })).toEqual([
      'args:file_placeholder',
    ]);
    const many = Array.from({ length: LIMITS.editorArgsMax + 1 }, () => '{file}');
    expect(issuesOf({ preset: 'custom', executable: 'C:\\e.exe', args: many })).not.toEqual([]);
    expect(issuesOf({ preset: 'custom', executable: 'C:\\e.exe', args: ['', '{file}'] })).not.toEqual([]);
  });

  it('default program only for harmless extensions (C.10)', () => {
    for (const ext of DEFAULT_PROGRAM_EXTENSIONS) {
      expect(isDefaultProgramAllowed(`D:\\work\\file.${ext.toUpperCase()}`)).toBe(true);
    }
    expect(isDefaultProgramAllowed('D:\\work\\run.exe')).toBe(false);
    expect(isDefaultProgramAllowed('D:\\work\\run.bat')).toBe(false);
    expect(isDefaultProgramAllowed('D:\\work\\notes.txt.lnk')).toBe(false);
    expect(isDefaultProgramAllowed('D:\\work\\page.html')).toBe(true);
    expect(isDefaultProgramAllowed('D:\\work\\page.hta')).toBe(false);
    expect(isDefaultProgramAllowed('D:\\work\\page.xhtml')).toBe(false);
    expect(isDefaultProgramAllowed('D:\\work\\Makefile')).toBe(false);
    expect(isDefaultProgramAllowed('D:\\work\\.md')).toBe(false);
  });

  it('default program on POSIX (WP-102): same extensions, POSIX base names', () => {
    expect(isDefaultProgramAllowed('/home/user/notes.MD', POSIX_PATHS)).toBe(true);
    expect(isDefaultProgramAllowed('/home/user/run.sh', POSIX_PATHS)).toBe(false);
    expect(isDefaultProgramAllowed('/home/user/a.d/Makefile', POSIX_PATHS)).toBe(false);
    expect(isDefaultProgramAllowed('/home/user/.md', POSIX_PATHS)).toBe(false);
  });

  it('editor on POSIX (WP-102): absolute and safe, no .exe needed, POSIX block list', () => {
    const posix = (executable: string) => editorExecutableIssue(executable, POSIX_PATHS);
    expect(posix('/usr/bin/code')).toBeNull();
    expect(posix('/opt/sublime_text/sublime_text')).toBeNull();
    expect(posix('/snap/bin/notepad-plus-plus')).toBeNull();
    expect(posix('code')).toBe('path');
    expect(posix('/usr/bin/../bin/code')).toBe('path');
    expect(posix('C:\\Tools\\Code.exe')).toBe('path');
    expect(posix('/proc/self/exe')).toBe('path');
    expect(posix('/usr/bin/bash')).toBe('blocked');
    expect(posix('/usr/bin/python3.12')).toBe('blocked');
    // Security review WP-109: versioned and suffixed names, more programs that run others.
    expect(posix('/usr/bin/perl5.38-x86_64-linux-gnu')).toBe('blocked');
    expect(posix('/usr/bin/pypy3')).toBe('blocked');
    expect(posix('/usr/bin/gjs')).toBe('blocked');
    expect(posix('/usr/bin/x-terminal-emulator')).toBe('blocked');
    expect(posix('/usr/bin/xdg-open')).toBe('blocked');
    for (const name of EDITOR_BLOCKED_POSIX_EXECUTABLES) {
      expect(posix(`/usr/local/bin/${name.toUpperCase()}`)).toBe('blocked');
    }
    // The default rules stay Windows (existing callers).
    expect(editorExecutableIssue('/usr/bin/code')).toBe('path');
    expect(editorExecutableIssue('C:\\x\\Code.exe', WIN32_PATHS)).toBeNull();
  });

  it('editor schema accepts a path of either shape; each by its own rules (WP-102)', () => {
    const exe = (executable: string) => issuesOf({ preset: 'custom', executable, args: ['{file}'] });
    expect(exe('/usr/bin/code')).toEqual([]);
    expect(exe('/usr/bin/zsh')).toEqual(['executable:blocked']);
    expect(exe('/usr/bin/../zsh')).toEqual(['executable:path']);
    expect(exe('C:\\Tools\\edit.bat')).toEqual(['executable:not_exe']);
    expect(exe('usr/bin/code')).toEqual(['executable:path']);
  });

  it('shell kinds per platform (WP-102)', () => {
    expect(SHELL_KINDS).toEqual([...WINDOWS_SHELL_KINDS, ...POSIX_SHELL_KINDS]);
    expect(shellKindsFor('win32')).toEqual(['cmd', 'powershell', 'gitbash']);
    expect(shellKindsFor('posix')).toEqual(['login', 'bash', 'zsh', 'fish', 'pwsh']);
    expect(defaultShellFor('win32')).toBe('cmd');
    expect(defaultShellFor('posix')).toBe('login');
  });

  it('coupling level and event detail have defaults for older files and servers (WP-102)', () => {
    const { level: _record, ...olderRecord } = sampleRemotePeerRecord({ level: 'manage' });
    expect(remotePeerRecordSchema.parse(olderRecord).level).toBe('control');
    expect(remotePeerRecordSchema.parse(sampleRemotePeerRecord({ level: 'manage' })).level).toBe('manage');
    expect(remotePeerRecordSchema.safeParse({ ...olderRecord, level: 'root' }).success).toBe(false);
    const { level: _peer, ...olderPeer } = sampleRemotePeer();
    expect(remotePeerSchema.parse(olderPeer).level).toBe('control');
    const { detail: _detail, ...olderEvent } = sampleRemoteEvent();
    expect(remoteEventSchema.parse(olderEvent).detail).toBeNull();
    const command = sampleRemoteEvent({ kind: 'manage_command', detail: 'settings.update', rejected: false });
    expect(remoteEventSchema.parse(command)).toEqual(command);
  });

  it('host capabilities default to the Windows set for older servers (WP-102)', () => {
    const { capabilities, ...older } = sampleHostState();
    expect(capabilities).toEqual(WINDOWS_HOST_CAPABILITIES);
    expect(hostStateSchema.parse(older).capabilities).toEqual(WINDOWS_HOST_CAPABILITIES);
    const server = { ...WINDOWS_HOST_CAPABILITIES, desktop: false, editor: false, autostart: false };
    expect(hostStateSchema.parse({ ...older, platform: 'linux', capabilities: server }).capabilities).toEqual(
      server,
    );
  });

  it('additive defaults: task outputFile, plan_approved.freshContext, category id, detail fields', () => {
    const task = transcriptItemSchema.parse({
      ...sampleItems.toolCall(),
      task: { taskId: 't', status: 'running' },
    });
    expect(task.kind === 'tool_call' ? task.task?.outputFile : 'x').toBeNull();
    expect(decisionOutcomeSchema.parse({ type: 'plan_approved', mode: 'auto', edited: false })).toEqual({
      type: 'plan_approved',
      mode: 'auto',
      edited: false,
      freshContext: false,
    });
    const older: Record<string, unknown> = { ...sampleDetail() };
    delete older.todos;
    delete older.planFile;
    delete older.latestPlanVersion;
    expect(sessionDetailSchema.parse(older)).toEqual(sampleDetail());
    expect(sessionDetailPatchSchema.parse({ todos: null })).toEqual({ todos: null });
    expect(sessionDetailSchema.safeParse({ ...sampleDetail(), latestPlanVersion: 0 }).success).toBe(false);
    expect(
      decisionResponseSchema.parse({
        kind: 'plan',
        response: { behavior: 'approve_fresh_context', mode: 'auto' },
      }),
    ).toEqual(sampleResponses.planApproveFresh);
  });

  it('task list: capped items, known statuses', () => {
    expectRoundTrip(todoListSchema, sampleTodoList());
    const item = { id: '0', content: 'x', status: 'pending', activeForm: null };
    const tooMany = {
      ...sampleTodoList(),
      items: Array.from({ length: LIMITS.todoItemsMax + 1 }, () => item),
    };
    expect(todoListSchema.safeParse(tooMany).success).toBe(false);
    const unknownStatus = { ...sampleTodoList(), items: [{ ...item, status: 'blocked' }] };
    expect(todoListSchema.safeParse(unknownStatus).success).toBe(false);
  });

  it('files: info, stat result, session index file', () => {
    expectRoundTrip(fileInfoSchema, sampleFileInfo());
    expectRoundTrip(fileStatResultSchema, sampleFileStatResult(false));
    expect(fileStatResultSchema.safeParse({ path: 'x', ok: false, file: sampleFileInfo() }).success).toBe(
      false,
    );
    expect(sessionFileSchema.safeParse(sampleSessionFile({ ops: [] })).success).toBe(false);
    const file = sessionFilesFileSchema.parse({
      schemaVersion: SESSION_FILES_SCHEMA_VERSION,
      files: [sampleSessionFile()],
    });
    expect(file.backfilled).toBe(false);
    // Version 1 files go through the migration of the session index (WP-129), never straight in.
    expect(sessionFilesFileSchema.safeParse({ schemaVersion: 1, files: [] }).success).toBe(false);
    expect(sessionFilesFileSchema.safeParse({ schemaVersion: 3, files: [] }).success).toBe(false);
    expect(sessionFileSchema.safeParse(sampleSessionFile({ ops: ['sent'] })).success).toBe(true);
    const tooMany = Array.from({ length: LIMITS.sessionFilesMax + 1 }, () => sampleSessionFile());
    expect(
      sessionFilesFileSchema.safeParse({ schemaVersion: SESSION_FILES_SCHEMA_VERSION, files: tooMany })
        .success,
    ).toBe(false);
  });

  it('plan versions and the plan file', () => {
    expectRoundTrip(planVersionInfoSchema, samplePlanVersionInfo());
    expectRoundTrip(
      planVersionInfoSchema,
      samplePlanVersionInfo({
        resolvedAt: sampleTime(8),
        outcome: sampleOutcomes.plan_approved,
        stored: false,
      }),
    );
    expectRoundTrip(planFileRefSchema, samplePlanFileRef());
  });
});

describe('WP-64 contracts (Remote Control)', () => {
  it('old files and summaries load with Remote Control off', () => {
    const { remoteControlWanted: _wanted, ...oldEntry } = sampleEntry();
    expect(entrySchema.parse(oldEntry).remoteControlWanted).toBe(false);
    const { bridgeSessionId: _bridge, sessionUrl: _url, ...oldConversation } = sampleConversation();
    expect(conversationSchema.parse(oldConversation)).toMatchObject({
      bridgeSessionId: null,
      sessionUrl: null,
    });
    const { remoteControl: _rc, ...oldSummary } = sampleSummary();
    expect(sessionSummarySchema.parse(oldSummary).remoteControl).toEqual({
      state: 'off',
      sessionUrl: null,
      error: null,
      wanted: false,
    });
    expect(settingsSchema.parse({}).remoteControl).toEqual({ newSessions: 'follow_claude' });
    expect(settingsPatchSchema.parse({})).toEqual({});
    const { remoteControlDefault: _default, ...oldHost } = sampleHostState();
    expect(hostStateSchema.parse(oldHost).remoteControlDefault).toBeNull();
    const { source: _source, ...oldItem } = sampleItems.userMessage();
    expect(transcriptItemSchema.parse(oldItem)).toMatchObject({ source: 'local' });
  });

  it('round trips with a connected bridge, a remote prompt and answered_elsewhere', () => {
    const url = 'https://claude.ai/code/session_01ExampleSessionId000000';
    expectRoundTrip(
      entrySchema,
      sampleEntry({
        remoteControlWanted: true,
        conversations: [
          sampleConversation({ bridgeSessionId: 'cse_01ExampleSessionId000000', sessionUrl: url }),
        ],
      }),
    );
    expectRoundTrip(
      sessionSummarySchema,
      sampleSummary({ remoteControl: { state: 'connected', sessionUrl: url, error: null, wanted: true } }),
    );
    expectRoundTrip(
      sessionSummarySchema,
      sampleSummary({
        remoteControl: {
          state: 'failed',
          sessionUrl: null,
          error: { code: 'REMOTE_CONTROL_AUTH', params: {} },
          wanted: true,
        },
      }),
    );
    expectRoundTrip(transcriptItemSchema, sampleItems.userMessage({ source: 'remote', priority: null }));
    expectRoundTrip(decisionOutcomeSchema, sampleOutcomes.answered_elsewhere);
    expectRoundTrip(settingsSchema, sampleSettings({ remoteControl: { newSessions: 'on' } }));
  });

  it('session links: only https://claude.ai (and subdomains), nothing else', () => {
    expect(isClaudeSessionUrl('https://claude.ai/code/session_01ExampleSessionId000000')).toBe(true);
    expect(isClaudeSessionUrl('https://claude.ai')).toBe(true);
    expect(isClaudeSessionUrl('https://app.claude.ai/code?environment=')).toBe(true);
    for (const bad of [
      'http://claude.ai/code/session_x',
      'https://claude.ai.evil.com/x',
      'https://evil.com@claude.ai/x',
      'https://claude.ai:8443/x',
      'https://evilclaude.ai/x',
      'javascript:alert(1)',
      'https://claude.ai/ x',
      '',
    ]) {
      expect(isClaudeSessionUrl(bad), bad).toBe(false);
    }
    expect(
      conversationSchema.safeParse(sampleConversation({ sessionUrl: 'https://example.com/' })).success,
    ).toBe(false);
  });

  it('active bridge states (never sleep, ADR-105)', () => {
    expect(isRemoteControlActive('connecting')).toBe(true);
    expect(isRemoteControlActive('connected')).toBe(true);
    expect(isRemoteControlActive('reconnecting')).toBe(true);
    expect(isRemoteControlActive('off')).toBe(false);
    expect(isRemoteControlActive('failed')).toBe(false);
  });
});

describe('WP-70 contracts (login per profile, output style per project)', () => {
  it('a profile summary without login loads idle; a login state round-trips without account data', () => {
    const { login: _login, ...old } = sampleProfileSummary();
    expect(profileSummarySchema.parse(old).login).toEqual(IDLE_PROFILE_LOGIN);
    const waiting = sampleProfileSummary({
      login: {
        state: 'waiting',
        url: 'https://login.parallax.invalid/oauth/authorize?code=true&state=s1',
        manualUrl: 'https://login.parallax.invalid/oauth/authorize?code=true&state=s1',
        subscriptionType: null,
        error: null,
        at: sampleTime(5),
      },
    });
    expectRoundTrip(profileSummarySchema, waiting);
    const failed = {
      ...IDLE_PROFILE_LOGIN,
      state: 'failed' as const,
      error: { code: 'LOGIN_BLOCKED' as const, params: {} },
      at: sampleTime(6),
    };
    expect(profileLoginSchema.parse(failed)).toEqual(failed);
    // Only http(s) links; unknown keys (e-mail, organization) are dropped by the schema.
    expect(profileLoginSchema.safeParse({ ...failed, url: 'javascript:alert(1)' }).success).toBe(false);
    expect(profileLoginSchema.parse({ ...failed, email: 'x@example.invalid' })).not.toHaveProperty('email');
  });

  it('summary.outputStyle and detail.availableOutputStyles default for old data; the patch never injects them', () => {
    const { outputStyle: _style, ...oldSummary } = sampleSummary();
    expect(sessionSummarySchema.parse(oldSummary).outputStyle).toBeNull();
    expectRoundTrip(sessionSummarySchema, sampleSummary({ outputStyle: 'Explanatory' }));
    const { availableOutputStyles: _available, ...oldDetail } = sampleDetail();
    expect(sessionDetailSchema.parse(oldDetail).availableOutputStyles).toEqual([]);
    expectRoundTrip(sessionDetailSchema, sampleDetail({ availableOutputStyles: ['default', 'Explanatory'] }));
    expect(sessionDetailPatchSchema.parse({ queue: [] })).not.toHaveProperty('availableOutputStyles');
  });

  it('WP-73: claudeModel (entry, summary) and option.curated default for old data and round-trip', () => {
    const { claudeModel: _entryModel, ...oldEntry } = sampleEntry();
    expect(entrySchema.parse(oldEntry).claudeModel).toBeNull();
    expectRoundTrip(entrySchema, sampleEntry({ modelSetting: null, claudeModel: 'opusplan' }));
    expect(entrySchema.safeParse(sampleEntry({ claudeModel: 'no spaces allowed' })).success).toBe(false);
    const { claudeModel: _summaryModel, ...oldSummary } = sampleSummary();
    expect(sessionSummarySchema.parse(oldSummary).claudeModel).toBeNull();
    expectRoundTrip(sessionSummarySchema, sampleSummary({ claudeModel: 'opusplan' }));
    const { curated: _curated, ...oldOption } = sampleModelOption();
    expect(modelOptionSchema.parse(oldOption).curated).toBe(false);
    expectRoundTrip(modelOptionSchema, sampleModelOption({ curated: true }));
    expect(sessionDetailPatchSchema.parse({ models: [oldOption] })).toEqual({
      models: [{ ...oldOption, curated: false }],
    });
  });

  it('WP-71: summary.runningTasks defaults to null; counts, at most 5 items, labels ≤ 120 chars', () => {
    const { runningTasks: _running, ...oldSummary } = sampleSummary();
    expect(sessionSummarySchema.parse(oldSummary).runningTasks).toBeNull();
    const running = {
      agents: 2,
      shells: 1,
      other: 0,
      items: [
        { kind: 'agent' as const, subagentType: 'Explore', label: 'Reading the project files' },
        { kind: 'bash' as const, subagentType: null, label: 'pnpm dev' },
      ],
    };
    expectRoundTrip(sessionSummarySchema, sampleSummary({ runningTasks: running }));
    const item = { kind: 'other' as const, subagentType: null, label: 'x' };
    expect(
      runningTasksSchema.safeParse({ ...running, items: Array.from({ length: 6 }, () => item) }).success,
    ).toBe(false);
    expect(
      runningTasksSchema.safeParse({ ...running, items: [{ ...item, label: 'x'.repeat(121) }] }).success,
    ).toBe(false);
    expect(runningTasksSchema.safeParse({ ...running, items: [{ ...item, kind: 'robot' }] }).success).toBe(
      false,
    );
    expect(runningTasksSchema.safeParse({ ...running, agents: -1 }).success).toBe(false);
  });
});

describe('WP-87: npm registry of updates', () => {
  it('accepts https (and http only on loopback), trims, refuses credentials and other schemes', () => {
    const ok = (value: string) => npmRegistryUrlSchema.safeParse(value).success;
    expect(npmRegistryUrlSchema.parse(' https://nexus.example.com/repository/npm-all/ ')).toBe(
      'https://nexus.example.com/repository/npm-all/',
    );
    expect(ok('https://registry.npmjs.org')).toBe(true);
    expect(ok('http://127.0.0.1:4873/')).toBe(true);
    expect(ok('http://localhost:4873')).toBe(true);
    expect(ok('http://nexus.example.com/npm/')).toBe(false);
    expect(ok('https://user:secret@nexus.example.com/npm/')).toBe(false);
    expect(ok('https://token@nexus.example.com/npm/')).toBe(false);
    expect(ok('file:///C:/npm')).toBe(false);
    expect(ok('nexus.example.com')).toBe(false);
    expect(ok('')).toBe(false);
  });

  it('settings without a registry read as null (npm configuration)', () => {
    expect(updateSettingsSchema.parse({ check: false })).toEqual({ check: false, registry: null });
  });
});

describe('WP-161: messages scheduled for later', () => {
  const prompt = {
    id: sampleId('lp'),
    text: `  ${'a'.repeat(199)}\u{1F600}rest`,
    attachments: [],
    pastes: ['pasted'],
    sendAt: sampleTime(3600),
    afterReset: false,
    createdAt: sampleTime(),
    held: null,
    error: null,
  };

  it('keeps the file and fills defaults', () => {
    const { afterReset: _a, held: _h, error: _e, attachments: _t, pastes: _p, ...minimal } = prompt;
    expect(laterPromptsFileSchema.parse({ schemaVersion: 1, prompts: [minimal] }).prompts[0]).toMatchObject({
      afterReset: false,
      held: null,
      error: null,
      attachments: [],
      pastes: [],
    });
  });

  it('limits the messages per session', () => {
    const many = Array.from({ length: LIMITS.laterPromptsMax + 1 }, () => prompt);
    expect(laterPromptsFileSchema.safeParse({ schemaVersion: 1, prompts: many }).success).toBe(false);
  });

  it('shows a trimmed preview without half a surrogate pair and the counts', () => {
    const view = laterPromptViewOf(prompt);
    expect(view.preview).toBe('a'.repeat(199));
    expect(view).toMatchObject({ attachmentCount: 0, pasteCount: 1, sendAt: prompt.sendAt });
    expect('text' in view).toBe(false);
  });

  it('defaults the new summary and detail fields for older servers', () => {
    const { laterPromptAt: _a, laterPromptsHeld: _h, ...older } = sampleSummary();
    expect(sessionSummarySchema.parse(older)).toMatchObject({ laterPromptAt: null, laterPromptsHeld: 0 });
    const { laterPrompts: _l, ...olderDetail } = sampleDetail();
    expect(sessionDetailSchema.parse(olderDetail).laterPrompts).toEqual([]);
  });
});
