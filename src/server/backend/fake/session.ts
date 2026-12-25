/**
 * One FakeBackend session (WP-13 §3.3): the `AgentSession` the engine sees plus the
 * `FakeSessionHandle` tests inspect. Holds the gates (input, canUseTool, control interrupt,
 * close), the UUID mapping and the answers of control/read calls; the scenario (events player or
 * script) drives it. `exit` is always the last event; afterwards the event queue ends.
 * Phase 3 (WP-52): background tasks of the script mode (`stopTask` like the CLI, idle held back
 * while one runs), messages on a graceful close and the session's real files.
 * WP-64: Remote Control (setRemoteControl → bridge_state ready → connected, fake claude.ai link,
 * same bridge on reattach; levers in remote.ts and FakeRemoteControlOptions).
 */
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { PermissionMode } from '@shared/common';
import { makeError, type ErrorPayload } from '@shared/errors';
import type { McpAction, ReloadTarget, SessionInfoSection, SessionInfoSectionName } from '@shared/model';
import { nextMacrotask, realSetImmediate, toError } from '../../lib/async';
import { logger } from '../../lib/logger';
import type { FixtureEvent } from '../fixture';
import { AsyncQueue } from '../lib/asyncQueue';
import { appliedPermissionModeOf } from '../lib/permissionMode';
import { toPermissionRequest } from '../permissionRequest';
import type {
  AgentSession,
  BackendEvent,
  ClaudeSettings,
  ElicitationAnswer,
  ElicitationRequestInfo,
  HostTools,
  OutgoingPrompt,
  OutputStyles,
  PermissionRequest,
  RemoteControlInfo,
  RemoteControlRequest,
  RemoteControlResult,
  SideQuestionOptions,
  SideQuestionResult,
  StartSessionRequest,
  TitleResult,
  UsageLimits,
} from '../types';
import { usageLimitsOf } from '../overview';
import { sessionInfoOf } from '../sessionInfo';
import {
  HANDLER_ERROR_RESULT,
  SessionStopped,
  TaskStopped,
  TurnInterrupted,
  promptContent,
  promptText,
  type RecordedAnswer,
} from './common';
import { fakeModelList, type FakeClaudeSettings } from './claudeSettings';
import { FAKE_COMMANDS, fakeContextUsage, resolveFakeModel } from './defaults';
import { dslContext, textTurn } from './dsl';
import { FakeFiles } from './files';
import { FAKE_OUTPUT_STYLES, type FakeOutputStyles } from './outputStyle';
import type { FakeHistoryStore } from './history';
import { fakeTitle, type FakeUsage } from './overview';
import {
  FAKE_SIDE_ANSWER_MS,
  FAKE_SIDE_RETRY_MS,
  FAKE_SIDE_SLOW_MS,
  FAKE_TAKEN_KEYWORD,
  controlProgressMessage,
  fakeSideAnswer,
  fakeSideMode,
} from './sideQuestion';
import { EventPlayer } from './player';
import { FakeSessionInfo } from './sessionInfo';
import {
  FAKE_REMOTE_CONNECT_MS,
  bridgeStateMessage,
  fakeBridgeInfo,
  fakeEnableFailure,
  newFakeBridgeId,
  remotePromptTurn,
} from './remote';
import { contextFor } from './turn';
import type {
  FakeBackgroundTask,
  FakeDiagnostic,
  FakeDiagnosticKind,
  FakeIds,
  FakeOverviewOptions,
  FakeRemoteControlOptions,
  FakeRemotePromptOptions,
  FakeScenario,
  FakeSideQuestionOptions,
  FakeSessionInfoOptions,
  FakeScriptContext,
  FakeScriptState,
  FakeSessionHandle,
  FakeSessionState,
  FakeTaskControl,
} from './types';

const log = logger.child({ module: 'fakeBackend' });

const CANCELLED_RESULT: PermissionResult = { behavior: 'deny', message: 'Cancelled.' };

interface OpenDecision {
  toolUseId: string;
  controller: AbortController;
  release(result: PermissionResult | null): void;
}

/** WP-112: an open onElicitation request. */
interface OpenElicitation {
  requestId: string;
  controller: AbortController;
  release(answer: ElicitationAnswer | null): void;
}

/** What the fake CLI answers without an onElicitation handler (the SDK declines, too). */
const NO_ELICITATION_HANDLER: ElicitationAnswer = { action: 'decline', content: null };
/** A throwing elicitation handler: cancel, like the SdkBackend. */
const ELICITATION_HANDLER_ERROR: ElicitationAnswer = { action: 'cancel', content: null };

export interface FakeSessionDeps {
  n: number;
  req: StartSessionRequest;
  scenario: FakeScenario;
  pid: number;
  speed: number;
  maxDelayMs: number;
  sleep(ms: number): Promise<void>;
  now(): Date;
  history: FakeHistoryStore;
  ids: FakeIds;
  /** Phase 3: root of the real files (FakeBackendOptions.filesRoot). */
  filesRoot: string;
  /** WP-64: FakeBackendOptions.remoteControl. */
  remoteControl: FakeRemoteControlOptions;
  /** WP-65: FakeBackendOptions.overview. */
  overview: FakeOverviewOptions;
  /** WP-65: the fake account's plan usage (one per backend). */
  usage: FakeUsage;
  /** WP-66: FakeBackendOptions.sideQuestions. */
  sideQuestions: FakeSideQuestionOptions;
  /** WP-67: FakeBackendOptions.sessionInfo. */
  sessionInfo: FakeSessionInfoOptions;
  /** WP-70: output style per project (one per backend). */
  outputStyles: FakeOutputStyles;
  /** WP-70: FakeBackendOptions.outputStyleError. */
  outputStyleError: boolean;
  /** WP-73: Claude's own `model` / `modelPicker` (one per backend). */
  claudeSettings: FakeClaudeSettings;
  onStateChange(): void;
}

/** WP-73: the model a fake session starts on – `--model`, else Claude's settings `model`. */
function startModel(deps: FakeSessionDeps): string | null {
  return deps.req.model ?? deps.claudeSettings.model;
}

const sessionIdSchema = z.looseObject({ session_id: z.string().min(1) });
const resultSchema = z.looseObject({ type: z.literal('result') });
const idleStateSchema = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('session_state_changed'),
  state: z.literal('idle'),
});

interface RunningTask {
  task: FakeBackgroundTask;
  stop: AbortController;
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  const parsed = z.looseObject({ message: z.string() }).safeParse(error);
  return parsed.success ? parsed.data.message : JSON.stringify(error);
}

export class FakeSession implements AgentSession, FakeSessionHandle {
  readonly entryId: string;
  readonly pid: number;
  readonly scenario: string;
  readonly events = new AsyncQueue<BackendEvent>();
  readonly sent: OutgoingPrompt[] = [];
  readonly controls: { method: string; args: unknown[] }[] = [];
  readonly calls: { fn: string; args: unknown[] }[] = [];
  readonly diagnostics: FakeDiagnostic[] = [];
  /** Fixture UUID → UUID actually sent (input gates). */
  readonly uuidMap = new Map<string, string>();
  /** Last result per toolUseId (null = aborted). */
  readonly lastResults = new Map<string, PermissionResult | null>();
  readonly openDecisions = new Map<string, OpenDecision>();
  /** WP-112: last answer per elicitation requestId (null = aborted). */
  readonly lastElicitations = new Map<string, ElicitationAnswer | null>();
  readonly openElicitations = new Map<string, OpenElicitation>();
  /** Played `call` answers (last one per fn) and the first one of the scenario file. */
  readonly callAnswers = new Map<string, RecordedAnswer>();
  readonly firstCallAnswers = new Map<string, RecordedAnswer>();
  private readonly controlAnswers = new Map<string, RecordedAnswer[]>();
  private readonly players: EventPlayer[] = [];
  private readonly inputs: OutgoingPrompt[] = [];
  private inputWaiter: ((prompt: OutgoingPrompt) => void) | null = null;
  private closeWaiter: (() => void) | null = null;
  private readonly stopController = new AbortController();
  private readonly exitDone = Promise.withResolvers<undefined>();
  private readonly pendingHistoryPrompts: OutgoingPrompt[] = [];
  private currentState: FakeSessionState = 'running';
  private currentSessionId: string | null;
  private exited = false;
  private closeRequested = false;
  private spawnedSent = false;
  private resultCount = 0;
  private script: ScriptContext | null = null;
  /** Events mode: registered from the start, so interrupt() before the first event finds its gate. */
  private readonly mainPlayer: EventPlayer | null = null;
  /** Phase 3: running background tasks of the script mode (stopTask targets). */
  private readonly runningTasks = new Map<string, RunningTask>();
  /** Phase 3: ended tasks → status (stopTask answers "not running" like the CLI). */
  private readonly endedTasks = new Map<string, string>();
  /** Phase 3: `session_state_changed: idle` held back while a background task runs. */
  private heldIdle: unknown = null;
  /** Phase 3: messages of a graceful close (fake:writes-lost). */
  private readonly closeMessages: (() => readonly unknown[])[] = [];
  /** Phase 3: background tasks executing right now (not sleeping, not waiting for a turn). */
  private busyTasks = 0;
  /** WP-64: the fake bridge (set by setRemoteControl(true), cleared by disable or a terminal failure). */
  private bridge: RemoteControlInfo | null = null;
  private hostToolsOn: boolean;
  /** WP-65: foreground tool uses of the running turn that backgroundTasks() can move. */
  private readonly foreground = new Map<string, () => void>();
  /** WP-66: request ids of the fake side questions (control_request_progress). */
  private sideRequests = 0;
  /** WP-67: session info, MCP servers and reload state of this session (levers: fake:info-*). */
  readonly info: FakeSessionInfo;
  /**
   * WP-73: the model as set (`--model`, then `setModel`; null = none set, the settings model counts)
   * – the CLI lists a tail row for it in supportedModels().
   */
  private modelValue: string | null;

  constructor(private readonly deps: FakeSessionDeps) {
    this.entryId = deps.req.entryId;
    this.pid = deps.pid;
    this.scenario = deps.scenario.name;
    this.info = new FakeSessionInfo(deps.sessionInfo);
    this.modelValue = deps.req.model;
    this.hostToolsOn = deps.req.hostToolsAtStart === true;
    this.currentSessionId =
      deps.scenario.kind === 'script' ? (deps.req.resumeSessionId ?? deps.ids.uuid()) : null;
    const scenario = deps.scenario;
    if (scenario.kind === 'events') {
      this.mainPlayer = new EventPlayer(this, scenario.events, {
        ...(scenario.options?.crashAfterSeq === undefined
          ? {}
          : { crashAfterSeq: scenario.options.crashAfterSeq }),
        seedAnswers: true,
      });
      this.players.push(this.mainPlayer);
    } else {
      // Created now, so control calls right after start() (setModel …) already change its state.
      this.script = new ScriptContext(this, deps, this.currentSessionId ?? deps.ids.uuid());
    }
  }

  /** A background task that executes counts as running (settle() waits for it, speed 0). */
  get state(): FakeSessionState {
    return this.busyTasks > 0 && !this.exited ? 'running' : this.currentState;
  }

  get sessionId(): string | null {
    return this.currentSessionId;
  }

  now(): Date {
    return this.deps.now();
  }

  /** Starts the scenario in the next macrotask (start() is synchronous). */
  begin(): void {
    realSetImmediate(() => {
      void this.run();
    });
  }

  // ---- AgentSession ----

  send(prompt: OutgoingPrompt): void {
    if (this.exited || this.closeRequested) throw new Error('session closed');
    this.sent.push(prompt);
    if (this.currentState === 'waiting-close') {
      this.diagnostic(
        'unexpected-input',
        null,
        `prompt ${prompt.uuid} sent while the scenario waits for close()`,
      );
    }
    this.script?.onSend(prompt);
    const waiter = this.inputWaiter;
    if (waiter !== null) {
      this.inputWaiter = null;
      waiter(prompt);
    } else if (prompt.priority === 'now') {
      // 'now' overtakes prompts that wait with 'next' (F.9).
      const firstNext = this.inputs.findIndex((p) => p.priority === 'next');
      this.inputs.splice(firstNext < 0 ? this.inputs.length : firstNext, 0, prompt);
    } else {
      this.inputs.push(prompt);
    }
  }

  async interrupt(): Promise<{ stillQueued: string[] }> {
    this.controls.push({ method: 'interrupt', args: [] });
    if (this.exited) throw new Error('session closed');
    for (const player of [...this.players].reverse()) {
      const answer = player.interrupt();
      if (answer !== null) return answer;
    }
    if (this.script !== null) return this.script.interrupt();
    this.diagnostic('unexpected-interrupt', null, 'interrupt() without a coming control interrupt gate');
    return Promise.resolve({ stillQueued: [] });
  }

  async setModel(model: string | null): Promise<void> {
    await this.control('setModel', [model], () => {
      // Like the CLI: the "default" clears the session's own model (the tail row then follows the
      // settings model) but runs on the built-in default (resolveFakeModel(null)).
      this.modelValue = model;
      if (this.script !== null) this.script.state.model = resolveFakeModel(model);
    });
  }

  /** Like the CLI since 2.1.335 (WP-156): a scripted answer `{ mode }` is the mode in effect, else the requested one. */
  async setPermissionMode(mode: PermissionMode): Promise<PermissionMode | null> {
    const answer = await this.control('setPermissionMode', [mode]);
    const applied = appliedPermissionModeOf(answer) ?? mode;
    this.script?.setPermissionMode(applied);
    return applied;
  }

  async applyFlagSettings(settings: Parameters<AgentSession['applyFlagSettings']>[0]): Promise<void> {
    await this.control('applyFlagSettings', [settings], () => {
      if (this.script === null) return;
      if (settings.effortLevel !== undefined) this.script.state.effort = settings.effortLevel;
      if (settings.fastMode !== undefined) this.script.state.fastMode = settings.fastMode;
    });
  }

  async getContextUsage(detail: 'summary' | 'full'): Promise<unknown> {
    return this.call('getContextUsage', [{ detail }], () =>
      fakeContextUsage(this.turns(), this.script?.state.model, this.script?.state.contextTokens ?? null),
    );
  }

  async supportedModels(): Promise<unknown[]> {
    const own = (): Record<string, unknown>[] => fakeModelList(this.deps.claudeSettings, this.modelValue);
    const answer = await this.call('supportedModels', [], own);
    const list = z.array(z.unknown()).safeParse(answer);
    return list.success ? list.data : own();
  }

  async supportedCommands(): Promise<unknown[]> {
    const answer = await this.call('supportedCommands', [], () => [...FAKE_COMMANDS]);
    const list = z.array(z.unknown()).safeParse(answer);
    return list.success ? list.data : [...FAKE_COMMANDS];
  }

  /**
   * Events mode: the recorded control answer. Script mode (Phase 3, WP-52): ends a running
   * background task (its `stopped()` messages: task_notification `stopped` …); unknown or ended
   * tasks fail with the CLI's texts.
   */
  async stopTask(taskId: string): Promise<void> {
    if (this.deps.scenario.kind === 'events') {
      await this.control('stopTask', [taskId]);
      return;
    }
    this.controls.push({ method: 'stopTask', args: [taskId] });
    if (this.exited) throw new Error('session closed');
    const running = this.runningTasks.get(taskId);
    if (running === undefined) {
      const status = this.endedTasks.get(taskId);
      throw new Error(
        status === undefined
          ? `No task found with ID: ${taskId}`
          : `Task ${taskId} is not running (status: ${status})`,
      );
    }
    this.endTask(taskId, 'killed');
    running.stop.abort();
    for (const message of running.task.stopped()) this.emitMessage(message);
    this.releaseHeldIdle();
  }

  /**
   * WP-64: like the CLI – `ready` before the answer, `connected` FAKE_REMOTE_CONNECT_MS later; a
   * reattach id (or the bridge already connected) keeps the bridge session and its link.
   */
  async setRemoteControl(enabled: boolean, req: RemoteControlRequest): Promise<RemoteControlResult> {
    this.controls.push({ method: 'setRemoteControl', args: [enabled, { ...req }] });
    if (this.exited || this.closeRequested) {
      return {
        ok: false,
        error: makeError('REMOTE_CONTROL_FAILED', { reason: 'control', detail: 'session closed' }),
      };
    }
    if (!enabled) {
      this.bridge = null;
      return Promise.resolve({ ok: true, info: null });
    }
    const failure = fakeEnableFailure(this.deps.remoteControl.enable);
    if (failure !== null) return failure;
    const info = fakeBridgeInfo(
      req.reattachSessionId ?? this.bridge?.bridgeSessionId ?? newFakeBridgeId(this.deps.ids.uuid()),
    );
    this.bridge = info;
    this.bridgeState('ready');
    void this.connectLater(info);
    return { ok: true, info };
  }

  /** WP-165: the tools of the MCP server `parallax`, while this process has them. */
  get hostTools(): HostTools | null {
    return this.hostToolsOn ? (this.deps.req.hostTools ?? null) : null;
  }

  enableHostTools(): Promise<void> {
    if (!this.exited && !this.hostToolsOn && this.deps.req.hostTools !== undefined) {
      this.calls.push({ fn: 'enableHostTools', args: [] });
      this.hostToolsOn = true;
    }
    return Promise.resolve();
  }

  /** WP-73: Claude's own settings of the backend (+ WP-64 remoteControlAtStartup); null once ended. */
  async readClaudeSettings(): Promise<ClaudeSettings | null> {
    this.calls.push({ fn: 'readClaudeSettings', args: [] });
    if (this.exited) return null;
    return Promise.resolve({
      remoteControlAtStartup: this.deps.remoteControl.atStartup ?? false,
      ...this.deps.claudeSettings.snapshot(),
    });
  }

  /** WP-65: the fake title generator (fakeTitle); events mode: unavailable (no recorded answer). */
  async generateTitle(description: string, opts: { persist: boolean }): Promise<TitleResult> {
    this.calls.push({ fn: 'generateTitle', args: [description, { ...opts }] });
    const mode = this.deps.overview.titles ?? 'ok';
    if (this.deps.scenario.kind === 'events' || mode === 'unavailable')
      return { ok: false, reason: 'unavailable' };
    if (this.exited || mode === 'failed') return { ok: false, reason: 'failed' };
    return Promise.resolve(fakeTitle(this.deps.history, this.currentSessionId, description, opts.persist));
  }

  /**
   * WP-65: events mode – the recorded control answer (default true). Script mode: moves the given
   * foreground tool use (false when none matches) or every one (null) to the background.
   */
  async backgroundTasks(toolUseId: string | null): Promise<boolean> {
    if (this.deps.scenario.kind === 'events') {
      const answer = await this.control('backgroundTasks', [toolUseId]);
      return answer !== false;
    }
    this.controls.push({ method: 'backgroundTasks', args: [toolUseId] });
    if (this.exited) throw new Error('session closed');
    if (this.deps.overview.backgroundTasks === 'disabled') throw new Error('Background tasks are disabled');
    if (toolUseId === null) {
      for (const move of [...this.foreground.values()]) move();
      return Promise.resolve(true);
    }
    const move = this.foreground.get(toolUseId);
    if (move === undefined) return false;
    move();
    return true;
  }

  /** WP-65: the fake account's plan usage through the SdkBackend's parser; events mode: null. */
  async readUsage(): Promise<UsageLimits | null> {
    this.calls.push({ fn: 'readUsage', args: [] });
    if (this.exited || this.deps.scenario.kind === 'events') return null;
    try {
      return await Promise.resolve(usageLimitsOf(this.deps.usage.answer()));
    } catch {
      return null;
    }
  }

  /**
   * WP-66: the fake side question (fake/sideQuestion.ts): one `control_request_progress started`,
   * the answer after FAKE_SIDE_ANSWER_MS × speed (busy work – settle() waits for it); levers from the
   * options or keywords in the question. Events mode: unavailable (no recorded answer). Never rejects.
   */
  async askSideQuestion(question: string, opts: SideQuestionOptions): Promise<SideQuestionResult> {
    this.calls.push({
      fn: 'askSideQuestion',
      args: [question, { history: opts.history.map((turn) => ({ ...turn })) }],
    });
    const mode = fakeSideMode(question, this.deps.sideQuestions.mode);
    if (this.deps.scenario.kind === 'events' || mode === 'unavailable')
      return { ok: false, reason: 'unavailable' };
    if (this.exited || this.closeRequested || mode === 'failed') return { ok: false, reason: 'failed' };
    if (mode === 'busy') return { ok: false, reason: 'busy' };
    if (opts.signal.aborted) return { ok: false, reason: 'cancelled' };
    const turnRunning = this.script?.busy() ?? false;
    const requestId = `fakesq${String(++this.sideRequests)}`;
    try {
      this.emitProgress({ requestId, status: 'started' });
      if (mode === 'retry') {
        await this.sideWait(FAKE_SIDE_RETRY_MS, opts.signal, false);
        const retry = { attempt: 1, maxRetries: 10 };
        this.emitProgress({ requestId, status: 'api_retry', ...retry });
        opts.onRetry?.(retry);
      }
      await this.sideWait(
        mode === 'slow' ? FAKE_SIDE_SLOW_MS : FAKE_SIDE_ANSWER_MS,
        opts.signal,
        mode === 'slow',
      );
    } catch {
      // The wait rejected: our signal (cancelled) or the session ended (failed).
      const { signal } = opts;
      return signal.aborted ? { ok: false, reason: 'cancelled' } : { ok: false, reason: 'failed' };
    }
    if (mode === 'none') return { ok: true, answer: null };
    return { ok: true, answer: fakeSideAnswer(question, opts.history, turnRunning, mode) };
  }

  /**
   * WP-67: one section of the session info as the CLI answers it, through the SdkBackend's parser
   * (fake/sessionInfo.ts). null = this (fake) CLI lacks the method (lever) or events mode (no
   * recorded answer). Rejects when the session has ended.
   */
  async readInfo(section: SessionInfoSectionName): Promise<SessionInfoSection | null> {
    this.calls.push({ fn: 'readInfo', args: [section] });
    if (this.deps.scenario.kind === 'events' || !this.info.available(section)) return null;
    if (this.exited) throw new Error('session closed');
    const state = this.script?.state;
    const raw = this.info.answer(section, {
      sessionId: this.currentSessionId,
      cwd: this.deps.req.cwd,
      model: state?.model ?? resolveFakeModel(startModel(this.deps)),
      permissionMode: state?.permissionMode ?? this.deps.req.permissionMode ?? 'default',
      now: this.deps.now(),
      messages: this.currentSessionId === null ? [] : this.deps.history.messages(this.currentSessionId),
    });
    return Promise.resolve(sessionInfoOf(section, raw).data);
  }

  /** WP-67: reconnect / enable / disable an MCP server of this session (rejects like the CLI). */
  async mcpAction(server: string, action: McpAction): Promise<void> {
    this.controls.push({ method: 'mcpAction', args: [server, action] });
    if (this.deps.scenario.kind === 'events') throw new Error('mcpAction is not recorded');
    if (this.exited) throw new Error('session closed');
    this.info.mcpAction(server, action);
    return Promise.resolve();
  }

  /** WP-67: reloadSkills / reloadPlugins (rejects with the 'failed' lever). */
  /**
   * WP-70: `initializationResult` – the project's style and the fake list; null in the events mode
   * (a recorded fixture has no such answer).
   */
  async readOutputStyles(): Promise<OutputStyles | null> {
    if (this.deps.scenario.kind === 'events' || this.exited) return Promise.resolve(null);
    return Promise.resolve({
      current: this.deps.outputStyles.get(this.deps.req.cwd),
      available: [...FAKE_OUTPUT_STYLES],
    });
  }

  /** WP-70: `updateSettings('localSettings', { outputStyle })` – the project's style from the next turn. */
  async setOutputStyle(style: string): Promise<{ ok: true } | { ok: false; error: ErrorPayload }> {
    this.controls.push({ method: 'updateSettings', args: ['localSettings', { outputStyle: style }] });
    if (this.exited || this.deps.outputStyleError) {
      return Promise.resolve({
        ok: false,
        error: makeError('CLAUDE_CONTROL_FAILED', { method: 'updateSettings' }),
      });
    }
    this.deps.outputStyles.set(this.deps.req.cwd, style);
    return Promise.resolve({ ok: true });
  }

  async reload(what: ReloadTarget): Promise<void> {
    this.controls.push({ method: 'reload', args: [what] });
    if (this.deps.scenario.kind === 'events') throw new Error('reload is not recorded');
    if (this.exited) throw new Error('session closed');
    this.info.reload(what);
    return Promise.resolve();
  }

  /**
   * WP-66: like `cancelAsyncMessage` – a prompt still waiting for its turn (the fake's input buffer)
   * leaves it (`command_lifecycle cancelled`, true); anything else (or `fake:taken` in its text) false.
   */
  async withdrawQueued(messageUuid: string): Promise<boolean> {
    if (this.deps.scenario.kind === 'events') {
      const answer = await this.control('cancelAsyncMessage', [messageUuid]);
      return answer === true;
    }
    this.controls.push({ method: 'cancelAsyncMessage', args: [messageUuid] });
    const mode = this.deps.sideQuestions.withdraw ?? 'ok';
    if (mode === 'unavailable') throw new Error('cancelAsyncMessage missing');
    if (this.exited) throw new Error('session closed');
    const index = this.inputs.findIndex((prompt) => prompt.uuid === messageUuid);
    const prompt = this.inputs[index];
    if (prompt === undefined || mode === 'taken' || promptText(prompt).includes(FAKE_TAKEN_KEYWORD)) {
      return Promise.resolve(false);
    }
    this.inputs.splice(index, 1);
    this.emitMessage({
      type: 'command_lifecycle',
      command_uuid: messageUuid,
      state: 'cancelled',
      uuid: this.deps.ids.uuid(),
      session_id: this.currentSessionId ?? '',
    });
    return Promise.resolve(true);
  }

  private emitProgress(o: Parameters<typeof controlProgressMessage>[0]): void {
    this.emitMessage(
      controlProgressMessage(o, { uuid: this.deps.ids.uuid(), sessionId: this.currentSessionId ?? '' }),
    );
  }

  /**
   * Waits `ms × speed` (≤ maxDelayMs unless `slow`) as busy work; a `slow` wait rests (settle() does
   * not wait for it) and never ends at speed 0. Rejects when `signal` aborts or the session stops.
   */
  private async sideWait(ms: number, signal: AbortSignal, slow: boolean): Promise<void> {
    if (signal.aborted) throw new Error('Side question cancelled');
    const scaled = Math.max(0, ms) * this.deps.speed;
    const sleeping = slow
      ? scaled > 0
        ? this.deps.sleep(scaled)
        : new Promise<void>(() => {
            // Speed 0: only a cancel or the session end finishes it.
          })
      : this.delay(ms);
    let onAbort = (): void => undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        reject(new Error('Side question cancelled'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const waiting = this.race(Promise.race([sleeping, aborted]));
    try {
      await (slow ? waiting : this.busyWhile(waiting));
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** WP-65: see FakeScriptContext.foregroundTool. */
  async foregroundTool(toolUseId: string, ms: number, turn: AbortSignal): Promise<'background' | 'done'> {
    const moved = Promise.withResolvers<'background'>();
    this.foreground.set(toolUseId, () => {
      moved.resolve('background');
    });
    const scaled = Math.max(0, ms) * this.deps.speed;
    const ended =
      scaled > 0
        ? this.deps.sleep(scaled).then(() => 'done' as const)
        : new Promise<'done'>(() => {
            // Speed 0: only a move or an interrupt ends the command.
          });
    try {
      return await this.blockOn('waiting-control', this.race(Promise.race([moved.promise, ended]), turn));
    } finally {
      this.foreground.delete(toolUseId);
    }
  }

  private async connectLater(info: RemoteControlInfo): Promise<void> {
    try {
      await this.pause(FAKE_REMOTE_CONNECT_MS);
    } catch {
      return;
    }
    if (this.bridge === info) this.bridgeState('connected', { bridge_epoch: 1 });
  }

  close(): Promise<void> {
    if (this.exited) return this.exitDone.promise;
    this.closeRequested = true;
    const waiter = this.closeWaiter;
    if (waiter !== null) {
      // The scenario waits at an exit gate: it emits the recorded exit (expected).
      this.closeWaiter = null;
      waiter();
    } else {
      // Like the CLI on exit 0: e.g. system/session_writes_lost after the last result (WP-52).
      for (const build of this.closeMessages.splice(0)) {
        for (const message of build()) this.emitMessage(message);
      }
      this.exit(0, null, true);
    }
    return this.exitDone.promise;
  }

  /** Like a killed process tree: nothing of the scenario comes any more. */
  kill(): Promise<void> {
    this.controls.push({ method: 'kill', args: [] });
    this.exit(null, 'SIGKILL', true);
    return this.exitDone.promise;
  }

  // ---- FakeSessionHandle ----

  crash(code = 1): void {
    this.exit(code, null, false);
  }

  abortDecision(toolUseId?: string): boolean {
    const open =
      toolUseId === undefined ? this.openDecisions.values().next().value : this.openDecisions.get(toolUseId);
    const elicitation = toolUseId === undefined ? undefined : this.openElicitations.get(toolUseId);
    if (open === undefined && elicitation !== undefined) {
      // WP-112: the CLI withdraws an elicitation (its requestId).
      this.openElicitations.delete(elicitation.requestId);
      this.lastElicitations.set(elicitation.requestId, null);
      elicitation.controller.abort();
      elicitation.release(null);
      return true;
    }
    if (open === undefined) {
      log.warn(
        { entryId: this.entryId, toolUseId: toolUseId ?? null },
        'abortDecision: no open canUseTool request',
      );
      return false;
    }
    this.openDecisions.delete(open.toolUseId);
    this.lastResults.set(open.toolUseId, null);
    open.controller.abort();
    open.release(null);
    return true;
  }

  get remoteControl(): RemoteControlInfo | null {
    return this.bridge;
  }

  bridgeState(state: string, fields: Record<string, unknown> = {}): void {
    const failureKind = fields.failure_kind ?? 'terminal';
    if (state === 'policy_disabled' || (state === 'failed' && failureKind === 'terminal')) this.bridge = null;
    this.emitMessage(bridgeStateMessage(this.currentSessionId, this.deps.ids.uuid(), state, fields));
  }

  async remotePrompt(text: string, o: FakeRemotePromptOptions = {}): Promise<string> {
    if (this.bridge === null) throw new Error('remotePrompt: Remote Control is off');
    if (this.script === null) throw new Error('remotePrompt: only in the script mode');
    return this.busyWhile(
      this.script.remoteTurn({
        text,
        answer: o.answer ?? `From the app: ${text}`,
        ...(o.totalCostUsd === undefined ? {} : { totalCostUsd: o.totalCostUsd }),
      }),
    );
  }

  /** WP-64: waits `ms × speed` (≤ maxDelayMs) as busy work – settle() waits for it. */
  pause(ms: number): Promise<void> {
    return this.busyWhile(this.delay(ms));
  }

  /** The session counts as running until `promise` settles (settle() waits for it). */
  async busyWhile<T>(promise: Promise<T>): Promise<T> {
    this.taskBusy(1);
    try {
      return await promise;
    } finally {
      this.taskBusy(-1);
    }
  }

  // ---- Primitives for player and script ----

  diagnostic(
    kind: FakeDiagnosticKind,
    seq: number | null,
    message: string,
    detail: { expected?: unknown; actual?: unknown } = {},
  ): void {
    this.diagnostics.push({ kind, seq, message, ...detail });
    log.debug({ entryId: this.entryId, scenario: this.scenario, kind, seq, message }, 'fake diagnostic');
  }

  setState(state: FakeSessionState): void {
    if (this.exited || this.currentState === state) return;
    this.currentState = state;
    this.deps.onStateChange();
  }

  /** Rejects with SessionStopped when the session stops, with TurnInterrupted when `turn` aborts. */
  race<T>(promise: Promise<T>, turn?: AbortSignal): Promise<T> {
    if (this.exited) return Promise.reject(new SessionStopped());
    if (turn?.aborted === true) return Promise.reject(this.interruption(turn));
    const stop = this.stopController.signal;
    return new Promise<T>((resolve, reject) => {
      const cleanup = (): void => {
        stop.removeEventListener('abort', onStop);
        turn?.removeEventListener('abort', onTurn);
      };
      const onStop = (): void => {
        cleanup();
        reject(new SessionStopped());
      };
      const onTurn = (): void => {
        cleanup();
        reject(this.interruption(turn));
      };
      stop.addEventListener('abort', onStop, { once: true });
      turn?.addEventListener('abort', onTurn, { once: true });
      promise.then(
        (value) => {
          cleanup();
          resolve(value);
        },
        (error: unknown) => {
          cleanup();
          reject(toError(error));
        },
      );
    });
  }

  private interruption(turn: AbortSignal | undefined): TurnInterrupted {
    return new TurnInterrupted(turn?.reason === 'now' ? 'now' : 'interrupt');
  }

  /** Waits `recordedMs × speed` (≤ maxDelayMs); 0 → one real macrotask. */
  async delay(recordedMs: number, turn?: AbortSignal): Promise<void> {
    const ms = Math.min(Math.max(0, recordedMs) * this.deps.speed, this.deps.maxDelayMs);
    await this.race(ms <= 0 ? nextMacrotask() : this.deps.sleep(ms), turn);
  }

  spawned(): void {
    if (this.spawnedSent) return;
    this.spawnedSent = true;
    this.push({ type: 'spawned', pid: this.pid, at: this.deps.now() });
  }

  push(event: BackendEvent): void {
    if (this.exited) return;
    this.events.push(event);
  }

  /** A raw SDK message: session id, history, event. Idle waits while a background task runs. */
  emitMessage(raw: unknown): void {
    if (this.exited) return;
    if (idleStateSchema.safeParse(raw).success) {
      if (this.runningTasks.size > 0) {
        this.heldIdle = raw;
        return;
      }
      this.heldIdle = null;
    }
    const id = sessionIdSchema.safeParse(raw);
    if (id.success) {
      this.currentSessionId = id.data.session_id;
      this.flushHistoryPrompts();
    }
    if (resultSchema.safeParse(raw).success) this.resultCount += 1;
    this.deps.usage.observe(raw);
    if (this.currentSessionId !== null) this.deps.history.record(this.currentSessionId, raw);
    this.push({ type: 'message', message: raw, at: this.deps.now() });
  }

  /** The prompt as user message of the history (once the session id is known). */
  recordPrompt(prompt: OutgoingPrompt): void {
    this.pendingHistoryPrompts.push(prompt);
    this.flushHistoryPrompts();
  }

  private flushHistoryPrompts(): void {
    const sessionId = this.currentSessionId;
    if (sessionId === null) return;
    while (this.pendingHistoryPrompts.length > 0) {
      const prompt = this.pendingHistoryPrompts.shift();
      if (prompt === undefined) break;
      this.deps.history.record(sessionId, {
        type: 'user',
        uuid: prompt.uuid,
        message: { role: 'user', content: promptContent(prompt) },
        parent_tool_use_id: null,
        timestamp: this.deps.now().toISOString(),
        origin: { kind: 'human' },
      });
    }
  }

  /** Input gate: the next sent prompt (buffered ones first). */
  async waitInput(turn?: AbortSignal): Promise<OutgoingPrompt> {
    const buffered = this.inputs.shift();
    if (buffered !== undefined) return buffered;
    this.setState('waiting-input');
    try {
      return await this.race(
        new Promise<OutgoingPrompt>((resolve) => {
          this.inputWaiter = resolve;
        }),
        turn,
      );
    } finally {
      this.inputWaiter = null;
      this.setState('running');
    }
  }

  /** Exit gate: resolves on close(). */
  async waitClose(): Promise<void> {
    if (this.closeRequested) return;
    this.setState('waiting-close');
    await this.race(
      new Promise<void>((resolve) => {
        this.closeWaiter = resolve;
      }),
    );
  }

  /** Blocks in `state` until `promise` settles (or the session stops). */
  async blockOn<T>(state: FakeSessionState, promise: Promise<T>): Promise<T> {
    this.setState(state);
    try {
      return await this.race(promise);
    } finally {
      this.setState('running');
    }
  }

  /**
   * canUseTool → engine. Resolves with the engine's result, null when the request was aborted
   * (abortDecision / `abort` event / exit); a throwing handler answers like the SdkBackend (deny).
   */
  startDecision(request: PermissionRequest, seq: number | null): Promise<PermissionResult | null> {
    const controller = new AbortController();
    const gate = Promise.withResolvers<PermissionResult | null>();
    const open: OpenDecision = { toolUseId: request.toolUseId, controller, release: gate.resolve };
    this.openDecisions.set(request.toolUseId, open);
    let answer: Promise<PermissionResult>;
    try {
      answer = this.deps.req.canUseTool(request, controller.signal);
    } catch (error) {
      answer = Promise.reject(toError(error));
    }
    answer.then(
      (result) => {
        gate.resolve(result);
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.diagnostic('handler-error', seq, `canUseTool handler threw: ${message}`);
        this.push({ type: 'error', where: 'control', name: 'Error', message, at: this.deps.now() });
        gate.resolve(HANDLER_ERROR_RESULT);
      },
    );
    return gate.promise.then((result) => {
      if (this.openDecisions.get(request.toolUseId) === open) this.openDecisions.delete(request.toolUseId);
      if (!this.lastResults.has(request.toolUseId) || result !== null)
        this.lastResults.set(request.toolUseId, result);
      return result;
    });
  }

  /**
   * WP-112: onElicitation → engine. Resolves with the engine's answer, null when the request was
   * aborted (abortDecision / exit); without a handler `decline` (like the SDK), a throwing handler
   * answers `cancel` (like the SdkBackend).
   */
  startElicitation(request: ElicitationRequestInfo, seq: number | null): Promise<ElicitationAnswer | null> {
    const handler = this.deps.req.onElicitation;
    if (handler === undefined) {
      this.lastElicitations.set(request.requestId, NO_ELICITATION_HANDLER);
      return Promise.resolve(NO_ELICITATION_HANDLER);
    }
    const controller = new AbortController();
    const gate = Promise.withResolvers<ElicitationAnswer | null>();
    const open: OpenElicitation = { requestId: request.requestId, controller, release: gate.resolve };
    this.openElicitations.set(request.requestId, open);
    let answer: Promise<ElicitationAnswer>;
    try {
      answer = handler(request, controller.signal);
    } catch (error) {
      answer = Promise.reject(toError(error));
    }
    answer.then(
      (result) => {
        gate.resolve(result);
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.diagnostic('handler-error', seq, `onElicitation handler threw: ${message}`);
        this.push({ type: 'error', where: 'control', name: 'Error', message, at: this.deps.now() });
        gate.resolve(ELICITATION_HANDLER_ERROR);
      },
    );
    return gate.promise.then((result) => {
      if (this.openElicitations.get(request.requestId) === open)
        this.openElicitations.delete(request.requestId);
      if (!this.lastElicitations.has(request.requestId) || result !== null) {
        this.lastElicitations.set(request.requestId, result);
      }
      return result;
    });
  }

  queueControlAnswer(method: string, answer: RecordedAnswer): void {
    const list = this.controlAnswers.get(method) ?? [];
    list.push(answer);
    this.controlAnswers.set(method, list);
  }

  pushPlayer(player: EventPlayer): void {
    if (!this.players.includes(player)) this.players.push(player);
  }

  popPlayer(player: EventPlayer): void {
    const index = this.players.lastIndexOf(player);
    if (index >= 0) this.players.splice(index, 1);
  }

  /** Ends the process: exit event (always last), queue end, stop; open signals abort afterwards. */
  exit(code: number | null, signal: string | null, expected: boolean): void {
    if (this.exited) return;
    this.events.push({ type: 'exit', code, signal, expected, at: this.deps.now() });
    this.events.end();
    this.exited = true;
    this.currentState = 'exited';
    const open = [...this.openDecisions.values(), ...this.openElicitations.values()];
    this.openDecisions.clear();
    this.openElicitations.clear();
    for (const decision of open) decision.release(null);
    // The engine cancels open decisions with `process_exit` when it sees the exit; the CLI's
    // signals abort only afterwards (one macrotask later), like a process that is gone.
    realSetImmediate(() => {
      for (const decision of open) decision.controller.abort();
    });
    this.stopController.abort();
    this.exitDone.resolve(undefined);
    this.deps.onStateChange();
  }

  // ---- Phase 3: background tasks, close messages ----

  /**
   * Waits `ms × speed` – NOT capped by maxDelayMs (a 30-s background task) – and rejects with
   * TaskStopped once `signal` aborts (stopTask), with SessionStopped when the session ends.
   */
  async wait(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw new TaskStopped();
    const scaled = Math.max(0, ms) * this.deps.speed;
    const sleeping = scaled <= 0 ? nextMacrotask() : this.deps.sleep(scaled);
    let onAbort = (): void => undefined;
    const stopped = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        reject(new TaskStopped());
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const waiting = this.race(Promise.race([sleeping, stopped]));
    try {
      // A real sleep is a resting point (settle()); a speed-0 wait is not.
      await (scaled <= 0 ? waiting : this.taskResting(waiting));
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** A background task rests (sleeps, waits for a turn) until `promise` settles. */
  async taskResting<T>(promise: Promise<T>): Promise<T> {
    this.taskBusy(-1);
    try {
      return await promise;
    } finally {
      this.taskBusy(1);
    }
  }

  private taskBusy(delta: number): void {
    const before = this.state;
    this.busyTasks += delta;
    if (this.state !== before) this.deps.onStateChange();
  }

  /** Starts a background task; `betweenTurns` plays its follow-up turn once no turn runs. */
  startTask(
    task: FakeBackgroundTask,
    betweenTurns: FakeTaskControl['betweenTurns'],
    launchTurnEnded: () => Promise<void>,
  ): void {
    if (this.exited) return;
    if (this.runningTasks.has(task.taskId)) throw new Error(`task ${task.taskId} already runs`);
    const running: RunningTask = { task, stop: new AbortController() };
    this.runningTasks.set(task.taskId, running);
    const control: FakeTaskControl = {
      wait: (ms) => this.wait(ms, running.stop.signal),
      emit: (messages) => {
        for (const message of messages) this.emitMessage(message);
      },
      finish: (status) => {
        if (this.runningTasks.get(task.taskId) === running) this.endTask(task.taskId, status);
      },
      betweenTurns,
    };
    this.taskBusy(1);
    void (async () => {
      try {
        // The task runs from the end of the launching turn on: same order at every speed.
        await this.taskResting(this.race(launchTurnEnded()));
        if (running.stop.signal.aborted) return;
        await task.run(control);
      } catch (error) {
        if (error instanceof TaskStopped || error instanceof SessionStopped || this.exited) return;
        const message = error instanceof Error ? error.message : String(error);
        log.error({ err: error, entryId: this.entryId, taskId: task.taskId }, 'fake background task failed');
        this.diagnostic('scenario-error', null, `background task ${task.taskId}: ${message}`);
      } finally {
        if (this.runningTasks.get(task.taskId) === running) this.endTask(task.taskId, 'completed');
        this.taskBusy(-1);
      }
    })();
  }

  /** The script (or a follow-up turn) no longer runs: a held-back idle may go out now. */
  releaseHeldIdle(): void {
    if (this.heldIdle === null || this.runningTasks.size > 0 || (this.script?.busy() ?? false)) return;
    const idle = this.heldIdle;
    this.heldIdle = null;
    this.emitMessage(idle);
  }

  addCloseMessages(build: () => readonly unknown[]): void {
    this.closeMessages.push(build);
  }

  get filesRoot(): string {
    return this.deps.filesRoot;
  }

  private endTask(taskId: string, status: string): void {
    this.runningTasks.delete(taskId);
    this.endedTasks.set(taskId, status);
  }

  // ---- internals ----

  private turns(): number {
    return this.script?.state.turns ?? this.resultCount;
  }

  private async control(method: string, args: unknown[], apply?: () => void): Promise<unknown> {
    this.controls.push({ method, args });
    if (this.exited) throw new Error('session closed');
    const answer = this.controlAnswers.get(method)?.shift();
    if (answer?.error !== undefined) throw new Error(errorText(answer.error));
    apply?.();
    return Promise.resolve(answer?.result);
  }

  private async call(fn: string, args: unknown[], fallback: () => unknown): Promise<unknown> {
    this.calls.push({ fn, args });
    if (this.exited) throw new Error('session closed');
    const answer = this.callAnswers.get(fn) ?? this.firstCallAnswers.get(fn);
    if (answer === undefined) return Promise.resolve(fallback());
    if (answer.error !== undefined) throw new Error(errorText(answer.error));
    return Promise.resolve(structuredClone(answer.result));
  }

  private async run(): Promise<void> {
    const scenario = this.deps.scenario;
    try {
      if (scenario.kind === 'events') {
        if (!scenario.events.some((e) => e.kind === 'spawn')) this.spawned();
        await this.mainPlayer?.play();
        await this.exhausted(scenario.options?.onExhausted ?? 'idle');
      } else if (this.script !== null) {
        this.spawned();
        await scenario.run(this.script);
        this.script = null;
        await this.exhausted('idle');
      }
    } catch (error) {
      if (error instanceof SessionStopped || this.exited) return;
      const message = error instanceof Error ? error.message : String(error);
      log.error({ err: error, entryId: this.entryId, scenario: this.scenario }, 'fake scenario failed');
      this.diagnostic('scenario-error', null, message);
      this.push({
        type: 'error',
        where: 'iterator',
        name: error instanceof Error ? error.name : 'Error',
        message,
        at: this.deps.now(),
      });
      this.exit(1, null, false);
    }
  }

  /** After the last event: wait like a real CLI; later prompts → diagnostics or echo turns. */
  private async exhausted(mode: 'idle' | 'echo'): Promise<void> {
    for (;;) {
      const prompt = await this.waitInput();
      if (mode === 'idle') {
        this.diagnostic('unexpected-input', null, `no input gate left for prompt ${prompt.uuid}`, {
          actual: promptText(prompt),
        });
        continue;
      }
      this.recordPrompt(prompt);
      const c = dslContext({
        sessionId: this.currentSessionId ?? this.deps.ids.uuid(),
        ids: this.deps.ids,
        timestamp: () => this.deps.now().toISOString(),
      });
      await new EventPlayer(
        this,
        textTurn(c, { prompt: prompt.uuid, text: `Echo: ${promptText(prompt)}` }),
      ).play();
    }
  }
}

/** FakeScriptContext of one script run. */
class ScriptContext implements FakeScriptContext {
  readonly req: StartSessionRequest;
  readonly state: FakeScriptState;
  readonly ids: FakeIds;
  readonly history: FakeHistoryStore;
  private turn = new AbortController();
  private inTurn = false;
  /** Phase 3: a background follow-up turn is being played (betweenTurns). */
  private backgroundTurn: Promise<void> | null = null;
  /** Phase 3: betweenTurns calls waiting for the current turn to end. */
  private readonly turnEndWaiters: (() => void)[] = [];
  private filesCache: FakeFiles | null = null;

  constructor(
    private readonly session: FakeSession,
    private readonly deps: FakeSessionDeps,
    readonly sessionId: string,
  ) {
    this.req = deps.req;
    this.ids = deps.ids;
    this.history = deps.history;
    this.state = {
      model: resolveFakeModel(startModel(deps)),
      // init.permissionMode = the start mode (also the fresh-context start, WP-52).
      permissionMode: deps.req.permissionMode ?? 'default',
      effort: deps.req.effort,
      fastMode: deps.req.fastMode ?? null,
      turns: 0,
      contextTokens: null,
      cwd: null,
      // WP-70: read live – another session of the project may have changed it.
      get outputStyle(): string {
        return deps.outputStyles.get(deps.req.cwd);
      },
    };
  }

  get turnSignal(): AbortSignal {
    return this.turn.signal;
  }

  now(): Date {
    return this.deps.now();
  }

  async nextInput(): Promise<OutgoingPrompt> {
    this.inTurn = false;
    for (const wake of this.turnEndWaiters.splice(0)) wake();
    this.session.releaseHeldIdle();
    const prompt = await this.session.waitInput();
    // A follow-up turn of a background task finishes first (the CLI runs one turn at a time).
    while (this.backgroundTurn !== null) await this.session.race(this.backgroundTurn);
    this.turn = new AbortController();
    this.inTurn = true;
    this.session.recordPrompt(prompt);
    return prompt;
  }

  /** A turn (prompt or background follow-up) is running. */
  busy(): boolean {
    return this.inTurn || this.backgroundTurn !== null;
  }

  get files(): FakeFiles {
    const sessionId = this.session.sessionId ?? this.sessionId;
    if (this.filesCache?.dir.endsWith(`\\${sessionId}`) !== true) {
      this.filesCache = new FakeFiles(this.session.filesRoot, sessionId);
    }
    return this.filesCache;
  }

  startTask(task: FakeBackgroundTask): void {
    this.session.startTask(
      task,
      (events) => this.betweenTurns(events),
      () => this.turnEnded(),
    );
  }

  /** Resolves once the current prompt turn has ended (at once between turns). */
  private turnEnded(): Promise<void> {
    if (!this.inTurn) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.turnEndWaiters.push(resolve);
    });
  }

  onClose(messages: () => readonly unknown[]): void {
    this.session.addCloseMessages(messages);
  }

  get remoteControl(): RemoteControlInfo | null {
    return this.session.remoteControl;
  }

  get hostTools(): HostTools | null {
    return this.session.hostTools;
  }

  bridgeState(state: string, fields?: Record<string, unknown>): void {
    this.session.bridgeState(state, fields);
  }

  abortDecision(toolUseId: string): boolean {
    return this.session.abortDecision(toolUseId);
  }

  pause(ms: number): Promise<void> {
    return this.session.pause(ms);
  }

  foregroundTool(toolUseId: string, ms: number): Promise<'background' | 'done'> {
    return this.session.foregroundTool(toolUseId, ms, this.turn.signal);
  }

  get info(): FakeSessionInfo {
    return this.session.info;
  }

  get claudeSettings(): FakeClaudeSettings {
    return this.deps.claudeSettings;
  }

  /** WP-64: the turn of a prompt typed in the Claude app, once no other turn runs (not interruptible). */
  async remoteTurn(o: { text: string; answer: string; totalCostUsd?: number }): Promise<string> {
    const uuid = this.ids.uuid();
    await this.betweenTurns(
      remotePromptTurn(contextFor(this, this.session.sessionId ?? this.sessionId), { uuid, ...o }),
    );
    this.state.turns += 1;
    return uuid;
  }

  /** Plays `events` once neither a prompt turn nor another follow-up turn runs. */
  private async betweenTurns(events: readonly FixtureEvent[]): Promise<void> {
    while (this.busy()) {
      const current = this.backgroundTurn;
      await this.session.taskResting(
        this.session.race(
          current ??
            new Promise<void>((resolve) => {
              this.turnEndWaiters.push(resolve);
            }),
        ),
      );
    }
    const done = Promise.withResolvers<undefined>();
    this.backgroundTurn = done.promise;
    try {
      await new EventPlayer(this.session, events).play();
    } finally {
      this.backgroundTurn = null;
      done.resolve(undefined);
      this.session.releaseHeldIdle();
    }
  }

  async emit(messages: readonly unknown[], gapMs = 0): Promise<void> {
    try {
      for (const message of messages) {
        await this.session.delay(gapMs, this.turn.signal);
        this.session.emitMessage(message);
      }
    } catch (error) {
      this.freshTurnAfter(error);
      throw error;
    }
  }

  async canUseTool(
    toolName: string,
    input: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<PermissionResult> {
    const request = toPermissionRequest(toolName, input, options);
    const result = await this.session.blockOn('waiting-decision', this.session.startDecision(request, null));
    return result ?? CANCELLED_RESULT;
  }

  async elicit(request: ElicitationRequestInfo): Promise<ElicitationAnswer> {
    const answer = await this.session.blockOn(
      'waiting-decision',
      this.session.startElicitation(request, null),
    );
    return answer ?? ELICITATION_HANDLER_ERROR;
  }

  async play(events: readonly FixtureEvent[]): Promise<void> {
    try {
      await new EventPlayer(this.session, events, { turnSignal: this.turn.signal }).play();
    } catch (error) {
      this.freshTurnAfter(error);
      throw error;
    }
  }

  async crash(code = 1): Promise<never> {
    this.session.crash(code);
    return Promise.reject(new SessionStopped());
  }

  /** interrupt() in the script mode: aborts the running turn (idle: no-op, F.10). */
  interrupt(): Promise<{ stillQueued: string[] }> {
    if (this.inTurn) this.turn.abort('interrupt');
    return Promise.resolve({ stillQueued: [] });
  }

  onSend(prompt: OutgoingPrompt): void {
    if (!this.inTurn) return;
    if (prompt.priority === 'now') {
      this.turn.abort('now');
      return;
    }
    // Like the CLI: a prompt sent during a turn is queued at once (F.9).
    this.session.emitMessage({
      type: 'command_lifecycle',
      command_uuid: prompt.uuid,
      state: 'queued',
      uuid: this.ids.uuid(),
      session_id: this.session.sessionId ?? this.sessionId,
    });
  }

  /** F.2: in a turn the CLI reports the new mode with system/status; idle → only the next init. */
  setPermissionMode(mode: FakeScriptState['permissionMode']): void {
    this.state.permissionMode = mode;
    if (!this.inTurn) return;
    this.session.emitMessage({
      type: 'system',
      subtype: 'status',
      status: null,
      permissionMode: mode,
      uuid: this.ids.uuid(),
      session_id: this.session.sessionId ?? this.sessionId,
    });
  }

  /** After TurnInterrupted the epilogue of the same turn must still be playable. */
  private freshTurnAfter(error: unknown): void {
    if (error instanceof TurnInterrupted) this.turn = new AbortController();
  }
}
