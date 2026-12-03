/**
 * Phase-3 keywords of the interactive fake scenario (WP-52): `fake:background` (a background
 * agent with progress summaries and a real output file, done after 30 s or stopped earlier by
 * stopTask), `fake:todo` (TodoWrite with status updates), `fake:files` (Read/Write/Edit on real
 * files plus an answer with file references), `fake:writes-lost` (system/session_writes_lost on
 * exit), `fake:context-high` (context stays at 75 %, V4-05), WP-129 `fake:send-file`, WP-130 `fake:push`
 * and `fake:worktree`/`fake:worktree-exit`, and the answers to prompts with PDFs,
 * attached files and inline pastes. Real files only under the fake files root (`ctx.files`).
 */
import path from 'node:path';
import type { FixtureEvent } from '../fixture';
import type { OutgoingPrompt } from '../types';
import {
  events,
  streamedText,
  subagentEnd,
  subagentLaunch,
  taskProgress,
  toolResultMessage,
  toolUseBlock,
  turnClose,
  turnOpen,
  type DslContext,
  type TaskUsageSpec,
} from './dsl';
import { FAKE_CONTEXT_HIGH_TOKENS } from './defaults';
import { patchHunks } from './files';
import { promptImageCount, receivedImagesText } from './image';
import { answerTurn, contextFor, type Turn } from './turn';
import type { FakeScriptContext } from './types';
import {
  FAKE_BACKGROUND_STEPS,
  recordSubagent,
  subagentPromptMessage,
  subagentStepMessages,
  subagentTextMessage,
} from './wp69';

/** `fake:background`: the agent runs this long (× speed; not capped by maxDelayMs). */
export const FAKE_BACKGROUND_MS = 30_000;
export const FAKE_BACKGROUND_DESCRIPTION = 'Fake background research';
export const FAKE_BACKGROUND_STARTED = 'A background agent is working on it; I will report when it is done.';
export const FAKE_BACKGROUND_SUMMARY = 'The fake project has three files and no open problems.';
export const FAKE_BACKGROUND_DONE = `Background agent finished: ${FAKE_BACKGROUND_SUMMARY}`;

/** Raw messages of DSL events (all `message` kind). */
function messagesOf(list: readonly FixtureEvent[]): unknown[] {
  return list.flatMap((event) => (event.kind === 'message' ? [event.payload] : []));
}

const usage = (totalTokens: number, toolUses: number, durationMs: number): TaskUsageSpec => ({
  totalTokens,
  toolUses,
  durationMs,
});

export async function background(
  ctx: FakeScriptContext,
  c: DslContext,
  turn: Turn,
  sessionId: string,
): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const taskId = `task_${toolUseId}`;
  const description = FAKE_BACKGROUND_DESCRIPTION;
  const prompt = 'Look through the project and summarize it.';
  const output = `tasks\\${taskId}.output`;
  const outputFile = await ctx.files.write(output, `[fake] ${description} started\n`);
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      subagentLaunch(c, {
        toolUseId,
        taskId,
        description,
        prompt,
        reply: FAKE_BACKGROUND_SUMMARY,
        runInBackground: true,
        outputFile,
      }),
      taskProgress(c, {
        taskId,
        toolUseId,
        activity: 'Running List the project files',
        summary: 'Reading the project files',
        usage: usage(1_800, 1, 1_500),
      }),
      streamedText(c, FAKE_BACKGROUND_STARTED),
    ),
  );
  // WP-69: the agent's own transcript – prompt and first step now, a step at halfway, the answer at the end.
  const [firstStep, secondStep] = FAKE_BACKGROUND_STEPS;
  recordSubagent(ctx, sessionId, taskId, [
    subagentPromptMessage(c, toolUseId, prompt),
    ...(firstStep === undefined ? [] : subagentStepMessages(c, toolUseId, firstStep)),
  ]);
  ctx.startTask({
    taskId,
    run: async (control) => {
      await control.wait(FAKE_BACKGROUND_MS / 2);
      await ctx.files.append(output, '[fake] halfway: writing the summary\n');
      if (secondStep !== undefined)
        recordSubagent(ctx, sessionId, taskId, subagentStepMessages(c, toolUseId, secondStep));
      control.emit(
        messagesOf(
          taskProgress(c, {
            taskId,
            toolUseId,
            activity: 'Running Write the summary',
            summary: 'Writing the summary',
            usage: usage(4_200, 3, 15_000),
          }),
        ),
      );
      await control.wait(FAKE_BACKGROUND_MS / 2);
      await ctx.files.append(output, `[fake] ${FAKE_BACKGROUND_SUMMARY}\n`);
      recordSubagent(ctx, sessionId, taskId, [subagentTextMessage(c, toolUseId, FAKE_BACKGROUND_SUMMARY)]);
      control.emit(
        messagesOf(
          subagentEnd(c, {
            toolUseId,
            taskId,
            summary: FAKE_BACKGROUND_SUMMARY,
            outputFile,
            usage: usage(5_600, 3, FAKE_BACKGROUND_MS),
            endTime: ctx.now().getTime(),
          }),
        ),
      );
      control.finish('completed');
      // The CLI answers the notification in a turn of its own (F.11); state of now (model, mode).
      const now = contextFor(ctx, sessionId);
      await control.betweenTurns(
        events(
          turnOpen(now, null),
          streamedText(now, FAKE_BACKGROUND_DONE),
          turnClose(now, null, { result: { result: FAKE_BACKGROUND_DONE } }),
        ),
      );
    },
    stopped: () =>
      messagesOf(
        subagentEnd(c, {
          toolUseId,
          taskId,
          summary: `${description} was stopped.`,
          outputFile,
          status: 'stopped',
          usage: usage(2_400, 1, 5_000),
          endTime: ctx.now().getTime(),
        }),
      ),
  });
  // Result now; idle only once the agent has ended (the session holds it back, F.11).
  await ctx.play(turnClose(c, turn.prompt, { result: { result: FAKE_BACKGROUND_STARTED } }));
}

// ---- fake:todo ----

export const FAKE_TODOS = ['Read the existing code', 'Make the change', 'Run the tests'] as const;
const TODO_ACTIVE = ['Reading the existing code', 'Making the change', 'Running the tests'] as const;
const TODO_RESULT =
  'Todos have been modified successfully. Ensure that you continue to use the todo list to track your progress. Please proceed with the current tasks if applicable';

type TodoStatus = 'pending' | 'in_progress' | 'completed';

function todos(statuses: readonly TodoStatus[]): Record<string, unknown>[] {
  return FAKE_TODOS.map((content, i) => ({
    content,
    status: statuses[i] ?? 'pending',
    activeForm: TODO_ACTIVE[i] ?? content,
  }));
}

export async function todo(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const versions: TodoStatus[][] = [
    ['pending', 'pending', 'pending'],
    ['in_progress', 'pending', 'pending'],
    ['completed', 'pending', 'pending'],
  ];
  let previous: Record<string, unknown>[] = [];
  const parts: FixtureEvent[][] = [turnOpen(c, turn.prompt)];
  versions.forEach((statuses, index) => {
    const list = todos(statuses);
    const toolUseId = ctx.ids.toolUseId();
    parts.push(
      toolUseBlock(
        c,
        'TodoWrite',
        { todos: list },
        { toolUseId, ...(index === 0 ? { thinking: 'Planning the steps.' } : {}) },
      ),
      toolResultMessage(c, toolUseId, TODO_RESULT, { toolUseResult: { oldTodos: previous, newTodos: list } }),
    );
    if (index === 0) parts.push(streamedText(c, 'Starting with the first item.'));
    previous = list;
  });
  const answer = 'The first item is done; two are left.';
  parts.push(streamedText(c, answer), turnClose(c, turn.prompt, { result: { result: answer } }));
  await ctx.play(events(...parts));
}

// ---- fake:files ----

export const FAKE_FILES_DIR = 'files';
export const FAKE_UNC_PATH = '\\\\fake-host\\share\\x.txt';
const NOTES = '# Fake notes\n\nThe fake workspace of Parallax.\n';
/** 14 lines; line 12 is the one `fake:files` edits and references (`app.ts:12`). */
const APP_LINES = [
  '// Fake app of the Parallax FakeBackend.',
  'export interface Answer {',
  '  value: number;',
  '}',
  '',
  'export function format(answer: Answer): string {',
  '  return `The answer is ${String(answer.value)}`;',
  '}',
  '',
  'export function main(): string {',
  '  // The line below is changed by fake:files.',
  '  const answer = 41;',
  '  return format({ value: answer });',
  '}',
];

function numbered(content: string): string {
  return content
    .split('\n')
    .map((line, i) => `${String(i + 1)}\t${line}`)
    .join('\n');
}

export async function files(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const notesRel = `${FAKE_FILES_DIR}\\notes.md`;
  const appRel = `${FAKE_FILES_DIR}\\app.ts`;
  const newRel = `${FAKE_FILES_DIR}\\new-file.txt`;
  const appText = `${APP_LINES.join('\n')}\n`;
  // Prepared before the turn, like files that already exist in a project.
  const notesPath = await ctx.files.write(notesRel, NOTES);
  const appPath = await ctx.files.write(appRel, appText);
  const newPath = ctx.files.path(newRel);

  const readId = ctx.ids.toolUseId();
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(
        c,
        'Read',
        { file_path: notesPath },
        { toolUseId: readId, thinking: 'Reading the notes first.' },
      ),
      toolResultMessage(c, readId, numbered(NOTES), {
        toolUseResult: {
          type: 'text',
          file: {
            filePath: notesPath,
            content: NOTES,
            numLines: NOTES.split('\n').length,
            startLine: 1,
            totalLines: NOTES.split('\n').length,
          },
        },
      }),
    ),
  );

  const newText = 'Created by fake:files.\n';
  const writeId = ctx.ids.toolUseId();
  await ctx.play(toolUseBlock(c, 'Write', { file_path: newPath, content: newText }, { toolUseId: writeId }));
  await ctx.files.write(newRel, newText);
  await ctx.play(
    toolResultMessage(c, writeId, `File created successfully at: ${newPath}`, {
      toolUseResult: {
        type: 'create',
        filePath: newPath,
        content: newText,
        structuredPatch: [],
        originalFile: null,
        userModified: false,
      },
    }),
  );

  const oldString = '  const answer = 41;';
  const newString = '  const answer = 42;';
  const edited = appText.replace(oldString, newString);
  const editId = ctx.ids.toolUseId();
  await ctx.play(
    toolUseBlock(
      c,
      'Edit',
      { file_path: appPath, old_string: oldString, new_string: newString, replace_all: false },
      { toolUseId: editId },
    ),
  );
  await ctx.files.write(appRel, edited);
  await ctx.play(
    toolResultMessage(c, editId, `The file ${appPath} has been updated successfully.`, {
      toolUseResult: {
        filePath: appPath,
        oldString,
        newString,
        originalFile: appText,
        structuredPatch: patchHunks(appText, edited),
        userModified: false,
        replaceAll: false,
      },
    }),
  );

  const answer = [
    'I read, wrote and changed files in the fake workspace:',
    '',
    `- The changed line: ${appPath}:12`,
    '- The project readme: README.md',
    `- The notes: [notes.md](<${notesPath.replaceAll('\\', '/')}>)`,
    `- New: ${newPath}`,
    `- A network path stays plain text: \`${FAKE_UNC_PATH}\``,
  ].join('\n');
  await ctx.play(events(streamedText(c, answer), turnClose(c, turn.prompt, { result: { result: answer } })));
}

// ---- fake:send-file (WP-129) ----

export const FAKE_SEND_FILE_CAPTION = 'Fake report as a page, with a script that draws the bars.';
export const FAKE_SEND_FILE_ANSWER = 'I sent you the fake report.';
/** Text the page's own script writes (proves in a test that scripts run in the viewer frame). */
export const FAKE_SEND_FILE_SCRIPT_TEXT = 'Drawn by the page script';
/** A self-contained page: inline style and script, nothing from the network. */
const SENT_PAGE = [
  '<!doctype html>',
  '<html lang="en"><head><meta charset="utf-8"><title>Fake report</title>',
  '<style>body { font: 14px sans-serif; margin: 16px; } .bar { height: 12px; margin: 4px 0; background: #4f7cff; }</style>',
  '</head><body>',
  '<h1>Fake report</h1>',
  '<div id="bars"></div>',
  '<p id="drawn"></p>',
  '<script>',
  '  for (const width of [120, 90, 150]) {',
  '    const bar = document.createElement("div");',
  '    bar.className = "bar";',
  '    bar.style.width = width + "px";',
  '    document.getElementById("bars").append(bar);',
  '  }',
  `  document.getElementById("drawn").textContent = "${FAKE_SEND_FILE_SCRIPT_TEXT}";`,
  '</script>',
  '</body></html>',
  '',
].join('\n');

/**
 * `fake:send-file`: SendUserFile with an HTML page written under the fake root – outside the
 * project, like a scratch file of the CLI: only the session index (`sent`, ADR-272) lets the viewer
 * open it. The result has the CLI's shape (`n file(s) delivered to user.` + one line per file).
 */
export async function sendFile(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const pagePath = await ctx.files.write(`${FAKE_FILES_DIR}\\report.html`, SENT_PAGE);
  const sendId = ctx.ids.toolUseId();
  const result = `1 file delivered to user.\n  ${pagePath} → file_uuid: 00000000-0000-4000-8000-000000000129`;
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(
        c,
        'SendUserFile',
        { files: [pagePath], caption: FAKE_SEND_FILE_CAPTION, status: 'normal', display: 'render' },
        { toolUseId: sendId },
      ),
      toolResultMessage(c, sendId, result, {
        toolUseResult: {
          caption: FAKE_SEND_FILE_CAPTION,
          display: 'render',
          attachments: [{ path: pagePath, size: SENT_PAGE.length, isImage: false, media_type: 'text/html' }],
        },
      }),
    ),
  );
  await ctx.play(
    events(
      streamedText(c, FAKE_SEND_FILE_ANSWER),
      turnClose(c, turn.prompt, { result: { result: FAKE_SEND_FILE_ANSWER } }),
    ),
  );
}

// ---- fake:push (WP-130) ----

export const FAKE_PUSH_MESSAGE = 'Fake build is green – 3 checks passed';
export const FAKE_PUSH_FILE_CAPTION = 'Fake summary of the night run';
export const FAKE_PUSH_ANSWER = 'I let you know.';
const PUSH_SUMMARY = ['# Night run', '', '- 3 checks passed', ''].join('\n');

/**
 * `fake:push`: Claude addresses the user unasked – a `PushNotification`, then a `SendUserFile` with
 * `status: 'proactive'` (a summary under the fake root). Both are messages (notification kind
 * `message`, ADR-274); the result texts have the CLI's shape.
 */
export async function push(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const summaryPath = await ctx.files.write(`${FAKE_FILES_DIR}\\night-run.md`, PUSH_SUMMARY);
  const pushId = ctx.ids.toolUseId();
  const sendId = ctx.ids.toolUseId();
  const sent = `1 file delivered to user.\n  ${summaryPath} → file_uuid: 00000000-0000-4000-8000-000000000130`;
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(
        c,
        'PushNotification',
        { message: FAKE_PUSH_MESSAGE, status: 'proactive' },
        { toolUseId: pushId },
      ),
      toolResultMessage(c, pushId, 'Notification sent.'),
      toolUseBlock(
        c,
        'SendUserFile',
        { files: [summaryPath], caption: FAKE_PUSH_FILE_CAPTION, status: 'proactive' },
        { toolUseId: sendId },
      ),
      toolResultMessage(c, sendId, sent),
    ),
  );
  await ctx.play(
    events(
      streamedText(c, FAKE_PUSH_ANSWER),
      turnClose(c, turn.prompt, { result: { result: FAKE_PUSH_ANSWER } }),
    ),
  );
}

// ---- fake:findings (WP-131) ----

export const FAKE_FINDINGS_TITLE = 'Concurrent sends drop a prompt';
export const FAKE_FINDINGS_ANSWER = 'The review is done.';
/** The findings of `fake:findings` (the CLI's ReportFindings input; most severe first). */
export const FAKE_FINDINGS = [
  {
    file: 'src/queue.ts',
    line: 42,
    summary: 'The queue drops a prompt when two windows send at the same time.',
    short_summary: FAKE_FINDINGS_TITLE,
    failure_scenario: 'Two windows send within 5 ms → the second prompt is lost.',
    category: 'correctness',
    severity: 'important',
    verdict: 'CONFIRMED',
  },
  {
    file: 'README.md',
    line: 3,
    summary: 'The install section names an old command.',
    failure_scenario: 'A new user copies the command and gets "unknown command".',
    category: 'docs',
    severity: 'nit',
    verdict: 'PLAUSIBLE',
  },
];

/**
 * `fake:findings`: the end of a code review – one `ReportFindings` call with two findings (the CLI
 * tells Claude not to repeat them as text), then a short answer. The result text has the live shape
 * ("1 finding reported.", CLI 2.1.333; the structured result repeats the input with `count`).
 */
export async function findings(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const reportId = ctx.ids.toolUseId();
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(c, 'ReportFindings', { level: 'high', findings: FAKE_FINDINGS }, { toolUseId: reportId }),
      toolResultMessage(c, reportId, `${String(FAKE_FINDINGS.length)} findings reported.`),
    ),
  );
  await ctx.play(
    events(
      streamedText(c, FAKE_FINDINGS_ANSWER),
      turnClose(c, turn.prompt, { result: { result: FAKE_FINDINGS_ANSWER } }),
    ),
  );
}

// ---- fake:worktree, fake:worktree-exit (WP-130) ----

export const FAKE_WORKTREE_NAME = 'fake-wt';
export const FAKE_WORKTREE_BRANCH = 'worktree-fake-wt';
export const FAKE_WORKTREE_ANSWER = 'I work in the worktree now.';
export const FAKE_WORKTREE_EXIT_ANSWER = 'I am back in the project folder.';

/**
 * `fake:worktree`: `EnterWorktree` like the CLI – a folder `worktrees\fake-wt` under the fake root
 * (with a README), the live result names `worktreePath`; the next turns report it as `init.cwd`.
 */
export async function enterWorktree(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const readme = await ctx.files.write(
    `${FAKE_FILES_DIR}\\worktrees\\${FAKE_WORKTREE_NAME}\\README.md`,
    '# Fake worktree\n',
  );
  const worktreePath = path.dirname(readme);
  const id = ctx.ids.toolUseId();
  const message = `Created worktree at ${worktreePath} on branch ${FAKE_WORKTREE_BRANCH}. The session is now working in the worktree.`;
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(c, 'EnterWorktree', { name: FAKE_WORKTREE_NAME }, { toolUseId: id }),
      toolResultMessage(c, id, message, {
        toolUseResult: { worktreePath, worktreeBranch: FAKE_WORKTREE_BRANCH, message },
      }),
    ),
  );
  ctx.state.cwd = worktreePath;
  await ctx.play(
    events(
      streamedText(c, FAKE_WORKTREE_ANSWER),
      turnClose(c, turn.prompt, { result: { result: FAKE_WORKTREE_ANSWER } }),
    ),
  );
}

/** `fake:worktree-exit`: `ExitWorktree` with `keep` – back in the start folder (`init.cwd` too). */
export async function exitWorktree(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const worktreePath = ctx.state.cwd ?? ctx.req.cwd;
  const id = ctx.ids.toolUseId();
  const message = `Exited worktree. Your work is preserved at ${worktreePath}. Session is now back in ${ctx.req.cwd}.`;
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(c, 'ExitWorktree', { action: 'keep' }, { toolUseId: id }),
      toolResultMessage(c, id, message, {
        toolUseResult: { action: 'keep', originalCwd: ctx.req.cwd, worktreePath, message },
      }),
    ),
  );
  ctx.state.cwd = null;
  await ctx.play(
    events(
      streamedText(c, FAKE_WORKTREE_EXIT_ANSWER),
      turnClose(c, turn.prompt, { result: { result: FAKE_WORKTREE_EXIT_ANSWER } }),
    ),
  );
}

// ---- fake:writes-lost ----

export const FAKE_WRITES_LOST_TEXT =
  'Fake: the disk is full – this session reports lost writes when it ends.';
const writesLostArmed = new WeakSet<FakeScriptContext>();

/** Answers and arms `system/session_writes_lost` for the graceful exit (once per session). */
export async function writesLost(
  ctx: FakeScriptContext,
  c: DslContext,
  turn: Turn,
  sessionId: string,
): Promise<void> {
  if (!writesLostArmed.has(ctx)) {
    writesLostArmed.add(ctx);
    ctx.onClose(() => [
      {
        type: 'system',
        subtype: 'session_writes_lost',
        error_code: 'ENOSPC',
        lost: ['transcript'],
        transcript_session_ids: [sessionId],
        uuid: ctx.ids.uuid(),
        session_id: sessionId,
      },
    ]);
  }
  await answerTurn(ctx, c, turn, FAKE_WRITES_LOST_TEXT);
}

// ---- fake:context-high (V4-05) ----

export const FAKE_CONTEXT_HIGH_TEXT =
  'Fake: the context is now about 75 % full and stays there until /clear or a compaction.';

/**
 * Raises the session's context fill to FAKE_CONTEXT_HIGH_TOKENS for good: getContextUsage after
 * each turn and the usage of every streamed message (the estimate during later turns, e.g. a
 * `fake:plan` decision) report it, so the "fresh context" recommendation (≥ 60 %) shows.
 */
export async function contextHigh(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  ctx.state.contextTokens = FAKE_CONTEXT_HIGH_TOKENS;
  await answerTurn(ctx, { ...c, contextTokens: FAKE_CONTEXT_HIGH_TOKENS }, turn, FAKE_CONTEXT_HIGH_TEXT);
}

// ---- attachments and pastes (ADR-146) ----

export interface ReceivedCounts {
  images: number;
  documents: number;
  files: number;
  pastes: number;
}

/** `- <path>` lines of the engine's `Attached files:` block (WP-51). */
export function attachedFileCount(text: string): number {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === 'Attached files:');
  if (start < 0) return 0;
  let count = 0;
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('- ')) break;
    count += 1;
  }
  return count;
}

export function receivedCounts(prompt: OutgoingPrompt, text: string): ReceivedCounts {
  return {
    images: promptImageCount(prompt),
    documents: prompt.content.filter((block) => block.type === 'document').length,
    files: attachedFileCount(text),
    pastes: prompt.inlinePastes?.length ?? 0,
  };
}

/** The fake CLI's answer to what came with the prompt (one line per kind); '' if nothing. */
export function receivedText(counts: ReceivedCounts): string {
  const lines: string[] = [];
  if (counts.images > 0) lines.push(receivedImagesText(counts.images));
  if (counts.documents > 0 || counts.files > 0) {
    lines.push(`Fake: received ${String(counts.documents)} document(s), ${String(counts.files)} file(s)`);
  }
  if (counts.pastes > 0) lines.push(`Fake: received ${String(counts.pastes)} paste(s)`);
  return lines.join('\n');
}
