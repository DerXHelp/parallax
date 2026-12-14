/**
 * Valid example objects (pure factories with shallow overrides) for tests and the playground
 * (WP-10 tests, WP-14 playground, WP-15/16 component tests). Fixed ids and timestamps – never
 * Date.now() – so snapshots stay stable. Every factory is checked against its schema in
 * samples.test.ts. Design: docs/wp/WP-02.md §14.2.
 */
import { STANDARD_PROFILE_ID } from './common';
import { PRODUCT_ID } from './product';
import {
  DEFAULT_AUTOSTART,
  DEFAULT_CONSOLE_SETTINGS,
  DEFAULT_IDLE_SLEEP,
  DEFAULT_NOTIFICATION_EVENTS,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_REMOTE_CONTROL_SETTINGS,
  DEFAULT_REMOTE_CONTROL_SUMMARY,
  DEFAULT_MULTI_HOST_CONFIG,
  DEFAULT_UPDATE_SETTINGS,
  DEFAULT_UPDATE_STATE,
  IDLE_PROFILE_LOGIN,
  KEY_FILE_SCHEMA_VERSION,
  NO_HOST_FEATURES,
  WINDOWS_HOST_CAPABILITIES,
  defaultEditorSettings,
} from './model';
import type {
  AssistantTextItem,
  BlobRef,
  ClaudeInstallStatus,
  ContextBreakdown,
  ContextGauge,
  Conversation,
  DecisionOutcome,
  DecisionRecord,
  DecisionResponse,
  Draft,
  EditorSettings,
  ElicitationDecision,
  Entry,
  ExternalHandoff,
  Favorite,
  FileInfo,
  FolderIcon,
  FileStatResult,
  FsListing,
  GitDiffFile,
  GitFileChange,
  GitStatus,
  GitWorktree,
  HostRecord,
  HostState,
  KeyFile,
  ModelOption,
  MultiHostConfig,
  NotificationSettings,
  PermissionDecision,
  PlanDecision,
  PlanAnnotation,
  PlanReview,
  PlanReviewFinding,
  PlanFileRef,
  PlanVersionInfo,
  Profile,
  ProfileInput,
  ProfileIssue,
  ProfileSummary,
  ProjectSettings,
  QueuedPrompt,
  QuestionDecision,
  RateLimitInfo,
  RemoteAccessCheck,
  RemoteAccessState,
  RemoteEvent,
  PendingRemoval,
  RemoteHost,
  RemoteInstance,
  RemoteNotice,
  RemotePeer,
  RemotePeerRecord,
  ReviewComment,
  SearchHit,
  SessionDetail,
  SessionFile,
  SessionSummary,
  Settings,
  UpdateRelease,
  UpdateState,
  SystemEvent,
  SystemItem,
  ThinkingItem,
  TodoList,
  ToolCallItem,
  TurnResultItem,
  UserMessageItem,
  WorktreeInspection,
  WorktreeRef,
} from './model';
import type {
  AuthStatusResponse,
  HealthResponse,
  LauncherCodeResponse,
  RemoteHealthResponse,
  RemotePairRequest,
  RemotePairResponse,
  ServerLockFile,
} from './http';
import {
  PROTOCOL_VERSION,
  type ClientHelloMessage,
  type HelloMessage,
  type PresenceState,
  type SessionSnapshot,
} from './protocol';
import { INITIAL_STATUS_FACTS, type StatusFacts } from './status';
import type { Schedule, ScheduleRun, ScheduleSummary } from './schedules';
import { textQuestionIdOf, type TextQuestion } from './text-questions';

// ---- Fixed ids and times ----

/** Deterministic id `<prefix>_<n as 32 hex>` (e.g. `en_000…01`). */
export function sampleId<P extends 'en' | 'cv' | 'dc' | 'cl' | 'pf' | 'rc' | 'qp' | 'sc' | 'sr' | 'lp'>(
  prefix: P,
  n = 1,
): `${P}_${string}` {
  return `${prefix}_${n.toString(16).padStart(32, '0')}`;
}

/** Deterministic UUID (version 4 layout) `00000000-0000-4000-8000-<n as 12 hex>`. */
export function sampleUuid(n = 1): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
}

/** Deterministic 64-hex blob id. */
export function sampleBlobId(n = 1): string {
  return n.toString(16).padStart(64, '0');
}

export const SAMPLE_TIME = '2026-10-15T08:00:00.000Z';

/** SAMPLE_TIME + seconds, as ISO string. */
export function sampleTime(seconds = 0): string {
  return new Date(Date.parse(SAMPLE_TIME) + seconds * 1000).toISOString();
}

export const SAMPLE_IDS = {
  entry: sampleId('en'),
  conversation: sampleId('cv'),
  decision: sampleId('dc'),
  client: sampleId('cl'),
  profile: STANDARD_PROFILE_ID,
  messageUuid: sampleUuid(1),
  cmdId: sampleUuid(100),
  serverInstanceId: sampleUuid(200),
  sessionId: '9b779de6-0000-4000-8000-000000000001',
  messageId: 'msg_01SampleMessageId',
  toolUseId: 'toolu_01SampleToolUseId',
  blob: sampleBlobId(1),
  reviewComment: sampleId('rc'),
  schedule: sampleId('sc'),
  scheduleRun: sampleId('sr'),
} as const;

/** WP-110: deterministic 40-hex commit id. */
export function sampleSha(n = 1): string {
  return n.toString(16).padStart(40, '0');
}

// ---- Profiles, settings, host ----

export function sampleClaudeInstallStatus(p: Partial<ClaudeInstallStatus> = {}): ClaudeInstallStatus {
  return {
    state: 'ok',
    path: 'C:\\Users\\user\\.local\\bin\\claude.exe',
    version: '2.1.300',
    versionStatus: 'ok',
    testedVersion: null,
    auth: { state: 'logged_in', method: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', accountId: null },
    error: null,
    checkedAt: sampleTime(),
    ...p,
  };
}

export function sampleProfile(p: Partial<Profile> = {}): Profile {
  return {
    id: STANDARD_PROFILE_ID,
    name: 'Standard',
    color: 'slate',
    isDefault: true,
    builtin: true,
    executable: { kind: 'auto' },
    configDir: null,
    env: {},
    contextWindow: null,
    args: [],
    passRawArgs: false,
    defaults: { model: null, permissionMode: null, effort: null },
    createdAt: sampleTime(),
    updatedAt: sampleTime(),
    ...p,
  };
}

export function sampleProfileSummary(p: Partial<ProfileSummary> = {}): ProfileSummary {
  return {
    id: STANDARD_PROFILE_ID,
    name: 'Standard',
    color: 'slate',
    isDefault: true,
    builtin: true,
    allowsBypass: false,
    claude: sampleClaudeInstallStatus(),
    defaults: { model: null, permissionMode: null, effort: null },
    configDir: null,
    issues: [],
    entryCount: 0,
    login: { ...IDLE_PROFILE_LOGIN },
    ...p,
  };
}

/** Phase 2: input of profile.save / profile.validate (a new profile). */
export function sampleProfileInput(p: Partial<ProfileInput> = {}): ProfileInput {
  return {
    name: 'Work',
    color: 'blue',
    executable: { kind: 'auto' },
    configDir: 'C:\\Users\\user\\.claude-work',
    env: { ANTHROPIC_BASE_URL: 'https://gateway.example.invalid', API_TOKEN: 'secret' },
    contextWindow: null,
    args: ['--add-dir', 'D:\\shared'],
    passRawArgs: false,
    defaults: { model: 'haiku', permissionMode: null, effort: null },
    ...p,
  };
}

/** Phase 2: one finding of the profile check. */
export function sampleProfileIssue(p: Partial<ProfileIssue> = {}): ProfileIssue {
  return {
    level: 'error',
    issue: { code: 'PROFILE_ARG_BLOCKED', params: { index: 0, flag: '--resume' } },
    ...p,
  };
}

export function sampleNotificationSettings(p: Partial<NotificationSettings> = {}): NotificationSettings {
  return {
    events: {
      permission: { ...DEFAULT_NOTIFICATION_EVENTS.permission },
      question: { ...DEFAULT_NOTIFICATION_EVENTS.question },
      plan: { ...DEFAULT_NOTIFICATION_EVENTS.plan },
      done: { ...DEFAULT_NOTIFICATION_EVENTS.done },
      error: { ...DEFAULT_NOTIFICATION_EVENTS.error },
      rate_limit: { ...DEFAULT_NOTIFICATION_EVENTS.rate_limit },
      message: { ...DEFAULT_NOTIFICATION_EVENTS.message },
    },
    volume: DEFAULT_NOTIFICATION_SETTINGS.volume,
    doNotDisturb: false,
    focusedElsewhere: 'in_app',
    doneMinSeconds: DEFAULT_NOTIFICATION_SETTINGS.doneMinSeconds,
    openOnClick: false,
    mutedProjects: [],
    ...p,
  };
}

export function sampleSettings(p: Partial<Settings> = {}): Settings {
  return {
    language: 'en',
    theme: 'dark',
    notifications: sampleNotificationSettings(),
    idleSleep: { ...DEFAULT_IDLE_SLEEP },
    promptSuggestions: true,
    textQuestionDetection: true,
    port: null,
    autostart: { ...DEFAULT_AUTOSTART },
    editor: sampleEditorSettings(),
    remoteControl: { ...DEFAULT_REMOTE_CONTROL_SETTINGS },
    transcriptView: 'compact',
    hookDisplay: 'failed',
    updates: { ...DEFAULT_UPDATE_SETTINGS },
    zoom: 100,
    console: { ...DEFAULT_CONSOLE_SETTINGS },
    projects: {},
    favorites: [],
    folderIcons: [],
    accountNames: {},
    presentation: { active: false, hiddenProjects: [] },
    ...p,
  };
}

/** WP-119: a favorite folder. */
export function sampleFavorite(p: Partial<Favorite> = {}): Favorite {
  return {
    path: 'D:\\work\\sample',
    name: 'Sample',
    symbol: 'rocket',
    text: '',
    color: 'green',
    profileId: null,
    image: null,
    ...p,
  };
}

/** WP-128: the look of a folder that is no favorite. */
export function sampleFolderIcon(p: Partial<FolderIcon> = {}): FolderIcon {
  return {
    path: 'D:\\work\\tools',
    name: 'Tools',
    symbol: 'wrench',
    text: '',
    color: 'teal',
    image: null,
    ...p,
  };
}

/** WP-110: settings of one project (setup and teardown commands, port block, worktree default). */
export function sampleProjectSettings(p: Partial<ProjectSettings> = {}): ProjectSettings {
  return {
    setup: 'pnpm install --frozen-lockfile',
    teardown: '',
    shell: null,
    ports: true,
    worktreeDefault: false,
    ...p,
  };
}

/** Phase 3 (ADR-144): the default editor setting (Notepad++, detected executable). */
export function sampleEditorSettings(p: Partial<EditorSettings> = {}): EditorSettings {
  return { ...defaultEditorSettings(), ...p };
}

export function sampleRateLimitInfo(p: Partial<RateLimitInfo> = {}): RateLimitInfo {
  return {
    status: 'allowed_warning',
    rateLimitType: 'five_hour',
    resetsAt: sampleTime(3600),
    utilization: 0.8,
    windows: { five_hour: { utilization: 0.8, resetsAt: sampleTime(3600) } },
    at: sampleTime(),
    ...p,
  };
}

export function sampleHostState(p: Partial<HostState> = {}): HostState {
  return {
    serverVersion: '0.0.0',
    sdkVersion: '0.3.296',
    sdkClaudeCodeVersion: '2.1.296',
    platform: 'win32',
    capabilities: { ...WINDOWS_HOST_CAPABILITIES },
    dataDirLabel: 'dev',
    dev: true,
    backend: 'fake',
    profiles: [sampleProfileSummary()],
    defaultProfileId: STANDARD_PROFILE_ID,
    settings: sampleSettings(),
    setupRequired: false,
    warnings: [],
    accountLimits: {},
    nativeNotifications: false,
    port: 4711,
    systemIntegration: false,
    remoteControlDefault: null,
    app: { version: '0.0.0', buildId: '0.0.0+sample', packaged: false },
    update: { ...DEFAULT_UPDATE_STATE },
    multiHost: { ...DEFAULT_MULTI_HOST_CONFIG },
    remoteHosts: [],
    pendingRemovals: [],
    remoteAccess: null,
    terminalAvailable: false,
    homeDir: null,
    features: { ...NO_HOST_FEATURES },
    schedules: [],
    timeZone: null,
    ...p,
  };
}

// ---- WP-76: several computers (neutral names: "computer-b", "Computer B") ----

/** Host id of the sample sharing computer. */
export const SAMPLE_REMOTE_HOST_ID = 'computer-b';
/** A SHA-384 pin (96 hex chars), deterministic per `n`. */
export function samplePin(n = 1): string {
  return n.toString(16).padStart(2, '0').repeat(48);
}
/** Base64 stand-in for a DER certificate (not a real certificate – tests that parse one build their own). */
export function sampleCertificate(n = 1): string {
  return `MIIC${'A'.repeat(60)}${n.toString(16).padStart(4, '0')}`;
}

export function sampleMultiHostConfig(p: Partial<MultiHostConfig> = {}): MultiHostConfig {
  return { ...DEFAULT_MULTI_HOST_CONFIG, ...p };
}

export function sampleRemoteHost(p: Partial<RemoteHost> = {}): RemoteHost {
  return {
    hostId: SAMPLE_REMOTE_HOST_ID,
    name: 'Computer B',
    color: 'teal',
    address: '192.0.2.20',
    port: 4713,
    status: 'connected',
    appVersion: '0.0.0',
    protocolVersion: PROTOCOL_VERSION,
    lastError: null,
    lastConnectedAt: sampleTime(30),
    addedAt: sampleTime(),
    couplingExpiresAt: null,
    notice: null,
    ...p,
  };
}

export function samplePendingRemoval(p: Partial<PendingRemoval> = {}): PendingRemoval {
  return {
    hostId: SAMPLE_REMOTE_HOST_ID,
    name: 'Computer B',
    address: '192.0.2.20',
    port: 4713,
    removedAt: sampleTime(),
    until: '2027-01-14T08:00:00.000Z',
    lastError: null,
    ...p,
  };
}

/** A deterministic process identifier (WP-120), 64 base64url characters. */
export function sampleInstanceId(n = 1): string {
  return `in${n.toString(16).padStart(62, '0')}`;
}

export function sampleRemoteInstance(p: Partial<RemoteInstance> = {}): RemoteInstance {
  return {
    id: sampleInstanceId(1),
    firstAt: sampleTime(),
    lastAt: sampleTime(60),
    address: '192.0.2.10',
    ...p,
  };
}

export function sampleRemoteNotice(p: Partial<RemoteNotice> = {}): RemoteNotice {
  return {
    id: 'nt_0001',
    kind: 'misuse',
    at: sampleTime(),
    address: '192.0.2.10',
    name: 'Computer A',
    detail: 'two_instances',
    ...p,
  };
}

export function sampleHostRecord(p: Partial<HostRecord> = {}): HostRecord {
  return {
    hostId: SAMPLE_REMOTE_HOST_ID,
    name: 'Computer B',
    color: 'teal',
    address: '192.0.2.20',
    port: 4713,
    peerPin: samplePin(2),
    peerCertificate: sampleCertificate(2),
    authKey: 'AQAAANCMnd8BFdERjHoAwE/Cl+s=',
    addedAt: sampleTime(),
    lastConnectedAt: null,
    ...p,
  };
}

export function sampleRemoteAccessCheck(p: Partial<RemoteAccessCheck> = {}): RemoteAccessCheck {
  return { id: 'port', status: 'ok', params: { port: 4713 }, ...p };
}

export function sampleRemotePeer(p: Partial<RemotePeer> = {}): RemotePeer {
  return {
    name: 'Computer A',
    level: 'control',
    pairedAt: sampleTime(),
    connected: true,
    connections: 2,
    lastSeenAt: sampleTime(60),
    lastAddress: '192.0.2.10',
    appVersion: '0.0.0',
    compatible: true,
    expiresAt: null,
    validity: 'valid',
    ...p,
  };
}

export function sampleRemotePeerRecord(p: Partial<RemotePeerRecord> = {}): RemotePeerRecord {
  return {
    name: 'Computer A',
    pin: samplePin(1),
    certificate: sampleCertificate(1),
    authKey: 'AQAAANCMnd8BFdERjHoAwE/Cl+s=',
    level: 'control',
    pairedAt: sampleTime(),
    lastSeenAt: null,
    lastAddress: null,
    ...p,
  };
}

export function sampleRemoteAccessState(p: Partial<RemoteAccessState> = {}): RemoteAccessState {
  return {
    listening: true,
    port: 4713,
    addresses: ['192.0.2.20'],
    hostName: 'COMPUTER-B',
    checks: [sampleRemoteAccessCheck()],
    peer: null,
    pairingExpiresAt: null,
    unseenRejected: 0,
    error: null,
    notices: [],
    ...p,
  };
}

export function sampleRemoteEvent(p: Partial<RemoteEvent> = {}): RemoteEvent {
  return {
    id: 'ev_0001',
    kind: 'unknown_key',
    at: sampleTime(),
    lastAt: sampleTime(),
    count: 1,
    address: '192.0.2.99',
    port: 51234,
    claimedName: null,
    detail: null,
    rejected: true,
    ...p,
  };
}

export function sampleKeyFile(p: Partial<KeyFile> = {}): KeyFile {
  return {
    schemaVersion: KEY_FILE_SCHEMA_VERSION,
    purpose: 'identity',
    algorithm: 'ml-dsa-87',
    protected: 'AQAAANCMnd8BFdERjHoAwE/Cl+s=',
    scheme: 'dpapi',
    certificate: sampleCertificate(1),
    createdAt: sampleTime(),
    ...p,
  };
}

export function sampleDraft(p: Partial<Draft> = {}): Draft {
  return {
    text: 'Half-written prompt',
    pastes: [],
    rev: 1,
    updatedAt: sampleTime(10),
    clientId: SAMPLE_IDS.client,
    ...p,
  };
}

// ---- WP-87: updates ----

export function sampleUpdateRelease(p: Partial<UpdateRelease> = {}): UpdateRelease {
  return {
    version: '1.0.1',
    source: 'github',
    size: 13_757_923,
    createdAt: sampleTime(-3600),
    downgrade: false,
    needsRestore: false,
    backupAt: null,
    ...p,
  };
}

export function sampleUpdateState(p: Partial<UpdateState> = {}): UpdateState {
  return { ...DEFAULT_UPDATE_STATE, status: 'idle', checkedAt: sampleTime(), ...p };
}

/** One state per case of the update UI (WP-87 §1.8); the running version is 1.0.0. */
export const SAMPLE_UPDATE_STATES = {
  unsupported: { ...DEFAULT_UPDATE_STATE },
  idle: sampleUpdateState(),
  available: sampleUpdateState({ status: 'available', available: sampleUpdateRelease() }),
  downloading: sampleUpdateState({ status: 'downloading', progress: 0.4, available: sampleUpdateRelease() }),
  ready: sampleUpdateState({ status: 'ready', available: sampleUpdateRelease() }),
  readyFromFile: sampleUpdateState({
    status: 'ready',
    available: sampleUpdateRelease({ version: '1.0.0-rc.4', source: 'file', size: null }),
  }),
  restarting: sampleUpdateState({ status: 'restarting', available: sampleUpdateRelease() }),
  justUpdated: sampleUpdateState({ justUpdated: { from: '1.0.0-rc.4', to: '1.0.0', at: sampleTime() } }),
  failedUpdate: sampleUpdateState({
    failedUpdate: {
      version: '1.0.1',
      restoredTo: '1.0.0',
      at: sampleTime(),
      error: { code: 'UPDATE_RESTART_FAILED', params: { version: '1.0.1', reason: 'timeout' } },
      log: 'C:\\Users\\<USER>\\AppData\\Local\\Parallax\\logs\\update-20261117-120000.log',
    },
  }),
  checkFailed: sampleUpdateState({
    error: { code: 'UPDATE_CHECK_FAILED', params: { reason: 'network' } },
  }),
  previous: sampleUpdateState({ previous: { version: '1.0.0-rc.4', needsRestore: false, backupAt: null } }),
  previousNeedsRestore: sampleUpdateState({
    previous: { version: '1.0.0-rc.4', needsRestore: true, backupAt: sampleTime(-86_400) },
  }),
} as const satisfies Record<string, UpdateState>;

// ---- Registry ----

export function sampleConversation(p: Partial<Conversation> = {}): Conversation {
  return {
    id: SAMPLE_IDS.conversation,
    sessionId: SAMPLE_IDS.sessionId,
    startedAt: sampleTime(),
    endedAt: null,
    endReason: null,
    title: null,
    resetCorrelationId: null,
    costUsd: null,
    lastOrder: 5,
    bridgeSessionId: null,
    sessionUrl: null,
    ...p,
  };
}

export function sampleEntry(p: Partial<Entry> = {}): Entry {
  return {
    id: SAMPLE_IDS.entry,
    createdAt: sampleTime(),
    profileId: STANDARD_PROFILE_ID,
    cwd: 'D:\\work\\sample',
    title: 'Sample session',
    titleSource: 'prompt',
    pinned: false,
    archived: false,
    lastActivityAt: sampleTime(60),
    conversations: [sampleConversation()],
    modelSetting: 'haiku',
    lastModel: 'claude-haiku-5-5',
    claudeModel: null,
    permissionMode: 'default',
    effort: null,
    fastMode: null,
    cliVersion: '2.1.300',
    apiKeySource: 'none',
    lastRunState: 'idle',
    contextPct: 3,
    lastError: null,
    lastResultExcerpt: 'OK',
    unread: false,
    context: sampleContextGauge(),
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
    ...p,
  };
}

// ---- WP-110: worktrees (neutral names: repository `D:\work\sample`, branch `feature/login`) ----

export function sampleWorktreeRef(p: Partial<WorktreeRef> = {}): WorktreeRef {
  return {
    repoRoot: 'D:\\work\\sample',
    path: 'D:\\work\\sample\\.claude\\worktrees\\feature-login',
    branch: 'feature/login',
    baseRef: 'main',
    baseSha: sampleSha(1),
    portBase: 41000,
    createdAt: sampleTime(),
    removedAt: null,
    ...p,
  };
}

/** An entry that runs in its own worktree (`cwd` = the worktree folder). */
export function sampleWorktreeEntry(p: Partial<Entry> = {}): Entry {
  const worktree = sampleWorktreeRef();
  return sampleEntry({
    id: sampleId('en', 2),
    cwd: worktree.path,
    title: 'Login form',
    gitBranch: worktree.branch,
    worktree,
    baseSha: worktree.baseSha,
    ...p,
  });
}

/** Phase 2: an entry open in an external console (Entry.external). */
export function sampleExternalHandoff(p: Partial<ExternalHandoff> = {}): ExternalHandoff {
  return {
    pid: 52_000,
    processStartedAt: sampleTime(120),
    since: sampleTime(120),
    conversationId: SAMPLE_IDS.conversation,
    terminalId: null,
    ...p,
  };
}

// ---- Status, context ----

export function sampleStatusFacts(p: Partial<StatusFacts> = {}): StatusFacts {
  return {
    ...INITIAL_STATUS_FACTS,
    decisions: { ...INITIAL_STATUS_FACTS.decisions },
    runState: 'idle',
    ...p,
  };
}

export function sampleContextGauge(p: Partial<ContextGauge> = {}): ContextGauge {
  return {
    percentage: 3,
    totalTokens: 26_702,
    maxTokens: 1_000_000,
    source: 'sdk',
    model: 'claude-haiku-5-5',
    at: sampleTime(60),
    autoCompactThreshold: null,
    isAutoCompactEnabled: null,
    ...p,
  };
}

export function sampleContextBreakdown(p: Partial<ContextBreakdown> = {}): ContextBreakdown {
  return {
    ...sampleContextGauge(),
    detail: 'summary',
    categories: [
      { name: 'System prompt', tokens: 20_000, kind: 'used', id: 'system_prompt' },
      { name: 'Messages', tokens: 6_702, kind: 'used', id: 'messages' },
      { name: 'Free space', tokens: 973_298, kind: 'free', id: null },
    ],
    isAutoCompactEnabled: true,
    ...p,
  };
}

export function sampleSummary(p: Partial<SessionSummary> = {}): SessionSummary {
  return {
    entryId: SAMPLE_IDS.entry,
    title: 'Sample session',
    titleSource: 'prompt',
    profileId: STANDARD_PROFILE_ID,
    cwd: 'D:\\work\\sample',
    pinned: false,
    archived: false,
    createdAt: sampleTime(),
    lastActivityAt: sampleTime(60),
    status: sampleStatusFacts(),
    model: 'claude-haiku-5-5',
    modelSetting: 'haiku',
    claudeModel: null,
    permissionMode: 'default',
    effort: null,
    fastMode: null,
    context: sampleContextGauge(),
    sessionId: SAMPLE_IDS.sessionId,
    cliVersion: '2.1.300',
    apiKeySource: 'none',
    gitBranch: null,
    lastError: null,
    lastResultExcerpt: 'OK',
    external: null,
    remoteControl: { ...DEFAULT_REMOTE_CONTROL_SUMMARY },
    activity: null,
    turnSummary: null,
    lastSeenAt: null,
    outputStyle: null,
    runningTasks: null,
    hasDraft: false,
    worktree: null,
    baseSha: null,
    workDir: null,
    worktreeSetup: null,
    textQuestionPreview: null,
    scheduledRun: null,
    laterPromptAt: null,
    laterPromptsHeld: 0,
    ...p,
  };
}

// ---- Blobs ----

export function sampleBlobRef(p: Partial<BlobRef> = {}): BlobRef {
  return {
    blobId: SAMPLE_IDS.blob,
    mediaType: 'image/png',
    bytes: 1024,
    width: 32,
    height: 32,
    name: 'screenshot.png',
    ...p,
  };
}

// ---- Transcript items (one factory per kind / system event) ----

const base = (id: string, order: number) => ({ id, order, at: sampleTime(order), parentToolUseId: null });

export const sampleItems = {
  userMessage: (p: Partial<UserMessageItem> = {}): UserMessageItem => ({
    ...base(SAMPLE_IDS.messageUuid, 1),
    kind: 'user_message',
    text: { text: 'Say OK.', truncated: null },
    attachments: [],
    origin: 'human',
    originKind: null,
    slashCommand: null,
    priority: 'next',
    source: 'local',
    ...p,
  }),
  thinking: (p: Partial<ThinkingItem> = {}): ThinkingItem => ({
    ...base(`${SAMPLE_IDS.messageId}:0`, 2),
    kind: 'thinking',
    messageId: SAMPLE_IDS.messageId,
    blockIndex: 0,
    model: 'claude-haiku-5-5',
    text: { text: 'The user wants a short answer.', truncated: null },
    redacted: false,
    streaming: false,
    ...p,
  }),
  assistantText: (p: Partial<AssistantTextItem> = {}): AssistantTextItem => ({
    ...base(`${SAMPLE_IDS.messageId}:1`, 3),
    kind: 'assistant_text',
    messageId: SAMPLE_IDS.messageId,
    blockIndex: 1,
    model: 'claude-haiku-5-5',
    text: 'OK',
    streaming: false,
    aborted: false,
    localCommand: null,
    ...p,
  }),
  toolCall: (p: Partial<ToolCallItem> = {}): ToolCallItem => ({
    ...base(`${SAMPLE_IDS.messageId}:2`, 4),
    kind: 'tool_call',
    messageId: SAMPLE_IDS.messageId,
    blockIndex: 2,
    model: 'claude-haiku-5-5',
    toolUseId: SAMPLE_IDS.toolUseId,
    toolName: 'Bash',
    input: { command: 'dir', description: 'List files' },
    inputTruncated: null,
    inputPartial: null,
    status: 'done',
    result: {
      isError: false,
      content: [{ type: 'text', text: { text: 'notes.txt', truncated: null } }],
      structured: { stdout: 'notes.txt', stderr: '', interrupted: false, isImage: false },
      structuredTruncated: null,
      at: sampleTime(5),
    },
    elapsedSeconds: null,
    task: null,
    decision: null,
    permissionCheck: false,
    ...p,
  }),
  turnResult: (p: Partial<TurnResultItem> = {}): TurnResultItem => ({
    ...base(sampleUuid(5), 5),
    kind: 'turn_result',
    outcome: 'success',
    subtype: 'success',
    terminalReason: null,
    stopReason: 'end_turn',
    durationMs: 2100,
    durationApiMs: 1900,
    numTurns: 1,
    usage: { input: 12, output: 40, cacheRead: 26_000, cacheCreation: 600 },
    costUsdTotal: 0.0021,
    costUsdTurn: 0.0021,
    permissionDenials: 0,
    errors: [],
    userMessageUuids: [SAMPLE_IDS.messageUuid],
    synthetic: false,
    ...p,
  }),
};

type SystemItemOf<E extends SystemEvent> = Extract<SystemItem, { event: E }>;
type SystemItemFactories = { [E in SystemEvent]: (p?: Partial<SystemItemOf<E>>) => SystemItemOf<E> };

const sysBase = (n: number) => ({ ...base(sampleUuid(1000 + n), 10 + n), kind: 'system' as const });
const capped = (text: string) => ({ text, truncated: null });

/** One factory per system event (the mapped type enforces completeness). */
export const sampleSystemItems: SystemItemFactories = {
  compact_boundary: (p = {}) => ({
    ...sysBase(0),
    event: 'compact_boundary',
    trigger: 'auto',
    preTokens: 160_000,
    postTokens: 30_000,
    ...p,
  }),
  api_retry: (p = {}) => ({
    ...sysBase(1),
    event: 'api_retry',
    attempt: 1,
    maxRetries: 10,
    retryDelayMs: 2000,
    errorStatus: 529,
    errorCode: 'API_OVERLOADED',
    active: true,
    ...p,
  }),
  rate_limit: (p = {}) => ({ ...sysBase(2), event: 'rate_limit', info: sampleRateLimitInfo(), ...p }),
  notification: (p = {}) => ({
    ...sysBase(3),
    event: 'notification',
    key: 'sample',
    text: 'Something happened',
    priority: 'low',
    ...p,
  }),
  informational: (p = {}) => ({
    ...sysBase(4),
    event: 'informational',
    level: 'info',
    text: capped('Hook output'),
    tag: null,
    preventContinuation: false,
    ...p,
  }),
  hook: (p = {}) => ({
    ...sysBase(5),
    event: 'hook',
    hookName: 'PreToolUse:Bash',
    hookEvent: 'PreToolUse',
    outcome: 'success',
    output: capped(''),
    exitCode: 0,
    ...p,
  }),
  permission_denied: (p = {}) => ({
    ...sysBase(6),
    event: 'permission_denied',
    toolName: 'Bash',
    toolUseId: SAMPLE_IDS.toolUseId,
    message: 'Denied by auto mode',
    reasonType: 'classifier',
    reason: 'Unauthorized Access',
    ...p,
  }),
  memory_recall: (p = {}) => ({
    ...sysBase(7),
    event: 'memory_recall',
    mode: 'auto',
    memories: [{ path: 'CLAUDE.md', scope: 'project', content: capped('Rules') }],
    ...p,
  }),
  local_command_output: (p = {}) => ({
    ...sysBase(8),
    event: 'local_command_output',
    text: capped('Done'),
    ...p,
  }),
  model_fallback: (p = {}) => ({
    ...sysBase(9),
    event: 'model_fallback',
    originalModel: 'claude-opus-5-5',
    fallbackModel: 'claude-sonnet-5-5',
    text: 'Switched model',
    ...p,
  }),
  interrupted: (p = {}) => ({ ...sysBase(10), event: 'interrupted', forToolUse: true, ...p }),
  conversation_reset: (p = {}) => ({ ...sysBase(11), event: 'conversation_reset', trigger: 'clear', ...p }),
  task_notification: (p = {}) => ({
    ...sysBase(12),
    event: 'task_notification',
    task: {
      taskId: 'task_01',
      taskType: 'local_bash',
      status: 'completed',
      description: 'Background command',
      subagentType: null,
      isBackgrounded: true,
      summary: 'Finished',
      usage: null,
      startedAt: sampleTime(1),
      endedAt: sampleTime(30),
      outputFile: 'C:\\Users\\user\\AppData\\Local\\Temp\\claude\\tasks\\task_01.output',
      activity: null,
      activityAt: null,
    },
    ...p,
  }),
  error: (p = {}) => ({
    ...sysBase(13),
    event: 'error',
    error: { code: 'CLAUDE_AUTH_FAILED', params: { reason: 'authentication_failed' } },
    ...p,
  }),
  unknown: (p = {}) => ({
    ...sysBase(14),
    event: 'unknown',
    sdkType: 'system',
    sdkSubtype: 'brand_new',
    preview: '{"type":"system","subtype":"brand_new"}',
    ...p,
  }),
  handoff: (p = {}) => ({ ...sysBase(15), event: 'handoff', phase: 'returned', importedItems: 3, ...p }),
  attachments_missing: (p = {}) => ({
    ...sysBase(16),
    event: 'attachments_missing',
    sentCount: 3,
    missingCount: 2,
    ...p,
  }),
  peer_message_hold: (p = {}) => ({
    ...sysBase(17),
    event: 'peer_message_hold',
    state: 'held',
    from: 'session_sample',
    fromName: 'Docs session',
    cause: 'explicit-setting',
    outcome: null,
    ...p,
  }),
};

// ---- Folder browser (Phase 2) ----

export function sampleFsListing(p: Partial<FsListing> = {}): FsListing {
  return {
    path: 'D:\\work',
    parent: 'D:\\',
    entries: [
      { name: '.git-hooks', path: 'D:\\work\\.git-hooks', kind: 'directory', hidden: true },
      { name: 'parallax', path: 'D:\\work\\parallax', kind: 'directory', hidden: false },
      { name: 'sample', path: 'D:\\work\\sample', kind: 'link', hidden: false },
    ],
    truncated: false,
    ...p,
  };
}

// ---- Files, plan versions, task list (Phase 3) ----

/** A text file below the sample cwd (`D:\work\sample`, see sampleEntry). */
export function sampleFileInfo(p: Partial<FileInfo> = {}): FileInfo {
  return {
    path: 'D:\\work\\sample\\src\\main.ts',
    realPath: 'D:\\work\\sample\\src\\main.ts',
    kind: 'text',
    mediaType: 'text/plain; charset=utf-8',
    bytes: 1234,
    mtimeMs: Date.parse(SAMPLE_TIME),
    encoding: 'utf-8',
    previewable: true,
    truncated: false,
    access: 'cwd',
    ...p,
  };
}

/** One answer of file.statMany: the sample file, or (`ok: false`) a missing one. */
export function sampleFileStatResult(ok = true): FileStatResult {
  return ok
    ? { path: sampleFileInfo().path, ok: true, file: sampleFileInfo() }
    : {
        path: 'D:\\work\\sample\\missing.md',
        ok: false,
        error: { code: 'FILE_NOT_FOUND', params: {} },
      };
}

export function sampleSessionFile(p: Partial<SessionFile> = {}): SessionFile {
  return {
    path: 'D:\\work\\sample\\src\\main.ts',
    ops: ['read', 'edited'],
    count: 3,
    firstAt: sampleTime(4),
    lastAt: sampleTime(40),
    lastToolUseId: SAMPLE_IDS.toolUseId,
    conversationId: SAMPLE_IDS.conversation,
    ...p,
  };
}

export function samplePlanVersionInfo(p: Partial<PlanVersionInfo> = {}): PlanVersionInfo {
  return {
    version: 1,
    decisionId: sampleId('dc', 3),
    conversationId: SAMPLE_IDS.conversation,
    createdAt: sampleTime(3),
    resolvedAt: null,
    outcome: null,
    planFilePath: 'C:\\Users\\user\\.claude\\plans\\sample.md',
    stored: true,
    ...p,
  };
}

/** WP-93: an annotation of a marked passage (block 1 of `sampleDecisions.plan()`'s text). */
export function samplePlanAnnotation(p: Partial<PlanAnnotation> = {}): PlanAnnotation {
  return {
    id: 'pa_sample_1',
    kind: 'comment',
    block: 1,
    quote: 'hello.txt',
    prefix: 'Create ',
    suffix: '',
    comment: 'Name it greeting.txt instead.',
    replacement: '',
    createdAt: sampleTime(4),
    ...p,
  };
}

/** WP-141: a finished review of `sampleDecisions.plan()` with one finding on `hello.txt`. */
export function samplePlanReview(p: Partial<PlanReview> = {}): PlanReview {
  return {
    id: 'rv_sample_1',
    state: 'done',
    model: 'claude-sonnet-5-5',
    startedAt: sampleTime(5),
    finishedAt: sampleTime(6),
    verdict: 'Sound overall; the file name is the only open point.',
    findings: [samplePlanFinding()],
    costUsd: 0.12,
    error: null,
    ...p,
  };
}

export function samplePlanFinding(p: Partial<PlanReviewFinding> = {}): PlanReviewFinding {
  return {
    id: 'rf1',
    severity: 'medium',
    quote: 'Create hello.txt',
    comment: 'The project already has greeting.txt – reuse it instead of a second file.',
    state: 'open',
    ...p,
  };
}

export function samplePlanFileRef(p: Partial<PlanFileRef> = {}): PlanFileRef {
  return {
    path: 'C:\\Users\\user\\.claude\\plans\\sample.md',
    updatedAt: sampleTime(3),
    toolUseId: 'toolu_01PlanWrite',
    ...p,
  };
}

export function sampleTodoList(p: Partial<TodoList> = {}): TodoList {
  return {
    source: 'todo_write',
    items: [
      { id: '0', content: 'Read the code', status: 'completed', activeForm: 'Reading the code' },
      { id: '1', content: 'Write the tests', status: 'in_progress', activeForm: 'Writing the tests' },
      { id: '2', content: 'Run the checks', status: 'pending', activeForm: null },
    ],
    updatedAt: sampleTime(20),
    toolUseId: 'toolu_01TodoWrite',
    ...p,
  };
}

// ---- Decisions, responses, outcomes ----

const decisionBase = (n: number) => ({
  id: sampleId('dc', n),
  entryId: SAMPLE_IDS.entry,
  conversationId: SAMPLE_IDS.conversation,
  toolUseId: `toolu_01Decision${String(n)}`,
  requester: { kind: 'main' as const },
  createdAt: sampleTime(n),
  state: 'open' as const,
});

export const sampleDecisions = {
  permission: (p: Partial<PermissionDecision> = {}): PermissionDecision => ({
    ...decisionBase(1),
    toolName: 'Bash',
    kind: 'permission',
    input: { command: 'mkdir build', description: 'Create build folder' },
    inputTruncated: null,
    title: null,
    displayName: 'Bash',
    description: 'Create build folder',
    decisionReason: null,
    decisionReasonType: 'other',
    blockedPath: null,
    mcpServer: null,
    offer: {
      rules: [{ toolName: 'Bash', ruleContent: 'mkdir build' }],
      directories: [],
      ruleDestinations: ['session', 'localSettings', 'projectSettings', 'userSettings'],
      acceptEdits: true,
      defaultToNo: false,
    },
    ...p,
  }),
  question: (p: Partial<QuestionDecision> = {}): QuestionDecision => ({
    ...decisionBase(2),
    toolName: 'AskUserQuestion',
    kind: 'question',
    questions: [
      {
        question: 'Which color should the button be?',
        header: 'Color',
        multiSelect: false,
        options: [
          { label: 'Red', description: 'A red button', preview: null },
          { label: 'Blue', description: 'A blue button', preview: '```\nblue\n```' },
        ],
      },
    ],
    ...p,
  }),
  plan: (p: Partial<PlanDecision> = {}): PlanDecision => ({
    ...decisionBase(3),
    toolName: 'ExitPlanMode',
    kind: 'plan',
    plan: '# Plan\n\n1. Create hello.txt',
    planFilePath: 'C:\\Users\\user\\.claude\\plans\\sample.md',
    version: 1,
    previousVersionPlan: null,
    approveModes: ['default', 'acceptEdits', 'auto'],
    annotations: [],
    review: null,
    ...p,
  }),
  /** WP-110: a form elicitation of an MCP server (all four field types of the subset). */
  elicitationForm: (p: Partial<ElicitationDecision> = {}): ElicitationDecision => ({
    ...decisionBase(4),
    toolUseId: 'req_01SampleElicitation4',
    toolName: 'Elicitation',
    kind: 'elicitation',
    serverName: 'sample-tracker',
    message: 'Where should the ticket go?',
    mode: 'form',
    url: null,
    elicitationId: null,
    title: 'New ticket',
    displayName: null,
    description: null,
    fields: [
      {
        key: 'project',
        type: 'enum',
        title: 'Project',
        description: null,
        required: true,
        enumValues: ['web', 'server'],
        enumNames: ['Web app', 'Server'],
        format: null,
        minimum: null,
        maximum: null,
        minLength: null,
        maxLength: null,
        default: 'web',
      },
      {
        key: 'priority',
        type: 'integer',
        title: 'Priority',
        description: '1 = highest',
        required: false,
        enumValues: null,
        enumNames: null,
        format: null,
        minimum: 1,
        maximum: 5,
        minLength: null,
        maxLength: null,
        default: 3,
      },
      {
        key: 'notify',
        type: 'boolean',
        title: 'Notify the team',
        description: null,
        required: false,
        enumValues: null,
        enumNames: null,
        format: null,
        minimum: null,
        maximum: null,
        minLength: null,
        maxLength: null,
        default: false,
      },
      {
        key: 'contact',
        type: 'string',
        title: 'Contact',
        description: null,
        required: false,
        enumValues: null,
        enumNames: null,
        format: 'email',
        minimum: null,
        maximum: null,
        minLength: null,
        maxLength: 200,
        default: null,
      },
    ],
    unsupported: null,
    ...p,
  }),
  /** WP-110: an elicitation in url mode (open the link, then "Done"). */
  elicitationUrl: (p: Partial<ElicitationDecision> = {}): ElicitationDecision => ({
    ...decisionBase(5),
    toolUseId: 'req_01SampleElicitation5',
    toolName: 'Elicitation',
    kind: 'elicitation',
    serverName: 'sample-auth',
    message: 'Sign in to continue.',
    mode: 'url',
    url: 'https://sign-in.example/device',
    elicitationId: 'elicit-sample-5',
    title: null,
    displayName: 'Sample Auth',
    description: null,
    fields: [],
    unsupported: null,
    ...p,
  }),
};

/** `decisions.json` record of a still open plan decision (keeps the decision for A.10, R0-07). */
export function sampleDecisionRecord(p: Partial<DecisionRecord> = {}): DecisionRecord {
  const decision = sampleDecisions.plan();
  return {
    id: decision.id,
    kind: 'plan',
    conversationId: decision.conversationId,
    toolUseId: decision.toolUseId,
    toolName: decision.toolName,
    requester: decision.requester,
    createdAt: decision.createdAt,
    resolvedAt: null,
    outcome: null,
    planVersion: decision.version,
    planFilePath: decision.planFilePath,
    decision,
    annotations: [],
    ...p,
  };
}

/** One example per response variant. */
export const sampleResponses = {
  permissionAllowOnce: {
    kind: 'permission',
    response: { behavior: 'allow', remember: null, acceptEdits: false },
  },
  permissionAllowRemember: {
    kind: 'permission',
    response: { behavior: 'allow', remember: 'session', acceptEdits: true },
  },
  permissionDeny: {
    kind: 'permission',
    response: { behavior: 'deny', message: 'Not now', interrupt: false },
  },
  questionAnswer: {
    kind: 'question',
    response: {
      behavior: 'answer',
      answers: [
        { question: 'Which color should the button be?', selected: ['Blue'], otherText: null, notes: null },
      ],
    },
  },
  questionDecline: { kind: 'question', response: { behavior: 'decline', message: '' } },
  planApprove: { kind: 'plan', response: { behavior: 'approve', mode: 'acceptEdits', editedPlan: null } },
  planRevise: { kind: 'plan', response: { behavior: 'revise', feedback: 'Also add tests.' } },
  planApproveFresh: {
    kind: 'plan',
    response: { behavior: 'approve_fresh_context', mode: 'auto', editedPlan: null },
  },
  elicitationAccept: {
    kind: 'elicitation',
    response: { action: 'accept', content: { project: 'server', priority: 2, notify: true } },
  },
  elicitationDecline: { kind: 'elicitation', response: { action: 'decline', content: null } },
  elicitationCancel: { kind: 'elicitation', response: { action: 'cancel', content: null } },
} satisfies Record<string, DecisionResponse>;

type OutcomeOf<T extends DecisionOutcome['type']> = Extract<DecisionOutcome, { type: T }>;

/** One example per outcome type (the mapped type enforces completeness). */
export const sampleOutcomes: { [T in DecisionOutcome['type']]: OutcomeOf<T> } = {
  allowed: { type: 'allowed', remember: 'localSettings', acceptEdits: false },
  denied: { type: 'denied', withMessage: true, interrupt: false },
  answered: { type: 'answered' },
  declined: { type: 'declined' },
  plan_approved: { type: 'plan_approved', mode: 'acceptEdits', edited: true, freshContext: false },
  plan_revised: { type: 'plan_revised' },
  cancelled: { type: 'cancelled', reason: 'signal_aborted' },
  answered_elsewhere: { type: 'answered_elsewhere' },
  expired: { type: 'expired' },
};

// ---- Session detail, snapshot, handshake ----

export function sampleModelOption(p: Partial<ModelOption> = {}): ModelOption {
  return {
    value: 'haiku',
    displayName: 'Haiku',
    description: 'Fast',
    supportsEffort: true,
    supportedEffortLevels: ['low', 'medium', 'high'],
    supportsFastMode: false,
    supportsAutoMode: true,
    curated: false,
    ...p,
  };
}

export function sampleQueuedPrompt(p: Partial<QueuedPrompt> = {}): QueuedPrompt {
  return {
    messageUuid: sampleUuid(2),
    text: { text: 'And now the tests.', truncated: null },
    attachments: [],
    priority: 'next',
    state: 'queued',
    queuedAt: sampleTime(10),
    ...p,
  };
}

export function sampleDetail(p: Partial<SessionDetail> = {}): SessionDetail {
  return {
    entryId: SAMPLE_IDS.entry,
    conversationId: SAMPLE_IDS.conversation,
    conversations: [sampleConversation()],
    init: {
      sessionId: SAMPLE_IDS.sessionId,
      cwd: 'D:\\work\\sample',
      model: 'claude-haiku-5-5',
      permissionMode: 'default',
      apiKeySource: 'none',
      cliVersion: '2.1.300',
      tools: ['Bash', 'PowerShell', 'Read', 'Write', 'Edit', 'AskUserQuestion', 'ExitPlanMode', 'Agent'],
      slashCommands: ['clear', 'rename', 'compact'],
      terminalSlashCommands: [],
      mcpServers: [],
      skills: [],
      agents: ['general-purpose'],
      plugins: [],
      capabilities: ['msg_lifecycle_v1'],
      outputStyle: 'default',
      fastModeState: null,
      effort: null,
    },
    models: [sampleModelOption()],
    commands: null,
    queue: [],
    backgroundTasks: [],
    promptSuggestion: null,
    rateLimit: null,
    unknownCounts: {},
    todos: null,
    planFile: null,
    latestPlanVersion: null,
    availableOutputStyles: [],
    draft: null,
    textQuestions: [],
    laterPrompts: [],
    review: [],
    ...p,
  };
}

// ---- WP-110: review, git service, search ----

/** WP-159: a detected "question in text" in an assistant text of the sample conversation. */
export function sampleTextQuestion(p: Partial<TextQuestion> = {}): TextQuestion {
  const itemId = p.itemId ?? 'it_sample_answer';
  return {
    id: textQuestionIdOf(itemId, 1),
    number: 1,
    source: 'detected',
    kind: 'sentence',
    itemId,
    alsoIn: [],
    text: 'Should finished, unread sessions be included?',
    context: 'Should finished, unread sessions be included? Otherwise only the waiting ones count.',
    section: 'Open',
    quote: null,
    dismissed: false,
    answer: '',
    pendingPrompt: null,
    updatedAt: sampleTime(),
    ...p,
  };
}

export function sampleReviewComment(p: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: SAMPLE_IDS.reviewComment,
    path: 'src/login.ts',
    side: 'new',
    line: 12,
    endLine: 13,
    quote: 'if (password.length > 0) {\n  submit();',
    text: 'Check the length **before** trimming.',
    state: 'open',
    createdAt: sampleTime(30),
    sentAt: null,
    ...p,
  };
}

export function sampleGitFileChange(p: Partial<GitFileChange> = {}): GitFileChange {
  return { path: 'src/login.ts', origPath: null, kind: 'modified', staged: false, unstaged: true, ...p };
}

export function sampleGitStatus(p: Partial<GitStatus> = {}): GitStatus {
  return {
    isRepo: true,
    root: 'D:\\work\\sample\\.claude\\worktrees\\feature-login',
    branch: 'feature/login',
    detached: false,
    head: sampleSha(2),
    upstream: 'origin/feature/login',
    pushRemote: null,
    ahead: 1,
    behind: 0,
    files: [
      sampleGitFileChange(),
      sampleGitFileChange({ path: 'src/login.test.ts', kind: 'untracked' }),
      sampleGitFileChange({
        path: 'src/auth.ts',
        origPath: 'src/session.ts',
        kind: 'renamed',
        staged: true,
        unstaged: false,
      }),
    ],
    truncated: false,
    ...p,
  };
}

export function sampleGitDiffFile(p: Partial<GitDiffFile> = {}): GitDiffFile {
  return {
    path: 'src/login.ts',
    origPath: null,
    kind: 'modified',
    binary: false,
    additions: 2,
    deletions: 1,
    patch:
      '@@ -10,4 +10,5 @@\n export function login(password: string) {\n-  submit();\n+  if (password.length > 0) {\n+    submit();\n+  }\n }\n',
    truncated: false,
    ...p,
  };
}

export function sampleGitWorktree(p: Partial<GitWorktree> = {}): GitWorktree {
  return { path: 'D:\\work\\sample', branch: 'main', head: sampleSha(1), main: true, ...p };
}

export function sampleWorktreeInspection(p: Partial<WorktreeInspection> = {}): WorktreeInspection {
  return { dirtyFiles: 2, unpushedCommits: 1, branchMerged: false, ...p };
}

export function sampleSearchHit(p: Partial<SearchHit> = {}): SearchHit {
  return {
    entryId: SAMPLE_IDS.entry,
    conversationId: SAMPLE_IDS.conversation,
    itemId: SAMPLE_IDS.messageUuid,
    kind: 'prompt',
    snippet: 'Please add a login form with a password check.',
    ranges: [[13, 23]],
    at: sampleTime(20),
    planVersion: null,
    ...p,
  };
}

export function sampleSessionSnapshot(p: Partial<SessionSnapshot> = {}): SessionSnapshot {
  return {
    type: 'session.snapshot',
    entryId: SAMPLE_IDS.entry,
    seq: 5,
    items: [
      sampleItems.userMessage(),
      sampleItems.thinking(),
      sampleItems.assistantText(),
      sampleItems.toolCall(),
      sampleItems.turnResult(),
    ],
    hasEarlier: false,
    decisions: [],
    detail: sampleDetail(),
    ...p,
  };
}

export function samplePresence(p: Partial<PresenceState> = {}): PresenceState {
  return { focused: true, visible: true, viewingEntryId: SAMPLE_IDS.entry, typing: false, ...p };
}

export function sampleHello(p: Partial<HelloMessage> = {}): HelloMessage {
  return {
    type: 'hello',
    protocolVersion: PROTOCOL_VERSION,
    buildId: 'dev',
    serverInstanceId: SAMPLE_IDS.serverInstanceId,
    serverVersion: '0.0.0',
    serverStartedAt: sampleTime(),
    access: 'local',
    ...p,
  };
}

export function sampleClientHello(p: Partial<ClientHelloMessage> = {}): ClientHelloMessage {
  return {
    type: 'clientHello',
    protocolVersion: PROTOCOL_VERSION,
    buildId: 'dev',
    clientId: SAMPLE_IDS.client,
    presence: samplePresence(),
    kind: 'window',
    ...p,
  };
}

// ---- HTTP / auth (src/shared/http.ts) ----

/** Deterministic 43-char base64url token (auth code / launcher token). */
export function sampleToken(n = 1): string {
  return `tok${n.toString(16).padStart(40, '0')}`;
}

export function sampleHealthResponse(p: Partial<HealthResponse> = {}): HealthResponse {
  return {
    ok: true,
    product: PRODUCT_ID,
    serverInstanceId: SAMPLE_IDS.serverInstanceId,
    serverVersion: '0.0.0',
    buildId: 'dev',
    startedAt: sampleTime(),
    ...p,
  };
}

export function sampleAuthStatus(p: Partial<AuthStatusResponse> = {}): AuthStatusResponse {
  return { authenticated: true, serverInstanceId: SAMPLE_IDS.serverInstanceId, ...p };
}

export function sampleLauncherCode(p: Partial<LauncherCodeResponse> = {}): LauncherCodeResponse {
  return {
    code: sampleToken(1),
    expiresAt: sampleTime(60),
    serverInstanceId: SAMPLE_IDS.serverInstanceId,
    ...p,
  };
}

export function sampleServerLockFile(p: Partial<ServerLockFile> = {}): ServerLockFile {
  return {
    schemaVersion: 1,
    pid: 4242,
    port: 4711,
    serverInstanceId: SAMPLE_IDS.serverInstanceId,
    launcherToken: sampleToken(2),
    startedAt: sampleTime(),
    buildId: 'dev',
    ...p,
  };
}

// ---- WP-76: remote-access HTTP bodies ----

export function sampleRemoteHealth(p: Partial<RemoteHealthResponse> = {}): RemoteHealthResponse {
  return {
    appVersion: '0.0.0',
    protocolVersion: PROTOCOL_VERSION,
    buildId: '0.0.0+sample',
    hostName: 'COMPUTER-B',
    serverInstanceId: SAMPLE_IDS.serverInstanceId,
    coupling: null,
    ...p,
  };
}

/** A deterministic 64-char base64url MAC stand-in. */
export function sampleMac(n = 1): string {
  return `mac${n.toString(16).padStart(61, '0')}`;
}

export function sampleRemotePairRequest(p: Partial<RemotePairRequest> = {}): RemotePairRequest {
  return { deviceName: 'Computer A', macA: sampleMac(1), ...p };
}

export function sampleRemotePairResponse(p: Partial<RemotePairResponse> = {}): RemotePairResponse {
  return {
    macB: sampleMac(2),
    hostName: 'COMPUTER-B',
    appVersion: '0.0.0',
    protocolVersion: PROTOCOL_VERSION,
    ...p,
  };
}

// ---- WP-160: scheduled sessions ----

/** WP-160: a weekly plan (weekdays 09:00) in the sample folder, active, next due time set. */
export function sampleSchedule(p: Partial<Schedule> = {}): Schedule {
  return {
    id: SAMPLE_IDS.schedule,
    name: 'Check dependencies',
    cwd: 'D:\\work\\sample',
    profileId: STANDARD_PROFILE_ID,
    prompt: 'Check the dependencies for updates and summarize what changed.',
    model: null,
    permissionMode: 'auto',
    worktree: null,
    recurrence: { kind: 'weekly', days: [1, 2, 3, 4, 5], times: ['09:00'] },
    paused: false,
    pausedBy: null,
    createdAt: sampleTime(),
    updatedAt: sampleTime(),
    nextDueAt: sampleTime(3600),
    deferred: null,
    problemsSeenAt: null,
    once: null,
    maxRuntimeMinutes: null,
    startBelowPercent: null,
    completedAt: null,
    ...p,
  };
}

/** WP-160: an every-two-hours plan (08:00–18:00 on weekdays). */
export function sampleIntervalSchedule(p: Partial<Schedule> = {}): Schedule {
  return sampleSchedule({
    id: sampleId('sc', 2),
    name: 'Run the tests',
    recurrence: { kind: 'interval', everyHours: 2, from: '08:00', until: '18:00', days: [1, 2, 3, 4, 5] },
    worktree: {},
    ...p,
  });
}

/** WP-160: one history entry – a started run with its session. */
export function sampleScheduleRun(p: Partial<ScheduleRun> = {}): ScheduleRun {
  return {
    id: SAMPLE_IDS.scheduleRun,
    dueAt: sampleTime(-3600),
    at: sampleTime(-3600),
    outcome: 'started',
    reason: null,
    since: null,
    missed: null,
    limitUntil: null,
    limitKind: null,
    limitUtilization: null,
    stopped: null,
    entryId: SAMPLE_IDS.entry,
    error: null,
    ...p,
  };
}

/** WP-160: a plan as in `HostState.schedules` (without its prompt). */
export function sampleScheduleSummary(p: Partial<ScheduleSummary> = {}): ScheduleSummary {
  const { prompt, ...schedule } = sampleSchedule();
  return {
    ...schedule,
    promptPreview: prompt.slice(0, 200),
    lastRun: sampleScheduleRun(),
    problems: 0,
    ...p,
  };
}
