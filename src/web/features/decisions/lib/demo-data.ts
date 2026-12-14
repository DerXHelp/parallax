import type { EntryId } from '@shared/common';
import {
  NO_HOST_FEATURES,
  type Decision,
  type DecisionOutcome,
  type ModelOption,
  type PlanAnnotation,
  type PlanDecision,
  type PlanReview,
  type PlanVersionInfo,
  type QueuedPrompt,
  type SessionDetail,
  type SessionSummary,
  type TranscriptItem,
} from '@shared/model';
import type { SessionSnapshot } from '@shared/protocol';
import {
  sampleContextGauge,
  sampleDecisions,
  sampleDetail,
  sampleHostState,
  sampleId,
  sampleItems,
  sampleModelOption,
  samplePlanAnnotation,
  samplePlanFileRef,
  samplePlanFinding,
  samplePlanReview,
  samplePlanVersionInfo,
  sampleProfileSummary,
  sampleQueuedPrompt,
  sampleSessionSnapshot,
  sampleStatusFacts,
  sampleSummary,
  sampleSystemItems,
  sampleTime,
  sampleUuid,
} from '@shared/samples';
import type { StatusFacts } from '@shared/status';

/**
 * Sample sessions of WP-16 (playground demos and component tests), built only from
 * `@shared/samples` factories with fixed ids (`en_…a1` …). Every decision has its gating
 * tool call in the transcript (same `toolUseId`), so answers land in `tool_call.decision` like
 * with the real engine (FakeHost, architecture §2.3e).
 */

export const DEMO_ENTRIES = {
  permission: sampleId('en', 0xa1),
  edit: sampleId('en', 0xa2),
  question: sampleId('en', 0xa3),
  plan: sampleId('en', 0xa4),
  queue: sampleId('en', 0xa5),
  expired: sampleId('en', 0xa6),
  cautious: sampleId('en', 0xa7),
  idle: sampleId('en', 0xa8),
  working: sampleId('en', 0xa9),
  bypass: sampleId('en', 0xaa),
  // WP-56: plan comfort (live plan file, versions, approved, fresh context).
  planning: sampleId('en', 0xab),
  approved: sampleId('en', 0xac),
  approvedFresh: sampleId('en', 0xad),
  fresh: sampleId('en', 0xae),
  // WP-116: MCP elicitations (form, url mode, outside the subset).
  elicitForm: sampleId('en', 0xaf),
  elicitUrl: sampleId('en', 0xb0),
  elicitUnsupported: sampleId('en', 0xb1),
  // WP-140 §1: approved with notes (edited plan, the annotations kept with the version).
  approvedHints: sampleId('en', 0xb2),
  // WP-140 §3: a plan with checkpoints (decisions, open questions, risks) and an outline.
  checkpoints: sampleId('en', 0xb3),
  // WP-141: the demo plan with a finished plan review (findings of every severity, one dismissed).
  reviewed: sampleId('en', 0xb4),
} as const satisfies Record<string, EntryId>;

export type DemoEntry = keyof typeof DEMO_ENTRIES;

/** Profile that allows bypass (C.3) – used by the `bypass` session. */
export const BYPASS_PROFILE_ID = sampleId('pf', 0xb1);

export const DEMO_PLAN = [
  '# Move the session registry to JSON files',
  '',
  'Replace the SQLite registry with atomic JSON files and schema versions, so a crash never leaves a half-written file.',
  '',
  '1. Add `JsonStore<T>` (temp file + rename, retry on `EPERM`)',
  '2. Migrate `sessions.json` to `schemaVersion: 1`',
  '3. Remove the SQLite dependency and its build step',
  '',
  '## Risks',
  '',
  '- A virus scanner may hold the file during the rename → retry with backoff',
  '- Old files without `schemaVersion` → load with defaults',
  '',
  '## Tests',
  '',
  '```ts',
  'await store.write({ schemaVersion: 1, entries: [] });',
  "expect(await readFile('sessions.json', 'utf8')).toContain('schemaVersion');",
  '```',
].join('\n');

/** v1 of the demo plan (sent back with feedback; the diff to v2 shows the additions). */
export const DEMO_PLAN_V1 = [
  '# Move the session registry to JSON files',
  '',
  'Replace the SQLite registry with JSON files.',
  '',
  '1. Add `JsonStore<T>` (temp file + rename)',
  '2. Migrate `sessions.json`',
  '3. Remove the SQLite dependency',
  '',
  '## Risks',
  '',
  '- A virus scanner may hold the file during the rename',
].join('\n');

/**
 * v3 (the `fresh` demo): v2 with one risk reworded and one dropped, plus a rollout section (WP-140
 * §2: changed, removed and new blocks).
 */
export const DEMO_PLAN_V3 = [
  DEMO_PLAN.replace('→ retry with backoff', '→ retry three times with backoff, then show a notice').replace(
    '\n- Old files without `schemaVersion` → load with defaults',
    '',
  ),
  '',
  '## Rollout',
  '',
  '1. Ship behind the `jsonRegistry` flag',
  '2. Keep the SQLite file one release as a backup',
].join('\n');

/**
 * WP-140 §3: a plan with the sections of the plan template (docs/plan-vorlage.md) – one decision, two
 * open questions, two risks – and enough headings for an outline (the `checkpoints` demo, v2).
 */
export const DEMO_CHECKPOINT_PLAN = [
  '# Export sessions as Markdown',
  '',
  'Add an export action to the session menu that writes the transcript as one Markdown file.',
  '',
  '## Decisions',
  '',
  '- File name: the session title or the date?',
  '  - Title: readable, may collide',
  '  - Date: unique, says less',
  '',
  '## Open questions',
  '',
  '1. I assume tool results stay folded in the export – is that right?',
  '2. Should images be embedded or linked?',
  '',
  '## Steps',
  '',
  '1. Add `exportMarkdown(items)` in `lib/export.ts`',
  '2. Add the menu entry and the save dialog',
  '3. Write the file atomically',
  '',
  '### Formatting',
  '',
  '- One heading per turn; code blocks keep their language',
  '',
  '## Risks',
  '',
  '- Large transcripts (over 10 MB) may block the UI → stream the file',
  '- Paths in the transcript may reveal private folders',
  '',
  '## Verification',
  '',
  '- `pnpm check`',
  '- Export a session with images and open it in an editor',
].join('\n');

/** v1 of the checkpoints demo (sent back with an answer to its open question). */
export const DEMO_CHECKPOINT_PLAN_V1 = [
  '# Export sessions as Markdown',
  '',
  '## Open questions',
  '',
  '- Should images be embedded or linked?',
  '',
  '## Risks',
  '',
  '- Large transcripts may block the UI',
].join('\n');

/** The plan file of the demo sessions (the FakeHost serves its text, lib/demo-host.ts). */
export const DEMO_PLAN_PATH = 'C:\\Users\\user\\.claude\\plans\\json-registry.md';
/** Plan file of the `fresh` demo (v3). */
export const DEMO_FRESH_PLAN_PATH = 'C:\\Users\\user\\.claude\\plans\\json-registry-rollout.md';
/** Plan file the `planning` demo writes (missing until the write finished, lib/demo-plan.ts). */
export const DEMO_PLANNING_PATH = 'C:\\Users\\user\\.claude\\plans\\json-registry-draft.md';

/** Plan file of the `checkpoints` demo (WP-140 §3). */
export const DEMO_CHECKPOINT_PLAN_PATH = 'C:\\Users\\user\\.claude\\plans\\markdown-export.md';

/** Texts of the plan files that exist from the start. */
export const DEMO_PLAN_FILES: Readonly<Record<string, string>> = {
  [DEMO_PLAN_PATH]: DEMO_PLAN,
  [DEMO_FRESH_PLAN_PATH]: DEMO_PLAN_V3,
  [DEMO_CHECKPOINT_PLAN_PATH]: DEMO_CHECKPOINT_PLAN,
};

/** One stored plan version of a demo session (`plan.list` entry + `plan.read` text). */
export interface DemoPlanVersion {
  info: PlanVersionInfo;
  text: string;
  /** WP-93: annotations kept with the version (plan.read). */
  annotations?: PlanAnnotation[];
}

export const DEMO_MODELS: ModelOption[] = [
  sampleModelOption({
    value: 'default',
    displayName: 'Default',
    description: 'Recommended for most tasks',
    supportsEffort: false,
    supportedEffortLevels: [],
  }),
  sampleModelOption({ value: 'haiku', displayName: 'Haiku', description: 'Fast and light' }),
  sampleModelOption({
    value: 'sonnet',
    displayName: 'Sonnet',
    description: 'Balanced',
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh'],
  }),
  sampleModelOption({
    value: 'opus',
    displayName: 'Opus',
    description: 'Most capable',
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    supportsFastMode: true,
  }),
];

function decisionCounts(decisions: readonly Decision[]): StatusFacts['decisions'] {
  const open = decisions.filter((decision) => decision.state === 'open');
  const count = (kind: Decision['kind']) => open.filter((decision) => decision.kind === kind).length;
  return {
    permission: count('permission'),
    question: count('question'),
    plan: count('plan'),
    elicitation: count('elicitation'),
    oldestKind: open[0]?.kind ?? null,
    oldestAt: null,
    expired: decisions.filter((decision) => decision.state === 'expired').length,
  };
}

/** Gating tool call of a decision (same toolUseId; status awaiting_decision / interrupted). */
function gatingToolCall(decision: Decision, order: number): TranscriptItem {
  const input =
    decision.kind === 'permission'
      ? decision.input
      : decision.kind === 'plan'
        ? { plan: decision.plan, planFilePath: decision.planFilePath }
        : decision.kind === 'question'
          ? { questions: decision.questions.map((question) => ({ question: question.question })) }
          : { message: decision.message };
  return sampleItems.toolCall({
    id: `msg_demo_${decision.id}:0`,
    messageId: `msg_demo_${decision.id}`,
    blockIndex: 0,
    order,
    toolUseId: decision.toolUseId,
    toolName: decision.toolName,
    input,
    status: decision.state === 'expired' ? 'interrupted' : 'awaiting_decision',
    result: null,
    parentToolUseId: decision.requester.kind === 'subagent' ? decision.requester.parentToolUseId : null,
    decision: {
      decisionId: decision.id,
      kind: decision.kind,
      planVersion: decision.kind === 'plan' ? decision.version : null,
      outcome: null,
    },
  });
}

interface DemoSessionSpec {
  title: string;
  cwd: string;
  prompt: string;
  status: Partial<StatusFacts>;
  decisions?: (entryId: EntryId) => Decision[];
  summary?: Partial<SessionSummary>;
  queue?: QueuedPrompt[];
  extraItems?: TranscriptItem[];
  /** WP-56: stored plan versions (ascending) and the plan-related detail fields. */
  plans?: (entryId: EntryId) => DemoPlanVersion[];
  detail?: Pick<Partial<SessionDetail>, 'planFile' | 'latestPlanVersion'>;
}

/** A stored version: `decision` = low id part of its plan decision, `minute` = creation time. */
function storedPlan(
  version: number,
  decision: number,
  text: string,
  outcome: DecisionOutcome | null,
  minute: number,
  planFilePath = DEMO_PLAN_PATH,
): DemoPlanVersion {
  return {
    info: samplePlanVersionInfo({
      version,
      decisionId: sampleId('dc', decision),
      createdAt: sampleTime(minute * 60),
      resolvedAt: outcome === null ? null : sampleTime((minute + 2) * 60),
      outcome,
      planFilePath,
    }),
    text,
  };
}

/** The resolved ExitPlanMode call of a stored version (the transcript draws its final state). */
function resolvedPlanCall(stored: DemoPlanVersion, order: number): TranscriptItem {
  const id = stored.info.decisionId;
  return sampleItems.toolCall({
    id: `msg_demo_${id}:0`,
    messageId: `msg_demo_${id}`,
    blockIndex: 0,
    order,
    toolUseId: `toolu_demo_plan_${id}`,
    toolName: 'ExitPlanMode',
    input: { plan: stored.text, planFilePath: DEMO_PLAN_PATH },
    status: stored.info.outcome?.type === 'plan_approved' ? 'done' : 'denied',
    result: null,
    decision: {
      decisionId: id,
      kind: 'plan',
      planVersion: stored.info.version,
      outcome: stored.info.outcome,
    },
  });
}

function approvedPlans(fresh: boolean): DemoPlanVersion[] {
  return [
    storedPlan(1, 0xc1, DEMO_PLAN_V1, { type: 'plan_revised' }, 2),
    storedPlan(
      2,
      0xc2,
      DEMO_PLAN,
      { type: 'plan_approved', mode: fresh ? 'auto' : 'acceptEdits', edited: false, freshContext: fresh },
      6,
    ),
  ];
}

/** WP-140 §1: the annotations "Implement with notes" sent along with v2 of the demo plan (§4: one replaces). */
export const DEMO_HINT_ANNOTATIONS: PlanAnnotation[] = [
  samplePlanAnnotation({
    id: 'pa_demo_hint_1',
    block: 2,
    quote: 'retry on EPERM',
    prefix: 'Add JsonStore<T> (temp file + rename, ',
    suffix: ')',
    comment: 'At most three retries.',
  }),
  samplePlanAnnotation({
    id: 'pa_demo_hint_2',
    kind: 'strike',
    block: 7,
    quote: '',
    prefix: '',
    suffix: '',
    comment: 'Not needed – there are no old files.',
  }),
  // WP-140 §4: a replacement (read-only with the notes).
  samplePlanAnnotation({
    id: 'pa_demo_hint_3',
    kind: 'replace',
    block: 4,
    quote: 'its build step',
    prefix: 'Remove the SQLite dependency and ',
    suffix: '',
    comment: 'The export tool still builds with it.',
    replacement: 'its runtime code',
  }),
];

/**
 * WP-140 §2: what the user annotated on v2 of the `fresh` demo – one passage v3 left unchanged
 * (probably skipped), one it changed, one it removed.
 */
export const DEMO_V2_ANNOTATIONS: PlanAnnotation[] = [
  samplePlanAnnotation({
    id: 'pa_demo_v2_1',
    block: 4,
    quote: 'its build step',
    prefix: 'Remove the SQLite dependency and ',
    suffix: '',
    comment: 'Keep the build step for the export tool.',
  }),
  samplePlanAnnotation({
    id: 'pa_demo_v2_2',
    block: 6,
    quote: 'with backoff',
    prefix: 'the file during the rename → retry ',
    suffix: '',
    comment: 'How often?',
  }),
  samplePlanAnnotation({
    id: 'pa_demo_v2_3',
    kind: 'strike',
    block: 7,
    quote: '',
    prefix: '',
    suffix: '',
    comment: 'There are no old files.',
  }),
];

/** WP-140 §3: the answer the user gave to the open question of v1 (a comment on its block). */
export const DEMO_CHECKPOINT_ANSWERS: PlanAnnotation[] = [
  samplePlanAnnotation({
    id: 'pa_demo_answer_1',
    block: 2,
    quote: '',
    prefix: '',
    suffix: '',
    comment: 'Answer: Linked – keep the file small.',
  }),
];

/**
 * WP-141: a finished review of `DEMO_PLAN` (the `reviewed` demo, screenshots): one finding per
 * severity – quotes verbatim from the plan's Markdown, one about the plan as a whole – and one
 * dismissed.
 */
export const DEMO_REVIEW: PlanReview = samplePlanReview({
  id: 'rv_demo_1',
  model: 'claude-sonnet-5-5',
  startedAt: sampleTime(260),
  finishedAt: sampleTime(410),
  verdict:
    'Ready after two fixes: the export tool still needs the SQLite file, and the atomic write already exists.',
  findings: [
    samplePlanFinding({
      id: 'rf1',
      severity: 'high',
      quote: 'Remove the SQLite dependency and its build step',
      comment:
        'tools/export/main.ts (line 12) still opens sessions.sqlite – keep the dependency until the export reads the JSON files, or move the export in the same step.',
    }),
    samplePlanFinding({
      id: 'rf2',
      severity: 'medium',
      quote: 'Add `JsonStore<T>` (temp file + rename, retry on `EPERM`)',
      comment:
        'store/fs.ts already has writeFileAtomic with retries on EPERM and EBUSY (line 41) – build JsonStore on it instead of a second implementation.',
    }),
    samplePlanFinding({
      id: 'rf3',
      severity: 'low',
      quote: '',
      comment: 'No step covers a downgrade: keep a copy of sessions.sqlite until the next release.',
    }),
    samplePlanFinding({
      id: 'rf4',
      severity: 'low',
      quote: 'Old files without `schemaVersion` → load with defaults',
      comment: 'Name the defaults, so the test can check them.',
      state: 'dismissed',
    }),
  ],
  costUsd: 0.12,
});

function checkpointPlans(): DemoPlanVersion[] {
  const path = DEMO_CHECKPOINT_PLAN_PATH;
  return [
    {
      ...storedPlan(1, 0xb31, DEMO_CHECKPOINT_PLAN_V1, { type: 'plan_revised' }, 1, path),
      annotations: DEMO_CHECKPOINT_ANSWERS,
    },
    storedPlan(2, 0xb32, DEMO_CHECKPOINT_PLAN, null, 3, path),
  ];
}

function hintPlans(): DemoPlanVersion[] {
  const [v1, v2] = approvedPlans(false);
  if (v1 === undefined || v2 === undefined) return [];
  const outcome = { type: 'plan_approved', mode: 'acceptEdits', edited: true, freshContext: false } as const;
  return [v1, { ...v2, info: { ...v2.info, outcome }, annotations: DEMO_HINT_ANNOTATIONS }];
}

function permissionDecisions(entryId: EntryId): Decision[] {
  return [
    sampleDecisions.permission({
      entryId,
      id: sampleId('dc', 0xa11),
      toolUseId: 'toolu_demo_bash',
      input: { command: 'pnpm install --frozen-lockfile', description: 'Install dependencies' },
      description: 'Install dependencies',
      offer: {
        rules: [{ toolName: 'Bash', ruleContent: 'pnpm install --frozen-lockfile' }],
        directories: [],
        ruleDestinations: ['session', 'localSettings', 'projectSettings', 'userSettings'],
        acceptEdits: true,
        defaultToNo: false,
      },
    }),
  ];
}

function editDecisions(entryId: EntryId): Decision[] {
  return [
    sampleDecisions.permission({
      entryId,
      id: sampleId('dc', 0xa21),
      toolUseId: 'toolu_demo_edit',
      toolName: 'Edit',
      displayName: 'Edit',
      description: null,
      input: {
        file_path: 'D:\\work\\parallax\\src\\server\\store\\json-store.ts',
        old_string: 'const RETRIES = 3;',
        new_string: 'const RETRIES = 5; // virus scanners hold files longer',
        replace_all: false,
      },
      // Edit/Write only suggest setMode acceptEdits (F.3): nothing to remember.
      offer: { rules: [], directories: [], ruleDestinations: [], acceptEdits: true, defaultToNo: false },
    }),
  ];
}

function questionDecisions(entryId: EntryId): Decision[] {
  return [
    sampleDecisions.question({
      entryId,
      id: sampleId('dc', 0xa31),
      toolUseId: 'toolu_demo_question',
      questions: [
        {
          question: 'Which storage format should the registry use?',
          header: 'Format',
          multiSelect: false,
          options: [
            {
              // Claude Code's convention for its recommendation (shown as a badge, sent as is).
              label: 'JSON files (Recommended)',
              description: 'Readable, atomic via rename',
              preview:
                '```json\n{\n  "schemaVersion": 1,\n  "entries": [{ "id": "en_0001", "title": "…" }]\n}\n```',
            },
            {
              label: 'SQLite',
              description: 'Needs a native module',
              preview: '```sql\nCREATE TABLE entries (id TEXT PRIMARY KEY, title TEXT);\n```',
            },
            {
              label: 'One file per entry',
              description: 'No locks, but many small files',
              preview: null,
            },
          ],
        },
        {
          question: 'Which checks should run before every commit?',
          header: 'Checks',
          multiSelect: true,
          options: [
            { label: 'Typecheck', description: 'tsc -b', preview: null },
            { label: 'Lint', description: 'eslint .', preview: null },
            { label: 'Tests', description: 'vitest run', preview: null },
          ],
        },
      ],
    }),
  ];
}

function planDecision(entryId: EntryId, n: number, p: Partial<PlanDecision> = {}): PlanDecision {
  return sampleDecisions.plan({
    entryId,
    id: sampleId('dc', n),
    toolUseId: `toolu_demo_plan_${String(n)}`,
    plan: DEMO_PLAN,
    planFilePath: DEMO_PLAN_PATH,
    version: 2,
    previousVersionPlan: DEMO_PLAN_V1,
    approveModes: ['acceptEdits', 'auto', 'default'],
    ...p,
  });
}

/** v1 (revised) and the open v2 of the `plan` demo (decision 0xa41) – as `plan.list` reports them. */
function openPlanVersions(decision: number): DemoPlanVersion[] {
  return [
    storedPlan(1, decision - 1, DEMO_PLAN_V1, { type: 'plan_revised' }, 1),
    storedPlan(2, decision, DEMO_PLAN, null, 3),
  ];
}

function queueDecisions(entryId: EntryId): Decision[] {
  return [
    sampleDecisions.permission({
      entryId,
      id: sampleId('dc', 0xa51),
      toolUseId: 'toolu_demo_queue_bash',
      createdAt: '2026-10-15T08:00:01.000Z',
      input: { command: 'git status --porcelain', description: 'Check the working tree' },
      description: 'Check the working tree',
    }),
    sampleDecisions.question({
      entryId,
      id: sampleId('dc', 0xa52),
      toolUseId: 'toolu_demo_queue_question',
      createdAt: '2026-10-15T08:00:02.000Z',
      requester: {
        kind: 'subagent',
        agentId: 'agent_explore_1',
        description: 'Explore the store code',
        parentToolUseId: 'toolu_demo_agent',
      },
    }),
    planDecision(entryId, 0xa53, { createdAt: '2026-10-15T08:00:03.000Z', version: 1 }),
  ];
}

function expiredDecisions(entryId: EntryId): Decision[] {
  return [
    planDecision(entryId, 0xa61, { state: 'expired', createdAt: '2026-10-15T08:00:01.000Z' }),
    sampleDecisions.permission({
      entryId,
      id: sampleId('dc', 0xa62),
      toolUseId: 'toolu_demo_expired_bash',
      createdAt: '2026-10-15T08:00:02.000Z',
      state: 'expired',
    }),
  ];
}

/** The reason the server gives for a form outside the supported subset (WP-112, English). */
export const DEMO_UNSUPPORTED_REASON = 'Field "labels" has type array, which is not supported.';

function elicitationDecisions(entryId: EntryId, kind: 'form' | 'url' | 'unsupported'): Decision[] {
  switch (kind) {
    case 'form':
      return [sampleDecisions.elicitationForm({ entryId, id: sampleId('dc', 0xaf1) })];
    case 'url':
      return [sampleDecisions.elicitationUrl({ entryId, id: sampleId('dc', 0xb01) })];
    case 'unsupported':
      return [
        sampleDecisions.elicitationForm({
          entryId,
          id: sampleId('dc', 0xb11),
          toolUseId: 'req_01SampleElicitation6',
          title: 'Label the ticket',
          message: 'Which labels should the ticket get?',
          fields: [],
          unsupported: DEMO_UNSUPPORTED_REASON,
        }),
      ];
  }
}

function cautiousDecisions(entryId: EntryId): Decision[] {
  return [
    sampleDecisions.permission({
      entryId,
      id: sampleId('dc', 0xa71),
      toolUseId: 'toolu_demo_cautious',
      toolName: 'PowerShell',
      displayName: 'PowerShell',
      input: {
        command: 'Remove-Item -Recurse -Force ..\\shared-cache',
        description: 'Delete the shared cache',
      },
      description: 'Delete the shared cache',
      decisionReason: 'Path is outside the allowed working directories',
      blockedPath: 'D:\\work\\shared-cache',
      // suppressAlwaysAllowRule (no destinations) + defaultToNo (F.3).
      offer: { rules: [], directories: [], ruleDestinations: [], acceptEdits: false, defaultToNo: true },
    }),
  ];
}

const SPECS: Readonly<Record<DemoEntry, DemoSessionSpec>> = {
  permission: {
    title: 'Install the dependencies',
    cwd: 'D:\\work\\parallax',
    prompt: 'Install the dependencies and run the tests.',
    status: { runState: 'working' },
    decisions: permissionDecisions,
    summary: { context: sampleContextGauge({ percentage: 42, totalTokens: 84_000, maxTokens: 200_000 }) },
  },
  edit: {
    title: 'Raise the store retries',
    cwd: 'D:\\work\\parallax\\src\\server',
    prompt: 'Raise the retries of the JSON store.',
    status: { runState: 'working' },
    decisions: editDecisions,
  },
  question: {
    title: 'Pick the registry format',
    cwd: 'D:\\work\\parallax',
    prompt: 'Ask me before you pick a storage format.',
    status: { runState: 'working' },
    decisions: questionDecisions,
  },
  plan: {
    title: 'Plan the JSON registry',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    decisions: (entryId) => [planDecision(entryId, 0xa41)],
    summary: {
      permissionMode: 'plan',
      context: sampleContextGauge({
        percentage: 78,
        totalTokens: 156_000,
        maxTokens: 200_000,
        source: 'estimate',
      }),
    },
    plans: () => openPlanVersions(0xa41),
    detail: { latestPlanVersion: 2 },
  },
  queue: {
    title: 'Three decisions at once',
    cwd: 'D:\\work\\parallax\\src',
    prompt: 'Check the tree, explore the store and plan the migration.',
    status: { runState: 'working' },
    decisions: queueDecisions,
    plans: () => [storedPlan(1, 0xa53, DEMO_PLAN, null, 3)],
    detail: { latestPlanVersion: 1 },
  },
  expired: {
    title: 'Plan approval after restart',
    cwd: 'D:\\work\\billing',
    prompt: 'Plan the invoice export.',
    status: { runState: 'interrupted' },
    decisions: expiredDecisions,
    extraItems: [sampleSystemItems.interrupted({ order: 50 })],
    plans: () => openPlanVersions(0xa61),
    detail: { latestPlanVersion: 2 },
  },
  cautious: {
    title: 'Clean up the shared cache',
    cwd: 'D:\\work\\parallax',
    prompt: 'Delete the old shared cache.',
    status: { runState: 'working' },
    decisions: cautiousDecisions,
  },
  idle: {
    title: 'Idle session',
    cwd: 'D:\\work\\parallax',
    prompt: 'Say OK.',
    status: { runState: 'idle' },
    summary: { context: sampleContextGauge({ percentage: 71, totalTokens: 142_000, maxTokens: 200_000 }) },
  },
  working: {
    title: 'Working with a queue',
    cwd: 'D:\\work\\parallax\\docs',
    prompt: 'Write the architecture overview.',
    status: { runState: 'working', queuedPrompts: 2 },
    queue: [
      sampleQueuedPrompt({
        messageUuid: sampleUuid(0xa91),
        text: { text: 'Also add a sequence diagram.', truncated: null },
      }),
      sampleQueuedPrompt({
        messageUuid: sampleUuid(0xa92),
        text: { text: 'And keep it under two pages.', truncated: null },
        state: 'sending',
      }),
    ],
    summary: {
      context: sampleContextGauge({
        percentage: 88,
        totalTokens: 176_000,
        maxTokens: 200_000,
        source: 'estimate',
      }),
    },
  },
  bypass: {
    title: 'Isolated sandbox',
    cwd: 'D:\\sandbox\\vm',
    prompt: 'Run the full build.',
    status: { runState: 'idle' },
    summary: { profileId: BYPASS_PROFILE_ID, permissionMode: 'bypassPermissions' },
  },
  planning: {
    title: 'Planning – the plan file is written',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    summary: { permissionMode: 'plan' },
  },
  approved: {
    title: 'Plan approved',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    summary: { permissionMode: 'acceptEdits' },
    plans: () => approvedPlans(false),
    extraItems: approvedPlans(false).map((stored, index) => resolvedPlanCall(stored, 10 + index)),
    detail: {
      latestPlanVersion: 2,
      planFile: samplePlanFileRef({ path: DEMO_PLAN_PATH, updatedAt: sampleTime(300) }),
    },
  },
  approvedHints: {
    title: 'Plan approved with notes',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    summary: { permissionMode: 'acceptEdits' },
    plans: hintPlans,
    extraItems: hintPlans().map((stored, index) => resolvedPlanCall(stored, 10 + index)),
    detail: { latestPlanVersion: 2 },
  },
  approvedFresh: {
    title: 'Plan implemented with a fresh context',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    summary: { permissionMode: 'auto' },
    plans: () => approvedPlans(true),
    detail: { latestPlanVersion: 2 },
  },
  fresh: {
    title: 'Plan v3 at 75 % context',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    decisions: (entryId) => [
      planDecision(entryId, 0xae3, {
        version: 3,
        plan: DEMO_PLAN_V3,
        planFilePath: DEMO_FRESH_PLAN_PATH,
        previousVersionPlan: DEMO_PLAN,
      }),
    ],
    summary: {
      permissionMode: 'plan',
      context: sampleContextGauge({ percentage: 75, totalTokens: 150_000, maxTokens: 200_000 }),
    },
    plans: () => [
      storedPlan(1, 0xae1, DEMO_PLAN_V1, { type: 'plan_revised' }, 1, DEMO_FRESH_PLAN_PATH),
      {
        ...storedPlan(2, 0xae2, DEMO_PLAN, { type: 'plan_revised' }, 4, DEMO_FRESH_PLAN_PATH),
        annotations: DEMO_V2_ANNOTATIONS,
      },
      storedPlan(3, 0xae3, DEMO_PLAN_V3, null, 8, DEMO_FRESH_PLAN_PATH),
    ],
    detail: {
      latestPlanVersion: 3,
      planFile: samplePlanFileRef({ path: DEMO_FRESH_PLAN_PATH, updatedAt: sampleTime(450) }),
    },
  },
  elicitForm: {
    title: 'File a ticket through MCP',
    cwd: 'D:\\work\\parallax',
    prompt: 'File a ticket for the flaky store test.',
    status: { runState: 'working' },
    decisions: (entryId) => elicitationDecisions(entryId, 'form'),
  },
  elicitUrl: {
    title: 'Sign in to the MCP server',
    cwd: 'D:\\work\\parallax',
    prompt: 'Sync the open tickets.',
    status: { runState: 'working' },
    decisions: (entryId) => elicitationDecisions(entryId, 'url'),
  },
  checkpoints: {
    title: 'Plan with checkpoints',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan a Markdown export of sessions.',
    status: { runState: 'working' },
    decisions: (entryId) => [
      planDecision(entryId, 0xb32, {
        plan: DEMO_CHECKPOINT_PLAN,
        planFilePath: DEMO_CHECKPOINT_PLAN_PATH,
        version: 2,
        previousVersionPlan: DEMO_CHECKPOINT_PLAN_V1,
      }),
    ],
    summary: { permissionMode: 'plan' },
    plans: checkpointPlans,
    detail: { latestPlanVersion: 2 },
  },
  reviewed: {
    title: 'Plan with a finished review',
    cwd: 'D:\\work\\parallax',
    prompt: 'Plan how to move the registry to JSON files.',
    status: { runState: 'working' },
    decisions: (entryId) => [planDecision(entryId, 0xb42, { review: DEMO_REVIEW })],
    summary: { permissionMode: 'plan' },
    plans: () => openPlanVersions(0xb42),
    detail: { latestPlanVersion: 2 },
  },
  elicitUnsupported: {
    title: 'Label a ticket through MCP',
    cwd: 'D:\\work\\parallax',
    prompt: 'Label the new ticket.',
    status: { runState: 'working' },
    decisions: (entryId) => elicitationDecisions(entryId, 'unsupported'),
  },
};

export interface DemoData {
  summaries: SessionSummary[];
  sessions: SessionSnapshot[];
  /** Stored plan versions per entry (lib/demo-host.ts answers `plan.list`/`plan.read` with them). */
  planVersions: Partial<Record<EntryId, DemoPlanVersion[]>>;
  /** Plan files of the FakeHost's file table (path → text). */
  planFiles: Readonly<Record<string, string>>;
}

/** Summaries and snapshots of the given demo sessions (default: all). */
export const DEMO_ENTRY_NAMES: readonly DemoEntry[] = [
  'permission',
  'edit',
  'question',
  'plan',
  'queue',
  'expired',
  'cautious',
  'idle',
  'working',
  'bypass',
  'planning',
  'approved',
  'approvedFresh',
  'fresh',
  'elicitForm',
  'elicitUrl',
  'elicitUnsupported',
  'approvedHints',
  'checkpoints',
  'reviewed',
];

export function demoData(entries: readonly DemoEntry[] = DEMO_ENTRY_NAMES): DemoData {
  const baseInit = sampleDetail().init;
  const summaries: SessionSummary[] = [];
  const sessions: SessionSnapshot[] = [];
  const planVersions: Partial<Record<EntryId, DemoPlanVersion[]>> = {};
  entries.forEach((name, index) => {
    const entryId = DEMO_ENTRIES[name];
    const spec = SPECS[name];
    const decisions = spec.decisions?.(entryId) ?? [];
    const conversationId = sampleId('cv', 0xa0 + index);
    const items: TranscriptItem[] = [
      sampleItems.userMessage({
        id: sampleUuid(0xa00 + index),
        order: 1,
        text: { text: spec.prompt, truncated: null },
      }),
      // An elicitation has no tool call (WP-112).
      ...decisions
        .filter((decision) => decision.kind !== 'elicitation')
        .map((decision, i) => gatingToolCall(decision, 2 + i)),
      ...(spec.extraItems ?? []),
    ];
    summaries.push(
      sampleSummary({
        entryId,
        title: spec.title,
        cwd: spec.cwd,
        status: sampleStatusFacts({ ...spec.status, decisions: decisionCounts(decisions) }),
        ...spec.summary,
      }),
    );
    sessions.push(
      sampleSessionSnapshot({
        entryId,
        seq: 0,
        items,
        decisions: decisions.map((decision) => ({ ...decision, conversationId })),
        detail: sampleDetail({
          entryId,
          conversationId,
          models: DEMO_MODELS,
          queue: spec.queue ?? [],
          init:
            baseInit === null
              ? null
              : { ...baseInit, cwd: spec.cwd, permissionMode: spec.summary?.permissionMode ?? 'default' },
          ...spec.detail,
        }),
      }),
    );
    const plans = spec.plans?.(entryId);
    if (plans !== undefined) planVersions[entryId] = plans;
  });
  return { summaries, sessions, planVersions, planFiles: DEMO_PLAN_FILES };
}

/**
 * Host with the standard profile plus a profile that allows bypass; it knows plan annotations of
 * kind `replace` (WP-140 review, `features.planReplace`).
 */
export function demoHostState() {
  return sampleHostState({
    features: { ...NO_HOST_FEATURES, planReplace: true, planReview: true },
    profiles: [
      sampleProfileSummary(),
      sampleProfileSummary({
        id: BYPASS_PROFILE_ID,
        name: 'Sandbox',
        color: 'red',
        isDefault: false,
        builtin: false,
        allowsBypass: true,
      }),
    ],
  });
}
