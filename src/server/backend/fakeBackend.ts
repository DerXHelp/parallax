/**
 * FakeBackend (WP-13 §3.3): port `AgentBackend` without `claude` – deterministic, with real
 * waiting points. Plays recorded fixtures, synthetic scenarios (`backend/fake/<name>.ts`) and the
 * interactive dev scenario through ONE player with the same gates; history and session info come
 * from the `FakeHistoryStore` through the same mapping as the SdkBackend (`history/parse.ts`).
 * Default of `pnpm dev`, all engine tests and E2E.
 */
import { realSetImmediate } from '../lib/async';
import type { FixtureEvent, ParsedFixture } from './fixture';
import { mergeHistory, sliceSubagentMessages, toHistoryMessages, toSessionInfo } from './history/parse';
import { FAKE_CONSOLE_PROMPT, consoleTurnMessages } from './fake/console';
import { FakeClaudeSettings } from './fake/claudeSettings';
import { randomIds } from './fake/dsl';
import { defaultFakeFilesRoot } from './fake/files';
import { createFakeHistoryStore } from './fake/history';
import { FakeUsage } from './fake/overview';
import { interactiveScenario } from './fake/interactive';
import { FakeLoginSession } from './fake/login';
import { FakeOutputStyles } from './fake/outputStyle';
import { runFakePlanReview } from './fake/planReview';
import { FakeSession } from './fake/session';
import type { FakeBackend, FakeBackendOptions, FakeEventsOptions, FakeScenario } from './fake/types';
import type { PlanReviewRequest } from './types';

export type {
  FakeBackend,
  FakeBackendOptions,
  FakeBackgroundTask,
  FakeDiagnostic,
  FakeDiagnosticKind,
  FakeEventsOptions,
  FakeIds,
  FakeOverviewOptions,
  FakeRemoteControlOptions,
  FakeScenario,
  FakeScriptContext,
  FakeSideQuestionMode,
  FakeSideQuestionOptions,
  FakeScriptState,
  FakeSessionHandle,
  FakeSessionInfoOptions,
  FakeSessionState,
  FakeTaskControl,
} from './fake/types';
export type { FakeHistoryStore } from './fake/history';
export { FAKE_FILES_DIR_NAME, FakeFiles, defaultFakeFilesRoot } from './fake/files';
export { createFakeHistoryStore } from './fake/history';
export { interactiveScenario } from './fake/interactive';
export { SessionStopped, TurnInterrupted } from './fake/common';
export { randomIds, sequentialIds } from './fake/dsl';
export { FAKE_CONSOLE_PROMPT, fakeConsoleAnswer } from './fake/console';
export { FAKE_FRESH_SKILL, FAKE_INFO_ACTION_ERROR } from './fake/sessionInfo';
export type { FakeLoginHandle, FakeLoginOptions } from './fake/login';
export { FAKE_LOGIN_EXPIRED_CODE, FAKE_LOGIN_HOST, FAKE_LOGIN_REFUSED_CODE } from './fake/login';
export { FAKE_OUTPUT_STYLES, FakeOutputStyles } from './fake/outputStyle';
export type { FakePlanReviewOptions, FakePlanReviewResult } from './fake/planReview';
export { FAKE_PLAN_REVIEW_DELAY_MS, FAKE_PLAN_REVIEW_MODEL } from './fake/planReview';
export type { FakeClaudeSettingsOptions, FakeModelPicker, FakeModelPickerRow } from './fake/claudeSettings';
export {
  FAKE_MODEL_PICKER,
  FAKE_OPUSPLAN_ROW,
  FakeClaudeSettings,
  fakeModelList,
} from './fake/claudeSettings';

export const DEFAULT_FAKE_PID_BASE = 40_000;
export const DEFAULT_FAKE_MAX_DELAY_MS = 3_000;
/** R2-12: exited sessions and start requests kept for inspection. */
export const DEFAULT_FAKE_KEEP_SESSIONS = 50;

export function eventsScenario(
  name: string,
  events: readonly FixtureEvent[],
  options?: FakeEventsOptions,
): FakeScenario {
  return options === undefined ? { kind: 'events', name, events } : { kind: 'events', name, events, options };
}

export function fixtureScenario(parsed: ParsedFixture, options?: FakeEventsOptions): FakeScenario {
  return eventsScenario(parsed.header.scenario, parsed.events, options);
}

/** PID of the scenario's `spawn` event, else pidBase + n. */
function pidFor(scenario: FakeScenario, fallback: number): number {
  if (scenario.kind !== 'events') return fallback;
  const spawn = scenario.events.find((e) => e.kind === 'spawn');
  const payload: unknown = spawn?.payload;
  if (typeof payload === 'object' && payload !== null && 'pid' in payload && typeof payload.pid === 'number')
    return payload.pid;
  return fallback;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function createFakeBackend(options: FakeBackendOptions = {}): FakeBackend {
  const now = options.now ?? (() => new Date());
  const history = options.history ?? createFakeHistoryStore({ now });
  const usage = new FakeUsage(now, options.overview ?? {});
  const ids = options.ids ?? randomIds();
  const pidBase = options.pidBase ?? DEFAULT_FAKE_PID_BASE;
  const keep = Math.max(0, options.keepSessions ?? DEFAULT_FAKE_KEEP_SESSIONS);
  const starts: FakeBackend['starts'][number][] = [];
  const sessions: FakeSession[] = [];
  const listeners = new Set<() => void>();
  /** Start counter n (scenario choice, PIDs) – independent of the trimmed lists. */
  let started = 0;
  const outputStyles = new FakeOutputStyles();
  const claudeSettings = new FakeClaudeSettings(options.claudeSettings);
  const logins: FakeLoginSession[] = [];
  const planReviews: PlanReviewRequest[] = [];

  /** R2-12: drop the oldest exited sessions and start requests beyond `keep`. */
  const prune = (): void => {
    let exited = sessions.filter((s) => s.state === 'exited').length;
    for (let i = 0; i < sessions.length && exited > keep;) {
      if (sessions[i]?.state === 'exited') {
        sessions.splice(i, 1);
        exited -= 1;
      } else {
        i += 1;
      }
    }
    if (starts.length > keep) starts.splice(0, starts.length - keep);
  };

  const onStateChange = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const allSettled = (): boolean => sessions.every((s) => s.state !== 'running');

  const backend: FakeBackend = {
    kind: 'fake',
    starts,
    sessions,
    history,
    logins,
    loginOptions: { ...options.login },
    outputStyles,
    claudeSettings,
    planReviewOptions: { ...options.planReview },
    planReviews,

    start(req) {
      prune();
      const n = started;
      started += 1;
      starts.push(req);
      const scenario = options.scenario?.(req, n) ?? interactiveScenario();
      const session = new FakeSession({
        n,
        req,
        scenario,
        pid: pidFor(scenario, pidBase + n),
        speed: options.speed ?? 0,
        maxDelayMs: options.maxDelayMs ?? DEFAULT_FAKE_MAX_DELAY_MS,
        sleep: options.sleep ?? defaultSleep,
        now,
        history,
        ids,
        filesRoot: options.filesRoot ?? defaultFakeFilesRoot(),
        remoteControl: options.remoteControl ?? {},
        overview: options.overview ?? {},
        usage,
        sideQuestions: options.sideQuestions ?? {},
        sessionInfo: options.sessionInfo ?? {},
        outputStyles,
        outputStyleError: options.outputStyleError ?? false,
        claudeSettings,
        onStateChange,
      });
      sessions.push(session);
      session.begin();
      return session;
    },

    readHistory(req) {
      const main = toHistoryMessages(history.messages(req.sessionId));
      const subagents = history.subagents(req.sessionId).map((s) => toHistoryMessages(s.messages));
      return Promise.resolve(mergeHistory(main, subagents));
    },

    getSessionInfo(req) {
      return Promise.resolve(toSessionInfo(history.info(req.sessionId)));
    },

    /** WP-69: like the SdkBackend's worker slice, from the FakeHistoryStore (grows while a fake agent runs). */
    readSubagentHistory(req) {
      return Promise.resolve(
        sliceSubagentMessages(history.subagentMessages(req.sessionId, req.agentId), req.from),
      );
    },

    renameSession(req) {
      const live = sessions.find((s) => s.state !== 'exited' && s.sessionId === req.sessionId);
      // C.6: only dormant sessions may be renamed through the SDK (running: `/rename` prompt).
      live?.diagnostic('rename-running', null, `renameSession on the running session ${req.sessionId}`);
      history.rename(req.sessionId, req.title);
      return Promise.resolve();
    },

    /** WP-141: a fake plan review (fake/planReview.ts; no process, levers in `planReviewOptions`). */
    reviewPlan(req) {
      planReviews.push(req);
      if (planReviews.length > keep) planReviews.splice(0, planReviews.length - keep);
      return runFakePlanReview(req, backend.planReviewOptions);
    },

    /** WP-70: a fake login process (no real `claude`, no browser). */
    startLogin(req) {
      const n = started;
      started += 1;
      const login = new FakeLoginSession(req, pidBase + n, () => backend.loginOptions);
      logins.push(login);
      if (logins.length > keep) logins.splice(0, logins.length - keep);
      return login;
    },

    simulateConsoleTurn(sessionId, at, text = FAKE_CONSOLE_PROMPT) {
      for (const message of consoleTurnMessages({ sessionId, at, text, ids })) {
        history.record(sessionId, message);
      }
    },

    async dispose() {
      await Promise.all([...sessions.map((s) => s.close()), ...logins.map((l) => l.close())]);
    },

    settle() {
      return new Promise<void>((resolve) => {
        let done = false;
        const check = (): void => {
          if (done || !allSettled()) return;
          // Re-check one macrotask later: a gate that the engine answers at once is no resting point.
          realSetImmediate(() => {
            if (done || !allSettled()) return;
            done = true;
            listeners.delete(check);
            resolve();
          });
        };
        listeners.add(check);
        check();
      });
    },
  };
  return backend;
}
