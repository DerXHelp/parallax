/**
 * Interactive dev scenario (WP-13 §3.3; default of `createFakeBackend`, `pnpm dev`, E2E): answers
 * every prompt by keyword (first word, case-insensitive) – `fake:bash`, `fake:permission-later`
 * (the same Bash approval after about 3 s of streamed text: a decision that appears while the user
 * types – ADR-040 in E2E), `fake:edit`,
 * `fake:question`, `fake:plan`, `fake:subagent`, `fake:parallel`, `fake:slow`, `fake:compact`,
 * `fake:ratelimit` (rejected, resets in 60 s – "continue at" in E2E), `fake:image` (Read of a PNG
 * with an image result), `fake:error`, `fake:crash`, `fake:held`, `/rename X`, `/clear`; Phase 3
 * (WP-52): `fake:background`, `fake:todo`, `fake:files`, WP-129 `fake:send-file` (SendUserFile with an
 * HTML page under the fake root), WP-130 `fake:push` (PushNotification and a proactive SendUserFile),
 * `fake:worktree`/`fake:worktree-exit` (EnterWorktree into a folder under the fake root and back),
 * WP-131 `fake:findings` (ReportFindings with two findings),
 * `fake:writes-lost`, `fake:context-high`
 * (context stays at 75 % until /clear or a compaction, V4-05; phase3.ts) and the plan file of
 * `fake:plan` (plan.ts); WP-63 (feedback.ts): `fake:steps` (long run of Bash steps with one
 * failure and a sentence in between), `fake:images` (burst of Read results with a PNG each),
 * `fake:limit-warning` (`allowed_warning`, the limit bar only); WP-64 (remote.ts, only with the fake
 * bridge connected): `fake:remote-prompt [text]` (a prompt from the Claude app follows),
 * `fake:remote-permission` (approval answered in the app), `fake:remote-fail`, `fake:remote-flaky`;
 * WP-65 (overview.ts): `fake:long-bash` (a foreground Bash until it is moved to the background) and
 * `fake:summary` (live sentence and turn summary of the CLI while the fake bridge is connected); WP-67
 * (sessionInfo.ts): `fake:info-unavailable [section …]`, `fake:info-fail`, `fake:info-long`,
 * `fake:info-reset` (levers of the session info of this session); WP-69 (wp69.ts): `fake:hooks` (hook
 * runs: four successful, one blocking PreToolUse with exit 2), and `fake:subagent`/`fake:background`
 * fill the agent's own transcript while it runs; WP-70: `fake:auth-failed` (like `fake:error`, the
 * assistant error `authentication_failed`) and `fake:output-style` (names the project's style); WP-71 (workers.ts):
 * `fake:workers` (two background agents and a background shell at once); WP-73 (claudeSettings.ts):
 * `fake:claude-model <model|none>` and `fake:model-picker [replace|off]` (Claude's own settings); WP-95 (cliNotices.ts):
 * `fake:cli-notices` (permission check, repository change, model fallback, missing files, held peer
 * message); WP-159 (textQuestions.ts): `fake:rueckfragen` ("questions in text" in interim text,
 * paragraph, list and the section „Offen für dich“, plus a repeat, a quoted question and code); WP-165
 * (hostTools.ts): `fake:start-session <folder> [| message]` (starts a real session of the engine). A prompt with images, PDFs, attached files or inline pastes
 * gets "Fake: received …" (ADR-103, ADR-146); the first prompt of a start without resume that is
 * the engine's fresh-context prompt gets "Fake: implementing plan (N lines)"; anything else gets a
 * thought plus a streamed "Echo: …". Decisions really wait for the engine; interrupt() and
 * prompts with priority 'now' abort the running turn (F.9/F.10, simplified).
 */
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { system as systemFrame, msg } from '../../sessions/normalizer/synthetic/build';
import type { OutgoingPrompt } from '../types';
import { cliNotices } from './cliNotices';
import { elicitKeyword, isFakeElicitKeyword } from './elicit';
import { TurnInterrupted, promptText } from './common';
import {
  assistantErrorTurn,
  assistantMessage,
  clearCommand,
  events,
  frame,
  interruptEpilogue,
  renameCommand,
  startupFailure,
  streamedText,
  subagentEnd,
  subagentLaunch,
  textBlock,
  thinkingContent,
  toEvents,
  toolResultMessage,
  toolUseBlock,
  toolUseContent,
  turnClose,
  turnOpen,
  type DslContext,
} from './dsl';
import { images, limitWarning, steps } from './feedback';
import { FAKE_START_SESSION_KEYWORD, startSession } from './hostTools';
import { FAKE_SHOT_HEIGHT, FAKE_SHOT_NAME, FAKE_SHOT_PNG_BASE64, FAKE_SHOT_WIDTH } from './image';
import {
  background,
  contextHigh,
  enterWorktree,
  exitWorktree,
  files,
  findings,
  push,
  receivedCounts,
  receivedText,
  sendFile,
  todo,
  writesLost,
} from './phase3';
import { FAKE_TEXT_QUESTIONS_KEYWORD, textQuestions } from './textQuestions';
import { longBash, summaryTurn } from './overview';
import { workers } from './workers';
import { implementPlan, isImplementPlanPrompt, plan } from './plan';
import { remoteFail, remoteFlaky, remotePermission, remotePrompt } from './remote';
import { infoKeyword, isFakeInfoKeyword } from './sessionInfo';
import { claudeSettingsKeyword, isFakeClaudeSettingsKeyword } from './claudeSettings';
import { CANCEL_DENY, abortedByDecision, answerTurn, ask, contextFor, firstWords, type Turn } from './turn';
import type { FakeScenario, FakeScriptContext } from './types';
import {
  FAKE_SUBAGENT_STEPS,
  FAKE_SUBAGENT_STEP_MS,
  hooks,
  recordSubagent,
  subagentPromptMessage,
  subagentStepMessages,
} from './wp69';

/** `fake:ratelimit`: the rejected window resets this long after the turn (E2E "continue at"). */
export const FAKE_RATE_LIMIT_RESET_S = 60;

async function echo(ctx: FakeScriptContext, c: DslContext, turn: Turn, text: string): Promise<void> {
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      assistantMessage(
        c,
        [thinkingContent(`The user wrote: ${firstWords(text, 8)}`), textBlock(`Echo: ${text}`)],
        { chunks: 10 },
      ),
      turnClose(c, turn.prompt, { result: { result: `Echo: ${text}` } }),
    ),
  );
}

/** Text streamed before the approval of `fake:permission-later` (15 chunks over `leadMs`). */
const LEAD_TEXT = 'Let me look at the folder first, then create the directory.';

async function bash(
  ctx: FakeScriptContext,
  c: DslContext,
  turn: Turn,
  options: { leadMs?: number } = {},
): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const input = { command: 'mkdir -p fake-dir && ls -1', description: 'Create fake-dir and list the folder' };
  const suggestions: PermissionUpdate[] = [
    {
      type: 'addRules',
      rules: [{ toolName: 'Bash', ruleContent: input.command }],
      behavior: 'allow',
      destination: 'localSettings',
    },
    { type: 'addDirectories', directories: [ctx.req.cwd], destination: 'session' },
    { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
  ];
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      ...(options.leadMs === undefined
        ? []
        : [
            assistantMessage(c, [textBlock(LEAD_TEXT)], {
              chunks: 15,
              stepMs: Math.round(options.leadMs / 15),
            }),
          ]),
      toolUseBlock(c, 'Bash', input, { toolUseId, thinking: 'I will run the command.' }),
    ),
  );
  const result = await ask(ctx, c, turn, 'Bash', input, toolUseId, {
    suggestions,
    description: input.description,
    decisionReason: 'This command requires approval',
    decisionReasonType: 'other',
  });
  if (CANCEL_DENY(result)) return abortedByDecision(ctx, c, turn);
  if (result.behavior === 'deny') {
    await ctx.play(
      events(
        toolResultMessage(c, toolUseId, result.message, {
          isError: true,
          toolUseResult: `Error: ${result.message}`,
        }),
        streamedText(c, 'Okay, I did not run the command.'),
        turnClose(c, turn.prompt, { result: { result: 'Okay, I did not run the command.' } }),
      ),
    );
    return;
  }
  turn.toolUseId = null;
  await ctx.play(
    events(
      toolResultMessage(c, toolUseId, 'fake-dir\nnotes.txt', {
        toolUseResult: {
          stdout: 'fake-dir\nnotes.txt',
          stderr: '',
          interrupted: false,
          isImage: false,
          noOutputExpected: false,
        },
      }),
      streamedText(c, 'Done: the folder fake-dir exists now.'),
      turnClose(c, turn.prompt, { result: { result: 'Done: the folder fake-dir exists now.' } }),
    ),
  );
}

async function edit(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const filePath = `${ctx.req.cwd}\\fake-notes.txt`;
  const input = { file_path: filePath, content: 'alpha\n' };
  await ctx.play(events(turnOpen(c, turn.prompt), toolUseBlock(c, 'Write', input, { toolUseId })));
  const result = await ask(ctx, c, turn, 'Write', input, toolUseId, {
    suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }],
    description: 'fake-notes.txt',
  });
  if (CANCEL_DENY(result)) return abortedByDecision(ctx, c, turn);
  const ok = result.behavior === 'allow';
  const answer = ok ? 'The file fake-notes.txt was written.' : 'Okay, I left the file alone.';
  turn.toolUseId = null;
  await ctx.play(
    events(
      ok
        ? toolResultMessage(c, toolUseId, `File created successfully at: ${filePath}`, {
            toolUseResult: {
              type: 'create',
              filePath,
              content: input.content,
              structuredPatch: [],
              originalFile: null,
            },
          })
        : toolResultMessage(c, toolUseId, result.message, { isError: true }),
      streamedText(c, answer),
      turnClose(c, turn.prompt, { result: { result: answer } }),
    ),
  );
}

const QUESTION = 'Which color should the button be?';

async function question(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const input = {
    questions: [
      {
        question: QUESTION,
        header: 'Color',
        options: [
          {
            label: 'Red',
            description: 'A bold, high-contrast red button.',
            preview: '```\n[  Submit  ]  <- red\n```',
          },
          {
            label: 'Blue',
            description: 'A calm, neutral blue button.',
            preview: '```\n[  Submit  ]  <- blue\n```',
          },
        ],
        multiSelect: false,
      },
    ],
  };
  await ctx.play(events(turnOpen(c, turn.prompt), toolUseBlock(c, 'AskUserQuestion', input, { toolUseId })));
  const result = await ask(ctx, c, turn, 'AskUserQuestion', input, toolUseId, {
    requiresUserInteraction: true,
  });
  if (CANCEL_DENY(result)) return abortedByDecision(ctx, c, turn);
  turn.toolUseId = null;
  if (result.behavior === 'deny') {
    await ctx.play(
      events(
        toolResultMessage(c, toolUseId, result.message, { isError: true }),
        streamedText(c, 'Okay, no answer then.'),
        turnClose(c, turn.prompt, { result: { result: 'Okay, no answer then.' } }),
      ),
    );
    return;
  }
  const answers = z.record(z.string(), z.string()).safeParse(result.updatedInput?.answers);
  const chosen = (answers.success ? answers.data[QUESTION] : undefined) ?? '?';
  const answer = `You chose: ${chosen}`;
  await ctx.play(
    events(
      toolResultMessage(c, toolUseId, `The user answered: "${QUESTION}"="${chosen}".`, {
        toolUseResult: result.updatedInput,
      }),
      streamedText(c, answer),
      turnClose(c, turn.prompt, { result: { result: answer } }),
    ),
  );
}

async function subagent(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const taskId = `task_${toolUseId}`;
  const spec = {
    toolUseId,
    taskId,
    description: 'Fake ping',
    prompt: 'Reply with exactly the word PONG.',
    reply: 'PONG',
  };
  await ctx.play(events(turnOpen(c, turn.prompt), subagentLaunch(c, spec)));
  // WP-69: the agent's own transcript (agent-<id>.jsonl) grows while it runs – prompt, then one
  // step per FAKE_SUBAGENT_STEP_MS (transcript only; the stream keeps its old shape).
  recordSubagent(ctx, c.sessionId, taskId, [subagentPromptMessage(c, toolUseId, spec.prompt)]);
  await ctx.play(
    events(
      streamedText(c, 'The subagent is still running; I will report once it is done.'),
      // F.11: the first result comes while the agent still runs – no idle yet.
      turnClose(c, turn.prompt, { result: { result: 'The subagent is still running.' }, idle: false }),
    ),
  );
  for (const step of FAKE_SUBAGENT_STEPS) {
    await ctx.pause(FAKE_SUBAGENT_STEP_MS);
    recordSubagent(ctx, c.sessionId, taskId, subagentStepMessages(c, toolUseId, step));
  }
  await ctx.pause(FAKE_SUBAGENT_STEP_MS);
  await ctx.play(
    events(
      assistantMessage(c, [thinkingContent('Simple task.'), textBlock('PONG')], {
        parentToolUseId: toolUseId,
      }),
      subagentEnd(c, { toolUseId, taskId, summary: 'PONG' }),
      turnOpen(c, null),
      streamedText(c, 'SUBAGENT SAID PONG'),
      turnClose(c, null, { result: { result: 'SUBAGENT SAID PONG' } }),
    ),
  );
}

async function parallel(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const agents = [1, 2].map((n) => {
    const toolUseId = ctx.ids.toolUseId();
    return {
      n,
      toolUseId,
      taskId: `task_${toolUseId}`,
      bashId: ctx.ids.toolUseId(),
      description: `Fake worker ${String(n)}`,
      prompt: `Run fake step ${String(n)}`,
      reply: `worker ${String(n)} done`,
    };
  });
  await ctx.play(turnOpen(c, turn.prompt));
  for (const agent of agents) await ctx.play(subagentLaunch(c, agent));
  await ctx.play(
    events(
      streamedText(c, 'Two workers run in the background.'),
      turnClose(c, turn.prompt, { result: { result: 'Two workers run in the background.' }, idle: false }),
    ),
  );
  // Both subagents ask at the same time (A.6): several open decisions.
  const results = await Promise.all(
    agents.map(async (agent) => {
      const input = {
        command: `echo fake-step-${String(agent.n)}`,
        description: `Fake step ${String(agent.n)}`,
      };
      await ctx.play(
        assistantMessage(c, [toolUseContent('Bash', input, agent.bashId)], {
          parentToolUseId: agent.toolUseId,
          streamed: false,
        }),
      );
      const result = await ctx.canUseTool('Bash', input, {
        displayName: 'Bash',
        toolUseID: agent.bashId,
        requestId: ctx.ids.uuid(),
        agentID: agent.taskId,
        description: input.description,
      });
      return { agent, result };
    }),
  );
  for (const { agent, result } of results) {
    const ok = result.behavior === 'allow';
    await ctx.play(
      events(
        toolResultMessage(c, agent.bashId, ok ? `fake-step-${String(agent.n)}` : 'Denied by the user.', {
          isError: !ok,
          parentToolUseId: agent.toolUseId,
        }),
        assistantMessage(c, [textBlock(agent.reply)], { parentToolUseId: agent.toolUseId }),
      ),
    );
  }
  await ctx.play(
    subagentEnd(c, {
      toolUseId: agents[0]?.toolUseId ?? '',
      taskId: agents[0]?.taskId ?? '',
      summary: 'done',
      remaining: agents.slice(1),
    }),
  );
  await ctx.play(
    subagentEnd(c, {
      toolUseId: agents[1]?.toolUseId ?? '',
      taskId: agents[1]?.taskId ?? '',
      summary: 'done',
    }),
  );
  await ctx.play(
    events(
      turnOpen(c, null),
      streamedText(c, 'Both workers are done.'),
      turnClose(c, null, { result: { result: 'Both workers are done.' } }),
    ),
  );
}

async function slow(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const text = Array.from({ length: 100 }, (_, i) => `Line ${String(i + 1)} of a slow answer.`).join('\n');
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      assistantMessage(c, [textBlock(text)], { chunks: 100, stepMs: 200 }),
      turnClose(c, turn.prompt, { result: { result: 'Line 100 of a slow answer.' } }),
    ),
  );
}

async function compact(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toEvents(
        [
          frame(c, systemFrame(0, 'status', { status: 'compacting' })),
          frame(
            c,
            systemFrame(0, 'compact_boundary', {
              compact_metadata: { trigger: 'manual', pre_tokens: 160_000, post_tokens: 30_000 },
            }),
          ),
          frame(c, systemFrame(0, 'status', { status: null })),
        ],
        300,
      ),
      streamedText(c, 'Compacted.'),
      turnClose(c, turn.prompt, { result: { result: 'Compacted.' } }),
    ),
  );
}

async function ratelimit(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const resetsAt = Math.floor(ctx.now().getTime() / 1000) + FAKE_RATE_LIMIT_RESET_S;
  const rateLimit = (info: Record<string, unknown>) =>
    frame(c, msg({ type: 'rate_limit_event', rate_limit_info: info }));
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toEvents([
        rateLimit({
          status: 'allowed_warning',
          resetsAt,
          rateLimitType: 'five_hour',
          utilization: 0.85,
          unifiedWindows: { five_hour: { utilization: 0.85, resetsAt } },
        }),
      ]),
      streamedText(c, 'Almost at the limit.'),
      toEvents([rateLimit({ status: 'rejected', resetsAt, rateLimitType: 'five_hour', utilization: 1 })]),
      turnClose(c, turn.prompt, { result: { is_error: true, result: 'Rate limit reached.' } }),
    ),
  );
}

/** `fake:image`: Read of a PNG; the tool result is an image block (stored as a blob, ADR-103). */
async function image(ctx: FakeScriptContext, c: DslContext, turn: Turn): Promise<void> {
  const toolUseId = ctx.ids.toolUseId();
  const filePath = `${ctx.req.cwd}\\${FAKE_SHOT_NAME}`;
  const answer = 'The screenshot shows a window with an orange block.';
  await ctx.play(
    events(
      turnOpen(c, turn.prompt),
      toolUseBlock(
        c,
        'Read',
        { file_path: filePath },
        { toolUseId, thinking: 'I will look at the screenshot.' },
      ),
      toolResultMessage(
        c,
        toolUseId,
        [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: FAKE_SHOT_PNG_BASE64 } }],
        {
          // Like the CLI's Read of an image: the bytes are in the content block, not here again.
          toolUseResult: {
            type: 'image',
            file: {
              type: 'image/png',
              originalSize: Buffer.from(FAKE_SHOT_PNG_BASE64, 'base64').byteLength,
              dimensions: { originalWidth: FAKE_SHOT_WIDTH, originalHeight: FAKE_SHOT_HEIGHT },
            },
          },
        },
      ),
      streamedText(c, answer),
      turnClose(c, turn.prompt, { result: { result: answer } }),
    ),
  );
}

async function handle(
  ctx: FakeScriptContext,
  prompt: OutgoingPrompt,
  sessionId: string,
  turn: Turn,
): Promise<string> {
  const c = contextFor(ctx, sessionId);
  const text = promptText(prompt).trim();
  // Images (ADR-103), PDFs, attached files and inline pastes (ADR-146): the fake CLI counts them.
  const received = receivedText(receivedCounts(prompt, text));
  if (received !== '') {
    await answerTurn(ctx, c, turn, received);
    return sessionId;
  }
  if (isImplementPlanPrompt(ctx, text)) {
    await implementPlan(ctx, c, turn, text);
    return sessionId;
  }
  const keyword = (text.split(/\s+/)[0] ?? '').toLowerCase();
  if (isFakeInfoKeyword(keyword)) {
    await infoKeyword(ctx, c, turn, keyword, text);
    return sessionId;
  }
  if (isFakeClaudeSettingsKeyword(keyword)) {
    await claudeSettingsKeyword(ctx, c, turn, keyword, text);
    return sessionId;
  }
  if (isFakeElicitKeyword(keyword)) {
    await elicitKeyword(ctx, c, turn, keyword);
    return sessionId;
  }
  switch (keyword) {
    case 'fake:background':
      await background(ctx, c, turn, sessionId);
      break;
    case FAKE_START_SESSION_KEYWORD:
      await startSession(ctx, c, turn, text);
      break;
    case 'fake:todo':
      await todo(ctx, c, turn);
      break;
    case FAKE_TEXT_QUESTIONS_KEYWORD:
      await textQuestions(ctx, c, turn);
      break;
    case 'fake:files':
      await files(ctx, c, turn);
      break;
    case 'fake:send-file':
      await sendFile(ctx, c, turn);
      break;
    case 'fake:push':
      await push(ctx, c, turn);
      break;
    case 'fake:findings':
      await findings(ctx, c, turn);
      break;
    case 'fake:worktree':
      await enterWorktree(ctx, c, turn);
      break;
    case 'fake:worktree-exit':
      await exitWorktree(ctx, c, turn);
      break;
    case 'fake:writes-lost':
      await writesLost(ctx, c, turn, sessionId);
      break;
    case 'fake:context-high':
      await contextHigh(ctx, c, turn);
      break;
    case 'fake:image':
      await image(ctx, c, turn);
      break;
    case 'fake:steps':
      await steps(ctx, c, turn);
      break;
    case 'fake:images':
      await images(ctx, c, turn);
      break;
    case 'fake:limit-warning':
      await limitWarning(ctx, c, turn);
      break;
    case 'fake:remote-prompt':
      await remotePrompt(ctx, c, turn, text);
      break;
    case 'fake:remote-permission':
      await remotePermission(ctx, c, turn);
      break;
    case 'fake:remote-fail':
      await remoteFail(ctx, c, turn);
      break;
    case 'fake:remote-flaky':
      await remoteFlaky(ctx, c, turn);
      break;
    case 'fake:long-bash':
      await longBash(ctx, c, turn, sessionId);
      break;
    case 'fake:summary':
      await summaryTurn(ctx, c, turn);
      break;
    case 'fake:workers':
      await workers(ctx, c, turn, sessionId);
      break;
    case 'fake:hooks':
      await hooks(ctx, c, turn);
      break;
    case 'fake:cli-notices':
      await cliNotices(ctx, c, turn);
      break;
    case 'fake:bash':
    case 'fake:permission':
      await bash(ctx, c, turn);
      break;
    case 'fake:permission-later':
      await bash(ctx, c, turn, { leadMs: 3_000 });
      break;
    case 'fake:edit':
      await edit(ctx, c, turn);
      break;
    case 'fake:question':
      await question(ctx, c, turn);
      break;
    case 'fake:plan':
    case 'fake:plan-checkpoints':
      await plan(ctx, c, turn, keyword);
      break;
    case 'fake:subagent':
      await subagent(ctx, c, turn);
      break;
    case 'fake:parallel':
      await parallel(ctx, c, turn);
      break;
    case 'fake:slow':
      await slow(ctx, c, turn);
      break;
    case 'fake:compact':
    case '/compact':
      // A compaction empties the context (V4-05: also after fake:context-high).
      ctx.state.contextTokens = null;
      await compact(ctx, { ...c, contextTokens: null }, turn);
      break;
    case 'fake:ratelimit':
      await ratelimit(ctx, c, turn);
      break;
    // WP-70: `fake:auth-failed` = `fake:error` (assistant error authentication_failed → „Anmelden“).
    case 'fake:auth-failed':
    case 'fake:error':
      await ctx.play(assistantErrorTurn(c, { prompt: turn.prompt, error: 'authentication_failed' }));
      break;
    // WP-70: the answer names the project's output style of this turn (init.output_style).
    case 'fake:output-style':
      await answerTurn(ctx, c, turn, `Fake: output style ${ctx.state.outputStyle}`);
      break;
    case 'fake:crash':
      await ctx.play(
        events(turnOpen(c, turn.prompt), toolUseBlock(c, 'Bash', { command: 'echo crash' }).slice(0, 4)),
      );
      return ctx.crash(1);
    case 'fake:held':
      await ctx.play(startupFailure(c, { reason: 'session_held_by_background', prompt: turn.prompt }));
      return ctx.crash(1);
    case '/rename': {
      const title = text.slice('/rename'.length).trim() || 'Fake session';
      await ctx.play(renameCommand(c, { prompt: turn.prompt, title }));
      ctx.history.rename(sessionId, title);
      break;
    }
    case '/clear': {
      const next = ctx.ids.uuid();
      const info = ctx.history.info(sessionId);
      const title =
        typeof info === 'object' &&
        info !== null &&
        'customTitle' in info &&
        typeof info.customTitle === 'string'
          ? info.customTitle
          : null;
      await ctx.play(clearCommand(c, { prompt: turn.prompt, newSessionId: next, title }));
      // The new conversation starts with an empty context (V4-05: also after fake:context-high).
      ctx.state.contextTokens = null;
      // F.7: the custom title is taken over by the new session.
      if (title !== null) ctx.history.rename(next, title);
      return next;
    }
    default:
      await echo(ctx, c, turn, text);
  }
  return sessionId;
}

async function runInteractive(ctx: FakeScriptContext): Promise<void> {
  let sessionId = ctx.sessionId;
  let titled = false;
  for (;;) {
    const prompt = await ctx.nextInput();
    const turn: Turn = { prompt: prompt.uuid, toolUseId: null };
    const text = promptText(prompt).trim();
    try {
      sessionId = await handle(ctx, prompt, sessionId, turn);
    } catch (error) {
      if (!(error instanceof TurnInterrupted)) throw error;
      const c = contextFor(ctx, sessionId);
      await ctx.play(
        interruptEpilogue(c, { prompt: turn.prompt, toolUseId: turn.toolUseId, reason: error.reason }),
      );
    }
    ctx.state.turns += 1;
    if (!titled && text !== '' && !text.startsWith('/')) {
      // The CLI's AI title (§3.5.8): visible through getSessionInfo().summary.
      ctx.history.setAiTitle(sessionId, `Fake: ${firstWords(text)}`);
      titled = true;
    }
  }
}

export function interactiveScenario(): FakeScenario {
  return { kind: 'script', name: 'interactive', run: runInteractive };
}
